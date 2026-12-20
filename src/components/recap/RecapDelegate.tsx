// The delegate call to action on the recap's summary card. An inactive DRep
// gets a note instead of the button. Without a CIP-30 wallet (typical in the X
// in-app browser on a phone) the dialog would be a dead end, so the card offers
// to copy the page link and the DRep ID for the wallet's own browser.
import DelegateButton from '@/components/DelegateButton.js';
import type { DrepTarget } from '@/components/DelegateDialog.js';
import type { CardanoNetwork } from '@/lib/config/network.js';
import type { TrackingViewer } from '@/lib/delegation/trackingOffer.js';
import { reportRecapDelegation } from '@/lib/recap/reportDelegation.js';

interface Props {
  target: DrepTarget;
  network: CardanoNetwork;
  viewer: TrackingViewer;
  inactive: boolean;
  pageUrl: string;
  drepId: string;
  /** The story scans for wallets from page load, so the answer is ready when the summary shows. */
  wallet: { found: boolean; scanning: boolean };
  /** Shows a short confirmation after a copy. */
  onCopied: (what: string) => void;
}

async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export default function RecapDelegate({ target, network, viewer, inactive, pageUrl, drepId, wallet, onCopied }: Props) {
  if (inactive) {
    return <p className="recap-note">This DRep is currently inactive, so a delegation would have no effect.</p>;
  }
  if (!wallet.found && !wallet.scanning) {
    return (
      <div className="recap-nowallet">
        <p className="recap-note">Open this page in your wallet's browser to delegate.</p>
        <div className="recap-cta__row">
          <button
            type="button"
            className="recap-btn recap-btn--ghost"
            onClick={async () => onCopied((await copy(pageUrl)) ? 'Link copied' : 'Copy failed')}
          >
            Copy link
          </button>
          <button
            type="button"
            className="recap-btn recap-btn--ghost"
            onClick={async () => onCopied((await copy(drepId)) ? 'DRep ID copied' : 'Copy failed')}
          >
            Copy DRep ID
          </button>
        </div>
      </div>
    );
  }
  if (!target.credentialHex) return null;
  return (
    <div className="recap-delegate">
      <DelegateButton
        target={target}
        network={network}
        viewer={viewer}
        source="recap"
        reloadOnDone={false}
        onSubmitted={(h) => void reportRecapDelegation(h, drepId)}
      />
    </div>
  );
}
