/**
 * Read-only TronGrid client. Server-side only.
 *
 * It makes GET requests for public account and transfer data. It never signs,
 * never sends a transaction and never needs a private key.
 */
import { hexToAddress, isTronAddress } from './address';
import type { ProblemKind } from './types';

export const USDT_CONTRACT = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
const DEFAULT_BASE_URL = 'https://api.trongrid.io';

export interface AccountInfo {
  /** Raw USDT (6 decimals). */
  usdtRaw: bigint;
  /** TRX in sun (6 decimals). */
  trxRaw: bigint;
  createdAt?: number;
}

export interface TokenTransfer {
  hash: string;
  /** Milliseconds since the epoch. */
  timestamp: number;
  from: string;
  to: string;
  raw: bigint;
  symbol: string;
  decimals: number;
  contract: string;
}

export interface TrxTransfer {
  hash: string;
  timestamp: number;
  from: string;
  to: string;
  /** Sun. */
  raw: bigint;
}

export interface TransferQuery {
  direction?: 'out' | 'in';
  /** Inclusive, milliseconds. */
  since?: number;
  /** Inclusive, milliseconds. */
  until?: number;
  /** How many rows at most. Pages are followed until this is reached. */
  max?: number;
}

/** What the refresh logic needs. Tests swap in a fake. */
export interface TronReader {
  getAccount(address: string): Promise<AccountInfo | null>;
  getUsdtTransfers(address: string, query?: TransferQuery): Promise<TokenTransfer[]>;
  getTrxTransfers(address: string, query?: TransferQuery): Promise<TrxTransfer[]>;
}

export interface TronGridOptions {
  /** Defaults to TRONGRID_BASE_URL, then the public endpoint. */
  baseUrl?: string;
  /** Defaults to TRONGRID_API_KEY. Without a key TronGrid limits requests strictly, by IP address. */
  apiKey?: string;
  /** Pause between requests. */
  minIntervalMs?: number;
  /** Total time one client may spend waiting after "slow down" answers before it stops retrying. */
  retryBudgetMs?: number;
  /** Milliseconds since the epoch. Nothing is requested after this, so a check ends before the host cuts it off. */
  deadline?: number;
  fetchImpl?: typeof fetch;
  /** Tests pass a stand-in so they do not really wait. */
  sleepImpl?: (ms: number) => Promise<unknown>;
}

/** A failed read, with a kind the page can explain. */
export class TronGridError extends Error {
  constructor(
    message: string,
    readonly kind: ProblemKind,
  ) {
    super(message);
    this.name = 'TronGridError';
  }
}

interface Page<T> {
  data?: T[];
  success?: boolean;
  error?: string;
  meta?: { fingerprint?: string };
}

const PAGE_SIZE = 200;
const REQUEST_TIMEOUT_MS = 8_000;
const MAX_RETRIES = 3;
const FIRST_BACKOFF_MS = 1_500;
const LONGEST_WAIT_MS = 8_000;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** TronGrid puts its reason in an `Error` field of the body. */
async function reasonOf(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as Record<string, unknown>;
    const reason = body.Error ?? body.error ?? body.message;
    return typeof reason === 'string' ? reason.slice(0, 160) : '';
  } catch {
    return '';
  }
}

/** How long the server asked us to wait: a Retry-After header, or a reason that says "suspended for 5s". */
function requestedWaitMs(response: Response, reason: string): number | undefined {
  const header = Number(response.headers.get('retry-after'));
  if (Number.isFinite(header) && header > 0) return header * 1000;
  const suspended = reason.match(/suspended for (\d+)\s*s/i);
  return suspended ? Number(suspended[1]) * 1000 : undefined;
}

export class TronGrid implements TronReader {
  /** Whether requests carry an API key. Lets the page give the right advice when TronGrid limits requests. */
  readonly usesKey: boolean;
  private readonly baseUrl: string;
  private readonly apiKey?: string;
  private readonly minIntervalMs: number;
  private readonly deadline: number;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<unknown>;
  private retryBudgetMs: number;
  private queue: Promise<unknown> = Promise.resolve();
  private lastRequestAt = 0;

