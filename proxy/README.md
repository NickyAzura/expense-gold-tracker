# Gold price proxy

A small Cloudflare Worker that gives the app the XAU/USD spot price, the USD→MYR rate, and coin search and prices in RM. Gold needs no API key.

1. From this folder, run `npx wrangler login`, then `npx wrangler deploy`.
2. Copy the `https://gold-price-proxy.….workers.dev` address it prints.
3. If it isn't the address already in the app, update `DEFAULT_PROXY` in `index.html`. To use it on your own devices only, paste it into Settings → Gold price instead.

Only the origins in `ALLOWED_ORIGINS` (`worker.js`) can use it from a browser.

## Coin prices

Coins come from CoinGecko. Get a free Demo API key at https://www.coingecko.com/en/api/pricing, then run this from the folder and paste the key when asked:

    npx wrangler secret put COINGECKO_KEY

The key stays in Cloudflare. Don't put it in `wrangler.toml` or anywhere else in this repository. Without a key, coin requests still go out, but CoinGecko may refuse many of them. The free plan has a monthly limit, so prices are kept for 10 minutes and search results for a day.
