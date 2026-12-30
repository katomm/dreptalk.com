import { describe, it, expect, vi } from 'vitest';
import { createKoiosClient, _proposalListRowSchemaForTest } from './client';
import type { DrepInfo, AccountInfo } from './client';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('createKoiosClient.tip', () => {
  it('parses a valid tip response and calls the right URL', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse([{ epoch_no: 500, block_no: 1234567, abs_slot: 99 }]),
    );
    const client = createKoiosClient({
      baseUrl: 'https://api.koios.rest/api/v1',
      fetchImpl,
    });

    const tip = await client.tip();

    expect(tip.epoch_no).toBe(500);
    expect(tip.block_no).toBe(1234567);
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://api.koios.rest/api/v1/tip',
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it('sends the bearer token when provided', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse([{ epoch_no: 1, block_no: 1, abs_slot: 1 }]),
    );
    const client = createKoiosClient({
      baseUrl: 'https://api.koios.rest/api/v1',
      token: 'secret',
      fetchImpl,
    });

    await client.tip();

    const headers = fetchImpl.mock.calls[0][1].headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer secret');
  });

  it('throws on a non-200 response', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({}, 503));
    const client = createKoiosClient({
      baseUrl: 'https://api.koios.rest/api/v1',
      fetchImpl,
    });

    await expect(client.tip()).rejects.toThrow(/koios request failed: 503/i);
  });

  it('throws when the response shape is invalid', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse([{ wrong: true }]));
    const client = createKoiosClient({
      baseUrl: 'https://api.koios.rest/api/v1',
      fetchImpl,
    });

    await expect(client.tip()).rejects.toThrow();
  });

  it('throws when the response is an empty array', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse([]));
    const client = createKoiosClient({
      baseUrl: 'https://api.koios.rest/api/v1',
      fetchImpl,
    });

    await expect(client.tip()).rejects.toThrow();
  });
});

describe('createKoiosClient retry', () => {
  it('retries a transient 5xx then succeeds', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({}, 503))
      .mockResolvedValueOnce(jsonResponse([{ epoch_no: 7, block_no: 8, abs_slot: 9 }]));
    const client = createKoiosClient({
      baseUrl: 'https://api.koios.rest/api/v1', fetchImpl, retries: 2, retryDelayMs: 0,
    });

    const tip = await client.tip();

    expect(tip.epoch_no).toBe(7);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('retries a network/timeout error then succeeds', async () => {
    const fetchImpl = vi
      .fn()
      .mockRejectedValueOnce(new Error('connection reset'))
      .mockResolvedValueOnce(jsonResponse([{ epoch_no: 1, block_no: 1, abs_slot: 1 }]));
    const client = createKoiosClient({
      baseUrl: 'https://api.koios.rest/api/v1', fetchImpl, retries: 1, retryDelayMs: 0,
    });

    const tip = await client.tip();

    expect(tip.epoch_no).toBe(1);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('does NOT retry a 4xx client error', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({}, 400));
    const client = createKoiosClient({
      baseUrl: 'https://api.koios.rest/api/v1', fetchImpl, retries: 3, retryDelayMs: 0,
    });

    await expect(client.tip()).rejects.toThrow(/koios request failed: 400/i);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('gives up after exhausting retries on a persistent 504', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({}, 504));
    const client = createKoiosClient({
      baseUrl: 'https://api.koios.rest/api/v1', fetchImpl, retries: 2, retryDelayMs: 0,
    });

    await expect(client.tip()).rejects.toThrow(/koios request failed: 504/i);
    expect(fetchImpl).toHaveBeenCalledTimes(3); // 1 initial + 2 retries
  });

  it('does not retry by default (retries: 0)', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({}, 503));
    const client = createKoiosClient({ baseUrl: 'https://api.koios.rest/api/v1', fetchImpl });

    await expect(client.tip()).rejects.toThrow(/koios request failed: 503/i);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('backs off exponentially between retries', async () => {
    vi.useFakeTimers();
    try {
      const fetchImpl = vi
        .fn()
        .mockResolvedValueOnce(jsonResponse({}, 503))
        .mockResolvedValueOnce(jsonResponse({}, 503))
        .mockResolvedValueOnce(jsonResponse([{ epoch_no: 1, block_no: 1, abs_slot: 1 }]));
      const client = createKoiosClient({
        baseUrl: 'https://api.koios.rest/api/v1', fetchImpl, retries: 2, retryDelayMs: 100,
      });

      const pending = client.tip();
      // First retry waits 100ms base + up to 25% jitter; second waits 200ms + jitter.
      await vi.advanceTimersByTimeAsync(130);
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(260);
      expect(fetchImpl).toHaveBeenCalledTimes(3);
      await expect(pending).resolves.toMatchObject({ epoch_no: 1 });
    } finally {
      vi.useRealTimers();
    }
  });

  it('waits for a Retry-After header on 429 when it exceeds the backoff', async () => {
    vi.useFakeTimers();
    try {
      const fetchImpl = vi
        .fn()
        .mockResolvedValueOnce(new Response('{}', { status: 429, headers: { 'retry-after': '2' } }))
        .mockResolvedValueOnce(jsonResponse([{ epoch_no: 5, block_no: 6, abs_slot: 7 }]));
      const client = createKoiosClient({
        baseUrl: 'https://api.koios.rest/api/v1', fetchImpl, retries: 1, retryDelayMs: 100,
      });

      const pending = client.tip();
      // Well past the 100-125ms backoff but before the 2s Retry-After: no retry yet.
      await vi.advanceTimersByTimeAsync(1500);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(600);
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      await expect(pending).resolves.toMatchObject({ epoch_no: 5 });
    } finally {
      vi.useRealTimers();
    }
  });

  it('caps a rogue Retry-After at maxRetryDelayMs', async () => {
    vi.useFakeTimers();
    try {
      const fetchImpl = vi
        .fn()
        .mockResolvedValueOnce(new Response('{}', { status: 429, headers: { 'retry-after': '3600' } }))
        .mockResolvedValueOnce(jsonResponse([{ epoch_no: 9, block_no: 9, abs_slot: 9 }]));
      const client = createKoiosClient({
        baseUrl: 'https://api.koios.rest/api/v1',
        fetchImpl,
        retries: 1,
        retryDelayMs: 100,
        maxRetryDelayMs: 1000,
      });

      const pending = client.tip();
      await vi.advanceTimersByTimeAsync(1100);
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      await expect(pending).resolves.toMatchObject({ epoch_no: 9 });
    } finally {
      vi.useRealTimers();
    }
  });
});

