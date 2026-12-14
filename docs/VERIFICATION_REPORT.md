# Kabadia: MongoDB migration verification report

> **Path note:** this audit was done before the folder split. Old `web/src/lib/mongoRepos.js` and `memoryRepos.js` are now `database/repositories/`; `web/scripts/seed-demo.js` is `database/seeds/seed-demo.js`; `web/scripts/wallet-reconcile.js` is `database/scripts/wallet-reconcile.js`; `web/public` and `web/client` are `frontend/public` and `frontend/client`; everything else under `web/` is now under `backend/`.

Audit date: 2026-12-14. Scope: `web/` (Express 5, ES modules, Mongoose 9, custom auth) after the Supabase → MongoDB migration (tasks T1–T12).
Method: read the code, then proved or disproved each claim with a test that ran against a real MongoDB replica set (`mongodb-memory-server`). Every defect below first got a failing test, then the fix, then the passing run.

The project folder is **not a git repository**, so "before" behaviour was captured by running the new tests against the unmodified code. The "before" numbers below come from that run.

---

## 1. Verdict: **READY WITH CAVEATS**

1. All of T1, T2, T4, T5, T6, T7 and T8 are **DONE** after the fixes in this audit. Each has passing tests in `tests/audit.test.js`. Before the audit, T1, T5, T6, T7 and T8 were PARTIAL or BROKEN.
2. Every script works on MongoDB only: `npm install`, `test`, `test:e2e`, `dev`, `start`, `seed:demo`, `create-admin` and `wallet:reconcile`. No `pg` or `embedded-postgres` remains.
3. `npm test`: **98 tests, 98 pass, 0 fail, 0 skipped**. `npm run test:e2e`: **12 tests, 12 pass, 0 fail, 0 skipped**.
4. No known validation defect remains that can cause a 500, a privilege escalation or a money inconsistency. A wrong-type fuzz across every write route returns only 4xx.
5. Caveats (none touch security or money): two admin and seller stats endpoints still read whole collections (performance), several "not found" cases return 400 instead of 404, and an access token stays valid for up to 1 hour after logout (stateless HMAC token). See §6.

---

## 2. Setup results

| Command | Result | Evidence |
|---|---|---|
| `npm install` | OK | `npm ls` clean; `pg` and `embedded-postgres` absent from `package.json` and both lockfiles |
| `npm test` | **98/98 pass, 0 skipped** (~55 s) | Baseline before the audit: 63/63. 35 audit tests added |
| `npx playwright install chromium` + `npm run test:e2e` | **12/12 pass, 0 skipped** | Before the audit fixes: 9/12 (see T9) |
| `npm run dev` | OK | Boots, prints the URL and demo logins; admin login 200; `/api/admin/stats` 200 |
| `npm start` | OK | Boots and prints the URL. `TRUST_PROXY=1` was broken before the fix (T3) |
| `npm run seed:demo` | OK, exit 0, idempotent (second run exit 0, no duplicates) | Fresh DB after seeding: 4 listings (open, accepted, weighed, disputed) plus 1 paid sale, 5 bids, 4 messages, 1 dispute, 3 wallets |
| `npm run create-admin` | OK | Short password → exit 1. Create → "Admin account is ready". Repeat → same (idempotent). Promote an existing user → role admin, approved. Password never printed |
| `npm run wallet:reconcile` | OK after fix (**BROKEN before**) | Before: printed "All wallets match" with a 999,999 drift injected, then silently overwrote the wallet. Now: exit 0 when healthy, **exit 2** and "1 wallet mismatch" on drift, repairs only with `--fix` |
| `grep -ri "supabase\|postgres"` | Clean | Only intentional "removed" notes remain: `README.md:14`, `docs/PROJECT_SUMMARY.md:12`. The stale `package.json` description and an e2e comment were fixed |
| `assertConfig` | OK | Rejects an `AUTH_SECRET` of 9 characters ("AUTH_SECRET (at least 32 characters)") |

Scripts were run against a temporary in-memory replica set on `127.0.0.1:27999` with a random throw-away `AUTH_SECRET`. The replica set has since been stopped, and its helper scripts were deleted.

