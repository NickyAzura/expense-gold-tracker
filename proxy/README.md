# Gold price proxy

A small Cloudflare Worker that gives the app the XAU/USD spot price and USD→MYR rate. It needs no API keys.

1. From this folder, run `npx wrangler login`, then `npx wrangler deploy`.
2. Copy the `https://gold-price-proxy.….workers.dev` address it prints.
3. If it isn't the address already in the app, update `DEFAULT_PROXY` in `index.html`. To use it on your own devices only, paste it into Settings → Gold price instead.

Only the origins in `ALLOWED_ORIGINS` (`worker.js`) can use it from a browser.
