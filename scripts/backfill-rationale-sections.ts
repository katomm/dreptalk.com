// One-time backfill for the precedent and counterargument discussions of
// CIP-136 vote rationales. Rationales stored before the extractor read those two
// fields miss them. This reads every on-chain rationale row with status 'ok'
// from the chosen network's D1 (read only), fetches and hash-verifies each
// anchor again, and compares the text with and without the two discussions.
// Only rows where they add something get an UPDATE. A row whose anchor cannot
// be fetched or verified any more keeps its stored text. It never writes to D1
// itself: it prints a report and writes a SQL file to apply by hand. Usage:
//   npm run rationale-sections:backfill -- --network preprod|mainnet --out <dir> [--limit N]
// PINATA_GATEWAY_URL and PINATA_GATEWAY_KEY (environment, else --dev-vars <path>,
// default .dev.vars) read IPFS anchors through the dedicated gateway first, as
// the sync does.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { dedicatedGatewayFromEnv, fetchAnchorDoc } from '../src/lib/governance/metadata.js';
import { extractVoteRationaleComment } from '../src/lib/governance/voteRationaleAnchor.js';
import { selfHostedRef } from '../src/lib/governance/selfHostedDocs.js';
import { renderMarkdown } from '../src/lib/markdown.js';
import { htmlToText } from '../src/lib/forum/view.js';

const { values } = parseArgs({
  options: {
    network: { type: 'string' },
    out: { type: 'string' },
    limit: { type: 'string' },
    concurrency: { type: 'string' },
    'dev-vars': { type: 'string' },
  },
});
const network = values.network;
if (network !== 'mainnet' && network !== 'preprod') throw new Error('--network mainnet|preprod');
if (!values.out) throw new Error('--out is required');
const limit = values.limit ? Number(values.limit) : null;
const concurrency = values.concurrency ? Number(values.concurrency) : 6;

const wranglerArgs =
  network === 'preprod'
    ? ['d1', 'execute', 'DB', '-c', 'workers/gov-sync/wrangler.toml', '--env', 'preprod', '--remote', '--json']
    : ['d1', 'execute', 'DB', '--remote', '--json'];

interface Row {
  gaId: string;
  voterId: string;
  voterRole: string;
  anchorUrl: string;
  anchorHash: string;
}

// The anchor hash lives on the vote. Only rows whose stored anchor is still the
// vote's current anchor qualify, a changed anchor is the sync's job.
const sql = `SELECT r.ga_id AS gaId, r.voter_id AS voterId, v.voter_role AS voterRole,
    r.anchor_url AS anchorUrl, v.meta_hash AS anchorHash
  FROM action_rationale r
  JOIN drep_votes v ON v.ga_id = r.ga_id AND v.voter_id = r.voter_id
  WHERE r.source = 'onchain' AND r.status = 'ok'
    AND r.anchor_url IS NOT NULL AND r.anchor_url = v.meta_url
    AND v.meta_hash IS NOT NULL AND v.meta_hash <> ''
  ORDER BY r.ga_id, r.voter_id${limit ? ` LIMIT ${limit}` : ''}`;
const raw = execFileSync('npx', ['wrangler', ...wranglerArgs, '--command', sql], {
  encoding: 'utf8',
  maxBuffer: 256 * 1024 * 1024,
});
const rows = JSON.parse(raw)[0].results as Row[];

// The gateway pair comes from the environment, else from a .dev.vars file.
function devVar(name: string): string | undefined {
  if (process.env[name]) return process.env[name];
  if (!existsSync(values['dev-vars'] ?? '.dev.vars')) return undefined;
  const line = readFileSync(values['dev-vars'] ?? '.dev.vars', 'utf8')
    .split('\n')
    .find((l) => l.startsWith(`${name}=`));
  return line?.slice(name.length + 1).trim().replace(/^"(.*)"$/, '$1') || undefined;
}
const gateway = dedicatedGatewayFromEnv(devVar('PINATA_GATEWAY_URL'), devVar('PINATA_GATEWAY_KEY'));
console.error(gateway ? 'Dedicated gateway: on' : 'Dedicated gateway: off, public gateways only');
const DISCUSSIONS = ['precedentDiscussion', 'counterargumentDiscussion'] as const;

/** The document as the previous extractor saw it: without the two discussions. */
function withoutDiscussions(doc: unknown): unknown {
  if (!doc || typeof doc !== 'object') return doc;
  const d = doc as { body?: unknown };
  if (!d.body || typeof d.body !== 'object') return doc;
  const body = { ...(d.body as Record<string, unknown>) };
  for (const k of DISCUSSIONS) delete body[k];
  return { ...d, body };
}

