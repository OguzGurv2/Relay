import { createHash } from "node:crypto";
import type { MediaEvent, MediaType } from "./domain";

const mediaTypes: ReadonlyMap<string, MediaType> = new Map([
  ["jpg", "image"], ["jpeg", "image"], ["png", "image"], ["webp", "image"],
  ["mp3", "audio"], ["wav", "audio"], ["flac", "audio"], ["m4a", "audio"],
  ["mp4", "video"], ["webm", "video"], ["mov", "video"],
]);

export const stableId = (...parts: unknown[]) =>
  createHash("sha256").update(JSON.stringify(parts)).digest("hex");

class ValidationError extends Error {}

export type Notification =
  | { media: MediaEvent }
  | { invalid: { id: string; reason: string } };

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ValidationError("Expected an S3 notification object");
  }
  return value as Record<string, unknown>;
}

function parseMedia(input: unknown): MediaEvent {
  const record = object(input);
  const version = typeof record.eventVersion === "string" && /^2\.(\d+)$/.exec(record.eventVersion);
  if (record.eventSource !== "aws:s3" || !version || Number(version[1]) < 1 ||
      typeof record.eventName !== "string" || !/^ObjectCreated:.+$/.test(record.eventName)) {
    throw new ValidationError("Expected a supported S3 ObjectCreated notification");
  }

  const s3 = object(record.s3);
  const bucket = object(s3.bucket).name;
  const { key: encodedKey, size, sequencer, versionId } = object(s3.object);
  if (typeof bucket !== "string" || !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket) ||
      typeof encodedKey !== "string" ||
      typeof size !== "number" || !Number.isSafeInteger(size) || size < 0 ||
      typeof sequencer !== "string" || !/^[0-9a-f]{1,128}$/i.test(sequencer) ||
      (versionId != null && (typeof versionId !== "string" || versionId.length > 1024))) {
    throw new ValidationError("Invalid S3 bucket or object metadata");
  }

  let key: string;
  try {
    key = decodeURIComponent(encodedKey.replace(/\+/g, " "));
  } catch {
    throw new ValidationError("S3 object key has invalid URL encoding");
  }
  const eventTime = record.eventTime;
  if (!key || Buffer.byteLength(key, "utf8") > 1024 ||
      typeof eventTime !== "string" || !/^\d{4}-\d\d-\d\dT/.test(eventTime) ||
      !Number.isFinite(Date.parse(eventTime))) {
    throw new ValidationError("Invalid S3 object key or event time");
  }
  const extension = /\.([a-z0-9]+)$/i.exec(key)?.[1]?.toLowerCase() ?? "";
  const mediaType = mediaTypes.get(extension);
  if (!mediaType) {
    throw new ValidationError("Unsupported media type");
  }

  const normalizedSequencer = sequencer.toUpperCase().replace(/^0+(?=.)/, "");
  return {
    id: stableId("event", bucket, key, normalizedSequencer, versionId ?? null),
    assetId: stableId("asset", bucket, key),
    bucket,
    key,
    mediaType,
    extension,
    sizeBytes: size,
    sequencer: normalizedSequencer,
    eventTime: new Date(eventTime).toISOString(),
    ...(typeof versionId === "string" && { versionId }),
  };
}

export function decodeNotification(body: string): Notification[] {
  let envelope: Record<string, unknown>;
  try {
    envelope = object(JSON.parse(body));
  } catch {
    return [{ invalid: { id: stableId("invalid", body), reason: "Expected a JSON notification object" } }];
  }

  // S3 sends this envelope when testing a newly configured notification destination.
  if (envelope.Service === "Amazon S3" && envelope.Event === "s3:TestEvent") {
    return [];
  }
  if (!Array.isArray(envelope.Records) || envelope.Records.length === 0) {
    return [{ invalid: { id: stableId("invalid", body), reason: "Expected at least one S3 notification record" } }];
  }

  return envelope.Records.map((record: unknown, index: number) => {
    try {
      return { media: parseMedia(record) };
    } catch (error) {
      if (!(error instanceof ValidationError)) {
        throw error;
      }
      return { invalid: { id: stableId("invalid", body, index), reason: error.message } };
    }
  });
}

export function olderSequencer(candidate: string, current: string) {
  return candidate.length < current.length ||
    (candidate.length === current.length && candidate < current);
}
