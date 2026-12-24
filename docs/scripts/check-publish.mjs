#!/usr/bin/env node
/**
 * Publish gate — what the deploy job ships fits GitHub Pages (BLD-1).
 *
 * GitHub Pages refuses a published site over 1 GB and times a deployment out at 10 minutes. Both
 * are asserted by the deploy job, not hoped for:
 *
 *   size <dir>         before upload: the published tree's total bytes against the 1 GB limit;
 *   elapsed <seconds>  after the deploy: wall-clock time since the job started (Unix seconds)
 *                      against the 10-minute limit.
 *
 * Each reports its measurement, so every deploy records how close it came. With `--record <file>`
 * the size step leaves its measurement for the elapsed step; with `--trend` the elapsed step also
 * appends the current run and recent deploys to the job summary through the GitHub Actions API.
 * The trend is reporting only: a missing token, offline machine or API failure never changes the
 * gate's exit code.
 */
import {mkdir, readFile, stat, writeFile} from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

import {walk} from './lib/build-output.mjs';

/** GitHub Pages' published-site limit, in bytes. */
export const SIZE_LIMIT = 1_000_000_000;

/** GitHub Pages' deployment timeout, in seconds. */
export const TIME_LIMIT = 600;

/** How many earlier deploys the job-summary trend lists. */
export const TREND_RUNS = 5;

/** How long the whole best-effort trend lookup may take, in milliseconds. */
const TREND_DEADLINE = 20_000;

const USAGE =
  'usage: check-publish.mjs size <dir> | elapsed <started-unix-seconds> [--record <file>] [--trend]';

const CLOCK_STEP = 'Start the deploy clock (BLD-1)';
const ELAPSED_STEP = 'Deploy finished inside the Pages timeout (BLD-1)';

/** Total size in bytes of every file under `dir`. */
export async function treeSize(dir) {
  let total = 0;
  for await (const file of walk(dir)) {
    total += (await stat(file)).size;
  }
  return total;
}

const mb = (bytes) => `${(bytes / 1_000_000).toFixed(1)} MB`;
const pct = (used, limit) => `${((100 * used) / limit).toFixed(1)}%`;

/** @typedef {import('./lib/build-output.mjs').Reporter} Reporter */

/** Split the CLI arguments into the gate mode and the optional reporting flags. */
export function parseArgs(args) {
  const positional = [];
  let record = null;
  let trend = false;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--trend') {
      trend = true;
    } else if (arg === '--record') {
      const value = args[i + 1];
      if (!value || value.startsWith('--')) return null;
      record = value;
      i += 1;
    } else if (arg.startsWith('--record=')) {
      const value = arg.slice('--record='.length);
      if (!value) return null;
      record = value;
    } else if (arg.startsWith('--')) {
      return null;
    } else {
      positional.push(arg);
    }
  }
  if (positional.length !== 2) return null;
  return {mode: positional[0], value: positional[1], record, trend};
}

async function writeRecord(file, record) {
  await mkdir(path.dirname(file), {recursive: true});
  await writeFile(file, `${JSON.stringify(record)}\n`, 'utf8');
}

