# Online Kabadiwala: Project Summary

## Technology

- Node.js 20.19+, Express 5 and ES modules
- MongoDB/Mongoose for users, listings, bids, wallet ledgers, transactions, disputes, photos and activity logs
- Custom scrypt password storage and HMAC-signed access/refresh sessions
- MongoDB replica-set transactions for money and listing state changes
- Helmet, express-validator, express-rate-limit and multer
- React 19, Vite and Tailwind CSS for `/app/`

Supabase/Postgres and Supabase Auth are no longer part of the application. MongoDB is required. AI estimate edge functions and notifications have no replacement and remain explicitly unimplemented.

## Database

The primary collections store users, refresh tokens, listings, bids, messages, transactions, wallet ledger entries, wallet balances, disputes, ratings, schedules and AI accuracy records.

Wallet entries are append-only. The `wallets` collection mirrors ledger balances for fast atomic checks; balances change only through guarded, rounded atomic updates inside the same transaction as the ledger rows. On start the server only creates missing wallets and never rewrites a balance. `npm run wallet:reconcile` reports mismatches (exit code 2); add `-- --fix` to repair them. Production MongoDB must use a replica set.

## Authentication

Registration supports household, business and collector roles. Households are approved automatically; businesses and collectors require admin verification. Refresh tokens are opaque 64-character hex values and rotate with reuse detection. Sessions use `HttpOnly; SameSite=Lax` cookies.

## Security

- Strict Helmet CSP
- Server-side role and verification guards
- 64-character refresh-cookie validation and Mongo filter sanitization
- API and authentication rate limits
- Proxy-aware IP handling through `TRUST_PROXY`
- HMAC-signed, short-lived photo URLs
- Magic-byte image validation

## Operations

Use `npm run dev` for the memory replica-set demo server, `npm start` for a configured MongoDB deployment, `npm run seed:demo` for demo data, `npm run create-admin` for bootstrap administration and `npm run wallet:reconcile` for ledger checks.
