# Store Audit

[![CI](https://github.com/warfield2016/store-audit/actions/workflows/ci.yml/badge.svg)](https://github.com/warfield2016/store-audit/actions/workflows/ci.yml)

Checks a Shopify store's public pages for problems that could get it suspended from Google Shopping. Command line and website, in Node.js with no dependencies.

It runs 32 checks against Google's Merchant Center rules: missing policies, return windows that contradict each other, prices that don't match the structured data, sold-out products marked as in stock, placeholder text and more. Every finding links to the page and, where there is one, to Google's rule.

## Run it

Needs Node.js 18 or newer.

```bash
npm run audit -- yourstore.com   # writes a report to reports/
npm start                        # website on http://localhost:4173
npm test
```

Add `--owner` if you have the owner's permission to scan pages that `robots.txt` excludes. Add `--skip=claims,images` to drop findings you checked by hand.

## How it works

| File | Job |
|---|---|
| [`src/crawl.js`](src/crawl.js) | Reads the store's pages into a plain snapshot. Follows `robots.txt`. |
| [`src/rules.js`](src/rules.js) | Turns a snapshot into findings. No network access, so it is easy to test. |
| [`src/http.js`](src/http.js) | Fetches pages safely. |
| [`src/report.js`](src/report.js) | Builds the HTML report. |
| [`src/server.js`](src/server.js) | The website. |

Two decisions matter most:

- **"Not checkable" is not "missing".** If a page is blocked or fails to load, the report says so and never claims the policy doesn't exist.
- **The server can't be used to reach private networks.** Visitors type in an address, so every connection is checked against private IP ranges at the moment it opens. That also stops a domain from changing its address after the check.

## Limits

- It only sees what is in the page source. Text added by scripts is reported as not checkable.
- Wording checks work in English only.
- The score is mine, not Google's. Only Google decides on suspensions. Not affiliated with Google or Shopify.

## Website settings

All optional: `PORT`, `HOST`, `DATA_DIR`, `BRAND`, `SCANS_PER_HOUR`, and `PAYMENT_LINK` if you want to charge for full reports. Before putting it online, add HTTPS, a privacy notice, and a rate limit that reads the real visitor address behind your proxy.
