import {mkdtemp, mkdir, rm, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {LoadContext} from '@docusaurus/types';
import {describe, expect, it, vi} from 'vitest';
import plugin from '../../plugins/survey-results';
import {parseSurveyMetadata} from '../../src/survey/batch';
import {verifyAnchor} from '../../src/survey/payload';
import {assertPilotGate, verifyPilotRun} from '../../src/survey/pilot/evidence';
import {buildPilotCandidate} from '../../src/survey/pilot/candidate';
import {resolveAggregate} from '../../src/survey-results/resolve';
import {connectWallet} from '../../src/wallet/client';
import type {Cip30SurveyApi, SurveyTransaction} from '../../src/wallet/types';
import {
  buildPilotFixture,
  candidateInput,
  FREE_TEXT,
  mainnetCandidateInput,
  previewAnchorUri,
  RESPONSE_TX,
  SURVEY_REF,
} from './survey-pilot-fixture';

/**
 * Synthetic end-to-end rehearsal only. No real wallet, ledger, Blockfrost provider or preview
 * transaction is involved; these tests prove the B24/B25/B26/B27/B44 boundaries compose.
 */
describe('B28 synthetic preview-pilot rehearsal', () => {
  it('constructs anchored definition and response metadata through the B24 boundary', () => {
    const fixture = buildPilotFixture();
    const {candidate, definitionTransaction, responseTransaction} = fixture;
    expect(candidate.network).toBe('preview');
    expect(candidate.definition.get(0)).toBe(5);
    expect(candidate.definition.get(5)).toBe(2000);
    expect(candidate.definition.get(4)).toEqual([4]);
    expect(candidate.definition.get(6)).toEqual([0]);
    expect(candidate.questions).toHaveLength(9);

    const anchor = candidate.definition.get(8) as [string | string[], Uint8Array];
    expect(previewAnchorUri(anchor)).toBe(candidate.presentationUri);
    expect(verifyAnchor(candidate.presentationBytes, anchor)).toBe(true);
    expect(verifyAnchor(Buffer.from('{"tampered":true}'), anchor)).toBe(false);

    const freeText = fixture.candidate.questions[6];
    expect(freeText.tag).toBe(0);
    if (freeText.tag === 0) {
      expect(previewAnchorUri(freeText.anchor)).toBe(
        'https://lidonation.github.io/cardano-db-sync/survey/free-text-v1.json',
      );
    }

    expect(candidate.definitionMetadataCbor).toEqual(definitionTransaction.metadata);
    const definition = parseSurveyMetadata(definitionTransaction.metadata);
    expect(definition.operation).toBe(0);
    expect(definition.entries).toHaveLength(1);
    const response = parseSurveyMetadata(
      responseTransaction.metadata,
      ([txid, index]) =>
        Buffer.from(txid).toString('hex') === definitionTransaction.id && index === 0
          ? candidate.definition
          : undefined,
      501,
    );
    expect(response.operation).toBe(1);
    expect(response.entries).toHaveLength(1);
    expect(SURVEY_REF).toBe(`${definitionTransaction.id}#0`);
    expect(fixture.manifest).toEqual({surveyRef: SURVEY_REF, endEpoch: 2000, subsumptions: []});
  });

  it('rehearses construct → guarded wallet boundary → confirmed tally → registry → render', async () => {
    const fixture = buildPilotFixture();
    const {candidate, responseTransaction} = fixture;
    expect(candidate.fingerprint).toMatch(/^[a-f0-9]{64}$/);

    // Simulated CIP-30 provider using preview network id 0. The metadata bytes stand in for the
    // transaction body built by B32; no real ledger transaction or signature is produced here.
    const unsignedMetadataHex = Buffer.from(responseTransaction.metadata).toString('hex');
    const submitted: string[] = [];
    const api = {
      getNetworkId: vi.fn(async () => 0),
      getUtxos: vi.fn(async () => ['a0']),
      getChangeAddress: vi.fn(async () => '60aa'),
      getRewardAddresses: vi.fn(async () => ['e0aa']),
      signTx: vi.fn(async () => 'a100'),
      submitTx: vi.fn(async (transaction: string) => {
        submitted.push(transaction);
        return RESPONSE_TX;
      }),
    } satisfies Cip30SurveyApi;
    const providers = {
      rehearsal: {name: 'Simulated preview wallet', apiVersion: '1', enable: async () => api},
    };
    const transaction = {
      build: vi.fn(async (inputs) => {
        expect(inputs.network).toBe('preview');
        expect(inputs.utxos).toEqual(['a0']);
        return unsignedMetadataHex;
      }),
      assemble: vi.fn(async (unsigned: string, witnesses: string) => {
        expect(witnesses).toBe('a100');
        return unsigned;
      }),
    } satisfies SurveyTransaction;
    const session = await connectWallet('rehearsal', 'preview', providers);
    const submittedHash = await session.signAndSubmit(transaction);
    session.disconnect();
    expect(submittedHash).toBe(RESPONSE_TX);
    expect(submitted).toEqual([unsignedMetadataHex]);
    expect(api.submitTx).toHaveBeenCalledWith(unsignedMetadataHex);

    // Confirmed fixture tally evidence (chain, presentation anchor and moderation approval).
    expect(fixture.aggregate.network).toBe('preview');
    expect(fixture.aggregate.tip).toEqual({
      epoch: 501,
      slot: 501 * 86400 + 1000,
      block: fixture.chainInput.block,
    });
    expect(fixture.aggregate.surveys).toHaveLength(1);
    const survey = fixture.aggregate.surveys[0];
    expect(survey).toMatchObject({
      network: 'preview',
      surveyRef: SURVEY_REF,
      state: 'interim',
      interim: true,
      tallyBasis: 'response-time-only',
      snapshotBasis: 'response-time-only',
      endEpoch: 2000,
      participation: [{role: 4, count: 1}],
    });
    expect(survey.questions).toHaveLength(9);
    expect(survey.freeText).toEqual([
      {
        id: fixture.tallyConfig.approvedText[0],
        text: FREE_TEXT,
        moderated: true,
      },
    ]);
    expect(fixture.aggregate.audit).toContainEqual(
      expect.objectContaining({
        transaction: RESPONSE_TX,
        responseIndex: 0,
        status: 'counted',
        reason: 'valid',
        role: 4,
      }),
    );

    // Publish through the real build plugin boundary to verify the resolved dashboard data/view.
    const root = await mkdtemp(path.join(os.tmpdir(), 'survey-pilot-rehearsal-'));
    try {
      await mkdir(path.join(root, 'src/survey/manifest'), {recursive: true});
      await mkdir(path.join(root, 'generated/survey-preview'), {recursive: true});
      await writeFile(
        path.join(root, 'src/survey/manifest/registry.json'),
        JSON.stringify(fixture.registry),
      );
      await writeFile(
        path.join(root, 'generated/survey-preview/aggregate.json'),
        JSON.stringify(fixture.aggregate),
      );
      const outputs: Record<string, string> = {};
      const instance = plugin({
        siteDir: root,
        siteConfig: {customFields: {profile: {network: 'preview'}}},
      } as unknown as LoadContext);
      await instance.contentLoaded!({
        content: undefined,
        actions: {
          createData: async (name: string, data: string) => {
            outputs[name] = data;
            return '';
          },
        } as never,
      });
      expect(outputs['view.js']).toContain('Dashboard.tsx');
      const resolved = JSON.parse(outputs['resolved.json']);
      expect(resolveAggregate(fixture.manifest, fixture.aggregateView)).toEqual(resolved);
      expect(resolved.questions).toHaveLength(8);
      expect(resolved.questions.some((q: {question: number}) => q.question === 6)).toBe(false);
      expect(resolved.freeText).toHaveLength(1);
      expect(resolved.freeText[0].text).toBe(FREE_TEXT);
      expect(resolved.questions[0].label).toBe('Choose one');
      expect(instance.getPathsToWatch!()).toContain(
        path.join(root, 'generated/survey-*/aggregate.json'),
      );
    } finally {
      await rm(root, {recursive: true, force: true});
    }

    expect(
      verifyPilotRun(fixture.record, {
        candidate,
        registry: fixture.registry,
        tallyConfig: fixture.tallyConfig,
        aggregate: fixture.aggregate,
      }),
    ).toEqual(fixture.record);

    expect(
      assertPilotGate(
        {schemaVersion: 1, pilots: [fixture.record]},
        buildPilotCandidate(mainnetCandidateInput()),
        fixture.registry,
      ),
    ).toEqual(fixture.record);
    expect(buildPilotCandidate(candidateInput()).fingerprint).toBe(candidate.fingerprint);
  });
});
