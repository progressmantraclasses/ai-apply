import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Generates independent 512-bit CSPRNG secrets (128 hex chars each, shell/env/URL safe)
 * and updates JWT_ACCESS_SECRET, JWT_REFRESH_SECRET, and AI_KEYS_ENCRYPTION_SECRET in place.
 *
 * Security: NEVER prints, logs, or exposes any secret value (neither old nor new).
 * Usage:
 *   node scripts/rotate-production-secrets.mjs
 *   node scripts/rotate-production-secrets.mjs --env=apps/api/.env.production
 */
const DEFAULT_ENV = path.resolve(process.cwd(), 'apps', 'api', '.env.production');
const envArg = process.argv.find((a) => a.startsWith('--env='));
const targetPath = envArg ? path.resolve(process.cwd(), envArg.slice('--env='.length)) : DEFAULT_ENV;

const TARGET_KEYS = [
  'JWT_ACCESS_SECRET',
  'JWT_REFRESH_SECRET',
  'AI_KEYS_ENCRYPTION_SECRET',
];

function generateSecret512Bit() {
  // 64 bytes from OS CSPRNG = 512 bits of entropy (128 lowercase hex chars, zero quoting issues).
  return crypto.randomBytes(64).toString('hex');
}

function main() {
  if (!fs.existsSync(targetPath)) {
    console.error(`Env file not found: ${targetPath}`);
    process.exit(1);
  }

  const raw = fs.readFileSync(targetPath, 'utf8');
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  const lines = raw.split(/\r?\n/);
  const updated = new Set();

  const nextLines = lines.map((line) => {
    for (const key of TARGET_KEYS) {
      if (line.startsWith(`${key}=`)) {
        updated.add(key);
        return `${key}=${generateSecret512Bit()}`;
      }
    }
    return line;
  });

  for (const key of TARGET_KEYS) {
    if (!updated.has(key)) {
      nextLines.push(`${key}=${generateSecret512Bit()}`);
      updated.add(key);
    }
  }

  // Write atomically with restrictive permissions (where OS supports POSIX mode bits)
  const tmpPath = `${targetPath}.tmp`;
  fs.writeFileSync(tmpPath, nextLines.join(eol), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, targetPath);

  // Verify lengths & uniqueness in memory without exposing any values
  const verifyLines = fs.readFileSync(targetPath, 'utf8').split(/\r?\n/);
  const seen = new Set();
  const report = TARGET_KEYS.map((key) => {
    const line = verifyLines.find((l) => l.startsWith(`${key}=`)) || '';
    const val = line.slice(key.length + 1);
    const validHex = /^[0-9a-f]{128}$/.test(val);
    const unique = !seen.has(val);
    seen.add(val);
    return { key, entropyBits: 512, length: val.length, validHex, unique };
  });

  console.log(
    JSON.stringify(
      {
        status: 'rotated',
        file: path.relative(process.cwd(), targetPath),
        keys: report,
      },
      null,
      2,
    ),
  );
}

main();
