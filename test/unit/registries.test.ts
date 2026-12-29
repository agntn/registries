import { readdirSync } from "node:fs";
import { Client } from "../../src/core/client.ts";
import { NotFoundError, HTTPError, PkioError } from "../../src/core/errors.ts";
import { create } from "../../src/core/registry.ts";
import { builtins } from "../../src/registries/index.ts";

describe("Registry Modules", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** The manifest carries the key, so an adapter whose ecosystem() drifted from its entry would answer create() under the wrong PURL type. */
  it("should load the class each manifest entry names", async () => {
    for (const entry of builtins) {
      const RegistryClass = await entry.load();
      const registry = await create(entry.ecosystem);
      expect(registry).toBeInstanceOf(RegistryClass);
      expect(registry.ecosystem()).toBe(entry.ecosystem);
    }
  });

  /** An adapter file that never made it into the manifest is invisible to create(). */
  it("should list every adapter file in the manifest", () => {
    const adapters = readdirSync(new URL("../../src/registries/", import.meta.url)).filter(
      (file) => file.endsWith(".ts") && file !== "index.ts",
    );
    expect(adapters).toHaveLength(builtins.length);
  });

  describe("npm registry", () => {
    it("should fetch and normalize npm package", async () => {
      const client = new Client();
      const mockResponse = {
        name: "lodash",
        description: "Lodash modular utilities.",
        homepage: "https://lodash.com/",
        repository: {
          type: "git",
          url: "https://github.com/lodash/lodash.git",
        },
        license: "MIT",
        keywords: ["util", "functional", "server", "client", "browser"],
        "dist-tags": {
          latest: "4.17.21",
        },
        versions: {
          "4.17.21": {
            name: "lodash",
            version: "4.17.21",
            license: "MIT",
            dist: {
              integrity:
                "sha512-v2kDEe57lecTulaDIuNTPy3Ry4gLGJ6Z1O3vE1krgXZNrsQ+LFTGHVxVjcXPs17LhbZVGedAJv8XAx56XwKQ==",
              shasum: "679591c564c3bffaae8164502b8503b4cc5ae34e",
              tarball: "https://registry.npmjs.org/lodash/-/lodash-4.17.21.tgz",
            },
          },
        },
        time: {
          "4.17.21": "2021-02-17T17:30:39.963Z",
        },
      };

      vi.spyOn(client, "getJSON").mockResolvedValueOnce(mockResponse);

      const registry = await create("npm", undefined, client);
      const pkg = await registry.fetchPackage("lodash");

      expect(pkg.name).toBe("lodash");
      expect(pkg.description).toBe("Lodash modular utilities.");
      expect(pkg.licenses).toBe("MIT");
      expect(pkg.repository).toContain("github.com/lodash/lodash");
      expect(pkg.keywords).toContain("util");
      expect(pkg.latestVersion).toBe("4.17.21");
      expect(pkg.namespace).toBe("");
    });

    it("should throw NotFoundError for missing npm package", async () => {
      const client = new Client();

      vi.spyOn(client, "getJSON").mockRejectedValueOnce(
        new HTTPError(404, "https://mock/not-found", "Not Found"),
      );

      const registry = await create("npm", undefined, client);

      await expect(registry.fetchPackage("nonexistent-package-xyz")).rejects.toThrow(NotFoundError);
    });

    it.each(["fetchPackage", "fetchVersions", "fetchMaintainers"] as const)(
      "%s reports an unpublished npm package even when the registry answers 200",
      async (method) => {
        const client = new Client();
        vi.spyOn(client, "getJSON").mockResolvedValueOnce({
          name: "template-ts",
          time: { unpublished: { time: "2024-02-07T12:59:07.932Z", versions: ["1.0.11"] } },
        });
        const registry = await create("npm", undefined, client);

        const lookup = registry[method]("template-ts");
        await expect(lookup).rejects.toBeInstanceOf(NotFoundError);
        await expect(lookup).rejects.toMatchObject({
          packageName: "template-ts",
          ecosystem: "npm",
          message: "Package not found: npm/template-ts (unpublished)",
        });
      },
    );

    it("does not mistake missing versions for an unpublish", async () => {
      const client = new Client();
      vi.spyOn(client, "getJSON").mockResolvedValueOnce({ name: "partial" });
      const registry = await create("npm", undefined, client);

      const lookup = registry.fetchVersions("partial");
      await expect(lookup).rejects.toBeInstanceOf(PkioError);
      await expect(lookup).rejects.toThrow(
        "npm returned package metadata without a versions field",
      );
    });

    it("keeps the package and its maintainers when npm omits dist-tags", async () => {
      const client = new Client();
      vi.spyOn(client, "getJSON").mockResolvedValue({
        name: "untagged",
        versions: { "1.0.0": {} },
        maintainers: [{ name: "alex" }],
      });
      const registry = await create("npm", undefined, client);

      await expect(registry.fetchPackage("untagged")).resolves.toMatchObject({
        name: "untagged",
        latestVersion: "",
      });
      await expect(registry.fetchMaintainers("untagged")).resolves.toMatchObject([
        { name: "alex" },
      ]);
    });

    it("should fetch npm versions with integrity hashes", async () => {
      const client = new Client();
      const mockResponse = {
        name: "lodash",
        "dist-tags": {
          latest: "4.17.21",
        },
        versions: {
          "4.17.20": {
            name: "lodash",
            version: "4.17.20",
            dist: {
              integrity:
                "sha512-xHjhDr3cJBLUHRv7T7XcUVwrExis2P9KqLDcWQcYNyX4hD0e6lSuQkluyU9OY+bOj7wCZDDu4BDxAstd3/cFTw==",
              shasum: "718870b8574a11dba7a37366a8e154136f529c0f",
            },
          },
          "4.17.21": {
            name: "lodash",
            version: "4.17.21",
            dist: {
              integrity:
                "sha512-v2kDEe57lecTulaDIuNTPy3Ry4gLGJ6Z1O3vE1krgXZNrsQ+LFTGHVxVjcXPs17LhbZVGedAJv8XAx56XwKQ==",
              shasum: "679591c564c3bffaae8164502b8503b4cc5ae34e",
            },
            deprecated: false,
          },
        },
        time: {
          "4.17.20": "2021-02-15T10:00:00.000Z",
          "4.17.21": "2021-02-17T17:30:39.963Z",
        },
      };

      vi.spyOn(client, "getJSON").mockResolvedValueOnce(mockResponse);

      const registry = await create("npm", undefined, client);
      const versions = await registry.fetchVersions("lodash");

      expect(versions).toHaveLength(2);
      expect(versions[0].number).toBe("4.17.20");
      expect(versions[0].integrity).toContain("sha512");
      expect(versions[1].number).toBe("4.17.21");
      expect(versions[1].status).toBe("");
    });

    it("should use top-level maintainers instead of scanning all versions", async () => {
      const client = new Client();
      const mockResponse = {
        name: "lodash",
        "dist-tags": { latest: "4.17.21" },
        maintainers: [
          { name: "jdalton", email: "john@davidclarkson.com" },
          { name: "mathias", email: "mathias@example.com" },
        ],
        versions: {
          "4.17.20": {
            name: "lodash",
            version: "4.17.20",
            author: { name: "Old Author", email: "old@example.com" },
            maintainers: [{ name: "jdalton", email: "john@davidclarkson.com" }],
          },
          "4.17.21": {
            name: "lodash",
            version: "4.17.21",
            author: { name: "jdalton", email: "john@davidclarkson.com" },
            contributors: [{ name: "Blaine Bublitz", email: "blaine@example.com" }],
            maintainers: [
              { name: "jdalton", email: "john@davidclarkson.com" },
              { name: "mathias", email: "mathias@example.com" },
            ],
          },
        },
      };

      vi.spyOn(client, "getJSON").mockResolvedValueOnce(mockResponse);

      const registry = await create("npm", undefined, client);
      const maintainers = await registry.fetchMaintainers("lodash");

      // Top-level maintainers (jdalton, mathias) + contributor from latest (Blaine)
      // Author "jdalton" is deduplicated against top-level maintainer
      // Old versions' author ("Old Author") is NOT included - only latest version
      expect(maintainers).toHaveLength(3);
      expect(maintainers[0].name).toBe("jdalton");
      expect(maintainers[0].login).toBe("jdalton");
      expect(maintainers[0].role).toBe("");
      expect(maintainers[1].name).toBe("mathias");
      expect(maintainers[2].name).toBe("Blaine Bublitz");
      expect(maintainers[2].login).toBe("");
      expect(maintainers[2].role).toBe("contributor");
    });

    /** npm's maintainers list carries usernames; the local part of an email is not one. */
    it("should take the login from the maintainer entry, not its email", async () => {
      const client = new Client();
      vi.spyOn(client, "getJSON").mockResolvedValueOnce({
        name: "express",
        "dist-tags": { latest: "5.1.0" },
        maintainers: [
          { name: "ctcpip", email: "c@labsector.com" },
          { name: "wesleytodd", email: "wes@wesleytodd.com" },
        ],
        versions: {
          "5.1.0": {
            name: "express",
            version: "5.1.0",
            author: { name: "TJ Holowaychuk", email: "tj@vision-media.ca" },
            contributors: [{ name: "Aaron Heckmann", url: "https://github.com/aheckmann" }],
          },
        },
      });

      const registry = await create("npm", undefined, client);
      const maintainers = await registry.fetchMaintainers("express");

      expect(maintainers).toEqual([
        { uuid: "", login: "ctcpip", name: "ctcpip", email: "c@labsector.com", url: "", role: "" },
        {
          uuid: "",
          login: "wesleytodd",
          name: "wesleytodd",
          email: "wes@wesleytodd.com",
          url: "",
          role: "",
        },
        {
          uuid: "",
          login: "",
          name: "TJ Holowaychuk",
          email: "tj@vision-media.ca",
          url: "",
          role: "author",
        },
        {
          uuid: "",
          login: "",
          name: "Aaron Heckmann",
          email: "",
          url: "https://github.com/aheckmann",
          role: "contributor",
        },
      ]);
    });

    it("should fetch dependencies from per-version endpoint", async () => {
      const client = new Client();
      const mockVersionResponse = {
        name: "lodash",
        version: "4.17.21",
        dependencies: {
          underscore: "^1.0.0",
          fsevents: "^2.3.0",
        },
        devDependencies: {
          mocha: "^10.0.0",
        },
        optionalDependencies: {
          fsevents: "^2.3.0",
        },
        peerDependencies: {
          webpack: "^5.0.0",
        },
      };

      const spy = vi.spyOn(client, "getJSON").mockResolvedValueOnce(mockVersionResponse);

      const registry = await create("npm", undefined, client);
      const deps = await registry.fetchDependencies("lodash", "4.17.21");

      // Should call per-version endpoint, not full package doc
      expect(spy).toHaveBeenCalledWith("https://registry.npmjs.org/lodash/4.17.21", undefined);

      expect(deps).toHaveLength(4);
      expect(deps[0]).toEqual({
        name: "underscore",
        requirements: "^1.0.0",
        scope: "runtime",
        optional: false,
      });
      expect(deps[1]).toEqual({
        name: "mocha",
        requirements: "^10.0.0",
        scope: "development",
        optional: false,
      });
      expect(deps[2]).toEqual({
        name: "fsevents",
        requirements: "^2.3.0",
        scope: "runtime",
        optional: true,
      });
      expect(deps[3]).toEqual({
        name: "webpack",
        requirements: "^5.0.0",
        scope: "runtime",
        optional: false,
      });
    });

    it("should produce valid PURL for scoped packages", async () => {
      const registry = await create("npm");
      const urls = registry.urls();
      expect(urls.purl("@babel/core", "7.0.0")).toBe("pkg:npm/%40babel/core@7.0.0");
      expect(urls.purl("@babel/core")).toBe("pkg:npm/%40babel/core");
      expect(urls.purl("lodash", "4.17.21")).toBe("pkg:npm/lodash@4.17.21");
    });
  });

  describe("cargo registry", () => {
    it("should fetch and normalize cargo crate", async () => {
      const client = new Client();
      const mockResponse = {
        crate: {
          id: 1,
          name: "serde",
          updated_at: "2024-01-15T10:00:00Z",
          created_at: "2014-12-20T02:35:07Z",
          downloads: 500000000,
          recent_downloads: 5000000,
          max_version: "1.0.197",
          max_stable_version: "1.0.197",
          newest_version: "1.0.197",
          description: "A generic serialization/deserialization framework",
          homepage: "https://serde.rs",
          documentation: "https://docs.rs/serde",
          repository: "https://github.com/serde-rs/serde",
          keywords: ["serialization", "deserialization"],
          categories: [],
          badges: [],
          links: {},
        },
        versions: [
          {
            id: 1,
            num: "1.0.197",
            dl_path: "/api/v1/crates/serde/1.0.197/download",
            readme_path: "/api/v1/crates/serde/1.0.197/readme",
            created_at: "2024-01-15T10:00:00Z",
            updated_at: "2024-01-15T10:00:00Z",
            downloads: 50000000,
            features: {},
            yanked: false,
            license: "MIT OR Apache-2.0",
            links: {},
            crate_size: 100000,
            published_by: {
              id: 1,
              login: "dtolnay",
              name: "David Tolnay",
              avatar: "https://avatars.githubusercontent.com/u/1617736?v=4",
              url: "https://github.com/dtolnay",
            },
            checksum: "abc123def456",
          },
        ],
      };

      vi.spyOn(client, "getJSON").mockResolvedValueOnce(mockResponse);

      const registry = await create("cargo", undefined, client);
      const pkg = await registry.fetchPackage("serde");

      expect(pkg.name).toBe("serde");
      expect(pkg.description).toBe("A generic serialization/deserialization framework");
      expect(pkg.repository).toContain("github.com/serde-rs/serde");
      expect(pkg.latestVersion).toBe("1.0.197");
      expect(pkg.keywords).toContain("serialization");
      expect(pkg.namespace).toBe("");
      expect(pkg.documentation).toBe("https://docs.rs/serde");
      expect(pkg.metadata.downloads).toBe(500000000);
      expect(pkg.metadata.recentDownloads).toBe(5000000);
      expect(pkg.metadata.newestVersion).toBe("1.0.197");
      expect(pkg.metadata.updatedAt).toBe("2024-01-15T10:00:00Z");
      expect(pkg.metadata.createdAt).toBe("2014-12-20T02:35:07Z");
    });

    it("should use license from latest stable version, not newest version", async () => {
      const client = new Client();
      const mockResponse = {
        crate: {
          id: 1,
          name: "example",
          updated_at: "2024-02-01T10:00:00Z",
          created_at: "2024-01-01T10:00:00Z",
          downloads: 1000,
          recent_downloads: 100,
          max_version: "2.0.0-alpha.1",
          max_stable_version: "1.0.0",
          newest_version: "2.0.0-alpha.1",
          description: "Example crate",
          homepage: "",
          documentation: "",
          repository: "",
          keywords: [],
          categories: [],
          badges: [],
          links: {},
        },
        versions: [
          {
            id: 2,
            num: "2.0.0-alpha.1",
            dl_path: "/api/v1/crates/example/2.0.0-alpha.1/download",
            readme_path: "/api/v1/crates/example/2.0.0-alpha.1/readme",
            created_at: "2024-02-01T10:00:00Z",
            updated_at: "2024-02-01T10:00:00Z",
            downloads: 100,
            features: {},
            yanked: false,
            license: "MIT",
            links: {},
            crate_size: 50000,
            published_by: {
              id: 1,
              login: "author",
              name: "Author",
              avatar: "",
              url: "",
            },
            checksum: "aaa111",
          },
          {
            id: 1,
            num: "1.0.0",
            dl_path: "/api/v1/crates/example/1.0.0/download",
            readme_path: "/api/v1/crates/example/1.0.0/readme",
            created_at: "2024-01-01T10:00:00Z",
            updated_at: "2024-01-01T10:00:00Z",
            downloads: 900,
            features: {},
            yanked: false,
            license: "MIT OR Apache-2.0",
            links: {},
            crate_size: 50000,
            published_by: {
              id: 1,
              login: "author",
              name: "Author",
              avatar: "",
              url: "",
            },
            checksum: "bbb222",
          },
        ],
      };

      vi.spyOn(client, "getJSON").mockResolvedValueOnce(mockResponse);

      const registry = await create("cargo", undefined, client);
      const pkg = await registry.fetchPackage("example");

      expect(pkg.latestVersion).toBe("1.0.0");
      expect(pkg.licenses).toBe("MIT OR Apache-2.0");
    });

    it("should throw NotFoundError for missing cargo crate", async () => {
      const client = new Client();

      vi.spyOn(client, "getJSON").mockRejectedValueOnce(
        new HTTPError(404, "https://mock/not-found", "Not Found"),
      );

      const registry = await create("cargo", undefined, client);

      await expect(registry.fetchPackage("nonexistent-crate-xyz")).rejects.toThrow(NotFoundError);
    });

    it("should fetch cargo versions with yanked status", async () => {
      const client = new Client();
      const mockResponse = {
        crate: {
          id: 1,
          name: "serde",
          updated_at: "2024-01-15T10:00:00Z",
          created_at: "2014-12-20T02:35:07Z",
          downloads: 500000000,
          recent_downloads: 5000000,
          max_version: "1.0.197",
          max_stable_version: "1.0.197",
          newest_version: "1.0.197",
          description: "A generic serialization/deserialization framework",
          homepage: "https://serde.rs",
          documentation: "https://docs.rs/serde",
          repository: "https://github.com/serde-rs/serde",
          keywords: [],
          categories: [],
          badges: [],
          links: {},
        },
        versions: [
          {
            id: 1,
            num: "1.0.196",
            dl_path: "/api/v1/crates/serde/1.0.196/download",
            readme_path: "/api/v1/crates/serde/1.0.196/readme",
            created_at: "2024-01-10T10:00:00Z",
            updated_at: "2024-01-10T10:00:00Z",
            downloads: 40000000,
            features: {},
            yanked: true,
            license: "MIT OR Apache-2.0",
            links: {},
            crate_size: 100000,
            published_by: {
              id: 1,
              login: "dtolnay",
              name: "David Tolnay",
              avatar: "https://avatars.githubusercontent.com/u/1617736?v=4",
              url: "https://github.com/dtolnay",
            },
            checksum: "abc123def455",
          },
          {
            id: 2,
            num: "1.0.197",
            dl_path: "/api/v1/crates/serde/1.0.197/download",
            readme_path: "/api/v1/crates/serde/1.0.197/readme",
            created_at: "2024-01-15T10:00:00Z",
            updated_at: "2024-01-15T10:00:00Z",
            downloads: 50000000,
            features: {},
            yanked: false,
            license: "MIT OR Apache-2.0",
            links: {},
            crate_size: 100000,
            published_by: {
              id: 1,
              login: "dtolnay",
              name: "David Tolnay",
              avatar: "https://avatars.githubusercontent.com/u/1617736?v=4",
              url: "https://github.com/dtolnay",
            },
            checksum: "abc123def456",
          },
        ],
      };

      vi.spyOn(client, "getJSON").mockResolvedValueOnce(mockResponse);

      const registry = await create("cargo", undefined, client);
      const versions = await registry.fetchVersions("serde");

      expect(versions).toHaveLength(2);
      expect(versions[0].number).toBe("1.0.196");
      expect(versions[0].status).toBe("yanked");
      expect(versions[0].integrity).toContain("sha256");
      expect(versions[1].number).toBe("1.0.197");
      expect(versions[1].status).toBe("");
      expect(versions[0].metadata.crateSize).toBe(100000);
      expect(versions[0].metadata.downloads).toBe(40000000);
      expect(versions[1].metadata.crateSize).toBe(100000);
    });
  });

  describe("pypi registry", () => {
    it("should fetch and normalize pypi package", async () => {
      const client = new Client();
      const mockResponse = {
        info: {
          name: "requests",
          version: "2.31.0",
          summary: "Python HTTP for Humans.",
          description: "Requests is a simple, yet elegant, HTTP library.",
          license: "Apache 2.0",
          keywords: "requests, urllib, httplib",
          author: "Kenneth Reitz",
          author_email: "me@kennethreitz.org",
          project_urls: {
            Homepage: "https://requests.readthedocs.io",
            "Source Code": "https://github.com/psf/requests",
            Documentation: "https://requests.readthedocs.io",
          },
          requires_dist: [
            "charset-normalizer (<4,>=2)",
            "idna (<4,>=2.5)",
            "urllib3 (<3,>=1.21.1)",
            "certifi (>=2017.4.17)",
          ],
        },
        releases: {
          "2.30.0": [
            {
              filename: "requests-2.30.0-py3-none-any.whl",
              url: "https://files.pythonhosted.org/packages/requests-2.30.0-py3-none-any.whl",
              upload_time_iso_8601: "2023-05-15T10:00:00Z",
              yanked: false,
              digests: {
                sha256: "abc123def456",
              },
            },
          ],
          "2.31.0": [
            {
              filename: "requests-2.31.0-py3-none-any.whl",
              url: "https://files.pythonhosted.org/packages/requests-2.31.0-py3-none-any.whl",
              upload_time_iso_8601: "2023-10-15T10:00:00Z",
              yanked: false,
              digests: {
                sha256: "def456ghi789",
              },
            },
          ],
        },
        urls: [],
      };

      vi.spyOn(client, "getJSON").mockResolvedValueOnce(mockResponse);

      const registry = await create("pypi", undefined, client);
      const pkg = await registry.fetchPackage("requests");

      expect(pkg.name).toBe("requests");
      expect(pkg.description).toContain("Python HTTP");
      expect(pkg.licenses).toBe("Apache-2.0");
      expect(pkg.repository).toContain("github.com/psf/requests");
      expect(pkg.latestVersion).toBe("2.31.0");
      expect(pkg.namespace).toBe("");
      expect(pkg.documentation).toBe("https://requests.readthedocs.io");
    });

    it("should read the PEP 639 license expression", async () => {
      const client = new Client();

      vi.spyOn(client, "getJSON").mockResolvedValueOnce({
        info: {
          name: "uv",
          version: "0.8.0",
          summary: "An extremely fast Python package and project manager.",
          description: "",
          license: null,
          license_expression: "MIT OR Apache-2.0",
          keywords: "",
          author: null,
          author_email: '"Astral Software Inc." <hey@astral.sh>',
          project_urls: {},
          requires_dist: null,
        },
        urls: [],
      });

      const registry = await create("pypi", undefined, client);

      const pkg = await registry.fetchPackage("uv");

      expect(pkg.licenses).toBe("MIT OR Apache-2.0");
    });

    it("should list every PEP 621 author and maintainer address", async () => {
      const client = new Client();

      vi.spyOn(client, "getJSON").mockResolvedValueOnce({
        info: {
          name: "requests",
          author: null,
          author_email: '"Reitz, Kenneth" <me@kennethreitz.org>, nate.prewitt@gmail.com',
          maintainer: null,
          maintainer_email:
            "Ian Stapleton Cordasco <graffatcolmingov@gmail.com>, Nate Prewitt <nate.prewitt@gmail.com>",
        },
      });

      const maintainers = await (
        await create("pypi", undefined, client)
      ).fetchMaintainers("requests");

      expect(maintainers).toEqual([
        {
          uuid: "",
          login: "me",
          name: "Reitz, Kenneth",
          email: "me@kennethreitz.org",
          url: "",
          role: "author",
        },
        {
          uuid: "",
          login: "nate.prewitt",
          name: "",
          email: "nate.prewitt@gmail.com",
          url: "",
          role: "author",
        },
        {
          uuid: "",
          login: "graffatcolmingov",
          name: "Ian Stapleton Cordasco",
          email: "graffatcolmingov@gmail.com",
          url: "",
          role: "maintainer",
        },
      ]);
    });

    it("should pair a plain author name with its bare address", async () => {
      const client = new Client();

      vi.spyOn(client, "getJSON").mockResolvedValueOnce({
        info: {
          name: "rich",
          author: "Will McGugan",
          author_email: "willmcgugan@gmail.com",
          maintainer: null,
          maintainer_email: null,
        },
      });

      const registry = await create("pypi", undefined, client);

      const maintainers = await registry.fetchMaintainers("rich");

      expect(maintainers).toEqual([
        {
          uuid: "",
          login: "willmcgugan",
          name: "Will McGugan",
          email: "willmcgugan@gmail.com",
          url: "",
          role: "author",
        },
      ]);
    });

    it("should keep a comma separated author name whole without addresses", async () => {
      const client = new Client();

      vi.spyOn(client, "getJSON").mockResolvedValueOnce({
        info: {
          name: "pytest",
          author: "Holger Krekel, Bruno Oliveira, Others (See AUTHORS)",
          author_email: null,
        },
      });

      const maintainers = await (
        await create("pypi", undefined, client)
      ).fetchMaintainers("pytest");

      expect(maintainers).toHaveLength(1);
      expect(maintainers[0].name).toBe("Holger Krekel, Bruno Oliveira, Others (See AUTHORS)");
      expect(maintainers[0].email).toBe("");
    });

    it("should keep an author without an email next to the emailed ones", async () => {
      const client = new Client();

      vi.spyOn(client, "getJSON").mockResolvedValueOnce({
        info: {
          name: "mixed",
          author: "Alice",
          author_email: "Bob <bob@example.com>",
          maintainer: "Bob",
          maintainer_email: "bob@example.com",
        },
      });

      const registry = await create("pypi", undefined, client);

      const maintainers = await registry.fetchMaintainers("mixed");

      expect(maintainers.map((m) => [m.name, m.email, m.role])).toEqual([
        ["Alice", "", "author"],
        ["Bob", "bob@example.com", "author"],
      ]);
    });

    it("should read RFC 822 comments and escaped quotes", async () => {
      const client = new Client();

      vi.spyOn(client, "getJSON").mockResolvedValueOnce({
        info: {
          name: "legacy",
          author: null,
          author_email: 'joe@example.com (Doe, Joe), "Ann \\"Nan\\" Lee" <ann@example.com>',
        },
      });

      const maintainers = await (
        await create("pypi", undefined, client)
      ).fetchMaintainers("legacy");

      expect(maintainers.map((m) => [m.name, m.email])).toEqual([
        ["Doe, Joe", "joe@example.com"],
        ['Ann "Nan" Lee', "ann@example.com"],
      ]);
    });

    it("should throw NotFoundError for missing pypi package", async () => {
      const client = new Client();

      vi.spyOn(client, "getJSON").mockRejectedValueOnce(
        new HTTPError(404, "https://mock/not-found", "Not Found"),
      );

      const registry = await create("pypi", undefined, client);

      await expect(registry.fetchPackage("nonexistent-package-xyz")).rejects.toThrow(NotFoundError);
    });

    it("should match project_urls keys case-insensitively", async () => {
      const client = new Client();
      const mockResponse = {
        info: {
          name: "some-pkg",
          version: "1.0.0",
          summary: "A package",
          description: "",
          license: "MIT",
          keywords: "",
          author: "",
          author_email: "",
          project_urls: {
            homepage: "https://example.com",
            "source code": "https://github.com/foo/bar",
            documentation: "https://docs.example.com",
          },
          requires_dist: null,
        },
        releases: {},
        urls: [],
      };

      vi.spyOn(client, "getJSON").mockResolvedValueOnce(mockResponse);

      const registry = await create("pypi", undefined, client);
      const pkg = await registry.fetchPackage("some-pkg");

      expect(pkg.homepage).toBe("https://example.com");
      expect(pkg.repository).toContain("github.com/foo/bar");
      expect(pkg.documentation).toBe("https://docs.example.com");
    });

    it("should parse PEP 508 dependencies with version specs", async () => {
      const client = new Client();
      const mockResponse = {
        info: {
          name: "requests",
          version: "2.31.0",
          summary: "",
          description: "",
          license: "",
          keywords: "",
          author: "",
          author_email: "",
          project_urls: {},
          requires_dist: [
            "charset-normalizer (<4,>=2)",
            "idna (<4,>=2.5)",
            "urllib3 (<3,>=1.21.1)",
            "certifi (>=2017.4.17)",
          ],
        },
        releases: {},
        urls: [],
      };

      vi.spyOn(client, "getJSON").mockResolvedValueOnce(mockResponse);

      const registry = await create("pypi", undefined, client);
      const deps = await registry.fetchDependencies("requests", "2.31.0");

      expect(deps).toHaveLength(4);
      expect(deps[0].name).toBe("charset-normalizer");
      expect(deps[0].requirements).toBe("<4,>=2");
      expect(deps[0].scope).toBe("runtime");
      expect(deps[0].optional).toBe(false);
      expect(deps[1].name).toBe("idna");
      expect(deps[1].requirements).toBe("<4,>=2.5");
    });

    it("should not misclassify platform markers as test/dev scope", async () => {
      const client = new Client();
      const mockResponse = {
        info: {
          name: "example",
          version: "1.0.0",
          summary: "",
          description: "",
          license: "",
          keywords: "",
          author: "",
          author_email: "",
          project_urls: {},
          requires_dist: [
            'colorama ; sys_platform == "win32"',
            'importlib-metadata ; python_version < "3.8"',
            'extra-pkg ; extra == "latest"',
          ],
        },
        releases: {},
        urls: [],
      };

      vi.spyOn(client, "getJSON").mockResolvedValueOnce(mockResponse);

      const registry = await create("pypi", undefined, client);
      const deps = await registry.fetchDependencies("example", "1.0.0");

      expect(deps).toHaveLength(3);

      expect(deps[0].name).toBe("colorama");
      expect(deps[0].scope).toBe("runtime");
      expect(deps[0].optional).toBe(false);

      expect(deps[1].name).toBe("importlib-metadata");
      expect(deps[1].scope).toBe("runtime");
      expect(deps[1].optional).toBe(false);

      expect(deps[2].name).toBe("extra-pkg");
      expect(deps[2].scope).toBe("runtime");
      expect(deps[2].optional).toBe(true);
    });

    it("should classify extra markers into correct scopes", async () => {
      const client = new Client();
      const mockResponse = {
        info: {
          name: "example",
          version: "1.0.0",
          summary: "",
          description: "",
          license: "",
          keywords: "",
          author: "",
          author_email: "",
          project_urls: {},
          requires_dist: [
            'pytest (>=3.0) ; extra == "testing"',
            'sphinx ; extra == "docs"',
            'black ; extra == "dev"',
            'mypy ; extra == "development"',
          ],
        },
        releases: {},
        urls: [],
      };

      vi.spyOn(client, "getJSON").mockResolvedValueOnce(mockResponse);

      const registry = await create("pypi", undefined, client);
      const deps = await registry.fetchDependencies("example", "1.0.0");

      expect(deps).toHaveLength(4);

      expect(deps[0].name).toBe("pytest");
      expect(deps[0].requirements).toBe(">=3.0");
      expect(deps[0].scope).toBe("test");
      expect(deps[0].optional).toBe(true);

      expect(deps[1].name).toBe("sphinx");
      expect(deps[1].scope).toBe("runtime");
      expect(deps[1].optional).toBe(true);

      expect(deps[2].name).toBe("black");
      expect(deps[2].scope).toBe("development");
      expect(deps[2].optional).toBe(true);

      expect(deps[3].name).toBe("mypy");
      expect(deps[3].scope).toBe("development");
      expect(deps[3].optional).toBe(true);
    });

    it("should handle dependencies with extras in brackets", async () => {
      const client = new Client();
      const mockResponse = {
        info: {
          name: "example",
          version: "1.0.0",
          summary: "",
          description: "",
          license: "",
          keywords: "",
          author: "",
          author_email: "",
          project_urls: {},
          requires_dist: ["requests[security] (>=2.25.0)", "urllib3"],
        },
        releases: {},
        urls: [],
      };

      vi.spyOn(client, "getJSON").mockResolvedValueOnce(mockResponse);

      const registry = await create("pypi", undefined, client);
      const deps = await registry.fetchDependencies("example", "1.0.0");

      expect(deps).toHaveLength(2);
      expect(deps[0].name).toBe("requests");
      expect(deps[0].requirements).toBe(">=2.25.0");
      expect(deps[1].name).toBe("urllib3");
      expect(deps[1].requirements).toBe("");
    });

    it("should fetch pypi versions with yanked status", async () => {
      const client = new Client();
      const mockResponse = {
        meta: { "api-version": "1.1" },
        name: "requests",
        versions: ["2.30.0", "2.31.0"],
        files: [
          {
            filename: "requests-2.30.0-py3-none-any.whl",
            url: "https://files.pythonhosted.org/packages/requests-2.30.0-py3-none-any.whl",
            hashes: { sha256: "abc123def456" },
            yanked: false,
            "upload-time": "2023-05-15T10:00:00Z",
          },
          {
            filename: "requests-2.31.0-py3-none-any.whl",
            url: "https://files.pythonhosted.org/packages/requests-2.31.0-py3-none-any.whl",
            hashes: { sha256: "def456ghi789" },
            yanked: "security vulnerability",
            "upload-time": "2023-10-15T10:00:00Z",
          },
        ],
      };

      vi.spyOn(client, "getJSON").mockResolvedValueOnce(mockResponse);

      const registry = await create("pypi", undefined, client);
      const versions = await registry.fetchVersions("requests");

      expect(versions).toHaveLength(2);
      expect(versions[0].number).toBe("2.30.0");
      expect(versions[0].status).toBe("");
      expect(versions[0].integrity).toContain("sha256");
      expect(versions[1].number).toBe("2.31.0");
      expect(versions[1].status).toBe("yanked");
    });

    it("should match non-compliant pypi filenames with dashes or dots", async () => {
      const client = new Client();
      const mockResponse = {
        meta: { "api-version": "1.1" },
        name: "example-package-name",
        versions: ["1.0.0", "2.0.0"],
        files: [
          {
            filename: "example-package-name-1.0.0-py3-none-any.whl",
            url: "https://files.pythonhosted.org/packages/example-package-name-1.0.0.whl",
            hashes: { sha256: "dash123" },
            yanked: false,
            "upload-time": "2024-01-01T00:00:00Z",
          },
          {
            filename: "example.package.name-2.0.0.tar.gz",
            url: "https://files.pythonhosted.org/packages/example.package.name-2.0.0.tar.gz",
            hashes: { sha256: "dot456" },
            yanked: false,
            "upload-time": "2024-02-01T00:00:00Z",
          },
        ],
      };

      vi.spyOn(client, "getJSON").mockResolvedValueOnce(mockResponse);

      const registry = await create("pypi", undefined, client);
      const versions = await registry.fetchVersions("example-package-name");

      expect(versions[0].publishedAt).toEqual(new Date("2024-01-01T00:00:00Z"));
      expect(versions[0].integrity).toBe("sha256-dash123");
      expect(versions[1].publishedAt).toEqual(new Date("2024-02-01T00:00:00Z"));
      expect(versions[1].integrity).toBe("sha256-dot456");
    });

    it("should return empty versions when Simple API returns no versions", async () => {
      const client = new Client();
      const mockResponse = {
        meta: { "api-version": "1.1" },
        name: "requests",
        versions: [],
        files: [],
      };

      vi.spyOn(client, "getJSON").mockResolvedValueOnce(mockResponse);

      const registry = await create("pypi", undefined, client);
      const versions = await registry.fetchVersions("requests");

      expect(versions).toHaveLength(0);
    });

    it("should include versions with no matching files", async () => {
      const client = new Client();
      const mockResponse = {
        meta: { "api-version": "1.1" },
        name: "requests",
        versions: ["1.0.0", "2.0.0"],
        files: [
          {
            filename: "requests-2.0.0.tar.gz",
            url: "https://files.pythonhosted.org/packages/requests-2.0.0.tar.gz",
            hashes: { sha256: "abc123" },
            yanked: false,
            "upload-time": "2023-01-01T00:00:00Z",
          },
        ],
      };

      vi.spyOn(client, "getJSON").mockResolvedValueOnce(mockResponse);

      const registry = await create("pypi", undefined, client);
      const versions = await registry.fetchVersions("requests");

      expect(versions).toHaveLength(2);
      expect(versions[0].number).toBe("1.0.0");
      expect(versions[0].publishedAt).toBeNull();
      expect(versions[0].integrity).toBe("");
      expect(versions[1].number).toBe("2.0.0");
      expect(versions[1].integrity).toContain("sha256");
    });
  });

  describe("rubygems registry", () => {
    it("should fetch and normalize rubygems gem", async () => {
      const client = new Client();
      const mockResponse = {
        name: "rails",
        description: "Ruby on Rails is a web-application framework",
        homepage_uri: "https://rubyonrails.org",
        source_code_uri: "https://github.com/rails/rails",
        licenses: ["MIT"],
        metadata: {
          homepage_uri: "https://rubyonrails.org",
          source_code_uri: "https://github.com/rails/rails",
        },
        dependencies: {
          runtime: [
            {
              name: "actioncable",
              requirements: "= 7.0.0",
            },
            {
              name: "actionmailbox",
              requirements: "= 7.0.0",
            },
          ],
          development: [
            {
              name: "bundler",
              requirements: ">= 1.15.0",
            },
          ],
        },
      };

      vi.spyOn(client, "getJSON").mockResolvedValueOnce(mockResponse);

      const registry = await create("gem", undefined, client);
      const pkg = await registry.fetchPackage("rails");

      expect(pkg.name).toBe("rails");
      expect(pkg.description).toContain("Ruby on Rails");
      expect(pkg.licenses).toBe("MIT");
      expect(pkg.repository).toContain("github.com/rails/rails");
      expect(pkg.namespace).toBe("");
    });

    it("should throw NotFoundError for missing rubygems gem", async () => {
      const client = new Client();

      vi.spyOn(client, "getJSON").mockRejectedValueOnce(
        new HTTPError(404, "https://mock/not-found", "Not Found"),
      );

      const registry = await create("gem", undefined, client);

      await expect(registry.fetchPackage("nonexistent-gem-xyz")).rejects.toThrow(NotFoundError);
    });

    it("should fetch rubygems versions with yanked status", async () => {
      const client = new Client();
      const mockResponse = [
        {
          number: "7.0.0",
          sha: "abc123def456",
          created_at: "2021-12-15T10:00:00Z",
          yanked: false,
        },
        {
          number: "7.0.1",
          sha: "def456ghi789",
          created_at: "2021-12-20T10:00:00Z",
          yanked: true,
        },
        {
          number: "7.0.2",
          sha: "ghi789jkl012",
          created_at: "2021-12-25T10:00:00Z",
          yanked: false,
        },
      ];

      vi.spyOn(client, "getJSON").mockResolvedValueOnce(mockResponse);

      const registry = await create("gem", undefined, client);
      const versions = await registry.fetchVersions("rails");

      expect(versions).toHaveLength(3);
      expect(versions[0].number).toBe("7.0.0");
      expect(versions[0].status).toBe("");
      expect(versions[0].integrity).toContain("sha256");
      expect(versions[1].number).toBe("7.0.1");
      expect(versions[1].status).toBe("yanked");
      expect(versions[2].number).toBe("7.0.2");
      expect(versions[2].status).toBe("");
    });

    it("should fetch version-specific dependencies via v2 API", async () => {
      const client = new Client();
      const mockResponse = {
        name: "rails",
        version: "5.0.0",
        description: "Ruby on Rails is a web-application framework",
        licenses: ["MIT"],
        dependencies: {
          runtime: [
            { name: "actioncable", requirements: "= 5.0.0" },
            { name: "activesupport", requirements: "= 5.0.0" },
          ],
          development: [{ name: "bundler", requirements: ">= 1.15.0" }],
        },
      };

      const spy = vi.spyOn(client, "getJSON").mockResolvedValueOnce(mockResponse);

      const registry = await create("gem", undefined, client);
      const deps = await registry.fetchDependencies("rails", "5.0.0");

      expect(spy).toHaveBeenCalledWith(
        expect.stringContaining("/api/v2/rubygems/rails/versions/5.0.0.json"),
        undefined,
      );

      expect(deps).toHaveLength(3);
      expect(deps[0].name).toBe("actioncable");
      expect(deps[0].requirements).toBe("= 5.0.0");
      expect(deps[0].scope).toBe("runtime");
      expect(deps[1].name).toBe("activesupport");
      expect(deps[1].scope).toBe("runtime");
      expect(deps[2].name).toBe("bundler");
      expect(deps[2].scope).toBe("development");
    });

    it("should throw NotFoundError for missing gem version", async () => {
      const client = new Client();

      vi.spyOn(client, "getJSON").mockRejectedValueOnce(
        new HTTPError(404, "https://mock/not-found", "Not Found"),
      );

      const registry = await create("gem", undefined, client);

      await expect(registry.fetchDependencies("rails", "0.0.0")).rejects.toThrow(NotFoundError);
    });
  });

  describe("packagist registry", () => {
    it("should fetch and normalize packagist package", async () => {
      const client = new Client();
      const mockResponse = {
        package: {
          name: "laravel/framework",
          description: "The Laravel Framework.",
          repository: "https://github.com/laravel/framework",
          keywords: ["framework", "laravel"],
          versions: {
            "10.0.0": {
              name: "laravel/framework",
              version: "10.0.0",
              license: ["MIT"],
              keywords: ["framework", "laravel"],
              authors: [
                {
                  name: "Taylor Otwell",
                  email: "taylor@laravel.com",
                  homepage: "https://github.com/taylorotwell",
                  role: "creator",
                },
              ],
              require: {
                php: "^8.1",
                "laravel/serializable-closure": "^1.3",
              },
              "require-dev": {
                "phpunit/phpunit": "^10.0",
              },
              source: {
                type: "git",
                url: "https://github.com/laravel/framework.git",
                reference: "abc123def456",
              },
              dist: {
                type: "zip",
                url: "https://api.github.com/repos/laravel/framework/zipball/abc123def456",
                reference: "abc123def456",
                shasum: "abc123def456789",
              },
              time: "2023-02-14T10:00:00Z",
            },
            "10.1.0": {
              name: "laravel/framework",
              version: "10.1.0",
              license: ["MIT"],
              keywords: ["framework", "laravel"],
              authors: [
                {
                  name: "Taylor Otwell",
                  email: "taylor@laravel.com",
                  homepage: "https://github.com/taylorotwell",
                  role: "creator",
                },
              ],
              require: {
                php: "^8.1",
              },
              "require-dev": {},
              source: {
                type: "git",
                url: "https://github.com/laravel/framework.git",
                reference: "def456ghi789",
              },
              dist: {
                type: "zip",
                url: "https://api.github.com/repos/laravel/framework/zipball/def456ghi789",
                reference: "def456ghi789",
                shasum: "def456ghi789012",
              },
              time: "2023-03-14T10:00:00Z",
            },
          },
        },
      };

      vi.spyOn(client, "getJSON").mockResolvedValueOnce(mockResponse);

      const registry = await create("composer", undefined, client);
      const pkg = await registry.fetchPackage("laravel/framework");

      expect(pkg.name).toBe("laravel/framework");
      expect(pkg.description).toBe("The Laravel Framework.");
      expect(pkg.licenses).toBe("MIT");
      expect(pkg.repository).toContain("github.com/laravel/framework");
      expect(pkg.namespace).toBe("laravel");
      expect(pkg.latestVersion).toBe("10.1.0");
    });

    it("should skip dev-suffixed versions when resolving latest", async () => {
      const client = new Client();
      const mockResponse = {
        package: {
          name: "laravel/framework",
          description: "The Laravel Framework.",
          repository: "https://github.com/laravel/framework",
          keywords: [],
          versions: {
            "v12.x-dev": {
              name: "laravel/framework",
              version: "v12.x-dev",
              license: ["MIT"],
              authors: [],
              require: {},
              "require-dev": {},
              time: "2025-01-01T00:00:00Z",
            },
            "dev-master": {
              name: "laravel/framework",
              version: "dev-master",
              license: ["MIT"],
              authors: [],
              require: {},
              "require-dev": {},
              time: "2025-01-01T00:00:00Z",
            },
            "11.5.1": {
              name: "laravel/framework",
              version: "11.5.1",
              license: ["MIT"],
              authors: [],
              require: {},
              "require-dev": {},
              time: "2025-01-01T00:00:00Z",
            },
          },
        },
      };

      vi.spyOn(client, "getJSON").mockResolvedValueOnce(mockResponse);

      const registry = await create("composer", undefined, client);
      const pkg = await registry.fetchPackage("laravel/framework");

      expect(pkg.latestVersion).toBe("11.5.1");
    });

    it("should fall back to first version when all versions are dev", async () => {
      const client = new Client();
      const mockResponse = {
        package: {
          name: "example/dev-only",
          description: "A dev-only package",
          repository: "",
          keywords: [],
          versions: {
            "dev-master": {
              name: "example/dev-only",
              version: "dev-master",
              license: ["MIT"],
              authors: [],
              require: {},
              "require-dev": {},
              time: "2025-01-01T00:00:00Z",
            },
            "1.x-dev": {
              name: "example/dev-only",
              version: "1.x-dev",
              license: ["MIT"],
              authors: [],
              require: {},
              "require-dev": {},
              time: "2025-01-02T00:00:00Z",
            },
          },
        },
      };

      vi.spyOn(client, "getJSON").mockResolvedValueOnce(mockResponse);

      const registry = await create("composer", undefined, client);
      const pkg = await registry.fetchPackage("example/dev-only");

      expect(["dev-master", "1.x-dev"]).toContain(pkg.latestVersion);
    });

    it("should throw NotFoundError for missing packagist package", async () => {
      const client = new Client();

      vi.spyOn(client, "getJSON").mockRejectedValueOnce(
        new HTTPError(404, "https://mock/not-found", "Not Found"),
      );

      const registry = await create("composer", undefined, client);

      await expect(registry.fetchPackage("nonexistent/package")).rejects.toThrow(NotFoundError);
    });

    it("should fetch packagist versions with licenses", async () => {
      const client = new Client();
      const mockResponse = {
        package: {
          name: "laravel/framework",
          description: "The Laravel Framework.",
          repository: "https://github.com/laravel/framework",
          keywords: ["framework", "laravel"],
          versions: {
            "10.0.0": {
              name: "laravel/framework",
              version: "10.0.0",
              license: ["MIT"],
              keywords: ["framework", "laravel"],
              authors: [],
              require: {},
              "require-dev": {},
              source: {
                type: "git",
                url: "https://github.com/laravel/framework.git",
                reference: "abc123def456",
              },
              dist: {
                type: "zip",
                url: "https://api.github.com/repos/laravel/framework/zipball/abc123def456",
                reference: "abc123def456",
                shasum: "abc123def456789",
              },
              time: "2023-02-14T10:00:00Z",
            },
            "10.1.0": {
              name: "laravel/framework",
              version: "10.1.0",
              license: ["MIT", "Apache-2.0"],
              keywords: ["framework", "laravel"],
              authors: [],
              require: {},
              "require-dev": {},
              source: {
                type: "git",
                url: "https://github.com/laravel/framework.git",
                reference: "def456ghi789",
              },
              dist: {
                type: "zip",
                url: "https://api.github.com/repos/laravel/framework/zipball/def456ghi789",
                reference: "def456ghi789",
                shasum: "def456ghi789012",
              },
              time: "2023-03-14T10:00:00Z",
            },
          },
        },
      };

      vi.spyOn(client, "getJSON").mockResolvedValueOnce(mockResponse);

      const registry = await create("composer", undefined, client);
      const versions = await registry.fetchVersions("laravel/framework");

      expect(versions).toHaveLength(2);
      expect(versions[0].number).toBe("10.0.0");
      expect(versions[0].licenses).toBe("MIT");
      expect(versions[0].integrity).toContain("sha1");
      expect(versions[1].number).toBe("10.1.0");
      expect(versions[1].licenses).toContain("MIT");
      expect(versions[1].licenses).toContain("Apache-2.0");
    });
  });
});
