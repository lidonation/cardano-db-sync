import {mkdtemp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {describe, expect, it} from 'vitest';
import {readRegistry} from '../../src/survey/manifest/lifecycle';
import {buildPilotCandidate} from '../../src/survey/pilot/candidate';
import {main, writePilotCandidate} from '../../scripts/survey/pilot';
import {buildPilotFixture, candidateInput, mainnetCandidateInput} from './survey-pilot-fixture';

function capture() {
  const logs: string[] = [];
  const errors: string[] = [];
  const out = {
    log: (...args: unknown[]) => logs.push(args.map(String).join(' ')),
    error: (...args: unknown[]) => errors.push(args.map(String).join(' ')),
  } as Pick<Console, 'log' | 'error'>;
  return {out, logs, errors};
}

async function writeJson(root: string, relative: string, value: unknown): Promise<string> {
  const file = path.join(root, relative);
  await mkdir(path.dirname(file), {recursive: true});
  await writeFile(file, JSON.stringify(value, null, 2) + '\n');
  return file;
}

async function tempRoot(): Promise<string> {
  return mkdtemp(path.join(os.tmpdir(), 'survey-pilot-'));
}

describe('B28 survey pilot harness CLI', () => {
  it('constructs a candidate into local artifacts without touching canonical files', async () => {
    const root = await tempRoot();
    try {
      await writeJson(root, 'input.json', candidateInput());
      const built = buildPilotCandidate(candidateInput());
      const {out, logs, errors} = capture();
      expect(await main(['candidate', 'input.json', 'out'], root, out)).toBe(0);
      expect(errors).toEqual([]);
      expect(logs.join('\n')).toContain(built.fingerprint);
      expect(logs.join('\n')).toContain('preview');

      const presentation = await readFile(path.join(root, 'out/presentation.json'));
      expect(presentation).toEqual(Buffer.from(built.presentationBytes));
      const metadata = await readFile(path.join(root, 'out/definition-metadata.cbor'));
      expect(metadata).toEqual(Buffer.from(built.definitionMetadataCbor));
      expect(metadata.toString('hex')).toBe(
        Buffer.from(built.definitionMetadataCbor).toString('hex'),
      );
      const manifest = JSON.parse(
        await readFile(path.join(root, 'out/candidate-manifest.json'), 'utf8'),
      );
      expect(manifest).toEqual({
        $comment: expect.stringContaining('Local pilot construction artifacts only'),
        network: 'preview',
        owner: {type: 'key', hash: built.owner.hash},
        definedEpoch: 500,
        endEpoch: 2000,
        fingerprint: built.fingerprint,
        presentationUri: built.presentationUri,
        presentationHash: built.presentationHash,
        questionCount: built.questions.length,
        files: {
          presentation: 'presentation.json',
          definitionMetadataCbor: 'definition-metadata.cbor',
        },
      });

      const absolute = capture();
      expect(
        await main(
          ['candidate', path.join(root, 'input.json'), path.join(root, 'absolute-out')],
          '/unrelated-cwd',
          absolute.out,
        ),
      ).toBe(0);
      expect(absolute.errors).toEqual([]);
      expect(await readFile(path.join(root, 'absolute-out/presentation.json'))).toEqual(
        Buffer.from(built.presentationBytes),
      );

      await writeJson(root, 'bad-candidate.json', {...candidateInput(), endEpoch: 1999});
      const badCandidate = capture();
      expect(
        await main(['candidate', 'bad-candidate.json', 'bad-out'], root, badCandidate.out),
      ).toBe(1);
      expect(badCandidate.errors.join('\n')).toMatch(/Pilot candidate/);

      await writeFile(path.join(root, 'broken.json'), '{not json');
      const broken = capture();
      expect(await main(['candidate', 'broken.json', 'broken-out'], root, broken.out)).toBe(1);
      expect(broken.errors.join('\n')).toContain('not valid JSON');

      const usage = capture();
      expect(await main(['candidate', 'input.json'], root, usage.out)).toBe(1);
      expect(usage.errors.join('\n')).toContain('Usage:');
      const unknown = capture();
      expect(
        await main(['candidate', 'input.json', 'out3', '--surprise', 'yes'], root, unknown.out),
      ).toBe(1);
      expect(unknown.errors.join('\n')).toContain('Unknown option');
      const missingValue = capture();
      expect(
        await main(['candidate', 'input.json', 'out3', '--surprise'], root, missingValue.out),
      ).toBe(1);
      expect(missingValue.errors.join('\n')).toContain('Missing value');
      const repeated = capture();
      expect(
        await main(
          ['candidate', 'input.json', 'out3', '--registry', 'a', '--registry', 'b'],
          root,
          repeated.out,
        ),
      ).toBe(1);
      expect(repeated.errors.join('\n')).toContain('Repeated option --registry');
      const prototype = capture();
      expect(
        await main(['candidate', 'input.json', 'out3', '--__proto__', 'x'], root, prototype.out),
      ).toBe(1);
      expect(prototype.errors.join('\n')).toContain('Unknown option');

      // A failed rewrite must not leave the old manifest describing mixed artifacts.
      await rm(path.join(root, 'out/definition-metadata.cbor'));
      await mkdir(path.join(root, 'out/definition-metadata.cbor'));
      expect(await main(['candidate', 'input.json', 'out'], root, capture().out)).toBe(1);
      await expect(readFile(path.join(root, 'out/candidate-manifest.json'))).rejects.toThrow();
      const emptyOption = capture();
      expect(await main(['candidate', '--'], root, emptyOption.out)).toBe(1);
      expect(emptyOption.errors.join('\n')).toContain('Invalid empty option');
    } finally {
      await rm(root, {recursive: true, force: true});
    }
  });

  it('verifies a complete recorded run with defaults and explicit file overrides', async () => {
    const root = await tempRoot();
    try {
      const fixture = buildPilotFixture();
      await writeJson(root, 'candidate.json', candidateInput());
      await writeJson(root, 'record.json', fixture.record);
      await writeJson(root, 'src/survey/manifest/registry.json', fixture.registry);
      await writeJson(root, 'config/survey-tally.json', {
        preview: {
          surveys: fixture.tallyConfig.surveys,
          approvedText: fixture.tallyConfig.approvedText,
        },
        mainnet: {surveys: [], approvedText: []},
      });
      await writeJson(root, 'generated/survey-preview/aggregate.json', fixture.aggregate);

      const defaults = capture();
      expect(await main(['verify-run', 'candidate.json', 'record.json'], root, defaults.out)).toBe(
        0,
      );
      expect(defaults.logs.join('\n')).toContain(fixture.candidate.fingerprint);
      expect(defaults.logs.join('\n')).toContain(fixture.record.definition.surveyRef);

      const customRegistry = await writeJson(root, 'custom/registry.json', fixture.registry);
      const customTally = await writeJson(root, 'custom/tally.json', {
        preview: {
          surveys: fixture.tallyConfig.surveys,
          approvedText: fixture.tallyConfig.approvedText,
        },
      });
      const customAggregate = await writeJson(root, 'custom/aggregate.json', fixture.aggregate);
      const custom = capture();
      expect(
        await main(
          [
            'verify-run',
            path.join(root, 'candidate.json'),
            path.join(root, 'record.json'),
            '--registry',
            customRegistry,
            '--tally-config',
            customTally,
            '--aggregate',
            customAggregate,
          ],
          '/unrelated-cwd',
          custom.out,
        ),
      ).toBe(0);
      expect(custom.errors).toEqual([]);

      await writeJson(root, 'bad-record.json', {
        ...fixture.record,
        fingerprint: 'ff'.repeat(32),
      });
      const badRecord = capture();
      expect(
        await main(['verify-run', 'candidate.json', 'bad-record.json'], root, badRecord.out),
      ).toBe(1);
      expect(badRecord.errors.join('\n')).toMatch(/fingerprint/);

      const wrongPositional = capture();
      expect(await main(['verify-run', 'candidate.json'], root, wrongPositional.out)).toBe(1);
      expect(wrongPositional.errors.join('\n')).toContain('Usage:');

      await writeJson(root, 'custom/bad-tally.json', []);
      const badTally = capture();
      expect(
        await main(
          [
            'verify-run',
            'candidate.json',
            'record.json',
            '--tally-config',
            'custom/bad-tally.json',
          ],
          root,
          badTally.out,
        ),
      ).toBe(1);
      expect(badTally.errors.join('\n')).toContain('Invalid tally configuration');
    } finally {
      await rm(root, {recursive: true, force: true});
    }
  });

  it('blocks mainnet candidates until matching signed-off preview evidence exists', async () => {
    const root = await tempRoot();
    try {
      const fixture = buildPilotFixture();
      await writeJson(root, 'mainnet.json', mainnetCandidateInput());
      await writeJson(root, 'config/survey-pilot.json', {schemaVersion: 1, pilots: []});
      await writeJson(
        root,
        'src/survey/manifest/registry.json',
        readRegistry({
          schemaVersion: 1,
          current: {preview: null, mainnet: null},
          surveys: [],
        }),
      );

      const blocked = capture();
      expect(await main(['gate', 'mainnet.json'], root, blocked.out)).toBe(1);
      expect(blocked.errors.join('\n')).toMatch(/no signed-off preview pilot/);

      const blockedCandidate = capture();
      expect(
        await main(['candidate', 'mainnet.json', 'mainnet-out'], root, blockedCandidate.out),
      ).toBe(1);
      expect(blockedCandidate.errors.join('\n')).toMatch(/no signed-off preview pilot/);
      await expect(
        readFile(path.join(root, 'mainnet-out/candidate-manifest.json')),
      ).rejects.toThrow();
      await expect(
        writePilotCandidate(
          buildPilotCandidate(mainnetCandidateInput()),
          path.join(root, 'direct-out'),
        ),
      ).rejects.toThrow(/requires sign-off evidence/);

      const pilotConfig = await writeJson(root, 'reviewed-pilot.json', {
        schemaVersion: 1,
        pilots: [fixture.record],
      });
      const registry = await writeJson(root, 'reviewed-registry.json', fixture.registry);
      const allowed = capture();
      expect(
        await main(
          [
            'gate',
            path.join(root, 'mainnet.json'),
            '--pilot-config',
            pilotConfig,
            '--registry',
            registry,
          ],
          '/unrelated-cwd',
          allowed.out,
        ),
      ).toBe(0);
      expect(allowed.logs.join('\n')).toContain('Pilot gate passed');
      expect(allowed.logs.join('\n')).toContain(fixture.candidate.fingerprint);

      const allowedCandidate = capture();
      expect(
        await main(
          [
            'candidate',
            'mainnet.json',
            'mainnet-out',
            '--pilot-config',
            pilotConfig,
            '--registry',
            registry,
          ],
          root,
          allowedCandidate.out,
        ),
      ).toBe(0);
      expect(allowedCandidate.logs.join('\n')).toContain('Pilot candidate constructed: mainnet');
      const mainnetManifest = JSON.parse(
        await readFile(path.join(root, 'mainnet-out/candidate-manifest.json'), 'utf8'),
      );
      expect(mainnetManifest.network).toBe('mainnet');
      expect(mainnetManifest.fingerprint).toBe(fixture.candidate.fingerprint);
      expect(mainnetManifest.owner).toEqual({
        type: 'script',
        hash: buildPilotCandidate(mainnetCandidateInput()).owner.hash,
      });

      await writeJson(root, 'preview.json', candidateInput());
      const previewTarget = capture();
      expect(
        await main(
          ['gate', 'preview.json', '--pilot-config', pilotConfig, '--registry', registry],
          root,
          previewTarget.out,
        ),
      ).toBe(1);
      expect(previewTarget.errors.join('\n')).toMatch(/mainnet definition/);

      const wrongPositional = capture();
      expect(await main(['gate'], root, wrongPositional.out)).toBe(1);
      expect(wrongPositional.errors.join('\n')).toContain('Usage:');
    } finally {
      await rm(root, {recursive: true, force: true});
    }
  });

  it('checks pilot configuration status and rejects unknown or incomplete invocations', async () => {
    const root = await tempRoot();
    try {
      const fixture = buildPilotFixture();
      await writeJson(root, 'config/survey-pilot.json', {schemaVersion: 1, pilots: []});
      const closed = capture();
      expect(await main(['check-config'], root, closed.out)).toBe(0);
      expect(closed.logs.join('\n')).toContain('gate closed');

      const signed = await writeJson(root, 'signed.json', {
        schemaVersion: 1,
        pilots: [fixture.record],
      });
      const open = capture();
      expect(await main(['check-config', signed], root, open.out)).toBe(0);
      expect(open.logs.join('\n')).toContain('1 signed-off preview pilot');

      await writeJson(root, 'bad-config.json', {schemaVersion: 2, pilots: []});
      const bad = capture();
      expect(await main(['check-config', 'bad-config.json'], root, bad.out)).toBe(1);
      expect(bad.errors.join('\n')).toMatch(/Pilot config/);

      const tooMany = capture();
      expect(await main(['check-config', 'a', 'b'], root, tooMany.out)).toBe(1);
      expect(tooMany.errors.join('\n')).toContain('Usage:');

      const unknownCommand = capture();
      expect(await main(['rehearse-live'], root, unknownCommand.out)).toBe(1);
      expect(unknownCommand.errors.join('\n')).toContain('Unknown command');

      const noCommand = capture();
      expect(await main([], root, noCommand.out)).toBe(1);
      expect(noCommand.errors.join('\n')).toContain('Usage:');
    } finally {
      await rm(root, {recursive: true, force: true});
    }
  });
});
