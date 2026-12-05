/**
 * Block explorer links for payouts on other blockchains.
 *
 * FixedFloat pays out in many coins. Once a payout address is known, the link has to go to the
 * explorer for that chain, not to Tronscan.
 */
import { addressUrl, txUrl } from './format';

interface Explorer {
  name: string;
  address?: (value: string) => string;
  tx?: (value: string) => string;
}

const etherscanLike = (name: string, host: string): Explorer => ({ name, address: (value) => `https://${host}/address/${value}`, tx: (value) => `https://${host}/tx/${value}` });
const blockchair = (name: string, chain: string): Explorer => ({
  name,
  address: (value) => `https://blockchair.com/${chain}/address/${value}`,
  tx: (value) => `https://blockchair.com/${chain}/transaction/${value}`,
});

const EXPLORERS: Record<string, Explorer> = {
  tron: { name: 'Tronscan', address: addressUrl, tx: txUrl },
  bitcoin: { name: 'mempool.space', address: (value) => `https://mempool.space/address/${value}`, tx: (value) => `https://mempool.space/tx/${value}` },
  ethereum: etherscanLike('Etherscan', 'etherscan.io'),
  bsc: etherscanLike('BscScan', 'bscscan.com'),
  polygon: etherscanLike('PolygonScan', 'polygonscan.com'),
  arbitrum: etherscanLike('Arbiscan', 'arbiscan.io'),
  optimism: etherscanLike('Optimism explorer', 'optimistic.etherscan.io'),
  base: etherscanLike('BaseScan', 'basescan.org'),
  avalanche: etherscanLike('SnowTrace', 'snowtrace.io'),
  litecoin: blockchair('Blockchair', 'litecoin'),
  dogecoin: blockchair('Blockchair', 'dogecoin'),
  'bitcoin cash': blockchair('Blockchair', 'bitcoin-cash'),
  dash: blockchair('Blockchair', 'dash'),
  zcash: blockchair('Blockchair', 'zcash'),
  solana: { name: 'Solscan', address: (value) => `https://solscan.io/account/${value}`, tx: (value) => `https://solscan.io/tx/${value}` },
  ton: { name: 'Tonviewer', address: (value) => `https://tonviewer.com/${value}`, tx: (value) => `https://tonviewer.com/transaction/${value}` },
  xrp: { name: 'XRPScan', address: (value) => `https://xrpscan.com/account/${value}`, tx: (value) => `https://xrpscan.com/tx/${value}` },
  // Monero hides addresses and amounts, so there is nothing to link an address to.
  monero: { name: 'Monero (not public)' },
};

/** The names people and exchanges use for the same chain. */
const ALIASES: Record<string, string> = {
  trx: 'tron',
  trc20: 'tron',
  'trc-20': 'tron',
  btc: 'bitcoin',
  eth: 'ethereum',
  erc20: 'ethereum',
  'erc-20': 'ethereum',
  bnb: 'bsc',
  bep20: 'bsc',
  'bep-20': 'bsc',
  'bnb smart chain': 'bsc',
  'binance smart chain': 'bsc',
  matic: 'polygon',
  arb: 'arbitrum',
  'arbitrum one': 'arbitrum',
  op: 'optimism',
  avax: 'avalanche',
  'avalanche c-chain': 'avalanche',
  ltc: 'litecoin',
  doge: 'dogecoin',
  bch: 'bitcoin cash',
  zec: 'zcash',
  sol: 'solana',
  toncoin: 'ton',
  'the open network': 'ton',
  ripple: 'xrp',
  'xrp ledger': 'xrp',
  xmr: 'monero',
};

/** Addresses and hashes come from a data file. Only plain ones are put into a link. */
const SAFE = /^[A-Za-z0-9:_-]{6,128}$/;

function explorer(network: string): Explorer | undefined {
  const key = network.trim().toLowerCase();
  return EXPLORERS[ALIASES[key] ?? key];
}

/** One name for a blockchain however it was written: "ETH", "erc20" and "Ethereum" all give "ethereum". Undefined for a chain this file does not know. */
export function networkKey(network: string): string | undefined {
  const key = network.trim().toLowerCase();
  const known = ALIASES[key] ?? key;
  return EXPLORERS[known] ? known : undefined;
}

const EVM = new Set(['ethereum', 'bsc', 'polygon', 'arbitrum', 'optimism', 'base', 'avalanche']);

/** Blockchains whose addresses have the Ethereum form: "0x" and 40 hex characters, with a checksum in the capitals. */
export function isEvmNetwork(network: string): boolean {
  return EVM.has(networkKey(network) ?? '');
}

export function explorerName(network: string): string | undefined {
  return explorer(network)?.name;
}

/** Whether the chain lets anyone look up an address. False for Monero and for chains this file does not know. */
export function isPublicChain(network: string): boolean {
  return Boolean(explorer(network)?.address);
}

export function payoutAddressUrl(network: string, address: string): string | undefined {
  return SAFE.test(address) ? explorer(network)?.address?.(address) : undefined;
}

export function payoutTxUrl(network: string, hash: string): string | undefined {
  return SAFE.test(hash) ? explorer(network)?.tx?.(hash) : undefined;
}