---

## 3. Part A: task matrix (T1–T12)

Status is **after** this audit. "As found" is the state before any fix.

| Task | Status | As found | Evidence | Fix |
|---|---|---|---|---|
| **T1** NoSQL injection | **DONE** | PARTIAL | Tests: `T1 injected refresh/session cookies get 401…`, `T1 operator objects and arrays in JSON bodies get 400`, `T1 operator keys and repeated params in query strings get 400`. Before: `?status[$ne]=x` returned 200. `sanitizeFilter` was on, but internal `$in/$gt/$ne` were silently wrapped, so the code avoided operators entirely (the cause of N+1 and load-all patterns) | `plainQuery` middleware (`src/middleware/errorHandler.js`, mounted at `server.js:60`); `scalar` guard on every body field; `mongoose.trusted()` for internal operators (`src/lib/mongoRepos.js`) |
| **T2** Session revocation / refresh race | **DONE** | DONE (one memory-repo gap) | `T2 four parallel requests with an expired access token…`, `T2 reuse of a rotated token after the grace window gets 401 and revokes the family`, `T2 loadUser does not clear cookies when refresh fails for a transient reason` | `memoryRepos.refreshTokens.revokeToken` was missing (memory-mode logout revoked nothing). Added |
| **T3** Proxy and rate limits | **DONE** | BROKEN | `T3 TRUST_PROXY=1 counts each forwarded client separately; health and photos are not limited`. Before: `TRUST_PROXY=1` was passed as the string `'1'`, which Express reads as an IP allow-list, so `X-Forwarded-For` was ignored and the 4th distinct client got 429 | `parseTrustProxy()` in `src/config/env.js` (numbers become hop counts) |
| **T4** Admin bootstrap | **DONE** | DONE | `T4 create-admin creates, is idempotent, promotes, never prints the password; admin can log in`, plus the manual runs in §2. Registering with `role: admin` → 400 | None needed (test added) |
| **T5** Collector API | **DONE** | PARTIAL | `T5 browse hides exact location and contact details…`, `T5 browse pagination returns the next page without repeats`, `T5 role gates: seller 403, pending/rejected collector 403…`, `T5 a withdrawn bid cannot be accepted…`. Before: pagination repeated rows (2 unique ids instead of 3); a pending collector got 400 instead of 403; **a withdrawn bid could be accepted (200)**; re-bidding did not reset the status | Cursor fix in `collectorBrowse`; `requireApprovedCollector` helper; `acceptBid` checks `bid.status === 'pending'`; `bids.upsert` sets `status: 'pending'` |
| **T6** Transactions and race-safe wallets | **DONE** | BROKEN | `T6 failure between collector debit and seller credit…`, `T6 twenty parallel withdrawals across two app instances never overdraw`, `T6 repo wallet decrement is guarded even without a session`, `T6 parallel approvals across two instances…`, `T6 booting does not rewrite wallets…`, `T6 npm run wallet:reconcile…`, `T6 money: no float drift…`. Before: **20 of 20 parallel withdrawals succeeded on a balance that covered 10**; booting an instance overwrote wallets from the ledger (100 instead of 999), which could race with a live payout; float drift `0.19999999999999996`; amounts that round to 0 were accepted | Guarded atomic `decrement` (`balance >= amount` in the filter, pipeline update with `$round`); boot only creates missing wallets; `reconcile` is report-only with `--fix`; `round2` and minimums on every money input |
| **T7** State-machine guards | **DONE** | PARTIAL | `T7 accept then expire leaves the listing accepted…`, `T7 two simultaneous accepts of different bids accept exactly one`, `T12 parallel photo uploads never exceed 8 photos…`. Before: photo capacity was read-modify-write | `listings.pushPhotoIfCapacity` is one atomic `updateOne` with `photos.7: {$exists:false}`; `rejectOtherBids` and `rejectPendingForListings` now run inside the caller's session |
| **T8** Dispute consistency | **DONE** | BROKEN | `T8 dispute payout with low balance leaves state unchanged; retry after top-up succeeds; resolving twice is 409`, `T8 resolveDispute is atomic…`, `T8 cancelling an accepted listing rejects the accepted bid`. Before: the dispute payout and the dispute update were **not in one transaction** (after an injected failure a transaction row existed but the dispute was still open); resolving twice gave 400 | `resolveDispute` runs payout plus `disputes.resolveIfOpen` (compare-and-set) in one `withTransaction`; resolved twice → 409; missing → 404 |
| **T9** Test/dev/seed infrastructure | **DONE** (git comparison blocked) | BROKEN | Test files `security`, `collector`, `concurrency`, `admin-bootstrap` and `dispute` exist (1–2 tests each; the deeper coverage is in `audit.test.js`). e2e before: 3 of 12 failed: (a) the demo seed had no chat, no bids on the open listing, no dispute and no paid sale; (b) a real UI bug (below); (c) a stale assertion "log is switched off without MongoDB". **Blocked:** no git history, so removed test names cannot be listed. The suite grew from 63 to 98 and no file was deleted in this audit | Seed completed (`scripts/seed-demo.js`); react-app assertion updated to the enabled dashboard; dead Supabase SQL shims removed from `tests/helpers/testEnv.js` and `devServer.js`; e2e `startStack` no longer hangs when Chromium is missing |
| **T10** Docs and config | **DONE** | PARTIAL | Every env var in `.env.example` (`PORT MONGODB_URI AUTH_SECRET COOKIE_SECURE TRUST_PROXY AUTH_RATE_LIMIT API_RATE_LIMIT RUN_JOBS CORS_ORIGINS CRON_SECRET ADMIN_EMAIL ADMIN_PASSWORD ADMIN_NAME`) is read by the code, and vice versa. `assertConfig` rejects a short secret. README collector table checked against the routes | README: PORT and TRUST_PROXY rows, cron GET/POST, `wallet:reconcile --fix`, Playwright install, "Approved collector" gates, a Status codes section. `package.json` description no longer says Postgres |
| **T11** Serverless / cron | **DONE** | PARTIAL | `T11 cron endpoint accepts GET (Vercel) and POST only with the right secret`. Before: GET → 404, but Vercel Cron sends GET, so jobs never ran in production. `api/index.js` did not call `assertConfig` | `app.all('/api/internal/jobs/run')` with constant-time comparison (unchanged) and `await store.ready()`; `api/index.js` calls `assertConfig` |
| **T12** Hardening | **PARTIAL** (performance only) | PARTIAL | `T12 seller listing page with 50 rows uses a bounded number of queries` (before: **54 queries**, now ≤ 8), `T12 parallel photo uploads never exceed 8 photos or leave orphan files` (before: 9 files for 8 photos), `T12 required indexes exist`. Magic-byte check and ownership-before-write confirmed in `src/routes/listings.js` | `bids.countByListings` aggregate; batched `my_bid`; DB-side status filter and limit; orphan photo deleted when `addListingPhoto` fails; random UUID file names. **Remaining:** `adminStats` and `sellerStats` still load whole collections |

