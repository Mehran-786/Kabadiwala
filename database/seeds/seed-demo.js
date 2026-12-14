import { pathToFileURL } from 'node:url';
import { loadConfig, assertConfig } from '../../backend/src/config/env.js';
import { createStore } from '../../backend/src/lib/store.js';

export const PASSWORD = 'Password123!';

export const PEOPLE = [
  { key: 'admin', email: 'admin@kabadiwala.test', full_name: 'Sana Admin', role: 'admin', approved: true },
  { key: 'h1', email: 'ayesha@kabadiwala.test', full_name: 'Ayesha Malik', role: 'household', phone: '0300 1112233', approved: true },
  { key: 'h2', email: 'usman@kabadiwala.test', full_name: 'Usman Tariq', role: 'household', phone: '0301 2223344', approved: true },
  { key: 'b1', email: 'textile@kabadiwala.test', full_name: 'Imran Sheikh', role: 'business', business_name: 'Sheikh Textiles', approved: true },
  { key: 'b2', email: 'office@kabadiwala.test', full_name: 'Hina Raza', role: 'business', business_name: 'Raza Printing Press', approved: true },
  { key: 'c1', email: 'rashid@kabadiwala.test', full_name: 'Rashid Kabadi', role: 'collector', approved: true },
  { key: 'c2', email: 'akram@kabadiwala.test', full_name: 'Akram Scrap Co', role: 'collector', approved: true },
  { key: 'c3', email: 'naveed@kabadiwala.test', full_name: 'Naveed Recyclers', role: 'collector', approved: true },
  { key: 'p1', email: 'newcollector@kabadiwala.test', full_name: 'Bilal (new)', role: 'collector', approved: false },
];

export async function seedDemo({ store, log = console.log } = {}) {
  if (!store) throw new Error('A Mongo store is required');
  await store.ready();
  const ids = {};
  for (const person of PEOPLE) {
    let user = await store.repos.users.findByEmail(person.email);
    if (!user) {
      const session = await store.auth.signUp(person.email, PASSWORD, {
        full_name: person.full_name,
        phone: person.phone || '',
        role: person.role === 'admin' ? 'household' : person.role,
        business_name: person.business_name,
      });
      user = await store.repos.users.findById(session.user.id);
    }
    await store.repos.users.updateById(user.id, {
      role: person.role,
      verification_status: person.approved ? 'approved' : 'pending',
      full_name: person.full_name,
    });
    ids[person.key] = user.id;
  }

  const rates = { paper: 38, books: 33, cardboard: 28, plastic: 55, iron: 115, aluminium: 340, copper: 1350, ewaste: 190 };
  if (await store.repos.rates.count() === 0) {
    for (const [material, rate_per_kg] of Object.entries(rates)) {
      await store.repos.rates.create({
        id: await store.repos.nextSeq('rates'),
        material,
        rate_per_kg,
        set_by: ids.admin,
        created_at: new Date(),
      });
    }
  }

  // Approved collectors start with demo money so sellers can approve payouts.
  for (const key of ['c1', 'c2', 'c3']) {
    if (await store.repos.walletLedger.sumByUser(ids[key]) === 0) {
      await store.marketplace.adminTopup(ids.admin, ids[key], 50000);
    }
    await store.repos.wallets.ensure(ids[key], await store.repos.walletLedger.sumByUser(ids[key]));
  }

  const existingListings = await store.repos.listings.list({ limit: 1 });
  if (!existingListings.length) {
    const makeListing = async (sellerKey, status) => {
      const items = status === 'open'
        ? [{ material: 'paper', est_min_kg: 8, est_max_kg: 12, label: 'newspapers' }]
        : [{ material: 'copper', est_min_kg: 2, est_max_kg: 4, label: 'copper wires' }];
      const id = await store.marketplace.createListing(ids[sellerKey], {
        items, lat: 31.5102, lng: 74.3441, address: 'House 12, Street 4, Gulberg',
        area: 'Gulberg', city: 'Lahore', landmark: 'Near the park', gate_note: 'Green gate',
      });
      if (status !== 'open') {
        const bidId = await store.marketplace.placeBid(ids.c1, id, [{ material: items[0].material, rate_per_kg: items[0].material === 'copper' ? 1400 : 40 }]);
        await store.marketplace.acceptBid(ids[sellerKey], id, bidId);
        if (status === 'accepted') return id;
        await store.marketplace.setListingStatus(ids.c1, id, 'on_the_way');
        await store.marketplace.setListingStatus(ids.c1, id, 'arrived');
        if (status === 'weighed') {
          await store.marketplace.submitWeights(ids.c1, id, [{ material: items[0].material, weight_kg: 3 }]);
        }
      }
      return id;
    };
    // Open listing with two sealed bids for the seller to compare.
    const open = await makeListing('h1', 'open');
    await store.marketplace.placeBid(ids.c2, open, [{ material: 'paper', rate_per_kg: 42 }], 'Can come this evening');
    await store.marketplace.placeBid(ids.c3, open, [{ material: 'paper', rate_per_kg: 39 }]);
    // Accepted listing with a short chat.
    const accepted = await makeListing('h1', 'accepted');
    await store.marketplace.sendMessage(ids.h1, accepted, 'Salam, when can you come for the pickup?');
    await store.marketplace.sendMessage(ids.c1, accepted, 'Tomorrow at 11 am, inshallah.');
    await makeListing('h1', 'weighed');
    // A completed (paid) sale so the business history page has charts.
    await store.marketplace.approvePayout(ids.b1, await makeListing('b1', 'weighed'));
    // A disputed pickup (another seller) so the admin dispute page has a case.
    const disputed = await makeListing('b2', 'weighed');
    await store.marketplace.sendMessage(ids.c1, disputed, 'The scale showed 3 kg of copper wire.');
    await store.marketplace.sendMessage(ids.b2, disputed, 'We packed at least 4 kg.');
    await store.marketplace.raiseDispute(ids.b2, disputed, 'The weight recorded is lower than what we handed over.');
  }
  log('\nDemo logins (password for all: Password123!)');
  for (const person of PEOPLE) {
    log(`  ${person.role.padEnd(10)} ${person.email}${person.approved ? '' : ' (pending approval)'}`);
  }
  return ids;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = loadConfig();
  assertConfig(config);
  const store = createStore(config);
  seedDemo({ store })
    .then(() => store.close())
    .catch(async (err) => {
      console.error(err.message);
      await store.close();
      process.exit(1);
    });
}
