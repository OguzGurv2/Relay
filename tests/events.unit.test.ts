import { TransactionCanceledException } from "@aws-sdk/client-dynamodb";
import type { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { describe, expect, it, vi } from "vitest";
import { decodeNotification, olderSequencer } from "../src/events";
import { createBatchHandler } from "../src/processing";
import { DynamoRepository } from "../src/repositories/dynamodb";
import { MemoryRepository } from "../src/repositories/memory";
import fixture from "./fixtures/processor.json";

const [message] = fixture.Records;

describe("S3 notification parsing", () => {
  it("normalizes URL-encoded metadata and stable IDs across duplicate records", () => {
    const envelope = JSON.parse(message.body);
    envelope.Records[0].s3.object.sequencer = "1000";
    const decoded = decodeNotification(message.body);
    expect(decoded).toEqual(decodeNotification(JSON.stringify(envelope)));
    expect(decoded).toMatchObject([{ media: { key: "uploads/field notes.JPG", extension: "jpg", mediaType: "image" } }]);
  });

  it("rejects invalid envelopes and invalid record fields independently", () => {
    expect(decodeNotification("{bad")).toMatchObject([{ invalid: { reason: "Expected a JSON notification object" } }]);
    const envelope = JSON.parse(message.body);
    envelope.Records = [envelope.Records[0], { eventVersion: "3.0" }];
    expect(decodeNotification(JSON.stringify(envelope))).toMatchObject([
      { media: { mediaType: "image" } }, { invalid: { reason: "Expected a supported S3 ObjectCreated notification" } },
    ]);
  });

  it("recognizes the S3 destination test event", () => {
    expect(decodeNotification('{"Service":"Amazon S3","Event":"s3:TestEvent"}')).toEqual([]);
  });

  it("compares normalized hexadecimal sequencers by numeric value", () => {
    expect(olderSequencer("FF", "100")).toBe(true);
    expect(olderSequencer("100", "FF")).toBe(false);
    expect(olderSequencer("FE", "FF")).toBe(true);
  });
});

describe("DynamoDB transaction contract", () => {
  it("reads the asset and ledger together to avoid a torn snapshot", async () => {
    const send = vi.fn().mockResolvedValue({ Responses: [
      { Item: { value: { revision: 1 } } },
      { Item: { value: { outcome: "ready" } } },
    ] });
    const repository = new DynamoRepository("RelayState", { send } as unknown as DynamoDBDocumentClient);
    await expect(repository.snapshot("asset", "event")).resolves.toEqual({
      asset: { revision: 1 }, event: { outcome: "ready" },
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0].input.TransactItems).toEqual([
      { Get: { TableName: "RelayState", Key: { pk: "ASSET#asset", sk: "META" } } },
      { Get: { TableName: "RelayState", Key: { pk: "ASSET#asset", sk: "EVENT#event" } } },
    ]);
  });

  it("publishes the ledger, history, and conditional asset marker in one transaction", async () => {
    const memory = new MemoryRepository();
    const capture = vi.spyOn(memory, "commit");
    await createBatchHandler(memory, "process", { log: () => {} })(fixture);
    const [first] = capture.mock.calls;
    const send = vi.fn().mockResolvedValue({});
    const repository = new DynamoRepository("RelayState", { send } as unknown as DynamoDBDocumentClient);
    await expect(repository.commit(first[0])).resolves.toBe(true);
    expect(send.mock.calls[0][0].input.TransactItems.map((item: { Put: { Item: { sk: string } } }) => item.Put.Item.sk)).toEqual([
      "META", expect.stringMatching(/^EVENT#/), "HISTORY#0000000000000001#0", "HISTORY#0000000000000001#1",
    ]);
    expect(send.mock.calls[0][0].input.TransactItems[0].Put.ConditionExpression).toBe("attribute_not_exists(pk)");
    await repository.commit({ ...first[0], expectedRevision: 1 });
    expect(send.mock.calls[1][0].input.TransactItems[0].Put).toMatchObject({
      ConditionExpression: "revision = :expected", ExpressionAttributeValues: { ":expected": 1 },
    });
    send.mockRejectedValueOnce(new TransactionCanceledException({
      $metadata: {}, message: "Version conflict", CancellationReasons: [{ Code: "ConditionalCheckFailed" }],
    }));
    await expect(repository.commit(first[0])).resolves.toBe(false);
  });
});
