# Guarded survey wallet boundary (B25)

`client.ts` is the browser-only CIP-30 boundary for the B32 survey composer. It has no SDK or
transaction-library dependency and is not imported by global chrome. No wallet screen is added
here: B32 owns the designed form, localized status copy and focus/error presentation.

## Integration contract

- Pass `customFields.profile.network` from Docusaurus to `connectWallet`. Never take the expected
  network from a selector, URL, browser storage or the wallet itself.
- Call `discoverWallets()` when the person opens or refreshes their wallet list. It reads
  `window.cardano` at call time, not module initialization. Any CIP-30 wallet the person has
  installed is supported: there is no wallet allowlist. An entry is listed when it has a name, a
  non-empty `apiVersion` and an `enable` function. Discovery does not enable a wallet or certify it.
  Render names as text, never HTML. Wallet-supplied icons are deliberately not returned or loaded.
- One wallet can appear under several ids: Yoroi injects `yoroi` and `secondfi` with the same name,
  and Begin also injects a `nami` alias. Key the list by id, not by name.
- Call `connectWallet(selectedId, network)` only after explicit selection. It enables that provider,
  validates the required API and checks its network. Store the resulting session in memory only.
- Call `session.signAndSubmit({build, assemble})` only on an explicit submit action. `build` receives
  a frozen snapshot containing network, UTxOs, change address and reward addresses. It never
  receives the privileged wallet API. CIP-30 returns CBOR hex strings.
- `build` owns valid transaction CBOR, input/address/network agreement, fees, outputs, metadata and
  label 17. B24 owns the CIP-179 payload and B32 integrates it. The adapter validates hex encoding,
  not ledger semantics. `assemble` must preserve the exact unsigned transaction body and merge
  the returned witness set; `signTx` does **not** return a complete signed transaction.
- The guard runs on connect, before reading inputs, after reading inputs immediately before build,
  immediately before sign, after sign before assembly and immediately before submit. A mismatch
  throws `WalletNetworkMismatchError` with code `WALLET_NETWORK_MISMATCH`; there is no override.
  Network lookup failures also block every downstream action.
- The change address and every reward address must carry the site's network in their CIP-19 header,
  whatever `getNetworkId()` reports. A mismatch is the same hard block before `build` runs. An
  address without a network id (Byron or a reserved type) is blocked there too, but as a
  `WalletError` with code `WALLET_ADDRESS_UNSUPPORTED`: switching networks would not fix it. UTxO
  addresses sit inside CBOR, so checking them stays with `build`. If `build` or `assemble` throws
  `WalletNetworkMismatchError`, it reaches the composer unchanged; any other error becomes a generic
  `WalletError`.
- Show named errors using the composer's localized error/status components. `WalletErrorCode` lists
  every `WalletError` code. Do not render or log raw extension `info`, addresses, UTxOs, transaction
  bytes or wallet secrets. The adapter's error messages are safe fallback text, not the final
  localized UI dictionary.
- Disconnect the old session on wallet selection changes, route exit and component unmount. A
  pending operation checks local invalidation after each await before its next side effect. Reject
  overlapping submissions. Any failed operation invalidates the session and requires reconnection;
  account-change and access-revocation errors never trigger automatic `enable` or signing retries.
- Disconnect is local only. CIP-30 has no standard permission-revocation call. Revoke site access
  in the wallet itself if needed. A wallet prompt already opened cannot be cancelled by this API;
  a transaction already handed to `submitTx` cannot be recalled. A successful in-flight submit
  still returns its hash. On submission failure or an invalid hash, check wallet history before
  any retry: rejection does not prove a transaction was never broadcast.

CIP-30 `getNetworkId()` distinguishes mainnet (`1`) from testnet (`0`), **not preview from preprod**.
Do not present it as proof of the particular testnet. Rechecking reduces stale-network risk but
cannot make the wallet's selected network atomic with a later call. The builder must encode the
correct network and the wallet/ledger must validate it. The adapter cannot protect against a
compromised extension or compromised same-origin composer code.

## Verification and SEC-7 release gate

`test/unit/wallet.test.ts` exercises discovery, denial, malformed APIs/data, both network mismatch
directions, changes during every asynchronous stage, disconnects, overlap protection, witness
assembly and submission errors. Existing network guard tests cover malformed network IDs.

After building both profiles, run:

```sh
cd docs
npm run build
npm run test:wallet:built
```

The built-browser regression serves the actual adapter as same-origin test modules on the real
built `survey/results` page, with its unmodified generated CSP. Its bridge and transaction bytes
are **simulated**. It proves browser execution and network blocking under that policy, not real
extension injection, valid CIP-179 CBOR, ledger acceptance or a preview end-to-end survey.
The test route is intercepted by Playwright only and never enters either published profile.

