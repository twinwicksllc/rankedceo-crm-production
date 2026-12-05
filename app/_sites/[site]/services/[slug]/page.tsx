// =============================================================================
// WaaS B2: /services/[slug] — derived service pages (DEC-0037)
// Content comes from the tenant's services section items; a future
// service_pages table can override per slug via `ServicePageOverride`.
// =============================================================================

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTenantPage, buildCanonicalUrl } from "@/lib/waas/site-data";
import {
  buildServicePageJsonLd,
  deriveServicePages,
  findServicePage,
} from "@/lib/waas/service-pages";
import type { BrandConfig } from "@/lib/waas/templates/types";
import { toSafeJsonLdString } from "@/lib/waas/utils/json-ld";

export const revalidate = 60;

function tradeOf(tenant: { primary_trade: string | null; target_industry: string | null }) {
  return tenant.primary_trade ?? tenant.target_industry;
}

type Params = Promise<{ site: string; slug: string }>;

export async function generateMetadata({
  params,
}: {
  params: Params;
}): Promise<Metadata> {
  const { site, slug } = await params;
  const result = await getTenantPage(site);
  const page = result ? findServicePage(result.sections, slug, [], tradeOf(result.tenant)) : null;
  if (!result || !page || result.tenant.status !== "active") {
    return { title: "Not Found", robots: { index: false, follow: false } };
  }
  const brand = result.tenant.brand_config as BrandConfig;
  const business = brand.business_name ?? result.tenant.slug;
  const loc = result.tenant.target_location;
  const title = page.metaTitle ?? `${page.name}${loc ? ` in ${loc}` : ""} | ${business}`;
  const description =
    page.metaDescription ??
    page.description ??
    `${page.name} from ${business}${loc ? ` in ${loc}` : ""}. Book online today.`;
  const canonical = buildCanonicalUrl(result.tenant);
  return {
    title,
    description,
    metadataBase: new URL(canonical),
    alternates: { canonical: `/services/${page.slug}` },
    openGraph: {
      type: "website",
      url: `${canonical}/services/${page.slug}`,
      title,
      description,
      siteName: business,
    },
    robots: { index: true, follow: true },
  };
}

export default async function ServicePage({ params }: { params: Params }) {
  const { site, slug } = await params;
  const result = await getTenantPage(site);
  if (!result || result.tenant.status !== "active") notFound();

  const { tenant, sections } = result;
  const page = findServicePage(sections, slug, [], tradeOf(tenant));
  if (!page) notFound();

  const brand = tenant.brand_config as BrandConfig;
  const business = brand.business_name ?? tenant.slug;
  const canonical = buildCanonicalUrl(tenant);
  const others = deriveServicePages(sections, [], tradeOf(tenant)).filter((p) => p.slug !== page.slug);
  const ctaHref = tenant.calendly_url ?? `${canonical}/#booking`;

  const jsonLd = buildServicePageJsonLd({
    page,
    pageUrl: `${canonical}/services/${page.slug}`,
    businessName: business,
    businessUrl: canonical,
    serviceAreas: tenant.target_location ? [tenant.target_location] : [],
  });

  return (
    <main className="mx-auto max-w-3xl px-6 py-16">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: toSafeJsonLdString(jsonLd) }}
      />
      <nav aria-label="Breadcrumb" className="mb-6 text-sm opacity-70">
        <a href={canonical}>Home</a> / <a href={`${canonical}/#services`}>Services</a>
      </nav>
      <h1 className="text-4xl font-bold">
        {page.name}
        {tenant.target_location ? ` in ${tenant.target_location}` : ""}
      </h1>
      {page.description && <p className="mt-6 text-lg">{page.description}</p>}
      {page.body?.map((paragraph, i) => (
        <p key={i} className="mt-4">
          {paragraph}
        </p>
      ))}
      <a
        href={ctaHref}
        className="mt-8 inline-block rounded-lg px-6 py-3 font-semibold"
        style={{ background: "var(--brand-primary, #111)", color: "#fff" }}
      >
        Book {page.name}
      </a>
      {page.faq && page.faq.length > 0 && (
        <section className="mt-12">
          <h2 className="text-2xl font-semibold">Frequently asked questions</h2>
          {page.faq.map((item) => (
            <div key={item.question} className="mt-4">
              <h3 className="font-semibold">{item.question}</h3>
              <p>{item.answer}</p>
            </div>
          ))}
        </section>
      )}
      {others.length > 0 && (
        <section className="mt-12">
          <h2 className="text-2xl font-semibold">Other services</h2>
          <ul className="mt-4 list-disc pl-6">
            {others.map((p) => (
              <li key={p.slug}>
                <a href={`${canonical}/services/${p.slug}`}>{p.name}</a>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
