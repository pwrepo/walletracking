/** Plain-language names for the kinds of movement, shared by the timeline views. */
import type { Tag } from './types';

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
