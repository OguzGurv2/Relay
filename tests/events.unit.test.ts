import { describe, expect, it } from "vitest";
import { decodeNotification, olderSequencer } from "../src/events";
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
