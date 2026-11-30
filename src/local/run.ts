import apiFixture from "../../tests/fixtures/api.json";
import processorFixture from "../../tests/fixtures/processor.json";
import { createApiHandler } from "../handlers/api";
import { MemoryRepository } from "../repositories/memory";
import { LocalQueue } from "./queue";

const store = new MemoryRepository();
const started = Date.parse("2026-02-04T09:00:00.000Z");
let second = 0;
const queue = new LocalQueue(store, 3, { clock: () => new Date(started + second++ * 1000).toISOString() });
const [image] = processorFixture.Records;
const envelope = JSON.parse(image.body);
envelope.Records[0].s3.object.key = "uploads%2Fdispatch.wav";
const audio = { ...image, messageId: "local-audio", body: JSON.stringify(envelope) };

queue.submit(image);
queue.submit(audio, 3);
queue.submit({ ...image, messageId: "local-bad", body: "{ invalid" });
console.log(JSON.stringify({ localTick: 1, ...await queue.tick() }));
queue.submit({ ...image, messageId: "local-duplicate" });
console.log(JSON.stringify({ localTick: 2, ...await queue.tick() }));
console.log(JSON.stringify({ localTick: 3, ...await queue.tick() }));
if (!queue.replay(audio.messageId)) {
  throw new Error("Expected an inspected failed delivery to be eligible for replay");
}
console.log(JSON.stringify({ localTick: 4, ...await queue.tick() }));
const read = await createApiHandler(store)(apiFixture);
const assets = (await store.listAssets({}, 10)).items;
console.log(JSON.stringify({
  api: JSON.parse(read.body ?? "null"),
  history: await Promise.all(assets.map((asset) => store.history(asset.id, 20))),
  diagnostics: store.getDiagnostics(),
}, null, 2));
