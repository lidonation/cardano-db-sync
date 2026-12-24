import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {afterEach, beforeEach, describe, expect, it} from 'vitest';

import {
  SIZE_LIMIT,
  TIME_LIMIT,
  deployJob,
  deploySeconds,
  main,
  parseArgs,
  recentDeploys,
  renderTrend,
  treeSize,
} from '../../scripts/check-publish.mjs';
import {runAsScript} from './run-as-script';

let dir: string;
const lines: string[] = [];
const out = {log: (m: string) => lines.push(m), error: (m: string) => lines.push(m)};

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dbsync-publish-'));
  lines.length = 0;
  await fs.mkdir(path.join(dir, 'ja', 'assets'), {recursive: true});
  await fs.writeFile(path.join(dir, 'index.html'), 'x'.repeat(600));
  await fs.writeFile(path.join(dir, 'ja', 'assets', 'a.js'), 'y'.repeat(400));
});

afterEach(async () => {
  await fs.rm(dir, {recursive: true, force: true});
});

describe('BLD-1 limits', () => {
  it('are the Pages limits: 1 GB published, 10 minutes per deploy', () => {
    expect(SIZE_LIMIT).toBe(1_000_000_000);
    expect(TIME_LIMIT).toBe(600);
  });
});

describe('size', () => {
  it('totals every file, every locale included', async () => {
    expect(await treeSize(dir)).toBe(1000);
  });

  it('passes under the limit and reports how close it is', async () => {
    expect(await main(['size', dir], {out, limits: {size: 4000, time: 600}})).toBe(0);
    expect(lines).toEqual(['check:publish - published tree 0.0 MB of 0.0 MB (25.0%) (BLD-1)']);
  });

  it('fails over the limit', async () => {
    expect(await main(['size', dir], {out, limits: {size: 999, time: 600}})).toBe(1);
    expect(lines[0]).toMatch(/over the Pages limit/);
  });

  it('fails the default 1 GB limit on a sparse tree one byte over', async () => {
    const big = path.join(dir, 'sparse.bin');
    await fs.writeFile(big, '');
    await fs.truncate(big, SIZE_LIMIT + 1);
    expect(await main(['size', dir], {out})).toBe(1);
    expect(lines[0]).toMatch(/over the Pages limit: published tree/);
  });

  it('cannot measure a missing tree', async () => {
    expect(await main(['size', path.join(dir, 'none')], {out})).toBe(2);
  });

  it('reports a record write failure without changing the gate result', async () => {
    const bad = path.join(dir, 'index.html', 'record.json');
    expect(await main(['size', dir, '--record', bad], {out})).toBe(0);
    expect(lines.some((line) => line.includes('could not write size record'))).toBe(true);
  });
});

describe('elapsed', () => {
  it('passes inside the timeout and fails past it', async () => {
    expect(await main(['elapsed', '1000'], {out, now: 1599})).toBe(0);
    expect(lines.at(-1)).toBe('check:publish - deploy took 599s of 600s (BLD-1)');
    expect(await main(['elapsed', '1000'], {out, now: 1601})).toBe(1);
    expect(lines.at(-1)).toMatch(/over the Pages deploy timeout: deploy took 601s/);
  });
});

