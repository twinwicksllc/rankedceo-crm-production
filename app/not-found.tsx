// Neutral 404 for every host. Without this file Next renders its default
// not-found page under the root layout's metadata, whose title is the Smile Pro
// product title, which leaked onto portal and audit 404s.

import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Page not found | RankedCEO",
  description: "This page could not be found.",
};

export default function NotFound() {
  return (
    <main className="min-h-screen flex items-center justify-center px-4 bg-[#0A0F1E] text-white">
      <div className="text-center">
        <p className="text-sm font-semibold text-blue-300/80 mb-2">404</p>
        <h1 className="text-2xl font-bold mb-2">This page could not be found</h1>
        <p className="text-white/60 mb-6">
          The link may be out of date. If you were sent a portal link, open it
          from your most recent email.
        </p>
        <a
          href="https://audit.rankedceo.com"
          className="inline-flex h-11 items-center justify-center rounded-xl border border-white/20 px-6 text-sm font-medium text-white hover:border-white/40"
        >
          Go to RankedCEO
        </a>
      </div>
    </main>
  );
}
