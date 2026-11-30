import type { APIGatewayProxyEventV2, SQSRecord } from "aws-lambda";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { decodeNotification } from "../src/events";
import { createApiHandler, handler as readLambda } from "../src/handlers/api";
import { handler as failedLambda } from "../src/handlers/failed";
import { handler as processLambda } from "../src/handlers/processor";
import { LocalQueue } from "../src/local/queue";
import { createBatchHandler } from "../src/processing";
import { MemoryRepository } from "../src/repositories/memory";
import apiFixture from "./fixtures/api.json";
import failedFixture from "./fixtures/failed.json";
import processorFixture from "./fixtures/processor.json";

const [image] = processorFixture.Records;
const log = () => {};
const clock = () => "2026-02-04T09:00:01.000Z";
const api = (queryStringParameters: APIGatewayProxyEventV2["queryStringParameters"] = {}) => ({ ...apiFixture, queryStringParameters });

function delivery(messageId: string, key = "uploads%2Ffield+notes.JPG", sequencer = "1000"): SQSRecord {
  const envelope = JSON.parse(image.body);
  Object.assign(envelope.Records[0].s3.object, { key, sequencer });
  return { ...image, messageId, body: JSON.stringify(envelope) };
}

function assetId(record: SQSRecord) {
  const [event] = decodeNotification(record.body);
  if (!("media" in event)) {
    throw new Error("Expected a valid fixture");
  }
  return event.media.assetId;
}

function body(response: { body?: string }) {
  return JSON.parse(response.body ?? "null");
}

