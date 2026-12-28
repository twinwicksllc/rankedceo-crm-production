import { type NextRequest, NextResponse } from "next/server";
import { createServerClient, type CookieOptions } from "@supabase/ssr";
import {
  collectAuthTokenFamilyNames,
  collectDuplicateOrMixedAuthTokenNames,
  getHostOnlyCookieOptions,
  getSupabaseAuthTokenFamily,
  isSharedCookieSubdomain,
  serializeExpiredHostOnlyCookie,
  withSupabaseCookieDomain,
} from "@/lib/supabase/cookie-domain";
import { resolveTenantByHostname } from "@/lib/waas/supabase";
import { WAAS_HEADERS, type WaasTenantResolved } from "@/lib/waas/types";
import {
  INDUSTRY_SUBDOMAINS,
  RESERVED_SUBDOMAINS,
  WAAS_PORTAL_SUBDOMAIN,
} from "@/lib/waas/reserved-subdomains";
import {
  extractSubdomain,
  WAAS_HOST_NOT_FOUND_PATH,
  WAAS_LANDING_PATH,
  decideWaasPortalHost,
  isCrmPortalRedirectEnabled,
  portalRedirectTarget,
} from "@/lib/waas/host-routing";

// ---------------------------------------------------------------------------
// Multi-tenant middleware — RankedCEO Unified Router
// ---------------------------------------------------------------------------
//
// ROUTING PRIORITY (evaluated in order):
//
//   1. WaaS Custom Domain     client-a.com           → /_sites/[slug]/*
//   2. WaaS Subdomain         client-a.rankedceo.com → /_sites/[slug]/*
//   3. Audit Subdomain        audit.rankedceo.com    → /audit-landing (public landing)
//   3b. WaaS Portal Host      waas.rankedceo.com     → /edit/*, landing at / (everything else 404)
//   4. Industry Subdomain     smile.rankedceo.com    → /smile/*
//                             hvac.rankedceo.com     → /hvac/*
//                             plumbing.rankedceo.com → /plumbing/*
//                             electrical.rankedceo.com → /electrical/*
//   5. CRM Domain             crm.rankedceo.com      → app/* (auth-gated)
//   6. Root Domain            rankedceo.com          → app/* (landing / audit tool)
//
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// CONSTANTS
// ---------------------------------------------------------------------------

// Known industry subdomains (existing feature — unchanged behaviour).
// The list lives in lib/waas/reserved-subdomains.ts so tenant subdomain
// assignment can share it.
type IndustrySubdomain = (typeof INDUSTRY_SUBDOMAINS)[number];

const INDUSTRY_MAP: Record<IndustrySubdomain, string> = {
  smile: "smile",
  hvac: "hvac",
  plumbing: "plumbing",
  electrical: "electrical",
};

// WaaS env flag — if WaaS Supabase vars are not set, skip WaaS lookup entirely
const WAAS_ENABLED =
  !!process.env.NEXT_PUBLIC_WAAS_SUPABASE_URL &&
  !!process.env.NEXT_PUBLIC_WAAS_SUPABASE_ANON_KEY;

const QA_WAAS_HOST = process.env.QA_WAAS_HOST ?? "qa.rankedceo.com";
const QA_WAAS_TENANT_SLUG = process.env.QA_WAAS_TENANT_SLUG ?? "qa-test-tenant";

// On the QA host, only expose WaaS routing for the public tenant site root
// and its non-CRM sub-paths. CRM-owned routes like /edit/[reviewToken],
// /login, /admin, /api/* must fall through to normal CRM handling.
// (The /edit/[reviewToken] portal is served by app/edit/ directly, not _sites.)
function isQAWaasPath(): boolean {
  return false; // QA host uses CRM routing for all paths
}

if (process.env.NODE_ENV === "production") {
  console.log("[Middleware Init] WAAS Config:", {
    URL_SET: !!process.env.NEXT_PUBLIC_WAAS_SUPABASE_URL,
    KEY_SET: !!process.env.NEXT_PUBLIC_WAAS_SUPABASE_ANON_KEY,
    URL_VALUE: process.env.NEXT_PUBLIC_WAAS_SUPABASE_URL?.substring(0, 50),
    WAAS_ENABLED,
  });
}

