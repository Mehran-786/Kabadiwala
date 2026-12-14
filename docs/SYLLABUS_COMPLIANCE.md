# Kabadia: syllabus compliance audit (Part C)

**This is a report only. Nothing in the project was changed, replaced or removed for syllabus reasons.** Every recommendation below waits for the owner's approval.

- **Allow-list used:** lectures L1–L4, L8–L16 and L18–L25, as given in the audit brief.
- **Missing lectures:** L5, L6, L7 and L17 were not provided. Anything that could plausibly have been taught there (more CSS selectors and properties, more JavaScript, Node/npm module basics) is marked **UNKNOWN: confirm with instructor**, not "out of syllabus".
- **Paths:** written relative to the old `web/` folder; line numbers are from the audit scan. Since the folder split: `src/lib/mongoRepos.js` and `memoryRepos.js` are in `database/repositories/`, `scripts/seed-demo.js` is `database/seeds/`, `scripts/wallet-reconcile.js` is `database/scripts/`, `public/` and `client/` are under `frontend/`, and `server.js`, `src/` (rest), `tests/`, `api/` are under `backend/`.
- **Recommendations:**
  - **KEEP:** stays. A short viva note says how to defend it.
  - **REPLACE:** a syllabus-covered alternative exists, is low-risk and loses nothing important.
  - **REMOVE:** no rows. Nothing found is unused or decorative enough to delete.
  - **UNKNOWN:** may fall in a missing lecture.
- **Security and money rule:** where a syllabus alternative would be less safe, the recommendation is **KEEP**, as required by the brief. Those rows are marked 🔒.

---

## 1. Out-of-syllabus items

### 1.1 Database / Mongoose / MongoDB

