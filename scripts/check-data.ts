/** npm run check-data: validates data/trace.json and data/fixedfloat.json (address checksums, links between rows, amounts). */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { FixedFloatData, Trace } from '../lib/types';
import { validateFixedFloat, validateTrace } from '../lib/validate';

const trace = JSON.parse(readFileSync(resolve('data/trace.json'), 'utf8')) as Trace;
const problems = validateTrace(trace);
if (problems.length) {
  console.error(`${problems.length} problem(s) in data/trace.json:\n- ${problems.join('\n- ')}`);
  process.exit(1);
}
console.log(`data/trace.json is consistent: ${trace.wallets.length} wallets, ${trace.transfers.length} transfers.`);

const fixedFloat = JSON.parse(readFileSync(resolve('data/fixedfloat.json'), 'utf8')) as FixedFloatData;
const fixedFloatProblems = validateFixedFloat(fixedFloat, trace);
if (fixedFloatProblems.length) {
  console.error(`${fixedFloatProblems.length} problem(s) in data/fixedfloat.json:\n- ${fixedFloatProblems.join('\n- ')}`);
  process.exit(1);
}
console.log(
  `data/fixedfloat.json is consistent: ${fixedFloat.forwards.length} forwards, ${fixedFloat.records.length} records from FixedFloat, ${fixedFloat.candidates.length} candidates.`,
);
