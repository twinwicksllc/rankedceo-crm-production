import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import {
  collectAuthTokenFamilyNames,
  collectDuplicateOrMixedAuthTokenNames,
  getHostOnlyCookieOptions,
  getSupabaseAuthTokenFamily,
  isSharedCookieSubdomain,
  serializeExpiredHostOnlyCookie,
  withSupabaseCookieDomain,
} from "./cookie-domain";

export async function updateSession(request: NextRequest) {
  const hostname = request.headers.get("host") || "";
  const rawCookieHeader = request.headers.get("cookie") || "";
  const isSubdomain = isSharedCookieSubdomain(hostname);
  const isHttps = request.nextUrl?.protocol === "https:";

  let response = NextResponse.next({
    request: {
      headers: request.headers,
    },
  });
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
      request: {
        headers: request.headers,
      },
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
          request.cookies.set({
            name,
            value,
            ...sharedOptions,
          });
          pendingCookies.set(name, { value, options: sharedOptions });
          queueHostOnlyExpiration(name, options);
          rebuildResponseWithCookies();
        },
        remove(name: string, options: CookieOptions) {
          const sharedOptions = withSupabaseCookieDomain(hostname, {
            ...options,
            maxAge: 0,
          });
          request.cookies.set({
            name,
            value: "",
            ...sharedOptions,
          });
          pendingCookies.set(name, { value: "", options: sharedOptions });
          queueHostOnlyExpiration(name, options);
          rebuildResponseWithCookies();
        },
      },
    },
  );

  await supabase.auth.getUser();

  return response;
}
