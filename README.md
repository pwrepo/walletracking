# walletracking

Follows stolen USDT across TRON wallets and shows where it went: a flow graph, a graph of the FixedFloat orders, a plain-language explanation, a freeze list, two timelines and a raw data file to hand to others. Where funds left TRON through a bridge, it follows them on Ethereum too, and back to TRON where they returned.

The app is read-only. It asks public APIs for balances and transfers. It never signs or sends a transaction and has no use for a seed phrase or private key. Never put one in this repo, in `.env.local` or in the data files.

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
| Flow graph | Wallets as nodes, transfers as lines, left to right. Filled blue nodes hold USDT now. Orange is the path of my own funds, which runs along the top row. Point at a node or a line for the exact amounts in and out. Select one to keep those amounts on the graph and list its transfers below. For a wallet that was taken over, the details name the address that holds its keys now and the transaction that replaced them, and for a group they list this for each wallet in it. For a wallet Tether has frozen, they say since when. |
| FixedFloat graph | Every FixedFloat order as one row: the paying wallet, the one-time deposit address, FixedFloat's hot wallet, then what is known after FixedFloat. A payout is drawn as confirmed by FixedFloat, as a candidate, or as not known. Orders that carry my funds are traced back in orange to my own wallet, with each wallet on the way stacked above the paying wallet. Select an order for its transactions. Below the graph are a table of every order and a list of where payouts have been looked for. |
| Explanation | What happened, in plain language, for someone who has not seen the trace before: a detective or a compliance analyst. It covers the theft, the path of the funds, what ties the wallets together, where the money went, who can act on it, and what the trace does not show. **Copy as text** gives it with every address and hash in full. **Print or save as PDF** prints just the explanation. |
| Freeze list | Wallets tied to the group that hold USDT now, with a total and a **Copy as text** button. Wallets whose owner is uncertain are listed apart and left out of the total. So are wallets Tether has already frozen (marked `frozen` in `data/trace.json`), with the date of the freeze. The copied text names them last, as context for the reader. USDT that crossed a bridge is listed under the blockchain it is on now, with its own total and one for everything together. |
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

### Funds that left TRON through a bridge

A bridge is a smart contract that takes USDT in on TRON and pays USDT out on another blockchain. Unlike FixedFloat, both sides are public: the payment into the bridge names the blockchain and the address it is sent on to. So the trace goes on there, and Tether can freeze USDT there as it can on TRON.

`data/bridge.json` holds that part:

| Part | What it holds |
| --- | --- |
| `contract` | The bridge's contract on TRON. It is also a wallet in `trace.json`, so the payments into it are ordinary transfers there. |
| `crossings` | One entry for each of those payments: the TRON transaction (`deposit`), the blockchain it went to, the address paid there, the amount that arrived, and the transaction there. |
| `wallets` | Addresses on the other blockchain that hold the funds or passed them on. `"watch": true` has every check read the wallet's USDT balance and the USDT it has sent. `"uncertain": true` keeps it out of the totals. |
| `moves` | USDT transfers out of those wallets. |
| `known` | Names for other addresses where they appear, such as the bridge's contract on the other blockchain. |

To add a crossing, first add the payment into the bridge to `trace.json` as a transfer. Then find where it went. For the USDT0 bridge the transaction's events say so: open `https://api.trongrid.io/v1/transactions/<hash>/events`. `OFTSent` gives the destination as a LayerZero endpoint number (30101 is Ethereum) and the amount after the fee. `PacketSent` carries the receiving address near its end. Confirm on the other blockchain's explorer that this amount arrived at that address, and copy the address from there with its capitals:

```json
{
  "deposit": "7ec685e9f839ad101d2dc06162938ae806b6d810c0a063f1f594523554c3ecc3",
  "network": "Ethereum",
  "to": "0xc8f78e421CC58423045F3339dD58D3484c08D451",
  "amount": "9761.0708",
  "hash": "0x6bcf96be7702c4fadb3b9a6756a1c3363886e42b6b332c1f47c0846bffbec232",
  "time": "2026-12-05T09:45:11Z"
}
```

