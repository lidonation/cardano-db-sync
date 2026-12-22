import {defineConfig} from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/unit/**/*.test.ts'],
    environment: 'node',
    globals: true,
    coverage: {
      provider: 'v8',
      include: [
        'config/**/*.ts',
        'plugins/**/*.ts',
        'scripts/**/*.mjs',
        'scripts/survey/**/*.ts',
        'src/lib/palette.ts',
        'src/wallet/**/*.ts',
        'src/search/**/*.ts',
        'src/retirement/**/*.ts',
        // The browser-free i18n helpers. The hooks and theme components that use them need a
        // Docusaurus build and are covered by test:build.
        'src/i18n/pages.ts',
        'src/i18n/identifier.ts',
        'src/survey/labelIds.ts',
        'src/survey/metadata.ts',
        'src/survey/payload.ts',
        'src/survey/batch.ts',
        'src/survey/manifest/**/*.ts',
        'src/survey/pilot/**/*.ts',
        // The config schema validator shared by check:config and the config wizard (B10).
        'src/data/**/*.mjs',
        // B29: the component manifest and the browser-free component logic. The components
        // themselves are audited in a real browser by test:components.
        'src/components/inventory.ts',
        'src/components/shared/states.ts',
        'src/components/Tabs/keyboard.ts',
        // B34: the navbar's derived sections and the docs section lookup. The layout itself is
        // audited per tier in a real browser by test:components.
        'src/theme/Navbar/items.ts',
        'src/theme/DocLayout/sections.ts',
        // B44-a: the landing page's build facts and route-gated surfaces.
        'src/data/release-facts.ts',
        'src/data/surfaces.ts',
        'src/updates/model.ts',
        // B44-c: the FAQ questions and their FAQPage JSON-LD.
        'src/faq/questions.ts',
        'src/faq/jsonld.ts',
        'src/metadata/model.ts',
        'src/metadata/identity.ts',
        // B44-b: the Ecosystem page's entries and the changelog it counts.
        'src/data/release-history.ts',
        'src/ecosystem/entries.ts',
        'src/ecosystem/chart-data.ts',
        'src/components/Chart/scale.ts',
        // B44-f: the survey dashboard's manifest/aggregate resolution (browser-free).
        'src/survey-results/resolve.ts',
        'src/survey-results/ids.ts',
        'src/numbers/data.ts',
        'src/numbers/snapshot.mjs',
        'src/storage/**/*.mjs',
        'src/storage/**/*.ts',
        'src/numbers/plot.ts',
        'docusaurus.config.ts',
      ],
      reporter: ['text-summary', 'json-summary'],
      reportsDirectory: 'coverage',
      thresholds: {
        lines: 90,
        functions: 90,
        statements: 90,
        branches: 80,
      },
    },
  },
});
