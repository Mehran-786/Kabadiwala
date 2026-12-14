import { useMemo, useState } from 'react';
import { useFetch } from '../hooks/useFetch.js';
import { barPercent, filterAndSortRates, materialLabel, money } from '../lib/format.js';

export default function RatesBoard() {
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
