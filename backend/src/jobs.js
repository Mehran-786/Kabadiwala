// jobs.js: background jobs (expire open listings, create weekly recurring listings).

function startJobs(marketplace, { log = console } = {}) {
  async function expire() {
    try {
      const n = await marketplace.expireOpenListings();
      if (n > 0) log.info(`Expired ${n} listing(s)`);
    } catch (err) {
      log.error('expireOpenListings failed:', err.message);
    }
  }

  async function recurring() {
    try {
      const n = await marketplace.createRecurringListings();
      if (n > 0) log.info(`Created ${n} weekly listing(s)`);
    } catch (err) {
      log.error('createRecurringListings failed:', err.message);
    }
  }

  expire();
  recurring();
  const timers = [setInterval(expire, 60 * 1000), setInterval(recurring, 60 * 60 * 1000)];
  return () => timers.forEach(clearInterval);
}

export { startJobs };
