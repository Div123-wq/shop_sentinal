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
- The preview includes one-click shortcuts for popular retailers; each shortcut scans that retailer's homepage only. Enter a full URL for a different store or regional site.
- URL scans are read-only: the proxy makes a normal HTTP(S) `GET`, follows at most five redirects, pins requests to public DNS addresses, and rejects loopback, private, reserved, credential-bearing, and non-standard-port targets. Well-known NAT64 addresses are allowed only when their embedded IPv4 address is public. It reads at most 2 MiB of page content.
- The scan proxy verifies TLS certificates and, when supported by Node.js, trusts both Node's standard roots and the operating system's trusted root store. If a certificate is still rejected, the site may have an incomplete chain; for an organization-managed TLS proxy, install only its verified root certificate through your administrator. Do not disable certificate validation.
- The scanner does not crawl other pages, submit forms, run exploit checks, or send URLs to an external text-extraction service. A site may block automated requests; in that case, open it in Chrome and scan the active page with the extension.
- Findings are limited to observed signals such as an unencrypted connection, insecure form/resource URLs, IP or Punycode hosts, and urgency wording. Missing contact, policy, or review details on one page are not treated as issues. A scan with no findings means no warning signal was detected in that snapshot—not that the site is safe.
- Product checks count up to 100 unique listings detected from structured product data or visible product links and flag explicit counterfeit-like wording (for example, “replica” or “first copy”). They do not determine authenticity: no flagged wording does not prove a product is genuine, and flagged wording alone does not prove a scam.
- The 0–100 observed-risk score adds 70 points per High, 35 per Medium, and 10 per Low finding, capped at 100. Category scores use the same weights. This is a heuristic, not a guarantee that a store is safe or fraudulent.
- The assessment report includes the page URL and title, scan timestamp, findings grouped by severity, evidence, and suggested next steps. Use **Print** to print it or save it as a PDF; printing includes all findings even when the on-screen list is filtered.
- The URL-entry proxy is development-only. A deployed static website needs a secure backend scan endpoint; the extension can still scan the active page.
