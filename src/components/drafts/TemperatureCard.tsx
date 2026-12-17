// React island: the temperature check card in the sidebar of a Proposal Draft.
//
// DReps, SPOs and committee members say whether they would support the draft
// on chain. DRep answers are weighted by voting power, which is what decides
// most actions, and the card sets them against the active DRep stake so a
// proposer sees how far the draft is from a threshold before paying the
// deposit. The card says that answers do not count on chain.
import { useState } from 'react';
import { formatAdaCompact } from '@/lib/forum/view.js';
import { STANCES, type Stance, type TemperatureTally } from '@/lib/forum/draftTemperatureTally.js';
import './temperatureCard.css';

export interface TemperatureViewer {
  /** Why the viewer can not answer, null when they can. */
  blocked: null | 'signed-out' | 'no-role' | 'author' | 'closed';
  /** The viewer's current answer, if any. */
  stance: Stance | null;
}

interface Props {
  topicId: string;
  initial: TemperatureTally;
  /** Display name and profile link per answering DRep, and whether it is inactive (then it carries no weight). */
  names: Record<string, { name: string; href: string; inactive?: boolean }>;
  viewer: TemperatureViewer;
}

const LABEL: Record<Stance, string> = { support: 'Support', neutral: 'Neutral', oppose: 'Oppose' };
const COLOR: Record<Stance, string> = {
  support: 'var(--vote-yes, #2f9e6b)',
  neutral: 'var(--vote-abstain, #9aa0aa)',
  oppose: 'var(--vote-no, #d0504a)',
};

/**
 * What to tell the viewer when an answer is refused. The server's reasons are
 * stable codes, a state that changed since the page loaded gets its own line
 * so nobody retries something that can not work. Exported for tests.
 */
export function answerError(status: number, code: string | undefined): string {
  if (code === 'rate_limited') return 'Too many changes in a short time. Please try again in a few minutes.';
  if (code === 'closed') return 'This draft is now connected to its governance action, so answers are closed. Reload the page to see the final state.';
  if (code === 'drep inactive') return 'Your DRep registration is no longer active, so you can not answer anymore.';
  if (code === 'no governance role') return 'Only DReps, SPOs and committee members can answer.';
  if (code === 'own draft') return 'This is your draft, so the answers come from others.';
  if (status === 401 || code === 'unauthorized') return 'Your session has ended. Please sign in again to answer.';
  return 'Your answer could not be saved. Please try again.';
}

const pct = (n: number) => (n >= 10 || n === 0 ? `${Math.round(n)}%` : `${n.toFixed(1)}%`);
const ada = (lovelace: number) => formatAdaCompact(String(Math.round(lovelace)));