// Internal subdomains that are NEVER treated as WaaS tenants live in
// lib/waas/reserved-subdomains.ts (RESERVED_SUBDOMAINS), including "audit" and
// "waas" (the website-builder portal host).

// CRM public paths (no auth required)
const PUBLIC_CRM_PATHS = [
  "/",
  "/login",
  "/signup",
  "/pay",
  "/forgot-password",
  "/reset-password",
  "/review", // WaaS admin client review route (token-gated)
  "/edit", // WaaS client self-service editor (review-token-gated)
  "/api/auth",
  "/api/",
  "/_next",
];

// CRM protected paths (auth required)
const PROTECTED_CRM_PATHS = [
  "/dashboard",
  "/contacts",
  "/campaigns",
  "/deals",
  "/appointments",
  "/settings",
  "/billing",
];

// Industry subdomain public paths
const PUBLIC_INDUSTRY_PATH_SEGMENTS = [
  "/",
  "/login",
  "/signup",
  "/onboarding",
  "/get-started",
  "/api/",
];

// ---------------------------------------------------------------------------
// MAIN MIDDLEWARE
// ---------------------------------------------------------------------------

export async function middleware(request: NextRequest) {
  const hostname = request.headers.get("host") || "";
  const { pathname } = request.nextUrl;

  // Always pass through static assets and Next.js internals immediately
  if (isStaticAsset(pathname)) {
    return NextResponse.next();
  }

  // ── 1. Refresh CRM Supabase session ──────────────────────────────────────
  const rawCookieHeader = request.headers.get("cookie") || "";
  const isSubdomain = isSharedCookieSubdomain(hostname);
  const isHttps = request.nextUrl?.protocol === "https:";
  let response = NextResponse.next({ request: { headers: request.headers } });
  const pendingCookies = new Map<
    string,
    { value: string; options: CookieOptions }
  >();
  const hostOnlyExpirations = new Map<string, CookieOptions>();

  if (isSubdomain) {
    for (const shadowName of collectDuplicateOrMixedAuthTokenNames(
      rawCookieHeader,
    )) {
      hostOnlyExpirations.set(shadowName, {
        path: "/",
        sameSite: "lax",
        secure: isHttps,
      });
    }
  }

  const queueHostOnlyExpiration = (name: string, options: CookieOptions) => {
    if (!isSubdomain) return;
    const family = getSupabaseAuthTokenFamily(name);
    const namesToExpire = family
      ? collectAuthTokenFamilyNames(rawCookieHeader, family, [name])
      : [name];
    const hostOnlyOptions = getHostOnlyCookieOptions(options);
    for (const targetName of namesToExpire) {
      hostOnlyExpirations.set(targetName, hostOnlyOptions);
    }
  };

  const rebuildResponseWithCookies = () => {
    response = NextResponse.next({
      request: { headers: request.headers },
    });
    for (const [cookieName, cookie] of pendingCookies) {
      response.cookies.set({
        name: cookieName,
        value: cookie.value,
        ...cookie.options,
      });
    }
    // Append host-only expiration headers AFTER all response.cookies.set()
    // calls so ResponseCookies' name-keyed map does not overwrite or drop
    // either the `.rankedceo.com` cookie or the host-only expiration.
    for (const [cookieName, cookieOptions] of hostOnlyExpirations) {
      response.headers.append(
        "Set-Cookie",
        serializeExpiredHostOnlyCookie(cookieName, cookieOptions),
      );
    }
  };

  if (hostOnlyExpirations.size > 0) {
    rebuildResponseWithCookies();
  }

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        get(name: string) {
          return request.cookies.get(name)?.value;
        },
        set(name: string, value: string, options: CookieOptions) {
          const sharedOptions = withSupabaseCookieDomain(hostname, options);
          request.cookies.set({ name, value, ...sharedOptions });
          pendingCookies.set(name, { value, options: sharedOptions });
          queueHostOnlyExpiration(name, options);
          rebuildResponseWithCookies();
        },
        remove(name: string, options: CookieOptions) {
          const sharedOptions = withSupabaseCookieDomain(hostname, {
            ...options,
            maxAge: 0,
          });
          request.cookies.set({ name, value: "", ...sharedOptions });
          pendingCookies.set(name, { value: "", options: sharedOptions });
          queueHostOnlyExpiration(name, options);
          rebuildResponseWithCookies();
        },
      },
    },
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  // ── 2. Extract subdomain ──────────────────────────────────────────────────
  const subdomain = extractSubdomain(hostname);

  // ── 3. Audit subdomain (audit.rankedceo.com → /audit-landing) ───────────────
  if (subdomain === "audit") {
    return handleAuditSubdomain(request, response, user);
  }

  // ── 3b. WaaS portal host (waas.rankedceo.com) ─────────────────────────────
  // Handled before tenant resolution so no tenant lookup ever runs for it.
  if (subdomain === WAAS_PORTAL_SUBDOMAIN) {
    return handleWaasPortalHost(request, response);
  }

  // ── 4. Industry subdomains (existing behaviour — unchanged) ───────────────
  if (
    subdomain &&
    INDUSTRY_SUBDOMAINS.includes(subdomain as IndustrySubdomain)
  ) {
    return handleIndustrySubdomain(
      request,
      response,
      subdomain as IndustrySubdomain,
      user,
      hostname,
    );
  }

  // ── 4b. CRM host: old portal links move to the waas host ──────────────────
  // Dark until PORTAL_REDIRECT_CRM=1 is set, so it is only switched on after
  // waas.rankedceo.com has been verified live.
  if (
    isKnownCrmDomain(hostname) &&
    hostname.split(":")[0] !== "localhost" &&
    isCrmPortalRedirectEnabled()
  ) {
    const target = portalRedirectTarget(pathname, request.nextUrl.search);
    if (target) return NextResponse.redirect(target, 308);
  }

  // ── 5. WaaS tenant resolution ─────────────────────────────────────────────
  // Skip WaaS lookup if:
  //   a) WaaS is not configured (env vars missing)
  //   b) This is a reserved/known subdomain
  //   c) This is the bare rankedceo.com or crm.rankedceo.com domain
  const isCrmDomain = isKnownCrmDomain(hostname);
  const isQaHost = hostname === QA_WAAS_HOST;
  const shouldUseWaasRouting = !isQaHost || isQAWaasPath();

  if (
    WAAS_ENABLED &&
    !isCrmDomain &&
    !isReservedSubdomain(subdomain) &&
    shouldUseWaasRouting
  ) {
    try {
      console.log("[Middleware] Attempting WaaS tenant lookup:", {
        hostname,
        subdomain,
        WAAS_ENABLED,
      });
      const tenant = await resolveTenantByHostname(hostname);

      if (tenant) {
        console.log("[Middleware] WaaS tenant resolved:", {
          slug: tenant.slug,
        });
        return handleWaasTenant(request, tenant, pathname);
      }

      // QA safety net: if tenant lookup is blocked by Supabase key/RLS drift,
      // still route qa.rankedceo.com to the known QA tenant slug.
      if (isQaHost) {
        console.warn(
          "[Middleware] Using QA fallback tenant slug rewrite:",
          QA_WAAS_TENANT_SLUG,
        );
        return rewriteToWaasTenantSlug(request, QA_WAAS_TENANT_SLUG, pathname);
      }

      console.log("[Middleware] No tenant found for subdomain:", subdomain);
    } catch (err) {
      // Log WaaS lookup error but don't crash — fall through to CRM routing
      console.error("[Middleware] WaaS tenant lookup failed:", {
        hostname,
        subdomain,
        error: err instanceof Error ? err.message : String(err),
        stack: err instanceof Error ? err.stack : undefined,
      });
    }
  }

  // ── 5. CRM domain — auth protection ──────────────────────────────────────
  if (isStaticOrApiRoute(pathname)) return response;

  const isPublicRoute = PUBLIC_CRM_PATHS.some(
    (p) => pathname === p || pathname.startsWith(p + "/"),
  );
  if (isPublicRoute) return response;

  const isProtectedRoute = PROTECTED_CRM_PATHS.some(
    (p) => pathname === p || pathname.startsWith(p + "/"),
  );
  if (isProtectedRoute && !user) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    loginUrl.searchParams.set("redirectTo", pathname);
    return NextResponse.redirect(loginUrl);
  }

  return response;
}

