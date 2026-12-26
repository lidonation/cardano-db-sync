# Docs site runbook

How the documentation site is built, deployed and watched, and the repository settings it depends
on. The workflows enforce what they can; the settings below are the part only a repository admin
can apply, so they are written down here (B41, SPECIFICATION §12).

## Deploys

One repository has one Pages site, so each repository publishes one profile (ENV-6):

| Repository                     | Branch                   | Profile | Environment    | URL                                           |
| ------------------------------ | ------------------------ | ------- | -------------- | --------------------------------------------- |
| `lidonation/cardano-db-sync`   | `release/community-site` | dev     | `github-pages` | https://lidonation.github.io/cardano-db-sync/ |
| `IntersectMBO/cardano-db-sync` | `master`                 | prod    | `production`   | https://dbsync.cardano.intersectmbo.org/      |

Both deploy jobs live in `.github/workflows/docs-site.yml`, run on a push after the **Docs CI
gate** passes, and never on a pull request or any other branch. Each asserts BLD-1: the published
tree is measured against the 1 GB Pages limit before upload, and the deploy against the 10-minute
Pages timeout after it. Both figures land in the job summary, followed by a deploy budget trend
table: the current run's size and timing plus up to five recent runs that deployed on the same branch,
fetched through the Actions API with the job's `actions: read` permission. The trend lookup is
best-effort — no token, an offline runner or an API failure leaves the gate result unchanged and
the summary says why the history is unavailable.

The production job only exists in effect once the site is merged upstream (B48); on the fork it
never runs.

## Legacy documentation parity

The **Legacy documentation parity (CON-6)** job is required by **Docs CI gate** and runs on
`doc/**` as well as docs edits. Run `npm run check:doc-parity` from `docs/` locally. Its report
lists all legacy headings, their destination definitions and accepted omission reasons. The CI
job writes it to the job summary and retains the `doc-parity-report` artifact for 14 days, even
when drift makes the check fail. Before B17 retires `doc/`, archive the green report summary and
links to the commit-pinned manifest and CI report in that PR's description. The checker is
read-only; review source and destination changes before updating the
[heading-level migration record](doc-parity.md). Existing annotation extraction checks remain
responsible for proving the committed Haddock artifact matches the Haskell sources.

## Repository settings

### Fork (`lidonation/cardano-db-sync`)

- **Settings → Pages → Build and deployment → Source:** GitHub Actions.
- **Settings → Pages → Custom domain:** none. The dev site stays on its `github.io` subpath, and the
  build emits no `CNAME` for it.
- **Settings → Environments → `github-pages` → Deployment branches and tags:** selected branches,
  with one rule, `release/community-site`. A deploy from any other branch is refused by GitHub even
  if a workflow asked for one.
- **Settings → Secrets and variables → Actions:** `CROWDIN_PROJECT_ID` and
  `CROWDIN_PERSONAL_TOKEN` for the translation sync (optional: without them it skips, ENV-5).

### Upstream (`IntersectMBO/cardano-db-sync`), at cutover (B48)

- **Pages → Source:** GitHub Actions. **Custom domain:** `dbsync.cardano.intersectmbo.org`, with
  "Enforce HTTPS" on once the certificate is issued. The production build also emits `CNAME`.
- **Environments → `production`:**
  - **Required reviewers:** the maintainers who approve production deploys. A deploy waits for one
    of them.
  - **Deployment branches and tags:** selected branches, one rule, `master`.
- DNS: a `CNAME` record for `dbsync.cardano.intersectmbo.org` pointing at `intersectmbo.github.io`.
  The sequence is B48's to rehearse.

## Scheduled-job alerts

Every scheduled docs workflow (the daily Crowdin download in `docs-i18n.yml`, chain snapshots in
`docs-chain-refresh.yml`, and later the survey tally) ends with the shared **Docs ops alert** job
(`.github/workflows/docs-ops-alert.yml`, NUM-4):

- When the watched job fails or is cancelled, it opens an issue titled
  `[ops-alert] <workflow> failed`, labelled `ops-alert`. If one is already open, it comments with
  the new run instead. Repository watchers are notified either way.
- When the job next succeeds, it comments with the recovering run and closes the issue.

**When an alert opens:** follow the run link and fix the cause, then re-run the workflow
(**Actions → the workflow → Run workflow**). Do not close the issue by hand; the successful run
closes it, which proves the job works again. The alert job reports on manual runs as well as
scheduled ones for exactly this reason (a manual run that fails comments on the issue too). While it stays open, the chain and survey figures on
the site are stale.

Schedules run only from the repository's default branch, and fork pull requests cannot read
Actions secrets, so nothing scheduled depends on a pull request (NUM-4).

