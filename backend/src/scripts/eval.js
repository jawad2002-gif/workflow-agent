// npm run eval   -> runs the evaluation cases and prints a report. Exit code 1 if the score is too low.
import { runEvaluation } from '../evals/runner.js';
import { MIN_SCORE } from '../evals/cases.js';
import { pool } from '../db/pool.js';

const report = await runEvaluation({
  onCase: (r) => console.log(`${r.passed ? 'PASS' : 'FAIL'}  ${r.id.padEnd(34)} ${String(r.durationMs).padStart(5)} ms`),
});
console.log(`\nProvider: ${report.provider}`);
for (const [cat, b] of Object.entries(report.byCategory)) console.log(`  ${cat.padEnd(12)} ${b.passed}/${b.total}`);
console.log(`\nScore: ${report.passed}/${report.total} (${Math.round(report.score * 100)}%), needed ${Math.round(MIN_SCORE * 100)}%`);
for (const r of report.results.filter((x) => !x.passed)) {
  console.log(`\nFAILED ${r.id}: "${r.prompt}"`);
  for (const c of r.checks.filter((k) => !k.ok)) console.log(`  - ${c.name}${c.detail ? ` (${c.detail})` : ''}`);
}
await pool.end();
process.exit(report.score >= MIN_SCORE ? 0 : 1);