async function readRecord(file) {
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8'));
    if (
      typeof parsed?.sizeBytes !== 'number' ||
      !Number.isFinite(parsed.sizeBytes) ||
      typeof parsed?.sizeLimit !== 'number' ||
      !Number.isFinite(parsed.sizeLimit)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/** The workflow file named in the Actions API path, from the environment GitHub provides. */
function workflowFile(env) {
  const ref = env.GITHUB_WORKFLOW_REF?.split('@')[0];
  if (ref) return path.posix.basename(ref);
  return 'docs-site.yml';
}

/**
 * The deploy job that ran in a run's jobs response, identified by the BLD-1 step it always carries.
 * A run whose gate failed still lists its deploy jobs, as skipped: those deployed nothing.
 */
export function deployJob(jobs) {
  if (!Array.isArray(jobs)) return null;
  const ran = jobs.filter((job) => job?.conclusion !== 'skipped');
  return (
    ran.find(
      (job) => Array.isArray(job?.steps) && job.steps.some((step) => step?.name === ELAPSED_STEP),
    ) ??
    ran.find((job) => /^Deploy .+ site to Pages$/.test(job?.name ?? '')) ??
    null
  );
}

/** Seconds between the BLD-1 clock step and the BLD-1 elapsed step, or the job bounds. */
export function deploySeconds(job) {
  const steps = Array.isArray(job?.steps) ? job.steps : [];
  const clock = steps.find((step) => step?.name === CLOCK_STEP);
  const elapsed = steps.find((step) => step?.name === ELAPSED_STEP);
  const from = clock?.started_at ?? job?.started_at;
  const to = elapsed?.completed_at ?? job?.completed_at;
  if (!from || !to) return null;
  const milliseconds = Date.parse(to) - Date.parse(from);
  if (!Number.isFinite(milliseconds) || milliseconds < 0) return null;
  return Math.round(milliseconds / 1000);
}

async function githubJson(url, token, fetchImpl, signal) {
  const response = await fetchImpl(url, {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'cardano-db-sync-check-publish',
    },
    signal,
  });
  if (!response.ok) {
    throw new Error(`GitHub API responded ${response.status}`);
  }
  return response.json();
}

/**
 * Recent deploy runs on the same branch, newest first. Best-effort: returns a reason instead of
 * throwing when the Actions API cannot be reached, with whatever runs it had read by then.
 */
export async function recentDeploys({env = process.env, fetchImpl = globalThis.fetch} = {}) {
  const token = env.GITHUB_TOKEN;
  const repository = env.GITHUB_REPOSITORY;
  if (!token || !repository || typeof fetchImpl !== 'function') {
    return {runs: [], reason: 'offline or no GitHub Actions token in the environment'};
  }
  const base = (env.GITHUB_API_URL || 'https://api.github.com').replace(/\/+$/, '');
  const workflow = encodeURIComponent(workflowFile(env));
  const branch = env.GITHUB_REF_NAME || env.GITHUB_REF?.replace(/^refs\/heads\//, '');
  const currentRun = Number(env.GITHUB_RUN_ID);
  const params = new globalThis.URLSearchParams({per_page: '15', status: 'completed'});
  if (branch) params.set('branch', branch);
  const signal = globalThis.AbortSignal.timeout(TREND_DEADLINE);
  const runs = [];
  try {
    const listing = await githubJson(
      `${base}/repos/${repository}/actions/workflows/${workflow}/runs?${params}`,
      token,
      fetchImpl,
      signal,
    );
    const candidates = (listing.workflow_runs ?? []).filter(
      (run) => Number(run?.id) !== currentRun,
    );
    for (const run of candidates) {
      if (runs.length >= TREND_RUNS) break;
      const jobs = await githubJson(
        `${base}/repos/${repository}/actions/runs/${run.id}/jobs?per_page=100`,
        token,
        fetchImpl,
        signal,
      );
      const job = deployJob(jobs.jobs ?? []);
      const seconds = deploySeconds(job);
      if (!job || seconds === null) continue;
      runs.push({
        id: run.id,
        number: run.run_number ?? run.id,
        commit: String(run.head_sha ?? '').slice(0, 7),
        url:
          run.html_url ??
          `${env.GITHUB_SERVER_URL ?? 'https://github.com'}/${repository}/actions/runs/${run.id}`,
        result: job.conclusion ?? run.conclusion ?? 'unknown',
        seconds,
      });
    }
    return {runs};
  } catch (error) {
    return {
      runs,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}

/** Markdown trend table appended to the job summary after the elapsed gate. */
export function renderTrend({seconds, timeLimit, record, env = process.env, history}) {
  const runNumber = env.GITHUB_RUN_NUMBER ?? env.GITHUB_RUN_ID;
  const runLabel = env.GITHUB_RUN_ID
    ? `[this run${runNumber ? ` (#${runNumber})` : ''}](${env.GITHUB_SERVER_URL ?? 'https://github.com'}/${env.GITHUB_REPOSITORY ?? ''}/actions/runs/${env.GITHUB_RUN_ID})`
    : 'this run';
  const commit = String(env.GITHUB_SHA ?? '').slice(0, 7) || '—';
  const sizeCell = record
    ? `${mb(record.sizeBytes)} / ${mb(record.sizeLimit)} (${pct(record.sizeBytes, record.sizeLimit)})`
    : 'not recorded';
  const over = seconds > timeLimit || (record && record.sizeBytes > record.sizeLimit);
  const lines = [
    '',
    '### Deploy budget trend (BLD-1)',
    '',
    '| Run | Commit | Deploy | Published tree | Result |',
    '| --- | --- | --- | --- | --- |',
    `| ${runLabel} | ${commit} | ${seconds}s / ${timeLimit}s (${pct(seconds, timeLimit)}) | ${sizeCell} | ${over ? 'over budget' : 'pass'} |`,
  ];
  for (const run of history.runs ?? []) {
    const label = `[#${run.number}](${run.url})`;
    lines.push(
      `| ${label} | ${run.commit || '—'} | ${run.seconds}s / ${timeLimit}s (${pct(run.seconds, timeLimit)}) | — | ${run.result} |`,
    );
  }
  if (history.reason) {
    const state = (history.runs ?? []).length > 0 ? 'incomplete' : 'unavailable';
    lines.push('', `_Recent deploy history ${state}: ${history.reason.replace(/\|/g, '\\|')}_`);
  } else if ((history.runs ?? []).length === 0) {
    lines.push('', '_No earlier deploy runs found._');
  }
  return lines.join('\n');
}

/**
 * @param {string[]} args `size <dir>` or `elapsed <started-unix-seconds>`, with optional
 *   `--record <file>` and `--trend`.
 * @param {{
 *   out?: Reporter,
 *   now?: number,
 *   limits?: {size: number, time: number},
 *   env?: NodeJS.ProcessEnv,
 *   fetch?: typeof fetch,
 * }} [options]
 * @returns {Promise<number>} 0 within the limit, 1 over it, 2 on bad arguments.
 */
export async function main(
  args,
  {
    out = /** @type {Reporter} */ (console),
    now = Date.now() / 1000,
    limits = {size: SIZE_LIMIT, time: TIME_LIMIT},
    env = process.env,
    fetch: fetchImpl = globalThis.fetch,
  } = {},
) {
  const parsed = parseArgs(args);
  if (!parsed) {
    out.error(USAGE);
    return 2;
  }
  const {mode, value, record: recordPath, trend} = parsed;
  if (mode === 'size') {
    let bytes;
    try {
      bytes = await treeSize(value);
    } catch (error) {
      out.error(
        `check:publish - cannot measure ${value}: ${error instanceof Error ? error.message : error}`,
      );
      return 2;
    }
    if (recordPath) {
      try {
        await writeRecord(recordPath, {
          sizeBytes: bytes,
          sizeLimit: limits.size,
          recordedAt: new Date(now * 1000).toISOString(),
        });
      } catch (error) {
        out.error(
          `check:publish - could not write size record: ${error instanceof Error ? error.message : error}`,
        );
      }
    }
    const line = `published tree ${mb(bytes)} of ${mb(limits.size)} (${pct(bytes, limits.size)})`;
    if (bytes > limits.size) {
      out.error(`check:publish - over the Pages limit: ${line} (BLD-1)`);
      return 1;
    }
    out.log(`check:publish - ${line} (BLD-1)`);
    return 0;
  }
  if (mode === 'elapsed' && /^\d+$/.test(value ?? '')) {
    const seconds = Math.round(now - Number(value));
    const line = `deploy took ${seconds}s of ${limits.time}s`;
    const status = seconds > limits.time ? 1 : 0;
    if (status === 1) {
      out.error(`check:publish - over the Pages deploy timeout: ${line} (BLD-1)`);
    } else {
      out.log(`check:publish - ${line} (BLD-1)`);
    }
    if (trend) {
      const record = recordPath ? await readRecord(recordPath) : null;
      const history = await recentDeploys({env, fetchImpl});
      out.log(
        renderTrend({
          seconds,
          timeLimit: limits.time,
          record,
          env,
          history,
        }),
      );
    }
    return status;
  }
  out.error(USAGE);
  return 2;
}

if (process.argv[1] === import.meta.filename) {
  process.exitCode = await main(process.argv.slice(2));
}
