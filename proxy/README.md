# Gold price proxy

A small Cloudflare Worker that gives the app the XAU/USD spot price and USD→MYR rate. It needs no API keys.

1. From this folder, run `npx wrangler login`, then `npx wrangler deploy`.
2. Copy the `https://gold-price-proxy.….workers.dev` address it prints.
3. In the app, open Settings → Gold price, paste the address and tap Save.

Only the origins in `ALLOWED_ORIGINS` (`worker.js`) can use it from a browser.