describe("Relay Lambda entrypoints and in-process persistence", () => {
  let store: MemoryRepository;
  beforeEach(() => { store = new MemoryRepository(); });

  it("invokes the Lambda exports with SQS and HTTP API fixtures", async () => {
    expect(await processLambda(processorFixture)).toEqual({ batchItemFailures: [] });
    expect(await failedLambda(failedFixture)).toEqual({ batchItemFailures: [] });
    const response = await readLambda(apiFixture);
    expect(response.statusCode).toBe(200);
    expect(body(response).items).toMatchObject([{ status: "ready", key: "uploads/field notes.JPG" }]);
  });

  it("commits concurrent duplicate notifications only once", async () => {
    const handler = createBatchHandler(store, "process", { log, clock });
    const responses = await Promise.all([handler({ Records: [image] }), handler({ Records: [delivery("copy")] })]);
    expect(responses).toEqual([{ batchItemFailures: [] }, { batchItemFailures: [] }]);
    expect((await store.history(assetId(image), 20)).items.map((entry) => entry.state)).toEqual(["processing", "ready"]);
  });

  it("audits malformed and unsupported assets without retrying or creating assets", async () => {
    const handler = createBatchHandler(store, "process", { log, clock });
    expect(await handler({ Records: [{ ...image, body: "bad", messageId: "bad" }, delivery("archive", "uploads%2Farchive.zip")] }))
      .toEqual({ batchItemFailures: [] });
    expect((await store.listAssets({}, 20)).items).toHaveLength(0);
    expect(store.getDiagnostics()).toMatchObject([{ classification: "validation" }, { classification: "validation" }]);
  });

  it("reports only retryable SQS message identifiers in a partial batch", async () => {
    const audio = delivery("audio", "uploads%2Fdispatch.wav");
    const handler = createBatchHandler(store, "process", { log, clock, shouldFail: (event) => event.mediaType === "audio" });
    expect(await handler({ Records: [image, audio] })).toEqual({ batchItemFailures: [{ itemIdentifier: "audio" }] });
    expect((await store.getAsset(assetId(image)))?.status).toBe("ready");
    expect((await store.getAsset(assetId(audio)))?.status).toBe("retrying");
  });

  it("can recover after a persistence error without a stale success marker", async () => {
    vi.spyOn(store, "commit").mockRejectedValueOnce(new Error("Service unavailable"));
    const handler = createBatchHandler(store, "process", { log, clock });
    expect((await handler(processorFixture)).batchItemFailures).toEqual([{ itemIdentifier: image.messageId }]);
    expect(await store.getAsset(assetId(image))).toBeUndefined();
    expect(await handler(processorFixture)).toEqual({ batchItemFailures: [] });
    expect((await store.getAsset(assetId(image)))?.status).toBe("ready");
  });

  it("keeps the latest S3 sequencer and records a delayed older event", async () => {
    const handler = createBatchHandler(store, "process", { log, clock });
    await handler({ Records: [image] });
    await handler({ Records: [delivery("late", "uploads%2Ffield+notes.JPG", "FF")] });
    expect((await store.getAsset(assetId(image)))?.sequencer).toBe("1000");
    expect((await store.history(assetId(image), 20)).items.map((entry) => entry.state)).toEqual(["processing", "ready", "superseded"]);
  });

  it("routes repeated delivery failure to the local DLQ and replays the same event ID", async () => {
    const queue = new LocalQueue(store, 2, { log, clock });
    queue.submit(image, 2);
    expect(queue.replay(image.messageId)).toBe(false);
    expect((await queue.tick()).pending).toBe(1);
    expect((await queue.tick()).deadLetters).toEqual([image.messageId]);
    expect((await store.getAsset(assetId(image)))?.status).toBe("failed");
    const handler = createBatchHandler(store, "process", { log, clock });
    await handler({ Records: [delivery("late-copy")] });
    expect((await store.getAsset(assetId(image)))?.status).toBe("failed");
    expect(queue.replay(image.messageId)).toBe(true);
    expect(await queue.tick()).toMatchObject({ pending: 0, deadLetters: [] });
    const { items } = await store.history(assetId(image), 20);
    expect(items.map((entry) => entry.state)).toEqual(["processing", "retrying", "processing", "retrying", "failed", "processing", "ready"]);
    expect(new Set(items.map((entry) => entry.eventId)).size).toBe(1);
    expect(items.at(-1)?.attempt).toBe(3);
    expect(store.getDiagnostics()).toMatchObject([{ classification: "retry_exhausted" }]);
  });

  it("paginates filtered assets and history and rejects mismatched cursors", async () => {
    const handler = createBatchHandler(store, "process", { log, clock });
    await handler({ Records: [image, delivery("other", "uploads%2Fsecond.png"), delivery("third", "uploads%2Fclip.mp4")] });
    const read = createApiHandler(store, log);
    const first = body(await read(api({ mediaType: "image", status: "ready", limit: "1" })));
    const second = body(await read(api({ mediaType: "image", status: "ready", limit: "1", cursor: first.nextCursor })));
    expect(first.items).toHaveLength(1);
    expect(second.items).toHaveLength(1);
    expect(second.items[0].id).not.toBe(first.items[0].id);
    expect(second.nextCursor).toBeNull();
    expect((await read(api({ mediaType: "video", cursor: first.nextCursor }))).statusCode).toBe(400);
    const historyRequest = { ...api({ limit: "1" }), routeKey: "GET /assets/{assetId}/history", pathParameters: { assetId: assetId(image) } };
    const history = body(await read(historyRequest));
    expect(history.items).toMatchObject([{ state: "processing" }]);
    expect(body(await read({ ...historyRequest, queryStringParameters: { cursor: history.nextCursor } })).items).toMatchObject([{ state: "ready" }]);
  });

  it("returns structured HTTP error responses with request correlation", async () => {
    const read = createApiHandler(store, log);
    const invalid = await read(api({ limit: "200" }));
    expect(invalid.statusCode).toBe(400);
    expect(invalid.headers).toMatchObject({ "x-request-id": apiFixture.requestContext.requestId });
    expect(body(invalid)).toMatchObject({ error: { code: "INVALID_REQUEST" }, requestId: apiFixture.requestContext.requestId });
    const missing = await read({ ...api(), routeKey: "GET /assets/{assetId}", pathParameters: { assetId: assetId(image) } });
    expect(missing.statusCode).toBe(404);
    expect(body(missing)).toMatchObject({ error: { code: "ASSET_NOT_FOUND" } });
  });
});
