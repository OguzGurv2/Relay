# Relay

Relay is a TypeScript media-ingestion pipeline for synthetic image, audio, and video metadata. It runs AWS-shaped events through three Lambda handlers locally and includes an independent, browser-only failure simulator.

## Architecture

~~~mermaid
flowchart LR
  S3["S3 · private media bucket"] -->|"ObjectCreated"| Q["SQS · processing queue"]
  Q -->|"SQS batch"| P["Lambda · processor"]
  P -->|"conditional transaction"| D["DynamoDB · metadata and history"]
  Q -->|"redrive after repeated failures"| DLQ["SQS · dead-letter queue"]
  DLQ -.->|"explicit inspection"| F["Lambda · failed-event inspector"]
  F -->|"failure record"| D
  A["API Gateway · HTTP API"] --> R["Lambda · asset API"]
  R -->|"asset and history reads"| D
~~~

S3 publishes object-created notifications to the standard SQS queue. The processor validates each notification, normalizes an asset, and writes metadata and processing history. API Gateway exposes the asset API. The failed-event inspector classifies failed payloads and records the outcome. The pipeline processes object metadata, with the media bytes left in S3.

## Run locally

Use Node.js 22 and npm. The handler harness shares an in-memory repository across invocations and uses checked-in AWS event fixtures.

~~~sh
npm ci
npm run local:run
npm run demo:dev
~~~

On Windows PowerShell, use `npm.cmd` in place of `npm` if execution policy blocks `npm.ps1`.

The browser dashboard can submit image, audio, and video events and exercise duplicate delivery, transient failure, malformed input, and dead-letter replay. Inspect the event log and asset history as you step through the queue. The state lives in browser storage. The queue depth, delivery attempts, and infrastructure diagram depict the simulator.

### Invoke the Lambda bundles with SAM

Install [AWS SAM CLI](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html) and start Docker Desktop or Docker Engine. Docker may download the Lambda runtime image on the first invocation.

~~~sh
npm run sam:validate
npm run sam:build
sam local invoke MediaProcessorFunction --event tests/fixtures/processor.json --env-vars tests/fixtures/local-env.json --region us-east-1
sam local invoke AssetApiFunction --event tests/fixtures/api.json --env-vars tests/fixtures/local-env.json --region us-east-1
sam local invoke FailedEventFunction --event tests/fixtures/failed.json --env-vars tests/fixtures/local-env.json --region us-east-1
~~~

The SAM template describes the AWS resources and permissions. For local invocation, an empty `TABLE_NAME` tells a function to use its in-memory repository. Separate `sam local invoke` containers have separate state. Use the shared handler harness to read assets written during a complete local queue run.

### Asset API

| Route | Result |
| --- | --- |
| `GET /assets` | Asset page. Accepts `mediaType`, `status`, `limit`, and `cursor`. |
| `GET /assets/{assetId}` | Current metadata and status as `{ asset }`. |
| `GET /assets/{assetId}/history` | History page. Accepts `limit` and `cursor`. |

Pages return `{ items, nextCursor }`. Pass the returned cursor to continue the same query. Errors use `{ error: { code, message }, requestId }`.

## Delivery and failure handling

1. Relay parses the versioned S3 notification inside each SQS message and decodes the object key.
2. An asset ID identifies a bucket and object key. An event ID identifies an individual mutation. The processor compares S3 sequencers within one object key to prevent an older notification from replacing newer metadata.
3. A transactional read loads the event record and asset revision together. A conditional write checks that revision and commits the event record, metadata, and history atomically.
4. Validation errors enter the failure record. Successful handling acknowledges the SQS message. A retryable failure returns the affected SQS message ID in `batchItemFailures`, leaving other batch entries eligible for deletion.
5. SQS makes the failed message visible for a later receive and eventually redrives it to the DLQ. The target queue redrives after five receives. The local harness uses three receives and lets an operator replay an inspected message while keeping its original event identity and history.

Application retries resolve short-lived write conflicts in the current invocation. SQS handles later message delivery after visibility expires. Delivery is at least once, and idempotency protects the persisted result. Structured logs carry message and event identifiers so a delivery can be traced across attempts.

## Verification

~~~sh
npm run lint
npm run typecheck
npm run test:unit
npm run test:integration
npm run build:lambda
npm run sam:validate
npm run demo:build
~~~

Local integration tests run the Lambda handlers with AWS-shaped events and the local repository. SAM checks the model and runs the Lambda bundles inside Docker. A deployed stack would additionally exercise AWS IAM, S3 notifications, SQS polling and redrive, and DynamoDB service behavior. The GitHub Actions workflow and GitLab CI example define build and verification jobs.

## Publish the dashboard

Build with `npm run demo:build` and preview with `npm run demo:preview`. In Vercel, select the repository root, use the Vite preset, set the build command to `npm run demo:build`, and publish `demo/dist`. The application loads with browser state and bundled assets.

## Trade-offs

The simulator uses a deterministic local clock and queue model. AWS manages visibility, backoff, concurrency, delivery, and redrive independently. The asset list uses a bounded table scan. With a sparse filter, a page can be short or empty while still returning a continuation cursor. Production access patterns and data volumes would guide secondary indexes and retention policies.

Read the [architecture decisions and interview notes](docs/architecture.md) for the design rationale.
