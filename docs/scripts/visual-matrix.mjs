/**
 * B37: run the axe and visual matrix against Chromium in the pinned Playwright image (BLD-4).
 *
 *   npm run test:matrix                        compare with the committed baselines
 *   npm run test:matrix -- --update-snapshots  redraw them
 *
 * The tests and the site run on the host; only the browser is in the container, because font
 * rasterization is what differs between hosts. The container runs the locked playwright-core from
 * node_modules, so a package upgrade without the matching image fails at launch.
 */
/* global AbortSignal, fetch */
import {execFileSync, spawnSync} from 'node:child_process';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';

/** mcr.microsoft.com/playwright:v1.56.1-noble. Change it together with @playwright/test. */
const IMAGE =
  'mcr.microsoft.com/playwright@sha256:f1e7e01021efd65dd1a2c56064be399f3e4de00fd021ac561325f2bfbb2b837a';
/** The CI architecture. Other hosts emulate it, so every baseline comes from the same renderer. */
const PLATFORM = 'linux/amd64';
const SERVER_PORT = 3000;

const docs = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const docker = (...args) =>
  execFileSync('docker', args, {encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit']}).trim();

// Before the build, so a stopped Docker fails in a second rather than after it.
docker('version', '--format', '{{.Server.Version}}');

/** Outside docs/: the source gates scan the tree, and the link gate takes every build/ entry. */
const site = mkdtempSync(path.join(tmpdir(), 'dbs-matrix-'));
process.on('exit', () => rmSync(site, {recursive: true, force: true}));

// English only: the matrix has no locale axis. Fixture caches keep live GitHub data out of the shots.
const build = spawnSync(
  process.execPath,
  [
    path.join(docs, 'node_modules/@docusaurus/core/bin/docusaurus.mjs'),
    ...['build', '--locale', 'en', '--out-dir', site],
  ],
  {
    cwd: docs,
    stdio: 'inherit',
    env: {
      ...process.env,
      DOCS_PROFILE: 'dev',
      REPOSITORY_ACTIVITY_CACHE: 'test/fixtures/repository-activity',
      REPOSITORY_CHECKOUT: '',
      ROADMAP_OFFLINE: '1',
      ROADMAP_CACHE: 'test/fixtures/roadmap-cache',
    },
  },
);
if (build.status !== 0) process.exit(build.status ?? 1);

const container = docker(
  ...['run', '--detach', '--rm', '--init', '--platform', PLATFORM],
  ...['--user', 'pwuser', '--publish', `127.0.0.1::${SERVER_PORT}`],
  ...['--volume', `${path.join(docs, 'node_modules/playwright-core')}:/playwright-core:ro`],
  IMAGE,
  ...['node', '/playwright-core/cli.js', 'run-server'],
  ...['--host', '0.0.0.0', '--port', String(SERVER_PORT)],
);

let removed = false;
const remove = () => {
  if (removed) return;
  removed = true;
  spawnSync('docker', ['rm', '--force', container], {stdio: 'ignore'});
};
process.on('exit', remove);
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(130));

const address = docker('port', container, `${SERVER_PORT}/tcp`).split('\n')[0];
const deadline = Date.now() + 60_000;
for (;;) {
  const ready = await fetch(`http://${address}/`, {signal: AbortSignal.timeout(5_000)}).then(
    () => true,
    () => false,
  );
  if (ready) break;
  if (Date.now() > deadline) {
    spawnSync('docker', ['logs', container], {stdio: 'inherit'});
    throw new Error('The browser container did not start within 60 seconds.');
  }
  await sleep(500);
}

const run = spawnSync(
  process.execPath,
  [
    path.join(docs, 'node_modules/@playwright/test/cli.js'),
    'test',
    '--config=playwright.matrix.config.ts',
    ...process.argv.slice(2),
  ],
  {
    cwd: docs,
    stdio: 'inherit',
    env: {...process.env, DBS_MATRIX_BROWSER: `ws://${address}/`, DBS_MATRIX_SITE: site},
  },
);
process.exitCode = run.status ?? 1;
