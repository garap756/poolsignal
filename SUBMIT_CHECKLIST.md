# PoolSignal — Superteam Earn submission checklist

Competition: Superteam Earn — "Long Tail: Analytics, Data & Media with CoinGecko Data"
Submit deadline: **15 Dec 2026, 23:59 UTC** (16 Dec 2026, 06:59 WIB). Results: 22 Dec 2026.
Listing: https://superteam.fun/earn/listing/long-tail-analytics-data-and-media-with-coingecko-data

## Required by the listing

- [ ] **Live app link** — Vercel deploy. STATUS: BLOCKED, Vercel account not
  connected. User must connect Vercel at https://agent.meta.ai/connectors/connect/vercel,
  then deploy (env vars needed on Vercel: `COINGECKO_API_KEY` — server-only,
  `COINGECKO_API_BASE_URL=https://pro-api.coingecko.com/api/v3`,
  optional `OPENROUTER_API_KEY` for LLM memos, optional `POOLSIGNAL_JOB_SECRET`).
  Verify after deploy: `/api/v1/system/health`, `/pools`, `/survival` show live data.
- [x] **Public GitHub repo** — https://github.com/garap756/poolsignal
  STATUS: text files pushed via GitHub App (see git log on the repo).
  NOT YET ON GITHUB: `public/screenshots/*.png`, `app/favicon.ico`,
  `package-lock.json`, `demo/poolsignal-demo.mp4` (17 MB) — the connector only
  pushes UTF-8 text files, and `package-lock.json` (793 KB) exceeds the CLI
  argument limit. Upload these via GitHub web UI (Add file → Upload files)
  or a local `git push` from a machine with credentials. Until then the
  README screenshot links 404 on GitHub (images exist in `public/screenshots/`).
- [ ] **Demo video (max 3 minutes)** — FILE READY, NOT YET UPLOADED.
  `demo/poolsignal-demo.mp4` — 138.7s, 1280x900, H.264 + AAC, English TTS
  narration, real app screenshots (no slides). Upload to YouTube / Loom / X
  (public link) and paste the link here before submitting.
- [x] **Project name:** PoolSignal
- [x] **README:** setup steps, `.env.example` (no real keys), "How CoinGecko API
  is used", "How Solana is used", screenshots (see above — files pending upload),
  attribution "Market data by CoinGecko" in the footer and per-page data badges.
- [x] **CoinGecko API role:** core data source — new pools (megafilter),
  pool detail, OHLCV, token price. Single server-only adapter; key never in
  the browser, logs, or URLs.
- [x] **Solana role:** Solana onchain market data via CoinGecko (`solana`
  network id) + Proof of Research: published report SHA-256 hash anchored in
  a Memo transaction on Solana devnet (tx `3sBMAY3LhCEAAGuneQyYhYPq1s3H3kPrrtGvG3pBYDAkfhqjPzA7wkzS33Rjum5jPXDrz4mCASy2KLdB3FjgDVY4`,
  finalized slot 529054476, verified via devnet RPC).
- [ ] **Team names on X** — fill in before submitting (Garap's X handle).

## Quality gates (all green, 3 Dec 2026)

- `npm run lint` — 0 errors, 0 warnings
- `npm test` — 67/67 PASS
- `npm run build` — PASS (19 routes)
- `npm run smoke:coingecko` — 6/6 endpoints live (Pro API)
- `npm run smoke:proof` — PASS (devnet Memo tx finalized + verified, tampered report rejected)

## Do NOT submit yet

Submit only after: live app link works, demo video has a public link, binary
files are on GitHub, and the user confirms. Submission happens on Superteam
Earn by the user (or with the user's explicit go-ahead at the end).
