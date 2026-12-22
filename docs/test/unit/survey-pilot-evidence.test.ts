import {readFileSync} from 'node:fs';
import path from 'node:path';
import {describe, expect, it} from 'vitest';
import {buildPilotCandidate} from '../../src/survey/pilot/candidate';
import {
  assertPilotGate,
  readPilotConfig,
  validatePilotRecord,
  verifyPilotRun,
} from '../../src/survey/pilot/evidence';
import {readRegistry} from '../../src/survey/manifest/lifecycle';
import {tally} from '../../scripts/survey/tally';
import {
  buildPilotFixture,
  candidateInput,
  DEFINITION_TX,
  GENERATED_AT,
  mainnetCandidateInput,
  SURVEY_REF,
  type PilotFixture,
} from './survey-pilot-fixture';

interface MutableOwner {
  type: string;
  hash: string;
}

interface MutableRecord {
  network: string;
  fingerprint?: string;
  definition: {surveyRef: string; definedEpoch: number; owner: MutableOwner; extra?: unknown};
  response: {transaction: string; responseIndex: number; credential: string; extra?: unknown};
  tally: {block: string; generatedAt: string; extra?: unknown};
  render: {url: string; extra?: unknown};
  screenReader: {
    reader: string;
    version: string;
    browser: string;
    os: string;
    operator: string;
    testedAt: string;
    buildCommit: string;
    url: string;
    completed: boolean;
    submitted: boolean;
    transaction: string;
    extra?: unknown;
  };
  signOff: {
    approvedBy: string[];
    date: string;
    issueComment: string;
    whatTested: string;
    whatChanged: string;
    extra?: unknown;
  };
  extra?: unknown;
}

interface MutableSurvey {
  surveyRef: string;
  network: string;
  kind: string;
  owner: MutableOwner;
  definedEpoch: number;
  endEpoch: number;
  cancelledEpoch?: number;
  questions: {optionCount?: number}[];
  evolvesFrom?: string;
  subsumes: unknown[];
}

interface MutableRegistry {
  schemaVersion: number;
  current: {preview: string | null; mainnet: string | null};
  surveys: MutableSurvey[];
}

interface MutableSurveyTally {
  surveyRef: string;
  network: string;
  state: string;
  interim: boolean;
  tallyBasis: string;
  snapshotBasis: string;
  endEpoch: number;
  definitionHash?: string;
  generatedAt: string;
  participation: {role: number; count: number}[];
  questions: {
    question: number;
    options: {option: number; label: string; count: number}[];
  }[];
}

interface MutableAuditRow {
  transaction: string;
  responseIndex: number;
  surveyRef: string | null;
  role: number | null;
  credential: string | null;
  status: string;
  reason: string;
}

interface MutableAggregate {
  network: string;
  generatedAt: string;
  tip: {epoch: number; slot: number; block: string} | null;
  surveys: (MutableSurveyTally | Record<string, unknown>)[];
  audit: (MutableAuditRow | Record<string, unknown>)[];
}

function mutableRecord(fixture: PilotFixture): MutableRecord {
  return structuredClone(fixture.record) as unknown as MutableRecord;
}

function mutatedRecord(mutate: (record: MutableRecord) => void): MutableRecord {
  const record = mutableRecord(buildPilotFixture());
  mutate(record);
  return record;
}