type Outcome =
  | { kind: 'changed'; row: Row; html: string; addedChars: number; added: string }
  | { kind: 'unchanged' | 'self-hosted'; row: Row }
  | { kind: 'failed'; row: Row; status: string };

async function check(row: Row): Promise<Outcome> {
  // DRepTalk-hosted rationales are written with a CIP-100 comment, which wins
  // over the structured fields anyway.
  if (selfHostedRef(row.anchorUrl)) return { kind: 'self-hosted', row };
  const res = await fetchAnchorDoc(row.anchorUrl, row.anchorHash, { gateway });
  if (res.status !== 'ok') return { kind: 'failed', row, status: res.status };
  const after = extractVoteRationaleComment(res.doc);
  const before = extractVoteRationaleComment(withoutDiscussions(res.doc));
  if (after == null || after === before) return { kind: 'unchanged', row };
  const body = (res.doc as { body?: Record<string, unknown> }).body ?? {};
  const added = DISCUSSIONS.map((k) => JSON.stringify(String(body[k] ?? '').slice(0, 60))).join(' / ');
  return { kind: 'changed', row, html: renderMarkdown(after), addedChars: after.length - (before?.length ?? 0), added };
}

const outcomes: Outcome[] = [];
let next = 0;
let done = 0;
async function worker(): Promise<void> {
  while (next < rows.length) {
    const row = rows[next++];
    outcomes.push(await check(row));
    done++;
    if (done % 250 === 0) console.error(`${done}/${rows.length}`);
  }
}
await Promise.all(Array.from({ length: concurrency }, worker));

const changed = outcomes.filter((o): o is Extract<Outcome, { kind: 'changed' }> => o.kind === 'changed');
const failed = outcomes.filter((o): o is Extract<Outcome, { kind: 'failed' }> => o.kind === 'failed');
const count = (k: Outcome['kind']) => outcomes.filter((o) => o.kind === k).length;
changed.sort((a, b) => a.row.gaId.localeCompare(b.row.gaId) || a.row.voterId.localeCompare(b.row.voterId));

const q = (s: string) => `'${s.replaceAll("'", "''")}'`;
// body_text mirrors upsertActionRationale. The WHERE re-checks status and
// anchor, so a row the sync rewrote between dry run and apply is left alone.
const lines = [
  `-- Rationale discussions backfill (${network}), ${changed.length} rows.`,
  ...changed.map(
    (c) =>
      `UPDATE action_rationale SET body_html = ${q(c.html)}, body_text = ${q(htmlToText(c.html) || ' ')} WHERE ga_id = ${q(c.row.gaId)} AND voter_id = ${q(c.row.voterId)} AND status = 'ok' AND anchor_url = ${q(c.row.anchorUrl)};`,
  ),
];
const sqlPath = join(values.out, `rationale-sections-${network}.sql`);
writeFileSync(sqlPath, `${lines.join('\n')}\n`);

const byRole = (k: string) => changed.filter((c) => c.row.voterRole === k).length;
const failedByStatus = new Map<string, number>();
for (const f of failed) failedByStatus.set(f.status, (failedByStatus.get(f.status) ?? 0) + 1);
const report = [
  `# Rationale discussions backfill (${network})`,
  '',
  `- Rows checked: ${rows.length}`,
  `- Would change: ${changed.length} (CC ${byRole('ConstitutionalCommittee')}, DRep ${byRole('DRep')}, SPO ${byRole('SPO')})`,
  `- Unchanged: ${count('unchanged')}`,
  `- Self-hosted, skipped: ${count('self-hosted')}`,
  `- Fetch or verify failed, text kept: ${failed.length}${failedByStatus.size ? ` (${[...failedByStatus].map(([s, n]) => `${s} ${n}`).join(', ')})` : ''}`,
  '',
  '## Rows that change',
  '',
  ...changed.map((c) => `- ${c.row.gaId} ${c.row.voterId}: +${c.addedChars} chars, ${c.added}`),
  '',
  '## Rows that failed',
  '',
  ...failed.map((f) => `- ${f.row.gaId} ${f.row.voterId}: ${f.status} ${f.row.anchorUrl}`),
  '',
  `SQL: ${sqlPath}`,
];
const reportPath = join(values.out, `rationale-sections-${network}.md`);
writeFileSync(reportPath, `${report.join('\n')}\n`);
console.log(report.slice(0, 8).join('\n'));
console.log(`\nReport: ${reportPath}`);
