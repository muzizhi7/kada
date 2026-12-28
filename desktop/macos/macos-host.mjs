import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './dist/config.js';
import { ensureDaemon } from './dist/daemon.js';
import { createClient } from './dist/client.js';
import { VERSION } from './dist/version.js';
import { BUILD_ID } from './dist/build-info.js';

const root = dirname(fileURLToPath(import.meta.url));
process.chdir(root);

const configPath = resolve(process.argv[2]);
const connectionPath = resolve(process.argv[3]);

const config = await loadConfig(configPath);
await ensureDaemon(config, configPath, true);
if (!await createClient(config).healthy()) {
  throw new Error('Kada local backend failed health check');
}
const apiToken = (await readFile(join(config.dataDir, 'token'), 'utf8')).trim();
await mkdir(dirname(connectionPath), { recursive: true, mode: 0o700 });
await writeFile(
  connectionPath,
  JSON.stringify({ dataDir: config.dataDir, port: config.port, version: VERSION, buildId: BUILD_ID, apiToken }),
  { mode: 0o600 },
);
