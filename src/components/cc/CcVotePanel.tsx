// React island: a Constitutional Committee member votes from DRepTalk.
//
// The seat's hot key signs the vote. No browser wallet holds that key, so the
// flow is split: the connected wallet funds the fee and the page builds the
// transaction, the member signs its body hash offline (cardano-signer or
// cardano-cli), pastes the signature, and the page checks it against the
// seat's hot key before the wallet signs its inputs and submits. The hot key
// never leaves the member's machine.
//
// Version 1 covers seats whose hot credential is a key hash. Script seats are
// listed with the reason they cannot vote here yet.
import { useMemo, useState } from 'react';
import { CopyButton } from '@/components/CopyButton.js';
import WalletConnection from '@/components/WalletConnection.js';
import { SuccessCheckIcon } from '@/components/SuccessCheckIcon.js';
import { useCardanoWallets, rememberWallet } from '@/lib/wallet/useCardanoWallets.js';
import { readableError } from '@/lib/wallet/walletError.js';
import { assertWalletNetwork } from '@/lib/wallet/networkGuard.js';
import { fetchWithTimeout } from '@/lib/http/fetchWithTimeout.js';
import type { WalletApi } from '@/lib/governance/walletUtxos.js';
import type { CardanoNetwork } from '@/lib/config/network.js';
import { txExplorerUrl } from '@/lib/config/network.js';
import { CC_VOTE_LABEL, ccSignCommands, unsignedTxEnvelope, type CcVote } from '@/lib/governance/ccVoteTx.js';
import { CC_WITNESS_ERROR_TEXT, checkCcWitness } from '@/lib/governance/ccHotWitness.js';
import { CC_SUMMARY_MAX } from '@/lib/governance/ccRationale.js';
import type { CcSeat, CcVotableAction } from '@/lib/governance/ccVoteLoad.js';
import type { ParsedWitness } from '@/lib/governance/multisigWitness.js';

type EnabledWalletApi = WalletApi & { getNetworkId(): Promise<number> };

interface Props {
  seats: CcSeat[];
  actions: CcVotableAction[];
  network: CardanoNetwork;
  /** Preselected action ("<txHash>#<index>") and seat (hot key hash) from the URL. */
  initialAction?: string | null;
  initialSeat?: string | null;
}

interface Built {
  unsignedTxHex: string;
  bodyHashHex: string;
  api: EnabledWalletApi;
  seat: CcSeat;
  actionId: string;
  vote: CcVote;
}

const VOTES: CcVote[] = ['constitutional', 'unconstitutional', 'abstain'];
const LEDGER_VOTE: Record<string, string> = { Yes: 'Constitutional', No: 'Unconstitutional', Abstain: 'Abstain' };

const field = {
  width: '100%',
  boxSizing: 'border-box' as const,
  padding: '0.55rem 0.7rem',
  border: '1px solid var(--border)',
  borderRadius: '0.375rem',
  background: 'var(--bg)',
  color: 'var(--fg)',
  font: 'inherit',
};
const mono = { ...field, fontFamily: 'var(--font-mono, ui-monospace, monospace)', fontSize: '0.8125rem' };
const label = { display: 'block', fontWeight: 600, fontSize: '0.9rem', margin: '0 0 0.3rem' } as const;
const hint = { margin: '0.25rem 0 0', fontSize: '0.8125rem', color: 'var(--muted)' } as const;

function seatTitle(s: CcSeat): string {
  if (s.name) return s.name;
  if (s.hotId) return s.hotId.length > 24 ? `${s.hotId.slice(0, 14)}…${s.hotId.slice(-6)}` : s.hotId;
  return `${s.hotKeyHashHex.slice(0, 10)}…`;
}

