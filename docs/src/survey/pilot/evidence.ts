import type {TallyArtifact, TallyConfig} from '../../../scripts/survey/types';
import {resolveAggregate} from '../../survey-results/resolve';
import type {Aggregate} from '../../survey-results/types';
import {readRegistry} from '../manifest/lifecycle';
import {publicationManifest} from '../manifest/publication';
import type {SurveyRecord} from '../manifest/types';
import type {Question} from '../types';
import {requireProfileUrl} from './profile';
import type {
  BuiltPilotCandidate,
  PilotConfig,
  PilotOwner,
  PilotRecord,
  PilotScreenReaderEvidence,
  PilotSignOffEvidence,
} from './types';

const fail = (message: string): never => {
  throw new Error(`Pilot evidence: ${message}`);
};
const record = (value: unknown, label: string): Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    fail(`${label} must be an object`);
  return value as Record<string, unknown>;
};
const exactKeys = (
  value: Record<string, unknown>,
  label: string,
  required: readonly string[],
  optional: readonly string[] = [],
): void => {
  for (const key of Object.keys(value))
    if (!required.includes(key) && !optional.includes(key))
      fail(`${label} has unknown field ${key}`);
  for (const key of required) if (!Object.hasOwn(value, key)) fail(`${label} is missing ${key}`);
};
const text = (value: unknown, label: string, max: number): string => {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > max)
    fail(`${label} must be non-empty text up to ${max} characters`);
  return value as string;
};
const integer = (value: unknown, label: string, min = 0, max = Number.MAX_SAFE_INTEGER): number => {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max)
    fail(`${label} is outside its integer range`);
  return value as number;
};
const hex = (value: unknown, length: number, label: string): string => {
  if (typeof value !== 'string' || !new RegExp(`^[a-f0-9]{${length}}$`).test(value))
    fail(`${label} must be ${length} lowercase hex characters`);
  return value as string;
};
const isoDate = (value: unknown, label: string): string => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    fail(`${label} must be YYYY-MM-DD`);
  const date = new Date(`${value as string}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value)
    fail(`${label} must be a real calendar date`);
  return value as string;
};
const isoTimestamp = (value: unknown, label: string): string => {
  if (typeof value !== 'string') fail(`${label} must be an ISO timestamp`);
  const date = new Date(value as string);
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== value)
    fail(`${label} must be a canonical ISO timestamp`);
  return value as string;
};
const surveyReference = (value: unknown, label: string): string => {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}#(0|[1-9][0-9]{0,4})$/.test(value))
    fail(`${label} must be a lowercase preview txid#local-index reference`);
  const index = Number((value as string).split('#')[1]);
  if (index > 65535) fail(`${label} local index exceeds uint16`);
  return value as string;
};
const owner = (value: unknown, label: string): PilotOwner => {
  const o = record(value, label);
  exactKeys(o, label, ['type', 'hash']);
  if (o.type !== 'key' && o.type !== 'script') fail(`${label}.type must be key or script`);
  return {type: o.type as PilotOwner['type'], hash: hex(o.hash, 56, `${label}.hash`)};
};

function validateScreenReader(value: unknown): PilotScreenReaderEvidence {
  const s = record(value, 'screenReader');
  exactKeys(s, 'screenReader', [
    'reader',
    'version',
    'browser',
    'os',
    'operator',
    'testedAt',
    'buildCommit',
    'url',
    'completed',
    'submitted',
    'transaction',
  ]);
  if (s.reader !== 'VoiceOver' && s.reader !== 'NVDA')
    fail('screenReader.reader must be VoiceOver or NVDA');
  if (s.completed !== true) fail('screenReader.completed must be true');
  if (s.submitted !== true) fail('screenReader.submitted must be true');
  return {
    reader: s.reader as PilotScreenReaderEvidence['reader'],
    version: text(s.version, 'screenReader.version', 200),
    browser: text(s.browser, 'screenReader.browser', 200),
    os: text(s.os, 'screenReader.os', 200),
    operator: text(s.operator, 'screenReader.operator', 200),
    testedAt: isoDate(s.testedAt, 'screenReader.testedAt'),
    buildCommit: hex(s.buildCommit, 40, 'screenReader.buildCommit'),
    url: requireProfileUrl(s.url, 'preview', {
      label: 'Pilot evidence: screenReader.url',
      pathPrefixes: ['survey'],
    }),
    completed: true,
    submitted: true,
    transaction: hex(s.transaction, 64, 'screenReader.transaction'),
  };
}

