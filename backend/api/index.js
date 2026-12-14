import { createApp } from '../server.js';
import { loadConfig, assertConfig } from '../src/config/env.js';

// Fail loudly when MONGODB_URI or AUTH_SECRET is missing: without them the
// store would fall back to throw-away in-memory data.
const config = loadConfig();
assertConfig(config);

export default createApp(config);
