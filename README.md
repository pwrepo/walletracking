# walletracking

Follows stolen USDT across TRON wallets and shows where it went: a flow graph, a graph of the FixedFloat orders, a plain-language explanation, a freeze list, two timelines and a raw data file to hand to others.

The app is read-only. It asks a public API for balances and transfers. It never signs or sends a transaction and has no use for a seed phrase or private key. Never put one in this repo, in `.env.local` or in the data files.

## Run it

Needs Node 22 or later.

```bash
npm install
npm run dev
```

Open http://localhost:3000. The page first shows the saved trace in `data/`. **Check wallets now** reads the chain live.

## What you see

| View | What it shows |
| --- | --- |
| Flow graph | Wallets as nodes, transfers as lines, left to right. Filled blue nodes hold USDT now. Orange is the path of my own funds. Select a node for its transfers. |
| FixedFloat graph | Every FixedFloat order as one row: the paying wallet, the one-time deposit address, FixedFloat's hot wallet, then what is known after FixedFloat. A payout is drawn as confirmed by FixedFloat, as a candidate, or as not known. Select an order for its transactions. Below the graph are a table of every order and a list of where payouts have been looked for. |
| Explanation | What happened, in plain language, for someone who has not seen the trace before: a detective or a compliance analyst. It covers the theft, the path of the funds, what ties the wallets together, where the money went, who can act on it, and what the trace does not show. **Copy as text** gives it with every address and hash in full. **Print or save as PDF** prints just the explanation. |
| Freeze list | Wallets tied to the group that hold USDT now, with a total and a **Copy as text** button. Wallets whose owner is uncertain are listed apart and left out of the total. |
| Timeline | Every recorded movement with its transaction link. Filter by my funds, drains, pool sweeps, FixedFloat orders, USDD, or movements not yet in the saved trace. |
| Timeline 2 | The same movements on a horizontal time axis, oldest on the left. One dot per movement, in rows by kind, sized by amount. Movements seconds apart fan out above and below their row. Zoom in up to 32×, highlight my funds, and select a dot for its details. |
| Raw data | Everything on the trace in one file that explains itself, for an analyst at Tether, FixedFloat or an exchange to read or to load into their own tools or AI model. Markdown or JSON, with **Copy all** and **Download**. |

### FixedFloat orders and what came after

Up to FixedFloat's hot wallet everything is on the public TRON record: the deposit to a one-time address, and the transfer that forwards it to the hot wallet about a minute later. After that the link between a deposit and its payout exists only in FixedFloat's order records. FixedFloat pays out a different coin, often on a different blockchain, to an address the customer gave it.

`data/fixedfloat.json` holds what is known beyond the deposits:

| Part | What it holds |
| --- | --- |
| `forwards` | The transaction that moved each deposit from its one-time address to the hot wallet. |
| `searches` | Where payouts have been looked for on the public record, where they have not, and what was found. |
| `observations` | Other things seen on the public record, in plain words. |
| `candidates` | Possible payouts, each with the reason it is listed. Leads to check, not findings. Drawn with a dashed line. |
| `records` | What FixedFloat itself reports about an order. Drawn with a solid line to the payout address. |

When FixedFloat answers, add one entry to `records` for each order it reports on:

```json
{
  "deposit": "d87e7249c70d18bfa81679c2ef52912f4a16df59ef236422abbcbf4964248f5b",
  "orderId": "FIXEDFLOAT_ORDER_ID",
  "status": "paid",
  "payout": {
    "coin": "BTC",
    "network": "Bitcoin",
    "amount": "0.0621",
    "address": "PAYOUT_ADDRESS_FROM_FIXEDFLOAT",
    "hash": "PAYOUT_TRANSACTION_FROM_FIXEDFLOAT",
    "time": "2026-11-28T18:31:02Z"
  },
  "source": "FixedFloat reply of 12 Dec 2026"
}
```

- `deposit` says which order: its deposit transaction hash or its one-time deposit address. Both are in the table on the FixedFloat graph.
- `status` is `paid`, `refunded`, `expired` or `held`. A `paid` order needs a `payout`. Everything in `payout` except `coin` and `network` can be left out if FixedFloat did not give it.
- `network` decides which block explorer the links go to. Known: TRON, Bitcoin, Ethereum, BSC, Polygon, Arbitrum, Optimism, Base, Avalanche, Litecoin, Dogecoin, Bitcoin Cash, Dash, Zcash, Solana, TON, XRP. Monero has no public address pages, so a Monero payout is shown without a link.
- A candidate has the same `payout`, a list of `deposits` it may answer, and a `basis` that says why it is listed.

