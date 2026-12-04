import fs from 'node:fs';

/**
 * Runs `scan` when files under `root` change (FSEvents through fs.watch), instead of on a timer. Agent logs are
 * written continuously during a session, so scans are spaced at least `minGapMs` apart (the change that arrives in
 * between is picked up at the end of the gap). A slow safety scan covers a folder that doesn't exist yet or a
 * watcher the system dropped.
 */
export function watchDir(root: string, scan: () => Promise<void>, { minGapMs = 60_000, safetyMs = 10 * 60_000 } = {}) {
  let watcher: fs.FSWatcher | null = null;
  let lastRun = 0;
  let timer: NodeJS.Timeout | undefined;
  let running = false;
  let again = false;

  const run = async () => {
    if (running) {
      again = true;
      return;
    }
    running = true;
    lastRun = Date.now();
    try {
      await scan();
    } finally {
      running = false;
      if (again) {
        again = false;
        schedule();
      }
    }
  };
  const schedule = () => {
    if (timer) return;
    const wait = Math.max(0, lastRun + minGapMs - Date.now());
    timer = setTimeout(() => {
      timer = undefined;
      void run();
    }, wait);
  };
  const attach = () => {
    if (watcher) return;
    try {
      watcher = fs.watch(root, { recursive: true, persistent: false }, () => schedule());
      watcher.on('error', () => {
        watcher?.close();
        watcher = null;
      });
    } catch {
      watcher = null; // not there yet: the safety scan tries again
    }
  };

  attach();
  void run();
  const safety = setInterval(() => {
    attach();
    void run();
  }, safetyMs);

  return () => {
    clearInterval(safety);
    if (timer) clearTimeout(timer);
    watcher?.close();
    watcher = null;
  };
}
