/** Checks data/trace.json before it is trusted. Server-side only. */
import { isTronAddress } from './address';
import { toRaw } from './format';
import type { Trace } from './types';

export function validateTrace(trace: Trace): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();

  for (const wallet of trace.wallets) {
    if (ids.has(wallet.id)) problems.push(`Wallet listed twice: ${wallet.id}`);
    ids.add(wallet.id);
    if (wallet.address) {
      if (wallet.id !== wallet.address) problems.push(`Wallet id and address differ: ${wallet.id}`);
      if (!isTronAddress(wallet.address)) problems.push(`Bad address checksum: ${wallet.address}`);
    } else if (!wallet.id.startsWith('group:')) {
      problems.push(`Wallet without an address must have a group: id: ${wallet.id}`);
    }
    for (const member of wallet.members ?? []) {
      if (!isTronAddress(member)) problems.push(`Bad member address in ${wallet.id}: ${member}`);
    }
  }

  const transferIds = new Set<string>();
  for (const transfer of trace.transfers) {
    if (transferIds.has(transfer.id)) problems.push(`Transfer listed twice: ${transfer.id}`);
    transferIds.add(transfer.id);
    if (!ids.has(transfer.from)) problems.push(`Transfer ${transfer.id} is from an unlisted wallet: ${transfer.from}`);
    if (!ids.has(transfer.to)) problems.push(`Transfer ${transfer.id} is to an unlisted wallet: ${transfer.to}`);
    if (transfer.hash && !/^[0-9a-f]{64}$/.test(transfer.hash)) problems.push(`Bad transaction hash: ${transfer.hash}`);
    if (Number.isNaN(Date.parse(transfer.time))) problems.push(`Bad time on ${transfer.id}: ${transfer.time}`);
    try {
      if (toRaw(transfer.amount, 18) <= 0n) problems.push(`Amount must be above zero on ${transfer.id}`);
    } catch {
      problems.push(`Bad amount on ${transfer.id}: ${transfer.amount}`);
    }
  }
  if (Number.isNaN(Date.parse(trace.meta.tracedTo))) problems.push(`Bad meta.tracedTo: ${trace.meta.tracedTo}`);
  return problems;
}
