import {describe, expect, it} from 'vitest';

import {
  CIP30_NETWORK_ID,
  WalletNetworkMismatchError,
  assertAddressNetwork,
  assertWalletNetwork,
} from '../../src/wallet/networkGuard';

const wallet = (id: number) => ({getNetworkId: async () => id});

describe('ENV-2: wallet network guard', () => {
  it('uses the CIP-30 network ids', () => {
    expect(CIP30_NETWORK_ID).toEqual({mainnet: 1, preview: 0});
  });

  it.each([
    ['preview', 0],
    ['mainnet', 1],
  ] as const)('lets a %s wallet through on a %s build', async (network, id) => {
    await expect(assertWalletNetwork(wallet(id), network)).resolves.toBeUndefined();
  });

  it('rejects a mainnet wallet on the preview build with a named, clear error', async () => {
    const error = await assertWalletNetwork(wallet(1), 'preview').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(WalletNetworkMismatchError);
    expect(error).toMatchObject({
      name: 'WalletNetworkMismatchError',
      code: 'WALLET_NETWORK_MISMATCH',
      expected: 'preview',
      actualId: 1,
    });
    expect((error as Error).message).toBe(
      'Your wallet is connected to Cardano mainnet, but this site uses the Cardano preview ' +
        'network. Switch your wallet to preview and connect again. Transaction processing is blocked.',
    );
  });

  it('rejects a testnet wallet on the mainnet build', async () => {
    await expect(assertWalletNetwork(wallet(0), 'mainnet')).rejects.toThrow(
      /connected to a Cardano testnet, but this site uses the Cardano mainnet network/,
    );
  });

  it('rejects a network id CIP-30 does not define', async () => {
    await expect(assertWalletNetwork(wallet(7), 'preview')).rejects.toThrow(
      /an unknown network \(id 7\)/,
    );
  });

  it('fails closed when the wallet cannot report its network', async () => {
    const broken = {getNetworkId: () => Promise.reject(new Error('wallet locked'))};
    await expect(assertWalletNetwork(broken, 'preview')).rejects.toThrow('wallet locked');
  });

  it.each([['1'], [undefined], [1.5], [Number.NaN]])(
    'rejects a wallet that returns %s instead of a CIP-30 network id, without naming a network',
    async (bad) => {
      const liar = {getNetworkId: async () => bad as unknown as number};
      const error = await assertWalletNetwork(liar, 'preview').catch((e: unknown) => e);
      expect(error).toBeInstanceOf(WalletNetworkMismatchError);
      expect((error as Error).message).toMatch(/connected to a network it could not identify/);
    },
  );
});

describe('ENV-2: address network guard', () => {
  // CIP-19 header: high nibble is the address type, low nibble the network id.
  it.each(['00', '10', '20', '30', '40', '50', '60', '70', 'e0', 'f0', 'E0'])(
    'accepts testnet header %s on preview and blocks it on mainnet',
    (header) => {
      expect(() => assertAddressNetwork(`${header}aa`, 'preview')).not.toThrow();
      expect(() => assertAddressNetwork(`${header}aa`, 'mainnet')).toThrow(
        /connected to a Cardano testnet/,
      );
    },
  );

  it.each(['01', '61', 'e1', 'F1'])(
    'accepts mainnet header %s on mainnet and blocks it on preview',
    (header) => {
      expect(() => assertAddressNetwork(`${header}aa`, 'mainnet')).not.toThrow();
      expect(() => assertAddressNetwork(`${header}aa`, 'preview')).toThrow(
        WalletNetworkMismatchError,
      );
    },
  );

  // Byron (0x82) and reserved types carry no network id. 0x80 and 0x81 would look like a match if
  // only the low nibble were read.
  it.each(['82', '80', '81', '90', 'd1'])(
    'fails closed on header %s without naming a network it cannot know',
    (header) => {
      for (const network of ['preview', 'mainnet'] as const)
        expect(() => assertAddressNetwork(`${header}aa`, network)).toThrow(
          /connected to a network it could not identify/,
        );
    },
  );

  // An address left in its CBOR byte-string wrapper (0x58) reads as a pointer address on network 8.
  it('fails closed on a CBOR-wrapped address', () => {
    for (const network of ['preview', 'mainnet'] as const)
      expect(() => assertAddressNetwork('581d60aa', network)).toThrow(
        /an unknown network \(id 8\)/,
      );
  });
});
