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
import { fetchWithTimeout } from '@/lib/http/fetchWithTimeout.js';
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

/** Where the signed document lives: on DRepTalk (default), on IPFS, or behind the author's own link. */
type HostMode = 'dreptalk' | 'pinata' | 'external';

type DraftPayload = {
  gaId: string;
  updateType: AddendumUpdateType;
  sequenceNumber: number;
  supersedes?: number;
  updateContext: string;
  bindingStatements?: Array<{ field: string; originalText?: string; revisedText: string; rationale?: string }>;
  references?: Array<{ '@type': 'Other'; label: string; uri: string }>;
  comment?: string;
};

interface PreparedExternalDoc {
  dataHash: string;
  docJson: string;
  fileName: string;
  txHash: string;
  index: number;
}

type PublishStep =
  | { kind: 'draft' }
  | { kind: 'preview'; payload: DraftPayload; html: string | null }
  | { kind: 'external-anchor'; doc: PreparedExternalDoc }
  | { kind: 'done'; txHash: string };

const UPDATE_TYPE_HELP: Record<AddendumUpdateType, string> = {
  Clarification: 'Explains unclear wording without changing what the action asks for.',
  Correction: 'Fixes a mistake, typo or broken link in the original action.',
  Narrowing: 'Reduces the scope, budget or timeline, for example in response to feedback.',
  Commitment: 'Promises a milestone, deliverable or way of working.',
  Withdrawal: 'Withdraws support for the action and asks DReps to vote No.',
  Update: 'Shares progress or context. Changes nothing about the action.',
};

const HOST_COPY: Record<HostMode, { busy: string; summary: string; cta: string }> = {
  dreptalk: {
    busy: 'Checking the signature and storing on DRepTalk...',
    summary: 'DRepTalk hosts the addendum.',
    cta: 'Sign and publish',
  },
  pinata: {
    busy: 'Checking the signature and storing on IPFS...',
    summary: 'DRepTalk stores the addendum on IPFS.',
    cta: 'Sign and publish',
  },
  external: {
    busy: 'Checking the signature...',
    summary: 'You host the signed file yourself and paste its link after signing.',
    cta: 'Sign',
  },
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

const checkLabelStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'flex-start',
  gap: '0.45rem',
  fontSize: '0.875rem',
};

const helpStyle: CSSProperties = { ...mutedStyle, display: 'block', marginTop: '0.25rem' };

function makeRowId(): string {
  return Math.random().toString(36).slice(2, 10);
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
      throw new Error('This wallet cannot sign with a DRep key. Sign with the stake key or use another wallet.');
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
    throw new Error('This wallet has no stake address to sign with. Try the DRep key under Advanced.');
  }
  const res = await api.signData(rewardAddrHex, bodyHashHex);
  return { keyHex: res.key, signatureHex: res.signature };
}

/** Renders the addendum text the way the action page will, through the shared preview endpoint. */
async function renderPreviewHtml(md: string): Promise<string | null> {
  try {
    const res = await fetchWithTimeout('/api/preview', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ parts: { body: md } }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { html: string | { body?: string } };
    return typeof data.html === 'string' ? data.html : (data.html.body ?? null);
  } catch {
    return null;
  }
}