function validateSignOff(value: unknown): PilotSignOffEvidence {
  const s = record(value, 'signOff');
  exactKeys(s, 'signOff', ['approvedBy', 'date', 'issueComment', 'whatTested', 'whatChanged']);
  if (!Array.isArray(s.approvedBy) || s.approvedBy.length === 0 || s.approvedBy.length > 20)
    fail('signOff.approvedBy must name at least one approver');
  const approvedBy = (s.approvedBy as unknown[]).map((name, index) =>
    text(name, `signOff.approvedBy[${index}]`, 200),
  );
  if (
    typeof s.issueComment !== 'string' ||
    !/^https:\/\/github\.com\/lidonation\/cardano-db-sync\/issues\/33#issuecomment-[1-9][0-9]*$/.test(
      s.issueComment,
    )
  )
    fail('signOff.issueComment must be a comment on lidonation/cardano-db-sync issue 33');
  return {
    approvedBy,
    date: isoDate(s.date, 'signOff.date'),
    issueComment: s.issueComment as string,
    whatTested: text(s.whatTested, 'signOff.whatTested', 4000),
    whatChanged: text(s.whatChanged, 'signOff.whatChanged', 4000),
  };
}

/** Structural and self-consistency checks for one reviewed pilot sign-off record. */
export function validatePilotRecord(value: unknown): PilotRecord {
  const pilot = record(value, 'record');
  exactKeys(pilot, 'record', [
    'network',
    'fingerprint',
    'definition',
    'response',
    'tally',
    'render',
    'screenReader',
    'signOff',
  ]);
  if (pilot.network !== 'preview') fail('network must be preview');

  const definition = record(pilot.definition, 'definition');
  exactKeys(definition, 'definition', ['surveyRef', 'definedEpoch', 'owner']);
  const surveyRef = surveyReference(definition.surveyRef, 'definition.surveyRef');
  const definedEpoch = integer(definition.definedEpoch, 'definition.definedEpoch', 0, 1999);
  const definitionOwner = owner(definition.owner, 'definition.owner');

  const response = record(pilot.response, 'response');
  exactKeys(response, 'response', ['transaction', 'responseIndex', 'credential']);
  const transaction = hex(response.transaction, 64, 'response.transaction');
  const responseIndex = integer(response.responseIndex, 'response.responseIndex', 0, 65535);
  const credential = hex(response.credential, 56, 'response.credential');
  if (transaction === surveyRef.slice(0, 64))
    fail('response.transaction must differ from the definition transaction');

  const tally = record(pilot.tally, 'tally');
  exactKeys(tally, 'tally', ['block', 'generatedAt']);
  const render = record(pilot.render, 'render');
  exactKeys(render, 'render', ['url']);
  const screenReader = validateScreenReader(pilot.screenReader);
  if (screenReader.transaction !== transaction)
    fail('screenReader.transaction must match the recorded response transaction');
  const signOff = validateSignOff(pilot.signOff);
  if (signOff.date < screenReader.testedAt)
    fail('signOff.date cannot precede the screen-reader pass');

  return {
    network: 'preview',
    fingerprint: hex(pilot.fingerprint, 64, 'fingerprint'),
    definition: {surveyRef, definedEpoch, owner: definitionOwner},
    response: {transaction, responseIndex, credential},
    tally: {
      block: hex(tally.block, 64, 'tally.block'),
      generatedAt: isoTimestamp(tally.generatedAt, 'tally.generatedAt'),
    },
    render: {
      url: requireProfileUrl(render.url, 'preview', {
        label: 'Pilot evidence: render.url',
        pathPrefixes: ['survey/results'],
      }),
    },
    screenReader,
    signOff,
  };
}

/** Validate the reviewed config file. Empty pilots means the gate is closed. */
export function readPilotConfig(value: unknown): PilotConfig {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Error('Pilot config: expected an object');
  const config = value as Record<string, unknown>;
  const keys = Object.keys(config);
  const allowed = new Set(['schemaVersion', 'pilots', '$comment', '$schema']);
  for (const key of keys)
    if (!allowed.has(key)) throw new Error(`Pilot config: unknown field ${key}`);
  if (!Object.hasOwn(config, 'schemaVersion') || !Object.hasOwn(config, 'pilots'))
    throw new Error('Pilot config: schemaVersion and pilots are required');
  if (config.schemaVersion !== 1) throw new Error('Pilot config: schemaVersion must be 1');
  if (!Array.isArray(config.pilots)) throw new Error('Pilot config: pilots must be an array');
  const pilots = config.pilots.map(validatePilotRecord);
  const fingerprints = new Set<string>();
  const refs = new Set<string>();
  for (const pilot of pilots) {
    if (fingerprints.has(pilot.fingerprint))
      throw new Error('Pilot config: duplicate signed-off fingerprint');
    if (refs.has(pilot.definition.surveyRef))
      throw new Error('Pilot config: duplicate signed-off survey reference');
    fingerprints.add(pilot.fingerprint);
    refs.add(pilot.definition.surveyRef);
  }
  return {schemaVersion: 1, pilots};
}