### Extra bug found by e2e (fixed)
**Wallet approval card had no collector name on a first sale.** `getTransactions` looked names up only among users who already had transactions, so a seller's first "Waiting for your approval" card showed no collector.
- Test: `Regression: approval card names the collector on a first sale (no transactions yet)`. Against the old code it failed with `actual: null, expected: 'Test collector 2'`; it now passes.
- Fix: `src/lib/marketplace.js`, `getTransactions` includes the collector ids of weighed listings in the name lookup.

### Regression probes
| Probe | Result |
|---|---|
| Seller A reads seller B's listing, bids or chat | 403/404. Test `Regression: a seller cannot read another seller listing, bids or chat` |
| Register with `role: "admin"` | 400 |
| Approve a payout while a dispute is open | 400 (`tests/money.test.js`) |
| Collector reads exact address or phone before acceptance | Hidden (T5 browse test) |
| Logout then reuse the refresh cookie | 401 |
| Existing behaviour tests (63 before the audit) | All still pass. **Two assertions were deliberately changed 400 → 409** (see §4) |

---

## 4. Part B: validation results

### Behaviour changes to note
- **409 Conflict is now used for duplicates.** Duplicate email on register, duplicate rating, duplicate open dispute, resolving an already-resolved dispute. Before, these returned 400 or 422. `tests/auth.test.js` and `tests/money.test.js` were updated accordingly. The frontend shows `payload.error` for any non-2xx, so the UI is unaffected.
- **Malformed or oversized JSON** now gets 400/413 with a safe message instead of 500.
- **Password message** now states both limits ("at least 8 characters (at most 72)"), matching scrypt input handling and the client.
- **Error handler**: any 4xx error keeps its status and message; anything else is logged and returns the generic 500 message (no internal text leaks).

