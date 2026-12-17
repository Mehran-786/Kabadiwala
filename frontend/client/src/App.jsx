// App.jsx: the React page at /app/ (live rates and the admin activity log).
import { StrictMode, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';

// ==================== server calls ====================
// api.js: the React app's only door to the server. Same { ok, data, error }
// reply as the other pages. VITE_API_URL is empty for same-origin use; set it
// (and CORS_ORIGINS on the server) to call the API from another origin.
const BASE = import.meta.env.VITE_API_URL ?? '';

class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

async function getJson(url, signal) {
  let res;
  try {
    res = await fetch(`${BASE}${url}`, { credentials: 'include', signal });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new ApiError('Cannot reach the server. Check your connection.', 0);
  }
  const payload = await res.json().catch(() => null);
  if (!res.ok || !payload || payload.ok !== true) {
    throw new ApiError(payload && payload.error ? payload.error : `Request failed (${res.status})`, res.status);
  }
  return payload.data;
}

// ==================== formatting helpers ====================
// format.js: small pure helpers for the React pages (tested with node --test).

const MATERIALS = {
  paper: 'Paper',
  books: 'Books',
  cardboard: 'Cardboard',
  plastic: 'Plastic',
  iron: 'Iron',
  aluminium: 'Aluminium',
  copper: 'Copper',
  ewaste: 'E-waste',
};

const materialLabel = (key) => MATERIALS[key] || key;

const money = (n) => `Rs ${Number(n || 0).toLocaleString('en-PK', { maximumFractionDigits: 2 })}`;

// Width of a bar as a whole percent of the biggest value (0 to 100).
function barPercent(value, max) {
  if (!max || max <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((value / max) * 100)));
}

// Search by material name, then sort: "name", "high" or "low".
function filterAndSortRates(rates, term, mode) {
  const needle = term.trim().toLowerCase();
  const rows = rates.filter((r) => materialLabel(r.material).toLowerCase().includes(needle));
  const byName = (a, b) => materialLabel(a.material).localeCompare(materialLabel(b.material));
  if (mode === 'high') return rows.sort((a, b) => b.rate_per_kg - a.rate_per_kg);
  if (mode === 'low') return rows.sort((a, b) => a.rate_per_kg - b.rate_per_kg);
  return rows.sort(byName);
}

// "POST /api/listings/:id/bids" -> { method: "POST", path: "/api/listings/:id/bids" }
function splitAction(action) {
  const space = action.indexOf(' ');
  return space === -1 ? { method: '', path: action } : { method: action.slice(0, space), path: action.slice(space + 1) };
}

const errorShare = (errors, count) => (count ? Math.round((errors / count) * 100) : 0);

// ==================== useFetch hook ====================
// useFetch.js: loads JSON when the url changes and cancels the old request.

function useFetch(url) {
  const [state, setState] = useState({ data: null, error: null, loading: Boolean(url) });

  useEffect(() => {
    if (!url) {
      setState({ data: null, error: null, loading: false });
      return undefined;
    }
    const controller = new AbortController();
    setState((s) => ({ ...s, loading: true, error: null }));
    getJson(url, controller.signal)
      .then((data) => setState({ data, error: null, loading: false }))
      .catch((error) => {
        if (error.name !== 'AbortError') setState({ data: null, error, loading: false });
      });
    return () => controller.abort();
  }, [url]);

  return state;
}

