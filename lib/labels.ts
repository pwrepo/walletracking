/** Plain-language names for the kinds of movement and wallet, shared by the views and the exports. */
import type { Role, Tag } from './types';

export const TAG_TEXT: Record<Tag, string> = {
  'fee-topup': 'Fee top-up',
  drain: 'Drain',
  sweep: 'Sweep into pool',
  move: 'Transfer',
  payout: 'Payout',
  deposit: 'FixedFloat order',
  convert: 'Converted to USDD',
  return: 'Returned',
};

/** What each kind of movement means, for a reader who has not seen the trace before. */
export const TAG_MEANING: Record<Tag, string> = {
  'fee-topup': 'The fee wallet sent a small amount of TRX, the coin that pays TRON network fees. In this trace it happens seconds before a wallet is drained or a collector is emptied.',
  drain: 'USDT left a wallet for a collector wallet, in the pattern the group uses.',
  sweep: 'A collector wallet was emptied into a pool.',
  move: 'A transfer between two wallets on the trace.',
  payout: 'A payment out of a pool or its distributor.',
  deposit: 'USDT sent to a one-time FixedFloat deposit address. One row per FixedFloat order.',
  convert: 'A wallet swapped USDT for USDD through the USDD PSM contract. From and to are the same wallet: USDT left it and the same amount of USDD arrived.',
  return: 'Funds sent back to the wallet they came from.',
};

export const ROLE_TEXT: Record<Role, string> = {
  victim: 'Drained wallet',
  source: 'Other sender',
  collector: 'Collector',
  pool: 'Pool',
  relay: 'Relay',
  service: 'Service',
  fee: 'Fee wallet',
  unlabeled: 'Not yet reviewed',
};

export const ROLE_MEANING: Record<Role, string> = {
  victim: 'A wallet whose USDT was moved out in the drain pattern. Its owner is probably a victim.',
  source: 'Another wallet that sent USDT into the group\'s wallets. Its owner is not known and may also be a victim.',
  collector: 'The first wallet that receives drained funds. Tied to the group by fee-wallet top-ups and same-second sweeps.',
  pool: 'A wallet into which several collectors are emptied within seconds of each other.',
  relay: 'A pass-through, payer, converter or holding wallet between a pool and where the funds leave.',
  service: 'An exchange, swap service, hub or other busy third party. Named for how it behaves unless a note says a block explorer tags it.',
  fee: 'The wallet that sends TRX for network fees seconds before each drain and sweep. It links the other wallets.',
  unlabeled: 'Found by an automatic check and not yet reviewed by a person.',
};

/**
 * The saved trace is written by its owner ("my wallet", "my funds").
 * Text meant for other readers says "the reporting victim" instead.
 */
export function forOthers(text: string): string {
  return text
    .replace(/\bMy wallet\b/g, "Reporting victim's wallet")
    .replace(/\(my funds\)/g, "(reporting victim's funds)")
    .replace(/\bMy\b/g, "The reporting victim's")
    .replace(/\bmy\b/g, "the reporting victim's");
}
