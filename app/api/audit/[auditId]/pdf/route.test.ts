import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const routeSource = readFileSync(join(here, "route.ts"), "utf8");

describe("PDF route glyph guard", () => {
  it("contains none of the glyphs that built-in Helvetica cannot render (█ ░ ★ ← or emoji)", () => {
    // Exclude © (U+00A9): Unicode classifies it as Extended_Pictographic,
    // but plain © is WinAnsi and renders cleanly in built-in Helvetica.
    const forbidden = /[█░★←]|(?!©)\p{Extended_Pictographic}/gu;
    const matches = routeSource.match(forbidden);
    assert.equal(
      matches,
      null,
      `Found unsupported glyph(s) in route.ts: ${matches ? [...new Set(matches)].join(" ") : ""}`,
    );
  });
});