## Chain snapshots (B23)

`docs-chain-refresh.yml` runs hourly at minute 17 on the **default branch only**. It makes
provider calls only when the configured network's snapshot has expired at an epoch boundary.
It has no PR trigger and manual recovery is also restricted to the default branch. The workflow
is dormant on `release/community-site` until promoted to the default branch; do not change the
repository default or branch protections to activate this feature.

An administrator may configure separate Blockfrost project IDs as Actions secrets:
`BLOCKFROST_PREVIEW_PROJECT_ID` and `BLOCKFROST_MAINNET_PROJECT_ID`. Each key must belong to its
named network. Never put keys in snapshots, `.env` committed to git, build customFields or the
browser. Missing keys are a successful, explicit `unconfigured` no-op. Last-good snapshots are
retained and become visibly stale; a fresh clone starts with named unavailable states.

For local acquisition, supply keys through the environment and run `cd docs && npm run chain:refresh`.
This writes only configured networks under `docs/generated/chain-*.json`; review the resulting
public data before committing it. Check provider height, current epoch/block/transaction counts
and epoch history against that network's provider dashboard/API. Storage/cost are **uncalibrated
estimates**, not comparable provider measurements; see [model assumptions](src/storage/README.md).
No live acquisition or secret setup is performed by the implementation PR.

A failed network never overwrites its old snapshot. Successful networks can still be committed
and rebuilt during a partially failing refresh; the run remains failed so B41's ops alert is
raised. A later successful run clears it. The job stages only the two snapshot files and pushes
without force. Branch-protection or push-race failures are reported rather than bypassed. If
protected branches disallow these commits, maintainers must choose an approved publication
route; no permission or protection settings are changed here.

After a snapshot commit, the workflow dispatches Docs CI on the same default branch so the site
consumes the new data: `GITHUB_TOKEN` pushes alone do not trigger push workflows.
Production accepts this dispatch only after the same successful CI gate, in the upstream
repository on `master`, and still waits for the existing `production` environment approval.
The fork publishes only `release/community-site`; an administrator would need an approved
default-branch/Pages policy alignment before its default-branch cron can publish there. This
PR does not change either repository setting. The refresh job
therefore needs `contents: write` and `actions: write`; its existing alert job needs `issues: write`.
No deployment or manual Actions job is executed by the implementation task. To recover after
merging to the default branch, use **Actions → Chain refresh → Run workflow**, selecting that
branch, then inspect the existing ops alert and generated snapshot diff.

## Running the alert drill

Proves the alert path end to end on demand (`.github/workflows/docs-ops-drill.yml`), for
example after changing the alert workflow:

1. Push any commit carrying the workflows to a branch named `ops-drill/<name>`, for example
   `ops-drill/seeded-failure`. Its stand-in job fails, and an `[ops-alert] Docs ops alert drill
failed` issue opens.
2. Push the same commit to `ops-drill/<name>-pass`. The stand-in job passes and the issue closes.
3. Delete both `ops-drill/*` branches.

## Budgets

| Limit                     | Where it is enforced                    |
| ------------------------- | --------------------------------------- |
| Published site under 1 GB | deploy job, `check-publish.mjs size`    |
| Deploy under 10 minutes   | deploy job, `check-publish.mjs elapsed` |
| Per-locale asset budget   | Docs CI, `check:budget` (PERF-1)        |

B38 replaces the asset budget's placeholder limits with the specification's. The deploy's size
and elapsed figures are recorded with `--record` for the trend table (`--trend`), which is
reporting only: the 1 GB and 10-minute checks remain the gates. Deploy steps pass
`github.token` as `GITHUB_TOKEN` and both deploy jobs grant `actions: read` for the lookup. The
budget tests cover a sparse tree seeded one byte past the default 1 GB limit, and trend rendering
from an injected Actions API (including offline and failed-lookup fallbacks).

### Route scoping (PERF-4)

Every Docusaurus build loads the `dbsync-route-scope` plugin (`plugins/route-scope`). During the
client compilation it records which scoped modules webpack placed in each chunk, then in
`postBuild` compares that graph against `.docusaurus/routesChunkNames.json` and
`client-manifest.json` for the locale being built. The build fails with the route, scope, chunk
file and module when:

- survey client code (`src/pages/survey`, `src/survey`, `src/survey-results` and generated
  survey-results artifacts) appears in a non-`/survey` route or in a global entry chunk;
- search client code (`src/search`, `src/components/SearchResult`) appears in any route's or
  entrypoint's eagerly loaded chunks. Search must stay lazy until its UI opens.

