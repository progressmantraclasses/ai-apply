import * as esbuild from 'esbuild';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';

// Load .env.production when invoked with --prod (or NODE_ENV=production). Existing process.env wins.
const isProd = process.argv.includes('--prod') || process.env.NODE_ENV === 'production';
if (isProd && existsSync('.env.production')) {
  for (const raw of readFileSync('.env.production', 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (val.length >= 2 && ((val[0] === '"' && val[val.length - 1] === '"') || (val[0] === "'" && val[val.length - 1] === "'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

const API_URL = (process.env.VITE_API_URL || 'http://localhost:4000/api/v1').replace(/\/+$/, '');
const WEB_URL = (process.env.VITE_WEB_URL || 'http://localhost:3000').replace(/\/+$/, '');
let webOriginMatch = null;
try {
  webOriginMatch = `${new URL(WEB_URL).origin}/*`;
} catch {
  webOriginMatch = null;
}

mkdirSync('dist', { recursive: true });
cpSync('public', 'dist', { recursive: true });

// Keep dist/manifest.json synced with root manifest.json so loading either apps/extension or apps/extension/dist works identically
const rootManifest = JSON.parse(readFileSync('manifest.json', 'utf8'));
const stripDistPrefix = (p) => (typeof p === 'string' ? p.replace(/^dist\//, '') : p);
const stripIconMap = (obj) =>
  obj && typeof obj === 'object'
    ? Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, stripDistPrefix(v)]))
    : obj;
const distManifest = {
  ...rootManifest,
  icons: stripIconMap(rootManifest.icons),
  action: rootManifest.action
    ? {
        ...rootManifest.action,
        default_popup: stripDistPrefix(rootManifest.action.default_popup),
        default_icon: stripIconMap(rootManifest.action.default_icon),
      }
    : undefined,
  side_panel: rootManifest.side_panel
    ? { ...rootManifest.side_panel, default_path: stripDistPrefix(rootManifest.side_panel.default_path) }
    : undefined,
  background: rootManifest.background
    ? { ...rootManifest.background, service_worker: stripDistPrefix(rootManifest.background.service_worker) }
    : undefined,
  content_scripts: Array.isArray(rootManifest.content_scripts)
    ? rootManifest.content_scripts.map((cs) => {
        const js = Array.isArray(cs.js) ? cs.js.map(stripDistPrefix) : cs.js;
        const isWebBridge = Array.isArray(js) && js.includes('web-bridge.js');
        const matches =
          isWebBridge && webOriginMatch && Array.isArray(cs.matches) && !cs.matches.includes(webOriginMatch)
            ? [...cs.matches, webOriginMatch]
            : cs.matches;
        return { ...cs, js, matches };
      })
    : undefined,
};
writeFileSync('dist/manifest.json', JSON.stringify(distManifest, null, 2) + '\n', 'utf8');

await esbuild.build({
  entryPoints: {
    popup: 'src/popup/main.tsx',
    background: 'src/background/index.ts',
    content: 'src/content/index.ts',
    'linkedin-inject': 'src/content/linkedin-inject.ts',
    'web-bridge': 'src/content/web-bridge.ts',
    'job-overlay': 'src/content/job-overlay.ts',
  },
  bundle: true,
  outdir: 'dist',
  format: 'iife',
  target: ['chrome120'],
  sourcemap: true,
  define: {
    'process.env.VITE_API_URL': JSON.stringify(API_URL),
    'process.env.VITE_WEB_URL': JSON.stringify(WEB_URL),
  },
});

console.log(`ApplyPilot Chrome Extension built to apps/extension/dist (${isProd ? 'production' : 'local'}: API=${API_URL}, WEB=${WEB_URL})`);