function AuthorshipNote({ ctx }: { ctx: AddendumPublishContext }) {
  if (ctx.authorSetStatus === 'verified' && ctx.originalAuthors.length > 0) {
    const names = ctx.originalAuthors.map((a) => a.name ?? 'an unnamed author').join(', ');
    return (
      <p style={{ margin: 0 }}>
        Signed by the original authors ({names}), your addendum is shown as verified. Sign with the
        same wallet key that signed the proposal.
      </p>
    );
  }
  if (ctx.fallbackEligible && ctx.authorSetStatus === 'verified') {
    return (
      <p style={{ margin: 0 }}>
        The proposal has no signing authors. Signed with the wallet that receives the deposit back,
        your addendum is shown as signed by the deposit return account. It is not shown as an author
        statement.
      </p>
    );
  }
  if (ctx.fallbackEligible) {
    return (
      <p style={{ margin: 0 }}>
        The original proposal document could not be verified, so its authors are unknown. Signed with
        the wallet that receives the deposit back, your addendum is shown with a warning that the
        authors are unknown.
      </p>
    );
  }
  if (ctx.authorSetStatus === 'pending') {
    return (
      <p style={{ margin: 0 }}>
        We are still checking who signed the original proposal. If you are one of its authors, your
        addendum is verified automatically once that check is done.
      </p>
    );
  }
  return (
    <p style={{ margin: 0 }}>
      We could not find the authors of this action. Your addendum would be shown as unverified, and
      DRepTalk cannot host it for you. You can still publish it with your own link under Advanced.
    </p>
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
  const [chosenHostMode, setHostMode] = useState<HostMode>('dreptalk');
  const [externalUri, setExternalUri] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [contextInvalid, setContextInvalid] = useState(false);
  const [step, setStep] = useState<PublishStep>({ kind: 'draft' });
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [copiedJson, setCopiedJson] = useState(false);

  // Without a key DRepTalk can verify, hosting would be refused, so the own link is the only way.
  const canHost = ctx?.hostingEligible ?? true;
  const hostMode: HostMode = canHost ? chosenHostMode : 'external';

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
      .then(async (res) => {
        if (!res.ok) throw new Error(`Could not load this action (${res.status})`);
        return (await res.json()) as AddendumPublishContext;
      })
      .then((data) => {
        if (!active) return;
        setCtx(data);
        setSequenceNumber(String(data.nextSequenceNumber));
      })
      .catch((err) => {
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
    () => wallets.find((w) => w.key === selected) ?? null,
    [wallets, selected],
  );

  if (!isSignedIn) {
    return (
      <div className="callout callout--info" style={{ marginTop: '0.75rem' }}>
        <div className="callout__body">
          <p style={{ margin: '0 0 0.5rem' }}>
            Sign in with your Cardano wallet to publish an addendum for this governance action.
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
    setBindings((prev) => [
      ...prev,
      { id: makeRowId(), field: '', originalText: '', revisedText: '', rationale: '' },
    ]);
  }

  function updateBinding(id: string, patch: Partial<BindingDraft>) {
    setBindings((prev) => prev.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  }

  function updateReference(id: string, patch: Partial<ReferenceDraft>) {
    setReferences((prev) => prev.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  }

  function removeBindingRow(id: string) {
    setBindings((prev) => prev.filter((row) => row.id !== id));
  }

  function addReferenceRow() {
    if (references.length >= ADDENDUM_REFERENCES_MAX) return;
    setReferences((prev) => [...prev, { id: makeRowId(), label: '', uri: '' }]);
  }

  function removeReferenceRow(id: string) {
    setReferences((prev) => prev.filter((row) => row.id !== id));
  }

  function buildRequestPayload(): DraftPayload {
    const seqNum = Number(sequenceNumber.trim());
    if (!Number.isInteger(seqNum) || seqNum < 1) {
      throw new Error('The addendum number under Advanced must be a whole number of 1 or more.');
    }

    const trimmedSupersedes = supersedes.trim();
    const supersedesNum = trimmedSupersedes ? Number(trimmedSupersedes) : undefined;
    if (
      trimmedSupersedes &&
      (!Number.isInteger(supersedesNum) ||
        (supersedesNum ?? 0) < 1 ||
        (supersedesNum ?? 0) >= seqNum)
    ) {
      throw new Error('The replaced addendum number must be lower than this addendum\'s number.');
    }

    if (!updateContext.trim()) {
      setContextInvalid(true);
      throw new Error('Describe what changes before you continue.');
    }
    setContextInvalid(false);

    const cleanedBindings = bindings
      .filter(
        (b) => b.field.trim() || b.revisedText.trim() || b.originalText.trim() || b.rationale.trim(),
      )
      .map((b) => {
        if (!b.field.trim() || !b.revisedText.trim()) {
          throw new Error('Each exact change needs the part of the proposal and the new wording.');
        }
        return {
          field: b.field.trim(),
          ...(b.originalText.trim() ? { originalText: b.originalText.trim() } : {}),
          revisedText: b.revisedText.trim(),
          ...(b.rationale.trim() ? { rationale: b.rationale.trim() } : {}),
        };
      });

    const cleanedRefs = references
      .filter((r) => r.label.trim() || r.uri.trim())
      .map((r) => {
        const uri = r.uri.trim();
        if (!r.label.trim() || !uri || resolveAnchorUrl(uri) === null) {
          throw new Error('Each link needs a title and a URL starting with https://, http:// or ipfs://.');
        }
        return { '@type': 'Other' as const, label: r.label.trim(), uri };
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
      throw new Error('Connect a Cardano wallet first.');
    }
    const enableOpts = signingKeyMode === 'drep' ? { extensions: [{ cip: 95 }] } : undefined;
    const api = (await chosenWallet.raw.enable(enableOpts)) as unknown as WalletSignDataApi;
    await assertWalletNetwork(api, network);
    return api;
  }

  async function handlePreview(e: FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    let payload: DraftPayload;
    try {
      payload = buildRequestPayload();
    } catch (err) {
      setErrorMsg(readableError(err));
      return;
    }
    setBusyLabel('Preparing the preview...');
    const html = await renderPreviewHtml(payload.updateContext);
    setBusyLabel(null);
    setStep({ kind: 'preview', payload, html });
  }

  async function submitAnchor(
    walletApi: WalletSignDataApi,
    anchor: { txHash: string; index: number; dataHash: string; uri: string },
  ) {
    setBusyLabel('Approve the transaction in your wallet (2 of 2)...');
    const { submitAddendumAnchor } = await import('@/lib/addendums/anchorTx.js');
    const submitted = await submitAddendumAnchor({
      walletApi: walletApi as unknown as WalletApi,
      network,
      origin: window.location.origin,
      ...anchor,
    });
    if (chosenWallet) rememberWallet(chosenWallet.key);
    setStep({ kind: 'done', txHash: submitted.txHash });
  }

  async function handlePublish() {
    if (step.kind !== 'preview') return;
    const payload = step.payload;
    setErrorMsg(null);

    try {
      setBusyLabel('Preparing your addendum...');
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
        throw new Error(prepJson.error ?? `Preparing failed (${prepRes.status})`);
      }

      setBusyLabel('Sign the addendum in your wallet (1 of 2)...');
      const walletApi = await enableChosenWallet();
      const witness = await signBodyHashWithWallet(
        walletApi,
        prepJson.bodyHash,
        signingKeyMode,
        expectedNetworkId,
      );

      setBusyLabel(HOST_COPY[hostMode].busy);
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
        hostMode?: HostMode;
        anchorUrl?: string;
        dataHash?: string;
        docJson?: string;
        fileName?: string;
        txHash?: string;
        index?: number;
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
              'DRepTalk hosts addendums only for the original authors. Publish it with your own link instead.',
          );
        }
        if (finJson.error === 'invalid_witness') {
          throw new Error('The wallet signature could not be verified. Please try again.');
        }
        throw new Error(finJson.message ?? finJson.error ?? `Publishing failed (${finRes.status})`);
      }

      if (finJson.hostMode === 'external') {
        if (
          !finJson.dataHash ||
          !finJson.docJson ||
          !finJson.fileName ||
          !finJson.txHash ||
          finJson.index === undefined
        ) {
          throw new Error('The server response was incomplete. Please try again.');
        }
        setStep({
          kind: 'external-anchor',
          doc: {
            dataHash: finJson.dataHash,
            docJson: finJson.docJson,
            fileName: finJson.fileName,
            txHash: finJson.txHash,
            index: finJson.index,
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
        throw new Error('The server response was incomplete. Please try again.');
      }

      await submitAnchor(walletApi, {
        txHash: finJson.txHash,
        index: finJson.index,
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
      setErrorMsg('Enter the link to your uploaded file, starting with https://, http:// or ipfs://.');
      return;
    }

    const doc = step.doc;
    try {
      const walletApi = await enableChosenWallet();
      await submitAnchor(walletApi, { txHash: doc.txHash, index: doc.index, dataHash: doc.dataHash, uri });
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
      setErrorMsg('Could not copy to the clipboard. Use Download instead.');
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
      {ctxLoading && <p style={mutedStyle}>Loading...</p>}
      {ctxError && (
        <div className="callout callout--warning" role="alert">
          <div className="callout__body">{ctxError}</div>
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
              <p style={{ margin: '0 0 0.4rem', fontWeight: 700 }}>Addendum published</p>
              <p style={{ margin: '0 0 0.3rem' }}>
                It shows up on this page a few minutes after the transaction is confirmed.
              </p>
              <p
                style={{
                  margin: '0 0 0.65rem',
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  gap: '0.35rem',
                  overflowWrap: 'anywhere',
                }}
              >
                <a href={txExplorerUrl(network, step.txHash)} target="_blank" rel="noopener noreferrer">
                  View transaction
                </a>
                <CopyButton value={step.txHash} label="Copy transaction hash" />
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

      {step.kind === 'external-anchor' && (
        <form onSubmit={handleAnchorExternal} style={rowGap} noValidate>
          <div className="callout callout--info">
            <div className="callout__body" style={{ fontSize: '0.875rem' }}>
              <p style={{ margin: '0 0 0.45rem', fontWeight: 700 }}>Upload the signed file, then paste its link</p>
              <p style={{ margin: '0 0 0.75rem' }}>
                Upload this file unchanged to any public place, such as IPFS or your own website. Any
                edit to the file breaks the signature.
              </p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={busy}
                  onClick={() => downloadPreparedDoc(step.doc)}
                >
                  Download file
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={busy}
                  onClick={() => void copyPreparedDoc(step.doc)}
                >
                  {copiedJson ? 'Copied' : 'Copy contents'}
                </button>
              </div>
            </div>
          </div>

          <div>
            <label htmlFor={`${formId}-ext-uri`} style={labelStyle}>
              Link to the uploaded file
            </label>
            <input
              id={`${formId}-ext-uri`}
              type="url"
              required
              disabled={busy}
              value={externalUri}
              onChange={(e) => setExternalUri(e.target.value)}
              placeholder="https://... or ipfs://..."
              style={inputStyle}
            />
          </div>

          <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap' }}>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? 'Confirm in wallet...' : 'Publish'}
            </button>
            <button type="button" style={linkButtonStyle} disabled={busy} onClick={resetToDraft}>
              Back to edit
            </button>
          </div>
        </form>
      )}

      {step.kind === 'preview' && (
        <div style={rowGap}>
          <p style={{ ...mutedStyle, margin: 0 }}>
            This is how your addendum will appear. Check it before you publish, it cannot be edited
            afterwards. You can only publish a new addendum that replaces it.
          </p>
          <article className="card" aria-label="Addendum preview" style={{ padding: '1rem 1.25rem' }}>
            <p style={{ margin: '0 0 0.5rem', fontWeight: 700 }}>
              {step.payload.updateType} #{step.payload.sequenceNumber}
              {step.payload.supersedes !== undefined && (
                <span style={{ fontWeight: 400, color: 'var(--muted)' }}>
                  {' '}
                  (replaces #{step.payload.supersedes})
                </span>
              )}
            </p>
            {step.html ? (
              // biome-ignore lint/security/noDangerouslySetInnerHtml: step.html is server-sanitized markdown (renderMarkdown in src/lib/markdown.ts, via /api/preview)
              <div className="prose" dangerouslySetInnerHTML={{ __html: step.html }} />
            ) : (
              <p style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{step.payload.updateContext}</p>
            )}
            {step.payload.bindingStatements && (
              <div style={{ marginTop: '0.75rem' }}>
                <p style={{ margin: '0 0 0.35rem', fontWeight: 600 }}>Exact changes</p>
                <ul style={{ margin: 0, paddingLeft: '1.2rem' }}>
                  {step.payload.bindingStatements.map((b) => (
                    <li key={`${b.field}-${b.revisedText}`}>
                      <strong>{b.field}:</strong> {b.revisedText}
                      {b.originalText && <span style={{ color: 'var(--muted)' }}> (was: {b.originalText})</span>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {step.payload.references && (
              <div style={{ marginTop: '0.75rem' }}>
                <p style={{ margin: '0 0 0.35rem', fontWeight: 600 }}>Links</p>
                <ul style={{ margin: 0, paddingLeft: '1.2rem' }}>
                  {step.payload.references.map((r) => (
                    <li key={r.uri}>
                      {r.label} <span style={{ color: 'var(--muted)' }}>({r.uri})</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {(authorName.trim() || step.payload.comment) && (
              <p style={{ margin: '0.75rem 0 0', color: 'var(--muted)' }}>
                {authorName.trim() && <>Signed as {authorName.trim()}. </>}
                {step.payload.comment && <>Note: {step.payload.comment}</>}
              </p>
            )}
          </article>
          <p style={{ ...mutedStyle, margin: 0 }}>
            {HOST_COPY[hostMode].summary} Your wallet asks twice: once to sign the addendum and once to approve
            the transaction, which costs only the network fee.
          </p>
          <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || wallets.length === 0}
              onClick={() => void handlePublish()}
            >
              {busy ? 'Confirm in wallet...' : HOST_COPY[hostMode].cta}
            </button>
            <button type="button" style={linkButtonStyle} disabled={busy} onClick={resetToDraft}>
              Back to edit
            </button>
          </div>
        </div>
      )}

      {step.kind === 'draft' && (
        <form onSubmit={handlePreview} style={rowGap} noValidate>
          <p style={{ ...mutedStyle, margin: 0 }}>
            An addendum lets the authors clarify, correct or narrow this governance action after it
            was submitted. The action on chain stays unchanged, and publishing costs only the network
            fee.
          </p>

          {ctx && (
            <div className="callout callout--info" role="note">
              <div className="callout__body" style={{ fontSize: '0.85rem' }}>
                <AuthorshipNote ctx={ctx} />
              </div>
            </div>
          )}

          <div>
            <label htmlFor={`${formId}-type`} style={labelStyle}>
              Type of addendum
            </label>
            <select
              id={`${formId}-type`}
              value={updateType}
              onChange={(e) => setUpdateType(e.target.value as AddendumUpdateType)}
              disabled={busy}
              style={inputStyle}
            >
              {CIP185_UPDATE_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <span style={helpStyle}>{UPDATE_TYPE_HELP[updateType]}</span>
          </div>

          <div>
            <MarkdownEditor
              idPrefix={`${formId}-ctx`}
              label="What changes, and why"
              value={updateContext}
              onChange={(v) => {
                setUpdateContext(v);
                if (v.trim()) setContextInvalid(false);
              }}
              maxLength={ADDENDUM_CONTEXT_MAX}
              showCounter
              mentions={false}
              required
              disabled={busy}
              minRows={5}
              placeholder="Explain what you clarify, correct, narrow, commit to or withdraw..."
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
                Describe what changes.
              </p>
            )}
          </div>

          <fieldset style={fieldsetStyle}>
            <legend style={legendStyle}>Exact changes to the proposal (optional)</legend>
            <span style={{ ...mutedStyle, marginTop: '-0.25rem' }}>
              Quote the old and the new wording, for example of the budget or the timeline.
            </span>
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
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={mutedStyle}>Change {idx + 1}</span>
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
                    Part of the proposal (e.g. budget)
                  </label>
                  <input
                    id={`${formId}-bs-field-${row.id}`}
                    type="text"
                    maxLength={ADDENDUM_BINDING_FIELD_MAX}
                    value={row.field}
                    onChange={(e) => updateBinding(row.id, { field: e.target.value })}
                    disabled={busy}
                    style={inputStyle}
                  />
                </div>
                <div>
                  <label htmlFor={`${formId}-bs-orig-${row.id}`} style={labelStyle}>
                    Old wording (optional)
                  </label>
                  <textarea
                    id={`${formId}-bs-orig-${row.id}`}
                    rows={2}
                    maxLength={ADDENDUM_BINDING_TEXT_MAX}
                    value={row.originalText}
                    onChange={(e) => updateBinding(row.id, { originalText: e.target.value })}
                    disabled={busy}
                    style={textAreaStyle}
                  />
                </div>
                <div>
                  <label htmlFor={`${formId}-bs-rev-${row.id}`} style={labelStyle}>
                    New wording
                  </label>
                  <textarea
                    id={`${formId}-bs-rev-${row.id}`}
                    rows={2}
                    maxLength={ADDENDUM_BINDING_TEXT_MAX}
                    value={row.revisedText}
                    onChange={(e) => updateBinding(row.id, { revisedText: e.target.value })}
                    disabled={busy}
                    style={textAreaStyle}
                  />
                </div>
                <div>
                  <label htmlFor={`${formId}-bs-rat-${row.id}`} style={labelStyle}>
                    Reason (optional)
                  </label>
                  <textarea
                    id={`${formId}-bs-rat-${row.id}`}
                    rows={2}
                    maxLength={ADDENDUM_BINDING_RATIONALE_MAX}
                    value={row.rationale}
                    onChange={(e) => updateBinding(row.id, { rationale: e.target.value })}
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
                Add a change
              </button>
            </div>
          </fieldset>

          <fieldset style={fieldsetStyle}>
            <legend style={legendStyle}>Links (optional)</legend>
            {references.map((row) => (
              <div
                key={row.id}
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'minmax(8rem, 1fr) minmax(10rem, 1.5fr) auto',
                  gap: '0.5rem',
                  alignItems: 'end',
                }}
              >
                <div>
                  <label htmlFor={`${formId}-ref-lbl-${row.id}`} style={labelStyle}>
                    Title
                  </label>
                  <input
                    id={`${formId}-ref-lbl-${row.id}`}
                    type="text"
                    maxLength={REFERENCE_LABEL_MAX}
                    value={row.label}
                    onChange={(e) => updateReference(row.id, { label: e.target.value })}
                    disabled={busy}
                    style={inputStyle}
                  />
                </div>
                <div>
                  <label htmlFor={`${formId}-ref-uri-${row.id}`} style={labelStyle}>
                    URL
                  </label>
                  <input
                    id={`${formId}-ref-uri-${row.id}`}
                    type="url"
                    maxLength={REFERENCE_URI_MAX}
                    value={row.uri}
                    onChange={(e) => updateReference(row.id, { uri: e.target.value })}
                    disabled={busy}
                    placeholder="https://..."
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
                Add a link
              </button>
            </div>
          </fieldset>

          <div>
            <label htmlFor={`${formId}-name`} style={labelStyle}>
              Your name (optional)
            </label>
            <input
              id={`${formId}-name`}
              type="text"
              maxLength={ADDENDUM_AUTHOR_NAME_MAX}
              value={authorName}
              onChange={(e) => setAuthorName(e.target.value)}
              disabled={busy}
              placeholder="Shown next to your signature"
              style={inputStyle}
            />
          </div>

          {canHost && ctx?.pinningAvailable !== false && hostMode !== 'external' && (
            <label style={checkLabelStyle}>
              <input
                type="checkbox"
                checked={hostMode === 'pinata'}
                onChange={(e) => setHostMode(e.target.checked ? 'pinata' : 'dreptalk')}
                disabled={busy}
              />
              <span>
                Store on IPFS instead of DRepTalk
                <span style={helpStyle}>
                  IPFS keeps the addendum available independently of DRepTalk.
                </span>
              </span>
            </label>
          )}

          <details>
            <summary style={{ cursor: 'pointer', fontSize: '0.875rem' }}>Advanced</summary>
            <div style={{ ...rowGap, marginTop: '0.75rem' }}>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(11rem, 1fr))',
                  gap: '0.75rem',
                }}
              >
                <div>
                  <label htmlFor={`${formId}-seq`} style={labelStyle}>
                    Addendum number
                  </label>
                  <input
                    id={`${formId}-seq`}
                    type="number"
                    min={1}
                    required
                    value={sequenceNumber}
                    onChange={(e) => setSequenceNumber(e.target.value)}
                    disabled={busy}
                    style={inputStyle}
                  />
                  <span style={helpStyle}>Counts up for each addendum to this action.</span>
                </div>
                <div>
                  <label htmlFor={`${formId}-sup`} style={labelStyle}>
                    Replaces addendum number (optional)
                  </label>
                  <input
                    id={`${formId}-sup`}
                    type="number"
                    min={1}
                    value={supersedes}
                    onChange={(e) => setSupersedes(e.target.value)}
                    disabled={busy}
                    placeholder="e.g. 1"
                    style={inputStyle}
                  />
                  <span style={helpStyle}>An addendum signed by all authors can only be replaced by one that all authors sign.</span>
                </div>
              </div>

              <div>
                <label htmlFor={`${formId}-comment`} style={labelStyle}>
                  Short note (optional)
                </label>
                <input
                  id={`${formId}-comment`}
                  type="text"
                  maxLength={ADDENDUM_COMMENT_MAX}
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  disabled={busy}
                  style={inputStyle}
                />
              </div>

              <fieldset style={fieldsetStyle}>
                <legend style={legendStyle}>Sign with</legend>
                <label style={checkLabelStyle}>
                  <input
                    type="radio"
                    name={`${formId}-signmode`}
                    value="stake"
                    checked={signingKeyMode === 'stake'}
                    onChange={() => setSigningKeyMode('stake')}
                    disabled={busy}
                  />
                  The wallet&apos;s stake key (usual for proposals)
                </label>
                <label style={checkLabelStyle}>
                  <input
                    type="radio"
                    name={`${formId}-signmode`}
                    value="drep"
                    checked={signingKeyMode === 'drep'}
                    onChange={() => setSigningKeyMode('drep')}
                    disabled={busy}
                  />
                  The wallet&apos;s DRep key
                </label>
              </fieldset>

              <label style={checkLabelStyle}>
                <input
                  type="checkbox"
                  checked={hostMode === 'external'}
                  onChange={(e) => setHostMode(e.target.checked ? 'external' : 'dreptalk')}
                  disabled={busy || !canHost}
                />
                <span>
                  Host it myself
                  <span style={helpStyle}>
                    You download the signed file, upload it anywhere public and paste its link.
                  </span>
                </span>
              </label>

              <details>
                <summary style={{ cursor: 'pointer', fontSize: '0.8rem', color: 'var(--muted)' }}>
                  Technical details
                </summary>
                <p style={{ ...mutedStyle, margin: '0.5rem 0 0', overflowWrap: 'anywhere' }}>
                  The addendum is a CIP-0185 document for <code>{govActionId}</code>, signed with
                  CIP-0008 over its canonical body hash and anchored on chain under transaction
                  metadata label 1694.
                </p>
              </details>
            </div>
          </details>

          {wallets.length > 0 ? (
            <WalletPicker
              wallets={wallets}
              selected={selected}
              onSelect={setSelected}
              disabled={busy}
              label="Wallet"
            />
          ) : (
            <p style={mutedStyle}>
              No Cardano wallet found. Install a browser wallet such as Lace or Eternl to publish.
            </p>
          )}

          <div>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              Preview addendum
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