The check reads build output only and changes no emitted bytes; it runs for both profiles and
every locale. `test/unit/route-scope.test.ts` proves detection with synthetic leaking fixtures
and a real webpack compilation. The build also fails when an entrypoint has no chunks in the
manifest or no survey module was captured, so moved sources cannot switch the check off. No page
imports the search client until the search UI (B31) lands; until then the search rule has nothing
to match. Chunks a route imports lazily, the 404 page's included, are not checked.

### Weekly repository activity refresh (B52)

GitHub only runs scheduled workflow definitions from the default branch. Once the B52
change is merged into `release/community-site`, copy `.github/workflows/docs-weekly-dispatch.yml`
to the fork's default branch as `.github/workflows/docs-site.yml` via its normal review process.
That name registers the workflow on the default branch, which GitHub requires for dispatch. Its
weekly schedule dispatches `docs-site.yml` at `release/community-site`; that run executes the
docs gate and deploys the developer profile in the release branch's cache scope. Merely adding `schedule` on the release branch does not enable a schedule. The workflow
checks out upstream `master` with full history and caches the last good public data and local
avatar assets. When the checkout or GitHub API is unavailable, builds use the last valid cache;
without one, the page names the data as unavailable. No profile locations or emails are stored in
the cache. Routine `docs/` changes continue to trigger the existing push workflow.
The plugin exposes the full location-free snapshot at
`@generated/repository-activity/default/history.json` for build-time chart and activity
consumers; the Ecosystem page imports only the compact summary. Aggregate history before
shipping future charts so the site stays within its existing payload limits.

### Roadmap project snapshot (B55)

On 2026-10-29 the public project 8 page exposed an exact total of 108 and status groups
(3 unset, 1 In Progress, 104 Done). Its HTML contained only 29 records; the Done group
indicated more pages. Its anonymous `memexes/6909988/paginated_items` JSON endpoint returned
100 and 8 records using `after` cursors. As a one-time cross-check, the 108 distinct items
were compared by content ID to all pages of GitHub's authenticated `projectV2` GraphQL API:
Status, Performance and Release Planned agreed for every item. The objective totals were
Sync speed 11/12, Memory 5/5, Modularity 4/4 and Disk space 1/1.

This endpoint and the page's embedded JSON are undocumented and may change. The build does not
send a credential to it. It validates field definitions and each value, page cursors, exact totals,
unique item IDs and the status groups; an inconsistency is rejected. This is not a transactional
snapshot: a concurrent change that preserves all checked totals could still escape detection. If
retrieval fails or the format changes, the last valid Actions cache is used; without one, the page
shows an explicit unavailable state. The snapshot date is displayed. Revisit #101 with Intersect
if the public endpoint becomes unreliable. Weekly rebuilds require installing the existing
weekly-dispatch workflow on the default branch as described above; a release-branch schedule alone
cannot fire.

Anonymous roadmap retrieval has a 60-second snapshot deadline, a 15-second per-request
limit, a 5 MiB decoded response-body limit and a 20 MiB cumulative body limit. These
limits include all pagination; exceeding one takes the same last-good-cache or unavailable
path as a failed request, rather than keeping a build waiting on an unstable endpoint.

### Headless prose search (B20)

The production and development builds emit one Pagefind 1.5.2 index for each Docusaurus
`(version, locale)` under the locale's `pagefind/<version>/` directory, with one shared runtime per locale. Only rendered docs
are indexed, not navigation or redirects. The build fails if indexing fails. The engine is minified for a same-origin module worker using Pagefind's public instance API,
with no second engine copy for main-thread fallback. Errors and warnings are retained; verbose
console logging is removed. Browsers must support module workers. Worker failure or a 30-second
request timeout rejects the query and allows a retry, rather than weakening the page CSP.
The Pagefind UI and highlighter are not shipped: the planned search interface consumes the headless API.

Use `bundlePath` from `src/search/version.ts` with the active locale base URL and Docusaurus
version name, then `loadProseApi` and `searchProse` from `src/search/prose.ts`. The latter
serializes searches and returns independent hydrated results, including heading-level `sub_results`.
Repeated queries reuse the active worker and its cache. A bundle change or failure resets it;
failed hydration drains every pending result before the next bundle can begin.
Load it only when a prose query is needed. Pagefind's actual 1.5.2 option is `basePath` (not
`bundlePath`); the adapter also prevents profile/locale prefixes being duplicated in results.
Treat returned excerpts as untrusted HTML when rendering. Run `npm run test:pagefind:built`
for real-browser indexing, identifier, version-isolation, CSP and reproducibility regressions.
After building both profiles, run `npm run test:pagefind:profiles` to query their actual indexes
under the emitted CSP in all five locales.

