// Client side of the recap delegation count. The recap page reports a
// submitted delegation once. When that fails for a reason other than a
// rejected request, the report is kept in localStorage and retried once on the
// next page load, with the original submit time, so the server checks the
// chain against the time of the delegation, not of the retry. The endpoint is
// idempotent, so a retry is always safe.

export const PENDING_KEY = 'recap-delegation-pending';

interface PendingReport {
  txHash: string;
  drepId: string;
  /** Unix ms of the original submit. Sent on the retry only. */
  submittedAt?: number;
}

/** 'kept' when a retry could still succeed, 'done' otherwise. */
async function post(report: PendingReport): Promise<'done' | 'kept'> {
  try {
    const res = await fetch('/api/recap/delegation', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(report),
    });
    return res.ok || res.status === 400 ? 'done' : 'kept';
  } catch {
    return 'kept';
  }
}

function store(report: PendingReport | null): void {
  try {
    if (report) localStorage.setItem(PENDING_KEY, JSON.stringify(report));
    else localStorage.removeItem(PENDING_KEY);
  } catch {
    // Storage can be unavailable (private mode, quota). The count is best effort.
  }
}

export async function reportRecapDelegation(txHash: string, drepId: string): Promise<void> {
  // Taken before the post, a slow failing request must not move it.
  const submittedAt = Date.now();
  if ((await post({ txHash, drepId })) === 'kept') store({ txHash, drepId, submittedAt });
}

export async function retryPendingRecapDelegation(): Promise<void> {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(PENDING_KEY);
  } catch {
    return;
  }
  if (raw === null) return;
  // Removed before the post: the retry happens once, whatever it answers.
  store(null);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return;
  }
  const p = parsed as Partial<PendingReport> | null;
  if (!p || typeof p.txHash !== 'string' || typeof p.drepId !== 'string') return;
  await post({
    txHash: p.txHash,
    drepId: p.drepId,
    ...(typeof p.submittedAt === 'number' ? { submittedAt: p.submittedAt } : {}),
  });
}
