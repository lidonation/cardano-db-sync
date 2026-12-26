import {defineConfig, devices} from '@playwright/test';

import {PROFILES} from './config/profiles';
import {INVENTORY_ENV_VAR} from './plugins/inventory';

const port = (name: string, fallback: number) => {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(value) || value < 1024 || value > 65535) {
    throw new Error(`${name} must be an integer from 1024 to 65535.`);
  }
  return value;
};
const BUILT_PORT = port('DBS_MATRIX_BUILT_PORT', 3170);
const FIXTURE_PORT = port('DBS_MATRIX_FIXTURE_PORT', 3171);
/** Both set by scripts/visual-matrix.mjs: the pinned browser and the static build to audit. */
const {DBS_MATRIX_BROWSER: wsEndpoint, DBS_MATRIX_SITE: site} = process.env;
if (!wsEndpoint || !site) throw new Error('Run the matrix with `npm run test:matrix`.');
const url = (sitePort: number) => `http://127.0.0.1:${sitePort}${PROFILES.dev.baseUrl}`;
/** The static build with shipped CSS, whose minified rule order the development server lacks. */
export const BUILT_URL = url(BUILT_PORT);
/** The development server's fixture routes, for screens whose committed data changes on a schedule. */
export const FIXTURE_URL = url(FIXTURE_PORT);

/**
 * B37: axe, contrast and screenshots over pages × palettes × breakpoints (BLD-2, BLD-4). Only the
 * browser runs in the container, so text is rasterized identically on every host.
 */
export default defineConfig({
  // On pull requests the diff capture runs `git fetch --depth=1`, which makes a full clone shallow
  // and stops the updates plugin from reading history.
  captureGitInfo: {diff: false},
  testDir: 'test/matrix',
  snapshotPathTemplate: '{testDir}/baselines/{arg}{ext}',
  fullyParallel: true,
  workers: 4,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  timeout: 120_000,
  expect: {
    // Emulated amd64 is several times slower than the CI runner.
    timeout: 30_000,
    // No pixel may differ. The threshold only absorbs rounding between CPU types.
    toHaveScreenshot: {threshold: 0.1},
  },
  use: {
    ...devices['Desktop Chrome'],
    // Raster threads and partial repaints round rounded corners differently from run to run.
    launchOptions: {args: ['--num-raster-threads=1', '--disable-partial-raster']},
    connectOptions: {wsEndpoint, exposeNetwork: '<loopback>'},
    contextOptions: {reducedMotion: 'reduce'},
    locale: 'en-US',
    timezoneId: 'UTC',
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: `npx cross-env DOCS_PROFILE=dev docusaurus serve --dir "$DBS_MATRIX_SITE" --port ${BUILT_PORT} --host 127.0.0.1 --no-open`,
      url: BUILT_URL,
    },
    {
      command: `npx cross-env ${INVENTORY_ENV_VAR}=1 DOCS_PROFILE=dev REPOSITORY_ACTIVITY_CACHE=test/fixtures/repository-activity ROADMAP_OFFLINE=1 ROADMAP_CACHE=test/fixtures/roadmap-cache docusaurus start --port ${FIXTURE_PORT} --host 127.0.0.1 --no-open`,
      url: FIXTURE_URL,
    },
  ].map((server) => ({
    ...server,
    reuseExistingServer: false,
    timeout: 240_000,
    stdout: 'ignore' as const,
    stderr: 'pipe' as const,
  })),
});
