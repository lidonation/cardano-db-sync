import {batchDefinitions, batchResponses, parseSurveyMetadata} from '../../src/survey/batch';
import {freeTextAnswer} from '../../src/survey/payload';
import {
  buildPilotCandidate,
  type BuiltPilotCandidate,
  type PilotCandidateInput,
} from '../../src/survey/pilot/candidate';
import type {PilotRecord} from '../../src/survey/pilot/types';
import {publicationManifest} from '../../src/survey/manifest/publication';
import {readRegistry} from '../../src/survey/manifest/lifecycle';
import type {SurveyRegistry} from '../../src/survey/manifest/types';
import {resolveAggregate} from '../../src/survey-results/resolve';
import type {Aggregate} from '../../src/survey-results/types';
import {tally, textApprovalId} from '../../scripts/survey/tally';
import type {ChainInput, TallyArtifact, TallyConfig, Transaction} from '../../scripts/survey/types';
import type {Anchor, Answer} from '../../src/survey/types';

/** Synthetic fixture only. It is never the approved core question set or preview evidence. */
export const OWNER_HASH = '11'.repeat(28);
export const RESPONDENT_HASH = '22'.repeat(28);
export const SCRIPT_HASH = 'ab'.repeat(28);
export const DEFINITION_TX = '01'.repeat(32);
export const RESPONSE_TX = '02'.repeat(32);
export const SURVEY_REF = `${DEFINITION_TX}#0`;
export const TALLY_BLOCK = '90'.repeat(32);
export const GENERATED_AT = '2026-12-20T12:00:00.000Z';
export const FREE_TEXT = 'Synthetic fixture answer';
export const PREVIEW_PRESENTATION_URI =
  'https://lidonation.github.io/cardano-db-sync/survey/rehearsal-presentation.json';
export const MAINNET_PRESENTATION_URI =
  'https://dbsync.cardano.intersectmbo.org/survey/presentation.json';

export function candidateInput(): PilotCandidateInput {
  return {
    network: 'preview',
    owner: {type: 'key', hash: OWNER_HASH},
    currentEpoch: 500,
    endEpoch: 2000,
    presentationUri: PREVIEW_PRESENTATION_URI,
    presentation: {
      specVersion: 5,
      kind: 'cardano-survey-presentation',
      title: 'Synthetic rehearsal candidate — not the approved core set',
      description: 'Test-only presentation used to prove the pilot harness contracts.',
      questions: [
        {prompt: 'Choose one', options: ['Alpha', 'Beta']},
        {prompt: 'Select any', options: ['One', 'Two', 'Three']},
        {prompt: 'Rank the options', options: ['First', 'Second', 'Third']},
        {prompt: 'Numeric range'},
        {prompt: 'Allocate points', options: ['A', 'B']},
        {prompt: 'Rate both', options: ['X', 'Y'], ratingLabels: ['Low', 'High']},
        {prompt: 'Free text'},
        {prompt: 'Schema stage_two'},
        {prompt: 'Schema stage_four'},
      ],
    },
    questions: [
      {tag: 1, options: 2, required: true},
      {tag: 2, options: 3, min: 1, max: 2},
      {tag: 3, options: 3, min: 1, max: 3},
      {tag: 4, range: [0, 9999]},
      {tag: 5, options: 2, budget: 10},
      {tag: 6, options: 2, scale: 2, requireAll: true},
      {tag: 0},
      {tag: 4, range: [0, 9999]},
      {tag: 4, range: [0, 9999]},
    ],
  };
}

export function mainnetCandidateInput(): PilotCandidateInput {
  return {
    ...candidateInput(),
    network: 'mainnet',
    owner: {type: 'script', hash: SCRIPT_HASH},
    currentEpoch: 600,
    presentationUri: MAINNET_PRESENTATION_URI,
  };
}

const ANSWERS: Answer[] = [
  [1, 0, 0],
  [2, 1, [0, 2]],
  [3, 2, [2, 0, 1]],
  [4, 3, 42],
  [
    5,
    4,
    [
      [0, 3],
      [1, 7],
    ],
  ],
  [
    6,
    5,
    [
      [0, 1],
      [1, 0],
    ],
  ],
  freeTextAnswer(6, FREE_TEXT),
  [4, 7, 123],
  [4, 8, 4],
];

const BUDGET = {maxTxBytes: 16384, reservedTxBytes: 2048};

export interface PilotFixture {
  readonly candidate: BuiltPilotCandidate;
  readonly definitionTransaction: Transaction;
  readonly responseTransaction: Transaction;
  readonly chainInput: ChainInput;
  readonly tallyConfig: TallyConfig;
  readonly aggregate: TallyArtifact;
  readonly registry: SurveyRegistry;
  readonly aggregateView: Aggregate;
  readonly manifest: ReturnType<typeof publicationManifest>;
  readonly resolved: ReturnType<typeof resolveAggregate>;
  readonly record: PilotRecord;
}