Orders paid to the same address meet at one point on the graph, which shows where the group gathered the funds again. The explanation and the raw data file pick the records up too.

Run `npm run check-data` after editing the file. It checks that every entry names a real order and that addresses and amounts are well formed.

### The explanation and the raw data file

Both are worked out from `data/trace.json` and the latest check each time they are shown. No figure in them is typed in by hand, so check the wallets first and they are current.

They are written for other people, so they say "the reporting victim" where the trace says "my". They hold wallet addresses and transaction hashes. They hold no names, contact details or case numbers. Put those in your covering message.

The explanation gives the time of the theft in UTC and, next to it, in the time zone of the device it is opened on. A police report usually needs the local date.

The raw data file has a part for each reader: the wallets holding USDT now for a freeze request to Tether, and every FixedFloat order with its deposit address and transaction hash. After that come the fee-wallet top-ups with the drains and sweeps that followed, all wallets and all transfers. Single transfers and summed rows are kept apart so that nothing is counted twice. The same data always gives the same file. Its name carries the time the balances were read.

## Updating the trace

There are two ways to check the chain. Both do the same thing.

- **In the page:** press **Check wallets now**. Balances update and new movements are marked "new". Nothing is saved.
- **On the command line:** `npm run update` does the same check and writes the result to `data/snapshot.json`, so the next page load starts from it.

A check reads every wallet marked `"watch": true` in `data/trace.json`:

1. Its USDT and TRX balance.
2. Its outgoing USDT transfers since the last one in the trace.
3. For the fee wallet: new 0.6 TRX top-ups, and any USDT the topped-up wallet moved in the next two minutes. That is how the group's drains show up.

Movements it finds are kept in `snapshot.json` under `discovered` until you add them to `trace.json`. To keep one: add the new wallet to `wallets` with a label and role, add the transfer to `transfers`, set `"watch": true` on any wallet you want followed from now on, and move `meta.tracedTo` forward. Then run `npm run check-data`, which checks every address checksum and every link between rows.

The check does not follow funds past the watched wallets on its own, and it reads USDT only. USDD balances are not read.

## Data files

`data/trace.json` is the curated record. `data/snapshot.json` is the latest saved check. `data/fixedfloat.json` holds what is known about the FixedFloat orders beyond the deposits (see above).

A wallet:

| Field | Meaning |
| --- | --- |
| `id`, `address` | The TRON address. A group of wallets shown as one node has `id: "group:<name>"`, no `address`, and may list `members`. |
| `label` | Short name shown in the graph. |
| `role` | `victim`, `source`, `collector`, `pool`, `relay`, `service` or `fee`. |
| `watch` | Read on every check. |
| `mine` | On the path of my own funds. |
| `uncertain` | Holds traced funds but may not belong to the group. Left out of the freeze total. |
| `hidden` | Kept out of the graph (one-time deposit addresses). |
| `note` | Shown in tooltips and tables. |

A transfer:

| Field | Meaning |
| --- | --- |
| `id`, `hash` | The transaction hash. Summed-up rows have a made-up `id` and no `hash`. |
| `time` | UTC, ISO 8601. |
| `from`, `to` | Wallet ids. |
| `amount`, `token` | A decimal string in whole tokens, and `USDT`, `USDD` or `TRX`. |
| `tag` | `fee-topup`, `drain`, `sweep`, `move`, `payout`, `deposit`, `convert` or `return`. |
| `path` | `"mine"` for my own funds. |
| `count` | How many on-chain transfers the row sums up. |
| `approx` | The amount or time is rounded or inferred. |
| `show` | `"graph"` or `"timeline"` to limit where the row appears. Default is both. |

Amounts are strings on purpose. They are added with integer arithmetic, so totals are exact.

## Settings

Copy `.env.example` to `.env.local`. All settings are optional.

| Variable | Use |
| --- | --- |
| `TRONGRID_API_KEY` | A free TronGrid key. Without one TronGrid limits requests strictly by IP address, and on a shared host such as Vercel most of a check is refused (HTTP 429). The key only reads public data and cannot move funds. |
| `TRONGRID_BASE_URL` | Another TronGrid-compatible endpoint. Use only a public, rate-limited, read-only one. Never a node with admin or wallet access. |
| `TRONGRID_MIN_INTERVAL_MS` | The pause between requests, 100 to 10000. Default 1100, about one request a second. Lower it only if the server log shows checks completing with nothing limited. |

