import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

describe("next.config.js", () => {
  it('lists "pdfkit" in serverExternalPackages so Turbopack does not bundle its .afm fonts', () => {
    const config = require("./next.config.js") as {
      serverExternalPackages?: unknown;
    };
    assert.ok(
      Array.isArray(config.serverExternalPackages),
      "expected nextConfig.serverExternalPackages to be an array",
    );
    assert.ok(
      config.serverExternalPackages.includes("pdfkit"),
      'expected nextConfig.serverExternalPackages to include "pdfkit"',
    );
  });
});
