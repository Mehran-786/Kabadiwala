# Online Kabadiwala

MongoDB/Mongoose marketplace for household and business scrap sellers and approved collectors.

## Stack

- Node.js 20.19+, Express 5, ES modules
- MongoDB/Mongoose for all application data and the admin activity log
- Custom scrypt authentication and HMAC-signed access/opaque refresh cookies
- Helmet CSP, express-validator, express-rate-limit, multer
- React 19 + Vite + Tailwind CSS for `/app/`
- MongoDB replica-set transaction support

Supabase/Postgres and Supabase Auth were removed. The AI estimate edge functions `estimate-scrap` and `notify` have no MongoDB replacement and are intentionally not implemented.

## Project structure

```
Kabadia/
├── backend/             Express API (the only thing that talks HTTP)
│   ├── server.js        createApp(): middleware, routes, static hosting, cron endpoint
│   ├── api/index.js     serverless entry point (re-exported by /api/index.js for Vercel)
│   ├── src/
│   │   ├── config/      env.js: settings and assertConfig
│   │   ├── middleware/  auth, validation helpers, error handler
│   │   ├── routes/      one router per area (auth, listings, wallet, ...)
│   │   ├── lib/         services: marketplace, auth, storage, activityLog, store
│   │   └── jobs.js      interval jobs (expiry, recurring listings)
│   ├── scripts/         create-admin.js
│   ├── tests/           API tests (node:test) + e2e/ browser tests (Playwright)
│   └── .env.example     copy to backend/.env
├── frontend/            everything the browser loads
│   ├── public/          static multi-page site (HTML, css/, js/, img/); public/app/ is the React build
│   ├── client/          React 19 + Tailwind source for the /app/ insights page
│   ├── tests/           frontend unit tests
│   └── vite.config.js
├── database/            data layer
│   ├── repositories/    mongoRepos.js (MongoDB/Mongoose), memoryRepos.js (tests only)
│   ├── seeds/           seed-demo.js (demo users, listings, chat, dispute)
│   └── scripts/         wallet-reconcile.js
├── api/index.js         Vercel serverless shim
├── vercel.json          Vercel config (rewrites, cron)
├── docs/                reports, design notes, screenshots
└── package.json         npm workspaces: backend, frontend, database
```

The backend depends on the database layer (`backend/src/lib/store.js` imports the repositories). It serves `frontend/public/` as static files. Dependencies are installed once at the repository root (npm workspaces) so the three folders share one `node_modules`.

## Run

Run every command from the repository root.

```powershell
npm install
copy backend\.env.example backend\.env
npm run dev
```

For a real MongoDB deployment, set `MONGODB_URI` and a 32+ character `AUTH_SECRET`. MongoDB must run as a replica set for transactions. Atlas deployments are replica sets.

```powershell
npm start
npm run seed:demo
npm run create-admin -- --email admin@example.com --password 'A-long-password-123'
npm run wallet:reconcile          # report only; exit code 2 when a wallet drifts
npm run wallet:reconcile -- --fix # set drifted wallets to their ledger sums
npm test
npx playwright install chromium   # once per machine, before the browser tests
npm run test:e2e
npm run build
```

Demo seed login password: `Password123!`; demo admin: `admin@kabadiwala.test`.

## Settings

| Name | Meaning |
| --- | --- |
| PORT | HTTP port for `npm start` (default 3000) |
| MONGODB_URI | MongoDB replica-set connection string |
| AUTH_SECRET | 32+ character secret for access/photo HMAC signing |
| COOKIE_SECURE | `false` only for local HTTP |
| TRUST_PROXY | Number of proxy hops to trust (`1` on Vercel, Render or Heroku), `true`, or a list of proxy IPs; default `false` |
| AUTH_RATE_LIMIT | Login/register attempts per 15 minutes |
| API_RATE_LIMIT | General API requests per 15 minutes |
| CORS_ORIGINS | Comma-separated cross-origin origins |
| RUN_JOBS | Set `false` to disable interval jobs |
| CRON_SECRET | Bearer secret for `/api/internal/jobs/run` (GET for Vercel Cron, or POST) |
| ADMIN_EMAIL/ADMIN_PASSWORD/ADMIN_NAME | Optional bootstrap values |

## Admin bootstrap

`npm run create-admin` creates or promotes the requested email. It is idempotent and requires a password of at least 12 characters. Promoting an existing account keeps that account's current password. Prefer `ADMIN_EMAIL`/`ADMIN_PASSWORD` environment variables over `--password`, which other local users can see in the process list.

## Collector API

| Method | Path | Role | Body |
| --- | --- | --- | --- |
| GET | `/api/collector/listings` | Approved collector | Optional lat, lng, radius_km, material, limit, cursor |
| POST | `/api/listings/:id/bids` | Approved collector | `{ items, note? }` |
| DELETE | `/api/listings/:id/bids` | Approved collector | None |
| GET | `/api/collector/bids` | Approved collector | None |
| GET | `/api/collector/jobs` | Approved collector | None |

Browse results expose only approximate coordinates and listing information. Exact locations are available only after bid acceptance. Sellers get 403 on these routes; pending or rejected collectors get 403. `cursor` is the `next_cursor` of the previous page.

## Status codes

`400` invalid input, `401` not logged in, `403` wrong role or not approved, `404` not found or not visible, `409` conflict (email already registered, dispute already open or resolved, pickup already rated), `413` body over 200 kB. Errors always have the shape `{ ok: false, error }`.