// --- drepInfo ---

const DREP_ID = 'drep1ygfpzwl3u0r7e5dm6z7gz8afyw60rv5lnmtgcnw4nnrrzrdmytsk';

const drepInfoFixture: DrepInfo = {
  drep_id: DREP_ID,
  hex: 'abc123',
  has_script: false,
  drep_status: 'registered',
  deposit: '500000000',
  active: true,
  expires_epoch_no: 600,
};

describe('createKoiosClient.drepInfo', () => {
  it('parses a registered active drep and POSTs to the right URL with correct body', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse([drepInfoFixture]));
    const client = createKoiosClient({
      baseUrl: 'https://api.koios.rest/api/v1',
      fetchImpl,
    });

    const result = await client.drepInfo(DREP_ID);

    expect(result).not.toBeNull();
    expect(result!.drep_id).toBe(DREP_ID);
    expect(result!.active).toBe(true);
    expect(result!.drep_status).toBe('registered');
    expect(result!.has_script).toBe(false);

    expect(fetchImpl).toHaveBeenCalledWith(
      'https://api.koios.rest/api/v1/drep_info',
      expect.objectContaining({ method: 'POST' }),
    );
    const callInit = fetchImpl.mock.calls[0][1] as RequestInit & { body: string; headers: Record<string, string> };
    expect(JSON.parse(callInit.body)).toEqual({ _drep_ids: [DREP_ID] });
    expect(callInit.headers['content-type']).toBe('application/json');
  });

  it('returns null when the array is empty (drep not found)', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse([]));
    const client = createKoiosClient({ baseUrl: 'https://api.koios.rest/api/v1', fetchImpl });

    const result = await client.drepInfo(DREP_ID);

    expect(result).toBeNull();
  });

  it('tolerates nullable optional fields (deposit null, expires_epoch_no null)', async () => {
    const sparse = { ...drepInfoFixture, deposit: null, expires_epoch_no: null };
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse([sparse]));
    const client = createKoiosClient({ baseUrl: 'https://api.koios.rest/api/v1', fetchImpl });

    const result = await client.drepInfo(DREP_ID);

    expect(result).not.toBeNull();
    expect(result!.deposit).toBeNull();
    expect(result!.expires_epoch_no).toBeNull();
  });
});

// --- accountInfo ---

const STAKE_ADDR = 'stake1uxpdrerp9wrxunfh6ukyv5267j70fzxgw0fr3z8zeac5vyqhf9jhy';

const accountInfoFixture: AccountInfo = {
  stake_address: STAKE_ADDR,
  status: 'registered',
  delegated_pool: 'pool1abc',
  delegated_drep: DREP_ID,
  total_balance: '10000000',
};

