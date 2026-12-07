// React island: lets a logged-out holder of a draft invite link redeem it
// with their wallet. Same form as the co-proposer redeem (RedeemInviteForm),
// pointed at the draft invite endpoints. Rendered on /draft-invite/redeem,
// which resolves the invite server-side and passes only the opaque code down.
import { redeemDraftInvite, friendlyDraftRedeemError, DRAFT_REDEEM_DEST } from '@/lib/auth/redeemDraftInvite.js';
import type { CardanoNetwork } from '@/lib/config/network.js';
import RedeemInviteForm from '@/components/RedeemInviteForm.js';

interface RedeemDraftInviteProps {
  network: CardanoNetwork;
  /** The invite's bearer code from the URL. Never an invite id. */
  code: string;
}

export default function RedeemDraftInvite({ network, code }: RedeemDraftInviteProps) {
  return (
    <RedeemInviteForm
      redeem={(api, name) => redeemDraftInvite(api, network, code, name)}
      friendlyError={(error) => friendlyDraftRedeemError(error, network)}
      destination={() => DRAFT_REDEEM_DEST}
      nameInputId="draft-invite-name"
      submitLabel="Sign and continue"
      joinedText="You are in. Taking you to the proposal drafts..."
    />
  );
}
