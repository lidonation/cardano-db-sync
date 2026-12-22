import type {Definition, NumericConstraints, Presentation, Question} from '../types';
import type {PilotNetwork} from './profile';

export interface PilotOwner {
  readonly type: 'key' | 'script';
  readonly hash: string;
}

export type PilotQuestionInput =
  | {readonly tag: 0; readonly required?: boolean}
  | {readonly tag: 1; readonly options: number; readonly required?: boolean}
  | {
      readonly tag: 2 | 3;
      readonly options: number;
      readonly min: number;
      readonly max: number;
      readonly required?: boolean;
    }
  | {readonly tag: 4; readonly range: NumericConstraints; readonly required?: boolean}
  | {
      readonly tag: 5;
      readonly options: number;
      readonly budget: number;
      readonly required?: boolean;
    }
  | {
      readonly tag: 6;
      readonly options: number;
      readonly scale: number | NumericConstraints;
      readonly requireAll: boolean;
      readonly required?: boolean;
    };

/** JSON-supplied core candidate. It is not canonical data until a real pilot signs off. */
export interface PilotCandidateInput {
  readonly network: PilotNetwork;
  readonly owner: PilotOwner;
  readonly currentEpoch: number;
  readonly endEpoch: 2000;
  readonly presentationUri: string;
  readonly presentation: Presentation;
  readonly questions: readonly PilotQuestionInput[];
}

export interface BuiltPilotCandidate {
  readonly network: PilotNetwork;
  readonly owner: PilotOwner;
  readonly definedEpoch: number;
  /** BLAKE2b-256 of the frozen question set, constraints and exact presentation bytes. */
  readonly fingerprint: string;
  /** Exact reviewed profile URL where the presentation bytes must be published unchanged. */
  readonly presentationUri: string;
  readonly definition: Definition;
  /** Exact label-17 metadata CBOR for operation 0 with this single definition. */
  readonly definitionMetadataCbor: Uint8Array;
  /** Exact bytes that must be published unchanged at presentationUri before signing. */
  readonly presentationBytes: Uint8Array;
  readonly presentationHash: string;
  readonly questions: readonly Question[];
}

export interface PilotScreenReaderEvidence {
  readonly reader: 'VoiceOver' | 'NVDA';
  readonly version: string;
  readonly browser: string;
  readonly os: string;
  readonly operator: string;
  readonly testedAt: string;
  readonly buildCommit: string;
  readonly url: string;
  readonly completed: true;
  readonly submitted: true;
  readonly transaction: string;
}

export interface PilotSignOffEvidence {
  readonly approvedBy: readonly string[];
  readonly date: string;
  readonly issueComment: string;
  readonly whatTested: string;
  readonly whatChanged: string;
}

/** Reviewed evidence for one completed preview pilot and its human sign-off. */
export interface PilotRecord {
  readonly network: 'preview';
  readonly fingerprint: string;
  readonly definition: {
    readonly surveyRef: string;
    readonly definedEpoch: number;
    readonly owner: PilotOwner;
  };
  readonly response: {
    readonly transaction: string;
    readonly responseIndex: number;
    readonly credential: string;
  };
  readonly tally: {
    readonly block: string;
    readonly generatedAt: string;
  };
  readonly render: {
    readonly url: string;
  };
  readonly screenReader: PilotScreenReaderEvidence;
  readonly signOff: PilotSignOffEvidence;
}

export interface PilotConfig {
  readonly schemaVersion: 1;
  readonly pilots: readonly PilotRecord[];
}
