import { useState } from 'react';
import { useFetch } from '../hooks/useFetch.js';
import { barPercent, errorShare, splitAction } from '../lib/format.js';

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
        <code className="ml-1 rounded bg-mint px-1">web/.env</code> and restart the server to turn it on.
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

export default function ActivityPanel({ user }) {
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
