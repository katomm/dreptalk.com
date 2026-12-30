import { describe, it, expect, vi } from 'vitest';
import { createKoiosClient } from './client.js';

function client(body: unknown) {
  const fetchImpl = vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }));
  return { fetchImpl, koios: createKoiosClient({ baseUrl: 'https://k.test/api/v1', fetchImpl }) };
}
const call = (f: ReturnType<typeof vi.fn>) => {
  const [url, init] = f.mock.calls[0] as [string, RequestInit];
  return { url, body: init.body ? JSON.parse(String(init.body)) : null, method: init.method };
};

describe('treasury contract Koios calls', () => {
  it('pages account transactions', async () => {
    const { fetchImpl, koios } = client([{ tx_hash: 'a' }, { tx_hash: 'b' }]);
    expect(await koios.accountTxHashes('stake1x', 1000)).toEqual(['a', 'b']);
    const c = call(fetchImpl);
    expect(c.method).toBe('GET');
    expect(c.url).toContain('/account_txs?_stake_address=stake1x');
    expect(c.url).toContain('limit=1000');
    expect(c.url).toContain('offset=1000');
    // Koios rejects an order column that is not selected (400, column does not exist).
    expect(c.url).toContain('select=tx_hash,block_time');
    expect(c.url).toContain('order=block_time.asc');
  });

  it('reads transaction metadata', async () => {
    const { fetchImpl, koios } = client([{ tx_hash: 'a', metadata: { '1694': { instance: 'x' } } }, { tx_hash: 'b', metadata: null }]);
    expect(await koios.txMetadata(['a', 'b'])).toEqual([{ tx_hash: 'a', metadata: { '1694': { instance: 'x' } } }, { tx_hash: 'b', metadata: null }]);
    expect(call(fetchImpl).body).toEqual({ _tx_hashes: ['a', 'b'] });
  });

  it('lists the UTxOs holding an asset', async () => {
    const { fetchImpl, koios } = client([{ datum_hash: 'dh', inline_datum: null, tx_hash: 't' }]);
    expect(await koios.assetUtxos('pol', '5245')).toEqual([{ datum_hash: 'dh', inline_datum: null }]);
    expect(call(fetchImpl).body).toEqual({ _asset_list: [['pol', '5245']] });
  });

  it('reads a datum value', async () => {
    const { fetchImpl, koios } = client([{ datum_hash: 'dh', value: { constructor: 0, fields: [] } }]);
    expect(await koios.datumValue('dh')).toEqual({ constructor: 0, fields: [] });
    expect(call(fetchImpl).body).toEqual({ _datum_hashes: ['dh'] });
    const empty = client([]);
    expect(await empty.koios.datumValue('dh')).toBeNull();
  });

  it('reads the registry mint', async () => {
    const { fetchImpl, koios } = client([{ minting_tx_hash: 'm', minting_tx_metadata: { '1694': { body: {} } } }]);
    expect(await koios.registryMint('pol', '5245')).toEqual({ mintTx: 'm', mintMetadata: { '1694': { body: {} } } });
    expect(call(fetchImpl).body).toEqual({ _asset_list: [['pol', '5245']] });
    const none = client([]);
    expect(await none.koios.registryMint('pol', '5245')).toEqual({ mintTx: null, mintMetadata: null });
  });

  it('reads which stake accounts a transaction withdraws from', async () => {
    const { fetchImpl, koios } = client([
      { tx_hash: 'a', withdrawals: [{ amount: '5', stake_addr: 'stake1x' }] },
      { tx_hash: 'b', withdrawals: null },
    ]);
    expect(await koios.txWithdrawals(['a', 'b'])).toEqual([
      { tx_hash: 'a', stakeAddresses: ['stake1x'] },
      { tx_hash: 'b', stakeAddresses: [] },
    ]);
    const body = call(fetchImpl).body;
    expect(body._tx_hashes).toEqual(['a', 'b']);
    expect(body._withdrawals).toBe(true);
    expect(body._inputs).toBe(false);
  });

  it('reads contract balances', async () => {
    const { fetchImpl, koios } = client([{ stake_address: 's', utxo: '5', rewards_available: 7 }]);
    expect(await koios.accountBalances(['s'])).toEqual([{ stakeAddress: 's', utxo: '5', rewards: '7' }]);
    expect(call(fetchImpl)).toEqual({ url: 'https://k.test/api/v1/account_info?select=stake_address,utxo,rewards_available', method: 'POST', body: { _stake_addresses: ['s'] } });
  });

  it('asks only for the given policies', async () => {
    const { fetchImpl, koios } = client([{ stake_address: 's', policy_id: 'a', asset_name: '01', quantity: '9' }, { stake_address: 's', policy_id: 'b', asset_name: null, quantity: '1' }]);
    expect(await koios.accountAssetsOf(['s'], ['a', 'b'])).toEqual([
      { stakeAddress: 's', assetId: 'a.01', quantity: '9' },
      { stakeAddress: 's', assetId: 'b.', quantity: '1' },
    ]);
    expect(call(fetchImpl)).toEqual({ url: 'https://k.test/api/v1/account_assets?policy_id=in.(a,b)&select=stake_address,policy_id,asset_name,quantity', method: 'POST', body: { _stake_addresses: ['s'] } });
  });

  it('reads treasury donations and asks nothing for no transactions', async () => {
    const { fetchImpl, koios } = client([{ tx_hash: 't', treasury_donation: '3' }, { tx_hash: 'u', treasury_donation: null }]);
    expect(await koios.txDonations([])).toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await koios.txDonations(['t', 'u'])).toEqual([{ txHash: 't', donation: '3' }, { txHash: 'u', donation: '0' }]);
    const c = call(fetchImpl);
    expect(c.url).toBe('https://k.test/api/v1/tx_info?select=tx_hash,treasury_donation');
    expect(c.body).toEqual({
      _tx_hashes: ['t', 'u'], _inputs: false, _metadata: false, _assets: false, _withdrawals: false, _certs: false, _scripts: false, _bytecode: false,
    });
  });
});
