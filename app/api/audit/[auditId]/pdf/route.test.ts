import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { createRequire, register } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const routePath = join(here, "route.ts");
const routeUrl = pathToFileURL(routePath).href;
const routeSource = readFileSync(routePath, "utf8");
const gbpSummaryUrl = pathToFileURL(
  join(here, "../../../../../lib/waas/services/audit-engine/gbp-summary.ts"),
).href;

// Shared Helvetica (WinAnsi / Windows-1252) allowlist rule (mirrors
// NON_WINANSI_PDF_GLYPHS in route.ts): permits safe whitespace (\t, \n, \r),
// printable ASCII (U+0020–U+007E), printable Latin-1 Supplement (U+00A0–U+00FF,
// including é, ü, £, ©, ®, ·), and the 27 WinAnsi extension code points
// (including €, ™, —, –, •, …, curly quotes). Everything else (█ ░ ★ ←, emoji,
// CJK, Arabic, Cyrillic, etc.) is rejected.
const FORBIDDEN_PDF_GLYPHS =
  /[^\t\n\r\u0020-\u007E\u00A0-\u00FF\u0152\u0153\u0160\u0161\u0178\u017D\u017E\u0192\u02C6\u02DC\u2013\u2014\u2018-\u201A\u201C-\u201E\u2020-\u2022\u2026\u2030\u2039\u203A\u20AC\u2122]/gu;

describe("PDF route glyph guard", () => {
  it("contains only glyphs in built-in Helvetica's WinAnsi repertoire (no █ ░ ★ ←, emoji, or non-Latin scripts)", () => {
    const matches = routeSource.match(FORBIDDEN_PDF_GLYPHS);
    assert.equal(
      matches,
      null,
      `Found unsupported glyph(s) in route.ts: ${matches ? [...new Set(matches)].join(" ") : ""}`,
    );
  });
});

// ---------------------------------------------------------------------------
// Entry-level null safety tests for GET /api/audit/[auditId]/pdf
// ---------------------------------------------------------------------------

interface MockResponse {
  status: number;
  body: unknown;
  headers: Record<string, string>;
}

interface RouteHarness {
  GET: (
    req: { nextUrl: URL },
    context: { params: Promise<{ auditId: string }> },
  ) => Promise<MockResponse>;
  setAudit: (audit: Record<string, unknown>) => void;
  getDrawnTexts: () => string[];
}

const MOCK_STORE_KEY = "__rankedceo_pdf_route_test_mocks__";

const MOCK_EXPORT_NAMES: Record<string, string[]> = {
  "next/server": ["NextRequest", "NextResponse"],
  pdfkit: ["default"],
  "@/lib/waas/supabase": ["getWaasAdminClient"],
  "@/lib/supabase/server": ["createClient"],
  "@/lib/waas/audit-access-server": ["authorizeAuditAccess"],
  "@/lib/waas/audit-share-token": ["signAuditToken"],
  "@/lib/waas/services/audit-engine/findings": ["rankOpportunities"],
  "@/lib/waas/services/audit-engine/gbp-summary": [
    "gbpSummaryLines",
    "NAP_STATUS_LABEL",
  ],
  "@/lib/waas/services/audit-engine/scoring": ["getDisplayScore"],
};

let cachedHarness: Promise<RouteHarness> | undefined;

