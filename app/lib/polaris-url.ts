/**
 * The Polaris web-components script every admin page loads.
 *
 * `@shopify/shopify-app-react-router` 4.0.0 changed its default to
 * `polaris-2.js`, which restyles the whole admin UI (the "Admin Next" theme).
 * The 4.x upgrade here was a security patch (admin session-token issuer
 * check, Dec 2026), so it pins the URL the app was already serving and leaves
 * the move to Polaris 2 as a separate, reviewed change.
 *
 * This must be passed in BOTH places or the preload header and the script tag
 * disagree: `shopifyApp({ polarisUrl })` and `<AppProvider polarisUrl>`.
 */
export const POLARIS_URL = "https://cdn.shopify.com/shopifycloud/polaris.js";
