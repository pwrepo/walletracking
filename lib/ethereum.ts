/**
 * Read-only Ethereum client. Server-side only.
 *
 * It asks a public block explorer for a USDT balance and for the USDT an address has sent. It makes
 * GET requests only. It never signs, never sends a transaction and never needs a private key.
 *
 * The explorer speaks the "Etherscan-style" API that Blockscout and Etherscan share:
 * `?module=account&action=tokenbalance` and `?module=account&action=tokentx`.
 */
import { toChecksumAddress } from './evm';
import { ETHEREUM_USDT_CONTRACT } from './known';
import type { ProblemKind } from './types';

const DEFAULT_API_URL = 'https://eth.blockscout.com/api';

export interface EthereumTransfer {
  /** With its 0x. */
  hash: string;
  /** Milliseconds since the epoch. */
  timestamp: number;
  from: string;
  to: string;
  /** Raw USDT (6 decimals). */
  raw: bigint;
}

/** What the check needs. Tests swap in a fake. */
export interface EthereumReader {
  getUsdtBalance(address: string): Promise<bigint>;
  /** USDT this address sent, newest first. Transfers of nothing and look-alike tokens are left out. */
  getUsdtSent(address: string, query?: { since?: number; max?: number }): Promise<EthereumTransfer[]>;
}

export interface EthereumApiOptions {
  /** Defaults to ETHEREUM_API_URL, then the public Blockscout endpoint. */
  apiUrl?: string;
  /** Defaults to ETHEREUM_API_KEY. Optional: the public endpoint answers without one. */
  apiKey?: string;
  /** Pause between requests. */
  minIntervalMs?: number;
  /** Milliseconds since the epoch. Nothing is requested after this. */
  deadline?: number;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<unknown>;
}

/** A failed read, with a kind the page can explain. */
export class EthereumApiError extends Error {
  constructor(
    message: string,
    readonly kind: ProblemKind,
  ) {
    super(message);
    this.name = 'EthereumApiError';
  }
}

interface Answer {
  status?: string;
  message?: string;
  result?: unknown;
}

interface TransferRow {
  hash?: string;
  from?: string;
  to?: string;
  value?: string;
  timeStamp?: string;
  contractAddress?: string;
}

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const HASH = /^0x[0-9a-fA-F]{64}$/;
const REQUEST_TIMEOUT_MS = 8_000;
const DEFAULT_INTERVAL_MS = 350;
const RETRY_AFTER_MS = 2_000;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const tidy = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, 160);

