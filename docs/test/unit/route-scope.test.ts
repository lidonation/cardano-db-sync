import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type {LoadContext, Plugin} from '@docusaurus/types';
import type {Compilation, Compiler} from 'webpack';
import webpack from 'webpack';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';

import routeScopePlugin, {
  RouteScopeCapturePlugin,
  captureChunkModules,
  checkRouteScopingFiles,
  chunkFile,
  describeRouteScopingViolations,
  normalizeResource,
  relativeRoute,
  routeAllowsScope,
  routeKeyPath,
  routeScopingViolations,
  scopeOf,
  type ChunkModules,
  type ClientManifest,
  type RouteChunkNames,
} from '../../plugins/route-scope';

let tempDir: string;

beforeEach(async () => {
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dbsync-route-scope-'));
});

afterEach(async () => {
  await fs.rm(tempDir, {recursive: true, force: true});
});

const MODULES = {
  surveyPage: '/site/src/pages/survey/results.tsx',
  dashboard: '/site/src/survey-results/Dashboard.tsx',
  generatedView: '/site/.docusaurus/survey-results/default/view.js',
  search: '/site/src/search/client.ts',
  result: '/site/src/components/SearchResult/index.tsx',
  generic: '/site/src/components/Card/index.tsx',
  surveyCss: '/site/src/survey-results/styles.module.css',
} as const;

const BASE_URL = '/cardano-db-sync/vi/';

const ROUTES: RouteChunkNames = {
  [`${BASE_URL}survey/results-465`]: {
    __comp: 'e4b192cb',
    __context: {plugin: 'a7456010'},
    config: '5e9f5e1a',
  },
  [`${BASE_URL}docs/intro-cf7`]: {
    __comp: '0e384e19',
    __context: {plugin: 'a7456010'},
    config: '5e9f5e1a',
  },
  [`${BASE_URL}-8dd`]: {__comp: '8dd'},
};

const CLIENT_MANIFEST: ClientManifest = {
  entrypoints: ['main'],
  origins: {
    main: ['10'],
    e4b192cb: ['20'],
    a7456010: ['70'],
    '0e384e19': ['30'],
    '8dd': ['40'],
  },
  assets: {
    '10': {js: [{file: 'assets/js/main.aaa.js'}]},
    '20': {js: [{file: 'assets/js/results.bbb.js'}], css: [{file: 'assets/css/styles.ccc.css'}]},
    '30': {js: [{file: 'assets/js/docs.ddd.js'}]},
    '40': {js: [{file: 'assets/js/home.eee.js'}]},
    '70': {js: [{file: 'assets/js/plugin.fff.js'}]},
  },
};

const CLEAN_CHUNKS: ChunkModules = {
  chunks: {
    '10': [MODULES.generic],
    '20': [MODULES.surveyPage, MODULES.dashboard, MODULES.generatedView, MODULES.surveyCss],
    '30': [MODULES.generic],
    '40': [MODULES.generic],
    '50': [MODULES.search],
  },
};

const inputs = (overrides: Partial<Parameters<typeof routeScopingViolations>[0]> = {}) => ({
  routesChunkNames: ROUTES,
  clientManifest: CLIENT_MANIFEST,
  chunks: CLEAN_CHUNKS,
  baseUrl: BASE_URL,
  ...overrides,
});

