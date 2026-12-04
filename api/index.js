// Vercel entry point: the Afara API as one serverless function.
// The web app in /web is served as static files; /v1/* and /health are rewritten here.
import { createApp } from '../server/src/app.js';
import { buildProviders, loadConfig } from '../server/src/config.js';
import { createEngine } from '../server/src/engine.js';

if (!process.env.AFARA_SECRET) {
  throw new Error('Set AFARA_SECRET in the Vercel project settings. It signs API keys and must be the same on every instance.');
}

const config = loadConfig({ ...process.env, AFARA_SERVERLESS: 'true', AFARA_WEB_DIR: '', AFARA_TRUST_PROXY: 'true' });
config.log = (line) => console.log(line);
const engine = createEngine({ ...buildProviders(config), log: config.log });
const { handler } = createApp(config, engine);

export default function afara(req, res) {
  // vercel.json rewrites /v1/translate to /api?__p=/v1/translate; restore the original path.
  const url = new URL(req.url, 'http://localhost');
  const original = url.searchParams.get('__p');
  if (original) {
    url.searchParams.delete('__p');
    const rest = url.searchParams.toString();
    req.url = original + (rest ? `?${rest}` : '');
  }
  return handler(req, res);
}