describe('createKoiosClient.accountInfo', () => {
  it('parses account info and POSTs to the right URL with correct body', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse([accountInfoFixture]));
    const client = createKoiosClient({ baseUrl: 'https://api.koios.rest/api/v1', fetchImpl });

    const result = await client.accountInfo(STAKE_ADDR);

    expect(result).not.toBeNull();
    expect(result!.stake_address).toBe(STAKE_ADDR);
    expect(result!.status).toBe('registered');
    expect(result!.delegated_drep).toBe(DREP_ID);

    expect(fetchImpl).toHaveBeenCalledWith(
      'https://api.koios.rest/api/v1/account_info',
      expect.objectContaining({ method: 'POST' }),
    );
    const callInit = fetchImpl.mock.calls[0][1] as RequestInit & { body: string; headers: Record<string, string> };
    expect(JSON.parse(callInit.body)).toEqual({ _stake_addresses: [STAKE_ADDR] });
    expect(callInit.headers['content-type']).toBe('application/json');
  });

  it('returns null when account not found (empty array)', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse([]));
    const client = createKoiosClient({ baseUrl: 'https://api.koios.rest/api/v1', fetchImpl });

    const result = await client.accountInfo(STAKE_ADDR);

    expect(result).toBeNull();
  });

  it('tolerates all nullable fields being null', async () => {
    const sparse = {
      stake_address: STAKE_ADDR,
      status: 'not registered',
      delegated_pool: null,
      delegated_drep: null,
      total_balance: null,
    };
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse([sparse]));
    const client = createKoiosClient({ baseUrl: 'https://api.koios.rest/api/v1', fetchImpl });

    const result = await client.accountInfo(STAKE_ADDR);

    expect(result).not.toBeNull();
    expect(result!.delegated_drep).toBeNull();
  });
});

describe('accountInfoBatch', () => {
  it('POSTs the stake addresses and parses the rows', async () => {
    const calls: Array<{ path: string; body: unknown }> = [];
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      calls.push({ path: new URL(url).pathname, body: init?.body ? JSON.parse(init.body as string) : null });
      return new Response(JSON.stringify([
        { stake_address: 'stake_test1a', status: 'registered', delegated_pool: null, delegated_drep: 'drep1x', total_balance: '1' },
      ]), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;
    const koios = createKoiosClient({ baseUrl: 'https://koios.test', fetchImpl });
    const rows = await koios.accountInfoBatch(['stake_test1a', 'stake_test1b']);
    expect(rows).toHaveLength(1); // b has no account row -> absent from response
    expect(rows[0].stake_address).toBe('stake_test1a');
    expect(calls[0].path).toBe('/account_info');
    expect((calls[0].body as { _stake_addresses: string[] })._stake_addresses).toEqual(['stake_test1a', 'stake_test1b']);
  });
  it('returns [] for empty input without fetching', async () => {
    const fetchImpl = (async () => { throw new Error('should not fetch'); }) as unknown as typeof fetch;
    const koios = createKoiosClient({ baseUrl: 'https://koios.test', fetchImpl });
    expect(await koios.accountInfoBatch([])).toEqual([]);
  });
});

// --- proposalsByReturnAddress ---

describe('createKoiosClient.proposalsByReturnAddress', () => {
  it('returns an array of proposals and GETs the right URL', async () => {
    const proposals = [
      { proposal_id: 'gov_action1abc', return_address: STAKE_ADDR, proposal_type: 'InfoAction', extra_field: 'ignored' },
    ];
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(proposals));
    const client = createKoiosClient({ baseUrl: 'https://api.koios.rest/api/v1', fetchImpl });

    const result = await client.proposalsByReturnAddress(STAKE_ADDR);

    expect(result).toHaveLength(1);
    expect(result[0].proposal_id).toBe('gov_action1abc');
    expect(result[0].return_address).toBe(STAKE_ADDR);
    expect(result[0].proposal_type).toBe('InfoAction');

    const calledUrl = fetchImpl.mock.calls[0][0] as string;
    expect(calledUrl).toBe(
      `https://api.koios.rest/api/v1/proposal_list?return_address=eq.${encodeURIComponent(STAKE_ADDR)}`,
    );
    expect(fetchImpl).toHaveBeenCalledWith(calledUrl, expect.objectContaining({ method: 'GET' }));
  });

  it('returns an empty array when no proposals are found', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse([]));
    const client = createKoiosClient({ baseUrl: 'https://api.koios.rest/api/v1', fetchImpl });

    const result = await client.proposalsByReturnAddress(STAKE_ADDR);

    expect(result).toEqual([]);
  });
});

// --- poolCalidusKey ---

const CALIDUS_PUBKEY_HEX = '200bff1edb79e633786f7f1bc2989d61db7cb1211e6a55b6efc5b6203ff711dd';
const calidusRowFixture = {
  pool_id_bech32: 'pool10dtwvn64akqjdtn9d4pd2mnhpxfgp76hvsfkgmfwugrsxef3y2p',
  calidus_pub_key: CALIDUS_PUBKEY_HEX,
  calidus_id_bech32: 'calidus15xdvep33kxuvep5h6h0vqzarsc5f4khre4lr7ptv8qefs2s0vtnj6',
  registered: true,
  pool_status: 'registered',
};