function loadRouteHarness(): Promise<RouteHarness> {
  if (cachedHarness) return cachedHarness;

  cachedHarness = (async () => {
    let currentAudit: Record<string, unknown> = {};
    let drawnTexts: string[] = [];

    class MockPDFDocument extends EventEmitter {
      y: number;
      private readonly margin: number;

      constructor(opts?: { margin?: number }) {
        super();
        this.margin = opts?.margin ?? 40;
        this.y = this.margin;
        drawnTexts = [];
      }

      addPage(): this {
        this.y = this.margin;
        return this;
      }

      moveTo(): this {
        return this;
      }

      lineTo(): this {
        return this;
      }

      strokeColor(): this {
        return this;
      }

      lineWidth(): this {
        return this;
      }

      stroke(): this {
        return this;
      }

      rect(): this {
        return this;
      }

      fillColor(): this {
        return this;
      }

      fill(): this {
        return this;
      }

      fontSize(): this {
        return this;
      }

      font(): this {
        return this;
      }

      text(text: unknown, _x?: number, y?: number): this {
        assert.equal(
          typeof text,
          "string",
          `Expected string passed to doc.text, got ${typeof text}`,
        );
        drawnTexts.push(text as string);
        if (typeof y === "number") {
          this.y = y + 12;
        } else {
          this.y += 12;
        }
        return this;
      }

      moveDown(lines = 1): this {
        this.y += lines * 12;
        return this;
      }

      heightOfString(text: unknown): number {
        assert.equal(
          typeof text,
          "string",
          `Expected string passed to doc.heightOfString, got ${typeof text}`,
        );
        return 12;
      }

      end(): void {
        queueMicrotask(() => {
          this.emit("data", Buffer.from(`%PDF-1.4\n${drawnTexts.join("\n")}`));
          this.emit("end");
        });
      }
    }

    class MockNextResponse {
      status: number;
      body: unknown;
      headers: Record<string, string>;

      constructor(
        body: unknown,
        init?: { status?: number; headers?: Record<string, string> },
      ) {
        this.status = init?.status ?? 200;
        this.body = body;
        this.headers = init?.headers ?? {};
      }

      static json(
        body: unknown,
        init?: { status?: number; headers?: Record<string, string> },
      ): MockNextResponse {
        return new MockNextResponse(body, init);
      }
    }

    const gbpSummaryMod = (await import(gbpSummaryUrl)) as {
      gbpSummaryLines: (gbp: unknown) => string[];
      NAP_STATUS_LABEL: Record<string, string>;
    };

    const mocks: Record<string, Record<string, unknown>> = {
      "next/server": {
        __esModule: true,
        NextRequest: class MockNextRequest {},
        NextResponse: MockNextResponse,
      },
      pdfkit: {
        __esModule: true,
        default: MockPDFDocument,
      },
      "@/lib/waas/supabase": {
        __esModule: true,
        getWaasAdminClient: () => ({
          from: () => ({
            select: () => ({
              eq: () => ({
                single: async () => ({ data: currentAudit, error: null }),
              }),
            }),
          }),
        }),
      },
      "@/lib/supabase/server": {
        __esModule: true,
        createClient: async () => ({
          auth: {
            getUser: async () => ({ data: { user: null } }),
          },
        }),
      },
      "@/lib/waas/audit-access-server": {
        __esModule: true,
        authorizeAuditAccess: async () => ({ allowed: true }),
      },
      "@/lib/waas/audit-share-token": {
        __esModule: true,
        signAuditToken: () => "mock-token",
      },
      "@/lib/waas/services/audit-engine/findings": {
        __esModule: true,
        rankOpportunities: (items: Array<{ type: string; estimated_impact?: string }>) => {
          // Mirrors findings.ts: dereferences type & estimated_impact strings.
          for (const item of items) {
            item.type.toLowerCase();
            if (item.estimated_impact != null) {
              item.estimated_impact.toLowerCase();
            }
          }
          return items;
        },
      },
      "@/lib/waas/services/audit-engine/gbp-summary": {
        __esModule: true,
        gbpSummaryLines: gbpSummaryMod.gbpSummaryLines,
        NAP_STATUS_LABEL: gbpSummaryMod.NAP_STATUS_LABEL,
      },
      "@/lib/waas/services/audit-engine/scoring": {
        __esModule: true,
        getDisplayScore: (summary: {
          overall_score?: number;
          score_version?: number;
          seo_score?: number;
          performance_score?: number;
          technical_score?: number;
          overall_score_components?: Array<{
            label: string;
            score: number | null;
            weight: number;
            measured: boolean;
          }>;
        }) => {
          const toGrade = (val: number) =>
            val >= 90 ? "A" : val >= 80 ? "B" : val >= 70 ? "C" : val >= 60 ? "D" : "F";

          // Mirrors scoring.ts: maps overall_score_components and dereferences
          // each entry, throwing if entries are null or scores are non-numeric.
          if (summary.overall_score_components && summary.overall_score_components.length > 0) {
            const components = summary.overall_score_components.map((c) => {
              if (c.measured && typeof c.score !== "number") {
                throw new TypeError(`Expected numeric score, got ${typeof c.score}`);
              }
              return {
                label: c.label,
                score: c.score,
                weight: c.weight,
                measured: c.measured,
              };
            });
            const measured = components.filter(
              (c) => c.measured && typeof c.score === "number",
            );
            const totalW = measured.reduce((sum, c) => sum + c.weight, 0);
            const weighted =
              totalW > 0
                ? Math.round(
                    measured.reduce(
                      (sum, c) => sum + (c.score as number) * c.weight,
                      0,
                    ) / totalW,
                  )
                : Math.round(summary.overall_score ?? 0);
            return {
              score: weighted,
              grade: toGrade(weighted),
              components,
              notMeasured: components
                .filter((c) => !c.measured)
                .map((c) => c.label),
            };
          }

          // Mirrors scoring.ts legacy recompute branch: if score_version or
          // legacy component fields remain when overall_score_components is
          // absent, recompute a weighted score from legacy component fields.
          const legacyScores = [
            summary.seo_score,
            summary.performance_score,
            summary.technical_score,
          ].filter((v): v is number => typeof v === "number" && Number.isFinite(v));
          if (legacyScores.length > 0) {
            const recomputed = Math.round(
              legacyScores.reduce((sum, v) => sum + v, 0) / legacyScores.length,
            );
            return {
              score: recomputed,
              grade: toGrade(recomputed),
              components: [],
              notMeasured: [],
            };
          }

          // Stored-score path when no components or legacy component fields are present.
          const plain = Math.round(summary.overall_score ?? 0);
          return {
            score: plain,
            grade: toGrade(plain),
            components: [],
            notMeasured: [],
          };
        },
      },
    };

    (globalThis as unknown as Record<symbol, unknown>)[
      Symbol.for(MOCK_STORE_KEY)
    ] = mocks;

    // Register an ESM loader hook (scoped to route.ts only) so Node 24 native
    // ESM and ESM tsx runs resolve route.ts's imports to our in-memory mocks.
    const hookSource = `
      const ROUTE_URL_DECODED = decodeURI(${JSON.stringify(routeUrl)});
      const EXPORT_MAP = ${JSON.stringify(MOCK_EXPORT_NAMES)};
      const STORE_KEY = ${JSON.stringify(MOCK_STORE_KEY)};

      export async function resolve(specifier, context, nextResolve) {
        if (
          Object.prototype.hasOwnProperty.call(EXPORT_MAP, specifier) &&
          context.parentURL &&
          decodeURI(context.parentURL).split("?")[0] === ROUTE_URL_DECODED
        ) {
          return {
            url: "pdf-route-mock:" + encodeURIComponent(specifier),
            shortCircuit: true,
          };
        }
        return nextResolve(specifier, context);
      }

      export async function load(url, context, nextLoad) {
        if (url.startsWith("pdf-route-mock:")) {
          const spec = decodeURIComponent(url.slice("pdf-route-mock:".length));
          const names = EXPORT_MAP[spec] || [];
          const lines = [
            "const m = globalThis[Symbol.for(" + JSON.stringify(STORE_KEY) + ")][" + JSON.stringify(spec) + "];",
          ];
          for (const name of names) {
            if (name === "default") {
              lines.push("export default m.default;");
            } else {
              lines.push("export const " + name + " = m[" + JSON.stringify(name) + "];");
            }
          }
          return {
            format: "module",
            source: lines.join("\\n"),
            shortCircuit: true,
          };
        }
        return nextLoad(url, context);
      }
    `;
    register(`data:text/javascript,${encodeURIComponent(hookSource)}`);

    // Also intercept CJS require() during the initial import of route.ts so
    // tsx running in CJS mode (package without "type": "module") uses the same mocks.
    const req = createRequire(import.meta.url);
    const cjsModule = req("node:module") as {
      _load?: (request: string, parent: unknown, isMain: boolean) => unknown;
    };
    const origLoad = cjsModule._load;
    if (typeof origLoad === "function") {
      cjsModule._load = function patchedLoad(
        this: unknown,
        request: string,
        parent: unknown,
        isMain: boolean,
      ): unknown {
        if (Object.prototype.hasOwnProperty.call(mocks, request)) {
          return mocks[request];
        }
        return origLoad.call(this, request, parent, isMain);
      };
    }

    let routeMod: { GET: RouteHarness["GET"] };
    try {
      routeMod = (await import(routeUrl)) as { GET: RouteHarness["GET"] };
    } finally {
      if (typeof origLoad === "function") {
        cjsModule._load = origLoad;
      }
    }

    return {
      GET: routeMod.GET,
      setAudit: (audit) => {
        currentAudit = audit;
      },
      getDrawnTexts: () => [...drawnTexts],
    };
  })();

  return cachedHarness;
}

