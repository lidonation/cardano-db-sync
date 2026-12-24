import {readFile} from 'node:fs/promises';
import path from 'node:path';

import type {LoadContext, Plugin} from '@docusaurus/types';
import type {Compilation, Compiler} from 'webpack';

/**
 * PERF-4 — route-scoped client code stays on the routes that use it.
 *
 * Docusaurus lazy-loads each route's component chunk, and every page also loads the entry chunks.
 * The build already emits the route → origin → chunk map (`.docusaurus/routesChunkNames.json` and
 * `client-manifest.json`). This plugin records which scoped modules webpack put in each chunk
 * during the client compilation, then after the build asserts:
 *
 *   - survey client code (`src/pages/survey`, `src/survey-results`, `src/survey` and generated
 *     survey-results artifacts) is reachable only from `/survey` routes, never a non-survey route
 *     or a global entry chunk;
 *   - search client code (`src/search`, `src/components/SearchResult`) is in no route's or
 *     entrypoint's chunks: it stays lazy until search opens.
 *
 * A violation fails the build naming the route(s), scope, chunk file and module. So does a build the
 * check cannot see into: an entrypoint absent from the manifest, or no survey module at all (its
 * sources moved and the patterns below no longer match). No page imports the search client until the
 * search UI (B31) lands, so its absence is not an error; require it here once it does.
 *
 * Chunks a route imports lazily, the 404 page's included, are not in the route map and are not
 * checked. The check reads build output only, so the development server is untouched and the
 * published bytes are unchanged.
 */

export type RouteScope = 'search' | 'survey';

export interface ChunkModules {
  readonly chunks: Readonly<Record<string, readonly string[]>>;
}

export interface ClientAsset {
  readonly file?: string;
}

export interface ClientManifest {
  readonly entrypoints: readonly string[];
  readonly origins: Readonly<Record<string, readonly (string | number)[]>>;
  readonly assets: Readonly<
    Record<string, {readonly js?: readonly ClientAsset[]; readonly css?: readonly ClientAsset[]}>
  >;
}

export type RouteChunkNames = Readonly<Record<string, unknown>>;

export interface RouteScopingInput {
  readonly routesChunkNames: RouteChunkNames;
  readonly clientManifest: ClientManifest;
  readonly chunks: ChunkModules;
  readonly baseUrl: string;
}

export interface RouteScopingViolation {
  readonly scope: RouteScope;
  readonly module: string;
  readonly chunk: string;
  readonly file: string;
  readonly routes: readonly string[];
  readonly global: boolean;
}