### SEC-7 status

**Injection: verified in Chromium. Enable, network, signing and submission: not verified.**

Measured 2026-12-26 with the real Chrome Web Store extensions, a clean browser profile for each,
Chromium 141.0.7390.37 on macOS 27.3, and the preview and production builds of `07f9850e` with their
CSP unmodified. Each wallet was checked on a direct load of `survey/results` and after client-side
navigation from `docs/intro`. Results were the same in both builds and on both paths.

| Wallet           | Version   | Injected ids        | `apiVersion`     | `window.cardano` present      | CSP violations |
| ---------------- | --------- | ------------------- | ---------------- | ----------------------------- | -------------- |
| Eternl           | 2.4.3.3   | `eternl`            | `0.1.0`          | yes                           | none           |
| Lace             | 2.5.3     | `lace`              | `0.1.0`          | yes                           | none           |
| VESPR            | 300.4.3.0 | `vespr`             | `0.1.0`          | yes                           | none           |
| Yoroi (SecondFi) | 10.4.35   | `yoroi`, `secondfi` | `1`              | yes, once its connector is on | none           |
| Typhon           | 3.2.38    | `typhoncip30`       | `0.1.0`          | yes                           | none           |
| NuFi             | 37.0.0    | `nufi`              | `1.1.0`          | yes                           | none           |
| Begin            | 2.6.3     | `begin`, `nami`     | `2.6.3`, `0.1.0` | yes                           | none           |

- The same pages blocked an inline script, so the policy was enforced. A run with no extension found
  no `window.cardano`.
- **No CSP relaxation is needed in Chromium.** Lace declares a main-world content script. Eternl,
  VESPR, Yoroi, Typhon and Begin append a `chrome-extension:` script to the page, and Chromium ran it
  under `script-src 'self'`. NuFi's method was not identified from its bundle.
- Yoroi's dApp connector is off in a fresh install and it injects nothing until it is turned on. The
  measurement turned it on through the extension's own storage. Wallet help text should say so.
- The seven wallets are a sample, not a support list. Firefox and Safari were not tested, and neither
  were `enable`, `getNetworkId`, the network block, signing or submission with a real wallet: no
  wallet was created or funded. Those stages are **blocked**, not passed.

To finish SEC-7, or to check another wallet, a release tester completes this protocol:

1. Record wallet name, extension store ID, wallet version, browser/version, OS, build commit,
   profile/network, tested URL, date and the exact CSP meta content. Use a clean profile and the
   actual extension, not a `window.cardano` fixture. Never record seed phrases or private keys.
2. Build the **production profile**, serve it locally, and load the survey page directly. Confirm
   the CSP precedes all scripts; confirm the wallet's own `window.cardano.<id>` appears, enable
   succeeds and `getNetworkId()` works. Record CSP violations and the extension's injection
   mechanism from its reviewed source/manifest or browser evidence; do not infer compatibility
   from the CIP alone. Repeat by navigating from a docs page.
3. Connect the wallet on testnet to the mainnet-profile page and on mainnet to the preview-profile
   page. Both must produce the named hard block without calling build, sign or submit. Switch
   networks after connection and during construction; verify the same block before signing.
   Check the displayed error and recovery with keyboard and assistive technology in B32.
4. With B24/B32's real survey builder integrated, use only a disposable funded **preview** wallet.
   Exercise the same strict production CSP on the preview-profile survey page, build the actual
   label-17 response, sign, assemble witnesses and submit. Record the public preview transaction
   hash and verify its payload/network on-chain. Also verify injection/enable on the production
   profile; do not spend mainnet ADA just to test the CSP.
5. Record each stage as pass/fail/blocked with evidence. A missing extension, locked wallet or
   missing builder is **blocked**, never pass. Hand the results to a maintainer to record in issue
   #30. The issue remains open until its entire DoD is met, including the actual per-wallet spike.

If a real wallet fails injection, follow `docs/SECURITY.md`: investigate first. Only the survey
route may gain a justified extension-scheme allowance; full-page navigation both into and out of
that route must accompany it. Do not loosen global CSP, allow inline scripts or load wallet CDNs.

Protocol source: [CIP-30](https://cips.cardano.org/cip/CIP-0030), especially `enable`,
`getNetworkId`, `APIError.AccountChange`, `signTx` and `submitTx`; site ENV-2, SEC-6, SEC-7, SEC-8.

`apiVersion` does not select wallets. The CIP specifies `1`, but the wallets above report four
different values and Begin reports its own app version. The required methods and the network are
validated after explicit enable instead.
