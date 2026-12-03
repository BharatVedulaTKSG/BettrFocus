// Runs tests/*.test.ts with node:test. esbuild (already here through Vite) strips the types into a temp bundle.
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const files = fs.readdirSync(path.join(root, 'tests')).filter((f) => f.endsWith('.test.ts'));
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'focus-tests-'));
await build({
  entryPoints: files.map((f) => path.join(root, 'tests', f)),
  outdir: out,
  bundle: true,
  platform: 'node',
  format: 'esm',
  outExtension: { '.js': '.mjs' },
  logLevel: 'warning',
  alias: { '@': path.join(root, 'src') },
});
const r = spawnSync(process.execPath, ['--test', ...fs.readdirSync(out).map((f) => path.join(out, f))], { stdio: 'inherit', env: { ...process.env, TZ: 'Europe/Warsaw' } });
fs.rmSync(out, { recursive: true, force: true });
process.exit(r.status ?? 1);
