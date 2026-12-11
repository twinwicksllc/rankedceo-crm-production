// =============================================================================
// waas.rankedceo.com landing page
//
// Served at "/" on the website-builder host (middleware rewrites "/" here).
// Deliberately simple: new customers go to the audit tool, returning customers
// log in (or open the portal link from their email), CRM users go to the CRM.
// =============================================================================

import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "RankedCEO Website Builder",
  description:
    "Get a free website audit, then let RankedCEO build your new website.",
};

const AUDIT_START_URL = "https://audit.rankedceo.com/audit/start";
const CUSTOMER_LOGIN_URL = "https://audit.rankedceo.com/login";
const CRM_LOGIN_URL = "https://crm.rankedceo.com/login";

export default function WaasLandingPage() {
  return (
    <main className="min-h-screen flex items-center justify-center px-4 py-16 bg-[#0A0F1E] text-white">
      <div className="w-full max-w-xl text-center">
        <p className="text-xs font-semibold uppercase tracking-widest text-blue-300/80 mb-4">
          RankedCEO Website Builder
        </p>
        <h1 className="text-3xl sm:text-4xl font-bold mb-3">
          A new website, built for you
        </h1>
        <p className="text-white/60 mb-10">
          Start with a free audit of your current site. We use it to build a
          better one, and you review and approve it in your own portal.
        </p>

        <section className="mb-6 rounded-2xl border border-white/10 bg-white/5 p-6 text-left">
          <h2 className="text-lg font-semibold mb-1">New here?</h2>
          <p className="text-sm text-white/60 mb-4">
            Run a free audit of your website. It takes about a minute.
          </p>
          <a
            href={AUDIT_START_URL}
            className="inline-flex h-11 items-center justify-center rounded-xl bg-gradient-to-r from-blue-600 to-violet-600 px-6 text-sm font-semibold text-white"
          >
            Get your free website audit
          </a>
        </section>

        <section className="rounded-2xl border border-white/10 bg-white/5 p-6 text-left">
          <h2 className="text-lg font-semibold mb-1">Already a customer?</h2>
          <p className="text-sm text-white/60 mb-4">
            Open the portal link from your confirmation email to review your
            site. You can also log in below.
          </p>
          <div className="flex flex-col gap-3 sm:flex-row">
            <a
              href={CUSTOMER_LOGIN_URL}
              className="inline-flex h-11 flex-1 items-center justify-center rounded-xl border border-white/20 px-4 text-sm font-medium text-white hover:border-white/40"
            >
              Log in
            </a>
            <a
              href={CRM_LOGIN_URL}
              className="inline-flex h-11 flex-1 items-center justify-center rounded-xl border border-white/20 px-4 text-sm font-medium text-white hover:border-white/40"
            >
              RankedCEO CRM log in
            </a>
          </div>
        </section>
      </div>
    </main>
  );
}