function cleanKey(value: string | undefined): string | undefined {
  const key = value?.trim().replace(/^["']+|["']+$/g, '').trim();
  return key && key !== 'YOUR_API_KEY_HERE' ? key : undefined;
}

export class EthereumApi implements EthereumReader {
  private readonly apiUrl: string;
  private readonly apiKey?: string;
  private readonly intervalMs: number;
  private readonly deadline: number;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<unknown>;
  private queue: Promise<unknown> = Promise.resolve();
  private lastRequestAt = 0;

  constructor(options: EthereumApiOptions = {}) {
    this.apiUrl = options.apiUrl ?? process.env.ETHEREUM_API_URL ?? DEFAULT_API_URL;
    this.apiKey = cleanKey(options.apiKey ?? process.env.ETHEREUM_API_KEY);
    this.intervalMs = options.minIntervalMs ?? DEFAULT_INTERVAL_MS;
    this.deadline = options.deadline ?? Infinity;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.sleep = options.sleepImpl ?? sleep;
  }

  async getUsdtBalance(address: string): Promise<bigint> {
    const answer = await this.get({ module: 'account', action: 'tokenbalance', contractaddress: ETHEREUM_USDT_CONTRACT, address: this.checked(address) });
    if (answer.status === '1' && typeof answer.result === 'string' && /^\d+$/.test(answer.result)) return BigInt(answer.result);
    throw this.refused(answer);
  }

  async getUsdtSent(address: string, query: { since?: number; max?: number } = {}): Promise<EthereumTransfer[]> {
    const sender = this.checked(address).toLowerCase();
    const answer = await this.get({
      module: 'account',
      action: 'tokentx',
      contractaddress: ETHEREUM_USDT_CONTRACT,
      address: sender,
      sort: 'desc',
      page: '1',
      offset: String(Math.min(Math.max(query.max ?? 50, 1), 200)),
    });
    // "No transfers" comes back as status 0 with an empty list. Anything else with status 0 is a refusal.
    if (!Array.isArray(answer.result) || (answer.status !== '1' && answer.result.length > 0)) throw this.refused(answer);

    const transfers: EthereumTransfer[] = [];
    for (const row of answer.result as TransferRow[]) {
      // Anyone can make a look-alike token or a transfer of nothing appear in an address's history. Neither is a movement of funds.
      if (row.contractAddress?.toLowerCase() !== ETHEREUM_USDT_CONTRACT.toLowerCase()) continue;
      if (row.from?.toLowerCase() !== sender || !row.to || !ADDRESS.test(row.to)) continue;
      if (!row.hash || !HASH.test(row.hash) || !row.value || !/^\d+$/.test(row.value) || !row.timeStamp || !/^\d+$/.test(row.timeStamp)) continue;
      const raw = BigInt(row.value);
      const timestamp = Number(row.timeStamp) * 1000;
      if (raw === 0n || (query.since !== undefined && timestamp <= query.since)) continue;
      transfers.push({ hash: row.hash.toLowerCase(), timestamp, from: toChecksumAddress(row.from) ?? row.from, to: toChecksumAddress(row.to) ?? row.to, raw });
    }
    return transfers.sort((a, b) => b.timestamp - a.timestamp);
  }

  private checked(address: string): string {
    // Addresses go into the request, so only well-formed ones get that far.
    if (!ADDRESS.test(address)) throw new Error(`Not an Ethereum address: ${address}`);
    return address;
  }

  /** The key must never reach a log or a page. */
  private redact(text: string): string {
    return this.apiKey ? text.split(this.apiKey).join('[key]') : text;
  }

  private refused(answer: Answer): EthereumApiError {
    const said = tidy(this.redact([answer.message, typeof answer.result === 'string' ? answer.result : ''].filter(Boolean).join(': ')));
    const limited = /rate limit|too many/i.test(said);
    return new EthereumApiError(limited ? `The Ethereum explorer is limiting requests${said ? ` (${said})` : ''}.` : `The Ethereum explorer reported an error${said ? `: ${said}` : ''}.`, limited ? 'rate-limit' : 'http');
  }

  /** One request at a time, spaced out. A dropped connection, a server error or a "slow down" is tried once more. */
  private get(params: Record<string, string>): Promise<Answer> {
    const run = async (): Promise<Answer> => {
      const url = new URL(this.apiUrl);
      for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
      if (this.apiKey) url.searchParams.set('apikey', this.apiKey);

      for (let attempt = 0; ; attempt += 1) {
        const pause = this.lastRequestAt + this.intervalMs - Date.now();
        if (pause > 0) await this.sleep(pause);
        const timeLeft = this.deadline - Date.now();
        if (timeLeft <= 0) throw new EthereumApiError('The check ran out of time before this could be read.', 'out-of-time');
        this.lastRequestAt = Date.now();

        let failure: EthereumApiError;
        let again = true;
        try {
          const response = await this.fetchImpl(url, { headers: { accept: 'application/json' }, cache: 'no-store', signal: AbortSignal.timeout(Math.min(REQUEST_TIMEOUT_MS, timeLeft)) });
          if (response.ok) {
            const body = await response.text();
            try {
              return JSON.parse(body) as Answer;
            } catch {
              failure = new EthereumApiError('The Ethereum explorer sent an answer that could not be read.', 'http');
            }
          } else if (response.status === 429) {
            failure = new EthereumApiError('The Ethereum explorer is limiting requests (HTTP 429).', 'rate-limit');
          } else {
            failure = new EthereumApiError(`The Ethereum explorer answered HTTP ${response.status}.`, 'http');
            // Only a server error is worth asking again. A 4xx means the request itself was refused.
            again = response.status >= 500;
          }
        } catch (error) {
          const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
          failure = new EthereumApiError(
            timedOut ? 'The Ethereum explorer did not answer in time.' : `The Ethereum explorer could not be reached: ${this.redact(error instanceof Error ? error.message : String(error))}.`,
            'network',
          );
        }
        if (!again || attempt >= 1 || Date.now() + RETRY_AFTER_MS >= this.deadline) throw failure;
        await this.sleep(RETRY_AFTER_MS);
      }
    };
    const result = this.queue.then(run, run);
    this.queue = result.catch(() => undefined);
    return result;
  }
}