function rewriteToWaasTenantSlug(
  request: NextRequest,
  tenantSlug: string,
  pathname: string,
): NextResponse {
  const url = request.nextUrl.clone();
  url.pathname = `/_sites/${tenantSlug}${pathname === "/" ? "" : pathname}`;
  return NextResponse.rewrite(url);
}

// ---------------------------------------------------------------------------
// HANDLER: WaaS Tenant
// ---------------------------------------------------------------------------

function handleWaasTenant(
  request: NextRequest,
  tenant: WaasTenantResolved,
  pathname: string,
): NextResponse {
  const url = request.nextUrl.clone();

  // Rewrite to /_sites/[slug]/[...path]
  // e.g. client-a.com/services → /_sites/client-a/services
  url.pathname = `/_sites/${tenant.slug}${pathname === "/" ? "" : pathname}`;

  const rewrite = NextResponse.rewrite(url);

  // Inject tenant context into request headers for downstream page components
  rewrite.headers.set(WAAS_HEADERS.TENANT_ID, tenant.id);
  rewrite.headers.set(WAAS_HEADERS.TENANT_SLUG, tenant.slug);
  rewrite.headers.set(
    WAAS_HEADERS.BRAND_CONFIG,
    JSON.stringify(tenant.brand_config),
  );
  rewrite.headers.set(WAAS_HEADERS.PACKAGE_TIER, tenant.package_tier);
  rewrite.headers.set(WAAS_HEADERS.INDUSTRY, tenant.target_industry ?? "");
  rewrite.headers.set(WAAS_HEADERS.LOCATION, tenant.target_location ?? "");

  // Cache hint: tenant data is stable, allow CDN edge caching for 60s
  rewrite.headers.set("x-waas-cache-hint", "tenant-resolved");

  return rewrite;
}

