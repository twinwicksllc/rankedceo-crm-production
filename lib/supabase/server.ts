import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { cookies, headers } from "next/headers";
import {
  getHostOnlyCookieOptions,
  isSharedCookieSubdomain,
  withSupabaseCookieDomain,
} from "./cookie-domain";

export async function createClient() {
  const cookieStore = await cookies();
  let host = "";
  try {
    const headerStore = await headers();
    host = headerStore.get("host") || headerStore.get("x-forwarded-host") || "";
  } catch {
    // Fall back to host-only cookies if headers() is unavailable.
  }

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        get(name: string) {
          return cookieStore.get(name)?.value;
        },
        set(name: string, value: string, options: CookieOptions) {
          try {
            cookieStore.set({
              name,
              value,
              ...withSupabaseCookieDomain(host, options),
            });
          } catch {
            // The `set` method was called from a Server Component.
            // This can be ignored if you have middleware refreshing
            // user sessions.
          }
        },
        remove(name: string, options: CookieOptions) {
          try {
            const expiredOptions: CookieOptions = {
              ...options,
              maxAge: 0,
            };
            const sharedOptions = withSupabaseCookieDomain(
              host,
              expiredOptions,
            );

            // On strict *.rankedceo.com subdomains, emit a host-only expiration
            // before the shared .rankedceo.com expiration. The shared expiration
            // MUST come last because Next.js's `cookies()` (ResponseCookies)
            // deduplicates entries by cookie name — emitting host-only last
            // would overwrite and break `.rankedceo.com` logout. Legacy
            // host-only shadows are also explicitly expired via raw Set-Cookie
            // headers in middleware/callback (NextResponse) and via
            // document.cookie in the browser clients (client.ts, audit-client.ts).
            if (isSharedCookieSubdomain(host)) {
              cookieStore.set({
                name,
                value: "",
                ...getHostOnlyCookieOptions(expiredOptions),
              });
            }

            cookieStore.set({
              name,
              value: "",
              ...sharedOptions,
            });
          } catch {
            // The `delete` method was called from a Server Component.
            // This can be ignored if you have middleware refreshing
            // user sessions.
          }
        },
      },
    },
  );
}
