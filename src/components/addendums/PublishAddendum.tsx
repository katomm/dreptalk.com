import { useEffect, useId, useMemo, useState, type CSSProperties, type FormEvent } from 'react';
import { CopyButton } from '@/components/CopyButton.js';
import MarkdownEditor from '@/components/MarkdownEditor.js';
import WalletPicker from '@/components/WalletPicker.js';
import {
  inputStyle,
  labelStyle,
  linkButtonStyle,
  mutedStyle,
  textAreaStyle,
} from '@/components/drepFormStyles.js';
import {
  ADDENDUM_AUTHOR_NAME_MAX,
  ADDENDUM_BINDING_FIELD_MAX,
  ADDENDUM_BINDING_RATIONALE_MAX,
  ADDENDUM_BINDING_STATEMENTS_MAX,
  ADDENDUM_BINDING_TEXT_MAX,
  ADDENDUM_COMMENT_MAX,
  ADDENDUM_CONTEXT_MAX,
  ADDENDUM_REFERENCES_MAX,
  CIP185_UPDATE_TYPES,
} from '@/lib/addendums/constants.js';
import type { AddendumPublishContext, AddendumUpdateType } from '@/lib/addendums/types.js';
import type { CardanoNetwork } from '@/lib/config/network.js';
import { txExplorerUrl } from '@/lib/config/network.js';
import { blake2b224 } from '@/lib/crypto/blake.js';
import { bytesToHex, hexToBytes } from '@/lib/crypto/hex.js';
import { resolveAnchorUrl } from '@/lib/governance/anchorUrl.js';
import { REFERENCE_LABEL_MAX, REFERENCE_URI_MAX } from '@/lib/governance/infoActionLimits.js';
import { pinRefusalMessage } from '@/lib/governance/pinErrorMessage.js';
import type { WalletApi } from '@/lib/governance/walletUtxos.js';
import { assertWalletNetwork } from '@/lib/wallet/networkGuard.js';
import { rememberWallet, useCardanoWallets } from '@/lib/wallet/useCardanoWallets.js';

interface Props {
  gaId: string;
  govActionId: string;
  network: CardanoNetwork;
  isSignedIn: boolean;
  loginHref: string;
  initialContext?: AddendumPublishContext | null;
}

interface BindingDraft {
  id: string;
  field: string;
  originalText: string;
  revisedText: string;
  rationale: string;
}

interface ReferenceDraft {
  id: string;
  type: 'Other' | 'GovernanceMetadata';
  label: string;
  uri: string;
}

type WalletSignDataApi = Omit<WalletApi, 'signData'> & {
  getNetworkId(): Promise<number>;
  getRewardAddresses(): Promise<string[]>;
  signData(addrHex: string, payloadHex: string): Promise<{ signature: string; key: string }>;
  cip95?: {
    getPubDRepKey(): Promise<string>;
    signData?(addrHex: string, payloadHex: string): Promise<{ signature: string; key: string }>;
  };
};

interface PreparedExternalDoc {
  dataHash: string;
  docJson: string;
  fileName: string;
  txHash: string;
  index: number;
  signerMatch: string;
}

type PublishStep =
  | { kind: 'draft' }
  | { kind: 'external-anchor'; doc: PreparedExternalDoc }
  | { kind: 'done'; txHash: string; dataHash: string; uri: string };

const UPDATE_TYPE_HELP: Record<AddendumUpdateType, string> = {
  Clarification:
    'Author-endorsed when all original authors sign · Resolves ambiguous wording without altering core intent.',
  Correction:
    'Author-endorsed when all original authors sign · Fixes an error, typo, or broken link in the original action.',
  Narrowing:
    'Author-endorsed when all original authors sign · Constrains scope, budget, or timeline to address feedback.',
  Commitment:
    'Author-endorsed when all original authors sign · Records a binding milestone, deliverable, or operational pledge.',
  Withdrawal:
    'Author-endorsed when all original authors sign · Formally disavows the governance action and advises DReps to vote No.',
  Update:
    'Informational only · Shares general progress or community context without altering binding scope.',
};

const fieldsetStyle: CSSProperties = {
  border: '1px solid var(--border)',
  borderRadius: '0.5rem',
  padding: '0.75rem 1rem',
  margin: 0,
  display: 'flex',
  flexDirection: 'column',
  gap: '0.625rem',
};

const legendStyle: CSSProperties = {
  fontSize: '0.85rem',
  fontWeight: 600,
  padding: '0 0.35rem',
  color: 'var(--fg)',
};

const rowGap: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '0.75rem',
};

function makeRowId(): string {
  return Math.random().toString(36).slice(2, 10);
}

function shortHash(hash: string): string {
  return hash.length > 20 ? `${hash.slice(0, 10)}...${hash.slice(-10)}` : hash;
}

function readableError(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  if (
    err &&
    typeof err === 'object' &&
    'info' in err &&
    typeof (err as { info: unknown }).info === 'string'
  ) {
    return (err as { info: string }).info;
  }
  return 'Unexpected wallet or network error. Please try again.';
}