const SURVEY_MODULE = [
  /(?:^|\/)src\/survey\//,
  /(?:^|\/)src\/survey-results\//,
  /(?:^|\/)src\/pages\/survey\//,
  /(?:^|\/)\.docusaurus\/survey-results\//,
  /(?:^|\/)generated\/survey-/,
];
const SEARCH_MODULE = [/(?:^|\/)src\/search\//, /(?:^|\/)src\/components\/SearchResult\//];
const CODE_FILE = /\.(?:[cm]?js|jsx|ts|tsx|json)$/i;

/** Normalise a webpack resource path: POSIX separators, no query or fragment. */
export function normalizeResource(resource: string): string {
  return resource.replaceAll('\\', '/').replace(/[?#].*$/, '');
}

/** Which route-scoped client surface a module belongs to, if any. */
export function scopeOf(resource: string): RouteScope | null {
  const file = normalizeResource(resource);
  if (!CODE_FILE.test(file)) return null;
  if (SURVEY_MODULE.some((pattern) => pattern.test(file))) return 'survey';
  if (SEARCH_MODULE.some((pattern) => pattern.test(file))) return 'search';
  return null;
}

/** A route path relative to the locale's `baseUrl` (`/base/vi/` → `/`). */
export function relativeRoute(route: string, baseUrl: string): string | null {
  if (!route.startsWith(baseUrl)) return null;
  const rest = route.slice(baseUrl.length).replace(/\/+$/, '');
  return rest === '' ? '/' : `/${rest.replace(/^\/+/, '')}`;
}

/** Whether a route-relative path belongs to the survey surface. */
export function routeAllowsScope(scope: RouteScope, route: string): boolean {
  const normalized = route.replace(/\/+$/, '') || '/';
  return scope === 'survey' && (normalized === '/survey' || normalized.startsWith('/survey/'));
}

/** The route path in a `routesChunkNames.json` key (`<path>-<hash>`). */
export function routeKeyPath(key: string): string | null {
  const match = /^(.*)-[0-9a-f]{3,8}$/.exec(key);
  return match ? match[1] : null;
}

function originKeys(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(originKeys);
  if (value !== null && typeof value === 'object') {
    return Object.values(value).flatMap(originKeys);
  }
  return [];
}

function chunksForOrigins(clientManifest: ClientManifest, origins: readonly string[]): Set<string> {
  const chunks = new Set<string>();
  for (const origin of origins) {
    const ids = clientManifest.origins[origin];
    if (!Array.isArray(ids)) continue;
    for (const id of ids) chunks.add(String(id));
  }
  return chunks;
}

/** The emitted file(s) for a webpack chunk id, as listed by `client-manifest.json`. */
export function chunkFile(clientManifest: ClientManifest, chunk: string): string {
  const asset = clientManifest.assets[chunk];
  const filesOf = (entries: readonly ClientAsset[] | undefined) =>
    (entries ?? [])
      .map((entry) => entry.file)
      .filter((file): file is string => typeof file === 'string' && file.length > 0);
  const js = filesOf(asset?.js);
  if (js.length > 0) return js.join(', ');
  const css = filesOf(asset?.css);
  return css.length > 0 ? css.join(', ') : '(no emitted file)';
}

/** Every route-scoping violation in a build's route and chunk manifests. */
export function routeScopingViolations({
  routesChunkNames,
  clientManifest,
  chunks,
  baseUrl,
}: RouteScopingInput): RouteScopingViolation[] {
  const modulesByChunk = chunks.chunks;
  const globalChunks = new Set<string>();
  for (const entrypoint of clientManifest.entrypoints) {
    if (!clientManifest.origins[entrypoint]?.length) {
      throw new Error(
        `PERF-4: client-manifest.json lists no chunks for entrypoint "${entrypoint}".`,
      );
    }
    for (const chunk of chunksForOrigins(clientManifest, [entrypoint])) {
      globalChunks.add(chunk);
    }
  }

  const found = new Map<
    string,
    {
      readonly scope: RouteScope;
      readonly module: string;
      readonly chunk: string;
      readonly routes: Set<string>;
      readonly global: boolean;
    }
  >();
  const record = (scope: RouteScope, chunk: string, module: string, route?: string) => {
    const key = `${route === undefined ? 'global' : 'route'}|${scope}|${chunk}|${module}`;
    let violation = found.get(key);
    if (!violation) {
      violation = {
        scope,
        module,
        chunk,
        routes: new Set<string>(),
        global: route === undefined,
      };
      found.set(key, violation);
    }
    if (route !== undefined) violation.routes.add(route);
  };

  for (const chunk of [...globalChunks].sort()) {
    for (const module of modulesByChunk[chunk] ?? []) {
      const scope = scopeOf(module);
      if (scope !== null) record(scope, chunk, module);
    }
  }

  for (const [key, value] of Object.entries(routesChunkNames)) {
    const routePath = routeKeyPath(key);
    if (routePath === null) {
      throw new Error(`PERF-4: routesChunkNames key "${key}" has no route hash.`);
    }
    const route = relativeRoute(routePath, baseUrl);
    if (route === null) continue;
    const routeChunks = chunksForOrigins(clientManifest, originKeys(value));
    for (const chunk of routeChunks) {
      if (globalChunks.has(chunk)) continue;
      for (const module of modulesByChunk[chunk] ?? []) {
        const scope = scopeOf(module);
        if (scope === null || routeAllowsScope(scope, route)) continue;
        record(scope, chunk, module, route);
      }
    }
  }

  return [...found.values()]
    .map((violation) => ({
      scope: violation.scope,
      module: violation.module,
      chunk: violation.chunk,
      file: chunkFile(clientManifest, violation.chunk),
      routes: [...violation.routes].sort(),
      global: violation.global,
    }))
    .sort((a, b) =>
      `${a.scope}|${a.global ? '0' : '1'}|${a.module}|${a.chunk}`.localeCompare(
        `${b.scope}|${b.global ? '0' : '1'}|${b.module}|${b.chunk}`,
      ),
    );
}

/** Readable build-failure message for {@link routeScopingViolations}. */
export function describeRouteScopingViolations(
  violations: readonly RouteScopingViolation[],
  siteDir?: string,
): string {
  const root = siteDir ? `${siteDir.replaceAll('\\', '/').replace(/\/+$/, '')}/` : undefined;
  const moduleLabel = (module: string) => {
    const normalized = normalizeResource(module);
    return root !== undefined && normalized.startsWith(root)
      ? normalized.slice(root.length)
      : normalized;
  };
  const lines = violations.map((violation) => {
    let where: string;
    if (violation.global) {
      where = 'every page (global entry chunk)';
    } else {
      const shown = violation.routes
        .slice(0, 3)
        .map((route) => `"${route}"`)
        .join(', ');
      const more = violation.routes.length > 3 ? ` and ${violation.routes.length - 3} more` : '';
      where = `${shown}${more}`;
    }
    const rule =
      violation.scope === 'survey'
        ? 'survey client code may load only on /survey routes'
        : 'search client code must stay lazy (off route and entrypoint chunks)';
    return (
      `  - ${violation.scope} module ${moduleLabel(violation.module)} ` +
      `in chunk ${violation.chunk} (${violation.file}), loaded by ${where}; ${rule}`
    );
  });
  return ['PERF-4: route scoping violated:', ...lines].join('\n');
}

/** All module resource paths in a webpack module, including concatenated inner modules. */
function moduleResources(module: unknown, seen = new Set<unknown>()): string[] {
  if (module === null || typeof module !== 'object' || seen.has(module)) return [];
  seen.add(module);
  const candidate = module as {
    modules?: Iterable<unknown>;
    resource?: unknown;
    rootModule?: unknown;
  };
  if (candidate.modules && typeof candidate.modules[Symbol.iterator] === 'function') {
    const nested = [...candidate.modules].flatMap((inner) => moduleResources(inner, seen));
    if (nested.length > 0) return nested;
  }
  if (typeof candidate.resource === 'string') return [candidate.resource];
  if (candidate.rootModule !== undefined) return moduleResources(candidate.rootModule, seen);
  return [];
}

/** Capture scoped module paths by webpack chunk id from a finished compilation. */
export function captureChunkModules(compilation: Compilation): ChunkModules {
  const chunks: Record<string, string[]> = {};
  for (const chunk of compilation.chunks) {
    const modules = new Set<string>();
    for (const module of compilation.chunkGraph.getChunkModulesIterable(chunk)) {
      for (const resource of moduleResources(module)) {
        const normalized = normalizeResource(resource);
        if (scopeOf(normalized) !== null) modules.add(normalized);
      }
    }
    if (modules.size === 0) continue;
    const ids = new Set<string>();
    if (chunk.id !== null && chunk.id !== undefined) ids.add(String(chunk.id));
    for (const id of chunk.ids ?? []) ids.add(String(id));
    const sorted = [...modules].sort();
    for (const id of ids) chunks[id] = sorted;
  }
  return {chunks};
}

/** Webpack plugin that hands the scoped chunk map to the Docusaurus plugin after emit. */
export class RouteScopeCapturePlugin {
  readonly name = 'dbsync-route-scope-capture';

  constructor(private readonly capture: (chunks: ChunkModules) => void) {}

  apply(compiler: Compiler): void {
    compiler.hooks.done.tap(this.name, (stats) => {
      this.capture(captureChunkModules(stats.compilation));
    });
  }
}

/** Fail when no survey module was captured, which would let every route pass unchecked. */
function assertSurveyCaptured({chunks}: ChunkModules): void {
  if (
    !Object.values(chunks)
      .flat()
      .some((module) => scopeOf(module) === 'survey')
  ) {
    throw new Error('PERF-4: no survey modules in the client build; update its path patterns.');
  }
}

/** Read the generated manifests and enforce route scoping for the captured client graph. */
export async function checkRouteScopingFiles({
  generatedFilesDir,
  baseUrl,
  chunks,
  siteDir,
}: {
  generatedFilesDir: string;
  baseUrl: string;
  chunks: ChunkModules;
  siteDir?: string;
}): Promise<void> {
  assertSurveyCaptured(chunks);
  const routesChunkNames = JSON.parse(
    await readFile(path.join(generatedFilesDir, 'routesChunkNames.json'), 'utf8'),
  ) as RouteChunkNames;
  if (Object.keys(routesChunkNames).length === 0) {
    throw new Error('PERF-4: routesChunkNames.json has no routes to check.');
  }
  const clientManifest = JSON.parse(
    await readFile(path.join(generatedFilesDir, 'client-manifest.json'), 'utf8'),
  ) as ClientManifest;
  const violations = routeScopingViolations({
    routesChunkNames,
    clientManifest,
    chunks,
    baseUrl,
  });
  if (violations.length > 0) {
    throw new Error(describeRouteScopingViolations(violations, siteDir));
  }
}

export default function routeScopePlugin(context: LoadContext): Plugin {
  let captured: ChunkModules | null = null;

  return {
    name: 'dbsync-route-scope',
    configureWebpack(_config, isServer) {
      if (isServer) return {};
      return {
        plugins: [new RouteScopeCapturePlugin((chunks) => (captured = chunks))],
      };
    },
    async postBuild({baseUrl}) {
      if (captured === null) {
        throw new Error('PERF-4: route-scoping capture did not run for this build.');
      }
      await checkRouteScopingFiles({
        generatedFilesDir: context.generatedFilesDir,
        baseUrl,
        chunks: captured,
        siteDir: context.siteDir,
      });
    },
  };
}
