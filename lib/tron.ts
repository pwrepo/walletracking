/**
 * Read-only TronGrid client. Server-side only.
 *
 * It makes GET requests for public account, transfer and energy-delegation data. It never signs,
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

/** One wallet lending another its energy, the TRON resource that pays for token transfers. Nothing is paid by it. */
export interface EnergyDelegation {
  hash: string;
  /** Milliseconds since the epoch. */
  timestamp: number;
  /** The wallet that lent the energy. */
  from: string;
  /** The wallet it was lent to. */
  to: string;
  /** The staked TRX whose energy was lent, in sun. */
  raw: bigint;
}

export interface DelegationQuery {
  /** Inclusive, milliseconds. */
  since?: number;
  /** Inclusive, milliseconds. */
  until?: number;
  /**
   * How many of the address's transactions to read at most, newest first. Pages are followed until this is reached.
   * It counts transactions of every kind, because the list cannot be asked for delegations alone.
   */
  max?: number;
}

export interface DelegationList {
  /** Newest first. */
  delegations: EnergyDelegation[];
  /**
   * Set when the address sent more transactions in that time than were read.
   * Energy it delegated at or before this time (milliseconds) was not read.
   */
  unreadUpTo?: number;
}

/** What the refresh logic needs. Tests swap in a fake. */
export interface TronReader {
  getAccount(address: string): Promise<AccountInfo | null>;
  getUsdtTransfers(address: string, query?: TransferQuery): Promise<TokenTransfer[]>;
  getTrxTransfers(address: string, query?: TransferQuery): Promise<TrxTransfer[]>;
  /** The energy this address delegated to other wallets. */
  getEnergyDelegations(address: string, query?: DelegationQuery): Promise<DelegationList>;
}

export interface TronGridOptions {
  /** Defaults to TRONGRID_BASE_URL, then the public endpoint. */
  baseUrl?: string;
  /** Defaults to TRONGRID_API_KEY. Without a key TronGrid limits requests strictly, by IP address. */
  apiKey?: string;
  /** Pause between requests. Defaults to TRONGRID_MIN_INTERVAL_MS, then about one request a second. */
  minIntervalMs?: number;
  /** Total time one client may spend waiting after failed requests (not "slow down" answers) before it stops retrying. */
  retryBudgetMs?: number;
  /** Milliseconds since the epoch. Nothing is requested after this, so a check ends before the host cuts it off. */
  deadline?: number;
  fetchImpl?: typeof fetch;
  /** Tests pass a stand-in so they do not really wait. */
  sleepImpl?: (ms: number) => Promise<unknown>;
}

/** What one client did, for the server log. Holds no key and no response data. */
export interface ReaderStats {
  /** Requests sent. */
  requests: number;
  /** Requests TronGrid answered with data. */
  answered: number;
  /** "Slow down" answers. */
  limited: number;
  /** Requests not sent, because TronGrid was still limiting. */
  notSent: number;
  /** Time spent pausing after "slow down" answers. */
  waitedMs: number;
  /** The pause between requests at the end. It grows when TronGrid says to slow down. */
  intervalMs: number;
  /** One line per "slow down" answer, with TronGrid's own words. */
  notes: string[];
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
/**
 * About one request a second. TronGrid does not publish fixed limits and says not to hard-code any,
 * so this stays under every figure it has documented. A check of seven wallets is about 14 requests,
 * and up to 11 more where one of them lends energy (see refresh.ts).
 */
const DEFAULT_INTERVAL_MS = 1_100;
const SLOWEST_INTERVAL_MS = 5_000;
/**
 * Pauses for the whole client after a "slow down" answer. A short one first. If that was not enough,
 * one that outlasts the 30-second block TronGrid has documented for a caller that kept asking.
 * After both, the client stops sending: more requests would only keep the block in place.
 */
const COOL_DOWNS_MS = [5_000, 31_000];
const LONGEST_COOL_DOWN_MS = 61_000;
/** Retries for a dropped connection or a server error. */
const MAX_RETRIES = 3;
const FIRST_BACKOFF_MS = 1_500;
const LONGEST_BACKOFF_MS = 8_000;
const MAX_NOTES = 6;
/** TronGrid keys are UUIDs. Used only to say that a setting holds something else. */
const KEY_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const tidy = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, 160);