describe('createKoiosClient.poolCalidusKey', () => {
  it('GETs /pool_calidus_keys filtered by calidus_pub_key and returns the row', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse([calidusRowFixture]));
    const client = createKoiosClient({ baseUrl: 'https://api.koios.rest/api/v1', fetchImpl });

    const result = await client.poolCalidusKey(CALIDUS_PUBKEY_HEX);

    expect(result).not.toBeNull();
    expect(result!.pool_id_bech32).toBe(calidusRowFixture.pool_id_bech32);
    expect(result!.calidus_pub_key).toBe(CALIDUS_PUBKEY_HEX);
    expect(result!.registered).toBe(true);
    expect(result!.pool_status).toBe('registered');

    const calledUrl = fetchImpl.mock.calls[0][0] as string;
    expect(calledUrl).toContain('/pool_calidus_keys?');
    expect(calledUrl).toContain(`calidus_pub_key=eq.${CALIDUS_PUBKEY_HEX}`);
    expect(fetchImpl).toHaveBeenCalledWith(calledUrl, expect.objectContaining({ method: 'GET' }));
  });

  it('returns null when no calidus key matches (empty array)', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse([]));
    const client = createKoiosClient({ baseUrl: 'https://api.koios.rest/api/v1', fetchImpl });

    expect(await client.poolCalidusKey(CALIDUS_PUBKEY_HEX)).toBeNull();
  });
});

// --- committeeInfo ---

const committeeResponseFixture = [
  {
    proposal_id: null,
    quorum_numerator: 2,
    quorum_denominator: 3,
    members: [
      {
        status: 'authorized',
        cc_hot_id: 'cc_hot1qwlykh9rzq3s3z2qaw2j6qdaxed0psedz05eu0qxj20038qc7zdu7',
        cc_cold_id: 'cc_cold1zvcxrfwegfn9ls72cmfchty3cnczwtztc2e48eyxxwnrw3cwfypz8',
        cc_hot_hex: 'be4b5ca31023088940eb952d01bd365af0c32d13e99e3c06929ef89c',
        cc_cold_hex: '3061a5d942665fc3cac6d38bac91c4f0272c4bc2b353e48633a63747',
        expiration_epoch: 242,
        cc_hot_has_script: true,
        cc_cold_has_script: true,
      },
      {
        status: 'not_authorized',
        cc_hot_id: null,
        cc_cold_id: 'cc_cold1zvh55mr0px8zpmjtl4dnn9pvzezht7xwkdyww4xlt58vqnc6qdgps',
        cc_hot_hex: null,
        cc_cold_hex: '2f4a6c6f098e20ee4bfd5b39942c164575f8ceb348e754df5d0ec04f',
        expiration_epoch: 229,
        cc_hot_has_script: null,
        cc_cold_has_script: true,
      },
    ],
  },
];

describe('createKoiosClient.committeeInfo', () => {
  it('GETs /committee_info and returns the members array', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(committeeResponseFixture));
    const client = createKoiosClient({ baseUrl: 'https://api.koios.rest/api/v1', fetchImpl });

    const members = await client.committeeInfo();

    expect(members).toHaveLength(2);
    expect(members[0].status).toBe('authorized');
    expect(members[0].cc_hot_hex).toBe('be4b5ca31023088940eb952d01bd365af0c32d13e99e3c06929ef89c');
    expect(members[0].cc_hot_has_script).toBe(true);
    expect(members[1].cc_hot_id).toBeNull();

    expect(fetchImpl).toHaveBeenCalledWith(
      'https://api.koios.rest/api/v1/committee_info',
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it('returns an empty array when there is no committee row', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse([]));
    const client = createKoiosClient({ baseUrl: 'https://api.koios.rest/api/v1', fetchImpl });

    expect(await client.committeeInfo()).toEqual([]);
  });
});

describe('createKoiosClient.lastRatifiedProposal', () => {
  it('GETs /proposal_list with the exact ratified-root query and parses the row', async () => {
    const row = {
      proposal_id: 'gov_action1abc',
      proposal_tx_hash: 'a'.repeat(64),
      proposal_index: 0,
      proposal_type: 'NewCommittee',
      ratified_epoch: 520,
    };
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse([row]));
    const client = createKoiosClient({ baseUrl: 'https://api.koios.rest/api/v1', fetchImpl });

    const out = await client.lastRatifiedProposal(['NoConfidence', 'NewCommittee']);

    expect(fetchImpl).toHaveBeenCalledWith(
      'https://api.koios.rest/api/v1/proposal_list?proposal_type=in.(NoConfidence,NewCommittee)&ratified_epoch=not.is.null&order=ratified_epoch.desc&limit=1',
      expect.objectContaining({ method: 'GET' }),
    );
    expect(out).toHaveLength(1);
    expect(out[0].proposal_type).toBe('NewCommittee');
  });
});