`.env.local` is git-ignored. Do not commit keys, and do not paste a key into chat tools or issue trackers.

### Getting a TronGrid key

1. Sign in at https://www.trongrid.io and create an API key in the dashboard.
2. Locally: put it in `.env.local` as `TRONGRID_API_KEY=...`.
3. On Vercel: Project, Settings, Environment Variables. Add `TRONGRID_API_KEY` for Production, mark it Sensitive, save, then redeploy. A new variable only reaches deployments made after it was added.

### How a check paces itself

A check of seven wallets is about 15 requests. It sends one at a time, about one a second, so it normally takes 15 to 20 seconds. That is slow on purpose. TronGrid does not publish fixed limits, says not to hard-code any, and blocks a caller that keeps asking after being told to slow down.

If TronGrid answers "slow down" (HTTP 429, or 403 with a limit message), the whole check pauses for 5 seconds and asks again at half the pace. If that is refused too, it pauses for 31 seconds, which outlasts the 30-second block TronGrid has documented. If it is refused a third time, the check stops sending anything and leaves the rest for the next check. After a limited check the server also hands back the same result for 45 seconds instead of asking again.

### When a check cannot read everything

A check reads every balance first and looks for new movements second, so if TronGrid starts refusing requests the balances are usually already in. It gives up after about 75 seconds at most, then says which wallets it could not read and why, in TronGrid's own words where it gave any. A balance it could not read keeps its last good figure, marked with the time it was read, in the freeze list and in the copied text.

The server log has the detail, on lines that start with `[refresh]`: one summary per check (requests sent, answered, limited, not sent, time paused, the pace, and whether a key is set), then one line per "slow down" answer with what TronGrid said and how long after the previous request it came. The key is never logged.

If checks are limited with a key set, look at that summary first. "key set, but not shaped like a TronGrid key" means the wrong value was pasted into the setting. Otherwise the "slow down" lines say what TronGrid objected to.

## Working offline

```bash
npm run mock        # a stand-in for TronGrid on http://127.0.0.1:8787
TRONGRID_BASE_URL=http://127.0.0.1:8787 npm run dev
```

The mock answers from the data files and adds three made-up movements, so you can see how new ones look. `MOCK_SCENARIO=quiet npm run mock` leaves them out, and `MOCK_LIMIT_AFTER=5 npm run mock` refuses everything after five requests, to see how a rate-limited check looks. `MOCK_MIN_GAP_MS=400 npm run mock` refuses a request that comes less than 400 ms after the one before and then blocks for 30 seconds, restarting the block each time it is asked again. Do not save a snapshot from the mock.

## Checks

```bash
npm test             # addresses, amounts, the TronGrid client, the refresh logic, the layouts, the FixedFloat orders, the explanation, the export, the saved data
npm run typecheck
npm run lint
npm run check-data
npm run build
```

## Deploying to Vercel

Import the GitHub repo in Vercel. Then add `TRONGRID_API_KEY` as an environment variable and redeploy (steps above). Without the key the page still shows the saved trace, but **Check wallets now** will mostly be refused by TronGrid.

Two things to know before the site is public:

- `/api/refresh` can be called by anyone who has the URL. It takes no input and is limited to one check every 20 seconds per server instance (45 seconds after TronGrid limited one), but turn on Deployment Protection if only you should use it.
- `data/trace.json` labels one address as "My wallet". Keep the repo and the deployment private if you do not want that link public.

On Vercel the page shows whatever `snapshot.json` was committed. The button still reads the chain live. To update the saved copy, run `npm run update` locally and commit the file.

## Limits

Fee-wallet top-ups and same-second sweeps show that wallets are run together. They do not show who runs them. Wallets labeled "Drained wallet" match the drain pattern, but their owners are not known. Labels on services are descriptions of behaviour, not confirmed identities, unless a block explorer tags them.

## Layout

```
app/                page, styles, GET /api/refresh
components/         TraceApp, FlowGraph, WalletDetails, FixedFloatGraph, Explanation, FreezeList, Timeline, HorizontalTimeline, RawData
lib/                types, tron (TronGrid client), refresh, model, layout, timeline, facts, fixedfloat, explorers, explain, export, labels, known, address, format, validate
data/               trace.json, snapshot.json, fixedfloat.json
scripts/            update, check-data
tests/              unit tests, recorded API responses, the offline mock
```
