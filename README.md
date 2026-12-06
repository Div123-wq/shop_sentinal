# React + TypeScript + Vite

This template provides a minimal setup to get React working in Vite with HMR and some Oxlint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the Oxlint configuration

If you are developing a production application, we recommend enabling type-aware lint rules by installing `tsrs` and editing `.oxlintrc.json`:

```json
{
  "$schema": "./node_modules/oxlint/configuration_schema.json",
  "plugins": ["react", "typescript", "oxc"],
  "options": {
    "typeAware": true
  },
  "rules": {
    "react/rules-of-hooks": "error",
    "react/only-export-components": ["warn", { "allowConstantExport": true }]
  }
}
```

See the [Oxlint rules documentation](https://oxc.rs/docs/guide/usage/linter/rules) for the full list of rules and categories.

## Authentication setup

Email/password and Google sign-in use Firebase Authentication. To enable them:

1. Create a Firebase project and register a web app.
2. In Firebase Console, enable **Email/Password** and **Google** under Authentication sign-in providers, and add your app's domain to Authorized domains.
3. Copy `.env.example` to `.env.local` and fill in the web app's `apiKey`, `authDomain`, `projectId`, and `appId`.
4. Restart the Vite server. Set the same `VITE_FIREBASE_*` values in your production hosting environment.

The Firebase web configuration is public client configuration; never put service-account keys or other private credentials in `VITE_*` variables.

## Website scanning

- Only scan websites you own or are authorized to review. A URL scan fetches only the submitted page; the extension reads only the active page snapshot. Neither crawls a domain or probes for exploitable vulnerabilities.
- The browser extension scans the active page snapshot. The local web preview fetches the submitted page through the Vite development proxy.
- The preview includes one-click shortcuts for popular retailers and grocery services. Enter any shopping or grocery website URL—including a product or category page—to scan that exact page. Native mobile apps are not scanned.
- URL scans are read-only: the proxy makes a normal HTTP(S) `GET`, follows at most five redirects, pins requests to public DNS addresses, and rejects loopback, private, reserved, credential-bearing, and non-standard-port targets. Well-known NAT64 addresses are allowed only when their embedded IPv4 address is public. It reads at most 2 MiB of page content.
- The scan proxy verifies TLS certificates and, when supported by Node.js, trusts both Node's standard roots and the operating system's trusted root store. If a certificate is still rejected, the site may have an incomplete chain; for an organization-managed TLS proxy, install only its verified root certificate through your administrator. Do not disable certificate validation.
- The scanner does not crawl other pages, submit forms, run exploit checks, or send URLs to an external text-extraction service. A site may block automated requests; in that case, open it in Chrome and scan the active page with the extension.
- Findings are limited to observed issues such as an unencrypted connection, insecure form/resource URLs, IP or Punycode hosts, product listing wording, and recurring customer complaints visible in reviews. Claims like “Only 3 left” are not reported as problems because the scanner cannot verify whether they are true.
- Review analysis checks up to 200 customer review excerpts found through common review markup, structured review data, and visible same-site review links. It looks for delivery, product-quality, refund/return, and customer-support complaints. Findings include matching excerpts and a page location. The results show a product review signal: complaints found, no matching complaint patterns, or insufficient review data. No matched complaint pattern is not a guarantee of product safety. Scan each product's text-review page; hidden or unloaded reviews, review photos, image-only reviews, and native mobile apps are not analyzed as text. If no excerpts are captured, open the product's review section and scan again. The scanner does not crawl other pages, retrieve reviews from other sites, or verify customer claims.
- Product checks review up to 500 unique listings detected from structured product data or visible product links, including common grocery product paths/cards, and flag explicit counterfeit-like wording (for example, “replica” or “first copy”). Flagged wording appears as a located issue with a direct listing link. It is a reason to review, not proof of a counterfeit product.
- Product ratings are read from visible rating labels and structured product data when available. Ratings are normalized to five stars: above 4 is Good, 3–4 is Mixed, and below 3 is Low; a low rating is listed as a review warning with the product link. The rating and review count are page-provided and are not independently verified.
- The 0–100 observed-risk score adds 70 points per High, 35 per Medium, and 10 per Low finding, capped at 100. Category scores use the same weights. This is a heuristic, not a guarantee that a store is safe or fraudulent.
- The assessment report includes the page URL and title, scan timestamp, findings grouped by severity, evidence, and suggested next steps. Use **Print** to print it or save it as a PDF; printing includes all findings even when the on-screen list is filtered.
- The URL-entry proxy is development-only. A deployed static website needs a secure backend scan endpoint; the extension can still scan the active page.

## Gemini AI assistant

- Add `GEMINI_API_KEY` from Google AI Studio to `.env.local` and restart `npm run dev`. The key is read by the local Vite server and is never exposed through a `VITE_*` variable or sent to the browser.
- After a scan, use **Ask about this scan** to ask Gemini to explain findings or summarize the captured customer reviews. The assistant sends your question, the page URL without query parameters, title, findings, and up to 12 captured review excerpts to Google Gemini. It does not send the full page HTML.
- To use the assistant from the browser extension, keep the local Vite server running at `http://localhost:5173`, copy the Shop Sentinel extension ID from `chrome://extensions`, and set `SHOP_SENTINEL_EXTENSION_ID` in `.env.local` before restarting the server. The local endpoint only accepts that configured extension ID or same-origin dashboard requests from this device.
- The AI endpoint is available only through the local development/preview server. A deployed static site requires a separately deployed, secured server-side Gemini endpoint.
- AI output can be inaccurate. Treat it as an explanation of the supplied page snapshot, not proof that a store or product is safe or unsafe.
