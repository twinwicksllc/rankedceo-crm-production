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
  "@/lib/waas/services/audit-engine/gbp-summary": ["gbpSummaryLines"],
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
        rankOpportunities: (items: unknown[]) => items,
      },
      "@/lib/waas/services/audit-engine/gbp-summary": {
        __esModule: true,
        gbpSummaryLines: () => [],
      },
      "@/lib/waas/services/audit-engine/scoring": {
        __esModule: true,
        getDisplayScore: () => ({
          score: 72,
          grade: "B",
          components: [],
          notMeasured: [],
        }),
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
});
