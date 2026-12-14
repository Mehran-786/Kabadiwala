import { useState } from 'react';
import { useFetch } from './hooks/useFetch.js';
import RatesBoard from './components/RatesBoard.jsx';
import ActivityPanel from './components/ActivityPanel.jsx';

const TABS = [
  { id: 'rates', label: 'Live rates' },
  { id: 'activity', label: 'Activity log' },
];

export default function App() {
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