describe('createKoiosClient.anchoredHashes', () => {
  const META = 'a'.repeat(64);
  const CONSTITUTION = 'b'.repeat(64);
  const NOWHERE = 'c'.repeat(64);

  it('finds metadata hashes by meta_hash and constitution documents inside the payload', async () => {
    const fetchImpl = vi.fn(async (url: RequestInfo | URL) =>
      String(url).includes('select=meta_hash')
        ? jsonResponse([{ meta_hash: META.toUpperCase() }])
        : jsonResponse([
            { proposal_description: { tag: 'NewConstitution', contents: [null, { anchor: { url: 'ipfs://x', dataHash: CONSTITUTION } }] } },
          ]),
    );
    const client = createKoiosClient({ baseUrl: 'https://api.koios.rest/api/v1', fetchImpl });

    const out = await client.anchoredHashes([META, CONSTITUTION, NOWHERE]);

    expect(fetchImpl).toHaveBeenCalledWith(
      `https://api.koios.rest/api/v1/proposal_list?select=meta_hash&meta_hash=in.(${META},${CONSTITUTION},${NOWHERE})`,
      expect.objectContaining({ method: 'GET' }),
    );
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://api.koios.rest/api/v1/proposal_list?select=proposal_description&proposal_type=eq.NewConstitution',
      expect.objectContaining({ method: 'GET' }),
    );
    expect([...out].sort()).toEqual([META, CONSTITUTION]);
  });

  it('asks nothing for an empty batch and drops anything that is not a hash from the query', async () => {
    const fetchImpl = vi.fn(async (_url: RequestInfo | URL) => jsonResponse([]));
    const client = createKoiosClient({ baseUrl: 'https://api.koios.rest/api/v1', fetchImpl });
    expect((await client.anchoredHashes([])).size).toBe(0);
    expect(fetchImpl).not.toHaveBeenCalled();
    await client.anchoredHashes([META, 'x),or(1.eq.1']);
    expect(fetchImpl.mock.calls[0][0]).toBe(`https://api.koios.rest/api/v1/proposal_list?select=meta_hash&meta_hash=in.(${META})`);
  });
});

describe('createKoiosClient.voteAnchoredHashes', () => {
  const A = 'a'.repeat(64);
  const B = 'b'.repeat(64);

  it('returns the hashes any vote on chain anchors', async () => {
    const fetchImpl = vi.fn(async (_url: RequestInfo | URL) => jsonResponse([{ meta_hash: A }, { meta_hash: A }]));
    const client = createKoiosClient({ baseUrl: 'https://api.koios.rest/api/v1', fetchImpl });
    expect([...(await client.voteAnchoredHashes([A, B, 'x),or(1.eq.1']))]).toEqual([A]);
    expect(fetchImpl.mock.calls.map((c) => c[0])).toEqual([
      `https://api.koios.rest/api/v1/vote_list?select=meta_hash&meta_hash=in.(${A},${B})&limit=1000`,
    ]);
  });

  it('counts the whole batch as anchored when the answer may be cut off', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(Array.from({ length: 1000 }, () => ({ meta_hash: A }))));
    const client = createKoiosClient({ baseUrl: 'https://api.koios.rest/api/v1', fetchImpl });
    expect([...(await client.voteAnchoredHashes([A, B]))].sort()).toEqual([A, B]);
  });
});

describe('createKoiosClient.openProposals', () => {
  it('GETs /proposal_list with the exact open-chain query and parses rows', async () => {
    const rows = [
      {
        proposal_id: 'gov_action1def',
        proposal_tx_hash: 'b'.repeat(64),
        proposal_index: 0,
        proposal_type: 'NoConfidence',
        proposed_epoch: 530,
      },
    ];
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(rows));
    const client = createKoiosClient({ baseUrl: 'https://api.koios.rest/api/v1', fetchImpl });

    const out = await client.openProposals(['NoConfidence', 'NewCommittee']);

    expect(fetchImpl).toHaveBeenCalledWith(
      'https://api.koios.rest/api/v1/proposal_list?proposal_type=in.(NoConfidence,NewCommittee)' +
        '&ratified_epoch=is.null&enacted_epoch=is.null&expired_epoch=is.null&dropped_epoch=is.null' +
        '&order=proposed_epoch.desc&limit=50',
      expect.objectContaining({ method: 'GET' }),
    );
    expect(out).toHaveLength(1);
  });

  it('passes a custom limit through', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse([]));
    const client = createKoiosClient({ baseUrl: 'https://api.koios.rest/api/v1', fetchImpl });

    await client.openProposals(['HardForkInitiation'], 5);

    expect(fetchImpl).toHaveBeenCalledWith(
      'https://api.koios.rest/api/v1/proposal_list?proposal_type=in.(HardForkInitiation)' +
        '&ratified_epoch=is.null&enacted_epoch=is.null&expired_epoch=is.null&dropped_epoch=is.null' +
        '&order=proposed_epoch.desc&limit=5',
      expect.objectContaining({ method: 'GET' }),
    );
  });
});

