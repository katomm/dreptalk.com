// Shared form of the invite redeem islands (RedeemCoProposer.tsx,
// RedeemDraftInvite.tsx): a name field, the wallet picker and one signed
// redemption. Reuses the wallet-connect pattern (useCardanoWallets,
// WalletConnection). The island passes the redeem call, the error wording and
// the copy, the flow itself lives here once.
import { useState } from 'react';
import { MAX_CO_PROPOSER_NAME } from '@/lib/auth/coProposerLimits.js';
import type { RedeemCoProposerResult } from '@/lib/auth/redeemCoProposer.js';
import type { WalletApi } from '@/lib/auth/walletLogin.js';
import { useCardanoWallets, rememberWallet } from '@/lib/wallet/useCardanoWallets.js';
import WalletConnection from '@/components/WalletConnection.js';
import { cardStyle, stepHeadingStyle, fieldLabelStyle, inputStyle } from '@/components/signInStyles.js';

interface RedeemInviteFormProps {
  /** Runs the signed redemption with the enabled wallet and the trimmed name. */
  redeem: (api: WalletApi, displayName: string) => Promise<RedeemCoProposerResult>;
  /** Turns a server error code into a sentence. */
  friendlyError: (error: string | undefined) => string;
  /** Where to go after success, given the server's next path if any. */
  destination: (next: string | undefined) => string;
  nameInputId: string;
  submitLabel: string;
  joinedText: string;
}

type RedeemState =
  | { status: 'idle' }
  | { status: 'connecting' }
  | { status: 'awaiting-signature' }
  | { status: 'joined' }
  | { status: 'error'; message: string };

// ---- Icons ------------------------------------------------------------------

const IconWallet = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="2" y="5" width="20" height="14" rx="2" />
    <path d="M2 10h20" />
    <circle cx="17" cy="15" r="1" fill="currentColor" />
  </svg>
);

const IconShieldCheck = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
    <path d="m9 12 2 2 4-4" />
  </svg>
);

const IconError = (
  <svg className="callout__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="10" />
    <line x1="12" y1="8" x2="12" y2="12" />
    <line x1="12" y1="16" x2="12.01" y2="16" />
  </svg>
);

// ---- Form --------------------------------------------------------------------

export default function RedeemInviteForm({
  redeem,
  friendlyError,
  destination,
  nameInputId,
  submitLabel,
  joinedText,
}: RedeemInviteFormProps) {
  const [name, setName] = useState('');
  const [redeemState, setRedeemState] = useState<RedeemState>({ status: 'idle' });
  const { wallets, selected: selectedWallet, setSelected: setSelectedWallet, scanning } = useCardanoWallets();

  const busy = redeemState.status === 'connecting' || redeemState.status === 'awaiting-signature';
  const trimmedName = name.trim();
  const canSubmit = trimmedName.length > 0 && trimmedName.length <= MAX_CO_PROPOSER_NAME && !busy;

  async function doRedeem() {
    if (!canSubmit) return;
    const walletInfo = wallets.find((w) => w.key === selectedWallet);
    if (!walletInfo) return;

    setRedeemState({ status: 'connecting' });
    let api: WalletApi;
    try {
      api = await walletInfo.raw.enable();
    } catch {
      setRedeemState({ status: 'error', message: 'Wallet connection was rejected.' });
      return;
    }

    setRedeemState({ status: 'awaiting-signature' });
    const result = await redeem(api, trimmedName);

    if (result.ok) {
      rememberWallet(selectedWallet);
      setRedeemState({ status: 'joined' });
      window.location.assign(destination(result.next));
    } else {
      setRedeemState({ status: 'error', message: friendlyError(result.error) });
    }
  }

  if (redeemState.status === 'joined') {
    return (
      <div style={cardStyle}>
        <p role="status" style={{ margin: 0, fontSize: '0.9375rem' }}>
          {joinedText}
        </p>
      </div>
    );
  }

  return (
    <div style={cardStyle}>
      {/* Step 1: name */}
      <div>
        <span style={stepHeadingStyle}>1. Your name</span>
        <label htmlFor={nameInputId} style={fieldLabelStyle}>
          How should your posts be attributed?
        </label>
        <input
          id={nameInputId}
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={MAX_CO_PROPOSER_NAME}
          placeholder="Your name"
          disabled={busy}
          style={inputStyle}
        />
      </div>

      {/* Step 2: wallet */}
      <div>
        <span style={stepHeadingStyle}>2. Your wallet</span>
        {wallets.length === 0 ? (
          <p role="status" aria-live="polite" style={{ margin: 0, color: 'var(--muted)', fontSize: '0.875rem' }}>
            {scanning
              ? 'Looking for a wallet extension...'
              : 'No Cardano wallet extension detected. Please install one (e.g. Lace, Eternl, Typhon).'}
          </p>
        ) : (
          <WalletConnection wallets={wallets} selected={selectedWallet} onSelect={setSelectedWallet} disabled={busy} label="" />
        )}
      </div>

      <button
        type="button"
        className="btn btn-primary"
        onClick={doRedeem}
        disabled={!canSubmit || wallets.length === 0}
        style={{ width: '100%', padding: '0.65rem 1rem', fontSize: '0.9375rem', opacity: !canSubmit || wallets.length === 0 ? 0.7 : 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem' }}
      >
        {IconWallet}
        {redeemState.status === 'connecting'
          ? 'Connecting...'
          : redeemState.status === 'awaiting-signature'
            ? 'Please sign in your wallet...'
            : submitLabel}
      </button>

      <p style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.4rem', margin: 0, fontSize: '0.8125rem', color: 'var(--muted)', textAlign: 'center' }}>
        {IconShieldCheck}
        You will sign a one-time message. This does not submit a transaction or cost fees.
      </p>

      {redeemState.status === 'error' && (
        <div className="callout callout--error" role="alert">
          {IconError}
          <div className="callout__body">{redeemState.message}</div>
        </div>
      )}
    </div>
  );
}