/** A pasted key often arrives with spaces or quotes around it. The placeholder from .env.example counts as "no key". */
function cleanKey(value: string | undefined): string | undefined {
  const key = value?.trim().replace(/^["']+|["']+$/g, '').trim();
  return key && key !== 'YOUR_API_KEY_HERE' ? key : undefined;
}

function intervalFromEnv(): number | undefined {
  const value = Number(process.env.TRONGRID_MIN_INTERVAL_MS);
  return Number.isInteger(value) && value >= 100 && value <= 10_000 ? value : undefined;
}

/**
 * What the server said when it refused. `reason` is TronGrid's own `Error` text.
 * `seen` also covers an answer that is not JSON, such as a page from a gateway in front of TronGrid.
 */
async function refusal(response: Response): Promise<{ reason: string; seen: string }> {
  let text = '';
  try {
    text = await response.text();
  } catch {
    return { reason: '', seen: '' };
  }
  try {
    const body = JSON.parse(text) as Record<string, unknown>;
    const said = body.Error ?? body.error ?? body.message;
    const reason = typeof said === 'string' ? tidy(said) : '';
    return { reason, seen: reason };
  } catch {
    return { reason: '', seen: tidy(text.replace(/<[^>]*>/g, ' ')) };
  }
}

/** How long the server asked us to wait: a Retry-After header, or a reason that says "suspended for 30s". */
function requestedWaitMs(response: Response, reason: string): number | undefined {
  const header = Number(response.headers.get('retry-after'));
  if (Number.isFinite(header) && header > 0) return header * 1000;
  const suspended = reason.match(/suspended for (\d+)\s*s/i);
  return suspended ? Number(suspended[1]) * 1000 : undefined;
}

export class TronGrid implements TronReader {
  /** Whether requests carry an API key. Lets the page give the right advice when TronGrid limits requests. */
  readonly usesKey: boolean;
  /** False when a key is set but is not shaped like a TronGrid key, which usually means the wrong value was pasted. */
  readonly keyLooksRight: boolean;
  private readonly baseUrl: string;
  private readonly apiKey?: string;
  private readonly deadline: number;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<unknown>;
  private intervalMs: number;
  private retryBudgetMs: number;
  private coolDowns = 0;
  /** Set once TronGrid keeps limiting after the pauses. Every later request fails with it, unsent. */
  private stopped?: TronGridError;
  private queue: Promise<unknown> = Promise.resolve();
  private lastRequestAt = 0;
  private readonly counts = { requests: 0, answered: 0, limited: 0, notSent: 0, waitedMs: 0 };
  private readonly notes: string[] = [];

  constructor(options: TronGridOptions = {}) {
    this.baseUrl = (options.baseUrl ?? process.env.TRONGRID_BASE_URL ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.apiKey = cleanKey(options.apiKey ?? process.env.TRONGRID_API_KEY);
    this.usesKey = Boolean(this.apiKey);
    this.keyLooksRight = !this.apiKey || KEY_SHAPE.test(this.apiKey);
    this.intervalMs = options.minIntervalMs ?? intervalFromEnv() ?? DEFAULT_INTERVAL_MS;
    this.retryBudgetMs = options.retryBudgetMs ?? 20_000;
    this.deadline = options.deadline ?? Infinity;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.sleep = options.sleepImpl ?? sleep;
  }

  get stats(): ReaderStats {
    return { ...this.counts, intervalMs: this.intervalMs, notes: [...this.notes] };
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
    const page = await this.paged<{
      transaction_id: string;
      block_timestamp: number;
      from: string;
      to: string;
      type: string;
      value: string;
      token_info?: { symbol?: string; decimals?: number; address?: string };
    }>(`/v1/accounts/${this.checked(address)}/transactions/trc20`, { ...this.window(query), contract_address: USDT_CONTRACT }, query.max);
    return page.rows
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
    const page = await this.paged<{
      txID: string;
      block_timestamp: number;
      ret?: { contractRet?: string }[];
      raw_data?: {
        contract?: { type?: string; parameter?: { value?: { amount?: number; owner_address?: string; to_address?: string } } }[];
      };
    }>(`/v1/accounts/${this.checked(address)}/transactions`, this.window(query), query.max);
    const transfers: TrxTransfer[] = [];
    for (const row of page.rows) {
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

  /**
   * Read from the transactions the address sent. They come newest first and of every kind, so `max` also
   * bounds how far back this reaches: a busy lender sends hundreds in an hour.
   */
  async getEnergyDelegations(address: string, query: DelegationQuery = {}): Promise<DelegationList> {
    const page = await this.paged<{
      txID: string;
      block_timestamp: number;
      ret?: { contractRet?: string }[];
      raw_data?: {
        contract?: { type?: string; parameter?: { value?: { balance?: number; resource?: string; owner_address?: string; receiver_address?: string } } }[];
      };
    }>(`/v1/accounts/${this.checked(address)}/transactions`, this.window({ ...query, direction: 'out' }), query.max);
    const delegations: EnergyDelegation[] = [];
    for (const row of page.rows) {
      const contract = row.raw_data?.contract?.[0];
      const value = contract?.parameter?.value;
      if (contract?.type !== 'DelegateResourceContract' || row.ret?.[0]?.contractRet !== 'SUCCESS') continue;
      // A delegation of bandwidth, the other resource, carries no `resource` at all.
      if (value?.resource !== 'ENERGY' || !value.owner_address || !value.receiver_address) continue;
      const from = hexToAddress(value.owner_address);
      if (from !== address) continue;
      delegations.push({ hash: row.txID, timestamp: row.block_timestamp, from, to: hexToAddress(value.receiver_address), raw: BigInt(value.balance ?? 0) });
    }
    delegations.sort((a, b) => b.timestamp - a.timestamp);
    return page.more && page.rows.length > 0 ? { delegations, unreadUpTo: Math.min(...page.rows.map((row) => row.block_timestamp)) } : { delegations };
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

  /** `more` says the server has rows beyond the ones read: it gives a fingerprint only when there is a next page. */
  private async paged<T>(path: string, params: Record<string, string>, max = PAGE_SIZE): Promise<{ rows: T[]; more: boolean }> {
    const rows: T[] = [];
    let fingerprint: string | undefined;
    do {
      const limit = String(Math.min(PAGE_SIZE, max - rows.length));
      const page = await this.get<T>(path, { ...params, limit, ...(fingerprint ? { fingerprint } : {}) });
      rows.push(...(page.data ?? []));
      fingerprint = page.meta?.fingerprint;
    } while (fingerprint && rows.length < max);
    return { rows, more: Boolean(fingerprint) };
  }

  /** The key must never reach a log or a page, even if a server were to echo it back. */
  private redact(text: string): string {
    return this.apiKey ? text.split(this.apiKey).join('[key]') : text;
  }

  /**
   * One request at a time, spaced out.
   *
   * When TronGrid says "slow down", the whole client pauses, then asks again more slowly. If that
   * happens a third time it stops sending for the rest of the check: TronGrid blocks a caller that
   * keeps asking, so more requests would only make the block last longer.
   *
   * A dropped connection or a server error is retried a few times with a growing wait.
   */
  private get<T>(path: string, params: Record<string, string>): Promise<Page<T>> {
    const run = async (): Promise<Page<T>> => {
      const url = new URL(this.baseUrl + path);
      for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
      const headers: Record<string, string> = { accept: 'application/json' };
      if (this.apiKey) headers['TRON-PRO-API-KEY'] = this.apiKey;

      let retries = 0;
      let afterCoolDown = false;
      for (;;) {
        if (this.stopped) {
          this.counts.notSent += 1;
          throw this.stopped;
        }
        const pause = this.lastRequestAt + this.intervalMs - Date.now();
        if (pause > 0) await this.sleep(pause);
        const timeLeft = this.deadline - Date.now();
        if (timeLeft <= 0) throw new TronGridError('The check ran out of time before this could be read.', 'out-of-time');
        const sincePrevious = this.lastRequestAt ? Date.now() - this.lastRequestAt : undefined;
        this.lastRequestAt = Date.now();
        this.counts.requests += 1;

        let failure: TronGridError;
        try {
          const response = await this.fetchImpl(url, { headers, cache: 'no-store', signal: AbortSignal.timeout(Math.min(REQUEST_TIMEOUT_MS, timeLeft)) });
          if (response.ok) {
            const page = (await response.json()) as Page<T>;
            if (page.success === false) throw new TronGridError(`TronGrid reported an error: ${this.redact(tidy(page.error ?? 'unknown'))}.`, 'http');
            this.counts.answered += 1;
            return page;
          }
          const said = await refusal(response);
          const reason = this.redact(said.reason);
          const seen = this.redact(said.seen);
          const { status } = response;
          if (status === 429 || (status === 403 && /frequency|limit|suspend|too many/i.test(seen))) {
            const limited = new TronGridError(`TronGrid is limiting requests (HTTP ${status}${reason ? `: ${reason}` : ''}).`, 'rate-limit');
            this.counts.limited += 1;
            // A refusal straight after a pause says the block is still on, not that the pace was wrong.
            if (!afterCoolDown) this.intervalMs = Math.min(this.intervalMs * 2, SLOWEST_INTERVAL_MS);

            const asked = requestedWaitMs(response, seen);
            const step = COOL_DOWNS_MS[this.coolDowns];
            const wait = step === undefined ? undefined : Math.min(Math.max(step, asked === undefined ? 0 : asked + 1_000), LONGEST_COOL_DOWN_MS);
            const canWait = wait !== undefined && Date.now() + wait < this.deadline;
            if (this.notes.length < MAX_NOTES) {
              this.notes.push(
                `limited: HTTP ${status} on ${path}, request ${this.counts.requests}` +
                  (sincePrevious === undefined ? '' : `, ${sincePrevious} ms after the one before`) +
                  `. TronGrid said: ${seen ? `"${seen}"` : 'nothing'}` +
                  (asked === undefined ? '' : `, asked for ${asked / 1000} s`) +
                  `. ${canWait ? `Pausing ${wait / 1000} s` : 'Stopping here'}.`,
              );
            }
            if (!canWait) {
              this.stopped = new TronGridError('Not asked: TronGrid was still limiting requests, so the check stopped there.', 'rate-limit');
              throw limited;
            }
            this.coolDowns += 1;
            this.counts.waitedMs += wait;
            afterCoolDown = true;
            await this.sleep(wait);
            continue;
          }
          afterCoolDown = false;
          if (status >= 500) {
            failure = new TronGridError(`TronGrid answered HTTP ${status}.`, 'http');
          } else if (status === 401 || status === 403) {
            // Not worth retrying: the key itself is the problem.
            throw new TronGridError(`TronGrid refused the request (HTTP ${status})${reason ? `: ${reason}` : ''}. Check TRONGRID_API_KEY.`, 'http');
          } else {
            throw new TronGridError(`TronGrid answered HTTP ${status}${reason ? `: ${reason}` : ''}.`, 'http');
          }
        } catch (error) {
          if (error instanceof TronGridError) throw error;
          afterCoolDown = false;
          const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
          failure = new TronGridError(
            timedOut ? 'TronGrid did not answer in time.' : `TronGrid could not be reached: ${this.redact(error instanceof Error ? error.message : String(error))}.`,
            'network',
          );
        }

        const wait = Math.min(FIRST_BACKOFF_MS * 2 ** retries, LONGEST_BACKOFF_MS);
        if (retries >= MAX_RETRIES || wait > this.retryBudgetMs || Date.now() + wait >= this.deadline) throw failure;
        retries += 1;
        this.retryBudgetMs -= wait;
        await this.sleep(wait);
      }
    };
    const result = this.queue.then(run, run);
    this.queue = result.catch(() => undefined);
    return result;
  }
}
