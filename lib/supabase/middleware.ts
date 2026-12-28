import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { withSupabaseCookieDomain } from "./cookie-domain";

export async function updateSession(request: NextRequest) {
  const hostname = request.headers.get("host") || "";
  let response = NextResponse.next({
    request: {
      headers: request.headers,
    },
  });
  const pendingCookies = new Map<
    string,
    { value: string; options: CookieOptions }
  >();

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
  };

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
          rebuildResponseWithCookies();
        },
        remove(name: string, options: CookieOptions) {
          const sharedOptions = withSupabaseCookieDomain(hostname, options);
          request.cookies.set({
            name,
            value: "",
            ...sharedOptions,
          });
          pendingCookies.set(name, { value: "", options: sharedOptions });
          rebuildResponseWithCookies();
        },
      },
    },
  );

  await supabase.auth.getUser();

  return response;
}