export default function TemperatureCard({ topicId, initial, names, viewer }: Props) {
  const [tally, setTally] = useState(initial);
  const [stance, setStance] = useState<Stance | null>(viewer.stance);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const drepTotal = STANCES.reduce((s, k) => s + tally.drepCount[k], 0);
  // DReps that hold no voting power yet (fresh registrations) answer too. When
  // none of the answering DReps has power, the shares fall back to head counts.
  const weighted = STANCES.some((k) => tally.drepPower[k] > 0);
  const share = (k: Stance) => (weighted ? tally.drepSharePct[k] : drepTotal > 0 ? (tally.drepCount[k] / drepTotal) * 100 : 0);
  const spoTotal = STANCES.reduce((s, k) => s + tally.spoCount[k], 0);
  const ccTotal = STANCES.reduce((s, k) => s + tally.ccCount[k], 0);

  async function send(next: Stance | null) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/topics/${encodeURIComponent(topicId)}/temperature`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ stance: next }),
      });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; tally?: TemperatureTally; error?: string } | null;
      if (!res.ok || !data?.tally) {
        setError(answerError(res.status, data?.error));
        return;
      }
      setTally(data.tally);
      setStance(next);
    } catch {
      setError('Your answer could not be saved. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="tc" aria-labelledby="tc-title">
      <h2 id="tc-title" className="tc-title">Temperature check</h2>
      <p className="tc-q">Would you support this on chain?</p>

      {drepTotal + spoTotal + ccTotal === 0 ? (
        <p className="tc-empty">No answers yet.</p>
      ) : (
        <>
          {drepTotal > 0 && (
            <>
              <div className="tc-bar" role="img" aria-label={STANCES.map((k) => `${LABEL[k]} ${pct(share(k))}`).join(', ')}>
                {STANCES.map((k) => (
                  <span key={k} style={{ width: `${share(k)}%`, background: COLOR[k] }} />
                ))}
              </div>
              <ul className="tc-legend">
                {STANCES.map((k) => (
                  <li key={k}>
                    <span className="tc-dot" style={{ background: COLOR[k] }} aria-hidden="true" />
                    {LABEL[k]} <strong>{pct(share(k))}</strong>
                    <span className="tc-muted">
                      {' '}
                      {weighted ? `${ada(tally.drepPower[k])}, ` : ''}
                      {tally.drepCount[k]} {tally.drepCount[k] === 1 ? 'DRep' : 'DReps'}
                    </span>
                  </li>
                ))}
              </ul>
              {!weighted && <p className="tc-muted tc-share">The answering DReps hold no voting power yet, so this counts heads.</p>}
              {weighted && tally.respondedSharePct != null && (
                <p className="tc-muted tc-share">
                  The answering DReps hold {pct(tally.respondedSharePct)} of the active DRep voting power.
                </p>
              )}
            </>
          )}
          {(spoTotal > 0 || ccTotal > 0) && (
            <p className="tc-muted tc-counts">
              {spoTotal > 0 && `SPOs: ${tally.spoCount.support} support, ${tally.spoCount.neutral} neutral, ${tally.spoCount.oppose} oppose. `}
              {ccTotal > 0 && `Committee: ${tally.ccCount.support} support, ${tally.ccCount.neutral} neutral, ${tally.ccCount.oppose} oppose. `}
              Counted, not weighted.
            </p>
          )}
          {tally.dreps.length > 0 && (
            <details className="tc-list">
              <summary>Who answered</summary>
              <ul>
                {tally.dreps.map((d) => {
                  const n = names[d.drepId];
                  return (
                    <li key={d.drepId}>
                      <span className="tc-dot" style={{ background: COLOR[d.stance] }} aria-hidden="true" />
                      {n ? <a href={n.href}>{n.name}</a> : <span>{`${d.drepId.slice(0, 12)}…`}</span>}
                      <span className="tc-muted">
                        {' '}
                        {LABEL[d.stance].toLowerCase()}, {n?.inactive ? 'inactive DRep, no weight' : ada(d.power)}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </details>
          )}
        </>
      )}

      {viewer.blocked === null && (
        <fieldset className="tc-actions" aria-label="Your answer">
          {STANCES.map((k) => (
            <button
              key={k}
              type="button"
              className={`btn${stance === k ? ' btn-primary' : ''}`}
              aria-pressed={stance === k}
              disabled={busy}
              onClick={() => void send(k)}
            >
              {LABEL[k]}
            </button>
          ))}
          {stance && (
            <button type="button" className="tc-withdraw" disabled={busy} onClick={() => void send(null)}>
              Withdraw my answer
            </button>
          )}
        </fieldset>
      )}
      {viewer.blocked === 'signed-out' && (
        <p className="tc-muted">
          DReps, SPOs and committee members can answer. <a href="/login/">Sign in</a>
        </p>
      )}
      {viewer.blocked === 'no-role' && <p className="tc-muted">Only DReps, SPOs and committee members can answer.</p>}
      {viewer.blocked === 'author' && <p className="tc-muted">This is your draft, so the answers come from others.</p>}
      {viewer.blocked === 'closed' && (
        <p className="tc-muted">Answers closed when the draft was connected to its governance action. The weights still use today's voting power.</p>
      )}
      {error && (
        <p className="tc-error" role="alert">
          {error}
        </p>
      )}
      <p className="tc-note">Answers here do not count on chain. The thresholds decide there, counted on the voting power at that time.</p>
    </section>
  );
}