describe('scope classification (PERF-4)', () => {
  it.each([
    [MODULES.surveyPage, 'survey'],
    [MODULES.dashboard, 'survey'],
    ['/site/src/survey/labels.ts', 'survey'],
    [MODULES.generatedView, 'survey'],
    ['/site/generated/survey-mainnet/aggregate.json', 'survey'],
    [MODULES.search, 'search'],
    [MODULES.result, 'search'],
    ['/site/src/survey-results/styles.module.css', null],
    ['/site/src/survey-results/chart.png', null],
    ['/site/src/search/README', null],
    [MODULES.generic, null],
  ])('%s is %s', (file, scope) => {
    expect(scopeOf(file)).toBe(scope);
  });

  it('normalises Windows separators and strips queries', () => {
    expect(normalizeResource('C:\\site\\src\\search\\client.ts?raw#x')).toBe(
      'C:/site/src/search/client.ts',
    );
    expect(scopeOf('C:\\site\\src\\survey-results\\Dashboard.tsx?x')).toBe('survey');
  });

  it('extracts the route path from a route chunk key', () => {
    expect(routeKeyPath('/cardano-db-sync/vi/docs/intro-cf7')).toBe(
      '/cardano-db-sync/vi/docs/intro',
    );
    expect(routeKeyPath('/cardano-db-sync/vi/-8dd')).toBe('/cardano-db-sync/vi/');
    expect(routeKeyPath('/docs/intro-abcd')).toBe('/docs/intro');
    expect(routeKeyPath('/docs/intro')).toBeNull();
  });

  it('resolves a route relative to the locale base URL', () => {
    expect(relativeRoute(`${BASE_URL}`, BASE_URL)).toBe('/');
    expect(relativeRoute(`${BASE_URL}survey/results`, BASE_URL)).toBe('/survey/results');
    expect(relativeRoute(`${BASE_URL}survey/`, BASE_URL)).toBe('/survey');
    expect(relativeRoute('/docs/intro', '/')).toBe('/docs/intro');
    expect(relativeRoute('/', '/')).toBe('/');
    expect(relativeRoute('/elsewhere/page', BASE_URL)).toBeNull();
  });

  it('allows only survey code on /survey routes; search on none', () => {
    expect(routeAllowsScope('survey', '/survey')).toBe(true);
    expect(routeAllowsScope('survey', '/survey/')).toBe(true);
    expect(routeAllowsScope('survey', '/survey/results')).toBe(true);
    expect(routeAllowsScope('survey', '/surveying')).toBe(false);
    expect(routeAllowsScope('survey', '/docs/survey')).toBe(false);
    expect(routeAllowsScope('search', '/')).toBe(false);
    expect(routeAllowsScope('search', '/survey/results')).toBe(false);
  });
});

