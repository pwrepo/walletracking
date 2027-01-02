/**
 * The Freeze list tab as plain text, for an email or a report form to Tether.
 * Pure and browser-safe, so the page and the tests read the same lines.
 */
import { totalHeld, type BridgeView } from './bridge';
import { formatAmount, formatTime } from './format';
import type { View } from './model';

const wallets = (n: number) => `${n} ${n === 1 ? 'wallet' : 'wallets'}`;

/**
 * One line per wallet to freeze, with a total. Wallets whose owner is uncertain are left out.
 * Wallets Tether has already frozen come last and are in no total: they tell the reader that a freeze touches this trace already.
 */
export function freezeListText(view: View, bridge?: BridgeView): string {
  const group = view.holders.filter((wallet) => !wallet.uncertain);
  const checked = formatTime(view.checkedAt, false);
  // The other blockchains only get a part of their own once something has been bridged.
  const bridged = bridge && bridge.crossings.length > 0 ? bridge : undefined;
  const elsewhere = bridged?.networks.join(' and ') ?? '';
  const stalePart = (asOf?: string) => (asOf ? `; figure from ${formatTime(asOf, false)}, not re-read` : '');

  return [
    `USDT (TRC-20) in wallets run by the group. Checked ${checked}.`,
    ...group.map((wallet) => `${wallet.address} - ${formatAmount(wallet.balance!.usdt, 'full')} USDT (${wallet.label}${stalePart(wallet.balance!.asOf)})`),
    `Total: ${formatAmount(view.groupTotal, 'full')} USDT in ${wallets(group.length)}.`,
    ...(bridged && bridged.holders.length > 0
      ? [
          '',
          `USDT on ${elsewhere} in wallets that hold funds bridged from those wallets. Checked ${checked}.`,
          ...bridged.holders.map((wallet) => `${wallet.address} (${wallet.network}) - ${formatAmount(wallet.balance!.usdt, 'full')} USDT (${wallet.label}${stalePart(wallet.balance!.asOf)})`),
          `Total on ${elsewhere}: ${formatAmount(bridged.heldTotal, 'full')} USDT in ${wallets(bridged.holders.length)}.`,
          '',
          `All together: ${formatAmount(totalHeld(view, bridged), 'full')} USDT in ${wallets(group.length + bridged.holders.length)}.`,
        ]
      : []),
    ...(view.frozen.length > 0
      ? [
          '',
          `Already frozen by Tether, and in no total above: the USDT contract reports ${view.frozen.length === 1 ? 'this address' : 'these addresses'} as blacklisted.`,
          ...view.frozen.map(
            (wallet) =>
              `${wallet.address} - ${formatAmount(wallet.frozen!.usdt, 'full')} USDT when read on ${formatTime(wallet.frozen!.readAt, false)}` +
              ` (${wallet.label}${wallet.frozen!.since ? `; blacklisted ${formatTime(wallet.frozen!.since, false)}` : ''}${wallet.takeovers ? `; keys replaced ${formatTime(wallet.takeovers[0].time, false)}` : ''})`,
          ),
        ]
      : []),
  ].join('\n');
}
