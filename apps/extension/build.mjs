import * as esbuild from 'esbuild';
import { cpSync, mkdirSync } from 'fs';

mkdirSync('dist', { recursive: true });
cpSync('public', 'dist', { recursive: true });

await esbuild.build({
  entryPoints: {
    popup: 'src/popup/main.tsx',
    background: 'src/background/index.ts',
    content: 'src/content/index.ts',
    'linkedin-inject': 'src/content/linkedin-inject.ts',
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
