// The learned solver's AWS resources (docs/solver-aws.md):
// - an S3 bucket for models, datasets, checkpoints and replays;
// - the inference Lambda (solver/serve/handler.py) behind a Function URL, CORS limited to the site, concurrency capped;
// - optional, with -c training=true: AWS Batch on Spot for stages 2-3, for when the Mac they normally train on isn't
//   enough. A CPU queue for self-play workers and a GPU queue for the learner, both scaling to 0 vCPUs (no cost) when
//   idle, and an ECR repository for the training image;
// - with -c budgetEmail=..., a monthly AWS Budget that emails at 80 % (forecast) and 100 % (actual).
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CfnOutput, Duration, RemovalPolicy, Size, Stack, type StackProps } from 'aws-cdk-lib';
import * as batch from 'aws-cdk-lib/aws-batch';
import * as budgets from 'aws-cdk-lib/aws-budgets';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as ecr from 'aws-cdk-lib/aws-ecr';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import type { Construct } from 'constructs';

const here = path.dirname(fileURLToPath(import.meta.url));

export interface SolverProps extends StackProps {
  siteOrigins: string[];
  budgetEmail?: string;
  monthlyBudgetUsd: number;
  maxConcurrency: number;
  training: boolean;
  trainingMaxCpuVcpus: number;
  trainingMaxGpuVcpus: number;
}

export class SolverStack extends Stack {
  constructor(scope: Construct, id: string, props: SolverProps) {
    super(scope, id, props);

    const bucket = new s3.Bucket(this, 'Bucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      versioned: true,
      // Checkpoints and replays pile up during self-play; old ones expire, models and datasets stay.
      lifecycleRules: [
        { prefix: 'checkpoints/', expiration: Duration.days(60), noncurrentVersionExpiration: Duration.days(7) },
        { prefix: 'replays/', expiration: Duration.days(30), noncurrentVersionExpiration: Duration.days(7) },
        { noncurrentVersionExpiration: Duration.days(90) },
      ],
      removalPolicy: RemovalPolicy.RETAIN,
    });

    // ---- Inference ----
    const fn = new lambda.Function(this, 'Inference', {
      runtime: lambda.Runtime.PYTHON_3_12,
      architecture: lambda.Architecture.ARM_64,
      handler: 'handler.handler',
      code: lambda.Code.fromAsset(path.join(here, '../../solver/serve')),
      memorySize: 256,
      timeout: Duration.seconds(5),
      // A hard cap on copies running at once, so a flood of requests can't run up the bill. AWS only allows a
      // reservation that leaves 100 unreserved, and new accounts often have a limit of 10 in all, so it is off (0)
      // by default: until the quota is raised, the account's own small limit and the budget alarm cap the cost.
      reservedConcurrentExecutions: props.maxConcurrency > 0 ? props.maxConcurrency : undefined,
      environment: { SOLVER_BUCKET: bucket.bucketName },
      logGroup: new logs.LogGroup(this, 'InferenceLogs', { retention: logs.RetentionDays.ONE_MONTH, removalPolicy: RemovalPolicy.DESTROY }),
    });
    bucket.grantRead(fn, 'models/*');

    const url = fn.addFunctionUrl({
      authType: lambda.FunctionUrlAuthType.NONE,
      cors: {
        allowedOrigins: props.siteOrigins,
        allowedMethods: [lambda.HttpMethod.GET, lambda.HttpMethod.POST],
        allowedHeaders: ['content-type'],
        maxAge: Duration.hours(1),
      },
    });

    new CfnOutput(this, 'SolverUrl', { value: url.url, description: 'VITE_SOLVER_URL for Amplify and .env.local' });
    new CfnOutput(this, 'SolverBucket', { value: bucket.bucketName });

    // ---- Training on AWS (optional; stages 2-3 normally train on a Mac), off until asked for ----
    if (props.training) this.training(bucket, props);

