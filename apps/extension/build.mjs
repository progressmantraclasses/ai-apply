import * as esbuild from 'esbuild';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'fs';
import { join } from 'path';
import { fileURLToPath } from 'url';
import { deflateRawSync } from 'zlib';

const isProd = process.argv.includes('--prod') || process.env.NODE_ENV === 'production';
const wantZip = process.argv.includes('--zip');
// `--outdir=<path>` builds somewhere else (perf/test runs) without touching the loaded dist/ folder.
const OUT_DIR = process.argv.find((a) => a.startsWith('--outdir='))?.slice('--outdir='.length) || 'dist';

// Load .env.production when invoked with --prod (or NODE_ENV=production). Existing process.env wins.
if (isProd && existsSync('.env.production')) {
  for (const raw of readFileSync('.env.production', 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (
      val.length >= 2 &&
      ((val[0] === '"' && val[val.length - 1] === '"') ||
        (val[0] === "'" && val[val.length - 1] === "'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

const API_URL = (process.env.VITE_API_URL || 'http://localhost:4000/api/v1').replace(/\/+$/, '');
const WEB_URL = (process.env.VITE_WEB_URL || 'http://localhost:3000').replace(/\/+$/, '');
const RAW_WEB_URLS = process.env.VITE_WEB_URLS || '';

function originPattern(raw) {
  try {
    return `${new URL(raw.trim()).origin}/*`;
  } catch {
    return null;
  }
}

const prodWebMatches = Array.from(
  new Set(
    [WEB_URL, ...RAW_WEB_URLS.split(',')]
      .map(originPattern)
      .filter((p) => p && p.startsWith('https://')),
  ),
);

if (isProd && !API_URL.startsWith('https://')) {
  throw new Error(`Production extension build requires HTTPS VITE_API_URL (got: ${API_URL})`);
}
if (isProd && prodWebMatches.length === 0) {
  throw new Error(`Production extension build requires HTTPS VITE_WEB_URL (got: ${WEB_URL})`);
}

// Start with a clean dist directory so stale sourcemaps or removed files never linger in CWS packages.
rmSync(OUT_DIR, { recursive: true, force: true });
mkdirSync(OUT_DIR, { recursive: true });
cpSync('public', OUT_DIR, { recursive: true });
rmSync(join(OUT_DIR, 'manifest.json'), { force: true });
rmSync(join(OUT_DIR, 'store-assets'), { recursive: true, force: true });

const rootManifest = JSON.parse(readFileSync('manifest.json', 'utf8'));
const stripDistPrefix = (p) => (typeof p === 'string' ? p.replace(/^dist\//, '') : p);
const stripIconMap = (obj) =>
  obj && typeof obj === 'object'
    ? Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, stripDistPrefix(v)]))
    : obj;

const webBridgeMatches = isProd
  ? prodWebMatches
  : Array.from(
      new Set([
        'http://localhost:3000/*',
        'http://127.0.0.1:3000/*',
        ...([WEB_URL, ...RAW_WEB_URLS.split(',')].map(originPattern).filter(Boolean)),
      ]),
    );

const apiOrigin = (() => {
  try {
    return new URL(API_URL).origin;
  } catch {
    return 'https://api.shivamtiwari.me';
  }
})();

const distManifest = {
  ...rootManifest,
  icons: stripIconMap(rootManifest.icons),
  content_security_policy: {
    extension_pages: `script-src 'self'; object-src 'self'; base-uri 'self'; connect-src 'self' ${apiOrigin};`,
  },
  host_permissions: isProd
    ? ['https://*/*']
    : ['http://localhost/*', 'http://127.0.0.1/*', 'https://*/*'],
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
        return {
          ...cs,
          js,
          matches: isWebBridge ? webBridgeMatches : cs.matches,
        };
      })
    : undefined,
};

writeFileSync(join(OUT_DIR, 'manifest.json'), JSON.stringify(distManifest, null, 2) + '\n', 'utf8');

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
  outdir: OUT_DIR,
  // Bundle workspace packages from their ES-module source, not their CommonJS dist: CommonJS cannot be tree-shaken,
  // so one helper from @applypilot/config used to drag the whole career-site catalogue into the service worker.
  alias: {
    '@applypilot/config': fileURLToPath(new URL('../../packages/config/src/index.ts', import.meta.url)),
    '@applypilot/ats-adapters': fileURLToPath(new URL('../../packages/ats-adapters/src/index.ts', import.meta.url)),
  },
  treeShaking: true,
  format: 'iife',
  target: ['chrome120'],
  sourcemap: !isProd,
  minify: isProd,
  drop: isProd ? ['console', 'debugger'] : [],
  legalComments: 'none',
  define: {
    'process.env.NODE_ENV': JSON.stringify(isProd ? 'production' : 'development'),
    'process.env.VITE_API_URL': JSON.stringify(API_URL),
    'process.env.VITE_WEB_URL': JSON.stringify(WEB_URL),
    'process.env.VITE_WEB_URLS': JSON.stringify(RAW_WEB_URLS),
  },
});

// Automated Chrome Web Store pre-flight checks so upload errors are caught locally first.
function verifyCwsPackage(manifest, distDir) {
  const issues = [];
  if (manifest.manifest_version !== 3) issues.push('manifest_version must be 3');
  if (!manifest.name || manifest.name.length > 45) issues.push(`name exceeds 45 chars (${manifest.name?.length ?? 0})`);
  if (!manifest.short_name || manifest.short_name.length > 12) issues.push(`short_name exceeds 12 chars (${manifest.short_name?.length ?? 0})`);
  if (!manifest.description || manifest.description.length > 132) issues.push(`description exceeds 132 CWS limit (${manifest.description?.length ?? 0})`);
  if ((manifest.permissions || []).includes('tabs')) issues.push('remove unused "tabs" permission to avoid CWS rejection');
  if ((manifest.host_permissions || []).includes('http://*/*')) issues.push('remove broad "http://*/*" host_permission');

  const manifestText = JSON.stringify(manifest);
  if (isProd && /(localhost|127\.0\.0\.1|http:\/\/)/i.test(manifestText)) {
    issues.push('production dist/manifest.json must not contain localhost or plain http:// entries');
  }

  const expectedFiles = [
    ...Object.values(manifest.icons || {}),
    manifest.action?.default_popup,
    ...Object.values(manifest.action?.default_icon || {}),
    manifest.side_panel?.default_path,
    manifest.background?.service_worker,
    ...(manifest.content_scripts || []).flatMap((cs) => cs.js || []),
  ].filter(Boolean);

  for (const rel of new Set(expectedFiles)) {
    if (!existsSync(join(distDir, rel))) {
      issues.push(`missing file referenced by manifest: ${rel}`);
    }
  }

  const distFiles = readdirSync(distDir);
  if (isProd && distFiles.some((f) => f.endsWith('.map'))) {
    issues.push('production dist/ must not contain .map files');
  }
  if (isProd) {
    for (const f of distFiles) {
      if (!f.endsWith('.js')) continue;
      const code = readFileSync(join(distDir, f), 'utf8');
      if (/localhost:(3000|4000)|127\.0\.0\.1:(3000|4000)/.test(code)) {
        issues.push(`production ${f} still contains localhost dev URLs`);
      }
      if (/Dev preview OTP|solve-captcha|CONSOLE_DEV|sourceMappingURL|devOtp/.test(code)) {
        issues.push(`production ${f} still contains restricted/dev string`);
      }
      if (/\b(?:AIza[0-9A-Za-z_-]{20,}|sk-[A-Za-z0-9_-]{20,}|gsk_[A-Za-z0-9]{20,}|nvapi-[A-Za-z0-9_-]{20,}|GOCSPX-[A-Za-z0-9_-]{10,}|rzp_live_[A-Za-z0-9]{10,})\b/.test(code)) {
        issues.push(`production ${f} appears to contain an embedded API secret`);
      }
      if (/\beval\s*\(|new\s+Function\s*\(/.test(code)) {
        issues.push(`production ${f} contains dynamic code execution`);
      }
    }
    for (const cs of manifest.content_scripts || []) {
      for (const m of cs.matches || []) {
        if (/^http:\/\//i.test(m)) {
          issues.push(`production content_scripts match uses insecure http://: ${m}`);
        }
      }
    }
  }

  if (issues.length > 0) {
    throw new Error(`CWS pre-flight validation failed:\n - ${issues.join('\n - ')}`);
  }
}

verifyCwsPackage(distManifest, OUT_DIR);

// Deterministic zero-dependency ZIP archive writer (POSIX forward slashes, standard DEFLATE).
const crcTable = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function writeZipFromDir(sourceDir, outFile) {
  const files = readdirSync(sourceDir)
    .sort()
    .map((name) => {
      const full = join(sourceDir, name);
      if (!statSync(full).isFile()) return null;
      return { name: name.replace(/\\/g, '/'), data: readFileSync(full) };
    })
    .filter(Boolean);

  const localParts = [];
  const centralParts = [];
  let offset = 0;

  const now = new Date();
  const dosTime = ((now.getHours() & 0x1f) << 11) | ((now.getMinutes() & 0x3f) << 5) | ((now.getSeconds() >> 1) & 0x1f);
  const dosDate = (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) | (((now.getMonth() + 1) & 0x0f) << 5) | (now.getDate() & 0x1f);

  for (const file of files) {
    const nameBuf = Buffer.from(file.name, 'utf8');
    const crc = crc32(file.data);
    const deflated = deflateRawSync(file.data, { level: 9 });
    const useDeflate = deflated.length < file.data.length;
    const payload = useDeflate ? deflated : file.data;
    const method = useDeflate ? 8 : 0;

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(payload.length, 18);
    local.writeUInt32LE(file.data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);

    localParts.push(local, payload);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(dosTime, 12);
    central.writeUInt16LE(dosDate, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(payload.length, 20);
    central.writeUInt32LE(file.data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);

    centralParts.push(central);
    offset += local.length + payload.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  writeFileSync(outFile, Buffer.concat([...localParts, centralDir, eocd]));
}

console.log(
  `JobSpirit Chrome Extension built to ${OUT_DIR === 'dist' ? 'apps/extension/dist' : OUT_DIR} (${isProd ? 'production' : 'local'}: API=${API_URL}, WEB=${WEB_URL})`,
);

if (wantZip) {
  mkdirSync('release', { recursive: true });
  const zipPath = `release/jobspirit-extension-v${distManifest.version}.zip`;
  writeZipFromDir(OUT_DIR, zipPath);
  const kb = Math.round(statSync(zipPath).size / 1024);
  console.log(`Chrome Web Store ZIP created: apps/extension/${zipPath} (${kb} KB)`);
}
