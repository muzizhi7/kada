import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdir } from 'node:fs/promises';
import { loadConfig } from './dist/config.js';
import { ensureDaemon } from './dist/daemon.js';
import { createClient } from './dist/client.js';
const root = dirname(fileURLToPath(import.meta.url));
process.chdir(root);
const config = await loadConfig(resolve(process.argv[2]));
if (process.argv.includes('--demo')) {
  const { runDemo } = await import('./dist/demo.js');
  const directory = join(config.dataDir, 'demos', Date.now().toString());
  await mkdir(directory, { recursive: true });
  await runDemo(directory);
  console.log(JSON.stringify({ report: join(directory, 'workspace', 'report.md') }));
} else {
  const daemon = await ensureDaemon(config, resolve(process.argv[2]), true);
  if (!await createClient(config).healthy()) throw new Error('Backend failed health check');
  console.log(JSON.stringify({ ready: true, started: daemon.started, pid: daemon.pid ?? null }));
}
