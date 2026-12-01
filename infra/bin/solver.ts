import { App } from 'aws-cdk-lib';
import { SolverStack } from '../lib/solver-stack.ts';

const app = new App();
const ctx = (k: string) => app.node.tryGetContext(k);
/** A number from cdk.json or `-c key=value` (which arrives as a string); `fallback` when it is missing. */
const num = (k: string, fallback: number) => {
  const v = ctx(k);
  if (v === undefined || v === '') return fallback;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new Error(`-c ${k} must be a number, not ${JSON.stringify(v)}`);
  return n;
};
/** Site origins: an array in cdk.json; on the command line a JSON array or a comma-separated list. */
const origins = (v: unknown): string[] => {
  if (Array.isArray(v)) return v.map(String);
  const s = String(v ?? '').trim();
  if (!s) return [];
  if (s.startsWith('[')) return (JSON.parse(s) as unknown[]).map(String);
  return s.split(',').map(x => x.trim()).filter(Boolean);
};
new SolverStack(app, 'BattleReviewSolver', {
  // Deploy into the account and region your AWS CLI profile points at (same region as the Amplify app is simplest).
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: process.env.CDK_DEFAULT_REGION },
  siteOrigins: origins(ctx('siteOrigins')),
  budgetEmail: ctx('budgetEmail'),
  monthlyBudgetUsd: num('monthlyBudgetUsd', 20),
  maxConcurrency: num('maxConcurrency', 0),
  training: ctx('training') === 'true' || ctx('training') === true,
  trainingMaxCpuVcpus: num('trainingMaxCpuVcpus', 64),
  trainingMaxGpuVcpus: num('trainingMaxGpuVcpus', 8),
});
