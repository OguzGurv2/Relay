# Architecture decisions

## 001 · Run on events

Media arrivals and read requests have bursty demand. Lambda lets those workloads scale independently and keeps deployment focused on small TypeScript handlers. The design trades process ownership for runtime limits, cold starts, and concurrency controls. The media preparation here fits within a short invocation because it operates on metadata.

## 002 · Buffer ingestion with SQS

The private bucket publishes notifications to a standard SQS queue. Buffering absorbs bursts and gives the consumer a way to batch work and retry individual messages. Standard queue delivery can repeat and arrive out of order. Relay handles both cases at the persistence boundary.

## 003 · Commit idempotency with the result

The event ID represents the S3 mutation across deliveries and replay. A transactional read pairs the ledger entry with the current asset revision. A conditional write checks that revision before replacing the snapshot and updating the event ledger. Committing event completion, metadata, and history together prevents a failed write from leaving an event falsely completed. A duplicate can arrive after a committed transaction if an invocation failed before SQS received its response.

## 004 · Preserve failure evidence

Validation errors are recorded before acknowledgment. Retryable errors return the individual SQS message ID through partial batch reporting. After the receive limit, SQS keeps the failed message in a DLQ for inspection. The local harness supports explicit replay of eligible messages. It preserves the original notification and lets the same processor apply its idempotency and ordering checks.

## 005 · Model by access pattern

The DynamoDB table uses string partition and sort keys. An asset partition groups its current metadata, event ledger, and history. Direct key reads serve the metadata route, and a query serves an asset’s history. Conditional writes serialize updates to the same asset revision. A scan keeps the filtered list simple for the portfolio dataset. At larger volumes, known access patterns would guide which indexes to add.

# Interview notes

- **Execution environments.** Lambda starts an isolated environment and may reuse it across invocations. Reuse SDK clients across invocations and keep durable state in DynamoDB. Multiple environments can process the same asset concurrently.
- **Cold starts.** Preparing an environment, loading the bundle, and evaluating module-level code add latency to an invocation. Small handlers and limited initialization help control that work.
- **Concurrency.** A concurrent batch consumes an execution slot. Increasing the number of batches can raise throughput and place more pressure on the table. Queue age, throttles, errors, and write contention inform the concurrency limit.
- **Visibility timeout.** After a receive, a queue message is invisible for a configured period. If it remains unacknowledged, it can be delivered again. Relay gives invocations and their batching window headroom within the visibility timeout. [AWS SQS event source configuration](https://docs.aws.amazon.com/lambda/latest/dg/services-sqs-configure.html)
- **At-least-once delivery.** A completed invocation and queue acknowledgment are separate operations. A redelivery is safe when the idempotency check and the durable write share a transaction. S3 sequencers order notifications for a single object key. [S3 event structure](https://docs.aws.amazon.com/AmazonS3/latest/userguide/notification-content-structure.html) · [DynamoDB transactions](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/transaction-apis.html)