| # | Area | What is used | Where (file:lines) | Why out of syllabus | Syllabus alternative (lecture) | Recommendation | Risk if replaced |
|---|---|---|---|---|---|---|---|
| 1 | DB | Multi-document transactions (`withTransaction`, `startSession`) on a replica set 🔒 | `src/lib/marketplace.js:167+` (13 uses), `src/lib/mongoRepos.js` `withTransaction` | L22/L23 teach single CRUD calls, not transactions | Sequential `updateOne` calls (L23) | **KEEP** | **High:** a crash between debit and credit would lose or create money. The audit proved this (test `T6 failure between collector debit and seller credit…`) |
| 2 | DB | Guarded atomic wallet decrement: `findOneAndUpdate` with `balance: {$gte}` in the filter, pipeline update with `$round` 🔒 | `src/lib/mongoRepos.js:~500–520` | L23 shows `$gte` and `$set` separately, not as a compare-and-set or pipeline update | `find` → check in JS → `updateOne($set)` (L23) | **KEEP** | **High:** read-check-write let 20 of 20 parallel withdrawals succeed on a balance that covered 10 |
| 3 | DB | Compare-and-set status changes (`updateOne({id, status: expected})`, `resolveIfOpen`) and `withLock` promise mutex 🔒 | `src/lib/mongoRepos.js` (23 CAS helpers), `src/lib/marketplace.js:23` | Concurrency control is not taught | Plain `updateOne` (L23) | **KEEP** | **High:** double accept, double payout |
| 4 | DB | `aggregate()` pipelines (`$match`, `$group`, `$facet`, `$sum`, `$avg`) | `src/lib/activityLog.js:63`, `src/lib/mongoRepos.js:398, 472, 528, 540, 591` | L23 covers `find`, `skip/limit/sort` only | `find()` then JS `reduce` (L12) | **KEEP** | Medium: correct but slower; it reintroduces the N+1 pattern the audit removed (54 → ≤ 8 queries) |
| 5 | DB | Update operators `$inc`, `$push`, `$setOnInsert`, `upsert: true` | `src/lib/mongoRepos.js:226, 551` (`$inc`), `370, 374` (`$push`), 5× `$setOnInsert`, 8× upsert | L23 lists `$set` only | Read the document, change the array or number in JS, `$set` it back (L23) | **KEEP** | Medium: read-modify-write loses concurrent updates (photo capacity went to 9/8 in the audit) |
| 6 | DB | `.lean()` | 42 uses in `src/lib/mongoRepos.js` | Not taught | Plain `find()` documents (L23) | **KEEP** | Low: it is a performance flag. Removing it works but returns heavier Mongoose documents |
| 7 | DB | `distinct()` | `src/lib/mongoRepos.js:351, 527, 622` | Not taught | `find().select('field')` + `new Set` (L23 + L12) | **KEEP** | Low: two lines each; no real gain from replacing |
| 8 | DB | TTL, unique, partial and compound indexes; `syncIndexes` | `src/lib/activityLog.js:23`, `src/lib/mongoRepos.js:39, 129, 203` (20 unique, 9 compound) | L23 mentions indexing "conceptually" only | None: uniqueness would have to be checked in code (racy) | **KEEP** 🔒 | High: duplicate emails, ratings or disputes under concurrency; refresh tokens never expiring |
| 9 | DB | `sanitizeFilter` + `mongoose.trusted()` 🔒 | `server.js:34`, `src/lib/mongoRepos.js:5+` | Not taught (L25 says "request validation" only) | Validation only | **KEEP** | **High:** NoSQL operator injection (T1) |
| 10 | DB | `Schema.Types.Mixed` | `src/lib/mongoRepos.js:62–65, 78` | L23 lists String, Number, Boolean, Date | A nested sub-schema (L23) | **KEEP** | Medium: needs a schema rewrite and data shape check for listing items and events |
| 11 | DB | Counters collection (`nextSeq`) for numeric ids | `src/lib/mongoRepos.js` (17 uses) | Not taught | Default `_id` ObjectId (L23) | **KEEP** | High: route params and the frontend use numeric listing ids; changing them breaks existing routes (forbidden by the brief) |
| 12 | DB | Photos stored as `Buffer` in MongoDB; HMAC-signed photo URLs | `src/lib/mongoRepos.js:166`, `src/lib/storage.js:7, 20, 33, 40` | Binary storage and signed URLs are not taught | Upload folder + `express.static` (L18) | **KEEP** 🔒 | High: Vercel has no persistent disk; unsigned static URLs would expose every seller's photos |
| 13 | DB | Wallet document + append-only ledger design; `wallet:reconcile` script | `src/lib/mongoRepos.js` wallets/walletLedger, `scripts/wallet-reconcile.js` | Schema design is taught, ledger accounting is not | Single `balance` field (L23) | **KEEP** 🔒 | High: no audit trail, no way to detect or repair drift |
| 14 | Tests | `mongodb-memory-server` (in-memory replica set) | `tests/helpers/testEnv.js` | Not taught | Tests against a real local MongoDB (L22) | **KEEP** | Low for the app, high for the tests: transaction tests need a replica set |

### 1.2 Server / Express

