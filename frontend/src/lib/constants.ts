import type { Category, Condition } from "../types";

// Single source of truth for the category list — used by the header nav
// row, the homepage category tiles, and the shop page filter chips, so
// they can never drift out of sync with each other.
export const CATEGORIES: Category[] = ["Phones", "Tablets", "Computers", "Accessories"];

/** Mirrors backend/app/models.py's Condition enum, best first. */
export const CONDITIONS: Condition[] = ["New", "A+ - Excellent", "B - Good", "C - Fair"];

/**
 * The one inbox customers write to. There used to be a second, inquiry@,
 * for questions as opposed to requests; it was dropped in the move to
 * nexfixtech.com, so everything comes here.
 */
export const REQUEST_EMAIL = "request@nexfixtech.com";
export const CONTACT_PHONE = "(305) 763-2541";
/** The same number in E.164, for tel: and sms: hrefs. Most dialers cope with
 *  the formatted version above, but sms: is the fussier of the two and some
 *  Android handsets just drop a href they can't parse. */
export const CONTACT_PHONE_E164 = "+13057632541";

// Same profile linked from promptworks/frontend's footer (data/people.js) —
// kept as one source here too so it's not hand-typed twice across repos.
export const FACEBOOK_MARKETPLACE_URL =
  "https://www.facebook.com/marketplace/profile/100038115972128/";
export const EBAY_PROFILE_URL = "https://www.ebay.com/usr/jcsal1963";

// The actual PromptWorks site, on its own subdomain. Also used by /promptworks
// (see pages/PromptworksPage.tsx) — a bare link handed out without the
// subdomain still lands somewhere real instead of a 404.
export const PROMPTWORKS_URL = "https://promptworks.carlostechsolutions.com";