// ---------------------------------------------------------------------------
// HANDLER: Industry Subdomain (existing logic, preserved exactly)
// ---------------------------------------------------------------------------

function handleIndustrySubdomain(
  request: NextRequest,
  response: NextResponse,
  industry: IndustrySubdomain,
  user: { user_metadata?: Record<string, unknown> } | null,
  hostname: string,
): NextResponse {
  const { pathname } = request.nextUrl;

  // Allow shared API and onboarding routes
  const isSharedRoute = [
    "/api/auth",
    "/api/",
    "/onboarding",
    "/get-started",
    "/thank-you",
    "/_next",
  ].some((p) => pathname.startsWith(p));
  if (isSharedRoute) return response;

  const isPublicPath = PUBLIC_INDUSTRY_PATH_SEGMENTS.some((segment) =>
    pathname.includes(segment),
  );

  // Industry isolation for authenticated routes
  if (!isPublicPath && user) {
    const userIndustry = user.user_metadata?.industry as string | undefined;
    const expectedIndustry = INDUSTRY_MAP[industry];

    if (userIndustry && userIndustry !== expectedIndustry) {
      const correctUrl = request.nextUrl.clone();
      const host = hostname.split(":")[0];
      const port = hostname.includes(":") ? ":" + hostname.split(":")[1] : "";
      const baseDomain = host.split(".").slice(1).join(".");
      correctUrl.hostname = `${userIndustry}.${baseDomain}${port}`;
      correctUrl.pathname = "/";
      return NextResponse.redirect(correctUrl);
    }
  }

  // Special handling for subdomain root landing pages
  const landingRoutes: Partial<Record<IndustrySubdomain, string>> = {
    smile: "/landing",
    hvac: "/landing-hvac",
    plumbing: "/landing-plumbing",
    electrical: "/landing-electrical",
  };

  if (pathname === "/" && landingRoutes[industry]) {
    const url = request.nextUrl.clone();
    url.pathname = landingRoutes[industry]!;
    const rewrite = NextResponse.rewrite(url);
    copyResponseCookies(response, rewrite);
    return rewrite;
  }

  // Rewrite to /{industry}/* internally
  const url = request.nextUrl.clone();
  if (!pathname.startsWith(`/${industry}`)) {
    url.pathname = `/${industry}${pathname}`;
  }

  const rewrite = NextResponse.rewrite(url);
  copyResponseCookies(response, rewrite);
  return rewrite;
}

// ---------------------------------------------------------------------------
// HELPERS
// ---------------------------------------------------------------------------

/**
 * Returns true if hostname is the main CRM domain (not a WaaS tenant site).
 */
