/**
 * Funds that left TRON through a bridge.
 *
 * A bridge takes USDT in on one blockchain and pays USDT out on another. Unlike a swap service, the
 * crossing is public on both sides: the payment into the bridge names the blockchain and the address
 * it is sent on to. So the trace can go on there, and Tether can freeze USDT there as it can on TRON.
 *
 * `data/bridge.json` records each crossing and the wallets on the other blockchain. This file joins
 * that with the saved trace and the latest check. Pure and browser-safe.
 */
import { networkKey, payoutAddressUrl } from './explorers';
import { sumAmounts, toRaw } from './format';
import type { View, WalletView } from './model';
import type { BridgeCrossing, BridgeData, BridgeMove, BridgeWallet, OtherBalance, OtherProblem, Snapshot, Transfer } from './types';

export const EMPTY_BRIDGE: BridgeData = { contract: '', crossings: [], wallets: [], moves: [] };

/** The blockchains the check can read besides TRON. */
export const READABLE_NETWORKS = ['ethereum'];

/** How a balance on another blockchain is keyed in a saved check. */
export function otherKey(network: string, address: string): string {
  return `${networkKey(network) ?? network.trim().toLowerCase()}:${address.toLowerCase()}`;
}

export function canRead(network: string): boolean {
  return READABLE_NETWORKS.includes(networkKey(network) ?? '');
}

export interface BridgeWalletView extends BridgeWallet {
  key: string;
  balance?: OtherBalance;
  /** Holds 1 USDT or more at the latest check. */
  holding: boolean;
  /** Its page on that blockchain's explorer. */
  url?: string;
}

export interface CrossingView {
  /** 1 for the oldest. */
  n: number;
  crossing: BridgeCrossing;
  /** The payment into the bridge on TRON. */
  deposit?: Transfer;
  sender?: WalletView;
  /** Sent by a wallet the trace ties to the group, not by a third party. */
  fromGroup: boolean;
  /** The listed wallet that received it. */
  wallet?: BridgeWalletView;
}

export interface BridgeView {
  /** The bridge's contract on TRON. */
  contract?: WalletView;
  crossings: CrossingView[];
  /** The blockchains the funds went to, as the file names them. */
  networks: string[];
  /** USDT that wallets tied to the group paid into the bridge, and what arrived on the other side. */
  sentByGroup: string;
  arrivedFromGroup: string;
  groupCrossings: CrossingView[];
  /** What arrived at the same addresses from wallets the trace does not tie to the group. */
  arrivedFromOthers: string;
  wallets: BridgeWalletView[];
  /** Wallets on other blockchains that hold USDT now, largest first. Without the uncertain ones. */
  holders: BridgeWalletView[];
  heldTotal: string;
  uncertain: BridgeWalletView[];
  uncertainTotal: string;
  /** Holders whose figure comes from an earlier check. */
  staleHolders: BridgeWalletView[];
  /** Transfers on other blockchains, oldest first. */
  moves: BridgeMove[];
  /** Those of them that went to an address the file has no name for: where funds left the listed wallets. */
  paidOn: BridgeMove[];
  paidOnTotal: string;
  /**
   * USDT the bridge's contract paid out on TRON to wallets on the trace, oldest first. A bridge runs
   * both ways, so this is what came back from another blockchain.
   */
  returned: Transfer[];
  returnedTotal: string;
  /** Found by the latest check and not yet in bridge.json. */
  discovered: BridgeMove[];
  problems: OtherProblem[];
  watched: number;
  /** A name for an address on another blockchain, where the file gives one. */
  nameOf: (network: string, address: string) => string | undefined;
}

const THIRD_PARTY = new Set(['service', 'source', 'unlabeled']);
/**
 * Anyone can send a wallet a tiny amount, and on Ethereum scammers do, to plant look-alike addresses
 * in its history. Less than 1 USDT is not worth a line on a freeze list.
 */
const DUST = toRaw('1');
const byTime = <T extends { time?: string }>(a: T, b: T) => (a.time ?? '').localeCompare(b.time ?? '');

