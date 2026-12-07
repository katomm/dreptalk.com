// React island: lets a logged-out invite holder redeem a co-proposer invite
// link. Reuses the reward-address signData approach the proposer/delegator
// login path uses (see redeemCoProposer.ts), the form itself is
// RedeemInviteForm. Rendered on /co-proposer/redeem, which resolves the invite
// server-side and passes only the opaque code down. A grantId is never sent to
// or received from the client (see coProposerRedeem.ts).
import { redeemCoProposerInvite, friendlyRedeemError } from '@/lib/auth/redeemCoProposer.js';
import type { CardanoNetwork } from '@/lib/config/network.js';
import { DEFAULT_POST_LOGIN_DEST } from '@/lib/auth/postLoginDest.js';
import RedeemInviteForm from '@/components/RedeemInviteForm.js';

// Where a successful redemption goes: the same start page a normal sign-in uses.
const POST_REDEEM_DEST = DEFAULT_POST_LOGIN_DEST;

interface RedeemCoProposerProps {
  network: CardanoNetwork;
  /** The invite's bearer code from the URL. Never a grantId. */
  code: string;
}

export default function RedeemCoProposer({ network, code }: RedeemCoProposerProps) {
  return (
    <RedeemInviteForm
      redeem={(api, name) => redeemCoProposerInvite(api, network, code, name)}
      friendlyError={(error) => friendlyRedeemError(error, network)}
      destination={() => POST_REDEEM_DEST}
      nameInputId="co-proposer-name"
      submitLabel="Sign and join"
      joinedText="You have joined. Taking you to your home page..."
    />
  );
}