// ==================== live rates tab ====================
function RatesBoard() {
  const { data, error, loading } = useFetch('/api/rates');
  const [term, setTerm] = useState('');
  const [mode, setMode] = useState('name');

  const rows = useMemo(() => filterAndSortRates(data || [], term, mode), [data, term, mode]);
  const max = useMemo(() => Math.max(0, ...(data || []).map((r) => r.rate_per_kg)), [data]);

  if (loading) return <p className="text-slate-600">Loading rates…</p>;
  if (error) return <p role="alert" className="rounded-xl bg-red-50 p-4 text-red-800">{error.message}</p>;

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      <div className="flex flex-wrap items-end gap-4">
        <label className="flex flex-col text-sm font-medium">
          Search material
          <input
            type="search"
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            placeholder="for example copper"
            className="mt-1 w-64 rounded-lg border border-slate-300 px-3 py-2 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/30"
          />
        </label>
        <label className="flex flex-col text-sm font-medium">
          Sort by
          <select
            value={mode}
            onChange={(e) => setMode(e.target.value)}
            className="mt-1 rounded-lg border border-slate-300 px-3 py-2 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/30"
          >
            <option value="name">Name</option>
            <option value="high">Highest rate</option>
            <option value="low">Lowest rate</option>
          </select>
        </label>
      </div>

      {rows.length === 0 ? (
        <p className="mt-6 text-slate-600">No material matches your search.</p>
      ) : (
        <ul className="mt-6 space-y-3">
          {rows.map((r) => (
            <li key={r.material} data-testid="rate-row" className="grid grid-cols-[8rem_1fr_9rem] items-center gap-4">
              <span className="font-semibold">{materialLabel(r.material)}</span>
              <span className="h-3 overflow-hidden rounded-full bg-mint" aria-hidden="true">
                <span
                  className="block h-full origin-left animate-grow rounded-full bg-brand transition-all duration-500"
                  style={{ width: `${barPercent(r.rate_per_kg, max)}%` }}
                />
              </span>
              <span className="text-right font-mono text-sm">{money(r.rate_per_kg)} / kg</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ==================== activity log tab ====================
function Notice({ children }) {
  return <p className="rounded-xl border border-slate-200 bg-white p-6 text-slate-700 shadow-sm">{children}</p>;
}

function StatCard({ label, value, hint }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <p className="text-sm font-medium text-slate-500">{label}</p>
      <p className="mt-1 text-3xl font-bold tracking-tight text-brand-dark">{value}</p>
      {hint && <p className="mt-1 truncate text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

function Dashboard() {
  const [days, setDays] = useState(7);
  const summary = useFetch(`/api/admin/activity/summary?days=${days}`);
  const recent = useFetch('/api/admin/activity?limit=15');

  if (summary.loading) return <p className="text-slate-600">Loading activity…</p>;
  if (summary.error) return <p role="alert" className="rounded-xl bg-red-50 p-4 text-red-800">{summary.error.message}</p>;
  const s = summary.data;
  if (!s.enabled) {
    return (
      <Notice>
        The activity log is switched off. Set <code className="rounded bg-mint px-1">MONGODB_URI</code> in
        <code className="ml-1 rounded bg-mint px-1">backend/.env</code> and restart the server to turn it on.
      </Notice>
    );
  }

  const errors = s.byAction.reduce((n, a) => n + a.errors, 0);
  const top = s.byAction[0];
  const maxDay = Math.max(0, ...s.byDay.map((d) => d.count));
  const maxAction = Math.max(0, ...s.byAction.map((a) => a.count));

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-bold">Last {days} days</h2>
        <label className="text-sm font-medium">
          Period{' '}
          <select
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            className="ml-1 rounded-lg border border-slate-300 px-2 py-1"
          >
            <option value={1}>1 day</option>
            <option value={7}>7 days</option>
            <option value={30}>30 days</option>
          </select>
        </label>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Events" value={s.total} hint="writes and failed calls" />
        <StatCard label="Failed calls" value={errors} hint="status 400 or more" />
        <StatCard label="Busiest action" value={top ? top.count : 0} hint={top ? top.action : 'no events yet'} />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h3 className="font-bold">By action</h3>
          <ul className="mt-4 space-y-3">
            {s.byAction.map((a) => (
              <li key={a.action}>
                <div className="flex justify-between gap-3 text-sm">
                  <span className="truncate font-mono">{a.action}</span>
                  <span className="shrink-0 font-semibold">
                    {a.count}
                    {a.errors > 0 && <span className="ml-2 text-red-700">{errorShare(a.errors, a.count)}% failed</span>}
                  </span>
                </div>
                <span className="mt-1 block h-2 overflow-hidden rounded-full bg-mint" aria-hidden="true">
                  <span className="block h-full origin-left animate-grow rounded-full bg-brand" style={{ width: `${barPercent(a.count, maxAction)}%` }} />
                </span>
              </li>
            ))}
          </ul>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h3 className="font-bold">By day</h3>
          <ul className="mt-4 space-y-2">
            {s.byDay.map((d) => (
              <li key={d.day} className="grid grid-cols-[6rem_1fr_3rem] items-center gap-3 text-sm">
                <span className="font-mono">{d.day}</span>
                <span className="h-2 overflow-hidden rounded-full bg-mint" aria-hidden="true">
                  <span className="block h-full origin-left animate-grow rounded-full bg-sun" style={{ width: `${barPercent(d.count, maxDay)}%` }} />
                </span>
                <span className="text-right font-semibold">{d.count}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
        <table className="w-full text-left text-sm">
          <caption className="p-4 text-left font-bold">Latest events</caption>
          <thead className="bg-mint text-brand-dark">
            <tr>
              <th scope="col" className="px-4 py-2">Time</th>
              <th scope="col" className="px-4 py-2">Role</th>
              <th scope="col" className="px-4 py-2">Action</th>
              <th scope="col" className="px-4 py-2 text-right">Status</th>
            </tr>
          </thead>
          <tbody>
            {(recent.data ? recent.data.items : []).map((e) => {
              const { method, path } = splitAction(e.action);
              return (
                <tr key={e.id} className="border-t border-slate-100">
                  <td className="whitespace-nowrap px-4 py-2">{new Date(e.createdAt).toLocaleString('en-PK')}</td>
                  <td className="px-4 py-2">{e.role}</td>
                  <td className="px-4 py-2 font-mono"><b>{method}</b> {path}</td>
                  <td className={`px-4 py-2 text-right font-semibold ${e.status >= 400 ? 'text-red-700' : 'text-brand-dark'}`}>{e.status}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ActivityPanel({ user }) {
  if (!user) {
    return (
      <Notice>
        The activity log is for admins.{' '}
        <a className="font-semibold text-brand underline" href={`/auth/login.html?next=${encodeURIComponent('/app/')}`}>Log in</a> to see it.
      </Notice>
    );
  }
  if (user.role !== 'admin') return <Notice>This section is only available to admins.</Notice>;
  return <Dashboard />;
}

// ==================== the page ====================
const TABS = [
  { id: 'rates', label: 'Live rates' },
  { id: 'activity', label: 'Activity log' },
];

function App() {
  const [tab, setTab] = useState('rates');
  // Same guest-friendly call the other pages use: null when nobody is logged in.
  const { data: user } = useFetch('/api/auth/me?optional=1');

  return (
    <div className="min-h-screen">
      <header className="border-b border-black/10 bg-paper text-ink">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-6 py-4">
          <a href="/" className="group flex items-center">
            <img src="/img/logo-wordmark.webp" alt="Online Kabadiwala, home" width="606" height="120" className="h-9 w-auto origin-left transition-transform duration-300 group-hover:scale-105" />
          </a>
          <nav aria-label="Main" className="flex items-center gap-5 text-sm">
            <a href="/rates.html" className="underline-offset-4 hover:underline">Rates</a>
            <a href="/admin/" className="underline-offset-4 hover:underline">Admin hub</a>
            <span className="rounded-full bg-white px-3 py-1 shadow-sm">
              {user ? `${user.full_name} (${user.role})` : 'Not logged in'}
            </span>
          </nav>
        </div>
      </header>

      <main id="main" className="stagger mx-auto max-w-5xl px-6 py-10">
        <p className="text-sm font-semibold uppercase tracking-widest text-brand">Insights</p>
        <h1 className="mt-1 text-4xl font-medium tracking-tight">Rates and activity at a glance</h1>
        <p className="mt-2 max-w-2xl text-slate-600">
          A React page built with Tailwind CSS. It reads the same JSON API as the other pages.
        </p>

        <div role="tablist" aria-label="Insights sections" className="mt-8 inline-flex rounded-full bg-white p-1 shadow-sm">
          {TABS.map((t) => (
            <button
              key={t.id}
              role="tab"
              id={`tab-${t.id}`}
              aria-selected={tab === t.id}
              aria-controls={`panel-${t.id}`}
              onClick={() => setTab(t.id)}
              className={`rounded-full px-5 py-2 text-sm font-semibold transition duration-300 ${
                tab === t.id ? 'bg-ink text-white shadow' : 'text-ink hover:bg-mint'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <section key={tab} id={`panel-${tab}`} role="tabpanel" aria-labelledby={`tab-${tab}`} className="mt-6 animate-rise">
          {tab === 'rates' ? <RatesBoard /> : <ActivityPanel user={user} />}
        </section>
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
