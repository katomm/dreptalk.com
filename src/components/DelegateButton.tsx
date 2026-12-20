// React island: the "Delegate voting power" call to action on a DRep profile
// and on the pages of the two predefined options.
// Renders a single primary button that opens the shared DelegateDialog with the
// profile's DRep as the target. The heavy tx bundle stays lazy (loaded inside
// the dialog at submit time), so the profile page ships only this small island.
import { useState } from 'react';
import DelegateDialog, { isOptionTarget, targetCopy, type Target, type DelegateSource } from '@/components/DelegateDialog.js';
import type { CardanoNetwork } from '@/lib/config/network.js';
import type { TrackingViewer } from '@/lib/delegation/trackingOffer.js';

interface Props {
  target: Target;
  // Resolved at SSR time from the deployment's network; defaults to preprod.
  network?: CardanoNetwork;
  // The viewer's session, read server side by the mounting page. Required: an
  // anonymous default would send a signed-in person to a login they do not need.
  viewer: TrackingViewer;
  source?: DelegateSource;
  /** Passed to the dialog, false where a reload would lose page state. */
  reloadOnDone?: boolean;
  /** Passed to the dialog, called with the hash of a submitted delegation. */
  onSubmitted?: (txHash: string) => void;
}

export default function DelegateButton({ target, network = 'preprod', viewer, source, reloadOnDone, onSubmitted }: Props) {
  const [open, setOpen] = useState(false);
  const ariaLabel = isOptionTarget(target)
    ? `Delegate voting power to ${targetCopy(target).name.toLowerCase()}`
    : 'Delegate voting power to this DRep';

  return (
    <>
      <button
        type="button"
        className="btn btn-primary"
        aria-label={ariaLabel}
        onClick={() => setOpen(true)}
      >
        Delegate
      </button>
      {open && (
        <DelegateDialog
          target={target}
          network={network}
          viewer={viewer}
          source={source}
          reloadOnDone={reloadOnDone}
          onSubmitted={onSubmitted}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