describe('routeScopingViolations', () => {
  it('passes when survey code is only on the survey route and search code stays lazy', () => {
    expect(routeScopingViolations(inputs())).toEqual([]);
  });

  it('fails when survey code leaks into a non-survey route', () => {
    const chunks: ChunkModules = {
      chunks: {...CLEAN_CHUNKS.chunks, '30': [MODULES.generic, MODULES.dashboard]},
    };
    const violations = routeScopingViolations(inputs({chunks}));
    expect(violations).toEqual([
      {
        scope: 'survey',
        module: MODULES.dashboard,
        chunk: '30',
        file: 'assets/js/docs.ddd.js',
        routes: ['/docs/intro'],
        global: false,
      },
    ]);
    expect(describeRouteScopingViolations(violations, '/site')).toBe(
      [
        'PERF-4: route scoping violated:',
        '  - survey module src/survey-results/Dashboard.tsx in chunk 30 (assets/js/docs.ddd.js), ' +
          'loaded by "/docs/intro"; survey client code may load only on /survey routes',
      ].join('\n'),
    );
  });

  it('fails when survey code lands in a global entry chunk, even with a survey page', () => {
    const chunks: ChunkModules = {
      chunks: {...CLEAN_CHUNKS.chunks, '10': [MODULES.generic, MODULES.dashboard]},
    };
    const violations = routeScopingViolations(inputs({chunks}));
    expect(violations).toEqual([
      {
        scope: 'survey',
        module: MODULES.dashboard,
        chunk: '10',
        file: 'assets/js/main.aaa.js',
        routes: [],
        global: true,
      },
    ]);
    expect(describeRouteScopingViolations(violations)).toContain(
      'loaded by every page (global entry chunk)',
    );
    expect(describeRouteScopingViolations(violations)).toContain(
      'src/survey-results/Dashboard.tsx',
    );
  });

  it('fails when a shared chunk carries survey code onto another route', () => {
    const clientManifest: ClientManifest = {
      ...CLIENT_MANIFEST,
      origins: {...CLIENT_MANIFEST.origins, e4b192cb: ['20', '40']},
    };
    const chunks: ChunkModules = {
      chunks: {...CLEAN_CHUNKS.chunks, '40': [MODULES.dashboard]},
    };
    const violations = routeScopingViolations(inputs({clientManifest, chunks}));
    expect(violations).toHaveLength(1);
    expect(violations[0]).toMatchObject({
      scope: 'survey',
      chunk: '40',
      routes: ['/'],
      global: false,
    });
  });

  it('fails when search code is eagerly loaded by any route, including the survey route', () => {
    const chunks: ChunkModules = {
      chunks: {
        ...CLEAN_CHUNKS.chunks,
        '20': [...CLEAN_CHUNKS.chunks['20'], MODULES.search],
        '30': [...CLEAN_CHUNKS.chunks['30'], MODULES.result],
      },
    };
    const violations = routeScopingViolations(inputs({chunks}));
    expect(
      violations.map(({scope, module, chunk, routes}) => ({scope, module, chunk, routes})),
    ).toEqual([
      {
        scope: 'search',
        module: MODULES.result,
        chunk: '30',
        routes: ['/docs/intro'],
      },
      {
        scope: 'search',
        module: MODULES.search,
        chunk: '20',
        routes: ['/survey/results'],
      },
    ]);
    expect(describeRouteScopingViolations(violations)).toContain(
      'search client code must stay lazy (off route and entrypoint chunks)',
    );
  });

  it('aggregates routes and truncates long route lists in the message', () => {
    const routesChunkNames: Record<string, unknown> = {};
    for (const hash of ['aaa', 'bbb', 'ccc', 'ddd']) {
      routesChunkNames[`${BASE_URL}docs/${hash.slice(0, 1)}-${hash}`] = {__comp: '0e384e19'};
    }
    const chunks: ChunkModules = {
      chunks: {...CLEAN_CHUNKS.chunks, '30': [MODULES.dashboard]},
    };
    const violations = routeScopingViolations(inputs({routesChunkNames, chunks}));
    expect(violations[0].routes).toEqual(['/docs/a', '/docs/b', '/docs/c', '/docs/d']);
    expect(describeRouteScopingViolations(violations)).toContain(
      '"/docs/a", "/docs/b", "/docs/c" and 1 more',
    );
  });

  it('ignores origins with no chunks (global config) and routes outside the base URL', () => {
    const routesChunkNames: RouteChunkNames = {
      '/elsewhere/page-abc': {__comp: '0e384e19'},
      [`${BASE_URL}docs/intro-cf7`]: {__comp: '0e384e19', config: '5e9f5e1a'},
    };
    const chunks: ChunkModules = {
      chunks: {...CLEAN_CHUNKS.chunks, '30': [MODULES.dashboard]},
    };
    expect(routeScopingViolations(inputs({routesChunkNames, chunks}))).toHaveLength(1);
    expect(
      routeScopingViolations({
        routesChunkNames: {},
        clientManifest: CLIENT_MANIFEST,
        chunks: CLEAN_CHUNKS,
        baseUrl: BASE_URL,
      }),
    ).toEqual([]);
  });

  it('rejects a route chunk key without a hash', () => {
    expect(() =>
      routeScopingViolations(inputs({routesChunkNames: {'/docs/intro': {__comp: 'x'}}})),
    ).toThrow(/has no route hash/);
  });

  it('rejects an entrypoint the client manifest has no chunks for', () => {
    const clientManifest: ClientManifest = {...CLIENT_MANIFEST, entrypoints: ['main', 'app']};
    expect(() => routeScopingViolations(inputs({clientManifest}))).toThrow(
      /no chunks for entrypoint "app"/,
    );
  });

  it('flattens array/nested origins, ignores other values and skips global chunks on routes', () => {
    const routesChunkNames: RouteChunkNames = {
      [`${BASE_URL}survey/results-465`]: {
        __comp: 'e4b192cb',
        __context: {plugin: 'a7456010'},
        extra: [null, 42, ['0e384e19']],
      },
      [`${BASE_URL}home-8dd`]: {__comp: 'main'},
    };
    const chunks: ChunkModules = {
      chunks: {
        ...CLEAN_CHUNKS.chunks,
        '10': [MODULES.generic, MODULES.search],
      },
    };
    const violations = routeScopingViolations(inputs({routesChunkNames, chunks}));
    expect(violations).toEqual([
      {
        scope: 'search',
        module: MODULES.search,
        chunk: '10',
        file: 'assets/js/main.aaa.js',
        routes: [],
        global: true,
      },
    ]);
  });

  it('sorts violations by scope, then global before route', () => {
    const chunks: ChunkModules = {
      chunks: {
        ...CLEAN_CHUNKS.chunks,
        '10': [MODULES.generic, MODULES.dashboard],
        '30': [MODULES.generic, MODULES.search],
      },
    };
    const violations = routeScopingViolations(inputs({chunks}));
    expect(violations.map(({global, scope}) => ({global, scope}))).toEqual([
      {global: false, scope: 'search'},
      {global: true, scope: 'survey'},
    ]);
  });
});