function isKnownCrmDomain(hostname: string): boolean {
  const host = hostname.split(":")[0];
  return (
    host === "rankedceo.com" ||
    host === "crm.rankedceo.com" ||
    host === "www.rankedceo.com" ||
    host === "localhost"
  );
}

/**
 * Returns true if subdomain is reserved (never a WaaS tenant).
 */
function isReservedSubdomain(subdomain: string | null): boolean {
  if (!subdomain) return false;
  return RESERVED_SUBDOMAINS.has(subdomain);
}

/**
 * Returns true if this is a static asset (skip all middleware logic).
 */
function isStaticAsset(pathname: string): boolean {
  return (
    pathname.startsWith("/_next/static") ||
    pathname.startsWith("/_next/image") ||
    pathname === "/favicon.ico"
  );
}

/**
 * Returns true if this is a static or API route (pass through for CRM).
 */
function isStaticOrApiRoute(pathname: string): boolean {
  return ["/_next", "/api/", "/favicon.ico"].some((p) =>
    pathname.startsWith(p),
  );
}

/**
 * Copies all Set-Cookie headers (including both `.rankedceo.com` cookies and
 * raw host-only expiration headers) from the session-refreshed response onto a
 * rewrite response without name-keyed deduplication.
 */
function copyResponseCookies(source: NextResponse, target: NextResponse): void {
  const setCookies =
    typeof source.headers?.getSetCookie === "function"
      ? source.headers.getSetCookie()
      : [];
  if (setCookies.length > 0) {
    for (const cookieHeader of setCookies) {
      target.headers.append("Set-Cookie", cookieHeader);
    }
    return;
  }
  source.cookies.getAll().forEach((cookie) => {
    target.cookies.set(cookie);
  });
}

// ---------------------------------------------------------------------------
// MATCHER — skip static file extensions
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// HANDLER: WaaS portal host (waas.rankedceo.com)
// ---------------------------------------------------------------------------

function handleWaasPortalHost(
  request: NextRequest,
  response: NextResponse,
): NextResponse {
  const decision = decideWaasPortalHost(request.nextUrl.pathname);
  if (decision.action === "pass") return response;

  const url = request.nextUrl.clone();
  url.pathname =
    decision.action === "landing" ? WAAS_LANDING_PATH : WAAS_HOST_NOT_FOUND_PATH;
  const rewrite = NextResponse.rewrite(url);
  copyResponseCookies(response, rewrite);
  return rewrite;
}

// ---------------------------------------------------------------------------
// HANDLER: Audit Subdomain
// ---------------------------------------------------------------------------

function handleAuditSubdomain(
  request: NextRequest,
  response: NextResponse,
  user: { user_metadata?: Record<string, unknown> } | null,
): NextResponse {
  const { pathname } = request.nextUrl;

  // The client portal lives on the waas host. A relative /edit/... link that
  // was emitted from an audit page (or bookmarked) lands here: send it on.
  const portalTarget = portalRedirectTarget(pathname, request.nextUrl.search);
  if (portalTarget) return NextResponse.redirect(portalTarget, 308);

  // API, Next.js internals, auth callbacks, and /audit/* routes pass through as-is
  const isPassThrough = [
    "/signup",
    "/forgot-password",
    "/reset-password",
    "/api/auth",
    "/api/",
    "/audit",
    "/onboarding",
    "/get-started",
    "/_next",
    "/privacy",
    "/terms",
  ].some((p) => pathname.startsWith(p));
  if (isPassThrough) return response;

  // Serve the audit-branded login page for /login (instead of the CRM login)
  if (pathname === "/login") {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/audit/login";
    const loginRewrite = NextResponse.rewrite(loginUrl);
    copyResponseCookies(response, loginRewrite);
    return loginRewrite;
  }

  // Authenticated users hitting the root → send to audit start
  if (pathname === "/" && user) {
    const auditUrl = request.nextUrl.clone();
    auditUrl.pathname = "/audit/start";
    return NextResponse.redirect(auditUrl);
  }

  // Rewrite root / to /audit-landing
  const url = request.nextUrl.clone();
  if (pathname === "/") {
    url.pathname = "/audit-landing";
  } else {
    url.pathname = `/audit-landing${pathname}`;
  }

  const rewrite = NextResponse.rewrite(url);
  copyResponseCookies(response, rewrite);
  return rewrite;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|woff|woff2|ttf|otf|eot)$).*)",
  ],
};
