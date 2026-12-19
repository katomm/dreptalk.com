import { describe, it, expect, vi } from 'vitest';
import { createKoiosClient } from './client';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('createKoiosClient.totals', () => {
  it('requests a specific epoch when given one', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse([{ epoch_no: 540, treasury: '111', reserves: '222' }]),
    );
    const client = createKoiosClient({ baseUrl: 'https://api.koios.rest/api/v1', fetchImpl });

    const row = await client.totals(540);

    expect(row).toEqual({ epochNo: 540, treasuryLovelace: '111', reservesLovelace: '222', circulationLovelace: null, supplyLovelace: null });
    const url = fetchImpl.mock.calls[0][0] as string;
    expect(url).toContain('/totals?');
    expect(url).toContain('_epoch_no=540');
  });

  it('keeps the newest-first single-row behavior without an epoch', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse([{ epoch_no: 541, treasury: '1', reserves: '2' }]),
    );
    const client = createKoiosClient({ baseUrl: 'https://api.koios.rest/api/v1', fetchImpl });

    await client.totals();

    const url = fetchImpl.mock.calls[0][0] as string;
    expect(url).toContain('order=epoch_no.desc');
    expect(url).toContain('limit=1');
  });

  it('parses circulation when Koios provides it', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse([{ epoch_no: 540, treasury: '111', reserves: '222', circulation: '333' }]),
    );
    const client = createKoiosClient({ baseUrl: 'https://api.koios.rest/api/v1', fetchImpl });
    const row = await client.totals(540);
    expect(row?.circulationLovelace).toBe('333');
  });

  it('tolerates a missing circulation field', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse([{ epoch_no: 540, treasury: '111', reserves: '222' }]),
    );
    const client = createKoiosClient({ baseUrl: 'https://api.koios.rest/api/v1', fetchImpl });
    const row = await client.totals(540);
    expect(row?.circulationLovelace).toBeNull();
  });
});

describe('createKoiosClient.firstDrepPowerEpoch', () => {
  it('asks for the oldest summary row and returns its epoch', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse([{ epoch_no: 507, amount: '123', dreps: 10 }]),
    );
    const client = createKoiosClient({ baseUrl: 'https://api.koios.rest/api/v1', fetchImpl });

    expect(await client.firstDrepPowerEpoch()).toBe(507);
    const url = fetchImpl.mock.calls[0][0] as string;
    expect(url).toContain('/drep_epoch_summary?');
    expect(url).toContain('order=epoch_no.asc');
    expect(url).toContain('limit=1');
  });

  it('returns null on an empty result', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse([]));
    const client = createKoiosClient({ baseUrl: 'https://api.koios.rest/api/v1', fetchImpl });

    expect(await client.firstDrepPowerEpoch()).toBeNull();
  });
});

describe('createKoiosClient.poolList', () => {
  // Koios (PostgREST) answers 400 "column record.pool_id_bech32 does not
  // exist" when the order column is missing from select=.
  it('selects the column it orders by', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse([]));
    const client = createKoiosClient({ baseUrl: 'https://api.koios.rest/api/v1', fetchImpl });

    await client.poolList(1000);

    const url = new URL(fetchImpl.mock.calls[0][0] as string);
    const order = (url.searchParams.get('order') ?? '').split('.')[0];
    expect(order).not.toBe('');
    expect(url.searchParams.get('select')?.split(',')).toContain(order);
    expect(url.searchParams.get('offset')).toBe('1000');
  });
});

describe('createKoiosClient.totalsAfter', () => {
  it('reads the epochs after the given one in ascending order', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse([
        { epoch_no: 209, treasury: '1', reserves: '2', supply: '3' },
        { epoch_no: 210, treasury: '4', reserves: '5', supply: null },
      ]),
    );
    const client = createKoiosClient({ baseUrl: 'https://api.koios.rest/api/v1', fetchImpl });

    const rows = await client.totalsAfter(208, 1000);

    expect(rows).toEqual([
      { epochNo: 209, treasuryLovelace: '1', reservesLovelace: '2', supplyLovelace: '3' },
      { epochNo: 210, treasuryLovelace: '4', reservesLovelace: '5', supplyLovelace: null },
    ]);
    const url = fetchImpl.mock.calls[0][0] as string;
    expect(url).toContain('/totals?epoch_no=gt.208&order=epoch_no.asc&limit=1000&select=epoch_no,reserves,treasury,supply');
  });
});
