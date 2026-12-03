// When a proposal's deposit comes back at the latest. The ledger keeps a
// proposal for gov_action_lifetime epochs after the one it was submitted in,
// marks an unratified one expired in the epoch after those and drops it at
// the boundary that ends that epoch, where it refunds the deposit.
// Preprod shows it: proposals from epoch 310 with a lifetime of 6 expired in
// epoch 317 and their refund became spendable at the start of epoch 318. An
// enacted action is refunded at its enactment, that same boundary at the latest.
//
// The refund goes to the proposal's reward account only while that account is
// registered. A deregistered one forfeits the deposit to the treasury, which
// is why the submit page warns about it next to every mention of the refund.

/**
 * The epoch at whose start an unratified proposal submitted now is refunded,
 * from the current /epoch_params row. Null when the row lacks either figure.
 */
export function latestRefundEpoch(row: { epoch_no?: number | null; gov_action_lifetime?: unknown } | null): number | null {
  const epoch = row?.epoch_no;
  const lifetime = row?.gov_action_lifetime;
  if (typeof epoch !== 'number' || typeof lifetime !== 'number') return null;
  return epoch + lifetime + 2;
}

/** The warning itself, one sentence for every place that mentions the refund. */
export const KEEP_STAKE_KEY_REGISTERED =
  'Keep the stake key registered until the deposit is back. If it is deregistered before that, the ledger sends the deposit to the treasury instead.';