describe('createKoiosClient.committeeContext', () => {
  it('preserves a 0 numerator', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse([{ members: [], quorum_numerator: 0, quorum_denominator: 1 }]),
    );
    const client = createKoiosClient({ baseUrl: 'https://api.koios.rest/api/v1', fetchImpl });

    expect((await client.committeeContext()).quorum).toEqual({ numerator: 0, denominator: 1 });
  });

  it('derives both members and quorum from a single /committee_info fetch', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(committeeResponseFixture));
    const client = createKoiosClient({ baseUrl: 'https://api.koios.rest/api/v1', fetchImpl });

    const out = await client.committeeContext();

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://api.koios.rest/api/v1/committee_info',
      expect.objectContaining({ method: 'GET' }),
    );
    expect(out.quorum).toEqual({ numerator: 2, denominator: 3 });
    expect(out.members).toHaveLength(2);
    expect(out.members[0].cc_hot_hex).toBe('be4b5ca31023088940eb952d01bd365af0c32d13e99e3c06929ef89c');
  });

  it('returns empty members and a null quorum when there is no committee row', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse([]));
    const client = createKoiosClient({ baseUrl: 'https://api.koios.rest/api/v1', fetchImpl });

    expect(await client.committeeContext()).toEqual({ members: [], quorum: null });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

// --- scriptInfo ---

describe('createKoiosClient.scriptInfo', () => {
  it('POSTs to /script_info with _script_hashes and parses the native script value', async () => {
    const fixture = {
      script_hash: '21dbab8106dcd5e7a7c47c1ee15d747ecd0bc04231cf6955887cadc0',
      type: 'timelock',
      value: { type: 'any', scripts: [{ type: 'sig', keyHash: 'e4569cc95f7744c6d39dfa15384e5283fa2dbb39b6fea279621f504f' }] },
    };
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse([fixture]));
    const client = createKoiosClient({ baseUrl: 'https://api.koios.rest/api/v1', fetchImpl });

    const result = await client.scriptInfo(fixture.script_hash);

    expect(result).not.toBeNull();
    expect(result!.type).toBe('timelock');
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://api.koios.rest/api/v1/script_info',
      expect.objectContaining({ method: 'POST' }),
    );
    const callInit = fetchImpl.mock.calls[0][1] as { body: string };
    expect(JSON.parse(callInit.body)).toEqual({ _script_hashes: [fixture.script_hash] });
  });

  it('returns null when Koios returns an empty array', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse([]));
    const client = createKoiosClient({ baseUrl: 'https://api.koios.rest/api/v1', fetchImpl });
    expect(await client.scriptInfo('deadbeef')).toBeNull();
  });
});

// --- proposalListRowSchema ---

describe('proposalListRowSchema', () => {
  it('retains proposal_description', () => {
    const row = _proposalListRowSchemaForTest.parse({
      proposal_id: 'gov_action1xyz',
      proposal_tx_hash: 'abcd',
      proposal_index: 0,
      proposal_type: 'ParameterChange',
      proposal_description: {
        tag: 'ParameterChange',
        contents: [null, { govActionDeposit: 1000000000 }, 'fa24fb'],
      },
    });
    expect(row.proposal_description).toEqual({
      tag: 'ParameterChange',
      contents: [null, { govActionDeposit: 1000000000 }, 'fa24fb'],
    });
  });
});

// --- drepDelegators / accountUpdateHistoryBatch / txInfoCertsBatch ---

describe('drepDelegators', () => {
  it('GETs /drep_delegators with id, limit and offset and parses rows', async () => {
    const rows = [{ stake_address: 'stake1uxa', amount: '11546683', epoch_no: 562 }];
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(JSON.stringify(rows), { status: 200 }));
    const client = createKoiosClient({ baseUrl: 'https://api.koios.rest/api/v1', fetchImpl });
    const out = await client.drepDelegators('drep1abc', 1000, 2000);
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://api.koios.rest/api/v1/drep_delegators?_drep_id=drep1abc&limit=1000&offset=2000',
      expect.objectContaining({ method: 'GET' }),
    );
    expect(out[0].amount).toBe('11546683');
  });
});