- `to` must be listed under `wallets`. An Ethereum address has to be written with its checksum capitals, as the explorer shows it. All lower case is refused, because then a mistyped character would go unnoticed.
- `amount` is what arrived. The check refuses a crossing where more arrived than was sent.
- A crossing counts as the group's when the wallet that paid into the bridge has a role other than `service` or `source`. Payments by other wallets to the same address are listed too, and kept out of the group's figures.
- `network` can be any blockchain the app has an explorer for (see the FixedFloat part above). The check can read balances only on Ethereum, so `watch` is refused elsewhere.
- Less than 1 USDT does not count as holding. Scammers send tiny amounts from look-alike addresses to plant themselves in a wallet's history.

A bridge runs both ways. When a wallet on the other blockchain pays USDT back into the bridge, record it in two places:

- Under `moves`, with the bridge's contract on that blockchain as `to`. Name that contract under `known`.
- In `trace.json`, as an ordinary transfer from the bridge's contract on TRON to the wallet it paid. Say in its `note` which transaction on the other blockchain it answers.

The explanation adds up the transfers out of the bridge's contract on TRON as funds that came back, and lists them. It counts a move to an address that is neither under `wallets` nor under `known` as paid on to an address outside the trace, so give each such move a `note` that says what is known about where it went.

Run `npm run check-data` after editing the file.

### The explanation and the raw data file

Both are worked out from `data/trace.json` and the latest check each time they are shown. No figure in them is typed in by hand, so check the wallets first and they are current.

They are written for other people, so they say "the reporting victim" where the trace says "my". They hold wallet addresses and transaction hashes. They hold no names, contact details or case numbers. Put those in your covering message.

The explanation gives the time of the theft in UTC and, next to it, in the time zone of the device it is opened on. A police report usually needs the local date.

Besides FixedFloat, USDD and the bridge, the explanation lists the other busy wallets the funds were paid into: every wallet with the role `service`, with the USDT that wallets tied to the group paid into it. A payment through a group of one-time addresses counts at the wallet the addresses forwarded to. A payment counts as the group's when the sender's role is not `service` or `source` and the sender is not marked `uncertain`.

The explanation has a section on wallets that were taken over: wallets whose keys were replaced by another address, after which only the holder of the new key can move what they hold. It is worked out from `takeovers` in `data/trace.json` (see "Data files"). A drain counts as following a takeover only when the keys of the drained wallet had been replaced before it, and for a drain out of a group only when that holds for every member. The wallet that sent the TRX for the fee of the change is taken from the `fee` of each entry, and the TRX it was sent by wallets tied to the group is added up from the transfers. A wallet marked `frozen` is listed as already frozen by Tether and is not part of the freeze total.

The raw data file has a part for each reader: the wallets holding USDT now for a freeze request to Tether, and every FixedFloat order with its deposit address and transaction hash. After that come the fee-wallet top-ups with the drains and sweeps that followed, the wallets that were taken over, all wallets and all transfers. Single transfers and summed rows are kept apart so that nothing is counted twice. The same data always gives the same file. Its name carries the time the balances were read.

## Updating the trace

There are two ways to check the chain. Both do the same thing.

- **In the page:** press **Check wallets now**. Balances update and new movements are marked "new". Nothing is saved.
- **On the command line:** `npm run update` does the same check and writes the result to `data/snapshot.json`, so the next page load starts from it.

A check reads every wallet marked `"watch": true` in `data/trace.json`:

1. Its USDT and TRX balance.
2. Its outgoing USDT transfers since the last one in the trace.
3. For the fee wallet: new 0.6 TRX top-ups, and any USDT the topped-up wallet moved in the next two minutes. That is how the group's drains show up.
4. For a wallet marked `"lendsEnergy": true`: the energy it has delegated to other wallets, and any USDT a receiving wallet moved in the next three minutes (see below).

It also reads every wallet marked `"watch": true` in `data/bridge.json`, on Ethereum: its USDT balance, and the USDT it has sent since the last transfer the file has for it. What it finds there is kept in `snapshot.json` under `elsewhere` until you add it to `bridge.json` under `moves`.