async function signBodyHashWithWallet(
  api: WalletSignDataApi,
  bodyHashHex: string,
  signingKeyMode: 'stake' | 'drep',
  expectedNetworkId: number,
): Promise<{ keyHex: string; signatureHex: string }> {
  if (signingKeyMode === 'drep') {
    if (!api.cip95?.getPubDRepKey) {
      throw new Error(
        'Selected wallet does not support CIP-95 DRep signing. Choose stake key mode or another wallet.',
      );
    }
    const pubKeyHex = await api.cip95.getPubDRepKey();
    const drepKeyHash = blake2b224(hexToBytes(pubKeyHex));
    const drepKeyHashHex = bytesToHex(drepKeyHash);
    const enterpriseHeader = (0x60 | (expectedNetworkId & 0x0f)).toString(16).padStart(2, '0');
    const enterpriseAddrHex = `${enterpriseHeader}${drepKeyHashHex}`;

    const signFn = api.cip95.signData ? api.cip95.signData.bind(api.cip95) : api.signData.bind(api);
    try {
      const res = await signFn(drepKeyHashHex, bodyHashHex);
      return { keyHex: res.key, signatureHex: res.signature };
    } catch {
      const res = await signFn(enterpriseAddrHex, bodyHashHex);
      return { keyHex: res.key, signatureHex: res.signature };
    }
  }

  const rewards = await api.getRewardAddresses();
  const rewardAddrHex = rewards[0];
  if (!rewardAddrHex) {
    throw new Error(
      'Wallet has no stake reward address for signing. Try DRep key (CIP-95) mode instead.',
    );
  }
  const res = await api.signData(rewardAddrHex, bodyHashHex);
  return { keyHex: res.key, signatureHex: res.signature };
}

function StepIndicator({
  stepKind,
  hostMode,
}: {
  stepKind: PublishStep['kind'];
  hostMode: 'pinata' | 'external';
}) {
  const labels =
    hostMode === 'external'
      ? ['1. Draft & sign', '2. Host JSON-LD & anchor', '3. Anchored on-chain']
      : ['1. Draft & sign', '2. Pin & anchor on-chain', '3. Anchored on-chain'];
  const activeIdx = stepKind === 'draft' ? 0 : stepKind === 'external-anchor' ? 1 : 2;

  return (
    <ol
      aria-label="Publishing progress"
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(3, 1fr)',
        gap: '0.375rem',
        listStyle: 'none',
        padding: 0,
        margin: 0,
      }}
    >
      {labels.map((label, idx) => {
        const current = idx === activeIdx;
        const completed = idx < activeIdx;
        return (
          <li
            key={label}
            aria-current={current ? 'step' : undefined}
            style={{
              padding: '0.4rem 0.6rem',
              borderRadius: '0.375rem',
              fontSize: '0.78rem',
              fontWeight: current || completed ? 700 : 500,
              border: `1px solid ${current ? 'var(--accent)' : 'var(--border)'}`,
              background: current
                ? 'color-mix(in srgb, var(--accent) 12%, transparent)'
                : 'var(--bg)',
              color: current ? 'var(--accent)' : completed ? 'var(--fg)' : 'var(--muted)',
              textAlign: 'center',
            }}
          >
            {completed ? `✓ ${label}` : label}
          </li>
        );
      })}
    </ol>
  );
}

