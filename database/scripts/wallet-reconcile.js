// wallet-reconcile.js: compares every wallet balance with its ledger sum.
//   npm run wallet:reconcile           report only; exit code 2 when drift is found
//   npm run wallet:reconcile -- --fix  also sets each drifted wallet to its ledger sum
import { pathToFileURL } from 'node:url';
import { loadConfig, assertConfig } from '../../backend/src/config/env.js';
import { createStore } from '../../backend/src/lib/store.js';

async function reconcile({ fix = false, log = console.log } = {}) {
  const config = loadConfig();
  assertConfig(config);
  const store = createStore(config);
  try {
    await store.ready();
    const mismatches = await store.repos.wallets.reconcile({ fix });
    if (!mismatches.length) {
      log('All wallets match their ledger balances.');
    } else {
      log(`Found ${mismatches.length} wallet mismatch(es)${fix ? '; wallets were set to their ledger balances' : ''}:`);
      for (const m of mismatches) {
        log(`  user ${m.user_id}: ledger ${m.ledger_balance}, wallet ${m.wallet_balance === null ? '(missing)' : m.wallet_balance}`);
      }
      if (!fix) log('Run again with --fix to repair.');
    }
    return mismatches;
  } finally {
    await store.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const fix = process.argv.includes('--fix');
  reconcile({ fix })
    .then((mismatches) => { process.exitCode = mismatches.length && !fix ? 2 : 0; })
    .catch((err) => { console.error(err.message); process.exitCode = 1; });
}

export { reconcile };
