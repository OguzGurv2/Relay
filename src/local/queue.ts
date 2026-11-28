import type { SQSRecord } from "aws-lambda";
import type { Log, Repository } from "../domain";
import { decodeNotification } from "../events";
import { createBatchHandler } from "../processing";

interface Delivery {
  record: SQSRecord;
  faults: number;
  receives: number;
  replay: boolean;
}

export class LocalQueue {
  private readonly pending = new Map<string, Delivery>();
  private readonly dead = new Map<string, { record: SQSRecord; inspected: boolean }>();
  private readonly process;
  private readonly inspect;
  private replayNumber = 0;

  constructor(repository: Repository, private readonly maxReceives = 3, options: { clock?: () => string; log?: Log } = {}) {
    this.process = createBatchHandler(repository, "process", {
      ...options,
      shouldFail: (_, record) => Number(record.attributes.ApproximateReceiveCount) <= (this.pending.get(record.messageId)?.faults ?? 0),
      isReplay: (record) => this.pending.get(record.messageId)?.replay ?? false,
    });
    this.inspect = createBatchHandler(repository, "inspect", options);
  }

  submit(record: SQSRecord, faults = 0) {
    if (this.pending.has(record.messageId) || this.dead.has(record.messageId)) {
      throw new Error("The local queue already holds this delivery identifier");
    }
    this.pending.set(record.messageId, { record: structuredClone(record), faults, receives: 0, replay: false });
  }

  async tick() {
    const records = [...this.pending.values()].map((delivery) => {
      delivery.receives += 1;
      return { ...delivery.record, attributes: {
        ...delivery.record.attributes, ApproximateReceiveCount: String(delivery.receives),
      } };
    });
    const response = await this.process({ Records: records });
    const failures = new Set(response.batchItemFailures.map((failure) => failure.itemIdentifier));
    const parked = [];
    for (const record of records) {
      if (!failures.has(record.messageId)) {
        this.pending.delete(record.messageId);
      } else if (Number(record.attributes.ApproximateReceiveCount) >= this.maxReceives) {
        this.pending.delete(record.messageId);
        this.dead.set(record.messageId, { record, inspected: false });
        parked.push(record);
      }
    }
    if (parked.length > 0) {
      const inspection = await this.inspect({ Records: parked });
      const failedInspections = new Set(inspection.batchItemFailures.map((failure) => failure.itemIdentifier));
      for (const record of parked) {
        this.dead.set(record.messageId, { record, inspected: !failedInspections.has(record.messageId) });
      }
    }
    return { processed: records.length, pending: this.pending.size, deadLetters: [...this.dead.keys()] };
  }

  replay(messageId: string) {
    const parked = this.dead.get(messageId);
    if (!parked?.inspected || !decodeNotification(parked.record.body).some((record) => "media" in record)) {
      return false;
    }
    const replayId = `${messageId}/replay/${++this.replayNumber}`;
    this.pending.set(replayId, {
      record: { ...parked.record, messageId: replayId }, receives: 0, faults: 0, replay: true,
    });
    this.dead.delete(messageId);
    return true;
  }
}
