# Preview pilot harness and B39 gate (B28)

This directory holds the **contract and harness** for the single Cardano preview rehearsal of the
core standing survey. It does not perform a live rehearsal by itself, does not sign or submit a
transaction, and does not certify accessibility. Those are human/operator steps recorded as
evidence, followed by a real sign-off comment on issue #33.

**Current status: live pilot blocked.** No approved/frozen core question set, funded preview
wallet/CIP-30 extension, Blockfrost preview credential, B32 survey form, screen-reader session or
human sign-off exists yet. Therefore `config/survey-pilot.json` has `pilots: []`, the test suite's
synthetic fixture is never canonical evidence, and **B39 remains blocked**. Do not invent preview
transaction references, screen-reader results or approver names.

## What is implemented

- `candidate.ts` validates a supplied JSON candidate and constructs a CIP-179 v5 definition via
  B24's `buildDefinition`, rejecting non-core horizons, unsupported question shapes, malformed
  presentation data and URLs outside the reviewed preview/mainnet profile. It emits the exact
  presentation bytes, exact label-17 operation-0 metadata CBOR and a frozen question-set
  fingerprint (`BLAKE2b-256`) over the v5 profile, `end_epoch` 2000, Keyholder-only public mode,
  presentation bytes hash and every question's tag/constraints/required/schema hash. Owner,
  definition epoch and hosting profile are deliberately excluded so preview and mainnet
  candidates of the same frozen set have the same fingerprint.
- `evidence.ts` strictly validates a `PilotRecord` and `config/survey-pilot.json`:
  - preview-only definition/response/tally/render references;
  - `end_epoch` 2000, core registry entry, matching owner/epoch/survey ref;
  - tally configuration includes that survey ref at epoch 2000;
  - the tally's `definitionHash` equals the hash of the constructed candidate, so the definition
    read from chain has the reviewed question types, constraints, owner and presentation anchor;
  - the generated preview aggregate is interim response-time-only and contains the audited,
    counted Keyholder response at the recorded transaction/index/credential;
  - publication and dashboard resolution accept the aggregate;
  - the recorded VoiceOver/NVDA pass proves `completed` and `submitted` with the response
    transaction, build commit, route and date;
  - sign-off names approvers, date, issue #33 comment permalink, what was tested and what changed,
    and cannot predate the screen-reader pass or the recorded tally (dates are UTC).
- `assertPilotGate` (and the CLI `gate` command) refuses every mainnet candidate unless a valid
  signed-off preview record matches the exact frozen fingerprint, its preview definition is the
  current, non-cancelled epoch-2000 core in the canonical registry with matching owner, epoch and
  question option counts, and mainnet ownership is a native script.
- `scripts/survey/pilot.ts` (B24-B27 harness CLI) exposes candidate construction, record
  verification, the mainnet gate and config validation. `candidate` refuses mainnet inputs until
  the gate passes; the CLI only writes local construction artifacts and never edits canonical
  registry/tally/config files.
- `src/survey/manifest/publication.ts` lets numeric questions (tally `method` 4) omit
  `optionCount`, because they emit observed value rows. Every other question's rows must fall
  within its registered count.

## Candidate input

The operator supplies a candidate JSON file from the approved source; this harness never invents
one and the repository keeps none. Its shape matches `PilotCandidateInput` in `types.ts`:

- `network`: `"preview"` or `"mainnet"`; `owner`: `{type: "key" | "script", hash: <lowercase
28-byte hex>}` (mainnet requires `script`); `currentEpoch` integer below `endEpoch`; `endEpoch`
  exactly `2000`.
- `presentationUri`: a clean HTTPS URL under the selected profile's own origin and base path
  (see `config/profiles.ts`) on its reviewed `/survey/` route, naming a file below that route.
- `presentation`: exact CIP-179 v5 English presentation with one prompt per question.
- `questions`: tags `0..6` matching the locked subset, with `options`, `min`/`max`, numeric
  `range`, `budget`, rating `scale`/`requireAll`, optional `required`. Free-text tag `0` uses the
  canonical profile free-text schema anchor.

## Live preview pilot procedure (once humans supply the blocked inputs)

Until the human gate owner approves the candidate and real evidence, do not copy synthetic values
into committed registry, tally or pilot configuration. Perform the preview run only with real
inputs and review the resulting PR.

1. Construct locally from the supplied candidate file:

   ```sh
   cd docs
   npm run survey:pilot -- candidate /path/outside/repo/candidate.json /tmp/preview-pilot
   ```

   This writes exact `presentation.json`, exact `definition-metadata.cbor` and
   `candidate-manifest.json` (`fingerprint`, `presentationHash`, `presentationUri`). Publish
   `presentation.json` byte-identically at `presentationUri` **before** signing and verify a remote
   fetch hashes to `presentationHash`. Never re-serialize fetched JSON. For a `mainnet` candidate,
   `candidate` runs the same B39 gate before writing anything and fails closed unless matching
   signed-off preview evidence exists (`--pilot-config` and `--registry` override the defaults).

