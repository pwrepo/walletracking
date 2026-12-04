/**
 * Read-only TronGrid client. Server-side only.
 *
 * It makes GET requests for public account and transfer data. It never signs,
 * never sends a transaction and never needs a private key.
 */
import { hexToAddress, isTronAddress } from './address';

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
  /** Defaults to TRONGRID_API_KEY. Optional: the public endpoint works without one, more slowly. */
  apiKey?: string;
  /** Pause between requests. The keyless public endpoint is rate limited. */
  minIntervalMs?: number;
  fetchImpl?: typeof fetch;
}

interface Page<T> {
  data?: T[];
  success?: boolean;
  error?: string;
  meta?: { fingerprint?: string };
}

const PAGE_SIZE = 200;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export class TronGrid implements TronReader {
  private readonly baseUrl: string;
  private readonly apiKey?: string;
  private readonly minIntervalMs: number;
  private readonly fetchImpl: typeof fetch;
  private queue: Promise<unknown> = Promise.resolve();
  private lastRequestAt = 0;

  constructor(options: TronGridOptions = {}) {
    this.baseUrl = (options.baseUrl ?? process.env.TRONGRID_BASE_URL ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
    // The placeholder from .env.example counts as "no key".
    const envKey = process.env.TRONGRID_API_KEY;
    this.apiKey = options.apiKey ?? (envKey && envKey !== 'YOUR_API_KEY_HERE' ? envKey : undefined);
    this.minIntervalMs = options.minIntervalMs ?? (this.apiKey ? 120 : 400);
    this.fetchImpl = options.fetchImpl ?? fetch;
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

  /** One request at a time, spaced out, with a few retries when the endpoint is busy. */
  private get<T>(path: string, params: Record<string, string>): Promise<Page<T>> {
    const run = async (): Promise<Page<T>> => {
      const url = new URL(this.baseUrl + path);
      for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
      const headers: Record<string, string> = { accept: 'application/json' };
      if (this.apiKey) headers['TRON-PRO-API-KEY'] = this.apiKey;

      let lastError = 'no response';
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const wait = this.lastRequestAt + this.minIntervalMs - Date.now();
        if (wait > 0) await sleep(wait);
        this.lastRequestAt = Date.now();
        try {
          const response = await this.fetchImpl(url, { headers, cache: 'no-store', signal: AbortSignal.timeout(15_000) });
          if (response.status === 429 || response.status >= 500) {
            lastError = `HTTP ${response.status}`;
            await sleep(600 * 2 ** attempt);
            continue;
          }
          if (!response.ok) throw new Error(`TronGrid answered HTTP ${response.status} for ${path}`);
          const page = (await response.json()) as Page<T>;
          if (page.success === false) throw new Error(`TronGrid error for ${path}: ${page.error ?? 'unknown'}`);
          return page;
        } catch (error) {
          if (error instanceof Error && error.message.startsWith('TronGrid')) throw error;
          lastError = error instanceof Error ? error.message : String(error);
          await sleep(600 * 2 ** attempt);
        }
      }
      throw new Error(`TronGrid did not answer for ${path}: ${lastError}`);
    };
    const result = this.queue.then(run, run);
    this.queue = result.catch(() => undefined);
    return result;
  }
}
