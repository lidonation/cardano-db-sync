import {blake2b} from '@noble/hashes/blake2b';
import {encodeMetadata, utf8} from '../metadata';
import {buildDefinition, freeTextQuestion, METADATA_LABEL, validateDefinition} from '../payload';
import type {Definition, Metadatum, NumericConstraints, Presentation, Question} from '../types';
import {canonicalFreeTextSchemaUri, requireProfileUrl, type PilotNetwork} from './profile';
import type {
  BuiltPilotCandidate,
  PilotCandidateInput,
  PilotOwner,
  PilotQuestionInput,
} from './types';

export type {
  BuiltPilotCandidate,
  PilotCandidateInput,
  PilotOwner,
  PilotQuestionInput,
} from './types';

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');
const fail = (message: string): never => {
  throw new Error(`Pilot candidate: ${message}`);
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
const integer = (value: unknown, label: string, min = 0, max = Number.MAX_SAFE_INTEGER): number => {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max)
    fail(`${label} is outside its integer range`);
  return value as number;
};
const boolean = (value: unknown, label: string): boolean => {
  if (typeof value !== 'boolean') fail(`${label} must be boolean`);
  return value as boolean;
};

function parseOwner(value: unknown): PilotOwner {
  const owner = record(value, 'owner');
  exactKeys(owner, 'owner', ['type', 'hash']);
  if (owner.type !== 'key' && owner.type !== 'script') fail('owner type must be key or script');
  if (typeof owner.hash !== 'string' || !/^[a-f0-9]{56}$/.test(owner.hash))
    fail('owner hash must be 28-byte lowercase hex');
  return {type: owner.type as PilotOwner['type'], hash: owner.hash as string};
}

function parseRange(value: unknown, label: string): NumericConstraints {
  if (!Array.isArray(value) || (value.length !== 2 && value.length !== 3))
    fail(`${label} must contain two or three integers`);
  const numbers = (value as unknown[]).map((item, index) =>
    integer(item, `${label}[${index}]`, -Number.MAX_SAFE_INTEGER),
  );
  return numbers as NumericConstraints;
}

function parseQuestion(value: unknown, index: number): PilotQuestionInput {
  const label = `questions[${index}]`;
  const q = record(value, label);
  if (typeof q.tag !== 'number' || !Number.isInteger(q.tag) || q.tag < 0 || q.tag > 6)
    fail(`${label} tag must be 0..6`);
  const tag = q.tag;
  let required: boolean | undefined;
  if (Object.hasOwn(q, 'required')) required = boolean(q.required, `${label}.required`);
  const requiredField = required === undefined ? {} : {required};
  switch (tag) {
    case 0:
      exactKeys(q, label, ['tag'], ['required']);
      return {tag: 0, ...requiredField};
    case 1:
      exactKeys(q, label, ['tag', 'options'], ['required']);
      return {tag: 1, options: integer(q.options, `${label}.options`, 2), ...requiredField};
    case 2:
    case 3:
      exactKeys(q, label, ['tag', 'options', 'min', 'max'], ['required']);
      return {
        tag: tag as 2 | 3,
        options: integer(q.options, `${label}.options`, 2),
        min: integer(q.min, `${label}.min`),
        max: integer(q.max, `${label}.max`),
        ...requiredField,
      };
    case 4:
      exactKeys(q, label, ['tag', 'range'], ['required']);
      return {tag: 4, range: parseRange(q.range, `${label}.range`), ...requiredField};
    case 5:
      exactKeys(q, label, ['tag', 'options', 'budget'], ['required']);
      return {
        tag: 5,
        options: integer(q.options, `${label}.options`, 2),
        budget: integer(q.budget, `${label}.budget`, 1),
        ...requiredField,
      };
    case 6: {
      exactKeys(q, label, ['tag', 'options', 'scale', 'requireAll'], ['required']);
      const scale =
        typeof q.scale === 'number'
          ? integer(q.scale, `${label}.scale`, 2)
          : parseRange(q.scale, `${label}.scale`);
      return {
        tag: 6,
        options: integer(q.options, `${label}.options`, 2),
        scale,
        requireAll: boolean(q.requireAll, `${label}.requireAll`),
        ...requiredField,
      };
    }
    default:
      return fail(`${label} has an unsupported tag`);
  }
}

function parsePresentation(value: unknown): Presentation {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    fail('presentation must be an object');
  try {
    return JSON.parse(JSON.stringify(value)) as Presentation;
  } catch {
    return fail('presentation must be JSON-serializable');
  }
}

