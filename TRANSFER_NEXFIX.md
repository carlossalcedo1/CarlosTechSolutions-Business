# Moving the live site to nexfixtech.com

Tracks GitHub issue #3. The cutover happened on 2026-11-30: the site, its
email and PromptWorks now live on `nexfixtech.com`, and
`carlostechsolutions.com` is being retired behind a redirect.

**Main address:** `https://nexfixtech.com` (bare domain). `www.` and every
old hostname redirect to it.

**Why a redirect and not a mirror:** Stripe sends buyers back to `SITE_URL`
only, and the admin session cookie is scoped to one host. A second hostname
serving the same app would bounce checkouts to the other domain and sign
admins out. A 301 keeps old links working with none of that.

---

## Done

- [x] `nexfixtech.com` added to Cloudflare; tunnel routes for
      `nexfixtech.com` and `www.nexfixtech.com` → `http://caddy:80` on the
      existing tunnel (`TUNNEL_TOKEN` unchanged).
- [x] Resend: `nexfixtech.com` verified. Mail sends as
      `noreply@nexfixtech.com` (tested with the buyer confirmation, sale
      alert and shipped emails).
- [x] Stripe: event destination `https://nexfixtech.com/api/stripe-webhook`
      (`checkout.session.completed` only — the one event the API handles),
      its signing secret in `STRIPE_WEBHOOK_SECRET`. The secret key
      (`sk_live_…`) belongs to the account, not the domain, and is unchanged.
- [x] Shippo webhook URL moved to `https://nexfixtech.com/api/shippo-webhook?token=…`.
- [x] `deploy/.env`: `SITE_URL=https://nexfixtech.com`; `NOTIFY_EMAIL`,
      `SALE_NOTIFY_EMAIL`, `FROM_EMAIL` on `@nexfixtech.com`.
      `backend/.env` (local dev) likewise.
- [x] Cloudflare Email Routing on `nexfixtech.com`: `request@` and `sale@`.
      `inquiry@` was dropped; the site shows `request@` everywhere.
- [x] Hardcoded hostnames: `scripts/gen_code.py`, `deploy/status.sh`,
      `deploy/.env.example`, `frontend/src/lib/constants.ts`.
- [x] PromptWorks moved to `promptworks.nexfixtech.com` (and the AI site to
      `ai.nexfixtech.com`) in their own stack. `PROMPTWORKS_URL` points
      there, and `/promptworks` on this site redirects to it.

Note: contact and request forms don't use email at all — they reach the
owner's phone through Pushover. Email is only for buyer notifications and
the "Sold" alert.

## Still to do

### Cloudflare redirects
- [ ] **`www.nexfixtech.com` → `nexfixtech.com`** — a redirect rule on the
      nexfixtech.com zone. Until it exists, www serves the whole site, and
      a sign-in there is lost the moment Stripe or the login lands on the
      bare domain.
- [ ] **Old domain → new.** A redirect rule on the carlostechsolutions.com
      zone sending `carlostechsolutions.com`, `www.` and `shop.` to
      `https://nexfixtech.com` with path and query kept, 301.

### Stripe
- [ ] Delete the old webhook destination
      (`https://carlostechsolutions.com/api/stripe-webhook`). Since
      `STRIPE_WEBHOOK_SECRET` changed, every delivery to it fails signature
      verification, so it does nothing but generate retry warnings.
- [ ] Settings → Business → **Public details**: website, support email
      (`request@nexfixtech.com`) and support URL (`https://nexfixtech.com/terms`).
      They show on receipts. **Change these before deleting the old email
      routing**, or replies to receipts bounce.

### Email
- [ ] Delete the carlostechsolutions.com Email Routing rules (after the
      Stripe public details above).
- [ ] Resend: remove the carlostechsolutions.com domain.

### Search and listings — saved for later
- [ ] **Google Search Console:** add `nexfixtech.com`, then on the old
      property use **Settings → Change of address** to point at it. Only
      works while the old domain is redirecting, so do it after the
      redirect rule and before the domain lapses.
- [ ] **Everywhere else the old address is published:** Google Business
      Profile, the eBay profile, social profiles, and any printed or QR
      material.

### Before letting carlostechsolutions.com lapse
- [ ] Remove the `carlostechsolutions.com` and `shop.carlostechsolutions.com`
      routes from this tunnel, and the old PromptWorks/AI routes from that
      stack's tunnel.
- [ ] Keep the domain registered 6–12 months after the redirect goes up, so
      old links and search results carry over.

## Passkeys

Origin-bound: anything enrolled on carlostechsolutions.com doesn't work on
nexfixtech.com. Enrolment isn't built yet; when it is, enrol on
nexfixtech.com only.

## Deliberately unchanged

- **`deploy/Caddyfile`** has no hostname — it serves whatever the tunnel
  sends it.
- **Compose project `ctsb` and its container names** — internal, invisible
  to customers. (Since 2026-11-30 the API's data is a bind mount of
  `backend/data`, not a named volume, so renaming would no longer lose it —
  it's just not worth the churn.)
- **`CTS-` inventory id prefixes** — already in existing listings and the
  sold-state store.
- **The repository name and git remote.**

## If it goes wrong

Until the old domain's tunnel routes are removed, it still reaches the same
app. To fall back: set `SITE_URL` in `deploy/.env` back to the old value,
re-enable the old Stripe destination and put its secret back in
`STRIPE_WEBHOOK_SECRET`, and run `./deploy/deploy.sh`. `backend/data/` isn't
touched by a deploy, so sold state, orders and sessions survive either way.
