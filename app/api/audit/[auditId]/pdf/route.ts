import { NextRequest, NextResponse } from "next/server";
import PDFDocument from "pdfkit";
import { getWaasAdminClient } from "@/lib/waas/supabase";
import { createClient } from "@/lib/supabase/server";
import { authorizeAuditAccess } from "@/lib/waas/audit-access-server";
import { signAuditToken } from "@/lib/waas/audit-share-token";
import type {
  AuditLocalPack,
  AuditOpportunity,
  AuditPageSpeed,
  AuditReportData,
  AuditTechnicalIssue,
  WaasAudit,
} from "@/lib/waas/types";
import { rankOpportunities } from "@/lib/waas/services/audit-engine/findings";
import {
  gbpSummaryLines,
  NAP_STATUS_LABEL,
} from "@/lib/waas/services/audit-engine/gbp-summary";
import { getDisplayScore } from "@/lib/waas/services/audit-engine/scoring";

/**
 * report_data as persisted by the audit engine. The engine stores a few fields
 * beyond the base AuditReportData shape (same extension the on-screen report uses
 * in app/audit/[auditId]/client.tsx). All are optional: this is DB JSON.
 */
interface PdfLeaderboardEntry {
  rank?: number;
  url?: string;
  domain?: string;
  bestPosition?: number | null;
  isTarget?: boolean;
}

interface PdfPageSpeedFull {
  mobile?: {
    lcp?: number | null;
    cls?: number | null;
    categoryScores?: { performance?: { score?: number | null } };
  };
  desktop?: { lcp?: number | null; cls?: number | null };
}

interface ExtendedReportData extends AuditReportData {
  keywords_used?: string[];
  leaderboard?: PdfLeaderboardEntry[];
  gap_analysis?: { nationalCompetitorNote?: string };
  local_pack?: AuditLocalPack | null;
  page_speed_full?: PdfPageSpeedFull;
}

type PdfDoc = InstanceType<typeof PDFDocument>;

/**
 * Issue rows are still read with legacy field names (title, impact) that the
 * audit engine does not emit (it emits type/description/severity); those
 * optional fields only make the existing lookups type-check. Opportunities are
 * read through rankOpportunities, which uses the real `estimated_impact`.
 */
type PdfOpportunity = AuditOpportunity & {
  title?: string;
};
type PdfTechIssue = Omit<AuditTechnicalIssue, "severity"> & {
  severity?: string;
  title?: string;
  impact?: string;
};