| # | Area | What is used | Where (file:lines) | Why out of syllabus | Syllabus alternative (lecture) | Recommendation | Risk if replaced |
|---|---|---|---|---|---|---|---|
| 15 | Auth | Custom HMAC-signed access token + opaque refresh tokens with rotation, 10 s grace window and family revocation 🔒 | `src/lib/auth.js:25, 35`, `src/middleware/auth.js` | L25 teaches JWT (or `express-session`, L20), not a custom token format | `jsonwebtoken` access + refresh (L25), or `express-session` with a persistent store (L20) | **KEEP** | **High:** a rewrite touches every route and session. A simple JWT setup without rotation and reuse detection is weaker (T2 tests would fail) |
| 16 | Auth | Password hashing with `crypto.scrypt` (salted, constant-time compare) 🔒 | `src/lib/auth.js:11, 18, 117` | L25 names bcrypt / Argon2id | `bcrypt` (L25) | **KEEP** | Medium: all existing hashes would need re-hashing on next login; bcrypt is not stronger, and truncates input at 72 bytes |
| 17 | Security | `crypto.timingSafeEqual` | `server.js:100`, `src/lib/auth.js:20, 38`, `src/lib/storage.js:40` | Not taught | `===` comparison | **KEEP** 🔒 | Medium: timing side-channel on the cron secret and on token signatures |
| 18 | Security | `helmet` with a Content-Security-Policy | `server.js:45` | Not named (L25 has a "security checklist") | Manual `res.set()` headers (L19) | **KEEP** | Medium: easy to miss headers; CSP limits XSS impact |
| 19 | Security | `express-rate-limit` (API + auth limiters), `trust proxy` | `server.js:41, 62, 129`, `src/config/env.js` | Not taught | Custom counting middleware (L21) | **KEEP** | Medium: brute-force on login |
| 20 | Validation | `express-validator` (80 rules) + custom `scalar` / `plainQuery` guards | `src/routes/*.js`, `src/middleware/errorHandler.js` | L25 asks for "request validation" but names no library | Hand-written checks in each route (L18) | **KEEP** | High: the audit found hand-crafted edge cases (arrays, operators) that caused 500s |
| 21 | Uploads | `multer` (memory storage, size/count limits) + magic-byte check | `src/routes/listings.js:5–18, 63, 129` | Multipart uploads are not taught | None in the syllabus (`express.json/urlencoded` cannot parse files) | **KEEP** | High: no upload feature without it |
| 22 | Structure | Service layer `src/lib/marketplace.js` called from `src/routes/*.js`, instead of a `controllers/` folder | `src/lib/marketplace.js`, `src/routes/` | L18 teaches routes + controllers | Move each handler into `controllers/*.js` (L18) | **KEEP** | Medium: a large refactor (forbidden by the brief). The service layer is the controller logic, shared with the cron jobs |
| 23 | Modules | ES modules (`import`/`export`) on the server | All `*.js` (`"type": "module"`) | L18 examples use CommonJS `require`; L11 does teach ES modules | CommonJS (L18) | **UNKNOWN: confirm with instructor** (L17 missing; L11 covers ES modules) | High: every file changes |
| 24 | Ops | Background jobs with `setInterval`, cron endpoint, serverless entry (`api/index.js`, `vercel.json`) | `src/jobs.js:24`, `server.js:90`, `api/index.js:9` | Deployment and scheduling are not taught | `app.listen` only (L16) | **KEEP** | Medium: listings would never expire; the Vercel deployment would not run |
| 25 | HTTP | CORS with `credentials: true` and an allow-list | `server.js:76` | L21 lists CORS; credentialed CORS goes slightly beyond | `cors()` default (L21) | **KEEP** 🔒 | Medium: `cors()` with `*` cannot carry cookies; widening origins is less safe |
| 26 | Language | Optional chaining `?.` and nullish `??` | `src/lib/marketplace.js` (23× `?.`, 14× `??`) | Not in L11's list | `&&` and `||` (L11) | **UNKNOWN: confirm with instructor** | Low, but `||` treats `0` as missing (e.g. a balance of 0) |
| 27 | Language | `Map` / `Set`, `structuredClone`, `Buffer` | 55× Map/Set; `src/lib/memoryRepos.js:4`; 15× Buffer | Not in L11/L12 | Plain objects/arrays (L11), JSON round-trip (L14) | **KEEP** | Low; `structuredClone` is in the test-only memory repo |

### 1.3 HTML (`web/public/`)

| # | Area | What is used | Where (file:lines) | Why out of syllabus | Syllabus alternative (lecture) | Recommendation | Risk if replaced |
|---|---|---|---|---|---|---|---|
| 28 | HTML | `<template>` element | `public/seller/new-listing.html:82` | Not in L3 | `document.createElement` (L13) | **REPLACE** (optional) | Low: one template, a few lines of JS. Must keep the output identical |
| 29 | HTML | `loading="lazy"` on images | 7×, e.g. `public/index.html:104` | Not in L3 | Plain `<img>` (L3) | **KEEP** | Low (slower first load on mobile only) |
| 30 | HTML | `data-*` attributes | 29× | Not in L3 | `id`/`class` lookups (L13) | **KEEP** | Medium: event delegation (L13) reads them |
| 31 | HTML | ARIA (`aria-*`, `role=`) | 74× `aria-*`, 35× `role=` | L3 lists "accessibility" without ARIA detail | Semantic elements only (L3) | **KEEP** | Medium: accessibility regressions (tab panels, live regions, chart labels) |
| 32 | HTML | `autocomplete`, `rel="noopener"`/`preload`, `<meta name="description">` | `public/auth/login.html:22` (7× autocomplete), 20× `rel`, `public/index.html:6` | Not detailed in L3 (L3 covers SEO generally) | Omit | **KEEP** | Low; `noopener` is a security fix for `target=_blank` |

