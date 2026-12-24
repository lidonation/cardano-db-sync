import AxeBuilder from '@axe-core/playwright';
import {expect, test} from '@playwright/test';

import {UPDATES_FIXTURE_PATH} from '../../plugins/inventory';
import {BUILT_URL, FIXTURE_URL} from '../../playwright.matrix.config';
import {openPalette} from '../browser/audits';

import {lowContrastText} from './text-contrast';

/**
 * BLD-4 names eight pages. The search overlay (B31), a survey step (B32) and a config wizard step
 * (B33) are not built yet; ecosystem, updates and the survey results hold their places. The change
 * that ships one of those screens adds it here (A11Y-1).
 */
const PAGES = {
  landing: BUILT_URL,
  docs: `${BUILT_URL}docs/guides/docker/`,
  schema: `${BUILT_URL}schema/address/tx_out/`,
  numbers: `${FIXTURE_URL}__numbers/ready`,
  'not-found': `${BUILT_URL}no-such-page/`,
  ecosystem: `${BUILT_URL}ecosystem/`,
  updates: `${FIXTURE_URL}${UPDATES_FIXTURE_PATH}`,
  'survey-results': `${FIXTURE_URL}__survey-results`,
};
const PALETTES = ['light', 'dark', 'cream', 'navy'];
/** Phone, tablet and desktop: one width inside each layout tier (DF-7). */
const WIDTHS = [375, 1024, 1440];

for (const [name, url] of Object.entries(PAGES)) {
  for (const palette of PALETTES) {
    for (const width of WIDTHS) {
      test(`${name} ${palette} ${width}px`, async ({page}) => {
        // Nothing outside the served site may reach the page: no network variance.
        await page.route(
          (url) => url.hostname !== '127.0.0.1',
          (route) => route.abort(),
        );
        await page.clock.setFixedTime(new Date('2026-10-12T12:00:00Z'));
        await openPalette(page, url, 'main h1', width, palette);
        await page.evaluate(async () => {
          await document.fonts.ready;
          const images = Array.from(document.images).filter((image) => image.loading !== 'lazy');
          await Promise.all(images.map((image) => image.decode().catch(() => undefined)));
          // About one shot in twenty kept text a pixel off, painted before the page settled. Dropping
          // the whole page from rendering and restoring it paints everything afresh.
          const root = document.documentElement;
          root.style.display = 'none';
          await new Promise((done) => setTimeout(done, 50));
          root.style.display = '';
        });

        // The only text that changes with the calendar. A mask that matches nothing is silent.
        const buildYear = page.getByText(/ Built \d{4}\.$/);
        await expect(buildYear).toHaveCount(1);
        // Soft, so one run reports every failing measure of the cell.
        await expect
          .soft(page)
          .toHaveScreenshot([name, `${palette}-${width}.png`], {mask: [buildYear]});
        const axe = await new AxeBuilder({page})
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
          .analyze();
        expect
          .soft(
            axe.violations.flatMap(({id, nodes}) =>
              nodes.map((node) => `${id}: ${node.target.join(' ')}: ${node.failureSummary}`),
            ),
          )
          .toEqual([]);
        expect(await lowContrastText(page)).toEqual([]);
      });
    }
  }
}