2. On Cardano preview, sign and submit the definition transaction containing label-17 operation 0
   with `definition-metadata.cbor` from the owner credential matching the candidate. Confirm
   inclusion and record `txid#local-index` (index `0` for the single definition in this batch),
   defined epoch and owner.
   The definition owner must prove ownership under CIP-179 mechanism A. All mainnet
   construction/signing tooling must call `assertPilotGate`; preview construction is allowed.
3. After the approved preview definition exists, record its reviewed preview ref in the preview
   tally configuration through the normal reviewed PR process (never put test refs or any mainnet
   ref there). Capture a response from a Keyholder payment credential on preview with the B32
   survey form, submit it, and confirm the response transaction. Record its `txid`, payload array
   index, Keyholder credential hash and approved moderation IDs if free text should render.
4. Run the B26 preview tally with `BLOCKFROST_PREVIEW_PROJECT_ID` and verify the generated
   `generated/survey-preview/aggregate.json` is interim, response-time-only, has Keyholder
   participation, the recorded response counted as `valid`, and the preview presentation anchor was
   fetched from the preview profile origin. Do not publicize pending/free-text without moderation.
5. Complete the real VoiceOver or NVDA pass over the built preview flow. It must complete and
   submit the whole survey. Record reader/version, browser, OS, operator, test date, built commit
   SHA, exact preview URL and the submitted response transaction. A simulation is not a pass.
   Current blocker: B32 survey form UI has not been built and no screen-reader session exists.
6. Render the results dashboard from the committed/generated preview aggregate using the normal
   build profile and record its preview URL. Confirm the resolved page matches the tally.
7. Assemble a `PilotRecord` JSON (see `types.ts`) using the real candidate fingerprint, definition
   and response refs, tally block/time, render URL, screen-reader evidence and human sign-off. The
   sign-off must already be a real comment on
   `https://github.com/lidonation/cardano-db-sync/issues/33#issuecomment-...` stating who approved,
   what was tested and what changed. Do not fabricate any field.
8. Validate the record against the constructed preview candidate and live files, then add it to
   `config/survey-pilot.json` only with the human approval:

   ```sh
   npm run survey:pilot -- verify-run /path/to/candidate.json /path/to/record.json \
     --registry src/survey/manifest/registry.json \
     --tally-config config/survey-tally.json \
     --aggregate generated/survey-preview/aggregate.json
   npm run survey:pilot -- check-config
   ```

   `verify-run` fails on any mismatch or noncanonical field. `PilotRecord` validation is structural
   and consistency-based; a human reviewer still confirms on-chain refs and the sign-off comment
   are genuine before merging them.

9. The mainnet workflow must pass the gate before any mainnet definition is signed. Both `gate`
   and `candidate` enforce it (the latter refuses to write `definition-metadata.cbor` for mainnet
   without a passing gate):

   ```sh
   npm run survey:pilot -- gate /path/to/mainnet-candidate.json
   ```

   Defaults are `config/survey-pilot.json` and `src/survey/manifest/registry.json`; override with
   `--pilot-config` or `--registry`. A non-zero exit is a hard block. No mainnet question-set
   signing/registration path may bypass `assertPilotGate` / this CLI gate.

## Explicit blockers recorded

- Real preview `construct → sign → confirm → tally → render` run: **not performed**; missing
  funded preview wallet/CIP-30 extension, preview Blockfrost credential, approved/frozen candidate
  and B32 survey form. No real preview txids exist.
- Screen-reader pass over the live flow: **not performed**; no VoiceOver/NVDA operator session and
  the B32 live form is absent. A11Y-10 is unverified.
- Question-set sign-off in issue #33: **not recorded**; no named human approver or approved frozen
  candidate exists. Therefore `config/survey-pilot.json` is empty and B28/B39 gate is closed.

## Fixture rehearsal and verification

Unit tests build a clearly synthetic fixture in `test/unit/survey-pilot-fixture.ts` (never
committed as canonical data) and prove:

- candidate construction, deterministic metadata, frozen fingerprint sensitivity and URL/profile
  rejection (`survey-pilot-candidate.test.ts`);
- evidence/sign-off validation, mismatch rejection, gate blocking/pass, and committed canonical
  emptiness (`survey-pilot-evidence.test.ts`);
- CLI construct/verify/gate/check-config behavior (`survey-pilot-cli.test.ts`);
- a full synthetic rehearsal across B24 batches, the guarded B25 wallet boundary (simulated),
  B26 tally, B27 registry/publication and the B44-f dashboard build plugin
  (`survey-pilot-rehearsal.test.ts`).

Run targeted tests with `npx vitest run test/unit/survey-pilot-*.test.ts` from `docs/`. The fixture
does not claim a real preview transaction, wallet compatibility, screen-reader result or sign-off.