## Page matrix (B37)

`npm run test:matrix` checks eight pages in four palettes at 375, 1024 and 1440 px: 96 cells. Each
cell runs axe (WCAG 2.2 A and AA), measures every visible text node and placeholder against the
surface it is painted on (FLOOR-1, FLOOR-2), and compares a 900 px high screenshot with
`test/matrix/baselines/<page>/<palette>-<width>.png`. `Docs CI gate` requires it.

The contrast measure follows opacity and covering pseudo-element fills. It measures an SVG label
against the page, not the shapes behind it, and fails on text over a background image.

It needs Docker. The browser runs in the Playwright image pinned by digest in
`scripts/visual-matrix.mjs`; change that digest in the same commit as `@playwright/test`, then
redraw the baselines. The image is `linux/amd64` everywhere, so an arm64 host emulates it.

After an intended visual change:

1. Run `npm run test:matrix -- --update-snapshots`. Add `-g landing` to redraw one page.
2. Look at every changed image before committing it with the change that caused it.

Without Docker, take the `*-actual.png` files from the failed job's `page-matrix-results` artifact.

The matrix builds the English developer profile with fixture activity and roadmap data. Numbers,
updates and survey results come from the development server's fixture routes, because their
committed data changes on a schedule. Add new pages to `PAGES` in `test/matrix/matrix.spec.ts`; the
search overlay (B31), a survey step (B32) and a config wizard step (B33) are still missing.

## Fork-only balanced Blacksmith CI

This is **fork-specific CI**. Do not include these workflows, selectors, tests or
this operating guidance in Intersect upstream contributions. GitHub-hosted
Ubuntu 24.04 is the default if the budget check is disabled, unavailable, stale,
invalid or not applicable. A balanced selection of Linux site, Haskell, format
and extractor jobs can run on Blacksmith; other jobs, deployment, publication,
translation, alerting and macOS remain on GitHub. This is an approximate split
by selected job count, not a guarantee of equal runtime or cost. The initial
Haskell mapping chooses GHC 9.12 for Blacksmith and leaves the other Linux
compiler variants on GitHub. Jobs and workflows that do not use this selector
remain GitHub-hosted. Each participating workflow also adds a short GitHub-hosted
selector job; the PR budget workflow adds another. These control jobs and any
fallbacks can offset queue savings, so monitor actual runner minutes and queue
times rather than assuming a strict 50/50 result.

### Required protected-token migration before enabling

The organization token can manage caches and testboxes and is highly privileged.
A **repository-level** Actions secret can be referenced by a contributor who can
change a same-repository workflow. Do not rely only on job `if` expressions to
protect it. An administrator must:

1. Disable the pilot with repository variable `BLACKSMITH_SITE_ENABLED=false`.
2. Create the GitHub Actions environment `blacksmith-usage`, configure **selected
   deployment branches** to allow only `release/community-site`, and verify PR
   merge refs and all other branches are not permitted. Do not use an unrestricted
   environment.
3. Create environment secrets `BLACKSMITH_ORG_TOKEN` (a newly issued Blacksmith
   organization token) and `BLACKSMITH_PR_SIGNING_KEY` (the Ed25519 private key
   matching `.github/scripts/blacksmith-pr-public.pem`). GitHub cannot copy the
   old repository secret. Never paste either secret into chat, workflow files or
   logs. Verify the public/private key pairing in a trusted environment.
4. Remove the repository-level `BLACKSMITH_ORG_TOKEN` and revoke the old token
   after verifying the new one. Neither `BLACKSMITH_ORG_TOKEN` nor
   `BLACKSMITH_PR_SIGNING_KEY` may exist as a repository- or organization-level
   secret available to untrusted workflows.
5. Verify the environment protection, token authentication, report and billing
   cycle; then set repository variables `BLACKSMITH_ORG` and
   `BLACKSMITH_SITE_ENABLED=true`. Set that flag back to `false` to make future
   eligible jobs use GitHub-hosted runners.

Trusted release pushes and the separate `pull_request_target` budget workflow
use only protected release-branch code in the restricted environment. The latter
never checks out or runs PR code. A PR workflow receives no Blacksmith token: it
reads a short-lived signed, non-secret decision artifact produced by the trusted
workflow. It validates the signature against the public key checked out from the
trusted base, repository, workflow path, event, base commit, exact PR/head SHA,
run ID and age. At runtime, the private signing key is available only in the
restricted environment. Missing, delayed, invalid or stale signals fall back to GitHub.
This depends
on GitHub granting the PR token read access to Actions metadata; if not available,
PR jobs simply fall back. PR workflow changes themselves can bypass application
routing and consume vendor capacity after normal GitHub approval: this guard is
not a security boundary or a hard spending limit.

