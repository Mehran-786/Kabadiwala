// format.js: small pure helpers for the React pages (tested with node --test).

export const MATERIALS = {
  paper: 'Paper',
  books: 'Books',
  cardboard: 'Cardboard',
  plastic: 'Plastic',
  iron: 'Iron',
  aluminium: 'Aluminium',
  copper: 'Copper',
  ewaste: 'E-waste',
};

export const materialLabel = (key) => MATERIALS[key] || key;

export const money = (n) => `Rs ${Number(n || 0).toLocaleString('en-PK', { maximumFractionDigits: 2 })}`;

// Width of a bar as a whole percent of the biggest value (0 to 100).
export function barPercent(value, max) {
  if (!max || max <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((value / max) * 100)));
}

// Search by material name, then sort: "name", "high" or "low".
export function filterAndSortRates(rates, term, mode) {
  const needle = term.trim().toLowerCase();
  const rows = rates.filter((r) => materialLabel(r.material).toLowerCase().includes(needle));
  const byName = (a, b) => materialLabel(a.material).localeCompare(materialLabel(b.material));
  if (mode === 'high') return rows.sort((a, b) => b.rate_per_kg - a.rate_per_kg);
  if (mode === 'low') return rows.sort((a, b) => a.rate_per_kg - b.rate_per_kg);
  return rows.sort(byName);
}

// "POST /api/listings/:id/bids" -> { method: "POST", path: "/api/listings/:id/bids" }
export function splitAction(action) {
  const space = action.indexOf(' ');
  return space === -1 ? { method: '', path: action } : { method: action.slice(0, space), path: action.slice(space + 1) };
}

export const errorShare = (errors, count) => (count ? Math.round((errors / count) * 100) : 0);
