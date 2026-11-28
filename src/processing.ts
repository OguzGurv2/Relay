import type { SQSBatchResponse, SQSEvent, SQSRecord } from "aws-lambda";
import { logJson, now, type Asset, type HistoryEntry, type Log, type MediaEvent, type Outcome, type Repository } from "./domain";
import { decodeNotification, olderSequencer, stableId } from "./events";

interface Options {
  clock?: () => string;
  log?: Log;
  shouldFail?: (event: MediaEvent, record: SQSRecord) => boolean;
  isReplay?: (record: SQSRecord) => boolean;
}

type Mode = "process" | "inspect";

async function transition(
  repository: Repository,
  media: MediaEvent,
  record: SQSRecord,
  mode: Mode,
  options: Options,
  at: string,
): Promise<Outcome | "duplicate"> {
  const delivery = `${record.messageId}:${record.attributes.ApproximateReceiveCount}`;
  for (let check = 0; check < 4; check += 1) {
    const { asset, event } = await repository.snapshot(media.assetId, media.id);
    if (event?.outcome === "ready" || event?.outcome === "superseded" ||
        (event?.outcome === "failed" && (mode === "inspect" || !options.isReplay?.(record)))) {
      return "duplicate";
    }
    if (mode === "process" && event?.delivery === delivery) {
      return event.outcome;
    }

    const isOlder = !!asset && olderSequencer(media.sequencer, asset.sequencer);
    const outcome: Outcome = isOlder ? "superseded" : mode === "inspect" ? "failed"
      : options.shouldFail?.(media, record) ? "retrying" : "ready";
    const attempt = mode === "inspect" ? (event?.attempt ?? 1) : (event?.attempt ?? 0) + 1;
    const revision = (asset?.revision ?? 0) + 1;
    const { assetId, id: eventId, ...metadata } = media;
    const next: Asset = outcome === "superseded" && asset
      ? { ...asset, revision }
      : { ...metadata, id: assetId, eventId, status: outcome === "superseded" ? "ready" : outcome,
          updatedAt: at, revision };
    const base = { assetId, eventId, attempt, at, correlationId: record.messageId };
    const history: HistoryEntry[] = [];
    if (mode === "process" && outcome !== "superseded") {
      history.push({ ...base, state: "processing", ...(options.isReplay?.(record) && { reason: "Local replay" }) });
    }
    const reason = outcome === "superseded" ? "Newer S3 sequencer is already recorded"
      : outcome === "retrying" ? "Synthetic transient processing failure"
      : outcome === "failed" ? "Queue delivery attempts exhausted" : undefined;
    history.push({ ...base, state: outcome, ...(reason && { reason }) });

    if (await repository.commit({
      expectedRevision: asset?.revision ?? 0,
      asset: next,
      event: { eventId, outcome, attempt, delivery },
      history,
    })) {
      return outcome;
    }
  }
  throw new Error("Asset revision changed during processing");
}

export function createBatchHandler(repository: Repository, mode: Mode, options: Options = {}) {
  const log = options.log ?? logJson;
  const clock = options.clock ?? now;

  async function handleRecord(record: SQSRecord) {
    const names = { correlationId: record.messageId, receiveCount: record.attributes.ApproximateReceiveCount, mode };
    let retry = false;
    for (const notification of decodeNotification(record.body)) {
      const at = clock();
      const eventId = "media" in notification ? notification.media.id : notification.invalid.id;
      try {
        if ("invalid" in notification) {
          await repository.diagnose({
            id: eventId, eventId, classification: "validation", reason: notification.invalid.reason,
            correlationId: record.messageId, at,
          });
          log({ ...names, eventId, result: "rejected", reason: notification.invalid.reason });
          continue;
        }

        if (mode === "inspect") {
          await repository.diagnose({
            id: stableId("dlq", eventId, record.messageId), eventId, classification: "retry_exhausted",
            reason: "Valid notification recovered from dead-letter queue",
            correlationId: record.messageId, at,
          });
        }
        const result = await transition(repository, notification.media, record, mode, options, at);
        retry ||= result === "retrying";
        log({ ...names, eventId, assetId: notification.media.assetId, result });
      } catch (error) {
        retry = true;
        log({ ...names, eventId, result: "delivery_failed", error: error instanceof Error ? error.name : "UnknownError" });
      }
    }
    return retry ? { itemIdentifier: record.messageId } : undefined;
  }

  return async (event: SQSEvent): Promise<SQSBatchResponse> => {
    const failures = await Promise.all(event.Records.map(async (record) => {
      try {
        return await handleRecord(record);
      } catch (error) {
        log({ correlationId: record.messageId, mode, result: "delivery_failed",
          error: error instanceof Error ? error.name : "UnknownError" });
        return { itemIdentifier: record.messageId };
      }
    }));
    return { batchItemFailures: failures.filter((failure) => failure !== undefined) };
  };
}
