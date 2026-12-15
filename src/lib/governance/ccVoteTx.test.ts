import { describe, it, expect } from 'vitest';
import { VotingProcedures } from '@evolution-sdk/evolution';
import { CC_VOTE_LABEL, ccSignCommands, ccVoteValue, ccVotingProcedures, unsignedTxEnvelope } from './ccVoteTx.js';

const HOT = 'ab'.repeat(28);
const GA = `${'c'.repeat(64)}#0`;

describe('ccVotingProcedures', () => {
  it('names the seat by its hot key hash as a committee voter', () => {
    const vp = ccVotingProcedures({ hotKeyHashHex: HOT, govActionId: GA, vote: 'constitutional' });
    const hex = VotingProcedures.toCBORHex(vp);
    // voter = [0, keyhash]: committee hot key hash
    expect(hex).toContain(`8200581c${HOT}`);
    // vote 1 = yes, no anchor
    expect(hex).toMatch(/8201f6/);
  });

  it('maps the three committee votes onto the ledger votes', () => {
    expect(ccVoteValue('constitutional')).toEqual(VotingProcedures.yes());
    expect(ccVoteValue('unconstitutional')).toEqual(VotingProcedures.no());
    expect(ccVoteValue('abstain')).toEqual(VotingProcedures.abstain());
    expect(Object.values(CC_VOTE_LABEL)).toEqual(['Constitutional', 'Unconstitutional', 'Abstain']);
  });

  it('carries the rationale anchor', () => {
    const vp = ccVotingProcedures({ hotKeyHashHex: HOT, govActionId: GA, vote: 'abstain', anchorUrl: 'https://dreptalk.com/vote-rationale/x.json', anchorHashHex: 'ef'.repeat(32) });
    const hex = VotingProcedures.toCBORHex(vp);
    expect(hex).toContain(Buffer.from('https://dreptalk.com/vote-rationale/x.json').toString('hex'));
    expect(hex).toContain('ef'.repeat(32));
  });
});

describe('export helpers', () => {
  it('wraps the unsigned tx in a cardano-cli text envelope', () => {
    expect(JSON.parse(unsignedTxEnvelope('84a0'))).toMatchObject({ type: 'Unwitnessed Tx ConwayEra', cborHex: '84a0' });
  });

  it('puts the body hash into the cardano-signer command', () => {
    // cardano-cli takes the downloaded unwitnessed tx as --tx-body-file, the
    // devnet test runs exactly this command against the real CLI.
    expect(ccSignCommands('ab'.repeat(32)).cli).toBe(
      'cardano-cli latest transaction witness --tx-body-file cc-vote.unsigned.json --signing-key-file cc-hot.skey --out-file cc-vote.witness',
    );
    expect(ccSignCommands('ab'.repeat(32)).signer).toBe(`cardano-signer sign --data-hex ${'ab'.repeat(32)} --secret-key cc-hot.skey --json`);
  });
});