describe('chunk files', () => {
  it('prefers the JS file, falls back to CSS and states when none was emitted', () => {
    const manifest: ClientManifest = {
      entrypoints: [],
      origins: {},
      assets: {
        '1': {js: [{file: 'assets/js/a.js'}], css: [{file: 'assets/css/a.css'}]},
        '2': {css: [{file: 'assets/css/b.css'}]},
        '3': {js: []},
      },
    };
    expect(chunkFile(manifest, '1')).toBe('assets/js/a.js');
    expect(chunkFile(manifest, '2')).toBe('assets/css/b.css');
    expect(chunkFile(manifest, '3')).toBe('(no emitted file)');
    expect(chunkFile(manifest, 'missing')).toBe('(no emitted file)');
  });
});

describe('webpack chunk capture', () => {
  it('captures scoped modules per chunk and flattens concatenated and root modules', () => {
    const compilation = {
      chunks: [
        {id: 11, ids: [11]},
        {id: null, ids: null},
        {id: 'named', ids: ['named', 12]},
        {id: 13, ids: [13]},
        {id: undefined, ids: [14]},
        {id: null, ids: undefined},
      ],
      chunkGraph: {
        getChunkModulesIterable(chunk: {id: unknown}) {
          if (chunk.id === 11) {
            return [
              {resource: `${MODULES.generatedView}?export=default`},
              {
                modules: [
                  {resource: MODULES.search},
                  {resource: MODULES.generic},
                  {resource: MODULES.surveyCss},
                ],
              },
              {rootModule: {resource: MODULES.surveyPage}},
              {modules: []},
              {resource: MODULES.dashboard},
              {resource: MODULES.dashboard},
              {modules: [{resource: MODULES.result}]},
              null,
            ];
          }
          if (chunk.id === 'named' || chunk.id === undefined) return [{resource: MODULES.search}];
          return [Symbol('module')];
        },
      },
    } as unknown as Compilation;
    const captured = captureChunkModules(compilation);
    const first = [
      MODULES.surveyPage,
      MODULES.search,
      MODULES.dashboard,
      MODULES.generatedView,
      MODULES.result,
    ].sort();
    expect(captured).toEqual({
      chunks: {11: first, named: [MODULES.search], '12': [MODULES.search], '14': [MODULES.search]},
    });

    let tapped = '';
    let handler: ((stats: {compilation: Compilation}) => void) | undefined;
    const pluginCapture: ChunkModules[] = [];
    const plugin = new RouteScopeCapturePlugin((chunks) => pluginCapture.push(chunks));
    plugin.apply({
      hooks: {
        done: {
          tap(name: string, fn: (stats: {compilation: Compilation}) => void) {
            tapped = name;
            handler = fn;
          },
        },
      },
    } as unknown as Compiler);
    expect(tapped).toBe('dbsync-route-scope-capture');
    handler?.({compilation});
    expect(pluginCapture).toEqual([captured]);
  });

  it('captures modules from a real webpack compilation', {timeout: 30_000}, async () => {
    await fs.mkdir(path.join(tempDir, 'src', 'survey'), {recursive: true});
    await fs.mkdir(path.join(tempDir, 'src', 'search'), {recursive: true});
    const src = await fs.realpath(path.join(tempDir, 'src'));
    await fs.writeFile(
      path.join(src, 'generic.js'),
      'export const generic = 1; globalThis.generic = generic;\n',
    );
    await fs.writeFile(
      path.join(src, 'survey/dashboard.js'),
      'export const dashboard = 2; globalThis.dashboard = dashboard;\n',
    );
    await fs.writeFile(
      path.join(src, 'survey/page.js'),
      "import {dashboard} from './dashboard';\nglobalThis.page = dashboard;\n",
    );
    await fs.writeFile(
      path.join(src, 'search/client.js'),
      'export const search = 3; globalThis.search = search;\n',
    );
    await fs.writeFile(
      path.join(src, 'main.js'),
      "import {generic} from './generic';\nimport {search} from './search/client';\nglobalThis.main = generic + search;\n",
    );
    const captured = await new Promise<ChunkModules>((resolve, reject) => {
      // The plugin receives only scoped modules, so `main.js` and `generic.js` are excluded.
      const compiler = webpack({
        mode: 'development',
        optimization: {minimize: false, concatenateModules: false},
        entry: {
          main: path.join(src, 'main.js'),
          survey: path.join(src, 'survey/page.js'),
        },
        output: {path: path.join(tempDir, 'out'), filename: '[name].js'},
        plugins: [new RouteScopeCapturePlugin(resolve)],
      });
      compiler.run((error, stats) => {
        compiler.close(() => {
          if (error) reject(error);
          else if (stats?.hasErrors()) reject(new Error(stats.toString()));
        });
      });
    });
    const modules = Object.values(captured.chunks).flat().sort();
    expect(modules).toEqual(
      [
        path.join(src, 'search/client.js'),
        path.join(src, 'survey/page.js'),
        path.join(src, 'survey/dashboard.js'),
      ].sort(),
    );
    expect(modules).not.toContain(path.join(src, 'main.js'));
    expect(modules).not.toContain(path.join(src, 'generic.js'));
  });
});

