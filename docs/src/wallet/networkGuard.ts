import type {CardanoNetwork} from '../../config/profiles';

/**
 * ENV-2 — wallet network mismatch is a hard block (used by the guarded CIP-30 session).
 *
 * CIP-30 `getNetworkId()` returns 1 for mainnet and 0 for every testnet, so a wallet on preprod
 * passes a preview build here. That is as far as CIP-30 can see; it still stops the case that
 * costs real ADA, a mainnet wallet on the preview site.
 */

/** CIP-30 network id each build network expects. */
export const CIP30_NETWORK_ID: Readonly<Record<CardanoNetwork, number>> = Object.freeze({
  mainnet: 1,
  preview: 0,
});

/** The part of the CIP-30 wallet API the guard needs. */
export interface Cip30NetworkApi {
  getNetworkId(): Promise<number>;
}

function describeNetworkId(id: unknown): string {
  if (typeof id !== 'number' || !Number.isInteger(id)) {
    return 'a network it could not identify';
  }
  if (id === CIP30_NETWORK_ID.mainnet) {
    return 'Cardano mainnet';
  }
  if (id === CIP30_NETWORK_ID.preview) {
    return 'a Cardano testnet';
  }
  return `an unknown network (id ${id})`;
}

/** The named error state the wallet flow shows when the wallet is on the wrong network. */
export class WalletNetworkMismatchError extends Error {
  readonly code = 'WALLET_NETWORK_MISMATCH';

  constructor(
    readonly expected: CardanoNetwork,
    /** Id from the wallet or one of its addresses; anything but the expected number is rejected. */
    readonly actualId: unknown,
  ) {
    super(
      `Your wallet is connected to ${describeNetworkId(actualId)}, but this site uses the ` +
        `Cardano ${expected} network. Switch your wallet to ${expected} and connect again. ` +
        'Transaction processing is blocked.',
    );
    this.name = 'WalletNetworkMismatchError';
  }
}

/**
 * Resolves when the wallet is on the build's network and rejects with
 * {@link WalletNetworkMismatchError} when it is not. Call it before constructing any transaction,
 * and again immediately before asking the wallet to sign: CIP-30 has no network-change event, so a
 * wallet can switch networks after connecting.
 * A wallet that cannot report its network rejects too, with the wallet's own error.
 */
export async function assertWalletNetwork(
  api: Cip30NetworkApi,
  network: CardanoNetwork,
): Promise<void> {
  const actualId: unknown = await api.getNetworkId();
  if (actualId !== CIP30_NETWORK_ID[network]) {
    throw new WalletNetworkMismatchError(network, actualId);
  }
}

/**
 * The network id in a CIP-19 address header: high nibble is the type, low nibble the network.
 * Only Shelley payment (0-7) and reward (14-15) addresses carry one; Byron (8) and reserved types
 * do not. Expects validated hex.
 */
export function addressNetworkId(addressHex: string): number | undefined {
  const header = Number.parseInt(addressHex.slice(0, 2), 16);
  const type = header >> 4;
  return type <= 7 || type >= 14 ? header & 0x0f : undefined;
}

/**
 * Throws {@link WalletNetworkMismatchError} unless the address itself belongs to the build's
 * network. `getNetworkId()` is only what the wallet says about itself at that moment; this checks
 * the data the transaction is built from. Expects validated hex. Like CIP-30, a header cannot tell
 * preview from preprod.
 */
export function assertAddressNetwork(addressHex: string, network: CardanoNetwork): void {
  const actualId = addressNetworkId(addressHex);
  if (actualId !== CIP30_NETWORK_ID[network]) {
    throw new WalletNetworkMismatchError(network, actualId);
  }
}
