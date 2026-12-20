import * as esbuild from 'esbuild';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'fs';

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
    ? rootManifest.content_scripts.map((cs) => ({
        ...cs,
        js: Array.isArray(cs.js) ? cs.js.map(stripDistPrefix) : cs.js,
      }))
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
    'process.env.VITE_API_URL': JSON.stringify(
      process.env.VITE_API_URL || 'http://localhost:4000/api/v1',
    ),
  },
});

console.log('ApplyPilot Chrome Extension built to apps/extension/dist');
