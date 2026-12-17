# Online Kabadiwala

Scrap marketplace: Node.js, Express 5, MongoDB (Mongoose), plain HTML/CSS/JavaScript, and one React page.

```
backend/   server.js, db.js, auth.js, listings.js, wallet.js, admin.js, tools.js
frontend/  public/ (pages, css, js), client/ (React source for /app/)
```

## Run

```powershell
npm install
npm run dev          # temporary database with demo data, http://localhost:3000
```

With a real database: copy `backend/.env.example` to `backend/.env`, set `MONGODB_URI` and `AUTH_SECRET`, then `npm start`.

Other commands: `npm run seed`, `npm run admin -- <email> <password>`, `npm run reconcile`, `npm run build` (React page).

See VIVA_GUIDE.md for how it works.