describe('accountUpdateHistoryBatch', () => {
  const row = (addr: string, slot: number) => ({
    stake_address: addr, action_type: 'delegation_drep', tx_hash: 'a'.repeat(64),
    epoch_no: 600, absolute_slot: slot,
  });

  it('POSTs _stake_addresses and parses flat rows', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(JSON.stringify([row('stake1uxa', 1)]), { status: 200 }));
    const client = createKoiosClient({ baseUrl: 'https://api.koios.rest/api/v1', fetchImpl });
    const out = await client.accountUpdateHistoryBatch(['stake1uxa']);
    const [, init] = fetchImpl.mock.calls[0];
    expect(JSON.parse((init as RequestInit).body as string)).toEqual({ _stake_addresses: ['stake1uxa'] });
    expect(out).toHaveLength(1);
  });

  it('short-circuits on empty input without a network call', async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const client = createKoiosClient({ baseUrl: 'https://api.koios.rest/api/v1', fetchImpl });
    expect(await client.accountUpdateHistoryBatch([])).toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('halves the chunk when a response hits the 1000-row page cap', async () => {
    // Two addresses: a combined query returns exactly 1000 rows (capped),
    // per-address queries return complete short results.
    const capped = Array.from({ length: 1000 }, (_, i) => row('stake1uxa', i));
    const fetchImpl = vi.fn<typeof fetch>(async (_url, init) => {
      const body = JSON.parse((init as RequestInit).body as string) as { _stake_addresses: string[] };
      if (body._stake_addresses.length === 2) {
        return new Response(JSON.stringify(capped), { status: 200 });
      }
      return new Response(JSON.stringify([row(body._stake_addresses[0], 1)]), { status: 200 });
    });
    const client = createKoiosClient({ baseUrl: 'https://api.koios.rest/api/v1', fetchImpl });
    const out = await client.accountUpdateHistoryBatch(['stake1uxa', 'stake1uxb']);
    expect(out).toHaveLength(2);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('pages a single address whose own history hits the cap', async () => {
    const first = Array.from({ length: 1000 }, (_, i) => row('stake1uxa', i));
    const fetchImpl = vi.fn<typeof fetch>(async (url) => {
      if ((url as string).includes('offset=1000')) {
        return new Response(JSON.stringify([row('stake1uxa', 2000)]), { status: 200 });
      }
      return new Response(JSON.stringify(first), { status: 200 });
    });
    const client = createKoiosClient({ baseUrl: 'https://api.koios.rest/api/v1', fetchImpl });
    const out = await client.accountUpdateHistoryBatch(['stake1uxa']);
    expect(out).toHaveLength(1001);
  });
});

describe('txInfoCertsBatch', () => {
  it('POSTs _tx_hashes with certs on and the heavy sections off', async () => {
    const rows = [{
      tx_hash: 'c'.repeat(64),
      certificates: [{ type: 'vote_delegation', info: { drep_id: 'drep1abc', stake_address: 'stake1uxa' } }],
    }];
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(JSON.stringify(rows), { status: 200 }));
    const client = createKoiosClient({ baseUrl: 'https://api.koios.rest/api/v1', fetchImpl });
    const out = await client.txInfoCertsBatch(['c'.repeat(64)]);
    const body = JSON.parse((fetchImpl.mock.calls[0][1] as RequestInit).body as string);
    expect(body._certs).toBe(true);
    expect(body._inputs).toBe(false);
    expect(out[0].certificates?.[0].type).toBe('vote_delegation');
  });
});

