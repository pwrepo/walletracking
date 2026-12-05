/**
 * Public TRON contracts the trace refers to besides USDT (whose contract is in data/trace.json).
 * Checked on Tronscan on 4 Dec 2026 against conversion 260053a7…d1c7, which calls the PSM contract.
 */
export const USDD_CONTRACT = 'TXDk8mbtRbXeYuMNS83CfKPaYYT8XWv9Hz';
export const USDD_PSM_CONTRACT = 'TBXW4hS5KYjjbJXDpnrPf4zhkLwrpUjbyz';

/** How Tronscan tags the wallet that the FixedFloat deposit addresses forward to. Checked 4 Dec 2026. */
export const FIXEDFLOAT_TAG = 'FixedFloat Exchange Hot Wallet';

/** USDT on Ethereum (ERC-20, 6 decimals). The same issuer as on TRON, so Tether can freeze it there too. Checked on Blockscout on 5 Dec 2026. */
export const ETHEREUM_USDT_CONTRACT = '0xdAC17F958D2ee523a2206206994597C13D831ec7';