function makeAudit(reportData: Record<string, unknown>) {
  return {
    id: "0351bebf-db92-45f4-a515-867d1783de07",
    target_url: "https://example.com",
    completed_at: "2026-12-28T00:00:00.000Z",
    report_data: reportData,
  };
}

describe("PDF route entry-level null safety", () => {
  it("skips null/non-object entries in technical_issues without throwing", async () => {
    const harness = await loadRouteHarness();

    // Only malformed entries -> 200 PDF, section omitted cleanly
    harness.setAudit(
      makeAudit({
        technical_issues: [null, "bad-entry", 123, []],
      }),
    );
    const emptyRes = await harness.GET(
      { nextUrl: new URL("https://example.com/api/audit/0351bebf/pdf?token=ok") },
      { params: Promise.resolve({ auditId: "0351bebf-db92-45f4-a515-867d1783de07" }) },
    );
    assert.equal(emptyRes.status, 200);
    assert.ok(Buffer.isBuffer(emptyRes.body));
    assert.ok((emptyRes.body as Buffer).toString("utf8").startsWith("%PDF-"));
    const emptyTexts = harness.getDrawnTexts();
    assert.ok(!emptyTexts.includes("Technical Issues"));

    // Mixed [null] + valid + non-string description entries -> 200 PDF, valid rendered cleanly
    harness.setAudit(
      makeAudit({
        technical_issues: [
          null,
          "bad-entry",
          { description: "Missing canonical tag", severity: "high" },
          { description: 503, severity: null },
        ],
      }),
    );
    const mixedRes = await harness.GET(
      { nextUrl: new URL("https://example.com/api/audit/0351bebf/pdf?token=ok") },
      { params: Promise.resolve({ auditId: "0351bebf-db92-45f4-a515-867d1783de07" }) },
    );
    assert.equal(mixedRes.status, 200);
    assert.ok(Buffer.isBuffer(mixedRes.body));
    assert.ok((mixedRes.body as Buffer).toString("utf8").startsWith("%PDF-"));
    const mixedTexts = harness.getDrawnTexts();
    assert.ok(mixedTexts.includes("Technical Issues"));
    assert.ok(mixedTexts.includes("HIGH"));
    assert.ok(mixedTexts.includes("Missing canonical tag"));
    assert.ok(mixedTexts.includes("503"));
    assert.ok(!mixedTexts.includes("bad-entry"));
  });

  it("skips null/non-object entries in local_pack.places and guards place fields without throwing", async () => {
    const harness = await loadRouteHarness();

    // Only [null] place -> 200 PDF, section omitted cleanly
    harness.setAudit(
      makeAudit({
        local_pack: {
          keyword: "plumber austin",
          target: { position: null, title: null },
          places: [null, "not-an-object", []],
        },
      }),
    );
    const emptyRes = await harness.GET(
      { nextUrl: new URL("https://example.com/api/audit/0351bebf/pdf?token=ok") },
      { params: Promise.resolve({ auditId: "0351bebf-db92-45f4-a515-867d1783de07" }) },
    );
    assert.equal(emptyRes.status, 200);
    assert.ok(Buffer.isBuffer(emptyRes.body));
    assert.ok((emptyRes.body as Buffer).toString("utf8").startsWith("%PDF-"));
    const emptyTexts = harness.getDrawnTexts();
    assert.ok(!emptyTexts.includes("Google Maps Visibility"));

    // Mixed [null] + valid place + partial/malformed-field place -> 200 PDF, sane output
    harness.setAudit(
      makeAudit({
        local_pack: {
          keyword: "plumber austin",
          target: { position: 1, title: "Acme Plumbing" },
          places: [
            null,
            "bad-place",
            { position: 1, title: "Acme Plumbing", rating: 4.8 },
            { position: null, title: null, rating: {} },
          ],
        },
      }),
    );
    const mixedRes = await harness.GET(
      { nextUrl: new URL("https://example.com/api/audit/0351bebf/pdf?token=ok") },
      { params: Promise.resolve({ auditId: "0351bebf-db92-45f4-a515-867d1783de07" }) },
    );
    assert.equal(mixedRes.status, 200);
    assert.ok(Buffer.isBuffer(mixedRes.body));
    assert.ok((mixedRes.body as Buffer).toString("utf8").startsWith("%PDF-"));
    const mixedTexts = harness.getDrawnTexts();
    assert.ok(mixedTexts.includes("Google Maps Visibility"));
    assert.ok(mixedTexts.includes("#1"));
    assert.ok(mixedTexts.includes("Acme Plumbing  (your site)"));
    assert.ok(mixedTexts.includes("4.8/5"));
    assert.ok(mixedTexts.includes("#2"));
    assert.ok(mixedTexts.includes("—"));
    assert.ok(!mixedTexts.some((t) => t.includes("undefined") || t.includes("[object Object]")));
  });

  it("coerces malformed opportunity fields (e.g., object description) before heightOfString/text without throwing", async () => {
    const harness = await loadRouteHarness();

    harness.setAudit(
      makeAudit({
        opportunities: [
          { type: "x", description: {} },
          { type: "y", title: {}, description: "Add schema markup", estimated_impact: {} },
          { type: "z", title: "Improve title tags", description: "Desc", estimated_impact: "high" },
          null,
          { type: 123, description: "ignored non-string type" },
        ],
      }),
    );
    const res = await harness.GET(
      { nextUrl: new URL("https://example.com/api/audit/0351bebf/pdf?token=ok") },
      { params: Promise.resolve({ auditId: "0351bebf-db92-45f4-a515-867d1783de07" }) },
    );
    assert.equal(res.status, 200);
    assert.ok(Buffer.isBuffer(res.body));
    assert.ok((res.body as Buffer).toString("utf8").startsWith("%PDF-"));
    const texts = harness.getDrawnTexts();
    assert.ok(texts.includes("Top Opportunities"));
    assert.ok(texts.includes("x"));
    assert.ok(texts.includes("Add schema markup"));
    assert.ok(texts.includes("Improve title tags"));
    assert.ok(texts.includes("HIGH"));
    assert.ok(
      !texts.some(
        (t) =>
          t.includes("[object Object]") ||
          t.includes("[OBJECT OBJECT]") ||
          t.includes("undefined") ||
          t.includes("NaN"),
      ),
    );
  });

  it("coerces non-string gap_analysis.nationalCompetitorNote without throwing", async () => {
    const harness = await loadRouteHarness();

    // Object nationalCompetitorNote -> 200 PDF, omitted cleanly (no throw, no [object Object])
    harness.setAudit(
      makeAudit({
        leaderboard: [
          { rank: 1, domain: "rival.com", bestPosition: 1, isTarget: false },
        ],
        gap_analysis: {
          nationalCompetitorNote: { note: "National chains dominate" },
        },
      }),
    );
    const objRes = await harness.GET(
      { nextUrl: new URL("https://example.com/api/audit/0351bebf/pdf?token=ok") },
      { params: Promise.resolve({ auditId: "0351bebf-db92-45f4-a515-867d1783de07" }) },
    );
    assert.equal(objRes.status, 200);
    assert.ok(Buffer.isBuffer(objRes.body));
    assert.ok((objRes.body as Buffer).toString("utf8").startsWith("%PDF-"));
    const objTexts = harness.getDrawnTexts();
    assert.ok(objTexts.includes("Google Ranking Leaderboard"));
    assert.ok(
      !objTexts.some(
        (t) => t.includes("[object Object]") || t.includes("undefined"),
      ),
    );

    // Valid string nationalCompetitorNote -> rendered unchanged
    harness.setAudit(
      makeAudit({
        leaderboard: [
          { rank: 1, domain: "rival.com", bestPosition: 1, isTarget: false },
        ],
        gap_analysis: {
          nationalCompetitorNote: "National directories hold top 3 spots.",
        },
      }),
    );
    const validRes = await harness.GET(
      { nextUrl: new URL("https://example.com/api/audit/0351bebf/pdf?token=ok") },
      { params: Promise.resolve({ auditId: "0351bebf-db92-45f4-a515-867d1783de07" }) },
    );
    assert.equal(validRes.status, 200);
    assert.ok(Buffer.isBuffer(validRes.body));
    assert.ok((validRes.body as Buffer).toString("utf8").startsWith("%PDF-"));
    const validTexts = harness.getDrawnTexts();
    assert.ok(validTexts.includes("National directories hold top 3 spots."));
  });

  it("handles a mixed-malformed report exercising multiple sections at once without throwing", async () => {
    const harness = await loadRouteHarness();

    harness.setAudit(
      makeAudit({
        summary: {
          top_search_result: { keyword: {}, position: {} },
          bottom_search_result: { keyword: 42, position: "not-a-number" },
          mean_position: {},
          measured_keywords: {},
        },
        keywords_used: [null, {}, [], "plumber austin", 99],
        leaderboard: [
          null,
          {
            rank: {},
            domain: {},
            url: "https://fallback.example",
            bestPosition: {},
            isTarget: false,
          },
          {
            rank: 2,
            domain: {},
            url: {},
            bestPosition: "5",
            isTarget: true,
          },
        ],
        gap_analysis: {
          nationalCompetitorNote: ["unexpected", "array"],
        },
        local_pack: {
          keyword: {},
          target: { position: {}, title: {} },
          places: [
            { position: {}, title: {}, rating: {} },
            { position: 2, title: "Valid Co", rating: "4.5" },
          ],
        },
        gbp: {
          score: {},
          found: true,
        },
        page_speed_full: {
          mobile: {
            lcp: {},
            cls: {},
            categoryScores: { performance: { score: {} } },
          },
          desktop: {
            lcp: "bad",
            cls: [],
          },
        },
        opportunities: [
          null,
          { type: "missing_meta", title: {}, description: {}, estimated_impact: {} },
          { type: "speed", description: "Optimize hero image", estimated_impact: "high" },
        ],
        technical_issues: [
          { description: {}, title: "SSL issue", severity: {} },
          { description: {}, severity: "critical" },
        ],
      }),
    );

    const res = await harness.GET(
      { nextUrl: new URL("https://example.com/api/audit/0351bebf/pdf?token=ok") },
      { params: Promise.resolve({ auditId: "0351bebf-db92-45f4-a515-867d1783de07" }) },
    );
    assert.equal(res.status, 200);
    assert.ok(Buffer.isBuffer(res.body));
    assert.ok((res.body as Buffer).toString("utf8").startsWith("%PDF-"));

    const texts = harness.getDrawnTexts();
    assert.ok(texts.includes('Rankings for: "plumber austin"'));
    assert.ok(texts.includes("https://fallback.example"));
    assert.ok(texts.includes("Not ranked"));
    assert.ok(texts.includes("—  (your site)"));
    assert.ok(texts.includes("Position 5"));
    assert.ok(texts.includes("Valid Co"));
    assert.ok(texts.includes("4.5/5"));
    assert.ok(texts.includes("plumber austin  ·  99"));
    assert.ok(texts.includes("Optimize hero image"));
    assert.ok(texts.includes("HIGH"));
    assert.ok(texts.includes("SSL issue"));
    assert.ok(texts.includes("CRITICAL"));
    assert.ok(texts.includes("N/A"));
    assert.ok(
      !texts.some(
        (t) =>
          t.includes("[object Object]") ||
          t.includes("[OBJECT OBJECT]") ||
          t.includes("undefined") ||
          t.includes("NaN"),
      ),
    );
  });

  it("strips emoji and unsupported Helvetica glyphs from report strings while preserving ASCII/Latin-1 text", async () => {
    const harness = await loadRouteHarness();

    harness.setAudit(
      makeAudit({
        summary: {
          overall_score: 78,
          top_search_result: { keyword: "café plumber 👍🏽", position: 2 },
          bottom_search_result: { keyword: "drain cleaning ✅", position: 18 },
        },
        keywords_used: [
          "🔥 plumber austin ★",
          "café naïve ©®™",
          "👨‍👩‍👧‍👦 family dentist 🇺🇸",
          "🚀🚀",
        ],
        leaderboard: [
          {
            rank: 1,
            domain: "★rival🔥.com",
            bestPosition: 1,
            isTarget: false,
          },
        ],
        gap_analysis: {
          nationalCompetitorNote: "🚀 National chains ← dominate █░",
        },
        local_pack: {
          keyword: "🔥 plumber austin",
          target: { position: 1, title: "★ Acme® Plumbing 🔥" },
          places: [
            { position: 1, title: "★ Acme® Plumbing 🔥", rating: 4.9 },
          ],
        },
        gbp: {
          found: true,
          score: 82,
          keyword: "🔥 plumber austin",
          places_checked: 10,
          place: {
            position: 1,
            title: "★ Acme® Plumbing ❤️",
            category: "Plumber 🚀",
            rating: 4.9,
            rating_count: 42,
          },
          completeness: {
            score: 85,
            missing: ["📸 photos", "hours"],
          },
        },
        opportunities: [
          {
            type: "seo",
            title: "🚀 Boost title tags ★",
            description: "Fix meta 🔥",
            estimated_impact: "high",
          },
        ],
        technical_issues: [
          {
            description: "⚠️ Slow LCP ← fix now █",
            severity: "high",
          },
        ],
      }),
    );

    const res = await harness.GET(
      { nextUrl: new URL("https://example.com/api/audit/0351bebf/pdf?token=ok") },
      { params: Promise.resolve({ auditId: "0351bebf-db92-45f4-a515-867d1783de07" }) },
    );
    assert.equal(res.status, 200);
    assert.ok(Buffer.isBuffer(res.body));
    const pdfText = (res.body as Buffer).toString("utf8");
    assert.ok(pdfText.startsWith("%PDF-"));

    // No forbidden glyphs or emoji bytes anywhere in the rendered PDF text
    assert.equal(
      pdfText.match(FORBIDDEN_PDF_GLYPHS),
      null,
      `Rendered PDF text still contains forbidden glyphs: ${pdfText.match(FORBIDDEN_PDF_GLYPHS)?.join(" ")}`,
    );
    assert.equal(
      pdfText.match(/[\u{1F000}-\u{1FFFF}]/u),
      null,
      "Rendered PDF text must not contain supplementary-plane emoji bytes",
    );

    // Well-formed ASCII / Latin-1 / WinAnsi text passes through unchanged
    assert.ok(pdfText.includes("café naïve ©®™"));
    assert.ok(pdfText.includes("Acme® Plumbing"));
    assert.ok(pdfText.includes("Boost title tags"));
    assert.ok(pdfText.includes("Slow LCP"));
    assert.ok(pdfText.includes("National chains"));
    assert.ok(pdfText.includes("photos"));
    assert.ok(pdfText.includes("hours"));
  });

  it("degrades malformed overall_score_components to the fallback plain score without throwing and preserves well-formed components", async () => {
    const harness = await loadRouteHarness();

    // Malformed components: null entries + string scores -> fallback to plain overall_score (64)
    harness.setAudit(
      makeAudit({
        summary: {
          overall_score: 64,
          overall_score_components: [
            null,
            {
              key: "rankings",
              label: "Search Rankings",
              score: "85",
              weight: 0.5,
              measured: true,
            },
            {
              key: "speed",
              label: "Page Speed",
              score: "not-a-number",
              weight: 0.5,
              measured: true,
            },
          ],
        },
      }),
    );
    const malformedRes = await harness.GET(
      { nextUrl: new URL("https://example.com/api/audit/0351bebf/pdf?token=ok") },
      { params: Promise.resolve({ auditId: "0351bebf-db92-45f4-a515-867d1783de07" }) },
    );
    assert.equal(malformedRes.status, 200);
    assert.ok(Buffer.isBuffer(malformedRes.body));
    assert.ok((malformedRes.body as Buffer).toString("utf8").startsWith("%PDF-"));
    const malformedTexts = harness.getDrawnTexts();
    assert.ok(malformedTexts.includes("64"));
    assert.ok(malformedTexts.includes("D"));
    assert.ok(!malformedTexts.some((t) => t.includes("Search Rankings")));

    // Non-array overall_score_components -> fallback to plain overall_score (58)
    harness.setAudit(
      makeAudit({
        summary: {
          overall_score: 58,
          overall_score_components: "corrupted-json",
        },
      }),
    );
    const nonArrayRes = await harness.GET(
      { nextUrl: new URL("https://example.com/api/audit/0351bebf/pdf?token=ok") },
      { params: Promise.resolve({ auditId: "0351bebf-db92-45f4-a515-867d1783de07" }) },
    );
    assert.equal(nonArrayRes.status, 200);
    assert.ok(Buffer.isBuffer(nonArrayRes.body));
    assert.ok((nonArrayRes.body as Buffer).toString("utf8").startsWith("%PDF-"));
    assert.ok(harness.getDrawnTexts().includes("58"));

    // Well-formed overall_score_components -> passed straight through unchanged
    harness.setAudit(
      makeAudit({
        summary: {
          overall_score: 50,
          overall_score_components: [
            {
              key: "rankings",
              label: "Search Rankings",
              score: 90,
              weight: 0.6,
              measured: true,
            },
            {
              key: "speed",
              label: "Page Speed",
              score: 70,
              weight: 0.4,
              measured: true,
            },
          ],
        },
      }),
    );
    const validRes = await harness.GET(
      { nextUrl: new URL("https://example.com/api/audit/0351bebf/pdf?token=ok") },
      { params: Promise.resolve({ auditId: "0351bebf-db92-45f4-a515-867d1783de07" }) },
    );
    assert.equal(validRes.status, 200);
    assert.ok(Buffer.isBuffer(validRes.body));
    assert.ok((validRes.body as Buffer).toString("utf8").startsWith("%PDF-"));
    const validTexts = harness.getDrawnTexts();
    assert.ok(validTexts.includes("82"));
    assert.ok(validTexts.includes("B"));
    assert.ok(validTexts.includes("Search Rankings (60%)"));
    assert.ok(validTexts.includes("90/100"));
    assert.ok(validTexts.includes("Page Speed (40%)"));
    assert.ok(validTexts.includes("70/100"));
  });

  it("sanitizes malformed nested GBP and opportunity inputs before calling imported helpers", async () => {
    const harness = await loadRouteHarness();

    harness.setAudit(
      makeAudit({
        gbp: {
          found: true,
          score: 70,
          keyword: { toString: "boom" },
          places_checked: { valueOf: "boom", toString: "boom" },
          place: {
            position: 1,
            title: { toString: "boom" },
            category: { toString: "boom" },
            rating: 4.5,
            rating_count: 12,
          },
          completeness: "not-an-object",
          nap: {
            status: { toString: "boom" },
            phone: "mismatch",
            site: "not-an-object",
            gbp: 123,
          },
          review_gap: "not-an-object",
        },
        opportunities: [
          {
            type: "speed",
            description: { toString: "boom" },
            estimated_impact: { toString: "boom" },
          },
        ],
      }),
    );

    const res = await harness.GET(
      { nextUrl: new URL("https://example.com/api/audit/0351bebf/pdf?token=ok") },
      { params: Promise.resolve({ auditId: "0351bebf-db92-45f4-a515-867d1783de07" }) },
    );
    assert.equal(res.status, 200);
    assert.ok(Buffer.isBuffer(res.body));
    assert.ok((res.body as Buffer).toString("utf8").startsWith("%PDF-"));
    const texts = harness.getDrawnTexts();
    assert.ok(texts.includes("Profile score: 70/100"));
    assert.ok(texts.includes("speed"));
    assert.ok(
      !texts.some(
        (t) =>
          t.includes("[object Object]") ||
          t.includes("NaN") ||
          t.includes("undefined"),
      ),
    );
  });

  it("drops CJK, Arabic, and Cyrillic characters via WinAnsi allowlist while keeping Latin/WinAnsi text intact", async () => {
    const harness = await loadRouteHarness();

    harness.setAudit(
      makeAudit({
        summary: {
          overall_score: 76,
          top_search_result: {
            keyword: "café über £50 €99 東京",
            position: 3,
          },
          bottom_search_result: {
            keyword: "سباكة الرياض drain",
            position: 14,
          },
        },
        keywords_used: [
          "東京 ラーメン",
          "plumber 大阪",
          "سباكة austin",
          "Москва сантехник",
          "café über £50 €99 — résumé ©®™",
          "cafe\u0301",
        ],
        leaderboard: [
          {
            rank: 1,
            domain: "東京-plumber.com",
            bestPosition: 1,
            isTarget: false,
          },
        ],
        gap_analysis: {
          nationalCompetitorNote: "Москва notes — £50 / €99 résumé",
        },
        local_pack: {
          keyword: "سباكة plumber",
          target: { position: 1, title: "Café Über 東京" },
          places: [
            { position: 1, title: "Café Über 東京", rating: 4.8 },
          ],
        },
        opportunities: [
          {
            type: "seo",
            title: "Improve résumé €99 £50 العربية",
            description: "Desc",
            estimated_impact: "high",
          },
        ],
        technical_issues: [
          {
            description: "Fix UTF-8 café ü — Кириллица 中文",
            severity: "high",
          },
        ],
      }),
    );

    const res = await harness.GET(
      { nextUrl: new URL("https://example.com/api/audit/0351bebf/pdf?token=ok") },
      { params: Promise.resolve({ auditId: "0351bebf-db92-45f4-a515-867d1783de07" }) },
    );
    assert.equal(res.status, 200);
    assert.ok(Buffer.isBuffer(res.body));
    const pdfText = (res.body as Buffer).toString("utf8");
    assert.ok(pdfText.startsWith("%PDF-"));

    // No characters outside built-in Helvetica's WinAnsi allowlist
    assert.equal(
      pdfText.match(FORBIDDEN_PDF_GLYPHS),
      null,
      `Found non-WinAnsi glyph(s) in PDF text: ${pdfText.match(FORBIDDEN_PDF_GLYPHS)?.join(" ")}`,
    );
    // Explicitly confirm no CJK, Arabic, or Cyrillic bytes remain
    assert.equal(
      pdfText.match(/[\u0400-\u04FF\u0600-\u06FF\u3000-\u9FFF\uAC00-\uD7AF]/u),
      null,
    );

    // Well-formed Latin / WinAnsi text (including é, ü, £, € and NFC-normalized é) is intact
    assert.ok(pdfText.includes("café über £50 €99 — résumé ©®™"));
    assert.ok(pdfText.includes("Café Über"));
    assert.ok(pdfText.includes("plumber"));
    assert.ok(pdfText.includes("austin"));
    assert.ok(pdfText.includes("£50 / €99 résumé"));
    assert.ok(pdfText.includes("Fix UTF-8 café ü —"));
  });

  it("forces the stored-score path when overall_score_components is malformed even if score_version and legacy fields are present", async () => {
    const harness = await loadRouteHarness();

    // Stored overall_score is 64, while legacy fields average to 95.
    // Malformed components must force the stored-score path (64), NOT recompute 95.
    harness.setAudit(
      makeAudit({
        summary: {
          overall_score: 64,
          score_version: 3,
          seo_score: 95,
          performance_score: 92,
          technical_score: 98,
          overall_score_components: [
            null,
            {
              key: "rankings",
              label: "Search Rankings",
              score: "bad",
              weight: 0.5,
              measured: true,
            },
          ],
        },
      }),
    );

    const malformedRes = await harness.GET(
      { nextUrl: new URL("https://example.com/api/audit/0351bebf/pdf?token=ok") },
      { params: Promise.resolve({ auditId: "0351bebf-db92-45f4-a515-867d1783de07" }) },
    );
    assert.equal(malformedRes.status, 200);
    assert.ok(Buffer.isBuffer(malformedRes.body));
    assert.ok((malformedRes.body as Buffer).toString("utf8").startsWith("%PDF-"));
    const malformedTexts = harness.getDrawnTexts();
    assert.ok(malformedTexts.includes("64"), "Expected stored overall score 64");
    assert.ok(malformedTexts.includes("D"), "Expected grade D for score 64");
    assert.ok(
      !malformedTexts.includes("95"),
      "Must not recompute legacy weighted score 95 when components are malformed",
    );

    // Well-formed legacy summary (no overall_score_components) passes through untouched
    harness.setAudit(
      makeAudit({
        summary: {
          overall_score: 50,
          seo_score: 90,
          performance_score: 80,
          technical_score: 85,
        },
      }),
    );
    const legacyRes = await harness.GET(
      { nextUrl: new URL("https://example.com/api/audit/0351bebf/pdf?token=ok") },
      { params: Promise.resolve({ auditId: "0351bebf-db92-45f4-a515-867d1783de07" }) },
    );
    assert.equal(legacyRes.status, 200);
    const legacyTexts = harness.getDrawnTexts();
    assert.ok(legacyTexts.includes("85"));
    assert.ok(legacyTexts.includes("B"));
  });

  it("degrades invalid nap.status ('broken') and empty { site: {}, gbp: {} } without emitting 'undefined'", async () => {
    const harness = await loadRouteHarness();

    harness.setAudit(
      makeAudit({
        gbp: {
          found: true,
          score: 72,
          keyword: "plumber austin",
          places_checked: 10,
          place: {
            position: 2,
            title: "Acme Plumbing",
            category: "Plumber",
            rating: 4.7,
            rating_count: 35,
          },
          nap: {
            status: "broken",
            phone: "mismatch",
            address: "mismatch",
            name: "mismatch",
            site: {},
            gbp: {},
          },
        },
      }),
    );

    const res = await harness.GET(
      { nextUrl: new URL("https://example.com/api/audit/0351bebf/pdf?token=ok") },
      { params: Promise.resolve({ auditId: "0351bebf-db92-45f4-a515-867d1783de07" }) },
    );
    assert.equal(res.status, 200);
    assert.ok(Buffer.isBuffer(res.body));
    const pdfText = (res.body as Buffer).toString("utf8");
    assert.ok(pdfText.startsWith("%PDF-"));

    assert.ok(
      pdfText.includes("Name, address and phone: Could not be compared."),
    );
    assert.ok(
      pdfText.includes("Phone on your website: not measured. On Google: not measured."),
    );
    assert.ok(
      pdfText.includes("Address on your website: not measured. On Google: not measured."),
    );
    assert.ok(
      pdfText.includes("Name on your website: not measured. On Google: not measured."),
    );
    assert.ok(!pdfText.includes("undefined"));
    assert.ok(!pdfText.includes("[object Object]"));
    assert.ok(!pdfText.includes("NaN"));
  });
});
