import {defineConfig, devices} from '@playwright/test';

export default defineConfig({
  // On pull requests the diff capture runs `git fetch --depth=1`, which makes a full clone shallow
  // and stops the updates plugin from reading history.
  captureGitInfo: {diff: false},
  testDir: 'test/pagefind-browser',
  workers: 1,
  retries: 0,
  timeout: 60_000,
  reporter: 'list',
  use: {...devices['Desktop Chrome']},
});