export interface PilotRunContext {
  readonly candidate: BuiltPilotCandidate;
  readonly registry: unknown;
  readonly tallyConfig: TallyConfig;
  readonly aggregate: TallyArtifact;
}

function questionOptionCount(question: Question): number | undefined {
  return 'options' in question ? question.options : undefined;
}

function compareRegisteredQuestions(
  registered: SurveyRecord,
  candidate: BuiltPilotCandidate,
): void {
  if (registered.questions.length !== candidate.questions.length)
    fail('registry question count does not match the candidate');
  candidate.questions.forEach((question, index) => {
    const expected = questionOptionCount(question);
    const actual = registered.questions[index].optionCount;
    if (expected !== actual)
      fail(`registry option count does not match candidate question ${index}`);
  });
}

/**
 * Verify a recorded preview pilot against the actual candidate, canonical preview
 * registry/tally configuration, generated tally artifact and dashboard resolution.
 */
export function verifyPilotRun(value: unknown, context: PilotRunContext): PilotRecord {
  const pilot = validatePilotRecord(value);
  const {candidate, tallyConfig, aggregate} = context;
  if (candidate.network !== 'preview') fail('pilot run verification requires a preview candidate');
  if (candidate.fingerprint !== pilot.fingerprint)
    fail('record fingerprint does not match the constructed preview candidate');
  if (
    candidate.owner.type !== pilot.definition.owner.type ||
    candidate.owner.hash !== pilot.definition.owner.hash
  )
    fail('record definition owner does not match the preview candidate');
  if (candidate.definedEpoch !== pilot.definition.definedEpoch)
    fail('record definedEpoch does not match the preview candidate');

  const registry = readRegistry(context.registry);
  const registered = registry.surveys.find(
    (survey) => survey.network === 'preview' && survey.surveyRef === pilot.definition.surveyRef,
  );
  if (!registered) return fail('preview definition is not registered in the canonical registry');
  if (registered.kind !== 'core') fail('preview pilot definition must be the core survey');
  if (registered.endEpoch !== 2000) fail('preview pilot definition must end at epoch 2000');
  if (registered.definedEpoch !== pilot.definition.definedEpoch)
    fail('registry definedEpoch does not match the pilot record');
  if (
    registered.owner.type !== pilot.definition.owner.type ||
    registered.owner.hash !== pilot.definition.owner.hash
  )
    fail('registry owner does not match the pilot record');
  if (registered.cancelledEpoch !== undefined) fail('cancelled preview definitions cannot pass');
  if (registry.current.preview !== registered.surveyRef)
    fail('registry.current.preview does not select the pilot definition');
  compareRegisteredQuestions(registered, candidate);

  if (typeof tallyConfig !== 'object' || tallyConfig === null)
    fail('tally configuration must be an object');
  if (tallyConfig.network !== 'preview') fail('tally configuration must target preview');
  if (
    !Array.isArray(tallyConfig.surveys) ||
    !tallyConfig.surveys.some(
      (entry) => entry.surveyRef === registered.surveyRef && entry.endEpoch === registered.endEpoch,
    )
  )
    fail('preview tally configuration does not include the pilot definition');

  if (typeof aggregate !== 'object' || aggregate === null) fail('tally artifact must be an object');
  if (aggregate.network !== 'preview') fail('tally artifact must target preview');
  if (!aggregate.tip || aggregate.tip.block !== pilot.tally.block)
    fail('tally block does not match the recorded preview tally');
  if (aggregate.generatedAt !== pilot.tally.generatedAt)
    fail('tally generatedAt does not match the recorded preview tally');
  if (!Array.isArray(aggregate.surveys) || !Array.isArray(aggregate.audit))
    fail('tally artifact must carry surveys and audit arrays');
  const surveys = aggregate.surveys;
  const matching = surveys.filter(
    (survey) =>
      typeof survey === 'object' &&
      survey !== null &&
      survey.surveyRef === registered.surveyRef &&
      survey.network === 'preview',
  );
  if (matching.length !== 1) fail('tally artifact must contain exactly one pilot survey');
  const survey = matching[0];
  if (
    survey.state !== 'interim' ||
    survey.interim !== true ||
    survey.tallyBasis !== 'response-time-only' ||
    survey.snapshotBasis !== 'response-time-only'
  )
    fail('pilot must render an interim response-time-only survey tally');
  if (survey.endEpoch !== 2000) fail('tally survey endEpoch must be 2000');
  if (survey.generatedAt !== pilot.tally.generatedAt)
    fail('tally survey generatedAt does not match the recorded preview tally');
  if (!Array.isArray(survey.questions) || survey.questions.length !== candidate.questions.length)
    fail('tally question count does not match the candidate');
  if (
    !survey.questions.every(
      (question, index) =>
        typeof question === 'object' && question !== null && question.question === index,
    )
  )
    fail('tally questions must cover the candidate in order');
  const participation = Array.isArray(survey.participation)
    ? survey.participation.find((entry) => entry && entry.role === 4)
    : undefined;
  if (!participation || !Number.isSafeInteger(participation.count) || participation.count < 1)
    fail('pilot tally must contain at least one counted Keyholder response');
  const audit = aggregate.audit;
  const counted = audit.filter(
    (row) =>
      row &&
      row.transaction === pilot.response.transaction &&
      row.responseIndex === pilot.response.responseIndex,
  );
  if (counted.length !== 1) fail('pilot response transaction/index is not uniquely audited');
  const responseRow = counted[0];
  if (
    responseRow.status !== 'counted' ||
    responseRow.reason !== 'valid' ||
    responseRow.surveyRef !== registered.surveyRef ||
    responseRow.role !== 4 ||
    responseRow.credential !== `0:${pilot.response.credential}`
  )
    fail('pilot response must be a counted Keyholder response to the pilot survey');

  const aggregateView: Aggregate = {
    surveyRef: survey.surveyRef,
    tallyBasis: 'response-time-only',
    interim: true,
    endEpoch: survey.endEpoch,
    questions: survey.questions,
    ...(survey.replacements ? {replacements: survey.replacements} : {}),
    freeText: survey.freeText,
    generatedAt: survey.generatedAt,
  };
  let resolved: ReturnType<typeof resolveAggregate>;
  try {
    const manifest = publicationManifest(registry, aggregateView, 'preview');
    resolved = resolveAggregate(manifest, aggregateView);
  } catch (error) {
    return fail(
      'dashboard render boundary rejected the preview artifact: ' +
        (error instanceof Error ? error.message : 'unknown error'),
    );
  }
  if (
    resolved.surveyRef !== registered.surveyRef ||
    resolved.interim !== true ||
    resolved.tallyBasis !== 'response-time-only' ||
    resolved.endEpoch !== 2000
  )
    fail('resolved dashboard artifact does not match the preview pilot');
  return pilot;
}

