/**
 * npm run update
 *
 * Reads the watched wallets from the chain and rewrites data/snapshot.json:
 * balances, plus any movement that is not in data/trace.json yet. The wallets
 * that data/bridge.json watches on other blockchains are read in the same run.
 * Read-only on-chain. It only writes that one local file.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildBridge, totalHeld } from '../lib/bridge';
import { EthereumApi } from '../lib/ethereum';
import { formatAmount, formatTime } from '../lib/format';
import { buildView } from '../lib/model';
import { ENERGY_MAX_LOOKUPS, refreshBridge, refreshTrace } from '../lib/refresh';
import { TronGrid } from '../lib/tron';
import type { BridgeData, Snapshot, Trace } from '../lib/types';
import { validateBridge, validateTrace } from '../lib/validate';

try {
  process.loadEnvFile(resolve('.env.local'));
} catch {
  // No .env.local: the public endpoint works without a key.
}

async function main() {
  const snapshotPath = resolve('data/snapshot.json');
  const trace = JSON.parse(readFileSync(resolve('data/trace.json'), 'utf8')) as Trace;
  const previous = JSON.parse(readFileSync(snapshotPath, 'utf8')) as Snapshot;
  const bridge = JSON.parse(readFileSync(resolve('data/bridge.json'), 'utf8')) as BridgeData;

  const problems = validateTrace(trace);
  if (problems.length) {
    throw new Error(`data/trace.json has ${problems.length} problem(s):\n- ${problems.join('\n- ')}`);
  }
  const bridgeProblems = validateBridge(bridge, trace);
  if (bridgeProblems.length) {
    throw new Error(`data/bridge.json has ${bridgeProblems.length} problem(s):\n- ${bridgeProblems.join('\n- ')}`);
  }

  const watched = trace.wallets.filter((wallet) => wallet.watch).length;
  console.log(`Checking ${watched} watched wallets on TRON…`);
  const reader = new TronGrid();
  if (!reader.usesKey) console.log('No TRONGRID_API_KEY set: TronGrid may limit requests. See the README.');
  else if (!reader.keyLooksRight) console.log('TRONGRID_API_KEY is set, but it is not shaped like a TronGrid key. Check the value in .env.local.');
  // Two requests for each wallet. For a wallet that lends energy, one more for its delegations and one for each wallet looked into.
  const lenders = trace.wallets.filter((wallet) => wallet.watch && wallet.lendsEnergy).length;
  const requests = watched * 2 + (lenders ? lenders + ENERGY_MAX_LOOKUPS : 0);
  console.log(`About one request a second, so this takes around ${Math.ceil((requests * reader.stats.intervalMs) / 1000)} seconds${lenders ? ' at most' : ''}.`);
  const [onTron, elsewhere] = await Promise.all([refreshTrace(trace, previous, reader), refreshBridge(bridge, previous, { ethereum: new EthereumApi() })]);
  const snapshot = { ...onTron, elsewhere, usingApiKey: reader.usesKey, keyLooksRight: reader.keyLooksRight };
  writeFileSync(snapshotPath, `${JSON.stringify(snapshot, null, 2)}\n`);

  const view = buildView(trace, snapshot);
  const bridged = buildBridge(view, bridge, snapshot);
  console.log(`\nChecked ${formatTime(snapshot.checkedAt)}`);
  for (const wallet of view.holders) {
    const amount = formatAmount(wallet.balance!.usdt, 'full').padStart(18);
    const stale = wallet.balance!.asOf ? ` (not re-read, figure from ${formatTime(wallet.balance!.asOf)})` : '';
    console.log(`  ${wallet.address}  ${amount} USDT  ${wallet.label}${wallet.uncertain ? ' (owner uncertain)' : ''}${stale}`);
  }
  console.log(`  Total in the group's wallets on TRON: ${formatAmount(view.groupTotal, 'full')} USDT`);
  if (bridged.watched > 0) {
    for (const wallet of bridged.holders) {
      const stale = wallet.balance!.asOf ? ` (not re-read, figure from ${formatTime(wallet.balance!.asOf)})` : '';
      console.log(`  ${wallet.address}  ${formatAmount(wallet.balance!.usdt, 'full').padStart(18)} USDT  ${wallet.label}, on ${wallet.network}${stale}`);
    }
    console.log(`  Total on ${bridged.networks.join(' and ')}: ${formatAmount(bridged.heldTotal, 'full')} USDT`);
    console.log(`  All together: ${formatAmount(totalHeld(view, bridged), 'full')} USDT`);
  }

  if (view.discovered.length) {
    console.log(`\n${view.discovered.length} movement(s) not in data/trace.json:`);
    for (const transfer of view.discovered) {
      const amount = `${formatAmount(transfer.amount, 'full')} ${transfer.token}`;
      console.log(`  ${formatTime(transfer.time)}  ${amount}  ${transfer.from} -> ${transfer.to}  ${transfer.tag}  ${transfer.hash ?? ''}`);
    }
    console.log('Review them, then add the wallets and transfers you want to keep to data/trace.json.');
  } else {
    console.log('\nNo movements beyond the saved trace.');
  }

  const { notes, ...stats } = reader.stats;
  console.log(`\n${stats.requests} requests sent, ${stats.answered} answered, ${stats.limited} limited, ${stats.notSent} not sent.`);
  for (const note of notes) console.error(note);
  for (const error of snapshot.errors) {
    // A cap is the check keeping itself small, not a read that failed.
    if (error.kind === 'cap') console.log(`\n${view.wallets.get(error.address)?.label ?? 'Wallet'} ${error.address}: ${error.message}`);
    else console.error(`Could not read ${error.what ?? 'wallet'} of ${error.address}: ${error.message}`);
  }
  if (bridged.discovered.length) {
    console.log(`\n${bridged.discovered.length} movement(s) on other blockchains not in data/bridge.json:`);
    for (const move of bridged.discovered) console.log(`  ${formatTime(move.time)}  ${formatAmount(move.amount, 'full')} USDT  ${move.from} -> ${move.to}  ${move.network}  ${move.hash}`);
    console.log('Review them, then add the ones you want to keep under "moves" in data/bridge.json.');
  }
  for (const error of elsewhere.errors) console.error(`Could not read ${error.what ?? 'wallet'} of ${error.address} on ${error.network}: ${error.message}`);
  if (snapshot.errors.some((error) => error.kind !== 'cap') || elsewhere.errors.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
