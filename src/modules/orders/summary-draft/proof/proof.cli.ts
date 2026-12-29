import 'reflect-metadata';
import 'dotenv/config';
import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ConfigService } from '@nestjs/config';
import type { Env } from '../../../../config/env';
import { DRAFT_RULES, DRAFT_SCHEMA } from '../draft-prompt';
import { ClaudeSummaryWriter, DRAFT_MODEL } from '../summary-writer';
import { PROOF_CASES } from './cases';
import { prepareCase, runProof, toCsv } from './run-proof';

/**
 * Runs the 20 made-up cases and writes a CSV for a person to judge.
 *   npm run proof:summary-draft                     checks the cases, sends nothing
 *   npm run proof:summary-draft -- --paid out.csv   makes 20 paid calls
 * It uses no database, and the key only from ANTHROPIC_API_KEY.
 */
const USD_PER_TOKEN = { input: 4 / 1_000_000, output: 20 / 1_000_000 };
/** A guess at what one draft writes, thinking included. The limit in the request is 8000. */
const OUTPUT_GUESS = 1500;

async function main() {
  const args = process.argv.slice(2);
  const isPaid = args.includes('--paid');
  const file = resolve(
    args.find((a) => !a.startsWith('--')) ?? 'summary-draft-proof.csv',
  );
  const fixed = DRAFT_RULES.length + JSON.stringify(DRAFT_SCHEMA).length;
  const characters = PROOF_CASES.map(
    (c) => fixed + JSON.stringify(prepareCase(c)).length,
  ).reduce((a, b) => a + b, 0);
  const input = Math.ceil(characters / 3);
  const cost =
    input * USD_PER_TOKEN.input +
    PROOF_CASES.length * OUTPUT_GUESS * USD_PER_TOKEN.output;
  console.log(
    `${PROOF_CASES.length} cases are ready for ${DRAFT_MODEL}: about ${input} tokens in, and about $${cost.toFixed(2)} in all.`,
  );
  if (!isPaid) {
    console.log('Nothing was sent. Add --paid to make the paid calls.');
    return;
  }
  const writer = new ClaudeSummaryWriter({
    get: (key: string) => process.env[key]?.trim(),
  } as unknown as ConfigService<Env, true>);
  if (!writer.enabled) throw new Error('ANTHROPIC_API_KEY is not set.');
  if (existsSync(file))
    throw new Error(`${file} exists. Give another name, so no notes are lost.`);
  const rows = await runProof(PROOF_CASES, (f) => writer.write(f));
  writeFileSync(file, toCsv(rows), { flag: 'wx' });
  console.log(`Written: ${file}`);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : 'The run failed.');
  process.exit(1);
});