async function writeManifests(
  dir: string,
  routesChunkNames: RouteChunkNames,
  clientManifest: ClientManifest,
): Promise<void> {
  await fs.mkdir(dir, {recursive: true});
  await fs.writeFile(
    path.join(dir, 'routesChunkNames.json'),
    JSON.stringify(routesChunkNames, null, 2),
  );
  await fs.writeFile(
    path.join(dir, 'client-manifest.json'),
    JSON.stringify(clientManifest, null, 2),
  );
}

describe('checkRouteScopingFiles and the Docusaurus plugin', () => {
  it('reads generated manifests and fails with route, scope, chunk file and module', async () => {
    await writeManifests(tempDir, ROUTES, CLIENT_MANIFEST);
    await expect(
      checkRouteScopingFiles({
        generatedFilesDir: tempDir,
        baseUrl: BASE_URL,
        chunks: CLEAN_CHUNKS,
        siteDir: '/site',
      }),
    ).resolves.toBeUndefined();
    const leak = await checkRouteScopingFiles({
      generatedFilesDir: tempDir,
      baseUrl: BASE_URL,
      chunks: {
        chunks: {...CLEAN_CHUNKS.chunks, '30': [MODULES.dashboard, MODULES.search]},
      },
      siteDir: '/site',
    }).catch((error: unknown) => error);
    expect(leak).toBeInstanceOf(Error);
    expect(String(leak)).toMatch(/PERF-4: route scoping violated:/);
    expect(String(leak)).toMatch(
      /survey module src\/survey-results\/Dashboard\.tsx in chunk 30 \(assets\/js\/docs\.ddd\.js\), loaded by "\/docs\/intro"/,
    );
    expect(String(leak)).toMatch(/search module src\/search\/client\.ts in chunk 30/);
  });

  it('fails when the route manifest is empty', async () => {
    await writeManifests(tempDir, {}, CLIENT_MANIFEST);
    await expect(
      checkRouteScopingFiles({
        generatedFilesDir: tempDir,
        baseUrl: BASE_URL,
        chunks: CLEAN_CHUNKS,
      }),
    ).rejects.toThrow(/has no routes to check/);
  });

  it('fails when the build has no survey modules to check', async () => {
    await writeManifests(tempDir, ROUTES, CLIENT_MANIFEST);
    await expect(
      checkRouteScopingFiles({
        generatedFilesDir: tempDir,
        baseUrl: BASE_URL,
        chunks: {chunks: {'50': [MODULES.search]}},
      }),
    ).rejects.toThrow(/no survey modules in the client build/);
  });

  it('wires client capture into postBuild, rejects missing capture and leaves the server alone', async () => {
    const context = {
      siteDir: '/site',
      generatedFilesDir: tempDir,
    } as unknown as LoadContext;
    const plugin = routeScopePlugin(context);
    const server = plugin.configureWebpack?.({} as never, true, {} as never, undefined as never);
    expect(server).toEqual({});
    const client = plugin.configureWebpack?.({} as never, false, {} as never, undefined as never);
    expect(client?.plugins).toHaveLength(1);
    const capture = client?.plugins?.[0] as RouteScopeCapturePlugin;
    expect(capture).toBeInstanceOf(RouteScopeCapturePlugin);

    const props = {baseUrl: BASE_URL} as never;
    await expect(Promise.resolve(plugin.postBuild?.(props as never))).rejects.toThrow(
      /capture did not run/,
    );

    let handler: ((stats: {compilation: Compilation}) => void) | undefined;
    capture.apply({
      hooks: {
        done: {
          tap(_name: string, fn: (stats: {compilation: Compilation}) => void) {
            handler = fn;
          },
        },
      },
    } as unknown as Compiler);
    const cleanCompilation = {
      chunks: [
        {id: '20', ids: ['20']},
        {id: '30', ids: ['30']},
      ],
      chunkGraph: {
        getChunkModulesIterable: (chunk: {id: unknown}) =>
          chunk.id === '20'
            ? [{resource: MODULES.surveyPage}, {resource: MODULES.dashboard}]
            : [{resource: MODULES.generic}],
      },
    } as unknown as Compilation;
    handler?.({compilation: cleanCompilation});
    await writeManifests(tempDir, ROUTES, CLIENT_MANIFEST);
    await expect(Promise.resolve(plugin.postBuild?.(props as never))).resolves.toBeUndefined();

    const leakingCompilation = {
      chunks: [{id: '30', ids: ['30']}],
      chunkGraph: {
        getChunkModulesIterable: () => [{resource: MODULES.search}, {resource: MODULES.dashboard}],
      },
    } as unknown as Compilation;
    handler?.({compilation: leakingCompilation});
    await expect(Promise.resolve(plugin.postBuild?.(props as never))).rejects.toThrow(
      /search client code must stay lazy/,
    );
  });
});

describe('plugin configuration', () => {
  it('has no postBuild on the capture-only webpack plugin and a stable name', () => {
    const plugin = new RouteScopeCapturePlugin(() => undefined);
    expect(plugin.name).toBe('dbsync-route-scope-capture');
    expect((routeScopePlugin({} as LoadContext) as Plugin).name).toBe('dbsync-route-scope');
  });
});