Movements it finds are kept in `snapshot.json` under `discovered` until you add them to `trace.json`. To keep one: add the new wallet to `wallets` with a label and role, add the transfer to `transfers`, set `"watch": true` on any wallet you want followed from now on, and move `meta.tracedTo` forward. Then run `npm run check-data`, which checks every address checksum and every link between rows.

The check does not follow funds past the watched wallets on its own, and it reads USDT only. USDD balances are not read. A watched wallet that pays into the bridge shows up as a new movement on TRON. Where the bridge sent it has to be looked up and added by hand (see above).

### Transfers paid for with energy

The fee wallet's top-up is one sign of a drain. Since 6 Dec 2026 most of the group's transfers have been paid for another way: the wallet labeled "Energy wallet" in `trace.json` delegates energy to a wallet seconds before its USDT is moved, and usually no TRX is sent. Energy is the TRON resource that pays for a token transfer.

So a check also reads the energy that wallet has delegated. For each wallet that received some, it looks for USDT the wallet sent in the three minutes after. What it finds is listed as a new movement with a note such as "Moved 9 seconds after the energy wallet delegated energy."

That is a movement to review, not a finding. The same energy wallet lends energy to wallets this trace does not tie to the group, some of them in large batches (its note in `trace.json` lists three). So the movement is tagged `move`, not `drain`. The wallets in it get no label, their balances are not read, and nothing is added to the freeze totals. That happens only when you add a wallet to `trace.json` yourself and mark it `"watch": true`.

The energy wallet is busy. In the week to 12 Dec it delegated energy 579 times, to 522 wallets, and when it was read on 13 Dec its 200 newest transactions went back only half an hour. One request for each receiving wallet would be hundreds of requests, so a check keeps to these limits:

- It reads the energy wallet's newest 200 transactions, in one request, and takes from them the delegations made after `meta.tracedTo` or after the point the check before it read to, whichever is later.
- It looks into at most 10 receiving wallets, the ones lent energy most recently, with one request each. A wallet is not looked into when a transfer in the trace, or one already listed as new, shows what it sent. A watched wallet is not looked into either: its transfers are read anyway.
- It says which delegations it left unread, in the list of what a check could not read: how many, where it knows, and when they were made. It does not go back to them, so follow them by hand. The note stays until `meta.tracedTo` has moved past them.
- A delegation made in the five minutes before a check is read again by the next one. The transfer that follows it may not be confirmed yet.

Moving `meta.tracedTo` forward therefore tells the check that the energy wallet's delegations up to that time have been followed by hand. Move it only as far as they have been.

A movement found this way stays under `discovered` like any other. If you have looked at one and do not want to keep it, delete it from `discovered` in `snapshot.json`. A later check does not bring it back once it has read past that delegation.

`snapshot.json` keeps the point a check read to under `energy`. If the delegations cannot be read, or a lookup fails, nothing counts as read and the next check starts from the same point. What was found before the failure is kept.

## Data files

`data/trace.json` is the curated record. `data/snapshot.json` is the latest saved check. `data/fixedfloat.json` holds what is known about the FixedFloat orders beyond the deposits, and `data/bridge.json` the funds that left TRON through a bridge (both described above).

A wallet:

| Field | Meaning |
| --- | --- |
| `id`, `address` | The TRON address. A group of wallets shown as one node has `id: "group:<name>"`, no `address`, and may list `members`. |
| `label` | Short name shown in the graph. |
| `role` | `victim`, `source`, `collector`, `pool`, `relay`, `service` or `fee`. |
| `watch` | Read on every check. |
| `lendsEnergy` | Lends energy to other wallets, as the energy wallet does. With `watch`, every check also reads the energy it has delegated (see "Transfers paid for with energy"). The data check refuses it without `watch`, and on a group. |
| `mine` | On the path of my own funds. |
| `uncertain` | Holds traced funds but may not belong to the group. Left out of the freeze total. |
| `hidden` | Kept out of the graph (one-time deposit addresses). |
| `frozen` | Tether has frozen the USDT in it: the USDT contract reports the address as blacklisted. Holds `usdt` and `readAt`, what the wallet held when the contract was read and when that was. Where it was looked up, also `since` and `hash`, when the address was blacklisted and the transaction that did it. The explanation lists the wallet as already frozen. The data check refuses it on a group, and together with `watch`, because a watched wallet that holds USDT goes on the freeze list. |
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
| `proceeds` | `true` on a TRX row for TRX that was bought with traced USDT, or for that TRX moved on. The flow graph then draws the row with the money flows. Any other TRX row (fee top-ups, activations, leftover TRX) is drawn only when "Show TRX sent for fees" is ticked. The data check refuses it on a row that is not TRX and on a fee top-up. |