describe('deploy timing trend (B38)', () => {
  const limits = {size: 2000, time: 600};
  const env = {
    GITHUB_TOKEN: 'test-token',
    GITHUB_REPOSITORY: 'lidonation/cardano-db-sync',
    GITHUB_WORKFLOW_REF:
      'lidonation/cardano-db-sync/.github/workflows/docs-site.yml@refs/heads/release/community-site',
    GITHUB_REF_NAME: 'release/community-site',
    GITHUB_RUN_ID: '300',
    GITHUB_RUN_NUMBER: '30',
    GITHUB_SHA: '0123456789abcdef',
    GITHUB_SERVER_URL: 'https://github.com',
    GITHUB_API_URL: 'https://api.example.test',
  };
  const response = (body: unknown, ok = true, status = 200) => ({
    ok,
    status,
    json: async () => body,
  });

  afterEach(() => {
    delete process.env.GITHUB_TOKEN;
  });

  it('records the tree size and appends current and recent deploy runs', async () => {
    const record = path.join(dir, 'publish-record.json');
    const now = 1_700_000_000;
    expect(await main(['size', dir, '--record', record], {out, now, limits})).toBe(0);
    expect(JSON.parse(await fs.readFile(record, 'utf8'))).toMatchObject({
      sizeBytes: 1000,
      sizeLimit: 2000,
    });
    const calls: string[] = [];
    const fetchImpl = async (url: URL | RequestInfo) => {
      calls.push(String(url));
      if (String(url).includes('/runs?')) {
        return response({
          workflow_runs: [
            {id: 300, run_number: 30, head_sha: 'current', conclusion: null},
            {
              id: 200,
              run_number: 20,
              head_sha: 'abcdef123456',
              html_url: 'https://github.com/lidonation/cardano-db-sync/actions/runs/200',
              conclusion: 'success',
            },
          ],
        });
      }
      if (String(url).includes('/runs/200/jobs')) {
        return response({
          jobs: [
            {
              name: 'Deploy developer site to Pages',
              conclusion: 'success',
              steps: [
                {
                  name: 'Start the deploy clock (BLD-1)',
                  started_at: '2026-01-01T00:00:00Z',
                  completed_at: '2026-01-01T00:00:01Z',
                },
                {
                  name: 'Deploy finished inside the Pages timeout (BLD-1)',
                  started_at: '2026-01-01T00:01:40Z',
                  completed_at: '2026-01-01T00:01:45Z',
                },
              ],
            },
          ],
        });
      }
      throw new Error(`unexpected URL ${url}`);
    };
    expect(
      await main(['elapsed', String(now - 100), '--record', record, '--trend'], {
        out,
        now,
        limits,
        env,
        fetch: fetchImpl as typeof fetch,
      }),
    ).toBe(0);
    expect(lines).toContain('check:publish - deploy took 100s of 600s (BLD-1)');
    const report = lines.at(-1)!;
    expect(report).toContain('### Deploy budget trend (BLD-1)');
    expect(report).toContain('[this run (#30)]');
    expect(report).toContain('0123456');
    expect(report).toContain('100s / 600s (16.7%)');
    expect(report).toContain('0.0 MB / 0.0 MB (50.0%)');
    expect(report).toContain('[#20]');
    expect(report).toContain('abcdef1');
    expect(report).toContain('105s / 600s (17.5%)');
    expect(report).not.toContain('[#300]');
    expect(calls[0]).toContain(
      'https://api.example.test/repos/lidonation/cardano-db-sync/actions/workflows/docs-site.yml/runs?',
    );
    expect(calls[0]).toContain('branch=release%2Fcommunity-site');
    expect(calls[1]).toContain('/actions/runs/200/jobs');
  });

  it('degrades to the current run when offline or without a token', async () => {
    expect(
      await main(['elapsed', '4900', '--trend'], {
        out,
        now: 5000,
        env: {},
        fetch: (() => {
          throw new Error('offline');
        }) as unknown as typeof fetch,
      }),
    ).toBe(0);
    const report = lines.at(-1)!;
    expect(report).toContain('this run');
    expect(report).toContain('not recorded');
    expect(report).toContain('Recent deploy history unavailable: offline');
  });

  it('never changes the gate result when the Actions API fails', async () => {
    const fetchImpl = (async () => response({}, false, 503)) as unknown as typeof fetch;
    expect(
      await main(['elapsed', '4900', '--trend'], {
        out,
        now: 5000,
        env,
        fetch: fetchImpl,
      }),
    ).toBe(0);
    expect(lines.at(-1)).toContain('GitHub API responded 503');
  });

  it('falls back to the job bounds when the BLD-1 step names are absent', () => {
    const job = {
      name: 'Deploy production site to Pages',
      conclusion: 'success',
      started_at: '2026-01-01T00:00:00Z',
      completed_at: '2026-01-01T00:01:30Z',
      steps: [],
    };
    expect(deployJob([job])).toBe(job);
    expect(deploySeconds(job)).toBe(90);
    expect(deploySeconds({started_at: 'bad', completed_at: '2026-01-01T00:00:00Z'})).toBeNull();
    expect(deployJob([{name: 'Build'}])).toBeNull();
    expect(deployJob(null)).toBeNull();
    expect(deployJob([{}])).toBeNull();
    expect(deploySeconds(null)).toBeNull();
    expect(deploySeconds({})).toBeNull();
    expect(
      deploySeconds({started_at: '2026-01-01T00:00:10Z', completed_at: '2026-01-01T00:00:00Z'}),
    ).toBeNull();
  });

  it('ignores deploy jobs GitHub skipped because the gate failed', () => {
    const at = '2026-01-01T00:00:00Z';
    const skipped = {conclusion: 'skipped', started_at: at, completed_at: at, steps: []};
    expect(
      deployJob([
        {...skipped, name: 'Deploy production site to Pages'},
        {...skipped, name: 'Deploy developer site to Pages'},
      ]),
    ).toBeNull();
  });

  it('keeps the runs already read when a later lookup fails', async () => {
    const fetchImpl = (async (url: URL | RequestInfo) => {
      const href = String(url);
      if (href.includes('/runs?')) return response({workflow_runs: [{id: 1}, {id: 2}]});
      if (href.includes('/runs/2/jobs')) return response({}, false, 502);
      return response({
        jobs: [
          {
            name: 'Deploy developer site to Pages',
            conclusion: 'success',
            started_at: '2026-01-01T00:00:00Z',
            completed_at: '2026-01-01T00:01:00Z',
          },
        ],
      });
    }) as unknown as typeof fetch;
    const history = await recentDeploys({env, fetchImpl});
    expect(history.runs.map((run) => run.id)).toEqual([1]);
    const report = renderTrend({seconds: 1, timeLimit: 600, record: null, env, history});
    expect(report).toContain('history incomplete: GitHub API responded 502');
  });

  it('parses --record=file and rejects empty or missing values', () => {
    expect(parseArgs(['size', 'dir', '--record=rec.json', '--trend'])).toEqual({
      mode: 'size',
      value: 'dir',
      record: 'rec.json',
      trend: true,
    });
    expect(parseArgs(['size', 'dir', '--record='])).toBeNull();
    expect(parseArgs(['size', 'dir', '--record', '--trend'])).toBeNull();
  });

  it('falls back when the size record is corrupt or malformed', async () => {
    const record = path.join(dir, 'publish-record.json');
    await fs.writeFile(record, 'not json');
    expect(
      await main(['elapsed', '100', '--record', record, '--trend'], {
        out,
        now: 200,
        env: {},
      }),
    ).toBe(0);
    expect(lines.at(-1)).toContain('not recorded');
    lines.length = 0;
    await fs.writeFile(record, JSON.stringify({sizeBytes: 'bad', sizeLimit: 10}));
    expect(
      await main(['elapsed', '100', '--record', record, '--trend'], {
        out,
        now: 200,
        env: {},
      }),
    ).toBe(0);
    expect(lines.at(-1)).toContain('not recorded');
  });

  it('normalises recent deploy fallbacks and skips unusable runs', async () => {
    const calls: string[] = [];
    const fetchImpl = async (url: URL | RequestInfo) => {
      const href = String(url);
      calls.push(href);
      if (href.includes('/runs?')) {
        return response({
          workflow_runs: [
            {id: 1},
            {id: 2, run_number: 2, head_sha: 'bbbbbbb', html_url: 'https://example/runs/2'},
            {id: 3, run_number: 3, head_sha: 'ccccccc', html_url: 'https://example/runs/3'},
            {
              id: 4,
              run_number: 4,
              head_sha: 'ddddddd',
              html_url: 'https://example/runs/4',
              conclusion: 'success',
            },
          ],
        });
      }
      if (href.includes('/runs/1/jobs')) {
        return response({
          jobs: [
            {
              name: 'Deploy developer site to Pages',
              started_at: '2026-01-01T00:00:00Z',
              completed_at: '2026-01-01T00:00:30Z',
            },
          ],
        });
      }
      if (href.includes('/runs/2/jobs')) return response({});
      if (href.includes('/runs/3/jobs')) {
        return response({
          jobs: [
            {
              name: 'Deploy developer site to Pages',
              started_at: '2026-01-01T00:00:10Z',
              completed_at: '2026-01-01T00:00:00Z',
            },
          ],
        });
      }
      if (href.includes('/runs/4/jobs')) {
        return response({
          jobs: [
            {
              name: 'Deploy developer site to Pages',
              conclusion: null,
              started_at: '2026-01-01T00:00:00Z',
              completed_at: '2026-01-01T00:00:40Z',
            },
          ],
        });
      }
      throw new Error(`unexpected URL ${href}`);
    };
    const history = await recentDeploys({
      env: {
        GITHUB_TOKEN: 'test-token',
        GITHUB_REPOSITORY: 'lidonation/cardano-db-sync',
        GITHUB_WORKFLOW_REF:
          'lidonation/cardano-db-sync/.github/workflows/docs-site.yml@refs/heads/main',
        GITHUB_REF: 'refs/heads/feature/x',
      },
      fetchImpl: fetchImpl as typeof fetch,
    });
    expect(history).toEqual({
      runs: [
        {
          id: 1,
          number: 1,
          commit: '',
          url: 'https://github.com/lidonation/cardano-db-sync/actions/runs/1',
          result: 'unknown',
          seconds: 30,
        },
        {
          id: 4,
          number: 4,
          commit: 'ddddddd',
          url: 'https://example/runs/4',
          result: 'success',
          seconds: 40,
        },
      ],
    });
    expect(calls[0]).toContain(
      'https://api.github.com/repos/lidonation/cardano-db-sync/actions/workflows/docs-site.yml/runs?',
    );
    expect(calls[0]).toContain('branch=feature%2Fx');
  });

  it('defaults the workflow file, tolerates empty listings and string failures', async () => {
    expect(
      await recentDeploys({
        env: {GITHUB_TOKEN: 'test-token', GITHUB_REPOSITORY: 'lidonation/cardano-db-sync'},
        fetchImpl: (async () => response({})) as unknown as typeof fetch,
      }),
    ).toEqual({runs: []});
    expect(
      await recentDeploys({
        env: {GITHUB_TOKEN: 'test-token', GITHUB_REPOSITORY: 'lidonation/cardano-db-sync'},
        fetchImpl: (async () => {
          throw 'offline';
        }) as unknown as typeof fetch,
      }),
    ).toEqual({runs: [], reason: 'offline'});
  });

  it('stops after TREND_RUNS and renders trend edge cases', async () => {
    const fetched: string[] = [];
    const listing = Array.from({length: 6}, (_, index) => ({id: index + 1}));
    const history = await recentDeploys({
      env: {
        GITHUB_TOKEN: 'test-token',
        GITHUB_REPOSITORY: 'lidonation/cardano-db-sync',
        GITHUB_RUN_ID: '999',
      },
      fetchImpl: (async (url: URL | RequestInfo) => {
        const href = String(url);
        fetched.push(href);
        if (href.includes('/runs?')) return response({workflow_runs: listing});
        return response({
          jobs: [
            {
              name: 'Deploy developer site to Pages',
              conclusion: 'success',
              started_at: '2026-01-01T00:00:00Z',
              completed_at: '2026-01-01T00:01:00Z',
            },
          ],
        });
      }) as unknown as typeof fetch,
    });
    expect(history.runs).toHaveLength(5);
    expect(fetched.filter((href) => href.endsWith('/jobs?per_page=100'))).toHaveLength(5);

    const report = renderTrend({
      seconds: 100,
      timeLimit: 600,
      record: {sizeBytes: 2000, sizeLimit: 1000},
      env: {GITHUB_RUN_ID: '350'},
      history: {runs: [{number: 7, url: 'https://example/runs/7', seconds: 70, result: 'ok'}]},
    });
    expect(report).toContain('[this run (#350)](https://github.com//actions/runs/350)');
    expect(report).toContain('| — |');
    expect(report).toContain('over budget');
    expect(report).toContain('| [#7](https://example/runs/7) | — |');
    expect(
      renderTrend({
        seconds: 1,
        timeLimit: 600,
        record: null,
        env: {},
        history: {runs: []},
      }),
    ).toContain('_No earlier deploy runs found._');
  });
});

it('explains its usage on bad arguments', async () => {
  for (const args of [
    [],
    ['elapsed'],
    ['elapsed', 'soon'],
    ['size'],
    ['size', dir, '--record'],
    ['elapsed', '1', '--bogus'],
  ]) {
    expect(await main(args, {out})).toBe(2);
  }
  expect(lines.at(-1)).toMatch(/^usage:/);
});

it('runs as a command, setting the exit code', async () => {
  const now = String(Math.floor(Date.now() / 1000));
  expect(await runAsScript('../../scripts/check-publish.mjs', ['elapsed', now])).toBe(0);
});