function parseCandidate(value: unknown): PilotCandidateInput {
  const candidate = record(value, 'input');
  exactKeys(candidate, 'input', [
    'network',
    'owner',
    'currentEpoch',
    'endEpoch',
    'presentationUri',
    'presentation',
    'questions',
  ]);
  if (candidate.network !== 'preview' && candidate.network !== 'mainnet')
    fail('network must be preview or mainnet');
  const network: PilotNetwork = candidate.network as PilotNetwork;
  const owner = parseOwner(candidate.owner);
  if (network === 'mainnet' && owner.type !== 'script')
    fail('mainnet candidates require a native-script owner');
  const endEpoch = integer(candidate.endEpoch, 'endEpoch');
  if (endEpoch !== 2000) fail('core pilot endEpoch must be 2000');
  const currentEpoch = integer(candidate.currentEpoch, 'currentEpoch');
  if (currentEpoch >= endEpoch) fail('currentEpoch must be before endEpoch');
  const rawQuestions = candidate.questions;
  if (!Array.isArray(rawQuestions) || rawQuestions.length === 0)
    fail('questions must be a non-empty array');
  if ((rawQuestions as unknown[]).length > 65536)
    fail('questions exceed the definition index range');
  const questions = (rawQuestions as unknown[]).map((question, index) =>
    parseQuestion(question, index),
  );
  const presentation = parsePresentation(candidate.presentation);
  const presentationUri = requireProfileUrl(candidate.presentationUri, network, {
    label: 'Pilot candidate: presentationUri',
    pathPrefixes: ['survey/'],
    requireFile: true,
  });
  return {
    network,
    owner,
    currentEpoch,
    endEpoch: 2000,
    presentationUri,
    presentation,
    questions,
  };
}

function questionInput(input: PilotQuestionInput, network: PilotNetwork): Question {
  const schemaUri = canonicalFreeTextSchemaUri(network);
  switch (input.tag) {
    case 0:
      return {
        ...freeTextQuestion(schemaUri),
        ...(input.required === undefined ? {} : {required: input.required}),
      };
    case 1:
      return {
        tag: 1,
        options: input.options,
        ...(input.required === undefined ? {} : {required: input.required}),
      };
    case 2:
    case 3:
      return {
        tag: input.tag,
        options: input.options,
        min: input.min,
        max: input.max,
        ...(input.required === undefined ? {} : {required: input.required}),
      };
    case 4:
      return {
        tag: 4,
        range: [...input.range] as NumericConstraints,
        ...(input.required === undefined ? {} : {required: input.required}),
      };
    case 5:
      return {
        tag: 5,
        options: input.options,
        budget: input.budget,
        ...(input.required === undefined ? {} : {required: input.required}),
      };
    case 6:
      return {
        tag: 6,
        options: input.options,
        scale:
          typeof input.scale === 'number' ? input.scale : ([...input.scale] as NumericConstraints),
        requireAll: input.requireAll,
        ...(input.required === undefined ? {} : {required: input.required}),
      };
  }
}

function frozenQuestion(question: Question): unknown {
  const required = question.required === true;
  switch (question.tag) {
    case 0:
      return {tag: 0, required, schemaHash: hex(question.anchor[1])};
    case 1:
      return {tag: 1, options: question.options, required};
    case 2:
    case 3:
      return {
        tag: question.tag,
        options: question.options,
        min: question.min,
        max: question.max,
        required,
      };
    case 4:
      return {tag: 4, range: [...question.range], required};
    case 5:
      return {tag: 5, options: question.options, budget: question.budget, required};
    case 6:
      return {
        tag: 6,
        options: question.options,
        scale: typeof question.scale === 'number' ? question.scale : [...question.scale],
        requireAll: question.requireAll,
        required,
      };
  }
}

function fingerprint(
  questions: readonly Question[],
  presentationBytes: Uint8Array,
): {fingerprint: string; presentationHash: string} {
  const presentationHash = hex(blake2b(presentationBytes, {dkLen: 32}));
  const frozen = {
    domain: 'cardano-db-sync/core-survey-pilot/v1',
    specVersion: 5,
    endEpoch: 2000,
    eligibleRoles: [4],
    submissionMode: [0],
    presentationHash,
    questions: questions.map(frozenQuestion),
  };
  return {
    fingerprint: hex(blake2b(utf8(JSON.stringify(frozen)), {dkLen: 32})),
    presentationHash,
  };
}

/** Validate a JSON candidate, construct its CIP-179 definition and freeze its question set. */
export function buildPilotCandidate(value: unknown): BuiltPilotCandidate {
  const input = parseCandidate(value);
  try {
    const {definition, presentationBytes} = buildDefinition({
      owner: [
        input.owner.type === 'key' ? 0 : 1,
        Uint8Array.from(Buffer.from(input.owner.hash, 'hex')),
      ],
      currentEpoch: input.currentEpoch,
      endEpoch: input.endEpoch,
      questions: input.questions.map((question) => questionInput(question, input.network)),
      presentation: input.presentation,
      presentationUri: input.presentationUri,
    });
    const questions = validateDefinition(definition);
    const metadata = new Map<Metadatum, Metadatum>([[METADATA_LABEL, [0, [definition]]]]);
    const {fingerprint: digest, presentationHash} = fingerprint(questions, presentationBytes);
    return {
      network: input.network,
      owner: input.owner,
      definedEpoch: input.currentEpoch,
      fingerprint: digest,
      presentationUri: input.presentationUri,
      definition: structuredClone(definition) as Definition,
      definitionMetadataCbor: encodeMetadata(metadata),
      presentationBytes: presentationBytes.slice(),
      presentationHash,
      questions,
    };
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Pilot candidate:')) throw error;
    return fail(error instanceof Error ? error.message : 'invalid CIP-179 candidate');
  }
}
