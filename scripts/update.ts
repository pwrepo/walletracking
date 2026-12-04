/**
 * npm run update
 *
 * Reads the watched wallets from the chain and rewrites data/snapshot.json:
 * balances, plus any movement that is not in data/trace.json yet.
 * Read-only on-chain. It only writes that one local file.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { formatAmount, formatTime } from '../lib/format';
import { buildView } from '../lib/model';
import { refreshTrace } from '../lib/refresh';
import { TronGrid } from '../lib/tron';
import type { Snapshot, Trace } from '../lib/types';
import { validateTrace } from '../lib/validate';

try {
  process.loadEnvFile(resolve('.env.local'));
} catch {
  // No .env.local: the public endpoint works without a key.
}

async function main() {
  const snapshotPath = resolve('data/snapshot.json');
  const trace = JSON.parse(readFileSync(resolve('data/trace.json'), 'utf8')) as Trace;
  const previous = JSON.parse(readFileSync(snapshotPath, 'utf8')) as Snapshot;

  const problems = validateTrace(trace);
  if (problems.length) {
    throw new Error(`data/trace.json has ${problems.length} problem(s):\n- ${problems.join('\n- ')}`);
  }

  const watched = trace.wallets.filter((wallet) => wallet.watch).length;
  console.log(`Checking ${watched} watched wallets on TRON…`);
  const reader = new TronGrid();
  if (!reader.usesKey) console.log('No TRONGRID_API_KEY set: TronGrid may limit requests. See the README.');
  else if (!reader.keyLooksRight) console.log('TRONGRID_API_KEY is set, but it is not shaped like a TronGrid key. Check the value in .env.local.');
  console.log(`About one request a second, so this takes around ${Math.ceil((watched * 2 * reader.stats.intervalMs) / 1000)} seconds.`);
  const snapshot = { ...(await refreshTrace(trace, previous, reader)), usingApiKey: reader.usesKey, keyLooksRight: reader.keyLooksRight };
  writeFileSync(snapshotPath, `${JSON.stringify(snapshot, null, 2)}\n`);

  const view = buildView(trace, snapshot);
  console.log(`\nChecked ${formatTime(snapshot.checkedAt)}`);
  for (const wallet of view.holders) {
    const amount = formatAmount(wallet.balance!.usdt, 'full').padStart(18);
    const stale = wallet.balance!.asOf ? ` (not re-read, figure from ${formatTime(wallet.balance!.asOf)})` : '';
    console.log(`  ${wallet.address}  ${amount} USDT  ${wallet.label}${wallet.uncertain ? ' (owner uncertain)' : ''}${stale}`);
  }
  console.log(`  Total in the group's wallets: ${formatAmount(view.groupTotal, 'full')} USDT`);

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
  for (const error of snapshot.errors) console.error(`Could not read ${error.what ?? 'wallet'} of ${error.address}: ${error.message}`);
  if (snapshot.errors.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
