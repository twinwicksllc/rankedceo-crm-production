# waas.rankedceo.com: host setup and verification

The website-builder client portal (`/edit/<token>`) is served on
`https://waas.rankedceo.com`. This file lists the infrastructure steps that
go with the code in this change, in the order to do them.

Facts these steps rely on (read from Vercel on 2026-12-11): the Vercel project is
`ranked-ceo-crm`; its domains are added one by one (no `*.rankedceo.com`
wildcard); `rankedceo.com` DNS is at GoDaddy (`ns41/ns42.domaincontrol.com`), not
Vercel.

## Order of operations

1. **Vercel: attach the domain.** Project `ranked-ceo-crm`, Settings, Domains, add
   `waas.rankedceo.com` (Production, no redirect). Vercel shows the DNS record
   it needs.
2. **GoDaddy: add the record.** DNS for `rankedceo.com`: add a CNAME with name
   `waas` and the value Vercel displayed in step 1 (use the shown value; commonly
   `cname.vercel-dns.com`).
3. **Wait for Vercel to mark the domain Valid** and issue the certificate.
   Until then do not deploy step 5 with the redirect on.
4. **Vercel env (Production): `NEXT_PUBLIC_PORTAL_URL=https://waas.rankedceo.com`.**
   Optional because the code defaults to the same value, but set it so the host
   is explicit. It is a build-time variable, so a redeploy is required.
5. **Deploy this change** (merge, or redeploy). With `PORTAL_REDIRECT_CRM` unset,
   the crm-host redirect is dark. The audit host already redirects `/edit/*` to
   the waas host.
6. **Verify on the waas host** (see below). Only continue if all pass.
7. **Vercel env (Production): `PORTAL_REDIRECT_CRM=1`**, then redeploy. This turns
   on the immediate 308 redirect of `crm.rankedceo.com/edit/*` (and the bare and
   `www` hosts) to the waas host.
8. **Verify the redirect** (below).

Rollback: remove `PORTAL_REDIRECT_CRM` and redeploy; crm links work again on the
crm host. The waas host itself can stay.

## Verification

- `https://waas.rankedceo.com/` shows the landing page with three working links.
- `https://waas.rankedceo.com/edit/<a real 32-hex token>` returns 200 and the
  portal home. (The portal needs a tenant with a review token; until the token fix
  lands, a manually created token is needed for this check.)
- `https://waas.rankedceo.com/edit/not-a-token` shows the neutral 404, with the
  title "Page not found | RankedCEO".
- `https://waas.rankedceo.com/dashboard`, `/login`, `/contacts` are 404.
- `https://audit.rankedceo.com/edit/<token>?tab=billing` returns 308 to
  `https://waas.rankedceo.com/edit/<token>?tab=billing`.
- After step 7: `https://crm.rankedceo.com/edit/<token>` returns 308 to the waas
  host; `https://crm.rankedceo.com/review/<anything>` is not redirected.
- Vercel runtime logs show no `[Middleware] Attempting WaaS tenant lookup` lines
  for requests to the waas host.

## Reserved name

`waas` is in `lib/waas/reserved-subdomains.ts`; the tenant create and update API
routes refuse any reserved subdomain. Optional hardening (run by hand): a CHECK on
`tenants.subdomain` rejecting the same names.
