import { App } from 'aws-cdk-lib';
import { SolverStack } from '../lib/solver-stack.ts';

const app = new App();
const ctx = (k: string) => app.node.tryGetContext(k);
new SolverStack(app, 'BattleReviewSolver', {
  // Deploy into the account and region your AWS CLI profile points at (same region as the Amplify app is simplest).
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: process.env.CDK_DEFAULT_REGION },
  siteOrigins: ctx('siteOrigins'),
  budgetEmail: ctx('budgetEmail'),
  monthlyBudgetUsd: Number(ctx('monthlyBudgetUsd')),
  maxConcurrency: Number(ctx('maxConcurrency')),
  training: ctx('training') === 'true' || ctx('training') === true,
  trainingMaxCpuVcpus: Number(ctx('trainingMaxCpuVcpus')),
  trainingMaxGpuVcpus: Number(ctx('trainingMaxGpuVcpus')),
});