  constructor(options: TronGridOptions = {}) {
    this.baseUrl = (options.baseUrl ?? process.env.TRONGRID_BASE_URL ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
    // The placeholder from .env.example counts as "no key".
    const envKey = process.env.TRONGRID_API_KEY;
    this.apiKey = options.apiKey ?? (envKey && envKey !== 'YOUR_API_KEY_HERE' ? envKey : undefined);
    this.usesKey = Boolean(this.apiKey);
    this.minIntervalMs = options.minIntervalMs ?? (this.apiKey ? 150 : 600);
    this.retryBudgetMs = options.retryBudgetMs ?? 20_000;
    this.deadline = options.deadline ?? Infinity;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.sleep = options.sleepImpl ?? sleep;
  }

  async getAccount(address: string): Promise<AccountInfo | null> {
    const page = await this.get<{
      balance?: number;
      create_time?: number;
      trc20?: Record<string, string>[];
    }>(`/v1/accounts/${this.checked(address)}`, {});
    const account = page.data?.[0];
    // An address that has never been activated has no record, though it can still hold tokens.
    if (!account) return null;
    const usdt = account.trc20?.find((entry) => USDT_CONTRACT in entry)?.[USDT_CONTRACT];
    return {
      usdtRaw: BigInt(usdt ?? '0'),
      trxRaw: BigInt(account.balance ?? 0),
      createdAt: account.create_time,
    };
  }

  async getUsdtTransfers(address: string, query: TransferQuery = {}): Promise<TokenTransfer[]> {
    const rows = await this.paged<{
      transaction_id: string;
      block_timestamp: number;
      from: string;
      to: string;
      type: string;
      value: string;
      token_info?: { symbol?: string; decimals?: number; address?: string };
    }>(`/v1/accounts/${this.checked(address)}/transactions/trc20`, { ...this.window(query), contract_address: USDT_CONTRACT }, query.max);
    return rows
      .filter((row) => row.type === 'Transfer')
      .map((row) => ({
        hash: row.transaction_id,
        timestamp: row.block_timestamp,
        from: row.from,
        to: row.to,
        raw: BigInt(row.value),
        symbol: row.token_info?.symbol ?? 'USDT',
        decimals: row.token_info?.decimals ?? 6,
        contract: row.token_info?.address ?? USDT_CONTRACT,
      }));
  }

  async getTrxTransfers(address: string, query: TransferQuery = {}): Promise<TrxTransfer[]> {
    const rows = await this.paged<{
      txID: string;
      block_timestamp: number;
      ret?: { contractRet?: string }[];
      raw_data?: {
        contract?: { type?: string; parameter?: { value?: { amount?: number; owner_address?: string; to_address?: string } } }[];
      };
    }>(`/v1/accounts/${this.checked(address)}/transactions`, this.window(query), query.max);
    const transfers: TrxTransfer[] = [];
    for (const row of rows) {
      const contract = row.raw_data?.contract?.[0];
      const value = contract?.parameter?.value;
      if (contract?.type !== 'TransferContract' || row.ret?.[0]?.contractRet !== 'SUCCESS') continue;
      if (!value?.owner_address || !value.to_address || value.amount === undefined) continue;
      transfers.push({
        hash: row.txID,
        timestamp: row.block_timestamp,
        from: hexToAddress(value.owner_address),
        to: hexToAddress(value.to_address),
        raw: BigInt(value.amount),
      });
    }
    return transfers;
  }

  private checked(address: string): string {
    // Addresses go into the request path, so only well-formed ones get that far.
    if (!isTronAddress(address)) throw new Error(`Not a valid TRON address: ${address}`);
    return address;
  }

  private window(query: TransferQuery): Record<string, string> {
    const params: Record<string, string> = { only_confirmed: 'true' };
    if (query.direction === 'out') params.only_from = 'true';
    if (query.direction === 'in') params.only_to = 'true';
    if (query.since !== undefined) params.min_timestamp = String(query.since);
    if (query.until !== undefined) params.max_timestamp = String(query.until);
    return params;
  }

  private async paged<T>(path: string, params: Record<string, string>, max = PAGE_SIZE): Promise<T[]> {
    const rows: T[] = [];
    let fingerprint: string | undefined;
    do {
      const limit = String(Math.min(PAGE_SIZE, max - rows.length));
      const page = await this.get<T>(path, { ...params, limit, ...(fingerprint ? { fingerprint } : {}) });
      rows.push(...(page.data ?? []));
      fingerprint = page.meta?.fingerprint;
    } while (fingerprint && rows.length < max);
    return rows;
  }

  /**
   * One request at a time, spaced out. When TronGrid says "slow down" or fails briefly, it waits and tries
   * again, but only within the retry budget and the deadline, so a limited endpoint cannot stall a whole check.
   */
  private get<T>(path: string, params: Record<string, string>): Promise<Page<T>> {
    const run = async (): Promise<Page<T>> => {
      const url = new URL(this.baseUrl + path);
      for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
      const headers: Record<string, string> = { accept: 'application/json' };
      if (this.apiKey) headers['TRON-PRO-API-KEY'] = this.apiKey;

      for (let attempt = 0; ; attempt += 1) {
        const pause = this.lastRequestAt + this.minIntervalMs - Date.now();
        if (pause > 0) await this.sleep(pause);
        const timeLeft = this.deadline - Date.now();
        if (timeLeft <= 0) throw new TronGridError('The check ran out of time before this could be read.', 'out-of-time');
        this.lastRequestAt = Date.now();

        let failure: TronGridError;
        let askedToWait: number | undefined;
        try {
          const response = await this.fetchImpl(url, { headers, cache: 'no-store', signal: AbortSignal.timeout(Math.min(REQUEST_TIMEOUT_MS, timeLeft)) });
          if (response.ok) {
            const page = (await response.json()) as Page<T>;
            if (page.success === false) throw new TronGridError(`TronGrid reported an error: ${page.error ?? 'unknown'}.`, 'http');
            return page;
          }
          const reason = await reasonOf(response);
          const limited = response.status === 429 || (response.status === 403 && /frequency|limit|suspend/i.test(reason));
          if (limited) {
            failure = new TronGridError(`TronGrid is limiting requests from this server (HTTP ${response.status}).`, 'rate-limit');
            askedToWait = requestedWaitMs(response, reason);
          } else if (response.status >= 500) {
            failure = new TronGridError(`TronGrid answered HTTP ${response.status}.`, 'http');
          } else if (response.status === 401 || response.status === 403) {
            // Not worth retrying: the key itself is the problem.
            throw new TronGridError(`TronGrid refused the request (HTTP ${response.status})${reason ? `: ${reason}` : ''}. Check TRONGRID_API_KEY.`, 'http');
          } else {
            throw new TronGridError(`TronGrid answered HTTP ${response.status}${reason ? `: ${reason}` : ''}.`, 'http');
          }
        } catch (error) {
          if (error instanceof TronGridError) throw error;
          const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
          failure = new TronGridError(timedOut ? 'TronGrid did not answer in time.' : `TronGrid could not be reached: ${error instanceof Error ? error.message : String(error)}.`, 'network');
        }

        const wait = Math.min(askedToWait ?? FIRST_BACKOFF_MS * 2 ** attempt, LONGEST_WAIT_MS);
        if (attempt >= MAX_RETRIES || wait > this.retryBudgetMs || Date.now() + wait >= this.deadline) throw failure;
        this.retryBudgetMs -= wait;
        await this.sleep(wait);
      }
    };
    const result = this.queue.then(run, run);
    this.queue = result.catch(() => undefined);
    return result;
  }
}
