// Runs after `npm run build` (the postbuild hook): writes dist/sitemap.xml.
//
// Generated rather than kept in public/ because the product pages come from
// scripts/items.json, which changes every time inventory does — a hand-kept
// sitemap would be stale after the first listing. A fresh clone has an empty
// catalog (see ensure-catalog.mjs), so it just lists the fixed pages.
//
// Left out on purpose: /admin and /login (private), /checkout/* (only
// reachable mid-purchase), /code and /code/:code (code-only listings are
// meant for whoever holds the code, not for search), and /promptworks
// (redirects off-site). robots.txt in public/ says the same.
import { readFileSync, writeFileSync } from "node:fs";

// The live site's address. SITE_URL overrides it for a build meant for
// somewhere else; deploy.sh doesn't set it, so production gets the default.
const SITE = (process.env.SITE_URL || "https://nexfixtech.com").replace(/\/+$/, "");

const PAGES = [
  "/",
  "/shop",
  "/services",
  "/tutoring",
  "/sell",
  "/about",
  "/contact",
  "/help",
  "/conditions",
  "/returns",
  "/terms",
  "/privacy",
  "/rhinotrade",
];

const catalog = JSON.parse(
  readFileSync(new URL("../../scripts/items.json", import.meta.url), "utf8"),
);

const escapeXml = (s) =>
  s.replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]);

const entry = (path, lastmod) =>
  `  <url>\n    <loc>${escapeXml(SITE + path)}</loc>\n` +
  (lastmod ? `    <lastmod>${lastmod}</lastmod>\n` : "") +
  `  </url>`;

const urls = [
  ...PAGES.map((p) => entry(p)),
  ...catalog
    // Only well-formed dates make it in — a bad lastmod gets the whole
    // sitemap flagged in Search Console, a missing one is fine.
    .map((item) =>
      entry(
        `/product/${encodeURIComponent(item.id)}`,
        /^\d{4}-\d{2}-\d{2}$/.test(item.dateAdded ?? "") ? item.dateAdded : undefined,
      ),
    ),
];

const xml =
  `<?xml version="1.0" encoding="UTF-8"?>\n` +
  `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`;

writeFileSync(new URL("../dist/sitemap.xml", import.meta.url), xml);
console.log(`sitemap.xml: ${PAGES.length} pages + ${catalog.length} listings (${SITE})`);