    // ---- Budget ----
    if (props.budgetEmail) {
      const subscribers = [{ subscriptionType: 'EMAIL', address: props.budgetEmail }];
      new budgets.CfnBudget(this, 'MonthlyBudget', {
        budget: { budgetType: 'COST', timeUnit: 'MONTHLY', budgetLimit: { amount: props.monthlyBudgetUsd, unit: 'USD' } },
        notificationsWithSubscribers: [
          { notification: { notificationType: 'FORECASTED', comparisonOperator: 'GREATER_THAN', threshold: 80, thresholdType: 'PERCENTAGE' }, subscribers },
          { notification: { notificationType: 'ACTUAL', comparisonOperator: 'GREATER_THAN', threshold: 100, thresholdType: 'PERCENTAGE' }, subscribers },
        ],
      });
    }
  }

  private training(bucket: s3.Bucket, props: SolverProps) {
    // Public subnets only: no NAT gateway, which would cost ~$32 a month even while nothing trains.
    const vpc = new ec2.Vpc(this, 'TrainingVpc', {
      maxAzs: 2,
      natGateways: 0,
      subnetConfiguration: [{ name: 'public', subnetType: ec2.SubnetType.PUBLIC }],
    });
    vpc.addGatewayEndpoint('S3Endpoint', { service: ec2.GatewayVpcEndpointAwsService.S3 });

    const repo = new ecr.Repository(this, 'TrainingImages', {
      lifecycleRules: [{ maxImageCount: 10 }],
      removalPolicy: RemovalPolicy.RETAIN,
    });

    const subnets = { subnetType: ec2.SubnetType.PUBLIC };
    const actors = new batch.ManagedEc2EcsComputeEnvironment(this, 'ActorsSpot', {
      vpc, vpcSubnets: subnets,
      spot: true,
      allocationStrategy: batch.AllocationStrategy.SPOT_PRICE_CAPACITY_OPTIMIZED,
      instanceTypes: [ec2.InstanceType.of(ec2.InstanceClass.C7I, ec2.InstanceSize.XLARGE4), ec2.InstanceType.of(ec2.InstanceClass.C6I, ec2.InstanceSize.XLARGE4)],
      useOptimalInstanceClasses: false,
      minvCpus: 0,
      maxvCpus: props.trainingMaxCpuVcpus,
    });
    const learner = new batch.ManagedEc2EcsComputeEnvironment(this, 'LearnerSpot', {
      vpc, vpcSubnets: subnets,
      spot: true,
      allocationStrategy: batch.AllocationStrategy.SPOT_PRICE_CAPACITY_OPTIMIZED,
      instanceTypes: [ec2.InstanceType.of(ec2.InstanceClass.G6, ec2.InstanceSize.XLARGE), ec2.InstanceType.of(ec2.InstanceClass.G5, ec2.InstanceSize.XLARGE)],
      useOptimalInstanceClasses: false,
      images: [{ imageType: batch.EcsMachineImageType.ECS_AL2023_NVIDIA }],
      minvCpus: 0,
      maxvCpus: props.trainingMaxGpuVcpus,
    });
    const actorQueue = new batch.JobQueue(this, 'ActorQueue', { computeEnvironments: [{ computeEnvironment: actors, order: 1 }] });
    const learnerQueue = new batch.JobQueue(this, 'LearnerQueue', { computeEnvironments: [{ computeEnvironment: learner, order: 1 }] });

    const jobRole = new iam.Role(this, 'TrainingJobRole', { assumedBy: new iam.ServicePrincipal('ecs-tasks.amazonaws.com') });
    bucket.grantReadWrite(jobRole);
    // One image for both jobs (solver/train): `actor` plays self-play games, `learner` trains on their replays.
    // Push it to TrainingRepo with the tag `latest` before submitting jobs. The actor and learner modules come with
    // stage 2 (docs/solver-aws.md); solver/train/env.py and league.py are what they build on.
    const image = ecs.ContainerImage.fromEcrRepository(repo, 'latest');
    const job = (name: string, command: string[], cpu: number, memGiB: number, gpu?: number) => new batch.EcsJobDefinition(this, `${name}Job`, {
      container: new batch.EcsEc2ContainerDefinition(this, `${name}Container`, {
        image, command, cpu, memory: Size.gibibytes(memGiB), gpu, jobRole,
        environment: { SOLVER_BUCKET: bucket.bucketName },
      }),
      // Spot can take an instance back: retry the job on a new one rather than lose the run.
      retryAttempts: 3,
      timeout: Duration.hours(24),
    });
    const actorJob = job('Actor', ['python', '-m', 'actor'], 4, 7);
    const learnerJob = job('Learner', ['python', '-m', 'learner'], 4, 12, 1);

    new CfnOutput(this, 'ActorQueueName', { value: actorQueue.jobQueueName });
    new CfnOutput(this, 'LearnerQueueName', { value: learnerQueue.jobQueueName });
    new CfnOutput(this, 'ActorJobDefinition', { value: actorJob.jobDefinitionName });
    new CfnOutput(this, 'LearnerJobDefinition', { value: learnerJob.jobDefinitionName });
    new CfnOutput(this, 'TrainingRepo', { value: repo.repositoryUri });
  }
}