export function buildBridge(view: View, data: BridgeData = EMPTY_BRIDGE, snapshot?: Snapshot): BridgeView {
  const elsewhere = snapshot?.elsewhere;
  const contract = data.contract ? view.wallets.get(data.contract) : undefined;
  const transfers = new Map(view.transfers.flatMap((transfer) => (transfer.hash ? [[transfer.hash, transfer] as const] : [])));

  const wallets: BridgeWalletView[] = data.wallets.map((wallet) => {
    const key = otherKey(wallet.network, wallet.address);
    const balance = elsewhere?.balances[key];
    return { ...wallet, key, balance, holding: balance !== undefined && toRaw(balance.usdt) >= DUST, url: payoutAddressUrl(wallet.network, wallet.address) };
  });
  const walletAt = new Map(wallets.map((wallet) => [wallet.key, wallet]));
  const names = new Map([...(data.known ?? []).map((item) => [otherKey(item.network, item.address), item.label] as const), ...wallets.map((wallet) => [wallet.key, wallet.label] as const)]);

  const crossings: CrossingView[] = [...data.crossings]
    .map((crossing) => {
      const deposit = transfers.get(crossing.deposit);
      const sender = deposit ? view.wallets.get(deposit.from) : undefined;
      return { crossing, deposit, sender, fromGroup: Boolean(sender && !THIRD_PARTY.has(sender.role) && !sender.uncertain), wallet: walletAt.get(otherKey(crossing.network, crossing.to)) };
    })
    .sort((a, b) => (a.deposit?.time ?? a.crossing.time ?? '').localeCompare(b.deposit?.time ?? b.crossing.time ?? ''))
    .map((item, index) => ({ n: index + 1, ...item }));
  const groupCrossings = crossings.filter((item) => item.fromGroup);

  const holding = wallets.filter((wallet) => wallet.holding).sort((a, b) => (toRaw(b.balance!.usdt) > toRaw(a.balance!.usdt) ? 1 : -1));
  const holders = holding.filter((wallet) => !wallet.uncertain);
  const uncertain = holding.filter((wallet) => wallet.uncertain);
  const saved = new Set(data.moves.map((move) => move.hash.toLowerCase()));
  const moves = [...data.moves].sort(byTime);
  const paidOn = moves.filter((move) => !names.has(otherKey(move.network, move.to)));
  // Reviewed rows only, as for every other figure. A row shown on the graph alone repeats rows listed singly.
  const contractId = contract?.id;
  const returned = contractId
    ? view.transfers.filter((transfer) => transfer.from === contractId && transfer.to !== contractId && transfer.token === 'USDT' && transfer.show !== 'graph' && !transfer.discovered)
    : [];

  return {
    contract,
    crossings,
    networks: [...new Set(data.crossings.map((crossing) => crossing.network))],
    sentByGroup: sumAmounts(groupCrossings.flatMap((item) => (item.deposit ? [item.deposit.amount] : []))),
    arrivedFromGroup: sumAmounts(groupCrossings.map((item) => item.crossing.amount)),
    groupCrossings,
    arrivedFromOthers: sumAmounts(crossings.filter((item) => !item.fromGroup).map((item) => item.crossing.amount)),
    wallets,
    holders,
    heldTotal: sumAmounts(holders.map((wallet) => wallet.balance!.usdt)),
    uncertain,
    uncertainTotal: sumAmounts(uncertain.map((wallet) => wallet.balance!.usdt)),
    staleHolders: holding.filter((wallet) => wallet.balance?.asOf && wallet.balance.asOf !== snapshot?.checkedAt),
    moves,
    paidOn,
    paidOnTotal: sumAmounts(paidOn.map((move) => move.amount)),
    returned,
    returnedTotal: sumAmounts(returned.map((transfer) => transfer.amount)),
    discovered: (elsewhere?.discovered ?? []).filter((move) => !saved.has(move.hash.toLowerCase())).sort(byTime),
    problems: elsewhere?.errors ?? [],
    watched: data.wallets.filter((wallet) => wallet.watch).length,
    nameOf: (network, address) => names.get(otherKey(network, address)),
  };
}

/** Everything on the freeze lists together: TRON and the other blockchains. */
export function totalHeld(view: View, bridge: BridgeView): string {
  return sumAmounts([view.groupTotal, bridge.heldTotal]);
}