### 1.4 CSS

| # | Area | What is used | Where (file:lines) | Why out of syllabus | Syllabus alternative (lecture) | Recommendation | Risk if replaced |
|---|---|---|---|---|---|---|---|
| 33 | CSS | `clamp()` fluid sizes | `public/css/home.css:73` (6×) | L4 lists `calc()` only | `@media` + `rem`/`vw` (L10) | **KEEP** | Low-medium: visual change (forbidden by the brief) |
| 34 | CSS | `aspect-ratio`, `object-fit` | `public/css/home.css:282, 288` (6× / 7×) | Not listed | Padding-percentage box (L4) | **UNKNOWN: confirm with instructor** (L5–7) | Low-medium: visual change |
| 35 | CSS | Selectors `:is()`, `:where()`, `:has()`, `:focus-visible`, `:not()`, `:nth-*` | `public/css/base.css:77, 421, 441`, `public/css/auth.css:23`, `public/css/seller-wallet.css:21` (19× `:not/:nth`) | L4 lists basic selectors and link states | Extra classes (L4) | **UNKNOWN: confirm with instructor** (L5–7) | Low-medium: `:focus-visible` is keyboard accessibility |
| 36 | CSS | `clip-path` / `mask`, `outline-offset` | `public/css/home.css:154`, `public/css/base.css:79` | Not listed | Images / borders (L4) | **UNKNOWN: confirm with instructor** (L5–7) | Low: decorative |
| 37 | CSS | `prefers-reduced-motion` media feature | `public/css/base.css:476`, `public/css/home.css:434`, `client/src/index.css:51`, `public/js/components.js:146` | L8/L10 teach `@media` with widths | Width-only `@media` (L10) | **KEEP** | Low, but users who turn off motion would get animations |
| 38 | CSS | Tailwind v4 via Vite (`@import "tailwindcss"`, `@theme`, `@layer`) for the React page | `client/src/index.css:1, 3, 32, 34` | L10 teaches Tailwind via CDN and `src/input.css` | Tailwind CDN (L10) | **KEEP** | Medium: the CDN build is for prototyping and would conflict with the CSP. Utility classes are the same as taught |

### 1.5 Frontend JavaScript and libraries

| # | Area | What is used | Where (file:lines) | Why out of syllabus | Syllabus alternative (lecture) | Recommendation | Risk if replaced |
|---|---|---|---|---|---|---|---|
| 39 | JS | `class` syntax | `public/js/api.js:4`, `client/src/lib/api.js:6` | Not in L11's list | Object literal + functions (L11) | **UNKNOWN: confirm with instructor** | Low |
| 40 | JS | `??` in the browser | `public/js/admin-disputes.js:36`, `public/js/components.js:26`, `public/js/seller-dispute.js:22`, `client/src/lib/api.js:4` | Not listed | `||` (L11) | **UNKNOWN: confirm with instructor** | Low |
| 41 | Browser API | `IntersectionObserver`, `ResizeObserver`, `requestAnimationFrame`, `matchMedia` | `public/js/motion.js:5, 15, 19, 62`, `public/js/components.js:146` | Not in L13 | `scroll` / `resize` events (L13) | **KEEP** | Low-medium: scroll handlers are slower and change animation timing (visual) |
| 42 | Browser API | `AbortController` | `client/src/hooks/useFetch.js:13` | Not in L15 | Ignore late responses with a flag (L15) | **KEEP** | Low: stale data races in React |
| 43 | Browser API | `URLSearchParams`, `Intl` / `toLocaleString` | `public/js/components.js:29, 35` | Not listed | Manual string split / number formatting | **KEEP** | Low-medium: manual parsing invites encoding bugs |
| 44 | Browser API | `FormData`, `URL.createObjectURL` (photo preview), `navigator.geolocation` | `public/js/api.js:53`, `public/js/seller-new-listing.js:50, 110, 179` | Not listed | None for file uploads / location | **KEEP** | High: core features (photo upload, pickup location) |
| 45 | Library | Leaflet maps | `public/seller/listing.html:8`, `public/seller/new-listing.html:8` | Third-party library | Address text only | **KEEP** | High: map picker is a core feature |
| 46 | Library | Chart.js | `public/js/admin-analytics.js:12`, `public/js/rates.js:41`, `public/js/seller-history.js:30` | Third-party library | Hand-drawn `<canvas>`/SVG charts (L3) | **KEEP** | Medium: much more code for the same charts |
| 47 | Framework | React 19 + hooks + Vite for the `/app/` insights page | `client/src/**` | React is not taught (L24 covers CSR vs SSR conceptually) | Vanilla DOM page (L13) or EJS (L24) | **KEEP** | High: full rewrite of one page; the rest of the site is already vanilla JS |
| 48 | Tooling | `node:test`, Playwright e2e | `tests/**` | Testing is not taught | Manual testing | **KEEP** | High: the audit evidence depends on these tests |