export function buildPilotFixture(): PilotFixture {
  const candidate = buildPilotCandidate(candidateInput());
  const definitionBatch = batchDefinitions([candidate.definition], BUDGET)[0];
  if (
    Buffer.from(definitionBatch.cbor).toString('hex') !==
    Buffer.from(candidate.definitionMetadataCbor).toString('hex')
  )
    throw new Error('Fixture definition metadata differs from the candidate construction');
  const parsedDefinition = parseSurveyMetadata(definitionBatch.cbor);
  if (parsedDefinition.operation !== 0 || parsedDefinition.entries.length !== 1)
    throw new Error('Fixture definition metadata is not one CIP-179 definition');
  const responseBatch = batchResponses(
    [
      {
        definition: candidate.definition,
        currentEpoch: 501,
        surveyRef: [Buffer.from(DEFINITION_TX, 'hex'), 0],
        credential: [0, Buffer.from(RESPONDENT_HASH, 'hex')],
        answers: ANSWERS,
      },
    ],
    BUDGET,
  )[0];
  const parsedResponse = parseSurveyMetadata(
    responseBatch.cbor,
    ([txid, index]) =>
      Buffer.from(txid).toString('hex') === DEFINITION_TX && index === 0
        ? candidate.definition
        : undefined,
    501,
  );
  if (parsedResponse.operation !== 1 || parsedResponse.entries.length !== 1)
    throw new Error('Fixture response metadata is not one CIP-179 response');

  const definitionTransaction: Transaction = {
    id: DEFINITION_TX,
    slot: 500 * 86400 + 100,
    index: 0,
    epoch: 500,
    metadata: definitionBatch.cbor,
    requiredSigners: [OWNER_HASH],
    paymentKeys: [OWNER_HASH],
    scripts: {},
    invalidBefore: null,
    invalidHereafter: null,
  };
  const responseTransaction: Transaction = {
    id: RESPONSE_TX,
    slot: 501 * 86400 + 100,
    index: 0,
    epoch: 501,
    metadata: responseBatch.cbor,
    requiredSigners: [RESPONDENT_HASH],
    paymentKeys: [RESPONDENT_HASH],
    scripts: {},
    invalidBefore: null,
    invalidHereafter: null,
  };
  const chainInput: ChainInput = {
    network: 'preview',
    epoch: 501,
    slot: 501 * 86400 + 1000,
    block: TALLY_BLOCK,
    generatedAt: GENERATED_AT,
    transactions: [definitionTransaction, responseTransaction],
    presentations: {[candidate.presentationHash]: candidate.presentationBytes},
  };
  const tallyConfig: TallyConfig = {
    network: 'preview',
    surveys: [{surveyRef: SURVEY_REF, endEpoch: 2000}],
    approvedText: [textApprovalId('preview', RESPONSE_TX, 0, 6, FREE_TEXT)],
  };
  const aggregate = tally(chainInput, tallyConfig);
  const registry = readRegistry({
    schemaVersion: 1,
    current: {preview: SURVEY_REF, mainnet: null},
    surveys: [
      {
        surveyRef: SURVEY_REF,
        network: 'preview',
        kind: 'core',
        owner: {type: candidate.owner.type, hash: candidate.owner.hash},
        definedEpoch: candidate.definedEpoch,
        endEpoch: 2000,
        questions: candidate.questions.map((question) =>
          'options' in question ? {optionCount: question.options} : {},
        ),
        subsumes: [],
      },
    ],
  });
  const survey = aggregate.surveys[0];
  if (!survey) throw new Error('Fixture tally has no survey');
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
  const manifest = publicationManifest(registry, aggregateView, 'preview');
  const resolved = resolveAggregate(manifest, aggregateView);
  const record: PilotRecord = {
    network: 'preview',
    fingerprint: candidate.fingerprint,
    definition: {
      surveyRef: SURVEY_REF,
      definedEpoch: candidate.definedEpoch,
      owner: {type: candidate.owner.type, hash: candidate.owner.hash},
    },
    response: {
      transaction: RESPONSE_TX,
      responseIndex: 0,
      credential: RESPONDENT_HASH,
    },
    tally: {block: TALLY_BLOCK, generatedAt: GENERATED_AT},
    render: {url: 'https://lidonation.github.io/cardano-db-sync/survey/results'},
    screenReader: {
      reader: 'VoiceOver',
      version: 'Synthetic fixture version',
      browser: 'Synthetic fixture browser',
      os: 'Synthetic fixture OS',
      operator: 'Synthetic fixture — not a human pass',
      testedAt: '2026-12-20',
      buildCommit: 'aa'.repeat(20),
      url: 'https://lidonation.github.io/cardano-db-sync/survey',
      completed: true,
      submitted: true,
      transaction: RESPONSE_TX,
    },
    signOff: {
      approvedBy: ['Synthetic fixture — not a human approver'],
      date: '2026-12-20',
      issueComment: 'https://github.com/lidonation/cardano-db-sync/issues/33#issuecomment-1',
      whatTested: 'Synthetic fixture rehearsal only; not live preview evidence.',
      whatChanged: 'No canonical data was changed.',
    },
  };
  return {
    candidate,
    definitionTransaction,
    responseTransaction,
    chainInput,
    tallyConfig,
    aggregate,
    registry,
    aggregateView,
    manifest,
    resolved,
    record,
  };
}

export function previewAnchorUri(anchor: Anchor): string {
  return Array.isArray(anchor[0]) ? anchor[0].join('') : anchor[0];
}