The selector validates the raw Blacksmith Actions usage response for the exact
organization, installation and UTC-month window. It recognizes an explicitly
present numeric zero as a genuine reset but rejects a missing value, malformed
report, negative value, wrong identity, redirects or network errors. This uses a
vendor API observed in the CLI, **not a documented stable public contract**; if
it changes, the selector falls back to GitHub. `billing_minutes` are normalized
vCPU-minutes: 4,800 corresponds to 2,400 Linux x64 2-vCPU-equivalent minutes.
The 600-equivalent-minute buffer is best effort. The billing-cycle reset timezone,
pricing and reporting latency must be confirmed with Blacksmith; UTC calendar
months are an assumption, not a verified guarantee.

Usage can lag and concurrent runs may all start before reporting catches up.
Already queued Blacksmith jobs cannot automatically move to GitHub if capacity is
unavailable. Configure provider alerts and treat all routing as **best effort,
not a hard spend cap**. When the live service is unavailable, disable the flag
and investigate; do not weaken the usage or identity checks to force use.

### Updates subscriptions (B22 / META-7)

Every build derives one Updates dataset from this checkout's git history. The existing Updates
page consumes that JSON; RSS 2.0 and Atom 1.0 are emitted at `updates/rss.xml` and
`updates/atom.xml` under the active profile's base path. The Updates page advertises both with `rel=alternate`; unrelated pages do not carry subscription metadata.
Git subjects remain English source text in every locale, so all locales subscribe to the same
root feed, not translated copies.

Builds require a GitHub `origin` remote and **full history plus tags** (`fetch-depth: 0` in
Actions; `git fetch --unshallow --tags` for an existing shallow clone). A missing history fails
loudly instead of publishing a misleading empty feed. No API token or Haskell toolchain is needed.
Detached documentation fixtures may set `UPDATES_CHECKOUT` to the original full-history checkout;
normal builds use the parent of the site directory. The page and both feeds always share that source.
A development server pins the snapshot at startup; restart after committing or fetching tags.

- Stable three- or four-part numeric tags produce release events, including tags on release
  branches not merged into the site branch. Pre-release and experiment tags are excluded. Dates
  are tagger dates for annotated tags and commit dates for lightweight tags. Links target tag
  trees, which exist even when no GitHub Release was authored.
- First-parent migration-file changes under `schema/` produce schema events, dated by the commit,
  never by the filename's date. SQL test changes do not count.
- First-parent edits to `doc/*.md` (historical), `docs/docs/**/*.md[x]` or `Readme.md`, and changes
  to Haddock comment blocks in the extractor's Haskell source roots, produce documentation events.
  Continuation lines count; code-only edits do not. Each merge is one event per affected kind,
  not an event for every side-branch commit. Source links use the actual origin repository, even
  when a production-profile build is being rehearsed on the fork.
- Retention is bounded independently: the 50 newest dated numeric tags, and the last 50
  first-parent schema and documentation changes. The combined list sorts by UTC date and source
  ID. This keeps the subscription dataset within the existing per-locale asset budget. IDs come from the tag or commit, never position. XML IDs also include the kind so a commit
  changing schema and docs remains two distinct events. Only public subjects, dates, IDs and
  links are serialized; no author emails or repository paths.

The snapshot date is the latest source date (HEAD or a retained event), not the wall clock.
Repeating a build against unchanged history/tags/origin produces byte-identical feed data and XML.

## Survey tally and preview pilot

The read-only [B26 tally runbook](scripts/survey/README.md) covers per-network canonical reference
activation, exact-answer moderation, artifact semantics, provider bounds and recovery. The
**Survey tally** workflow is default-branch only, like chain refresh. Do not schedule feature
branch code with provider credentials. Empty configuration deliberately emits inactive aggregates;
B27/B28 must supply reviewed references and complete the preview pilot before activation.

The [B28 preview-pilot harness and B39 gate runbook](src/survey/pilot/README.md) documents
`npm run survey:pilot` (`candidate`, `verify-run`, `gate`, `check-config`), evidence/sign-off
validation and the mainnet refusal path. **The live preview pilot, live screen-reader pass and
issue #33 sign-off are not recorded**: no approved frozen question set, funded preview wallet,
provider credential, B32 survey form or human approver exists yet. `config/survey-pilot.json`
keeps `pilots: []`, canonical registry/tally configuration stays empty and B39 stays blocked
until real evidence is reviewed. The CLI never writes canonical files and synthetic fixtures are
test-only.