A takeover, under `takeovers`:

| Field | Meaning |
| --- | --- |
| `wallet` | The address whose keys were replaced. A wallet in the file, or a member of a group in it. |
| `keyHolder` | The address that holds its owner key now. |
| `time`, `hash` | When the keys were replaced, UTC, and the transaction that replaced them. |
| `fee` | Optional. The TRX sent to the wallet shortly before, to pay for the change, which costs 100 TRX: `from` (a wallet in the file), `time` and `hash`. |

To find one, read the wallet's account record. It names the owner key under `owner_permission`. When that key is not the wallet's own address, the wallet was taken over, and the change is the `AccountPermissionUpdateContract` among the transactions the wallet itself sent. The data check refuses an entry for an address that is not on the trace, a key holder that is the wallet itself, a fee dated after the change, and a group in which only some of the members were taken over: split such a group in two.

Amounts are strings on purpose. They are added with integer arithmetic, so totals are exact.

## Settings

Copy `.env.example` to `.env.local`. All settings are optional.

| Variable | Use |
| --- | --- |
| `TRONGRID_API_KEY` | A free TronGrid key. Without one TronGrid limits requests strictly by IP address, and on a shared host such as Vercel most of a check is refused (HTTP 429). The key only reads public data and cannot move funds. |
| `TRONGRID_BASE_URL` | Another TronGrid-compatible endpoint. Use only a public, rate-limited, read-only one. Never a node with admin or wallet access. |
| `TRONGRID_MIN_INTERVAL_MS` | The pause between requests, 100 to 10000. Default 1100, about one request a second. Lower it only if the server log shows checks completing with nothing limited. |
| `ETHEREUM_API_URL` | Where the wallets on Ethereum are read from. Default: Blockscout's public endpoint, `https://eth.blockscout.com/api`, which needs no key. Any explorer that speaks the Etherscan-style API works. Use only a public, read-only one. |
| `ETHEREUM_API_KEY` | A key for that explorer, if it asks for one. Sent as `apikey`. It only reads public data and cannot move funds. |

`.env.local` is git-ignored. Do not commit keys, and do not paste a key into chat tools or issue trackers.

### Getting a TronGrid key

1. Sign in at https://www.trongrid.io and create an API key in the dashboard.
2. Locally: put it in `.env.local` as `TRONGRID_API_KEY=...`.
3. On Vercel: Project, Settings, Environment Variables. Add `TRONGRID_API_KEY` for Production, mark it Sensitive, save, then redeploy. A new variable only reaches deployments made after it was added.

### How a check paces itself

A check sends about two requests to TronGrid for each watched wallet, one at a time, about one a second. For the energy wallet it sends up to 11 more: one for the energy it delegated and one for each wallet it looks into. With the 13 wallets watched now that is 27 to 37 requests, or about 30 to 40 seconds. That is slow on purpose. TronGrid does not publish fixed limits, says not to hard-code any, and blocks a caller that keeps asking after being told to slow down.

The wallets on Ethereum are read from the block explorer while that runs: two requests for each watched wallet, with one more try if the explorer is busy. A failure there does not hold up the TRON part, and the page says which wallet could not be read.

If TronGrid answers "slow down" (HTTP 429, or 403 with a limit message), the whole check pauses for 5 seconds and asks again at half the pace. If that is refused too, it pauses for 31 seconds, which outlasts the 30-second block TronGrid has documented. If it is refused a third time, the check stops sending anything and leaves the rest for the next check. After a limited check the server also hands back the same result for 45 seconds instead of asking again.

### When a check cannot read everything

