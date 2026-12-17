// Entry point on Vercel (serverless).
import { createApp, loadConfig, assertConfig } from '../server.js';

const config = loadConfig();
assertConfig(config);

export default createApp(config);