### Route table
Gate = middleware run before validation. All routes sit behind `plainQuery` (rejects `[`, `]` or `$` in query keys, and non-string query values), the API rate limiter and `loadUser`. All responses use `{ ok, data, error }`.

| Method & path | Gate | Validated input | Notes |
|---|---|---|---|
| POST /api/auth/register | auth limiter | email (string, email, normalised), password (string 8–72), full_name (2–80), phone (optional string, pattern), role ∈ household/business/collector, business_name if business, business_type (scalar ≤ 60) | Duplicate email → 409 |
| POST /api/auth/login | auth limiter | email (string, email), password (string ≤ 1024) | |
| POST /api/auth/logout | none | refresh cookie | Revokes the refresh token |
| GET /api/auth/me | none | none | |
| GET /api/admin/users | admin | status ∈ pending/approved/rejected | |
| POST /api/admin/users/:id/verify | admin | id UUID, status (scalar, enum) | |
| POST /api/admin/users/:id/topup | admin | id UUID, amount (scalar, 1–10,000,000, round2 ≥ 1) | Ledger + wallet in one transaction |
| GET /api/listings | household/business | status ∈ listing statuses, limit/cursor | |
| POST /api/listings | sellers | items[] objects (material enum, est kg bounds, est_max_kg ≥ 0.5), lat/lng/accuracy scalar floats in range, address fields length-bounded | Protected fields (status, seller_id, totals) ignored |
| GET /api/listings/:id | auth | id | Owner, accepted collector or admin only |
| POST /api/listings/:id/photos | sellers | id; angle ∈ known angles; image magic bytes; ≤ 8 photos | Atomic capacity check; no orphan files |
| POST /api/listings/:id/cancel | sellers | id | Rejects the accepted bid |
| POST /api/listings/:id/status | auth | status (scalar, enum), note (trimmed, bounded) | Compare-and-set transition |
| POST /api/listings/:id/weights | collector | weights[] objects, material, weight_kg scalar float bounded | |
| GET /api/listings/:id/bids | sellers | id | Owner only |
| POST /api/listings/:id/accept-bid | sellers | bid_id (scalar UUID) | Bid must be pending |
| GET/POST /api/schedules, DELETE /api/schedules/:id | sellers / business | weekday (scalar 0–6), template (object) | |
| GET /api/collector/listings | approved collector | filters bounded, cursor | Exact location hidden |
| POST /api/listings/:id/bids | approved collector | items[] objects, rate_per_kg (scalar ≥ 0.01, round2 > 0), note bounded | |
| DELETE /api/listings/:id/bids | approved collector | id | |
| GET /api/collector/bids, /api/collector/jobs | approved collector | none | |
| GET/POST /api/listings/:id/messages | auth (party to the listing) | body string, bounded | |
| POST /api/disputes | auth (seller) | listing_id (scalar), reason bounded | Duplicate open dispute → 409 |
| GET /api/admin/disputes | admin | none | |
| POST /api/admin/disputes/:id/resolve | admin | outcome (scalar, enum) | Atomic; twice → 409; missing → 404 |
| GET /api/rates | none | none | |
| POST /api/admin/rates, DELETE /api/admin/rates/:id | admin | material (scalar, enum), rate_per_kg (≥ 0.01, round2 > 0) | |
| GET /api/admin/stats, /api/admin/ai-accuracy; POST /api/admin/ai-accuracy/log/:listingId | admin | listingId | |
| GET /api/seller/stats | household/business | none | |
| GET /api/admin/activity, /api/admin/activity/summary | admin | limit clamped 1–200, days bounded | |
| GET /api/wallet, /api/transactions | auth | none | |
| POST /api/wallet/withdraw | auth | amount (scalar, ≥ 1, round2) | Guarded atomic decrement |
| POST /api/transactions/:listingId/approve | sellers | listingId | One transaction per listing, even across instances |
| POST /api/transactions/:listingId/rate | sellers | rating (scalar int 1–5) | Duplicate → 409 |
| GET /api/health, GET /api/photos | none | signed path for photos | Not rate-limited |
| GET/POST /api/internal/jobs/run | CRON_SECRET (constant-time) | none | |

