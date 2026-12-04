/** npm run check-data: validates data/trace.json (address checksums, links between rows, amounts). */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Trace } from '../lib/types';
import { validateTrace } from '../lib/validate';

const trace = JSON.parse(readFileSync(resolve('data/trace.json'), 'utf8')) as Trace;
const problems = validateTrace(trace);
if (problems.length) {
  console.error(`${problems.length} problem(s) in data/trace.json:\n- ${problems.join('\n- ')}`);
  process.exit(1);
}
console.log(`data/trace.json is consistent: ${trace.wallets.length} wallets, ${trace.transfers.length} transfers.`);
