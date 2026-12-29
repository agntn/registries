import type { Dependency, Maintainer, Package, URLBuilder, Version } from "../core/types.ts";
import { Registry } from "../core/registry.ts";
import { getStorage, computeIntegrity } from "./storage.ts";
import {
  readLockfile,
  writeLockfile,
  cacheKey,
  getFreshEntry,
  setEntry,
  DEFAULT_TTL,
} from "./lockfile.ts";
import type { CacheKeyOptions, LockfileEntry } from "./lockfile.ts";
import type { Storage } from "unstorage";

interface CacheLookup<T> extends CacheKeyOptions {
  readonly signal?: AbortSignal;
  readonly fetcher: () => Promise<T>;
  readonly latestVersion?: (value: T) => string;
}

/**
 * CachedRegistry wraps any Registry and adds caching backed by unstorage
 * with a lockfile for freshness tracking.
 *
 * Pass a custom `storage` to use a non-default driver (e.g. Cloudflare KV).
 * If omitted, uses the globally configured storage (see `configureStorage()`).
 */
export class CachedRegistry extends Registry {
  readonly inner: Registry;
  readonly storage: Storage;
  private readonly lockfileStorage: Storage;
  private readonly inflight = new Map<string, Promise<unknown>>();

  constructor(inner: Registry, storage?: Storage) {
    super();
    this.inner = inner;
    this.storage = storage ?? getStorage();
    this.lockfileStorage = storage ?? getStorage();
  }

  ecosystem(): string {
    return this.inner.ecosystem();
  }

  urls(): URLBuilder {
    return this.inner.urls();
  }

  async fetchPackage(name: string, signal?: AbortSignal): Promise<Package> {
    return this.cached<Package>(name, {
      type: "package",
      signal,
      fetcher: () => this.inner.fetchPackage(name, signal),
      latestVersion: (value) => value.latestVersion,
    });
  }

  async fetchVersions(name: string, signal?: AbortSignal): Promise<Version[]> {
    const versions = await this.cached<Version[]>(name, {
      type: "versions",
      signal,
      fetcher: () => this.inner.fetchVersions(name, signal),
    });
    // JSON round-trip through storage turns Date objects into ISO strings.
    // Revive them so consumers can safely call .getTime() / .toISOString().
    return versions.map((v) => ({
      ...v,
      publishedAt: v.publishedAt ? new Date(v.publishedAt as unknown as string) : null,
    }));
  }

  async fetchDependencies(
    name: string,
    version: string,
    signal?: AbortSignal,
  ): Promise<Dependency[]> {
    return this.cached<Dependency[]>(name, {
      type: "dependencies",
      version,
      signal,
      fetcher: () => this.inner.fetchDependencies(name, version, signal),
    });
  }

  async fetchMaintainers(name: string, signal?: AbortSignal): Promise<Maintainer[]> {
    return this.cached<Maintainer[]>(name, {
      type: "maintainers",
      signal,
      fetcher: () => this.inner.fetchMaintainers(name, signal),
    });
  }

  /**
   * Read a fresh cached value or fetch and persist its replacement.
   *
   * @param name - Package name.
   * @param lookup - Which entry to read and how to fill a miss.
   * @returns {Promise<T>} The cached or freshly fetched value.
   */
  private async cached<T>(name: string, lookup: CacheLookup<T>): Promise<T> {
    const { type, signal, fetcher, latestVersion } = lookup;
    const key = cacheKey(this.inner.ecosystem(), name, lookup);

    // 1. Check lockfile
    const lockfile = await readLockfile(this.lockfileStorage);
    const entry = getFreshEntry(lockfile, key);

    if (entry) {
      // 2. Read from storage
      const cached = await this.storage.getItem<T>(key);
      if (cached !== null) {
        // Verify integrity
        const currentHash = computeIntegrity(cached);
        if (currentHash === entry.integrity) {
          return cached;
        }
        // Integrity mismatch - refetch
      }
    }

    // 3. Coalesce concurrent fetches for the same key (single-flight).
    // Skip dedup when caller provides an AbortSignal to avoid sharing
    // cancellation context across unrelated callers.
    if (!signal) {
      const pending = this.inflight.get(key);
      if (pending) {
        return pending as Promise<T>;
      }
    }

    const flight = (async () => {
      const value = await fetcher();

      // Persist to cache (best-effort - storage failures must not discard fetched data)
      const newEntry: LockfileEntry = {
        key,
        type,
        fetchedAt: Date.now(),
        ttl: DEFAULT_TTL[type],
        integrity: computeIntegrity(value),
      };
      if (latestVersion) newEntry.latestVersion = latestVersion(value);
      try {
        await this.storage.setItem(key, value as Record<string, unknown>);
        // Re-read lockfile before writing to avoid overwriting entries
        // added by concurrent calls for different keys.
        const freshLockfile = await readLockfile(this.lockfileStorage);
        setEntry(freshLockfile, newEntry);
        await writeLockfile(freshLockfile, this.lockfileStorage);
      } catch {
        // Storage I/O failed (disk full, permissions, remote driver timeout, etc.).
        // The data was already fetched successfully - return it anyway.
      }

      return value;
    })();

    if (!signal) {
      this.inflight.set(key, flight);
    }
    try {
      return await flight;
    } finally {
      if (!signal) {
        this.inflight.delete(key);
      }
    }
  }
}
