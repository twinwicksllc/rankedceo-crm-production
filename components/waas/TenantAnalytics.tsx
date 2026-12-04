import Script from "next/script";
import {
  buildGa4InitScript,
  buildGtmScript,
  gtmNoscriptSrc,
  resolveTenantAnalytics,
} from "@/lib/waas/analytics";

/** Renders GA4 and/or GTM snippets only when a valid ID is set. */
export function TenantAnalytics({ brandConfig }: { brandConfig: unknown }) {
  const { ga4_measurement_id: ga4, gtm_container_id: gtm } =
    resolveTenantAnalytics(brandConfig);
  if (!ga4 && !gtm) return null;
  const noscript = gtm ? gtmNoscriptSrc(gtm) : null;
  return (
    <>
      {gtm && (
        <Script id="tenant-gtm" strategy="afterInteractive">
          {buildGtmScript(gtm)}
        </Script>
      )}
      {ga4 && (
        <>
          <Script
            id="tenant-ga4-src"
            strategy="afterInteractive"
            src={`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(ga4)}`}
          />
          <Script id="tenant-ga4-init" strategy="afterInteractive">
            {buildGa4InitScript(ga4)}
          </Script>
        </>
      )}
      {noscript && (
        <noscript>
          <iframe
            src={noscript}
            title="Google Tag Manager"
            height="0"
            width="0"
            style={{ display: "none", visibility: "hidden" }}
          />
        </noscript>
      )}
    </>
  );
}