---

## 2. KEEP: viva notes (2–3 sentences each)

1. **Transactions (#1):** "A sale moves money out of the collector's wallet and into the seller's. If the server crashed half-way, money would vanish or be created. A MongoDB transaction makes all the writes happen together or not at all; that is why the database runs as a replica set."
2. **Guarded decrement (#2):** "Checking the balance in JavaScript and then saving is a race: two withdrawals can both see enough money. Putting `balance >= amount` inside the update filter lets MongoDB do the check and the change in one step, so the balance can never go negative."
3. **Compare-and-set and locks (#3):** "Every status change says 'only if it is still in the status I expect'. If two people act at once, one update matches and the other gets a clear error, so a listing cannot be accepted twice."
4. **Aggregation (#4):** "This is the same idea as `find` plus `reduce`, but done inside the database, so we send one query instead of one per listing. It cut the listing page from 54 queries to 8."
5. **`$inc`, `$push`, upsert (#5):** "These are atomic versions of `$set`: they change a number or array without reading it first, so two requests at the same time cannot overwrite each other."
6. **`.lean()` (#6):** "It returns plain JSON objects instead of full Mongoose documents. We only read the data, so it is faster and uses less memory."
7. **`distinct()` (#7):** "It is `find().select(field)` with duplicates removed, done by the database in one call."
8. **Indexes (#8):** "Unique indexes stop duplicate emails or two ratings for one sale even when two requests arrive at the same time; a code check cannot do that. TTL indexes delete expired refresh tokens and old log entries automatically."
9. **sanitizeFilter (#9):** "Without it, a login body like `{"email": {"$ne": null}}` could match any user. Mongoose wraps anything that looks like an operator; we mark our own trusted operators explicitly."
10. **Mixed type (#10):** "Listing items and events vary in shape. We validate them in the route instead of in the schema."
11. **Counters (#11):** "Listings use short numeric ids that appear in URLs and in the mobile app. A counters collection with `$inc` gives the next number atomically."
12. **Photos in the database, signed URLs (#12):** "The app runs on Vercel, which has no permanent disk, so photos are stored in MongoDB. Each photo link carries an HMAC signature, so only someone the server gave the link to can open it."
13. **Wallet + ledger (#13):** "The wallet holds the current balance; the ledger keeps every movement, like a bank statement. The reconcile script checks that they agree and reports drift."
14. **mongodb-memory-server (#14):** "Tests start a throw-away MongoDB replica set in memory, so they need no installed database and can test transactions."
15. **Custom tokens (#15):** "It works like the JWT pattern from L25: a short signed access token and a long-lived refresh token. We added rotation: each refresh token works once, and reusing an old one logs out the whole session family, which detects stolen tokens."
16. **scrypt (#16):** "scrypt is a salted, deliberately slow password hash like bcrypt, built into Node, so there is no native dependency. Salt, slowness and constant-time comparison are the same ideas as in L25."
17. **timingSafeEqual (#17):** "`===` stops at the first different character, so response time leaks how much of a secret was right. `timingSafeEqual` always takes the same time."
18. **helmet (#18):** "It sets the security headers from the L25 checklist in one line, including a Content-Security-Policy that blocks injected scripts."
19. **Rate limiting (#19):** "It limits each client's attempts so passwords cannot be brute-forced. `trust proxy` makes it count the real client IP behind Vercel's proxy."
20. **express-validator (#20):** "This is the request validation from L25 done with a library, so every route checks types and ranges the same way. The client validates too, but the server never trusts it."
21. **multer (#21):** "Photo uploads arrive as multipart form data, which `express.json()` and `urlencoded()` cannot read. Multer parses them with size and count limits, and we also check the file's magic bytes."
22. **Service layer (#22):** "`marketplace.js` plays the controller role from L18: routes only validate and call it. The same functions are reused by background jobs, which a route-bound controller could not do."
24. **Jobs and serverless (#24):** "Listings must expire on time. Locally a `setInterval` does it; on Vercel a cron calls a secret-protected endpoint, because serverless functions do not run timers."
25. **CORS with credentials (#25):** "This is the CORS middleware from L21, but the browser only sends cookies to an origin we name explicitly, never to `*`."
27. **Map/Set, Buffer (#27):** "Map and Set are built-in collections for lookups by id and removing duplicates. Buffer holds the image bytes."
29–32. **HTML extras:** "`loading=lazy` and `rel=noopener` are small performance and security attributes. ARIA and `data-*` support accessibility (L3) and event delegation (L13)."
33. **clamp (#33):** "It is `calc()` with a minimum and maximum: text scales with the screen like `vw` but never gets too small or too large."
37. **prefers-reduced-motion (#37):** "A media query like the ones from L10, but for a user setting instead of screen width. It turns animations off for people who get motion sickness."
38. **Tailwind via Vite (#38):** "These are the same Tailwind utility classes as L10; Vite builds only the classes we use, instead of loading the CDN script. The CDN build is meant for prototypes and conflicts with our security policy."
41–44. **Browser APIs:** "These are standard browser features. Observers run animations without scroll handlers, FormData sends photos, and geolocation fills the pickup location."
45–46. **Leaflet, Chart.js:** "They draw the map and the charts on `<canvas>`/SVG, which L3 covers, without hundreds of lines of custom drawing code."
47. **React (#47):** "One analytics page is a client-side rendered React app, to show the CSR side of L24's SSR-vs-CSR comparison. It uses the same JSON API as the vanilla pages."
48. **Tests (#48):** "Automated tests prove the money and security rules, including races that are impossible to reproduce by hand."

---

## 3. Syllabus topics demonstrated well

| Topic (lecture) | Where |
|---|---|
| Semantic HTML: header/nav/main/footer, section/article; lang/charset/viewport/title (L3) | `public/index.html:15, 18` and all pages |
| Tables, lists, images with `alt` (L3) | `public/index.html:68`, `public/rates.html:38` |
| Canvas and SVG (L3) | `public/index.html:83`, Chart.js canvases |
| Forms: `label`/`for`, radio, select, textarea, `required`/`pattern`/`min`/`max` (L3) | `public/rates.html:25`, `public/auth/register.html`, `public/seller/new-listing.html` |
| Box model, `box-sizing`, positioning, `z-index`, `:hover` (L4) | `public/css/base.css:46` |
| CSS custom properties, gradients, shadows, radius, transitions, transforms, `@keyframes` (L8) | 328× `var(--`, 16× `@keyframes` |
| Flexbox and Grid (L9) | 33× flex, 49× grid |
| Responsive design: media queries, `rem`/`vw`/`vh`, viewport meta (L10) | 29× `@media` |
| Tailwind utility classes (L10) | `client/src/**` |
| ES6 modules, arrow functions, destructuring, template literals (L11) | `public/js/*.js` (`type="module"`, 19×) |
| Array methods `map`/`filter`/`reduce`/`find` (L12) | throughout |
| DOM, `addEventListener`, `preventDefault` (10×), event delegation with `closest()` (L13) | `public/js/admin-analytics.js:80` |
| Regex validation with `.test()`, JSON (L14) | `public/js/auth-register.js:46, 48` |
| `fetch`, `async`/`await`, `try`/`catch`, `response.ok`, `Promise.all` (L15) | `public/js/api.js:28, 41`, `public/js/admin-analytics.js:26` |
| Express, `Router` (10×), route params, query strings, `express.json()`, `express.static()`, 404 handler, 4-argument error handler (L16, L18, L21) | `server.js:58, 153`, `src/middleware/errorHandler.js` |
| Status codes 200/201/400/401/403/404/409/413/429/500 and `res.status().json()` (L19) | all routes; README "Status codes" section |
| Cookies with HttpOnly/Secure/SameSite, `cookie-parser`, `res.cookie`, `res.clearCookie` (L20) | `server.js:59`, `src/middleware/auth.js:14` |
| Custom middleware (`requireAuth`, `requireRole`) (L21) | `src/middleware/auth.js` |
| MongoDB + Mongoose schemas, `create`/`find`/`updateOne`/`deleteOne`, `$set`/`$gte`/`$gt`, `limit`/`sort`, dotenv, DB error handling (L22, L23) | `src/lib/mongoRepos.js`, `src/config/env.js:2` |
| REST resources, consistent `{ ok, data, error }` JSON, protected routes, RBAC (household / business / collector / admin), salted password hashing (L25) | `src/routes/*.js` |

## 4. Syllabus topics not demonstrated (each optional to add)

- **EJS / server-side templates, `res.render()`, partials (L24):** optional to add.
- **`express-session` and `req.session` (L20):** optional to add. The custom token system replaces it (see #15).
- **Flash messages with `connect-flash` (L24):** optional to add.
- **A `jsonwebtoken` library (L25):** optional to add. The same pattern is implemented by hand (#15).
- **bcrypt / Argon2id (L25):** optional to add. scrypt is used (#16).
- **Morgan request logging (L21):** optional to add. A custom activity log exists.
- **A `controllers/` folder (L18):** optional to add (#22).
- **`express.urlencoded()` and classic HTML form POST (L18):** optional to add.
- **CommonJS `require`/`module.exports` (L18):** optional to add (#23).
- **Tailwind via CDN / `src/input.css` (L10):** optional to add (#38).
- **`populate()` and `select()` projection (L23):** optional to add. Users are batch-loaded by id instead.
- **`skip()`-based pagination (L23):** optional to add. Cursor pagination is used.
- **`<audio>`/`<video>`, `float`, CSS columns, `@supports`, `grid-template-areas`, vendor prefixes (L3, L4, L8, L9):** optional to add.
- **Apache/XAMPP and `php.ini` (L1):** not applicable to a Node project.

## 5. Summary counts

| Recommendation | Count | Items |
|---|---|---|
| KEEP | 40 | #1–22, 24, 25, 27, 29–33, 37, 38, 41–48 |
| REPLACE (optional, low risk) | 1 | #28 `<template>` |
| REMOVE | 0 | — |
| UNKNOWN (confirm with instructor) | 7 | #23 ES modules on the server, #26 / #40 `?.` and `??`, #34 `aspect-ratio`/`object-fit`, #35 modern selectors, #36 `clip-path`/`outline-offset`, #39 `class` |
| **Total rows** | **48** | 🔒 security/money rows: #1, 2, 3, 8, 9, 12, 13, 15, 16, 17, 25 |

## 6. Top 5 items most likely to be questioned

1. **Custom token authentication instead of JWT or `express-session` (#15).** Explain it as "JWT-style access + refresh, with rotation and reuse detection". Have the T2 tests ready to show.
2. **scrypt instead of bcrypt (#16).** Same properties: salted, slow, constant-time compare. Built into Node.
3. **MongoDB transactions and replica set (#1, #2).** Show the T6 failure-injection test: without them, money appears or disappears.
4. **Service layer instead of controllers (#22).** It is the controller layer under another name, and the cron jobs reuse it.
5. **React + Vite page and Tailwind v4 build (#47, #38).** It demonstrates the CSR side of L24 and the Tailwind classes from L10, built for production instead of using the CDN.