export default function CcVotePanel({ seats, actions, network, initialAction, initialSeat }: Props) {
  const keySeats = seats.filter((s) => s.kind === 'key');
  const scriptSeats = seats.filter((s) => s.kind === 'script');
  const [seatHex, setSeatHex] = useState<string>(
    keySeats.find((s) => s.hotKeyHashHex === initialSeat)?.hotKeyHashHex ?? keySeats[0]?.hotKeyHashHex ?? '',
  );
  const [actionId, setActionId] = useState<string>(actions.find((a) => a.id === initialAction)?.id ?? actions[0]?.id ?? '');
  const [vote, setVote] = useState<CcVote | null>(null);
  const [withRationale, setWithRationale] = useState(true);
  const [summary, setSummary] = useState('');
  const [statement, setStatement] = useState('');
  const [precedent, setPrecedent] = useState('');
  const [counter, setCounter] = useState('');
  const [conclusion, setConclusion] = useState('');
  const [authorName, setAuthorName] = useState<string | null>(null);
  const [articles, setArticles] = useState<Array<{ key: number; label: string; uri: string }>>([]);
  const [nextArticleKey, setNextArticleKey] = useState(1);

  const { wallets, selected, setSelected } = useCardanoWallets();
  const [building, setBuilding] = useState(false);
  const [built, setBuilt] = useState<Built | null>(null);
  const [paste, setPaste] = useState('');
  const [witness, setWitness] = useState<ParsedWitness | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [txHash, setTxHash] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const seat = keySeats.find((s) => s.hotKeyHashHex === seatHex) ?? null;
  const action = actions.find((a) => a.id === actionId) ?? null;
  const previous = seat && action ? action.votes[seat.hotKeyHashHex] : undefined;
  const commands = useMemo(() => (built ? ccSignCommands(built.bodyHashHex) : null), [built]);
  const locked = building || !!built;

  if (keySeats.length === 0) {
    return (
      <div className="callout callout--info" role="status">
        <div className="callout__body">
          No seat of the current committee has a key based hot credential, so none can vote from DRepTalk yet. Seats
          with a script hot credential are planned. {scriptSeats.length > 0 && `This committee has ${scriptSeats.length} such seats.`}
        </div>
      </div>
    );
  }
  if (actions.length === 0) {
    return (
      <div className="callout callout--info" role="status">
        <div className="callout__body">There is no open governance action the committee votes on right now.</div>
      </div>
    );
  }

  async function handleBuild() {
    setError(null);
    if (!seat || !action || !vote) {
      setError('Pick a seat, an action and a vote first.');
      return;
    }
    if (withRationale && (!summary.trim() || !statement.trim())) {
      setError('A rationale needs a summary and a rationale statement, or untick "Publish a rationale".');
      return;
    }
    const walletInfo = wallets.find((w) => w.key === selected);
    if (!walletInfo) {
      setError('Connect a wallet to pay the network fee.');
      return;
    }
    setBuilding(true);
    try {
      const api = (await walletInfo.raw.enable()) as unknown as EnabledWalletApi;
      rememberWallet(selected);
      await assertWalletNetwork(api, network);

      let anchorUrl: string | undefined;
      let anchorHashHex: string | undefined;
      if (withRationale) {
        const res = await fetchWithTimeout('/api/vote/rationale', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            ccHotKeyHash: seat.hotKeyHashHex,
            gaId: action.id,
            cip136: {
              summary,
              rationaleStatement: statement,
              precedentDiscussion: precedent || undefined,
              counterargumentDiscussion: counter || undefined,
              conclusion: conclusion || undefined,
              authorName: (authorName ?? seat.name ?? '') || undefined,
              references: articles.filter((a) => a.label.trim() || a.uri.trim()).map((a) => ({ type: 'RelevantArticles', label: a.label, uri: a.uri })),
            },
          }),
        });
        const data = (await res.json().catch(() => null)) as { url?: string; hash?: string; error?: string } | null;
        if (!res.ok || !data?.url || !data.hash) throw new Error(data?.error ?? 'The rationale could not be published. Please try again.');
        anchorUrl = data.url;
        anchorHashHex = data.hash;
      }

      const { buildCcVoteTx } = await import('@/lib/governance/ccVoteTx.js');
      const tx = await buildCcVoteTx({
        walletApi: api,
        network,
        hotKeyHashHex: seat.hotKeyHashHex,
        govActionId: action.id,
        vote,
        anchorUrl,
        anchorHashHex,
        origin: window.location.origin,
      });
      setBuilt({ ...tx, api, seat, actionId: action.id, vote });
    } catch (err) {
      setError(readableError(err));
    } finally {
      setBuilding(false);
    }
  }

  function handleCheck() {
    if (!built) return;
    setError(null);
    const r = checkCcWitness({ input: paste, bodyHashHex: built.bodyHashHex, hotKeyHashHex: built.seat.hotKeyHashHex });
    if (r.ok) setWitness(r.witness);
    else {
      setWitness(null);
      setError(CC_WITNESS_ERROR_TEXT[r.reason]);
    }
  }

  async function handleSubmit() {
    if (!built || !witness) return;
    setError(null);
    setSubmitting(true);
    try {
      const { singleWitnessSetHex } = await import('@/lib/governance/multisigWitness.js');
      const { Transaction } = await import('@evolution-sdk/evolution');
      // The wallet signs its fee inputs. The body hash stays the same, so the
      // member's signature remains valid next to the wallet's.
      const fundingWs = await built.api.signTx(built.unsignedTxHex, true);
      let finalTx = Transaction.addVKeyWitnessesHex(built.unsignedTxHex, singleWitnessSetHex(witness));
      finalTx = Transaction.addVKeyWitnessesHex(finalTx, fundingWs);
      setTxHash(await built.api.submitTx(finalTx));
    } catch (err) {
      setError(readableError(err));
    } finally {
      setSubmitting(false);
    }
  }

  function startOver() {
    setBuilt(null);
    setPaste('');
    setWitness(null);
    setError(null);
  }

  function download() {
    if (!built) return;
    const blob = new Blob([unsignedTxEnvelope(built.unsignedTxHex)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'cc-vote.unsigned.json';
    a.click();
    URL.revokeObjectURL(a.href);
  }

  if (txHash) {
    return (
      <div className="callout callout--success" role="status">
        <SuccessCheckIcon />
        <div className="callout__body">
          <p style={{ margin: '0 0 0.35rem', fontWeight: 600 }}>Vote submitted</p>
          <p style={{ margin: '0 0 0.5rem', overflowWrap: 'anywhere' }}>
            Transaction:{' '}
            <a href={txExplorerUrl(network, txHash)} target="_blank" rel="noopener noreferrer">
              {txHash}
            </a>{' '}
            <CopyButton value={txHash} label="Copy transaction hash" />
          </p>
          <p style={{ margin: 0, color: 'var(--muted)', fontSize: '0.875rem' }}>
            The vote shows on the action page once the transaction is confirmed and the next sync has run.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="ccv">
      <fieldset className="ccv-step" disabled={locked}>
        <legend>1. Seat</legend>
        {keySeats.map((s) => (
          <label key={s.hotKeyHashHex} className="ccv-option">
            <input type="radio" name="cc-seat" value={s.hotKeyHashHex} checked={seatHex === s.hotKeyHashHex} onChange={() => setSeatHex(s.hotKeyHashHex)} />
            <span>
              <strong>{seatTitle(s)}</strong>
              <span className="ccv-sub">Hot key {s.hotKeyHashHex.slice(0, 10)}…{s.hotKeyHashHex.slice(-6)}</span>
            </span>
          </label>
        ))}
        {scriptSeats.length > 0 && (
          <details className="ccv-script">
            <summary>
              {scriptSeats.length} {scriptSeats.length === 1 ? 'seat uses' : 'seats use'} a script hot credential
            </summary>
            <p style={hint}>
              A script seat votes with several keys or a smart contract. DRepTalk does not build those votes yet, use
              the tooling of the seat's script.
            </p>
            <ul>
              {scriptSeats.map((s) => (
                <li key={s.hotKeyHashHex}>{seatTitle(s)}</li>
              ))}
            </ul>
          </details>
        )}
      </fieldset>

      <fieldset className="ccv-step" disabled={locked}>
        <legend>2. Action and vote</legend>
        <label style={label} htmlFor="cc-action">Governance action</label>
        <select id="cc-action" style={field} value={actionId} onChange={(e) => setActionId(e.target.value)}>
          {actions.map((a) => (
            <option key={a.id} value={a.id}>
              {a.title ?? a.id} ({a.type})
            </option>
          ))}
        </select>
        {action && (
          <p style={hint}>
            {/* Read the action before voting on it. /ga/ resolves the id to its thread. */}
            <a href={`/ga/${encodeURIComponent(action.id)}/`} target="_blank" rel="noopener">Read this action</a>
            {action.expiryEpoch != null && <> · Voting ends at the start of epoch {action.expiryEpoch}</>}
          </p>
        )}
        {previous && (
          <p style={hint} role="note">
            This seat already voted {LEDGER_VOTE[previous] ?? previous} on this action. A new vote replaces it.
          </p>
        )}
        <div className="ccv-votes" role="radiogroup" aria-label="Vote">
          {VOTES.map((v) => (
            <label key={v} className={`ccv-vote${vote === v ? ' is-on' : ''}`}>
              <input type="radio" name="cc-vote" value={v} checked={vote === v} onChange={() => setVote(v)} />
              {CC_VOTE_LABEL[v]}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="ccv-step" disabled={locked}>
        <legend>3. Rationale</legend>
        <label className="ccv-check">
          <input type="checkbox" checked={withRationale} onChange={(e) => setWithRationale(e.target.checked)} />
          Publish a rationale with this vote (recommended)
        </label>
        {withRationale && (
          <>
            <p style={hint}>
              Published in the committee format (CIP-136) and linked from the vote on chain. The hash on chain fixes the
              text, it can not be changed afterwards.
            </p>
            <label style={{ ...label, marginTop: '0.75rem' }} htmlFor="cc-summary">Summary</label>
            <input id="cc-summary" style={field} value={summary} maxLength={CC_SUMMARY_MAX} onChange={(e) => setSummary(e.target.value)} />
            <p style={hint}>{summary.length} of {CC_SUMMARY_MAX} characters, no formatting.</p>
            <label style={{ ...label, marginTop: '0.75rem' }} htmlFor="cc-statement">Rationale statement</label>
            <textarea id="cc-statement" style={field} rows={8} value={statement} onChange={(e) => setStatement(e.target.value)} />
            <p style={hint}>Markdown works here. Name the articles and guardrails your vote relies on.</p>
            <label style={{ ...label, marginTop: '0.75rem' }} htmlFor="cc-author">Author</label>
            <input id="cc-author" style={field} value={authorName ?? seat?.name ?? ''} onChange={(e) => setAuthorName(e.target.value)} placeholder="The name of your seat" />
            <p style={hint}>Shown as the author of the rationale. DRepTalk also uses it to name your seat.</p>
            <details className="ccv-more">
              <summary>More sections (optional)</summary>
              <label style={label} htmlFor="cc-precedent">Precedent discussion</label>
              <textarea id="cc-precedent" style={field} rows={3} value={precedent} onChange={(e) => setPrecedent(e.target.value)} />
              <label style={{ ...label, marginTop: '0.75rem' }} htmlFor="cc-counter">Counterargument discussion</label>
              <textarea id="cc-counter" style={field} rows={3} value={counter} onChange={(e) => setCounter(e.target.value)} />
              <label style={{ ...label, marginTop: '0.75rem' }} htmlFor="cc-conclusion">Conclusion</label>
              <textarea id="cc-conclusion" style={field} rows={2} value={conclusion} onChange={(e) => setConclusion(e.target.value)} />
              <p style={{ ...label, marginTop: '0.75rem' }}>Relevant articles</p>
              {articles.map((a, i) => (
                <div key={a.key} className="ccv-article">
                  <input aria-label={`Article ${i + 1} label`} placeholder="Article II, Section 6" style={field} value={a.label} onChange={(e) => setArticles(articles.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
                  <input aria-label={`Article ${i + 1} link`} placeholder="https://..." style={field} value={a.uri} onChange={(e) => setArticles(articles.map((x, j) => (j === i ? { ...x, uri: e.target.value } : x)))} />
                  <button type="button" className="btn" onClick={() => setArticles(articles.filter((_, j) => j !== i))} aria-label={`Remove article ${i + 1}`}>✕</button>
                </div>
              ))}
              {articles.length < 10 && (
                <button type="button" className="btn" onClick={() => {
                    setArticles([...articles, { key: nextArticleKey, label: '', uri: '' }]);
                    setNextArticleKey(nextArticleKey + 1);
                  }}>Add an article</button>
              )}
            </details>
          </>
        )}
      </fieldset>

      <fieldset className="ccv-step" disabled={locked}>
        <legend>4. Build the transaction</legend>
        <p style={hint}>
          Your wallet only pays the network fee (about 0.2 ada). The vote itself is signed with the seat's hot key in
          the next step, on your own machine.
        </p>
        {wallets.length === 0 ? (
          <p style={hint}>No Cardano wallet extension detected. Please install one (e.g. Lace, Eternl, Typhon).</p>
        ) : (
          <WalletConnection wallets={wallets} selected={selected} onSelect={setSelected} disabled={locked} label="Fee wallet" />
        )}
        {!built && (
          <button type="button" className="btn btn-primary" onClick={() => void handleBuild()} disabled={building || wallets.length === 0} style={{ marginTop: '0.75rem' }}>
            {building ? 'Building...' : 'Build vote transaction'}
          </button>
        )}
      </fieldset>

      {built && commands && (
        <section className="ccv-step ccv-sign" aria-label="Sign with the hot key">
          <h3>5. Sign with the hot key</h3>
          <p style={hint}>
            Your hot key never leaves your machine. Sign this body hash with it and paste the output below. The hash
            belongs to exactly this transaction, building again gives a new one.
          </p>
          <p style={label}>Body hash</p>
          <div className="ccv-copy">
            <code style={mono}>{built.bodyHashHex}</code>
            <CopyButton value={built.bodyHashHex} label="Copy body hash" />
          </div>
          <p style={{ ...label, marginTop: '0.75rem' }}>With cardano-signer</p>
          <div className="ccv-copy">
            <code style={mono}>{commands.signer}</code>
            <CopyButton value={commands.signer} label="Copy cardano-signer command" />
          </div>
          <p style={{ ...label, marginTop: '0.75rem' }}>Or with cardano-cli</p>
          <p style={hint}>
            <button type="button" className="btn" onClick={download}>Download the unsigned transaction</button>
          </p>
          <div className="ccv-copy">
            <code style={mono}>{commands.cli}</code>
            <CopyButton value={commands.cli} label="Copy cardano-cli command" />
          </div>
          <label style={{ ...label, marginTop: '0.75rem' }} htmlFor="cc-witness">Signature</label>
          <textarea
            id="cc-witness"
            style={mono}
            rows={5}
            value={paste}
            onChange={(e) => {
              setPaste(e.target.value);
              setWitness(null);
            }}
            placeholder='{ "signature": "...", "publicKey": "..." }  or the content of cc-vote.witness'
            disabled={submitting}
          />
          {!witness ? (
            <button type="button" className="btn btn-primary" onClick={handleCheck} disabled={!paste.trim()} style={{ marginTop: '0.5rem' }}>
              Check signature
            </button>
          ) : (
            <>
              <p className="ccv-ok" role="status">Signature checked: made with the hot key of {seatTitle(built.seat)} for this transaction.</p>
              <button type="button" className="btn btn-primary" onClick={() => void handleSubmit()} disabled={submitting}>
                {submitting ? 'Submitting...' : 'Pay the fee and submit'}
              </button>
            </>
          )}
          <p style={{ margin: '0.75rem 0 0' }}>
            <button type="button" className="btn" onClick={startOver} disabled={submitting}>Change the vote</button>
          </p>
        </section>
      )}

      {error && (
        <div className="callout callout--error" role="alert">
          <div className="callout__body">{error}</div>
        </div>
      )}
    </div>
  );
}