describe('createKoiosClient signing-state readers', () => {
  const baseUrl = 'https://api.koios.rest/api/v1';
  const h = (n: number) => n.toString(16).padStart(64, '0');

  it('utxoInfo maps is_spent and omits refs Koios does not return', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse([{ tx_hash: h(1), tx_index: 0, address: 'addr_test1a', is_spent: true }]),
    );
    const client = createKoiosClient({ baseUrl, fetchImpl });
    const out = await client.utxoInfo([
      { txHash: h(1), index: 0 },
      { txHash: h(2), index: 3 },
    ]);
    expect(out).toEqual([{ txHash: h(1), index: 0, address: 'addr_test1a', isSpent: true }]);
    expect(fetchImpl.mock.calls[0][0]).toBe(`${baseUrl}/utxo_info`);
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({
      _utxo_refs: [`${h(1)}#0`, `${h(2)}#3`],
      _extended: false,
    });
  });

  it('utxoInfo chunks at 50 refs and rejects a bad shape or 5xx', async () => {
    const fetchImpl = vi.fn().mockImplementation(async () => jsonResponse([]));
    const client = createKoiosClient({ baseUrl, fetchImpl });
    const refs = Array.from({ length: 120 }, (_, i) => ({ txHash: h(i), index: 0 }));
    expect(await client.utxoInfo(refs)).toEqual([]);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    const sizes = fetchImpl.mock.calls.map((c) => JSON.parse(c[1].body)._utxo_refs.length).sort((a, b) => a - b);
    expect(sizes).toEqual([20, 50, 50]);

    const bad = createKoiosClient({ baseUrl, fetchImpl: vi.fn().mockResolvedValue(jsonResponse([{ wrong: 1 }])) });
    await expect(bad.utxoInfo([{ txHash: h(1), index: 0 }])).rejects.toThrow();
    const down = createKoiosClient({ baseUrl, fetchImpl: vi.fn().mockResolvedValue(jsonResponse({}, 503)) });
    await expect(down.utxoInfo([{ txHash: h(1), index: 0 }])).rejects.toMatchObject({ name: 'KoiosHttpError', status: 503 });
  });

  it('txStatus maps null and absent confirmations and unknown hashes to null', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse([
        { tx_hash: h(1), num_confirmations: 7 },
        { tx_hash: h(2), num_confirmations: null },
        { tx_hash: h(3) },
      ]),
    );
    const client = createKoiosClient({ baseUrl, fetchImpl });
    const out = await client.txStatus([h(1), h(2), h(3), h(4)]);
    expect(out.get(h(1))).toBe(7);
    expect(out.get(h(2))).toBeNull();
    expect(out.get(h(3))).toBeNull();
    expect(out.get(h(4))).toBeNull();
    expect(fetchImpl.mock.calls[0][0]).toBe(`${baseUrl}/tx_status`);
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({ _tx_hashes: [h(1), h(2), h(3), h(4)] });
  });

  it('txStatus chunks at 50 hashes and rejects a bad shape or 5xx', async () => {
    const fetchImpl = vi.fn().mockImplementation(async () => jsonResponse([]));
    const client = createKoiosClient({ baseUrl, fetchImpl });
    const out = await client.txStatus(Array.from({ length: 51 }, (_, i) => h(i)));
    expect(out.size).toBe(51);
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    const bad = createKoiosClient({ baseUrl, fetchImpl: vi.fn().mockResolvedValue(jsonResponse([{ tx_hash: 5 }])) });
    await expect(bad.txStatus([h(1)])).rejects.toThrow();
    const down = createKoiosClient({ baseUrl, fetchImpl: vi.fn().mockResolvedValue(jsonResponse({}, 502)) });
    await expect(down.txStatus([h(1)])).rejects.toMatchObject({ name: 'KoiosHttpError', status: 502 });
  });

  it('firstBlockAfterSlot returns height and slot from the right columns, null when empty', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse([{ block_height: 111, abs_slot: 999 }]));
    const client = createKoiosClient({ baseUrl, fetchImpl });
    expect(await client.firstBlockAfterSlot(900)).toEqual({ height: 111, slot: 999 });
    expect(fetchImpl.mock.calls[0][0]).toBe(
      `${baseUrl}/blocks?abs_slot=gt.900&order=abs_slot.asc&limit=1&select=block_height,abs_slot`,
    );
    const empty = createKoiosClient({ baseUrl, fetchImpl: vi.fn().mockResolvedValue(jsonResponse([])) });
    expect(await empty.firstBlockAfterSlot(900)).toBeNull();
  });

  it('txMetadataBatch posts /tx_metadata, short-circuits empty input, and validates response shape', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse([
        {
          tx_hash: h(1),
          metadata: { '1694': { '@type': 'GovernanceActionUpdateAnchor' } },
        },
        {
          tx_hash: h(2),
          metadata: null,
        },
      ]),
    );
    const client = createKoiosClient({ baseUrl, fetchImpl });

    expect(await client.txMetadataBatch([])).toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();

    const rows = await client.txMetadataBatch([h(1), h(2)]);
    expect(rows).toHaveLength(2);
    expect(rows[0].metadata?.['1694']).toEqual({ '@type': 'GovernanceActionUpdateAnchor' });
    expect(rows[1].metadata).toBeNull();
    expect(fetchImpl.mock.calls[0][0]).toBe(`${baseUrl}/tx_metadata`);
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({ _tx_hashes: [h(1), h(2)] });

    const bad = createKoiosClient({
      baseUrl,
      fetchImpl: vi.fn().mockResolvedValue(jsonResponse([{ tx_hash: 123 }])),
    });
    await expect(bad.txMetadataBatch([h(1)])).rejects.toThrow();

    const down = createKoiosClient({
      baseUrl,
      fetchImpl: vi.fn().mockResolvedValue(jsonResponse({}, 503)),
    });
    await expect(down.txMetadataBatch([h(1)])).rejects.toMatchObject({ name: 'KoiosHttpError', status: 503 });
  });
});