A check reads every balance first and looks for new movements second, so if TronGrid starts refusing requests the balances are usually already in. The energy wallet's delegations come last, after the transfers of every watched wallet. It gives up after about 75 seconds at most, then says which wallets it could not read and why, in TronGrid's own words where it gave any. A balance it could not read keeps its last good figure, marked with the time it was read, in the freeze list and in the copied text.

The server log has the detail, on lines that start with `[refresh]`: one summary per check (requests sent, answered, limited, not sent, time paused, the pace, and whether a key is set), then one line per "slow down" answer with what TronGrid said and how long after the previous request it came. The key is never logged.

If checks are limited with a key set, look at that summary first. "key set, but not shaped like a TronGrid key" means the wrong value was pasted into the setting. Otherwise the "slow down" lines say what TronGrid objected to.

## Working offline

```bash
npm run mock        # a stand-in for TronGrid and for the Ethereum explorer on http://127.0.0.1:8787
TRONGRID_BASE_URL=http://127.0.0.1:8787 ETHEREUM_API_URL=http://127.0.0.1:8787/api npm run dev
```

The mock answers from the data files and adds made-up movements on TRON and one on Ethereum, so you can see how new ones look. One of them follows a made-up energy delegation by nine seconds. `MOCK_SCENARIO=quiet npm run mock` leaves them out, and `MOCK_LIMIT_AFTER=5 npm run mock` refuses everything after five requests, to see how a rate-limited check looks. `MOCK_MIN_GAP_MS=400 npm run mock` refuses a request that comes less than 400 ms after the one before and then blocks for 30 seconds, restarting the block each time it is asked again. Do not save a snapshot from the mock.

## Checks

```bash
npm test             # addresses, amounts, the TronGrid and Ethereum clients, the refresh logic, the layouts, the FixedFloat orders, the bridge, the explanation, the export, the saved data
npm run typecheck
npm run lint
npm run check-data
npm run build
```

GitHub runs the first four on every pull request and on every push to `main`, with the steps in `.github/workflows/checks.yml`. That needs nothing installed on your own computer. Vercel runs the build.

## Deploying to Vercel

Import the GitHub repo in Vercel. Then add `TRONGRID_API_KEY` as an environment variable and redeploy (steps above). Without the key the page still shows the saved trace, but **Check wallets now** will mostly be refused by TronGrid. The Ethereum part needs no setting.

Two things to know before the site is public:

- `/api/refresh` can be called by anyone who has the URL. It takes no input and is limited to one check every 20 seconds per server instance (45 seconds after TronGrid limited one), but turn on Deployment Protection if only you should use it.
- `data/trace.json` labels one address as "My wallet". Keep the repo and the deployment private if you do not want that link public.

On Vercel the page shows whatever `snapshot.json` was committed. The button still reads the chain live. To update the saved copy, run `npm run update` locally and commit the file.

## Limits

Funds are followed across a bridge only where `data/bridge.json` records the crossing, and the check reads no blockchain other than TRON and Ethereum.

Fee-wallet top-ups and same-second sweeps show that wallets are run together. They do not show who runs them. An energy delegation seconds before a transfer shows that the energy wallet paid for that transfer. It does not show that the sending wallet was drained, or that the group runs the receiving one: the energy wallet also lends to wallets this trace does not tie to the group. Wallets labeled "Drained wallet" match the drain pattern, but their owners are not known. Labels on services are descriptions of behaviour, not confirmed identities, unless a block explorer tags them.

## Layout

```
app/                page, styles, GET /api/refresh
components/         TraceApp, FlowGraph, WalletDetails, LineDetails, FixedFloatGraph, Explanation, FreezeList, Timeline, HorizontalTimeline, RawData, CheckProblems
lib/                types, tron (TronGrid client), ethereum (explorer client), refresh, model, layout, flows, timeline, facts, fixedfloat, bridge, explorers, explain, export, labels, known, address, evm, format, validate
data/               trace.json, snapshot.json, fixedfloat.json, bridge.json
scripts/            update, check-data
tests/              unit tests, recorded API responses, the offline mock
.github/workflows/  the checks GitHub runs on every pull request
```
