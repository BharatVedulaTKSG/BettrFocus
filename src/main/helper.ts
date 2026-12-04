import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';

/**
 * Client for focus-helper (native/helper/main.swift): one long-running native process for window sampling,
 * Calendar (EventKit) and the on-device model. JSON lines over stdio. Restarts itself after a crash, with backoff.
 * Every caller has a fallback, so Focus keeps working when the helper is missing (e.g. a build without Xcode).
 */

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout };
type Listener = (event: string, data?: unknown) => void;

let proc: ChildProcessWithoutNullStreams | null = null;
let nextId = 1;
const pending = new Map<number, Pending>();
const listeners = new Set<Listener>();
let buffer = '';
let restarts = 0;
let stopped = false;

export function helperPath() {
  const base = app.isPackaged ? path.join(process.resourcesPath, 'assets') : path.join(app.getAppPath(), 'assets');
  return path.join(base, 'bin', 'focus-helper');
}

export const helperAvailable = () => !!proc;

export function startHelper() {
  stopped = false;
  if (proc || process.platform !== 'darwin') return;
  const bin = helperPath();
  if (!fs.existsSync(bin)) {
    console.warn(`[helper] not found at ${bin}; run \`npm run helper\`. Falling back to osascript.`);
    return;
  }
  const child = spawn(bin, [], { stdio: ['pipe', 'pipe', 'pipe'] });
  proc = child;
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    buffer += chunk;
    let nl: number;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl);
      buffer = buffer.slice(nl + 1);
      if (line.trim()) onLine(line);
    }
  });
  child.stderr.on('data', (d) => console.warn('[helper]', String(d).trim()));
  child.on('exit', (code) => {
    if (proc === child) proc = null;
    buffer = '';
    for (const [, p] of pending) p.reject(new Error('helper exited'));
    pending.clear();
    if (stopped) return;
    // A crash loop must not spin: wait longer each time, give up after a handful.
    if (restarts++ < 5) setTimeout(startHelper, 1000 * 2 ** restarts);
    else console.warn(`[helper] exited (${code}) too often; staying on fallbacks`);
  });
  child.on('error', (e) => console.warn('[helper]', e.message));
}

export function stopHelper() {
  stopped = true;
  proc?.stdin.end();
  proc?.kill();
  proc = null;
}

function onLine(line: string) {
  let msg: { id?: number; result?: unknown; error?: string; event?: string; data?: unknown };
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  if (msg.event) {
    if (msg.event === 'ready') restarts = 0;
    listeners.forEach((l) => l(msg.event!, msg.data));
    return;
  }
  const p = msg.id !== undefined ? pending.get(msg.id) : undefined;
  if (!p) return;
  pending.delete(msg.id!);
  clearTimeout(p.timer);
  if (msg.error) p.reject(new Error(msg.error));
  else p.resolve(msg.result);
}

/** Calls a helper method. Rejects when the helper isn't running, so callers can fall back. */
export function helperCall<T>(method: string, params: Record<string, unknown> = {}, timeoutMs = 5000): Promise<T> {
  if (!proc) return Promise.reject(new Error('helper not running'));
  const id = nextId++;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`helper: ${method} timed out`));
    }, timeoutMs);
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
    proc!.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
  });
}

export function onHelperEvent(l: Listener) {
  listeners.add(l);
  return () => listeners.delete(l);
}