/**
 * B28/B39 gate: refuse any mainnet candidate without a matching reviewed, signed-off
 * preview pilot of the same frozen question set.
 */
export function assertPilotGate(
  configValue: unknown,
  candidate: BuiltPilotCandidate,
  registryValue: unknown,
): PilotRecord {
  if (candidate.network !== 'mainnet')
    throw new Error('Pilot gate: target candidate must be a mainnet definition');
  if (candidate.owner.type !== 'script')
    throw new Error('Pilot gate: mainnet core ownership must use a native script');
  const config = readPilotConfig(configValue);
  const pilot = config.pilots.find((record) => record.fingerprint === candidate.fingerprint);
  if (!pilot)
    throw new Error('Pilot gate: no signed-off preview pilot matches the frozen question set');
  const registry = readRegistry(registryValue);
  const preview = registry.surveys.find(
    (survey) => survey.network === 'preview' && survey.surveyRef === pilot.definition.surveyRef,
  );
  if (!preview)
    throw new Error('Pilot gate: signed-off preview definition is absent from the registry');
  if (preview.kind !== 'core' || preview.endEpoch !== 2000)
    throw new Error('Pilot gate: signed-off preview definition must be the epoch-2000 core');
  if (preview.cancelledEpoch !== undefined)
    throw new Error('Pilot gate: signed-off preview definition was cancelled');
  if (
    preview.definedEpoch !== pilot.definition.definedEpoch ||
    preview.owner.type !== pilot.definition.owner.type ||
    preview.owner.hash !== pilot.definition.owner.hash
  )
    throw new Error('Pilot gate: signed-off preview registry entry does not match its evidence');
  if (registry.current.preview !== preview.surveyRef)
    throw new Error('Pilot gate: signed-off preview definition is not the current preview core');
  try {
    compareRegisteredQuestions(preview, candidate);
  } catch (error) {
    throw new Error(
      'Pilot gate: preview registry questions do not match the mainnet candidate: ' +
        (error instanceof Error ? error.message : 'unknown error'),
    );
  }
  return pilot;
}
