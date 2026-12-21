/** B28 preview-pilot harness: construct candidates, verify evidence and enforce the B39 gate. */
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {buildPilotCandidate} from '../../src/survey/pilot/candidate';
import {assertPilotGate, readPilotConfig, verifyPilotRun} from '../../src/survey/pilot/evidence';
import type {BuiltPilotCandidate} from '../../src/survey/pilot/types';
import {configuration} from './run';
import type {TallyArtifact} from './types';

const USAGE = `Usage:
  survey:pilot candidate <input.json> <output-dir> [--pilot-config <path>] [--registry <path>]
  survey:pilot verify-run <candidate-input.json> <record.json> [--registry <path>] [--tally-config <path>] [--aggregate <path>]
  survey:pilot gate <mainnet-candidate-input.json> [--pilot-config <path>] [--registry <path>]
  survey:pilot check-config [pilot-config.json]`;

const DEFAULT_REGISTRY = 'src/survey/manifest/registry.json';
const DEFAULT_TALLY_CONFIG = 'config/survey-tally.json';
const DEFAULT_PILOT_CONFIG = 'config/survey-pilot.json';
const DEFAULT_PREVIEW_AGGREGATE = 'generated/survey-preview/aggregate.json';

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function readJson(file: string): Promise<unknown> {
  const text = await readFile(file, 'utf8');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${file} is not valid JSON`);
  }
}

function resolvePath(cwd: string, value: string): string {
  return path.isAbsolute(value) ? value : path.resolve(cwd, value);
}

function parseArgs(argv: string[]): {
  positional: string[];
  flags: Record<string, string>;
} {
  const positional: string[] = [];
  const flags: Record<string, string> = {};
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (!arg.startsWith('--')) {
      positional.push(arg);
      continue;
    }
    const name = arg.slice(2);
    if (!name) throw new Error('Invalid empty option');
    const value = argv[index + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`Missing value for ${arg}`);
    flags[name] = value;
    index++;
  }
  return {positional, flags};
}

function acceptFlags(flags: Record<string, string>, allowed: readonly string[]): void {
  for (const name of Object.keys(flags))
    if (!allowed.includes(name)) throw new Error(`Unknown option --${name}`);
}

function previewTallyConfiguration(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid tally configuration file');
  return configuration((value as Record<string, unknown>).preview, 'preview');
}

export interface ConstructedCandidateManifest {
  readonly $comment: string;
  readonly network: 'preview' | 'mainnet';
  readonly owner: {readonly type: 'key' | 'script'; readonly hash: string};
  readonly definedEpoch: number;
  readonly endEpoch: 2000;
  readonly fingerprint: string;
  readonly presentationUri: string;
  readonly presentationHash: string;
  readonly questionCount: number;
  readonly files: {
    readonly presentation: 'presentation.json';
    readonly definitionMetadataCbor: 'definition-metadata.cbor';
  };
}

export interface PilotGateInputs {
  readonly pilotConfig: unknown;
  readonly registry: unknown;
}

/** Write local construction artifacts. Mainnet output requires a passing B39 gate first. */
export async function writePilotCandidate(
  candidate: BuiltPilotCandidate,
  destination: string,
  gate?: PilotGateInputs,
): Promise<ConstructedCandidateManifest> {
  if (candidate.network === 'mainnet') {
    if (!gate)
      throw new Error('Pilot gate: mainnet candidate construction requires sign-off evidence');
    assertPilotGate(gate.pilotConfig, candidate, gate.registry);
  }
  await mkdir(destination, {recursive: true});
  const manifest: ConstructedCandidateManifest = {
    $comment:
      'Local pilot construction artifacts only. Publish presentation.json byte-identically at presentationUri before signing, and never copy candidates into canonical registry/config without human sign-off.',
    network: candidate.network,
    owner: candidate.owner,
    definedEpoch: candidate.definedEpoch,
    endEpoch: 2000,
    fingerprint: candidate.fingerprint,
    presentationUri: candidate.presentationUri,
    presentationHash: candidate.presentationHash,
    questionCount: candidate.questions.length,
    files: {
      presentation: 'presentation.json',
      definitionMetadataCbor: 'definition-metadata.cbor',
    },
  };
  await Promise.all([
    writeFile(path.join(destination, manifest.files.presentation), candidate.presentationBytes),
    writeFile(
      path.join(destination, manifest.files.definitionMetadataCbor),
      candidate.definitionMetadataCbor,
    ),
    writeFile(
      path.join(destination, 'candidate-manifest.json'),
      JSON.stringify(manifest, null, 2) + '\n',
    ),
  ]);
  return manifest;
}

/** Construct a candidate into a local untracked directory; canonical data is never modified. */
export async function constructCandidate(
  input: unknown,
  destination: string,
  gate?: PilotGateInputs,
): Promise<ConstructedCandidateManifest> {
  return writePilotCandidate(buildPilotCandidate(input), destination, gate);
}

async function verifyRun(
  inputFile: string,
  recordFile: string,
  flags: Record<string, string>,
  cwd: string,
) {
  acceptFlags(flags, ['registry', 'tally-config', 'aggregate']);
  const candidate = buildPilotCandidate(await readJson(resolvePath(cwd, inputFile)));
  const record = await readJson(resolvePath(cwd, recordFile));
  const registry = await readJson(resolvePath(cwd, flags.registry ?? DEFAULT_REGISTRY));
  const tallyConfig = previewTallyConfiguration(
    await readJson(resolvePath(cwd, flags['tally-config'] ?? DEFAULT_TALLY_CONFIG)),
  );
  const aggregate = (await readJson(
    resolvePath(cwd, flags.aggregate ?? DEFAULT_PREVIEW_AGGREGATE),
  )) as TallyArtifact;
  return verifyPilotRun(record, {candidate, registry, tallyConfig, aggregate});
}

async function gate(inputFile: string, flags: Record<string, string>, cwd: string) {
  acceptFlags(flags, ['pilot-config', 'registry']);
  const candidate = buildPilotCandidate(await readJson(resolvePath(cwd, inputFile)));
  const config = await readJson(resolvePath(cwd, flags['pilot-config'] ?? DEFAULT_PILOT_CONFIG));
  const registry = await readJson(resolvePath(cwd, flags.registry ?? DEFAULT_REGISTRY));
  return assertPilotGate(config, candidate, registry);
}

async function checkConfig(configFile: string, cwd: string) {
  return readPilotConfig(await readJson(resolvePath(cwd, configFile)));
}

export async function main(
  argv: string[],
  cwd = process.cwd(),
  out: Pick<Console, 'log' | 'error'> = console,
): Promise<number> {
  const [command, ...rest] = argv;
  if (!command) {
    out.error(USAGE);
    return 1;
  }
  try {
    const {positional, flags} = parseArgs(rest);
    switch (command) {
      case 'candidate': {
        acceptFlags(flags, ['pilot-config', 'registry']);
        if (positional.length !== 2) throw new Error(USAGE);
        const input = await readJson(resolvePath(cwd, positional[0]));
        const candidate = buildPilotCandidate(input);
        const gate: PilotGateInputs | undefined =
          candidate.network === 'mainnet'
            ? {
                pilotConfig: await readJson(
                  resolvePath(cwd, flags['pilot-config'] ?? DEFAULT_PILOT_CONFIG),
                ),
                registry: await readJson(resolvePath(cwd, flags.registry ?? DEFAULT_REGISTRY)),
              }
            : undefined;
        const manifest = await writePilotCandidate(
          candidate,
          resolvePath(cwd, positional[1]),
          gate,
        );
        out.log(
          `Pilot candidate constructed: ${manifest.network} fingerprint ${manifest.fingerprint}`,
        );
        return 0;
      }
      case 'verify-run': {
        if (positional.length !== 2) throw new Error(USAGE);
        const record = await verifyRun(positional[0], positional[1], flags, cwd);
        out.log(`Pilot run verified: ${record.fingerprint} (${record.definition.surveyRef})`);
        return 0;
      }
      case 'gate': {
        if (positional.length !== 1) throw new Error(USAGE);
        const record = await gate(positional[0], flags, cwd);
        out.log(`Pilot gate passed: ${record.fingerprint} (${record.definition.surveyRef})`);
        return 0;
      }
      case 'check-config': {
        acceptFlags(flags, []);
        if (positional.length > 1) throw new Error(USAGE);
        const config = await checkConfig(positional[0] ?? DEFAULT_PILOT_CONFIG, cwd);
        out.log(
          config.pilots.length
            ? `Pilot config valid: ${config.pilots.length} signed-off preview pilot(s)`
            : 'Pilot config valid: gate closed, no signed-off preview pilot',
        );
        return 0;
      }
      default:
        throw new Error(`Unknown command: ${command}\n${USAGE}`);
    }
  } catch (error) {
    out.error(errorText(error));
    return 1;
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).then(
    (code) => {
      if (code) process.exitCode = code;
    },
    () => {
      process.exitCode = 1;
    },
  );
}