describe('B28/B39 pilot evidence and sign-off validation', () => {
  it('accepts the complete synthetic rehearsal and returns the normalized record', () => {
    const fixture = buildPilotFixture();
    expect(validatePilotRecord(fixture.record)).toEqual(fixture.record);
    expect(
      verifyPilotRun(fixture.record, {
        candidate: fixture.candidate,
        registry: fixture.registry,
        tallyConfig: fixture.tallyConfig,
        aggregate: fixture.aggregate,
      }),
    ).toEqual(fixture.record);
    expect(readPilotConfig({schemaVersion: 1, pilots: [fixture.record]})).toEqual({
      schemaVersion: 1,
      pilots: [fixture.record],
    });
  });

  it('rejects malformed, incomplete or self-contradictory pilot records', () => {
    const cases: [string, (record: MutableRecord) => void][] = [
      ['network', (r) => (r.network = 'mainnet')],
      ['fingerprint', (r) => (r.fingerprint = 'AA'.repeat(32))],
      ['missing fingerprint', (r) => delete r.fingerprint],
      ['unknown top-level field', (r) => (r.extra = true)],
      ['definition survey ref', (r) => (r.definition.surveyRef = `${DEFINITION_TX}#65536`)],
      ['definition ref leading zero', (r) => (r.definition.surveyRef = `${DEFINITION_TX}#01`)],
      ['defined epoch', (r) => (r.definition.definedEpoch = 2000)],
      ['owner type', (r) => (r.definition.owner.type = 'plutus')],
      ['owner hash', (r) => (r.definition.owner.hash = 'AB'.repeat(28))],
      ['response transaction', (r) => (r.response.transaction = DEFINITION_TX)],
      ['response transaction hex', (r) => (r.response.transaction = 'zz'.repeat(32))],
      ['response index', (r) => (r.response.responseIndex = 65536)],
      ['response credential', (r) => (r.response.credential = 'ab')],
      ['tally block', (r) => (r.tally.block = '90'.repeat(31))],
      ['tally generatedAt', (r) => (r.tally.generatedAt = '2026-12-20T12:00:00Z')],
      ['render URL origin', (r) => (r.render.url = 'https://example.org/survey/results')],
      [
        'render URL route',
        (r) => (r.render.url = 'https://lidonation.github.io/cardano-db-sync/survey'),
      ],
      ['screen reader', (r) => (r.screenReader.reader = 'JAWS')],
      ['screen reader completion', (r) => (r.screenReader.completed = false)],
      ['screen reader submission', (r) => (r.screenReader.submitted = false)],
      ['screen reader version', (r) => (r.screenReader.version = '   ')],
      ['screen reader browser', (r) => (r.screenReader.browser = '')],
      ['screen reader OS', (r) => (r.screenReader.os = '')],
      ['screen reader operator', (r) => (r.screenReader.operator = '')],
      ['screen reader date', (r) => (r.screenReader.testedAt = '2026-02-30')],
      ['screen reader commit', (r) => (r.screenReader.buildCommit = 'aa'.repeat(19))],
      ['screen reader URL', (r) => (r.screenReader.url = 'https://lidonation.github.io/elsewhere')],
      ['screen reader transaction', (r) => (r.screenReader.transaction = '03'.repeat(32))],
      ['screen reader unknown field', (r) => (r.screenReader.extra = 'unexpected')],
      ['approvers empty', (r) => (r.signOff.approvedBy = [])],
      ['approver text', (r) => (r.signOff.approvedBy = [''])],
      ['sign-off date', (r) => (r.signOff.date = '2026-12-32')],
      [
        'sign-off issue comment',
        (r) => (r.signOff.issueComment = 'https://github.com/other/repo/issues/33#issuecomment-1'),
      ],
      ['sign-off tested text', (r) => (r.signOff.whatTested = '')],
      ['sign-off changed text', (r) => (r.signOff.whatChanged = '')],
      ['sign-off before screen reader', (r) => (r.signOff.date = '2026-12-19')],
      [
        'sign-off before the recorded tally',
        (r) => (r.tally.generatedAt = '2026-12-21T00:00:00.000Z'),
      ],
    ];
    cases.forEach(([label, mutate]) => {
      expect(() => validatePilotRecord(mutatedRecord(mutate)), label).toThrow(/Pilot evidence/);
    });
    expect(() => validatePilotRecord(null)).toThrow(/Pilot evidence/);
    expect(() => validatePilotRecord([])).toThrow(/Pilot evidence/);
  });

  it('validates the config shape, allows comments, and rejects duplicates', () => {
    const fixture = buildPilotFixture();
    expect(
      readPilotConfig({
        $schema: './survey-pilot.schema.json',
        $comment: 'comments do not weaken validation',
        schemaVersion: 1,
        pilots: [fixture.record],
      }).pilots,
    ).toHaveLength(1);
    expect(readPilotConfig({schemaVersion: 1, pilots: []})).toEqual({
      schemaVersion: 1,
      pilots: [],
    });
    for (const bad of [
      null,
      [],
      {},
      {schemaVersion: 2, pilots: []},
      {schemaVersion: 1, pilots: {}},
      {schemaVersion: 1, pilots: [], extra: true},
    ])
      expect(() => readPilotConfig(bad)).toThrow(/Pilot config/);

    const duplicateFingerprint = mutableRecord(fixture);
    duplicateFingerprint.definition.surveyRef = `${'04'.repeat(32)}#0`;
    expect(() =>
      readPilotConfig({schemaVersion: 1, pilots: [fixture.record, duplicateFingerprint]}),
    ).toThrow(/duplicate signed-off fingerprint/);

    const duplicateRef = mutableRecord(fixture);
    duplicateRef.fingerprint = 'bb'.repeat(32);
    expect(() =>
      readPilotConfig({schemaVersion: 1, pilots: [fixture.record, duplicateRef]}),
    ).toThrow(/duplicate signed-off survey reference/);
  });

  it('rejects evidence that does not match the constructed candidate, registry, config or tally', () => {
    const cases: [string, (fixture: PilotFixture) => void, RegExp?][] = [
      [
        'candidate fingerprint',
        (f) => {
          (f.record as unknown as MutableRecord).fingerprint = 'ff'.repeat(32);
        },
        /fingerprint/,
      ],
      [
        'candidate network',
        (f) => {
          (f.candidate as unknown as {network: string}).network = 'mainnet';
        },
      ],
      [
        'candidate owner',
        (f) => {
          (f.candidate.owner as unknown as MutableOwner).hash = '33'.repeat(28);
        },
      ],
      [
        'candidate defined epoch',
        (f) => {
          (f.candidate as unknown as {definedEpoch: number}).definedEpoch = 499;
        },
      ],
      [
        'missing registry survey',
        (f) => {
          const registry = f.registry as unknown as MutableRegistry;
          registry.surveys = [];
          registry.current.preview = null;
        },
        /not registered/,
      ],
      [
        'registry defined epoch',
        (f) => {
          (f.registry as unknown as MutableRegistry).surveys[0].definedEpoch = 501;
        },
        /definedEpoch/,
      ],
      [
        'registry owner',
        (f) => {
          (f.registry as unknown as MutableRegistry).surveys[0].owner.hash = '44'.repeat(28);
        },
        /owner/,
      ],
      [
        'registry cancelled',
        (f) => {
          (f.registry as unknown as MutableRegistry).surveys[0].cancelledEpoch = 600;
        },
        /cancelled/,
      ],
      [
        'registry question count',
        (f) => {
          (f.registry as unknown as MutableRegistry).surveys[0].questions.pop();
        },
        /question count/,
      ],
      [
        'registry option count',
        (f) => {
          const registry = f.registry as unknown as MutableRegistry;
          (registry.surveys[0].questions[0] as {optionCount: number}).optionCount = 3;
        },
        /option count/,
      ],
      [
        'tally config network',
        (f) => {
          (f.tallyConfig as unknown as {network: string}).network = 'mainnet';
        },
      ],
      [
        'tally config missing survey',
        (f) => {
          (f.tallyConfig.surveys as unknown[]).splice(0);
        },
      ],
      [
        'tally config epoch',
        (f) => {
          (f.tallyConfig.surveys[0] as {endEpoch: number}).endEpoch = 1999;
        },
      ],
      [
        'aggregate network',
        (f) => {
          (f.aggregate as unknown as MutableAggregate).network = 'mainnet';
        },
      ],
      [
        'aggregate tip',
        (f) => {
          (f.aggregate as unknown as MutableAggregate).tip = null;
        },
        /tally block/,
      ],
      [
        'aggregate block',
        (f) => {
          (f.aggregate.tip as {block: string}).block = '91'.repeat(32);
        },
      ],
      [
        'aggregate generatedAt',
        (f) => {
          (f.aggregate as unknown as MutableAggregate).generatedAt = GENERATED_AT.replace(
            '12',
            '13',
          );
        },
      ],
      [
        'aggregate surveys array',
        (f) => {
          (f.aggregate as unknown as {surveys: unknown}).surveys = null;
        },
        /surveys and audit/,
      ],
      [
        'aggregate audit array',
        (f) => {
          (f.aggregate as unknown as {audit: unknown}).audit = null;
        },
        /surveys and audit/,
      ],
      [
        'aggregate duplicate survey',
        (f) => {
          const surveys = (f.aggregate as unknown as MutableAggregate).surveys;
          surveys.push(structuredClone(surveys[0]));
        },
        /exactly one pilot survey/,
      ],
      [
        'survey state',
        (f) => {
          const survey = (f.aggregate as unknown as MutableAggregate)
            .surveys[0] as MutableSurveyTally;
          survey.state = 'final';
        },
        /interim/,
      ],
      [
        'survey interim flag',
        (f) => {
          const survey = (f.aggregate as unknown as MutableAggregate)
            .surveys[0] as MutableSurveyTally;
          survey.interim = false;
        },
        /interim/,
      ],
      [
        'survey tally basis',
        (f) => {
          const survey = (f.aggregate as unknown as MutableAggregate)
            .surveys[0] as MutableSurveyTally;
          survey.tallyBasis = 'end-epoch';
        },
        /interim/,
      ],
      [
        'survey snapshot basis',
        (f) => {
          const survey = (f.aggregate as unknown as MutableAggregate)
            .surveys[0] as MutableSurveyTally;
          survey.snapshotBasis = 'end-epoch';
        },
        /interim/,
      ],
      [
        'survey end epoch',
        (f) => {
          const survey = (f.aggregate as unknown as MutableAggregate)
            .surveys[0] as MutableSurveyTally;
          survey.endEpoch = 1999;
        },
      ],
      [
        'survey generatedAt',
        (f) => {
          const survey = (f.aggregate as unknown as MutableAggregate)
            .surveys[0] as MutableSurveyTally;
          survey.generatedAt = GENERATED_AT.replace('12', '13');
        },
        /generatedAt/,
      ],
      [
        'survey question count',
        (f) => {
          const survey = (f.aggregate as unknown as MutableAggregate)
            .surveys[0] as MutableSurveyTally;
          survey.questions.pop();
        },
        /question count/,
      ],
      [
        'survey question order',
        (f) => {
          const survey = (f.aggregate as unknown as MutableAggregate)
            .surveys[0] as MutableSurveyTally;
          survey.questions[0].question = 1;
        },
        /cover the candidate in order/,
      ],
      [
        'registry current preview',
        (f) => {
          const registry = f.registry as unknown as MutableRegistry;
          const newerRef = `${'08'.repeat(32)}#0`;
          registry.surveys.push({
            surveyRef: newerRef,
            network: 'preview',
            kind: 'core',
            owner: {
              type: registry.surveys[0].owner.type,
              hash: registry.surveys[0].owner.hash,
            },
            definedEpoch: 501,
            endEpoch: 2000,
            questions: registry.surveys[0].questions.map((question) => ({...question})),
            evolvesFrom: SURVEY_REF,
            subsumes: [],
          });
          registry.current.preview = newerRef;
        },
        /current.preview does not select/,
      ],
      [
        'survey participation missing',
        (f) => {
          const survey = (f.aggregate as unknown as MutableAggregate)
            .surveys[0] as MutableSurveyTally;
          survey.participation = [];
        },
        /Keyholder/,
      ],
      [
        'survey participation zero',
        (f) => {
          const survey = (f.aggregate as unknown as MutableAggregate)
            .surveys[0] as MutableSurveyTally;
          survey.participation[0].count = 0;
        },
        /Keyholder/,
      ],
      [
        'audit response missing',
        (f) => {
          (f.aggregate as unknown as MutableAggregate).audit.splice(0);
        },
        /not uniquely audited/,
      ],
      [
        'audit response duplicated',
        (f) => {
          const audit = (f.aggregate as unknown as MutableAggregate).audit;
          audit.push(structuredClone(audit[0]));
        },
        /not uniquely audited/,
      ],
      [
        'audit response excluded',
        (f) => {
          const row = (f.aggregate as unknown as MutableAggregate).audit[0] as MutableAuditRow;
          row.status = 'excluded';
        },
        /counted Keyholder/,
      ],
      [
        'audit response reason',
        (f) => {
          const row = (f.aggregate as unknown as MutableAggregate).audit[0] as MutableAuditRow;
          row.reason = 'invalid-answer';
        },
        /counted Keyholder/,
      ],
      [
        'audit response survey',
        (f) => {
          const row = (f.aggregate as unknown as MutableAggregate).audit[0] as MutableAuditRow;
          row.surveyRef = `${'05'.repeat(32)}#0`;
        },
        /counted Keyholder/,
      ],
      [
        'audit response role',
        (f) => {
          const row = (f.aggregate as unknown as MutableAggregate).audit[0] as MutableAuditRow;
          row.role = 2;
        },
        /counted Keyholder/,
      ],
      [
        'audit response credential',
        (f) => {
          const row = (f.aggregate as unknown as MutableAggregate).audit[0] as MutableAuditRow;
          row.credential = `0:${'33'.repeat(28)}`;
        },
        /counted Keyholder/,
      ],
      [
        'render boundary rejects options',
        (f) => {
          const survey = (f.aggregate as unknown as MutableAggregate)
            .surveys[0] as MutableSurveyTally;
          survey.questions[0].options.push({option: 2, label: 'Out of range', count: 0});
        },
        /dashboard render boundary/,
      ],
    ];
    cases.forEach(([label, mutate, expected]) => {
      const fixture = buildPilotFixture();
      mutate(fixture);
      let thrown: unknown;
      try {
        verifyPilotRun(fixture.record, {
          candidate: fixture.candidate,
          registry: fixture.registry,
          tallyConfig: fixture.tallyConfig,
          aggregate: fixture.aggregate,
        });
      } catch (error) {
        thrown = error;
      }
      expect(thrown, label).toBeInstanceOf(Error);
      if (expected) expect((thrown as Error).message, label).toMatch(expected);
    });
  });

  it('rejects a tallied on-chain definition that differs from the constructed candidate', () => {
    const fixture = buildPilotFixture();
    const input = candidateInput();
    const verify = (questions: typeof input.questions) => {
      const other = buildPilotCandidate({...input, questions});
      const [transaction, ...rest] = fixture.chainInput.transactions;
      const aggregate = tally(
        {
          ...fixture.chainInput,
          transactions: [{...transaction, metadata: other.definitionMetadataCbor}, ...rest],
        },
        fixture.tallyConfig,
      );
      return verifyPilotRun(fixture.record, {
        candidate: fixture.candidate,
        registry: fixture.registry,
        tallyConfig: fixture.tallyConfig,
        aggregate,
      });
    };
    expect(verify(input.questions)).toEqual(fixture.record);
    // Same option and question counts, so only the definition digest can tell them apart.
    const differs = (index: number, question: (typeof input.questions)[number]) => () =>
      verify(input.questions.map((q, i) => (i === index ? question : q)));
    expect(differs(0, {tag: 1, options: 2, required: false})).toThrow(/on-chain definition/);
    expect(differs(3, {tag: 4, range: [0, 5000]})).toThrow(/on-chain definition/);

    const survey = fixture.aggregate.surveys[0] as unknown as MutableSurveyTally;
    delete survey.definitionHash;
    expect(() =>
      verifyPilotRun(fixture.record, {
        candidate: fixture.candidate,
        registry: fixture.registry,
        tallyConfig: fixture.tallyConfig,
        aggregate: fixture.aggregate,
      }),
    ).toThrow(/on-chain definition/);
  });

  it('refuses a mainnet definition unless its frozen set matches a signed-off preview record', () => {
    const fixture = buildPilotFixture();
    const previewCandidate = buildPilotCandidate(candidateInput());
    const mainnetCandidate = buildPilotCandidate(mainnetCandidateInput());
    expect(mainnetCandidate.fingerprint).toBe(previewCandidate.fingerprint);
    expect(mainnetCandidate.network).toBe('mainnet');
    expect(mainnetCandidate.owner.type).toBe('script');

    expect(() =>
      assertPilotGate({schemaVersion: 1, pilots: []}, mainnetCandidate, fixture.registry),
    ).toThrow(/no signed-off preview pilot/);
    const mismatched = mutableRecord(fixture);
    mismatched.fingerprint = 'ee'.repeat(32);
    expect(() =>
      assertPilotGate({schemaVersion: 1, pilots: [mismatched]}, mainnetCandidate, fixture.registry),
    ).toThrow(/no signed-off preview pilot/);

    const matching = readPilotConfig({schemaVersion: 1, pilots: [fixture.record]});
    expect(assertPilotGate(matching, mainnetCandidate, fixture.registry)).toEqual(fixture.record);
    expect(() => assertPilotGate(matching, previewCandidate, fixture.registry)).toThrow(
      /mainnet definition/,
    );
    const keyOwnedMainnet = structuredClone(mainnetCandidate);
    (keyOwnedMainnet as unknown as {owner: MutableOwner}).owner = {
      type: 'key',
      hash: fixture.candidate.owner.hash,
    };
    expect(() => assertPilotGate(matching, keyOwnedMainnet, fixture.registry)).toThrow(
      /native script/,
    );

    const absent = readRegistry({
      schemaVersion: 1,
      current: {preview: null, mainnet: null},
      surveys: [],
    });
    expect(() => assertPilotGate(matching, mainnetCandidate, absent)).toThrow(
      /absent from the registry/,
    );

    const cancelledRaw = structuredClone(fixture.registry) as unknown as MutableRegistry;
    cancelledRaw.surveys[0].cancelledEpoch = 600;
    expect(() => assertPilotGate(matching, mainnetCandidate, readRegistry(cancelledRaw))).toThrow(
      /cancelled/,
    );

    const currentRaw = structuredClone(fixture.registry) as unknown as MutableRegistry;
    currentRaw.surveys.push({
      surveyRef: `${'03'.repeat(32)}#0`,
      network: 'preview',
      kind: 'core',
      owner: {type: fixture.candidate.owner.type, hash: fixture.candidate.owner.hash},
      definedEpoch: 501,
      endEpoch: 2000,
      questions: currentRaw.surveys[0].questions,
      evolvesFrom: SURVEY_REF,
      subsumes: [],
    });
    currentRaw.current.preview = `${'03'.repeat(32)}#0`;
    expect(() => assertPilotGate(matching, mainnetCandidate, readRegistry(currentRaw))).toThrow(
      /not the current preview core/,
    );

    const definedRaw = structuredClone(fixture.registry) as unknown as MutableRegistry;
    definedRaw.surveys[0].definedEpoch = 499;
    expect(() => assertPilotGate(matching, mainnetCandidate, readRegistry(definedRaw))).toThrow(
      /does not match its evidence/,
    );

    const ownerRaw = structuredClone(fixture.registry) as unknown as MutableRegistry;
    ownerRaw.surveys[0].owner.hash = '55'.repeat(28);
    expect(() => assertPilotGate(matching, mainnetCandidate, readRegistry(ownerRaw))).toThrow(
      /does not match its evidence/,
    );

    const questionRaw = structuredClone(fixture.registry) as unknown as MutableRegistry;
    (questionRaw.surveys[0].questions[0] as {optionCount: number}).optionCount = 3;
    expect(() => assertPilotGate(matching, mainnetCandidate, readRegistry(questionRaw))).toThrow(
      /preview registry questions do not match the mainnet candidate/,
    );

    const supplementaryRef = `${'06'.repeat(32)}#0`;
    const supplementaryRecord = mutableRecord(fixture);
    supplementaryRecord.definition.surveyRef = supplementaryRef;
    const olderRef = `${'07'.repeat(32)}#0`;
    const supplementaryRegistry = readRegistry({
      schemaVersion: 1,
      current: {preview: olderRef, mainnet: null},
      surveys: [
        {
          surveyRef: olderRef,
          network: 'preview',
          kind: 'core',
          owner: fixture.candidate.owner,
          definedEpoch: 400,
          endEpoch: 2000,
          questions: fixture.registry.surveys[0].questions,
          subsumes: [],
        },
        {
          surveyRef: supplementaryRef,
          network: 'preview',
          kind: 'supplementary',
          owner: fixture.candidate.owner,
          definedEpoch: 500,
          endEpoch: 1000,
          questions: fixture.registry.surveys[0].questions,
          evolvesFrom: olderRef,
          subsumes: [],
        },
      ],
    });
    expect(() =>
      assertPilotGate(
        {schemaVersion: 1, pilots: [supplementaryRecord]},
        mainnetCandidate,
        supplementaryRegistry,
      ),
    ).toThrow(/epoch-2000 core/);
  });

  it('accepts the committed pilot configuration against the committed registry', () => {
    const root = path.resolve(import.meta.dirname, '../..');
    const read = (file: string) => JSON.parse(readFileSync(path.join(root, file), 'utf8'));
    const {pilots} = readPilotConfig(read('config/survey-pilot.json'));
    const registry = readRegistry(read('src/survey/manifest/registry.json'));
    const registered = registry.surveys
      .filter((survey) => survey.network === 'preview')
      .map((survey) => survey.surveyRef);
    for (const pilot of pilots) expect(registered).toContain(pilot.definition.surveyRef);
  });
});