interface RequestContext {
  params: Promise<{ auditId: string }>;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Strict allowlist for built-in Helvetica (WinAnsi / Windows-1252) glyphs.
 * Permits safe whitespace (\t, \n, \r), printable ASCII (U+0020–U+007E),
 * printable Latin-1 Supplement (U+00A0–U+00FF, e.g. é, ü, £, ©, ®, ·), and
 * the 27 WinAnsi extension code points (e.g. €, ™, —, –, •, …, curly quotes).
 * Everything outside this repertoire (CJK, Arabic, Cyrillic, Hebrew, Greek,
 * emoji, ZWJ/VS/modifiers, block/star/arrow symbols, C0/C1 control chars) is
 * stripped.
 * Kept in sync with the glyph guard rule in route.test.ts.
 */
const NON_WINANSI_PDF_GLYPHS =
  /[^\t\n\r\u0020-\u007E\u00A0-\u00FF\u0152\u0153\u0160\u0161\u0178\u017D\u017E\u0192\u02C6\u02DC\u2013\u2014\u2018-\u201A\u201C-\u201E\u2020-\u2022\u2026\u2030\u2039\u203A\u20AC\u2122]/gu;

/**
 * Boundary string coercion for untrusted DB JSON (`report_data`) before it
 * reaches PDFKit (`doc.text` / `doc.heightOfString`) or string operations.
 * Well-formed Latin / WinAnsi text (including é, ü, £, €) passes through
 * unchanged; characters outside built-in Helvetica's WinAnsi repertoire are
 * dropped; finite numbers and booleans stringify; null, undefined, objects,
 * arrays, and non-finite numbers become "".
 */
function s(value: unknown): string {
  if (typeof value === "string") {
    return value.normalize("NFC").replace(NON_WINANSI_PDF_GLYPHS, "");
  }
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  if (typeof value === "boolean") return String(value);
  return "";
}

/**
 * Boundary numeric coercion for untrusted DB JSON values feeding numeric
 * contexts (scores, positions, ratings, timings). Finite numbers pass through;
 * numeric strings parse; null, undefined, objects, arrays, booleans, and
 * non-finite/non-numeric values return null.
 */
function n(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed === "") return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function extractDomain(url: unknown): string {
  const str = s(url).trim();
  if (!str) return "unknown-domain";
  try {
    return new URL(str).hostname.replace("www.", "");
  } catch {
    return str;
  }
}

function gradeColor(grade: string): string {
  switch (grade) {
    case "A":
      return "#16a34a";
    case "B":
      return "#2563eb";
    case "C":
      return "#d97706";
    case "D":
      return "#ea580c";
    default:
      return "#dc2626";
  }
}

function formatMs(ms: number): string {
  if (!Number.isFinite(ms)) return "N/A";
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms)}ms`;
}

function isObjectRecord(value: unknown): boolean {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPlainPrimitiveOrNullish(value: unknown): boolean {
  return (
    value === null ||
    value === undefined ||
    typeof value === "string" ||
    (typeof value === "number" && Number.isFinite(value)) ||
    typeof value === "boolean"
  );
}

function sanitizeFlatRecord(
  record: Record<string, unknown>,
): Record<string, unknown> {
  let changed = false;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(record)) {
    if (isPlainPrimitiveOrNullish(v)) {
      out[k] = v;
    } else {
      out[k] = undefined;
      changed = true;
    }
  }
  return changed ? out : record;
}

interface DisplayScoreComponentView {
  label?: unknown;
  weight?: unknown;
  score?: unknown;
  measured?: unknown;
}

interface DisplayScoreView {
  score?: unknown;
  grade?: unknown;
  components?: DisplayScoreComponentView[];
  notMeasured?: unknown[];
}

function isValidScoreComponent(entry: unknown): boolean {
  if (!isObjectRecord(entry)) return false;
  const c = entry as Record<string, unknown>;
  if (
    !(
      "score" in c ||
      "weight" in c ||
      "label" in c ||
      "key" in c ||
      "name" in c ||
      "measured" in c
    )
  ) {
    return false;
  }
  if (
    c.score !== undefined &&
    c.score !== null &&
    (typeof c.score !== "number" || !Number.isFinite(c.score))
  ) {
    return false;
  }
  if (
    c.weight !== undefined &&
    c.weight !== null &&
    (typeof c.weight !== "number" || !Number.isFinite(c.weight))
  ) {
    return false;
  }
  if (c.measured !== undefined && typeof c.measured !== "boolean") {
    return false;
  }
  if (c.measured === true) {
    if (typeof c.score !== "number" || !Number.isFinite(c.score)) {
      return false;
    }
    if (typeof c.weight !== "number" || !Number.isFinite(c.weight)) {
      return false;
    }
  }
  if (c.label !== undefined && typeof c.label !== "string") {
    return false;
  }
  if (c.key !== undefined && typeof c.key !== "string") {
    return false;
  }
  if (c.name !== undefined && typeof c.name !== "string") {
    return false;
  }
  return true;
}

function fallbackDisplayScore(
  summary: Record<string, unknown>,
): DisplayScoreView {
  const rawScore = n(summary.overall_score);
  const clamped =
    rawScore != null ? Math.max(0, Math.min(100, Math.round(rawScore))) : 0;
  const grade =
    typeof summary.grade === "string" && /^[ABCDF]$/.test(summary.grade)
      ? summary.grade
      : clamped >= 90
        ? "A"
        : clamped >= 80
          ? "B"
          : clamped >= 70
            ? "C"
            : clamped >= 60
              ? "D"
              : "F";
  return {
    score: clamped,
    grade,
    components: [],
    notMeasured: [],
  };
}

/**
 * Route-boundary wrapper around `getDisplayScore`.
 * Well-formed summaries pass straight through untouched. If persisted
 * `overall_score_components` is malformed (non-array, non-object entries,
 * non-numeric score/weight, etc.), force the stored-score path with only
 * `overall_score` (stripping `score_version` and legacy component fields so
 * `getDisplayScore` cannot recompute a different weighted score than the audit
 * page).
 */
function safeGetDisplayScore(
  summary: NonNullable<ExtendedReportData["summary"]>,
): DisplayScoreView {
  const raw = summary as unknown as Record<string, unknown>;
  const rawComponents = raw.overall_score_components;
  const hasComponents = rawComponents !== undefined && rawComponents !== null;
  const componentsValid =
    !hasComponents ||
    (Array.isArray(rawComponents) &&
      rawComponents.every((entry) => isValidScoreComponent(entry)));

  const rawOverallScore = raw.overall_score;
  const overallScoreValid =
    rawOverallScore === undefined ||
    rawOverallScore === null ||
    (typeof rawOverallScore === "number" && Number.isFinite(rawOverallScore));

  if (!componentsValid) {
    const storedScore = n(rawOverallScore);
    const expected =
      storedScore != null
        ? Math.max(0, Math.min(100, Math.round(storedScore)))
        : 0;
    const storedOnly: Record<string, unknown> = {
      overall_score: expected,
    };
    try {
      const result = getDisplayScore(
        storedOnly as unknown as NonNullable<ExtendedReportData["summary"]>,
      );
      if (isObjectRecord(result) && n(result.score) === expected) {
        return {
          ...result,
          components: [],
          notMeasured: [],
        };
      }
    } catch {
      // Fall through to fallbackDisplayScore below.
    }
    return fallbackDisplayScore(raw);
  }

  let input = summary;
  if (!overallScoreValid) {
    const sanitized: Record<string, unknown> = {
      ...raw,
      overall_score: n(rawOverallScore) ?? undefined,
    };
    input = sanitized as unknown as NonNullable<ExtendedReportData["summary"]>;
  }

  try {
    const result = getDisplayScore(input);
    if (isObjectRecord(result) && n(result.score) != null) return result;
  } catch {
    // Degrade to the plain score if persisted summary data violates an
    // invariant inside getDisplayScore.
  }
  return fallbackDisplayScore(raw);
}

/**
 * Route-boundary wrapper around `rankOpportunities`.
 * Well-formed opportunity entries pass straight through untouched. Malformed
 * non-object entries or entries without a string `type` are dropped; non-string
 * `description`/`estimated_impact`/`title` fields are sanitized before calling
 * `rankOpportunities`, with fallback to the sanitized list if ranking throws.
 */
function safeRankOpportunities(rawOpportunities: unknown): PdfOpportunity[] {
  if (!Array.isArray(rawOpportunities)) return [];
  const valid: AuditOpportunity[] = [];
  for (const entry of rawOpportunities) {
    if (!isObjectRecord(entry)) continue;
    const o = entry as Record<string, unknown>;
    if (typeof o.type !== "string") continue;
    const descOk =
      o.description === undefined ||
      o.description === null ||
      typeof o.description === "string";
    const impactOk =
      o.estimated_impact === undefined ||
      o.estimated_impact === null ||
      typeof o.estimated_impact === "string";
    const titleOk =
      o.title === undefined ||
      o.title === null ||
      typeof o.title === "string";
    if (descOk && impactOk && titleOk) {
      valid.push(entry as AuditOpportunity);
    } else {
      valid.push({
        ...o,
        description: typeof o.description === "string" ? o.description : "",
        estimated_impact:
          typeof o.estimated_impact === "string"
            ? o.estimated_impact
            : undefined,
        title: typeof o.title === "string" ? o.title : undefined,
      } as unknown as AuditOpportunity);
    }
  }
  try {
    const ranked = rankOpportunities(valid);
    return Array.isArray(ranked) ? (ranked as PdfOpportunity[]) : valid;
  } catch {
    return valid;
  }
}

/**
 * Route-boundary wrapper around `gbpSummaryLines`.
 * Well-formed GBP objects pass straight through untouched. Non-object nested
 * records or non-primitive leaf values are sanitized so template coercion and
 * status lookups inside `gbpSummaryLines` cannot throw.
 */
function safeGbpSummaryLines(
  gbp: NonNullable<ExtendedReportData["gbp"]>,
): string[] {
  const raw = gbp as unknown as Record<string, unknown>;
  let changed = false;
  const sanitized: Record<string, unknown> = { ...raw };

  if (
    raw.keyword !== undefined &&
    raw.keyword !== null &&
    typeof raw.keyword !== "string"
  ) {
    sanitized.keyword = s(raw.keyword);
    changed = true;
  }
  if (
    raw.places_checked !== undefined &&
    raw.places_checked !== null &&
    (typeof raw.places_checked !== "number" ||
      !Number.isFinite(raw.places_checked))
  ) {
    sanitized.places_checked = n(raw.places_checked) ?? 0;
    changed = true;
  }

  if (raw.place !== undefined && raw.place !== null) {
    if (!isObjectRecord(raw.place)) {
      sanitized.place = null;
      changed = true;
    } else {
      const cleanPlace = sanitizeFlatRecord(
        raw.place as Record<string, unknown>,
      );
      if (cleanPlace !== raw.place) {
        sanitized.place = cleanPlace;
        changed = true;
      }
    }
  }

  if (raw.completeness !== undefined && raw.completeness !== null) {
    if (!isObjectRecord(raw.completeness)) {
      sanitized.completeness = undefined;
      changed = true;
    } else {
      const comp = raw.completeness as Record<string, unknown>;
      const scoreOk =
        comp.score === undefined ||
        comp.score === null ||
        (typeof comp.score === "number" && Number.isFinite(comp.score));
      const missingOk =
        comp.missing === undefined ||
        comp.missing === null ||
        (Array.isArray(comp.missing) &&
          comp.missing.every((item) => typeof item === "string"));
      if (!scoreOk || !missingOk) {
        sanitized.completeness = {
          ...comp,
          score: scoreOk ? comp.score : (n(comp.score) ?? undefined),
          missing: Array.isArray(comp.missing)
            ? comp.missing.filter(
                (item): item is string => typeof item === "string",
              )
            : [],
        };
        changed = true;
      }
    }
  }

  if (raw.nap !== undefined && raw.nap !== null) {
    if (!isObjectRecord(raw.nap)) {
      sanitized.nap = undefined;
      changed = true;
    } else {
      const nap = raw.nap as Record<string, unknown>;
      const statusValid =
        typeof nap.status === "string" &&
        Object.prototype.hasOwnProperty.call(NAP_STATUS_LABEL, nap.status);
      const siteOk =
        nap.site === undefined ||
        nap.site === null ||
        isObjectRecord(nap.site);
      const gbpNapOk =
        nap.gbp === undefined ||
        nap.gbp === null ||
        isObjectRecord(nap.gbp);
      const cleanSite =
        nap.site && isObjectRecord(nap.site)
          ? sanitizeFlatRecord(nap.site as Record<string, unknown>)
          : undefined;
      const cleanGbpNap =
        nap.gbp && isObjectRecord(nap.gbp)
          ? sanitizeFlatRecord(nap.gbp as Record<string, unknown>)
          : undefined;
      if (
        !statusValid ||
        !siteOk ||
        !gbpNapOk ||
        (nap.site && cleanSite !== nap.site) ||
        (nap.gbp && cleanGbpNap !== nap.gbp)
      ) {
        sanitized.nap = {
          ...nap,
          status: statusValid ? nap.status : "unknown",
          site: cleanSite,
          gbp: cleanGbpNap,
        };
        changed = true;
      }
    }
  }

  if (raw.review_gap !== undefined && raw.review_gap !== null) {
    if (!isObjectRecord(raw.review_gap)) {
      sanitized.review_gap = undefined;
      changed = true;
    } else {
      const cleanGap = sanitizeFlatRecord(
        raw.review_gap as Record<string, unknown>,
      );
      if (cleanGap !== raw.review_gap) {
        sanitized.review_gap = cleanGap;
        changed = true;
      }
    }
  }

  const input = changed
    ? (sanitized as unknown as NonNullable<ExtendedReportData["gbp"]>)
    : gbp;

  try {
    const lines = gbpSummaryLines(input);
    return Array.isArray(lines) ? lines : [];
  } catch {
    return [];
  }
}

async function streamToBuffer(stream: PdfDoc): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    stream.on("data", (chunk: Buffer) => chunks.push(chunk));
    stream.on("end", () => resolve(Buffer.concat(chunks)));
    stream.on("error", reject);
  });
}

// ---------------------------------------------------------------------------
// PDF builder helpers (operate on the doc instance)
// ---------------------------------------------------------------------------

const PAGE_WIDTH = 612;
const PAGE_HEIGHT = 792;
const MARGIN = 40;
const CONTENT_W = PAGE_WIDTH - MARGIN * 2;

function ensureSpace(doc: PdfDoc, needed: number): void {
  if (doc.y + needed > PAGE_HEIGHT - MARGIN) doc.addPage();
}

// Draw a horizontal rule
function hr(doc: PdfDoc, y?: number): void {
  const yPos = y ?? doc.y;
  doc.moveTo(MARGIN, yPos).lineTo(PAGE_WIDTH - MARGIN, yPos);
  doc.strokeColor("#e2e8f0").lineWidth(0.5).stroke();
}

// Section header: colored left bar + bold title
function sectionHeader(doc: PdfDoc, title: string): void {
  ensureSpace(doc, 72);
  const y = doc.y + 6;
  doc.rect(MARGIN, y, 3, 16).fillColor("#2563eb").fill();
  doc
    .fillColor("#0f172a")
    .fontSize(12)
    .font("Helvetica-Bold")
    .text(s(title), MARGIN + 10, y + 1, { width: CONTENT_W - 10 });
  doc.moveDown(0.5);
}

// Key-value row
function kvRow(
  doc: PdfDoc,
  label: string,
  value: string,
  labelColor = "#64748b",
  valueColor = "#0f172a",
): void {
  ensureSpace(doc, 26);
  const y = doc.y;
  doc
    .fillColor(labelColor)
    .fontSize(9)
    .font("Helvetica")
    .text(s(label), MARGIN, y, { width: 130, continued: false });
  doc
    .fillColor(valueColor)
    .fontSize(9)
    .font("Helvetica-Bold")
    .text(s(value), MARGIN + 135, y, { width: CONTENT_W - 135 });
  doc.moveDown(0.25);
}

// ---------------------------------------------------------------------------
// GET /api/audit/[auditId]/pdf
// ---------------------------------------------------------------------------

export async function GET(req: NextRequest, context: RequestContext) {
  let auditId: string | undefined;
  try {
    const params = await context.params;
    auditId = params.auditId;
    const token = req.nextUrl.searchParams.get("token");

    // Fetch audit — use service-role client so RLS does not block server-side reads
    const waasAdmin = getWaasAdminClient();
    const { data: audit, error } = (await waasAdmin
      .from("audits")
      .select("*")
      .eq("id", auditId)
      .single()) as { data: WaasAudit | null; error: unknown };

    if (error || !audit) {
      console.error("PDF: audit fetch failed", { auditId, error });
      return NextResponse.json({ error: "Audit not found" }, { status: 404 });
    }

    // Access control (decision D1=A): a valid share token, a platform admin, a
    // tenant owner, or the signed-in report addressee. The PDF is no longer
    // public — the emailed link and the in-report download carry `?token=`.
    const authClient = await createClient();
    const {
      data: { user },
    } = await authClient.auth.getUser();

    const { allowed } = await authorizeAuditAccess({
      auditId,
      token,
      user,
      authClient,
      audit,
    });

    if (!allowed) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
    }

    const report = audit.report_data as ExtendedReportData | null;
    if (!report || !isObjectRecord(report)) {
      console.error("PDF: no report_data", { auditId });
      return NextResponse.json({ error: "No report data" }, { status: 400 });
    }

    // -------------------------------------------------------------------------
    // Build PDF
    // -------------------------------------------------------------------------
    const doc = new PDFDocument({ size: "letter", margin: MARGIN });
    const bufferPromise = streamToBuffer(doc);

    const targetDomain = extractDomain(audit.target_url);
    // Initiative 2 (docs/waas/AUDIT_TO_WEBSITE_FLOW_RECOMMENDATIONS.md):
    // use the single shared formula so the on-screen report and this PDF
    // can never silently desync.
    const summary = isObjectRecord(report.summary) ? report.summary : undefined;
    const display = summary ? safeGetDisplayScore(summary) : null;
    const score = n(display?.score) ?? 0;
    const grade = s(display?.grade) || "F";
    const gColor = gradeColor(grade);
    const keywords = Array.isArray(report.keywords_used)
      ? report.keywords_used
          .map((k) => s(k).trim())
          .filter((k) => k.length > 0)
      : [];
    const leaderboard = Array.isArray(report.leaderboard)
      ? report.leaderboard.filter((entry) => isObjectRecord(entry))
      : [];
    const gapAnalysis = isObjectRecord(report.gap_analysis)
      ? report.gap_analysis
      : undefined;
    const localPack = isObjectRecord(report.local_pack)
      ? report.local_pack
      : undefined;
    const opportunities: PdfOpportunity[] = safeRankOpportunities(
      report.opportunities,
    );
    const techIssues: PdfTechIssue[] = Array.isArray(report.technical_issues)
      ? report.technical_issues.filter((issue) => isObjectRecord(issue))
      : [];
    const parsedCompletedAt =
      typeof audit.completed_at === "string" ||
      typeof audit.completed_at === "number"
        ? new Date(audit.completed_at)
        : null;
    const completedDate =
      parsedCompletedAt && !Number.isNaN(parsedCompletedAt.getTime())
        ? parsedCompletedAt.toLocaleDateString("en-US", {
            month: "long",
            day: "numeric",
            year: "numeric",
          })
        : "N/A";
    const baseUrl =
      process.env.NEXT_PUBLIC_APP_URL_PROD ??
      process.env.NEXT_PUBLIC_APP_URL ??
      "https://crm.rankedceo.com";
    const shareToken = signAuditToken(auditId);
    const reportUrl = `${baseUrl}/audit/${auditId}${
      shareToken ? `?token=${encodeURIComponent(shareToken)}` : ""
    }`;
    const shortId = s(auditId).slice(0, 8).toUpperCase();

    // ==========================================================================
    // SECTION 1 — HEADER BANNER
    // ==========================================================================
    doc.rect(0, 0, PAGE_WIDTH, 78).fillColor("#0f172a").fill();

    // Branding
    doc
      .fillColor("#ffffff")
      .fontSize(18)
      .font("Helvetica-Bold")
      .text("Ranked", 40, 16, { continued: true });
    doc.fillColor("#3b82f6").text("CEO", { continued: false });

    doc
      .fillColor("rgba(255,255,255,0.5)")
      .fontSize(8)
      .font("Helvetica")
      .text("SURFACE AUDIT ENGINE v2", 40, 38, { width: 200 });

    // Domain & date (right-aligned)
    doc
      .fillColor("#cbd5e1")
      .fontSize(11)
      .font("Helvetica-Bold")
      .text(targetDomain, PAGE_WIDTH - 240, 16, { width: 200, align: "right" });
    doc
      .fillColor("rgba(255,255,255,0.45)")
      .fontSize(8)
      .font("Helvetica")
      .text(completedDate, PAGE_WIDTH - 240, 34, {
        width: 200,
        align: "right",
      });
    doc
      .fillColor("rgba(255,255,255,0.3)")
      .fontSize(7)
      .font("Helvetica")
      .text(`ID: ${shortId}`, PAGE_WIDTH - 240, 48, {
        width: 200,
        align: "right",
      });

    // Move below header
    doc.y = 90;

    // ==========================================================================
    // SECTION 2 — SCORE CARD
    // ==========================================================================
    const scoreCardY = doc.y;

    // Score card background
    doc.rect(MARGIN, scoreCardY, CONTENT_W, 80).fillColor("#f8fafc").fill();

    // Grade circle (drawn as filled circle approximation via rect + text)
    const circleX = MARGIN + 20;
    const circleY = scoreCardY + 12;
    doc.rect(circleX, circleY, 56, 56).fillColor(gColor).fill();
    doc
      .fillColor("#ffffff")
      .fontSize(30)
      .font("Helvetica-Bold")
      .text(grade, circleX, circleY + 10, { width: 56, align: "center" });

    // Score number
    doc
      .fillColor("#0f172a")
      .fontSize(36)
      .font("Helvetica-Bold")
      .text(`${score}`, circleX + 70, scoreCardY + 8, {
        width: 80,
        continued: true,
      });
    doc
      .fillColor("#94a3b8")
      .fontSize(14)
      .font("Helvetica")
      .text("/100", { continued: false });

    // Score label
    const scoreLabel =
      score >= 80
        ? "Ahead of most competitors"
        : score >= 65
          ? "Good — improvements available"
          : score >= 50
            ? "Average — opportunities to capture"
            : score >= 35
              ? "Below average — competitors likely outranking"
              : "Critical — significant organic traffic being lost";
    doc
      .fillColor(gColor)
      .fontSize(9)
      .font("Helvetica-Bold")
      .text(scoreLabel, circleX + 70, scoreCardY + 50, {
        width: CONTENT_W - 100,
      });

    doc.y = scoreCardY + 88;
    doc.moveDown(0.5);

    // ==========================================================================
    // SECTION 3 — SCORE BREAKDOWN
    // ==========================================================================
    if (summary) {
      sectionHeader(doc, "Score Breakdown");

      const metrics = (
        Array.isArray(display?.components) ? display.components : []
      )
        .filter((c) => isObjectRecord(c) && c.measured && n(c.score) != null)
        .map((c) => ({
          label: `${s(c.label)} (${Math.round((n(c.weight) ?? 0) * 100)}%)`,
          value: Math.round(n(c.score) ?? 0),
        }));
      const notMeasured = Array.isArray(display?.notMeasured)
        ? display.notMeasured
            .map((item) => s(item).trim())
            .filter((item) => item.length > 0)
        : [];
      if (notMeasured.length > 0) {
        doc
          .fontSize(9)
          .fillColor("#64748b")
          .text(
            `Not measured in this audit (their weight is shared by the rest): ${notMeasured.join(", ")}`,
          );
      }

      metrics.forEach((m) => {
        const barColor =
          m.value >= 70 ? "#16a34a" : m.value >= 50 ? "#d97706" : "#dc2626";
        ensureSpace(doc, 26);
        const barY = doc.y + 1;
        const barX = MARGIN + 185;
        const fillW = (Math.max(0, Math.min(100, m.value)) / 100) * 120;
        doc.rect(barX, barY, 120, 7).fillColor("#e2e8f0").fill();
        if (fillW > 0) doc.rect(barX, barY, fillW, 7).fillColor(barColor).fill();
        doc.fillColor("#64748b").fontSize(9).font("Helvetica")
          .text(m.label, MARGIN, barY - 1, { width: 180 });
        doc.fillColor(barColor).font("Helvetica-Bold")
          .text(`${m.value}/100`, barX + 130, barY - 1, { width: 60 });
        doc.moveDown(0.25);
      });

      doc.moveDown(0.75);
      hr(doc);
      doc.moveDown(0.75);
    }

    // ==========================================================================
    // SECTION 4 — KEYWORD LEADERBOARD
    // ==========================================================================
    if (leaderboard.length > 0) {
      sectionHeader(doc, "Google Ranking Leaderboard");

      const primaryKw = keywords[0] ?? "primary keyword";
      doc
        .fillColor("#64748b")
        .fontSize(8)
        .font("Helvetica")
        .text(`Rankings for: "${primaryKw}"`, MARGIN, doc.y, {
          width: CONTENT_W,
        });
      doc.moveDown(0.4);

      leaderboard.slice(0, 8).forEach((entry, i: number) => {
        if (!isObjectRecord(entry)) return;
        const isTarget = entry.isTarget === true;
        ensureSpace(doc, 26);
        const rowY = doc.y;

        if (isTarget) {
          doc
            .rect(MARGIN, rowY - 1, CONTENT_W, 16)
            .fillColor("#eff6ff")
            .fill();
        }

        const rankNum = n(entry.rank);
        const rankLabel = isTarget ? ">" : `#${rankNum ?? i + 1}`;
        const domLabel = s(entry.domain).trim() || s(entry.url).trim() || "—";
        const bestPos = n(entry.bestPosition);
        const pos = bestPos != null ? `Position ${bestPos}` : "Not ranked";

        doc
          .fillColor(isTarget ? "#1d4ed8" : "#94a3b8")
          .fontSize(9)
          .font("Helvetica-Bold")
          .text(rankLabel, MARGIN + 2, rowY, { width: 30 });

        doc
          .fillColor(isTarget ? "#0f172a" : "#334155")
          .fontSize(9)
          .font(isTarget ? "Helvetica-Bold" : "Helvetica")
          .text(
            isTarget ? `${domLabel}  (your site)` : domLabel,
            MARGIN + 36,
            rowY,
            { width: CONTENT_W - 130 },
          );

        doc
          .fillColor(isTarget ? "#2563eb" : "#64748b")
          .fontSize(8)
          .font("Helvetica")
          .text(pos, PAGE_WIDTH - MARGIN - 90, rowY, {
            width: 90,
            align: "right",
          });

        doc.moveDown(0.45);
      });

      const nationalNote = s(gapAnalysis?.nationalCompetitorNote).trim();
      if (nationalNote) {
        doc.moveDown(0.25);
        doc
          .fillColor("#d97706")
          .fontSize(8)
          .font("Helvetica")
          .text(nationalNote, MARGIN, doc.y, {
            width: CONTENT_W,
          });
        doc.moveDown(0.4);
      }

      doc.moveDown(0.5);
      hr(doc);
      doc.moveDown(0.75);
    }

    // ==========================================================================
    // SECTION 4b — GOOGLE MAPS LOCAL PACK
    // ==========================================================================
    const localPackPlaces =
      localPack && Array.isArray(localPack.places)
        ? localPack.places.filter((place) => isObjectRecord(place))
        : [];
    if (
      localPack &&
      localPackPlaces.length > 0 &&
      localPack.target &&
      isObjectRecord(localPack.target)
    ) {
      sectionHeader(doc, "Google Maps Visibility");

      const targetPosition = n(localPack.target.position);
      const inPack = targetPosition != null;
      const keywordLabel = s(localPack.keyword).trim();
      const targetTitle = s(localPack.target.title).trim();
      doc
        .fillColor(inPack ? "#16a34a" : "#dc2626")
        .fontSize(8)
        .font("Helvetica-Bold")
        .text(
          inPack
            ? `${targetDomain} appears in the Local Pack at position #${targetPosition}`
            : `${targetDomain} does not currently appear in the Google Maps Local Pack for "${keywordLabel}"`,
          MARGIN,
          doc.y,
          { width: CONTENT_W },
        );
      doc.moveDown(0.4);

      localPackPlaces.slice(0, 5).forEach((place, idx: number) => {
        if (!isObjectRecord(place)) return;
        ensureSpace(doc, 26);
        const rowY = doc.y;
        const coercedPlaceTitle = s(place.title).trim();
        const placeTitle = coercedPlaceTitle || "—";
        const placePos = n(place.position);
        const positionLabel = `#${placePos ?? idx + 1}`;
        const isTarget =
          inPack &&
          targetTitle.length > 0 &&
          coercedPlaceTitle.length > 0 &&
          coercedPlaceTitle === targetTitle;
        doc
          .fillColor(isTarget ? "#1d4ed8" : "#94a3b8")
          .fontSize(9)
          .font("Helvetica-Bold")
          .text(positionLabel, MARGIN + 2, rowY, { width: 30 });
        doc
          .fillColor(isTarget ? "#0f172a" : "#334155")
          .fontSize(9)
          .font(isTarget ? "Helvetica-Bold" : "Helvetica")
          .text(
            isTarget ? `${placeTitle}  (your site)` : placeTitle,
            MARGIN + 36,
            rowY,
            { width: CONTENT_W - 130 },
          );
        const rating = n(place.rating);
        if (rating != null) {
          doc
            .fillColor("#d97706")
            .fontSize(8)
            .font("Helvetica")
            .text(`${rating}/5`, PAGE_WIDTH - MARGIN - 60, rowY, {
              width: 60,
              align: "right",
            });
        }
        doc.moveDown(0.45);
      });

      doc.moveDown(0.5);
      hr(doc);
      doc.moveDown(0.75);
    }

    // ==========================================================================
    // SECTION 4c — GOOGLE BUSINESS PROFILE (A3). Absent on older reports.
    // ==========================================================================
    const gbp = report.gbp && isObjectRecord(report.gbp) ? report.gbp : null;
    if (gbp) {
      sectionHeader(doc, "Google Business Profile");
      const gbpScore = n(gbp.score);
      if (gbpScore != null) {
        doc
          .fillColor("#0f172a")
          .fontSize(9)
          .font("Helvetica-Bold")
          .text(`Profile score: ${gbpScore}/100`, MARGIN, doc.y, {
            width: CONTENT_W,
          });
        doc.moveDown(0.3);
      }
      const rawGbpLines = safeGbpSummaryLines(gbp);
      rawGbpLines.forEach((line) => {
        const text = s(line).trim();
        if (!text) return;
        doc
          .fillColor("#334155")
          .fontSize(8.5)
          .font("Helvetica")
          .text(`•  ${text}`, MARGIN, doc.y, { width: CONTENT_W });
        doc.moveDown(0.25);
      });
      doc.moveDown(0.5);
      hr(doc);
      doc.moveDown(0.75);
    }

    // ==========================================================================
    // SECTION 5 — KEYWORDS EVALUATED
    // ==========================================================================
    if (keywords.length > 0) {
      sectionHeader(doc, "Keywords Evaluated");
      doc
        .fillColor("#334155")
        .fontSize(9)
        .font("Helvetica")
        .text(keywords.slice(0, 8).join("  ·  "), MARGIN, doc.y, {
          width: CONTENT_W,
        });
      doc.moveDown(1);
      hr(doc);
      doc.moveDown(0.75);
    }

    // ==========================================================================
    // SECTION 6 — KEYWORD PERFORMANCE
    // ==========================================================================
    const topResult =
      summary && isObjectRecord(summary.top_search_result)
        ? summary.top_search_result
        : null;
    const bottomResult =
      summary && isObjectRecord(summary.bottom_search_result)
        ? summary.bottom_search_result
        : null;
    if (summary && (topResult || bottomResult)) {
      sectionHeader(doc, "Keyword Performance");

      if (topResult) {
        const topKw = s(topResult.keyword);
        const topPos = n(topResult.position);
        kvRow(
          doc,
          "Best Ranking Keyword",
          `"${topKw}"  —  Position ${topPos ?? "N/A"}`,
          "#64748b",
          "#16a34a",
        );
      }
      if (bottomResult) {
        const bottomKw = s(bottomResult.keyword);
        const bottomPos = n(bottomResult.position);
        kvRow(
          doc,
          "Weakest Keyword",
          `"${bottomKw}"  —  Position ${bottomPos ?? "N/A"}`,
          "#64748b",
          "#dc2626",
        );
      }
      const meanPos = n(summary.mean_position);
      if (meanPos != null) {
        const measuredKw = n(summary.measured_keywords) ?? 0;
        kvRow(
          doc,
          "Average Position",
          `${Math.round(meanPos)} (across ${measuredKw} keywords)`,
          "#64748b",
          "#0f172a",
        );
      }

      doc.moveDown(0.5);
      hr(doc);
      doc.moveDown(0.75);
    }

    // ==========================================================================
    // SECTION 7 — PAGE SPEED
    // ==========================================================================
    const pageSpeedFull = isObjectRecord(report.page_speed_full)
      ? report.page_speed_full
      : undefined;
    const pageSpeedFallback = isObjectRecord(report.page_speed)
      ? report.page_speed
      : undefined;
    const pageSpeed: PdfPageSpeedFull | AuditPageSpeed | undefined =
      pageSpeedFull ?? pageSpeedFallback;

    if (pageSpeed) {
      sectionHeader(doc, "Page Speed");

      const rawMobile = pageSpeedFull?.mobile ?? pageSpeed?.mobile;
      const mobile = isObjectRecord(rawMobile) ? rawMobile : undefined;
      const rawDesktop = pageSpeedFull?.desktop ?? pageSpeed?.desktop;
      const desktop = isObjectRecord(rawDesktop) ? rawDesktop : undefined;

      if (mobile) {
        const mobileLcp = n(mobile.lcp);
        const mobileCls = n(mobile.cls);
        kvRow(
          doc,
          "Mobile LCP",
          mobileLcp != null ? formatMs(mobileLcp) : "N/A",
        );
        kvRow(
          doc,
          "Mobile CLS",
          mobileCls != null ? String(mobileCls) : "N/A",
        );
        const mobilePerfScore = n(
          pageSpeedFull?.mobile?.categoryScores?.performance?.score,
        );
        if (mobilePerfScore != null) {
          kvRow(
            doc,
            "Mobile Performance",
            `${Math.round(mobilePerfScore)}/100`,
          );
        }
      }
      if (desktop) {
        const desktopLcp = n(desktop.lcp);
        const desktopCls = n(desktop.cls);
        kvRow(
          doc,
          "Desktop LCP",
          desktopLcp != null ? formatMs(desktopLcp) : "N/A",
        );
        kvRow(
          doc,
          "Desktop CLS",
          desktopCls != null ? String(desktopCls) : "N/A",
        );
      }

      doc.moveDown(0.5);
      hr(doc);
      doc.moveDown(0.75);
    }

    // ==========================================================================
    // SECTION 8 — OPPORTUNITIES
    // ==========================================================================
    if (opportunities.length > 0) {
      sectionHeader(doc, "Top Opportunities");

      opportunities.slice(0, 8).forEach((opp, i: number) => {
        if (!isObjectRecord(opp)) return;
        const title =
          s(opp.title).trim() ||
          s(opp.description).trim() ||
          s(opp.type).trim();
        const impact = s(opp.estimated_impact).trim();
        const impColor =
          impact === "high"
            ? "#dc2626"
            : impact === "medium"
              ? "#d97706"
              : "#2563eb";

        doc.fontSize(9).font("Helvetica");
        ensureSpace(
          doc,
          Math.max(26, doc.heightOfString(title, { width: CONTENT_W - 80 }) + 4),
        );
        const rowY = doc.y;
        doc
          .fillColor("#94a3b8")
          .fontSize(9)
          .font("Helvetica-Bold")
          .text(`${i + 1}.`, MARGIN, rowY, { width: 18 });
        doc
          .fillColor("#0f172a")
          .fontSize(9)
          .font("Helvetica")
          .text(title, MARGIN + 22, rowY, { width: CONTENT_W - 80 });
        if (impact) {
          doc
            .fillColor(impColor)
            .fontSize(7)
            .font("Helvetica-Bold")
            .text(
              impact.toUpperCase(),
              PAGE_WIDTH - MARGIN - 55,
              rowY,
              { width: 55, align: "right" },
            );
        }
        doc.moveDown(0.35);
      });

      doc.moveDown(0.5);
      hr(doc);
      doc.moveDown(0.75);
    }

    // ==========================================================================
    // SECTION 9 — TECHNICAL ISSUES
    // ==========================================================================
    if (techIssues.length > 0) {
      sectionHeader(doc, "Technical Issues");

      techIssues.slice(0, 6).forEach((issue) => {
        if (!isObjectRecord(issue)) return;
        const desc = s(issue.description).trim() || s(issue.title).trim();
        const severity = s(issue.severity).trim() || s(issue.impact).trim();
        const sevColor =
          severity === "critical" || severity === "high"
            ? "#dc2626"
            : "#d97706";

        kvRow(
          doc,
          severity ? severity.toUpperCase() : "•",
          desc.slice(0, 90),
          sevColor,
          "#334155",
        );
      });

      doc.moveDown(0.5);
      hr(doc);
      doc.moveDown(0.75);
    }

    // ==========================================================================
    // SECTION 10 — FOOTER
    // ==========================================================================
    doc.moveDown(0.5);

    // CTA box
    ensureSpace(doc, 84);
    const ctaY = doc.y;
    doc.rect(MARGIN, ctaY, CONTENT_W, 52).fillColor("#eff6ff").fill();
    doc
      .fillColor("#1d4ed8")
      .fontSize(10)
      .font("Helvetica-Bold")
      .text("View your interactive report online:", MARGIN + 12, ctaY + 8, {
        width: CONTENT_W - 24,
      });
    doc
      .fillColor("#2563eb")
      .fontSize(9)
      .font("Helvetica")
      .text(s(reportUrl), MARGIN + 12, ctaY + 24, { width: CONTENT_W - 24 });
    doc
      .fillColor("#64748b")
      .fontSize(8)
      .font("Helvetica")
      .text(
        "Log in or create a free account to access the full interactive dashboard.",
        MARGIN + 12,
        ctaY + 38,
        { width: CONTENT_W - 24 },
      );

    doc.y = ctaY + 60;
    doc.moveDown(0.5);

    doc
      .fillColor("#94a3b8")
      .fontSize(7.5)
      .font("Helvetica")
      .text(
        `© ${new Date().getFullYear()} RankedCEO · Twin-Wicks Digital Solutions · Report ID: ${shortId}`,
        MARGIN,
        doc.y,
        { align: "center", width: CONTENT_W },
      );

    // Finalize and collect buffer
    doc.end();
    const buffer = await bufferPromise;

    return new NextResponse(buffer, {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="rankedceo-audit-${targetDomain.replace(/[^a-zA-Z0-9.-]+/g, "-")}-${new Date().toISOString().split("T")[0]}.pdf"`,
        "Cache-Control": "private, no-cache",
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    // VERCEL_ENV is unset outside Vercel, so fall back to NODE_ENV there.
    const exposeDetail =
      (process.env.VERCEL_ENV ?? process.env.NODE_ENV) !== "production";
    console.error("PDF generation error:", {
      auditId,
      message,
      stack: err instanceof Error ? err.stack : undefined,
    });
    return NextResponse.json(
      {
        error: "Failed to generate PDF",
        ...(exposeDetail ? { detail: message } : {}),
      },
      { status: 500 },
    );
  }
}