### Defects found and fixed (each with a failing-then-passing test)
| # | Defect | Before | After | Test |
|---|---|---|---|---|
| B1 | Array or object where a scalar is expected (`bid_id: []`, `listing_id: []`, `rate_per_kg: ["1"]`) | **500** (express-validator v7 iterates arrays, so `isUUID`/`isFloat` passed) | 400 | `B wrong-type values on every write route give 4xx, never 500` |
| B2 | 300 KB body / malformed JSON | **500** | 413 / 400 with a safe message | `B oversized and malformed bodies get 4xx…` |
| B3 | Duplicates returned 400/422 | 400 | 409 | `B conflicts return 409…` |
| B4 | Server and client rules differed (password message, `est_max_kg` ≥ 0.5, unknown photo angle accepted, minimum amounts) | accepted / mismatched | match the client | `B server matches client rules…` |
| B5 | Money amounts rounding to 0 (`0.001`) accepted; float drift | accepted / drift | rejected / `$round` to 2 dp | `T6 money: no float drift…` |
| B6 | Query operator keys ignored rather than rejected | 200 | 400 | `T1 operator keys…` |
| B7 | Mass assignment | Already safe: protected fields ignored | unchanged | `B mass assignment: clients cannot set protected fields` |

---

## 5. Commands to reproduce

```bash
cd web
npm install
npx playwright install chromium        # once, for e2e
npm test                               # 98 tests, expect 0 fail / 0 skipped
npm run build && npm run test:e2e      # 12 tests (pages.test regenerates docs/screenshots)
npm run test -- --test-name-pattern="T6"   # one group, e.g. wallets

# Against a real MongoDB replica set (set MONGODB_URI and AUTH_SECRET in .env first)
npm run seed:demo
npm run create-admin                   # prefer ADMIN_EMAIL / ADMIN_PASSWORD env vars
npm run wallet:reconcile               # exit 0 healthy, 2 drift
npm run wallet:reconcile -- --fix      # repair drift from the ledger
npm start
```

---

## 6. Open items (non-security, non-money)

1. **Performance:** `adminStats` and `sellerStats` load whole collections into memory. Fine for a demo; move them to aggregates before real data volumes.
2. **Status codes:** some "not found" cases return 400 instead of 404, and a non-party posting a chat message gets 400 instead of 403. Access is still denied correctly.
3. **Logout:** the stateless access token stays valid until it expires (≤ 1 h). The refresh token is revoked immediately. This is a known trade-off of HMAC tokens.
4. **Recurring listings:** `createRecurringListings` has no compare-and-set, so two instances running the job at the same moment could each create the week's listing. One bad schedule also stops the loop for the rest.
5. **Photos** can still be added to listings that are no longer open (capacity is enforced; the status is not checked).
6. **create-admin** promoting an existing user keeps that user's password, by design (documented in the README).
7. **Seed output** prints the shared demo password, by design for demo accounts. Never run `seed:demo` against production.
8. **Client vs server amounts:** top-up and withdraw inputs use `step=1` while the server accepts 2-decimal amounts ≥ 1. Deliberate; harmless.
9. **Screenshots** in `docs/screenshots/` were regenerated by the e2e run, and now show the fuller demo data. The originals are backed up outside the project, in the session scratchpad.

---

## 7. Syllabus audit

See [SYLLABUS_COMPLIANCE.md](SYLLABUS_COMPLIANCE.md). That audit is report-only: nothing was changed for syllabus reasons.