export default function PublishAddendum({
  gaId,
  govActionId,
  network,
  isSignedIn,
  loginHref,
  initialContext = null,
}: Props) {
  const formId = useId();
  const contextErrorId = `${formId}-ctx-err`;
  const statusId = `${formId}-status`;
  const { wallets, selected, setSelected } = useCardanoWallets();

  const [ctx, setCtx] = useState<AddendumPublishContext | null>(initialContext);
  const [ctxLoading, setCtxLoading] = useState(isSignedIn && initialContext === null);
  const [ctxError, setCtxError] = useState<string | null>(null);

  const [updateType, setUpdateType] = useState<AddendumUpdateType>('Clarification');
  const [sequenceNumber, setSequenceNumber] = useState(
    String(initialContext?.nextSequenceNumber ?? 1),
  );
  const [supersedes, setSupersedes] = useState('');
  const [updateContext, setUpdateContext] = useState('');
  const [bindings, setBindings] = useState<BindingDraft[]>([]);
  const [references, setReferences] = useState<ReferenceDraft[]>([]);
  const [comment, setComment] = useState('');
  const [authorName, setAuthorName] = useState('');
  const [signingKeyMode, setSigningKeyMode] = useState<'stake' | 'drep'>('stake');
  const [hostMode, setHostMode] = useState<'pinata' | 'external'>(
    initialContext?.pinningAvailable === false ? 'external' : 'pinata',
  );
  const [externalUri, setExternalUri] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [contextInvalid, setContextInvalid] = useState(false);
  const [step, setStep] = useState<PublishStep>({ kind: 'draft' });
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [copiedJson, setCopiedJson] = useState(false);

  // Auto-open the enclosing #publish-addendum <details> when navigated via hash.
  useEffect(() => {
    if (typeof window === 'undefined' || window.location.hash !== '#publish-addendum') return;
    const details = document.getElementById('publish-addendum');
    if (details instanceof HTMLDetailsElement && !details.open) {
      details.open = true;
    }
  }, []);

  useEffect(() => {
    if (!isSignedIn || initialContext !== null) return;
    let active = true;
    setCtxLoading(true);
    fetch(`/api/addendums/context?gaId=${encodeURIComponent(gaId)}`)
      .then(async res => {
        if (!res.ok) throw new Error(`Context request failed (${res.status})`);
        return (await res.json()) as AddendumPublishContext;
      })
      .then(data => {
        if (!active) return;
        setCtx(data);
        setSequenceNumber(String(data.nextSequenceNumber));
        if (!data.pinningAvailable) setHostMode('external');
      })
      .catch(err => {
        if (!active) return;
        setCtxError(readableError(err));
      })
      .finally(() => {
        if (active) setCtxLoading(false);
      });
    return () => {
      active = false;
    };
  }, [gaId, isSignedIn, initialContext]);

  const expectedNetworkId = network === 'mainnet' ? 1 : 0;
  const chosenWallet = useMemo(
    () => wallets.find(w => w.key === selected) ?? null,
    [wallets, selected],
  );

  if (!isSignedIn) {
    return (
      <div className="callout callout--info" style={{ marginTop: '0.75rem' }}>
        <div className="callout__body">
          <p style={{ margin: '0 0 0.5rem' }}>
            Sign in with your Cardano wallet to draft, CIP-0008 sign, and anchor a CIP-0185 addendum
            for this governance action.
          </p>
          <a className="btn btn-primary" href={loginHref}>
            Sign in to publish an addendum
          </a>
        </div>
      </div>
    );
  }

  function addBindingRow() {
    if (bindings.length >= ADDENDUM_BINDING_STATEMENTS_MAX) return;
    setBindings(prev => [
      ...prev,
      { id: makeRowId(), field: '', originalText: '', revisedText: '', rationale: '' },
    ]);
  }

  function removeBindingRow(id: string) {
    setBindings(prev => prev.filter(row => row.id !== id));
  }

  function addReferenceRow() {
    if (references.length >= ADDENDUM_REFERENCES_MAX) return;
    setReferences(prev => [...prev, { id: makeRowId(), type: 'Other', label: '', uri: '' }]);
  }

  function removeReferenceRow(id: string) {
    setReferences(prev => prev.filter(row => row.id !== id));
  }

  function buildRequestPayload() {
    const seqNum = Number(sequenceNumber.trim());
    if (!Number.isInteger(seqNum) || seqNum < 1) {
      throw new Error('Sequence number must be a positive integer.');
    }

    const trimmedSupersedes = supersedes.trim();
    const supersedesNum = trimmedSupersedes ? Number(trimmedSupersedes) : undefined;
    if (
      trimmedSupersedes &&
      (!Number.isInteger(supersedesNum) ||
        (supersedesNum ?? 0) < 1 ||
        (supersedesNum ?? 0) >= seqNum)
    ) {
      throw new Error('Supersedes must be a positive integer less than sequence number.');
    }

    if (!updateContext.trim()) {
      setContextInvalid(true);
      throw new Error('Update context is required.');
    }
    setContextInvalid(false);

    const cleanedBindings = bindings
      .filter(
        b => b.field.trim() || b.revisedText.trim() || b.originalText.trim() || b.rationale.trim(),
      )
      .map(b => {
        if (!b.field.trim() || !b.revisedText.trim()) {
          throw new Error('Each binding statement requires both a field name and revised text.');
        }
        return {
          field: b.field.trim(),
          ...(b.originalText.trim() ? { originalText: b.originalText.trim() } : {}),
          revisedText: b.revisedText.trim(),
          ...(b.rationale.trim() ? { rationale: b.rationale.trim() } : {}),
        };
      });

    const cleanedRefs = references
      .filter(r => r.label.trim() || r.uri.trim())
      .map(r => {
        const uri = r.uri.trim();
        if (!r.label.trim() || !uri || resolveAnchorUrl(uri) === null) {
          throw new Error(
            'Each reference requires a label and a valid https://, http://, or ipfs:// URI.',
          );
        }
        return {
          '@type': r.type,
          label: r.label.trim(),
          uri,
        };
      });

    return {
      gaId,
      updateType,
      sequenceNumber: seqNum,
      ...(supersedesNum !== undefined ? { supersedes: supersedesNum } : {}),
      updateContext: updateContext.trim(),
      ...(cleanedBindings.length > 0 ? { bindingStatements: cleanedBindings } : {}),
      ...(cleanedRefs.length > 0 ? { references: cleanedRefs } : {}),
      ...(comment.trim() ? { comment: comment.trim() } : {}),
    };
  }

  async function enableChosenWallet(): Promise<WalletSignDataApi> {
    if (!chosenWallet) {
      throw new Error('Connect a Cardano wallet extension before signing.');
    }
    const enableOpts = signingKeyMode === 'drep' ? { extensions: [{ cip: 95 }] } : undefined;
    const api = (await chosenWallet.raw.enable(enableOpts)) as unknown as WalletSignDataApi;
    await assertWalletNetwork(api, network);
    return api;
  }

  async function handleSignAndPrepare(e: FormEvent) {
    e.preventDefault();
    setErrorMsg(null);

    let payload: ReturnType<typeof buildRequestPayload>;
    try {
      payload = buildRequestPayload();
    } catch (err) {
      setErrorMsg(readableError(err));
      return;
    }

    try {
      setBusyLabel('Computing canonical CIP-0100 bodyHash...');
      const prepRes = await fetch('/api/addendums/prepare', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const prepJson = (await prepRes.json().catch(() => ({}))) as {
        bodyHash?: string;
        error?: string;
      };
      if (!prepRes.ok || !prepJson.bodyHash) {
        throw new Error(prepJson.error ?? `Prepare failed (${prepRes.status})`);
      }

      setBusyLabel('Waiting for wallet CIP-0008 witness signature...');
      const walletApi = await enableChosenWallet();
      const witness = await signBodyHashWithWallet(
        walletApi,
        prepJson.bodyHash,
        signingKeyMode,
        expectedNetworkId,
      );

      setBusyLabel(
        hostMode === 'pinata'
          ? 'Verifying signature & pinning to IPFS...'
          : 'Verifying signature & building JSON-LD...',
      );
      const finRes = await fetch('/api/addendums/finalize', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ...payload,
          hostMode,
          author: {
            ...(authorName.trim() ? { name: authorName.trim() } : {}),
            keyHex: witness.keyHex,
            signatureHex: witness.signatureHex,
          },
        }),
      });
      const finJson = (await finRes.json().catch(() => ({}))) as {
        hostMode?: 'pinata' | 'external';
        anchorUrl?: string;
        dataHash?: string;
        docJson?: string;
        fileName?: string;
        txHash?: string;
        index?: number;
        signerMatch?: string;
        error?: string;
        message?: string;
        detail?: string;
      };

      if (!finRes.ok) {
        const pinMsg = pinRefusalMessage(finRes.status, finJson.error);
        if (pinMsg) throw new Error(pinMsg);
        if (finJson.error === 'pin_requires_author') {
          setHostMode('external');
          throw new Error(
            finJson.message ??
              'Hosted Pinata IPFS is limited to verified authors. Switched to Bring your own URI.',
          );
        }
        throw new Error(
          finJson.detail ??
            finJson.message ??
            finJson.error ??
            `Finalize failed (${finRes.status})`,
        );
      }

      if (finJson.hostMode === 'external') {
        if (
          !finJson.dataHash ||
          !finJson.docJson ||
          !finJson.fileName ||
          !finJson.txHash ||
          finJson.index === undefined
        ) {
          throw new Error('Server response missing external hosting payload.');
        }
        setStep({
          kind: 'external-anchor',
          doc: {
            dataHash: finJson.dataHash,
            docJson: finJson.docJson,
            fileName: finJson.fileName,
            txHash: finJson.txHash,
            index: finJson.index,
            signerMatch: finJson.signerMatch ?? 'unverified',
          },
        });
        return;
      }

      if (
        !finJson.anchorUrl ||
        !finJson.dataHash ||
        !finJson.txHash ||
        finJson.index === undefined
      ) {
        throw new Error('Server response missing pinned anchor URL.');
      }

      setBusyLabel('Confirm the label 1694 anchor transaction in your wallet...');
      const { submitAddendumAnchor } = await import('@/lib/addendums/anchorTx.js');
      const submitted = await submitAddendumAnchor({
        walletApi: walletApi as unknown as WalletApi,
        network,
        origin: window.location.origin,
        txHash: finJson.txHash,
        index: finJson.index,
        dataHash: finJson.dataHash,
        uri: finJson.anchorUrl,
      });

      if (chosenWallet) rememberWallet(chosenWallet.key);
      setStep({
        kind: 'done',
        txHash: submitted.txHash,
        dataHash: finJson.dataHash,
        uri: finJson.anchorUrl,
      });
    } catch (err) {
      setErrorMsg(readableError(err));
    } finally {
      setBusyLabel(null);
    }
  }

  async function handleAnchorExternal(e: FormEvent) {
    e.preventDefault();
    if (step.kind !== 'external-anchor') return;
    setErrorMsg(null);

    const uri = externalUri.trim();
    if (!uri || resolveAnchorUrl(uri) === null) {
      setErrorMsg(
        'Enter a valid https://, http://, or ipfs:// URI pointing to your uploaded JSON-LD file.',
      );
      return;
    }

    const doc = step.doc;
    try {
      setBusyLabel('Confirm the label 1694 anchor transaction in your wallet...');
      const walletApi = await enableChosenWallet();
      const { submitAddendumAnchor } = await import('@/lib/addendums/anchorTx.js');
      const submitted = await submitAddendumAnchor({
        walletApi: walletApi as unknown as WalletApi,
        network,
        origin: window.location.origin,
        txHash: doc.txHash,
        index: doc.index,
        dataHash: doc.dataHash,
        uri,
      });

      if (chosenWallet) rememberWallet(chosenWallet.key);
      setStep({
        kind: 'done',
        txHash: submitted.txHash,
        dataHash: doc.dataHash,
        uri,
      });
    } catch (err) {
      setErrorMsg(readableError(err));
    } finally {
      setBusyLabel(null);
    }
  }

  function downloadPreparedDoc(doc: PreparedExternalDoc) {
    const blob = new Blob([doc.docJson], { type: 'application/ld+json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = doc.fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function copyPreparedDoc(doc: PreparedExternalDoc) {
    try {
      await navigator.clipboard.writeText(doc.docJson);
      setCopiedJson(true);
      setTimeout(() => setCopiedJson(false), 2000);
    } catch {
      setErrorMsg('Could not access clipboard. Use Download signed JSON-LD instead.');
    }
  }

  function resetToDraft() {
    setErrorMsg(null);
    setBusyLabel(null);
    setStep({ kind: 'draft' });
  }

  const busy = busyLabel !== null;

  return (
    <div style={rowGap}>
      <StepIndicator stepKind={step.kind} hostMode={hostMode} />

      {ctxLoading && <p style={mutedStyle}>Loading governance action authorship context...</p>}
      {ctxError && (
        <div className="callout callout--warning" role="alert">
          <div className="callout__body">{ctxError}</div>
        </div>
      )}

      {ctx && (
        <div className="callout callout--info" role="note">
          <div className="callout__body" style={{ fontSize: '0.85rem' }}>
            <p style={{ margin: '0 0 0.25rem', fontWeight: 600 }}>
              Target: <code>{govActionId}</code> ({ctx.actionType} · {ctx.actionStatus})
            </p>
            {ctx.authorSetStatus === 'verified' && ctx.originalAuthors.length > 0 ? (
              <p style={{ margin: 0 }}>
                Original metadata has {ctx.originalAuthors.length} verified author key(s):{' '}
                {ctx.originalAuthors
                  .map(a => `${a.name ?? 'Unnamed'} (${a.pubKeyHex.slice(0, 8)}...)`)
                  .join(', ')}
                .
              </p>
            ) : ctx.fallbackEligible ? (
              <p style={{ margin: 0 }}>
                Original proposal has no verified author signatures. Signing with the deposit return
                key (<code>{ctx.depositReturnKeyHashHex?.slice(0, 10)}...</code>) will mark this
                addendum as a deposit-account update.
              </p>
            ) : ctx.authorSetStatus === 'pending' ? (
              <p style={{ margin: 0 }}>
                Original proposal author signatures have not been synced yet. Updates signed with
                the original author keys will verify automatically once synced.
              </p>
            ) : (
              <p style={{ margin: 0 }}>
                No matching verified author set or key-based deposit return account is known.
                Updates signed by other keys will carry an Unverified warning and use a self-hosted
                URI.
              </p>
            )}
          </div>
        </div>
      )}

      <div id={statusId} role="status" aria-live="polite">
        {busyLabel && (
          <div className="callout callout--info">
            <div className="callout__body">{busyLabel}</div>
          </div>
        )}
        {step.kind === 'done' && (
          <div className="callout callout--success">
            <div className="callout__body" style={{ fontSize: '0.875rem' }}>
              <p style={{ margin: '0 0 0.4rem', fontWeight: 700 }}>
                Addendum anchor submitted on-chain
              </p>
              <p
                style={{
                  margin: '0 0 0.3rem',
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  gap: '0.35rem',
                  overflowWrap: 'anywhere',
                }}
              >
                <span>Transaction:</span>
                <a
                  href={txExplorerUrl(network, step.txHash)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <code>{step.txHash}</code>
                </a>
                <CopyButton value={step.txHash} label="Copy anchor transaction hash" />
              </p>
              <p style={{ margin: '0 0 0.3rem', overflowWrap: 'anywhere' }}>
                Anchored URI: <code>{step.uri}</code> · Hash:{' '}
                <code title={step.dataHash}>{shortHash(step.dataHash)}</code>{' '}
                <CopyButton value={step.dataHash} label="Copy document hash" />
              </p>
              <p style={{ margin: '0 0 0.65rem', color: 'var(--muted)' }}>
                The addendum timeline updates automatically once the transaction reaches 10 block
                confirmations.
              </p>
              <button type="button" className="btn btn-secondary" onClick={resetToDraft}>
                Publish another addendum
              </button>
            </div>
          </div>
        )}
      </div>

      {errorMsg && (
        <div className="callout callout--error" role="alert">
          <div className="callout__body">{errorMsg}</div>
        </div>
      )}

      {step.kind === 'external-anchor' ? (
        <form onSubmit={handleAnchorExternal} style={rowGap} noValidate>
          <div className="callout callout--info">
            <div className="callout__body" style={{ fontSize: '0.875rem' }}>
              <p style={{ margin: '0 0 0.45rem', fontWeight: 700 }}>
                Step 2 of 2: Host your signed JSON-LD and paste its URI
              </p>
              <ol
                style={{
                  margin: '0 0 0.75rem',
                  paddingLeft: '1.2rem',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.25rem',
                }}
              >
                <li>Download or copy the exact unmodified signed JSON-LD below.</li>
                <li>
                  Upload it to IPFS (e.g. Pinata, Blockfrost, nft.storage) or a public HTTPS host.
                </li>
                <li>
                  Paste the resulting <code>ipfs://</code> or <code>https://</code> URI below to
                  record label <code>1694</code> on-chain (transaction fee only, no deposit).
                </li>
              </ol>

              <div
                style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}
              >
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={busy}
                  onClick={() => downloadPreparedDoc(step.doc)}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}
                >
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                    <polyline points="7 10 12 15 17 10" />
                    <line x1="12" y1="15" x2="12" y2="3" />
                  </svg>
                  Download signed JSON-LD
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={busy}
                  onClick={() => void copyPreparedDoc(step.doc)}
                >
                  {copiedJson ? 'Copied JSON-LD' : 'Copy JSON-LD'}
                </button>
              </div>

              <div
                style={{
                  marginTop: '0.65rem',
                  paddingTop: '0.55rem',
                  borderTop: '1px solid var(--border)',
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: '0.45rem 1rem',
                  fontSize: '0.8rem',
                  color: 'var(--muted)',
                }}
              >
                <span>
                  File: <code title={step.doc.fileName}>{shortHash(step.doc.dataHash)}.jsonld</code>
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}>
                  blake2b-256: <code title={step.doc.dataHash}>{shortHash(step.doc.dataHash)}</code>
                  <CopyButton value={step.doc.dataHash} label="Copy document hash" />
                </span>
              </div>
            </div>
          </div>

          <div>
            <label htmlFor={`${formId}-ext-uri`} style={labelStyle}>
              Hosted document URI (ipfs:// or https://)
            </label>
            <input
              id={`${formId}-ext-uri`}
              type="url"
              required
              disabled={busy}
              value={externalUri}
              onChange={e => setExternalUri(e.target.value)}
              placeholder="ipfs://bafy... or https://example.org/addendum.jsonld"
              style={inputStyle}
            />
          </div>

          <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap' }}>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? 'Confirm in wallet...' : 'Anchor on-chain (label 1694)'}
            </button>
            <button type="button" style={linkButtonStyle} disabled={busy} onClick={resetToDraft}>
              Back to edit
            </button>
          </div>
        </form>
      ) : step.kind === 'draft' ? (
        <form onSubmit={handleSignAndPrepare} style={rowGap} noValidate>
          <p style={{ ...mutedStyle, margin: 0 }}>
            How it works: Draft your update, sign its canonical hash with your wallet (CIP-0008),
            and anchor the pointer on-chain under metadata label <code>1694</code>. Publishing an
            addendum only costs a standard transaction fee (no governance deposit).
          </p>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(11rem, 1fr))',
              gap: '0.75rem',
            }}
          >
            <div>
              <label htmlFor={`${formId}-type`} style={labelStyle}>
                Update type
              </label>
              <select
                id={`${formId}-type`}
                value={updateType}
                onChange={e => setUpdateType(e.target.value as AddendumUpdateType)}
                disabled={busy}
                style={inputStyle}
              >
                {CIP185_UPDATE_TYPES.map(t => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
              <span style={{ ...mutedStyle, display: 'block', marginTop: '0.25rem' }}>
                {UPDATE_TYPE_HELP[updateType]}
              </span>
            </div>
            <div>
              <label htmlFor={`${formId}-seq`} style={labelStyle}>
                Sequence number
              </label>
              <input
                id={`${formId}-seq`}
                type="number"
                min={1}
                required
                value={sequenceNumber}
                onChange={e => setSequenceNumber(e.target.value)}
                disabled={busy}
                style={inputStyle}
              />
              <span style={{ ...mutedStyle, display: 'block', marginTop: '0.25rem' }}>
                Auto-incremented ordering number for this action&apos;s addendum timeline.
              </span>
            </div>
            <div>
              <label htmlFor={`${formId}-sup`} style={labelStyle}>
                Supersedes sequence # (optional)
              </label>
              <input
                id={`${formId}-sup`}
                type="number"
                min={1}
                value={supersedes}
                onChange={e => setSupersedes(e.target.value)}
                disabled={busy}
                placeholder="e.g. 1"
                style={inputStyle}
              />
              <span style={{ ...mutedStyle, display: 'block', marginTop: '0.25rem' }}>
                Marks an earlier addendum sequence as replaced (requires author-complete match).
              </span>
            </div>
          </div>

          <div>
            <MarkdownEditor
              idPrefix={`${formId}-ctx`}
              label="Update context (Markdown, required)"
              value={updateContext}
              onChange={v => {
                setUpdateContext(v);
                if (v.trim()) setContextInvalid(false);
              }}
              maxLength={ADDENDUM_CONTEXT_MAX}
              showCounter
              mentions={false}
              required
              disabled={busy}
              minRows={5}
              placeholder="Explain what is being clarified, corrected, narrowed, committed, or withdrawn..."
            />
            {contextInvalid && (
              <p
                id={contextErrorId}
                style={{
                  margin: '0.25rem 0 0',
                  fontSize: '0.8rem',
                  color: 'var(--danger, #c62828)',
                }}
              >
                Update context is required.
              </p>
            )}
          </div>

          <fieldset style={fieldsetStyle}>
            <legend style={legendStyle}>Binding statements (optional)</legend>
            {bindings.map((row, idx) => (
              <div
                key={row.id}
                style={{
                  border: '1px solid var(--border)',
                  borderRadius: '0.375rem',
                  padding: '0.625rem',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.5rem',
                }}
              >
                <div
                  style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
                >
                  <span style={mutedStyle}>Statement #{idx + 1}</span>
                  <button
                    type="button"
                    style={linkButtonStyle}
                    disabled={busy}
                    onClick={() => removeBindingRow(row.id)}
                  >
                    Remove
                  </button>
                </div>
                <div>
                  <label htmlFor={`${formId}-bs-field-${row.id}`} style={labelStyle}>
                    Target field (e.g. abstract, specification.budget)
                  </label>
                  <input
                    id={`${formId}-bs-field-${row.id}`}
                    type="text"
                    maxLength={ADDENDUM_BINDING_FIELD_MAX}
                    value={row.field}
                    onChange={e =>
                      setBindings(prev =>
                        prev.map(x => (x.id === row.id ? { ...x, field: e.target.value } : x)),
                      )
                    }
                    disabled={busy}
                    style={inputStyle}
                  />
                </div>
                <div>
                  <label htmlFor={`${formId}-bs-orig-${row.id}`} style={labelStyle}>
                    Original text (optional)
                  </label>
                  <textarea
                    id={`${formId}-bs-orig-${row.id}`}
                    rows={2}
                    maxLength={ADDENDUM_BINDING_TEXT_MAX}
                    value={row.originalText}
                    onChange={e =>
                      setBindings(prev =>
                        prev.map(x =>
                          x.id === row.id ? { ...x, originalText: e.target.value } : x,
                        ),
                      )
                    }
                    disabled={busy}
                    style={textAreaStyle}
                  />
                </div>
                <div>
                  <label htmlFor={`${formId}-bs-rev-${row.id}`} style={labelStyle}>
                    Revised text
                  </label>
                  <textarea
                    id={`${formId}-bs-rev-${row.id}`}
                    rows={2}
                    maxLength={ADDENDUM_BINDING_TEXT_MAX}
                    value={row.revisedText}
                    onChange={e =>
                      setBindings(prev =>
                        prev.map(x =>
                          x.id === row.id ? { ...x, revisedText: e.target.value } : x,
                        ),
                      )
                    }
                    disabled={busy}
                    style={textAreaStyle}
                  />
                </div>
                <div>
                  <label htmlFor={`${formId}-bs-rat-${row.id}`} style={labelStyle}>
                    Rationale (optional)
                  </label>
                  <textarea
                    id={`${formId}-bs-rat-${row.id}`}
                    rows={2}
                    maxLength={ADDENDUM_BINDING_RATIONALE_MAX}
                    value={row.rationale}
                    onChange={e =>
                      setBindings(prev =>
                        prev.map(x => (x.id === row.id ? { ...x, rationale: e.target.value } : x)),
                      )
                    }
                    disabled={busy}
                    style={textAreaStyle}
                  />
                </div>
              </div>
            ))}
            <div>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy || bindings.length >= ADDENDUM_BINDING_STATEMENTS_MAX}
                onClick={addBindingRow}
              >
                Add binding statement
              </button>
            </div>
          </fieldset>

          <fieldset style={fieldsetStyle}>
            <legend style={legendStyle}>References (optional)</legend>
            {references.map(row => (
              <div
                key={row.id}
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'auto 1fr 1.5fr auto',
                  gap: '0.5rem',
                  alignItems: 'end',
                }}
              >
                <div>
                  <label htmlFor={`${formId}-ref-type-${row.id}`} style={labelStyle}>
                    Type
                  </label>
                  <select
                    id={`${formId}-ref-type-${row.id}`}
                    value={row.type}
                    onChange={e =>
                      setReferences(prev =>
                        prev.map(x =>
                          x.id === row.id
                            ? { ...x, type: e.target.value as 'Other' | 'GovernanceMetadata' }
                            : x,
                        ),
                      )
                    }
                    disabled={busy}
                    style={inputStyle}
                  >
                    <option value="Other">Other</option>
                    <option value="GovernanceMetadata">GovernanceMetadata</option>
                  </select>
                </div>
                <div>
                  <label htmlFor={`${formId}-ref-lbl-${row.id}`} style={labelStyle}>
                    Label
                  </label>
                  <input
                    id={`${formId}-ref-lbl-${row.id}`}
                    type="text"
                    maxLength={REFERENCE_LABEL_MAX}
                    value={row.label}
                    onChange={e =>
                      setReferences(prev =>
                        prev.map(x => (x.id === row.id ? { ...x, label: e.target.value } : x)),
                      )
                    }
                    disabled={busy}
                    style={inputStyle}
                  />
                </div>
                <div>
                  <label htmlFor={`${formId}-ref-uri-${row.id}`} style={labelStyle}>
                    URI
                  </label>
                  <input
                    id={`${formId}-ref-uri-${row.id}`}
                    type="url"
                    maxLength={REFERENCE_URI_MAX}
                    value={row.uri}
                    onChange={e =>
                      setReferences(prev =>
                        prev.map(x => (x.id === row.id ? { ...x, uri: e.target.value } : x)),
                      )
                    }
                    disabled={busy}
                    placeholder="https://... or ipfs://..."
                    style={inputStyle}
                  />
                </div>
                <button
                  type="button"
                  style={linkButtonStyle}
                  disabled={busy}
                  onClick={() => removeReferenceRow(row.id)}
                >
                  Remove
                </button>
              </div>
            ))}
            <div>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy || references.length >= ADDENDUM_REFERENCES_MAX}
                onClick={addReferenceRow}
              >
                Add reference
              </button>
            </div>
          </fieldset>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(14rem, 1fr))',
              gap: '0.75rem',
            }}
          >
            <div>
              <label htmlFor={`${formId}-name`} style={labelStyle}>
                Signer display name (optional)
              </label>
              <input
                id={`${formId}-name`}
                type="text"
                maxLength={ADDENDUM_AUTHOR_NAME_MAX}
                value={authorName}
                onChange={e => setAuthorName(e.target.value)}
                disabled={busy}
                placeholder="e.g. Author or organization name"
                style={inputStyle}
              />
            </div>
            <div>
              <label htmlFor={`${formId}-comment`} style={labelStyle}>
                CIP-0100 comment (optional)
              </label>
              <input
                id={`${formId}-comment`}
                type="text"
                maxLength={ADDENDUM_COMMENT_MAX}
                value={comment}
                onChange={e => setComment(e.target.value)}
                disabled={busy}
                placeholder="Short optional note covered by signature"
                style={inputStyle}
              />
            </div>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(14rem, 1fr))',
              gap: '0.75rem',
            }}
          >
            <fieldset style={fieldsetStyle}>
              <legend style={legendStyle}>Signing key (CIP-0008)</legend>
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.45rem',
                  fontSize: '0.875rem',
                }}
              >
                <input
                  type="radio"
                  name={`${formId}-signmode`}
                  value="stake"
                  checked={signingKeyMode === 'stake'}
                  onChange={() => setSigningKeyMode('stake')}
                  disabled={busy}
                />
                Stake reward address key (standard CIP-108 / deposit key)
              </label>
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.45rem',
                  fontSize: '0.875rem',
                }}
              >
                <input
                  type="radio"
                  name={`${formId}-signmode`}
                  value="drep"
                  checked={signingKeyMode === 'drep'}
                  onChange={() => setSigningKeyMode('drep')}
                  disabled={busy}
                />
                DRep credential key (CIP-95)
              </label>
            </fieldset>

            <fieldset style={fieldsetStyle}>
              <legend style={legendStyle}>Document hosting</legend>
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.45rem',
                  fontSize: '0.875rem',
                }}
              >
                <input
                  type="radio"
                  name={`${formId}-hostmode`}
                  value="pinata"
                  checked={hostMode === 'pinata'}
                  onChange={() => setHostMode('pinata')}
                  disabled={busy || ctx?.pinningAvailable === false}
                />
                Host on DRepTalk IPFS (Pinata; authors &amp; fallback deposit key only)
              </label>
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.45rem',
                  fontSize: '0.875rem',
                }}
              >
                <input
                  type="radio"
                  name={`${formId}-hostmode`}
                  value="external"
                  checked={hostMode === 'external'}
                  onChange={() => setHostMode('external')}
                  disabled={busy}
                />
                Bring your own URI (download signed JSON-LD &amp; paste URI)
              </label>
            </fieldset>
          </div>

          {wallets.length > 0 ? (
            <WalletPicker
              wallets={wallets}
              selected={selected}
              onSelect={setSelected}
              disabled={busy}
              label="Signing & fee-paying wallet"
            />
          ) : (
            <p style={mutedStyle}>
              No Cardano wallet extension detected yet. Install a CIP-30 wallet (e.g. Lace, Eternl)
              to sign and submit.
            </p>
          )}

          <div>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={busy || wallets.length === 0}
            >
              {busy
                ? 'Signing in wallet...'
                : hostMode === 'pinata'
                  ? 'Sign, pin to IPFS & anchor on-chain'
                  : 'Sign & generate downloadable JSON-LD'}
            </button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
