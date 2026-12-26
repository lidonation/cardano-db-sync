import {readdirSync, readFileSync} from 'node:fs';
import {describe, expect, it} from 'vitest';

const configs = readdirSync('.').filter((file) => /^playwright.*\.config\.ts$/.test(file));

describe('Playwright configs', () => {
  it('finds the configs', () => {
    expect(configs).toContain('playwright.config.ts');
    expect(configs).toContain('playwright.matrix.config.ts');
  });

  // Playwright captures a pull request's diff by fetching its base with `--depth=1`. That turns the
  // job's full clone shallow, and the updates plugin then refuses to start the site.
  it.each(configs)('%s never makes the checkout shallow', (file) => {
    const source = readFileSync(file, 'utf8');
    // The prism config spreads the built config, so it inherits the setting.
    if (/export default \{\s*\.\.\.built\b/.test(source)) return;
    expect(source).toContain('captureGitInfo: {diff: false}');
  });
});
