import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { ADDENDUM_DOC_GRACE_SEC, gcAddendumDocs, getAddendumDocBody, putAddendumDoc } from './docs.js';

const NOW = 1_750_000_000;
const GA = `${'cc'.repeat(32)}#0`;

describe('hosted addendum documents (Workers D1)', () => {
  beforeEach(async () => {
    await env.DB.prepare('DELETE FROM addendum_docs').run();
    await env.DB.prepare('DELETE FROM ga_addendum_anchors').run();
  });

  it('deletes only old documents that no anchor references', async () => {
    const old = NOW - ADDENDUM_DOC_GRACE_SEC - 10;
    await putAddendumDoc(env.DB, { hash: '01'.repeat(32), gaId: GA, body: '{"a":1}', createdBy: 'k', now: old });
    await putAddendumDoc(env.DB, { hash: '02'.repeat(32), gaId: GA, body: '{"a":2}', createdBy: 'k', now: old });
    await putAddendumDoc(env.DB, { hash: '03'.repeat(32), gaId: GA, body: '{"a":3}', createdBy: 'k', now: NOW - 60 });
    await env.DB.prepare(
      `INSERT INTO ga_addendum_anchors
         (tx_hash, ga_id, data_hash, uri, block_height, block_hash, abs_slot, tx_index, block_time, discovered_at)
       VALUES (?, ?, ?, 'https://preprod.dreptalk.com/addendum/x.jsonld', 1, ?, 1, 0, ?, ?)`,
    )
      .bind('aa'.repeat(32), GA, '02'.repeat(32), 'bb'.repeat(32), NOW, NOW)
      .run();

    expect(await gcAddendumDocs(env.DB, NOW)).toEqual({ deleted: 1 });
    expect(await getAddendumDocBody(env.DB, '01'.repeat(32))).toBeNull();
    expect(await getAddendumDocBody(env.DB, '02'.repeat(32))).toBe('{"a":2}');
    expect(await getAddendumDocBody(env.DB, '03'.repeat(32))).toBe('{"a":3}');
  });
});
