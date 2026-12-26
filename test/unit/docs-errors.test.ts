import { createRequire } from "node:module";
import { HTTPError } from "../../src/core/errors.ts";

/** Nuxt auto-imports createError from the site's own h3. */
const requireDocs = createRequire(new URL("../../docs/package.json", import.meta.url));
const { createError } = requireDocs("h3") as {
  createError: (input: { readonly statusCode: number }) => Error;
};
const { toHttpError } = await vi.importActual<{ toHttpError: (error: unknown) => never }>(
  "../../docs/server/utils/query.ts",
);

describe("docs explorer errors", () => {
  beforeEach(() => {
    vi.stubGlobal("createError", createError);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reports a registry failure as 502 and names the upstream status and URL", () => {
    const error = new HTTPError(503, "https://registry.example/pkg", "unavailable");
    expect(() => toHttpError(error)).toThrow(
      expect.objectContaining({
        statusCode: 502,
        statusMessage: "The registry answered HTTP 503 for https://registry.example/pkg",
      }),
    );
  });

  it("preserves the explorer's own h3 error", () => {
    const error = createError({ statusCode: 429 });
    expect.assertions(1);
    try {
      toHttpError(error);
    } catch (caught) {
      expect(caught).toBe(error);
    }
  });
});
