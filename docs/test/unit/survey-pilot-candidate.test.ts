import {blake2b} from '@noble/hashes/blake2b';
import {describe, expect, it} from 'vitest';
import {decodeMetadata, utf8} from '../../src/survey/metadata';
import {validateDefinition} from '../../src/survey/payload';
import {buildPilotCandidate, type PilotCandidateInput} from '../../src/survey/pilot/candidate';
import type {Metadatum} from '../../src/survey/types';

/** Synthetic fixture only. Never the approved/frozen core question set. */
const OWNER = '11'.repeat(28);
const SCRIPT_OWNER = 'ab'.repeat(28);
const PREVIEW_URI =
  'https://lidonation.github.io/cardano-db-sync/survey/rehearsal-presentation.json';
const MAINNET_URI = 'https://dbsync.cardano.intersectmbo.org/survey/presentation.json';

function candidate(): PilotCandidateInput {
  return {
    network: 'preview',
    owner: {type: 'key', hash: OWNER},
    currentEpoch: 500,
    endEpoch: 2000,
    presentationUri: PREVIEW_URI,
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

const mainnet = (): PilotCandidateInput => ({
  ...candidate(),
  network: 'mainnet',
  owner: {type: 'script', hash: SCRIPT_OWNER},
  currentEpoch: 600,
  presentationUri: MAINNET_URI,
});

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');

describe('B28 pilot candidate construction (SUR-16/SUR-17)', () => {
  it('constructs a frozen v5 core definition and exact presentation bytes', () => {
    const input = candidate();
    const built = buildPilotCandidate(input);
    const canonical = validateDefinition(built.definition);

    expect(built.network).toBe('preview');
    expect(built.definition.get(0)).toBe(5);
    expect(built.definition.get(4)).toEqual([4]);
    expect(built.definition.get(5)).toBe(2000);
    expect(built.definition.get(6)).toEqual([0]);
    expect(canonical).toHaveLength(input.questions.length);
    expect(built.presentationBytes).toEqual(utf8(JSON.stringify(input.presentation) + '\n'));
    expect(built.presentationHash).toBe(hex(blake2b(built.presentationBytes, {dkLen: 32})));
    expect(built.fingerprint).toMatch(/^[a-f0-9]{64}$/);

    const freeText = canonical[6];
    expect(freeText.tag).toBe(0);
    if (freeText.tag === 0) {
      const uri = Array.isArray(freeText.anchor[0])
        ? freeText.anchor[0].join('')
        : freeText.anchor[0];
      expect(uri).toBe('https://lidonation.github.io/cardano-db-sync/survey/free-text-v1.json');
    }

    const metadata = decodeMetadata(built.definitionMetadataCbor);
    expect(metadata).toBeInstanceOf(Map);
    const payload = (metadata as Map<Metadatum, Metadatum>).get(17);
    expect(Array.isArray(payload) && payload[0]).toBe(0);
    expect(Array.isArray(payload) && Array.isArray(payload[1]) && payload[1]).toHaveLength(1);
  });

  it('builds deterministic candidate artifacts from JSON input', () => {
    const first = buildPilotCandidate(JSON.parse(JSON.stringify(candidate())));
    const second = buildPilotCandidate(candidate());
    expect(first).toEqual(second);
    expect(hex(first.definitionMetadataCbor)).toBe(hex(second.definitionMetadataCbor));
  });

  it('keeps the frozen question-set fingerprint stable across owner, epoch and hosting profile', () => {
    const preview = buildPilotCandidate(candidate());
    const mainnetCandidate = buildPilotCandidate(mainnet());
    expect(mainnetCandidate.network).toBe('mainnet');
    expect(mainnetCandidate.fingerprint).toBe(preview.fingerprint);
    expect(mainnetCandidate.presentationBytes).toEqual(preview.presentationBytes);

    const freeText = validateDefinition(mainnetCandidate.definition)[6];
    expect(freeText.tag).toBe(0);
    if (freeText.tag === 0) {
      const uri = Array.isArray(freeText.anchor[0])
        ? freeText.anchor[0].join('')
        : freeText.anchor[0];
      expect(uri).toBe('https://dbsync.cardano.intersectmbo.org/survey/free-text-v1.json');
    }
  });

  it.each([
    [
      'question option count',
      {
        questions: [{tag: 1, options: 2, required: true}, ...candidate().questions.slice(1)].map(
          (q, i) => (i === 0 ? {...q, options: 3} : q),
        ),
        presentation: {
          ...candidate().presentation,
          questions: candidate().presentation.questions.map((q, i) =>
            i === 0 ? {...q, options: ['Alpha', 'Beta', 'Gamma']} : q,
          ),
        },
      },
    ],
    [
      'required flag',
      {questions: candidate().questions.map((q, i) => (i === 0 ? {...q, required: false} : q))},
    ],
    [
      'question type',
      {
        questions: candidate().questions.map((q, i) =>
          i === 3 ? {tag: 4 as const, range: [0, 9999, 5] as [number, number, number]} : q,
        ),
      },
    ],
    ['presentation bytes', {presentation: {...candidate().presentation, title: 'Different title'}}],
  ])('changes the fingerprint when the %s changes', (_name, patch) => {
    const base = buildPilotCandidate(candidate());
    const changed = buildPilotCandidate({...candidate(), ...patch});
    expect(changed.fingerprint).not.toBe(base.fingerprint);
  });

  it('rejects non-core horizons, malformed questions and profile-mismatched anchors', () => {
    const invalid: unknown[] = [
      {...candidate(), endEpoch: 1999},
      {...candidate(), endEpoch: 2001},
      {...candidate(), currentEpoch: 2000},
      {...candidate(), currentEpoch: -1},
      {...candidate(), currentEpoch: 1.5},
      {...candidate(), network: 'preprod'},
      {...mainnet(), owner: {type: 'key', hash: OWNER}},
      {...candidate(), owner: {type: 'key', hash: SCRIPT_OWNER.toUpperCase()}},
      {...candidate(), owner: {type: 'plutus', hash: OWNER}},
      {...candidate(), owner: {type: 'key', hash: OWNER.slice(2)}},
      {...candidate(), extra: true},
      {
        ...candidate(),
        presentationUri: 'http://lidonation.github.io/cardano-db-sync/survey/p.json',
      },
      {...candidate(), presentationUri: 'https://example.org/cardano-db-sync/survey/p.json'},
      {...candidate(), presentationUri: 'https://lidonation.github.io/elsewhere/p.json'},
      {
        ...candidate(),
        presentationUri: 'https://lidonation.github.io/cardano-db-sync/surveymonkey/p.json',
      },
      {
        ...candidate(),
        presentationUri: 'https://lidonation.github.io/cardano-db-sync/survey/',
      },
      {...candidate(), presentationUri: `${PREVIEW_URI}?v=1`},
      {...candidate(), presentationUri: `${PREVIEW_URI}#section`},
      {...candidate(), presentationUri: `${PREVIEW_URI}?`},
      {...candidate(), presentationUri: `${PREVIEW_URI}#`},
      {...candidate(), presentationUri: ` ${PREVIEW_URI}`},
      {
        ...candidate(),
        presentationUri: 'https://lidonation.github.io/cardano-db-sync/x/../survey/p.json',
      },
      {
        ...candidate(),
        presentationUri: 'https://user:pass@lidonation.github.io/cardano-db-sync/survey/p.json',
      },
      {...candidate(), questions: []},
      {...candidate(), questions: [{tag: 0, options: 2}]},
      {...candidate(), questions: [{tag: 1, options: 1}]},
      {...candidate(), questions: [{tag: 4, range: [0]}]},
      {...candidate(), questions: [{tag: 4, range: [0, 10, 0]}]},
      {...candidate(), questions: [{tag: 4, range: [0, 9999], surprise: true}]},
      {...candidate(), questions: [{tag: 5, options: 2}]},
      {...candidate(), questions: [{tag: 6, options: 2, scale: 2, requireAll: 'yes'}]},
      {...candidate(), questions: [{tag: 7}]},
      {
        ...candidate(),
        presentation: {...candidate().presentation, specVersion: 4},
      },
      {
        ...candidate(),
        presentation: {
          ...candidate().presentation,
          questions: candidate().presentation.questions.slice(1),
        },
      },
      {
        ...candidate(),
        presentation: {
          ...candidate().presentation,
          questions: candidate().presentation.questions.map((q, i) =>
            i === 0 ? {...q, options: ['Only']} : q,
          ),
        },
      },
      {
        ...candidate(),
        presentation: {
          ...candidate().presentation,
          questions: candidate().presentation.questions.map((q, i) =>
            i === 5 ? {...q, ratingLabels: ['Only']} : q,
          ),
        },
      },
      {
        ...candidate(),
        presentation: {...candidate().presentation, title: BigInt(1) as unknown as string},
      },
    ];
    invalid.forEach((value, index) => {
      expect(() => buildPilotCandidate(value), `invalid candidate ${index}`).toThrow(
        /candidate|CIP-179/i,
      );
    });
  });
});
