export const MAX_DELIVERIES = 3;
const EPOCH = Date.UTC(2026, 0, 12, 9, 41);
const STORAGE_KEY = 'relay:console:v1';

export const media = {
  image: { name: 'Image', extension: 'jpg', code: 'IMG' },
  audio: { name: 'Audio', extension: 'wav', code: 'AUD' },
  video: { name: 'Video', extension: 'mp4', code: 'VID' },
} as const;

export type MediaType = keyof typeof media;
export type Status = 'queued' | 'retrying' | 'ready' | 'dead-letter';
export type Fault = 'none' | 'transient' | 'persistent' | 'malformed';
export type Scenario = Fault | 'duplicate';
export type ActivityKind = 'queued' | 'delivery' | 'processed' | 'retry' | 'duplicate' | 'rejected' | 'dead-letter' | 'replayed';

export interface Asset {
  id: string;
  eventId: string;
  filename: string;
  type: MediaType;
  status: Status;
  updatedAt: number;
}

export interface Delivery {
  eventId: string;
  attempts: number;
  dueAt: number;
  fault: Fault;
}

export interface Activity {
  id: number;
  eventId: string;
  kind: ActivityKind;
  at: number;
  detail: string;
}

export interface Simulation {
  sequence: number;
  now: number;
  assets: Asset[];
  queue: Delivery[];
  deadLetters: Delivery[];
  activity: Activity[];
}

type Submission =
  | { scenario: 'duplicate'; eventId: string }
  | { scenario: 'malformed' }
  | { scenario: 'none' | 'transient' | 'persistent'; type: MediaType; filename?: string };

export function formatClock(seconds: number): string {
  return new Date(EPOCH + seconds * 1000).toISOString().slice(11, 19);
}

function record(state: Simulation, eventId: string, kind: ActivityKind, detail: string): Simulation {
  const entry = { id: state.activity.length + 1, eventId, kind, at: state.now, detail };
  return { ...state, activity: [...state.activity, entry] };
}

function updateAsset(state: Simulation, eventId: string, status: Status): Simulation {
  const assets = state.assets.map((asset) => (
    asset.eventId === eventId ? { ...asset, status, updatedAt: state.now } : asset
  ));
  return { ...state, assets };
}

export function submit(state: Simulation, input: Submission): Simulation {
  const now = state.now + 1;
  if (input.scenario === 'duplicate') {
    if (!state.assets.some((asset) => asset.eventId === input.eventId && asset.status === 'ready')) return state;
    const delivery: Delivery = { eventId: input.eventId, attempts: 0, dueAt: now, fault: 'none' };
    return record({ ...state, now, queue: [...state.queue, delivery] }, input.eventId, 'queued', 'Duplicate notification enqueued with the original event ID.');
  }

  const sequence = state.sequence + 1;
  const eventId = 'evt-' + sequence;
  const delivery: Delivery = { eventId, attempts: 0, dueAt: now, fault: input.scenario };
  const next = { ...state, now, sequence, queue: [...state.queue, delivery] };
  if (input.scenario === 'malformed') {
    return record(next, eventId, 'queued', 'Notification enqueued without an S3 object key.');
  }
  const asset: Asset = {
    id: 'asset-' + sequence, eventId, type: input.type, status: 'queued', updatedAt: now,
    filename: input.filename ?? 'upload-' + sequence + '.' + media[input.type].extension,
  };
  return record({ ...next, assets: [...state.assets, asset] }, eventId, 'queued', 'S3 ObjectCreated notification placed on the processing queue.');
}

export function nextDelivery(state: Simulation): Delivery | undefined {
  return [...state.queue].sort((left, right) => left.dueAt - right.dueAt)[0];
}

export function stepQueue(state: Simulation): Simulation {
  const delivery = nextDelivery(state);
  if (!delivery) return state;
  const queue = state.queue.filter((entry) => entry !== delivery);
  const now = Math.max(state.now + 1, delivery.dueAt);
  const attempts = delivery.attempts + 1;
  const { eventId, fault } = delivery;
  const next = record({ ...state, queue, now }, eventId, 'delivery', 'Lambda received delivery ' + attempts + ' of ' + MAX_DELIVERIES + '.');
  if (fault === 'malformed') {
    return record(next, eventId, 'rejected', 'Missing object key. Terminal validation error, no retry.');
  }
  if (next.assets.some((asset) => asset.eventId === eventId && asset.status === 'ready')) {
    return record(next, eventId, 'duplicate', 'Event already committed. Asset state was unchanged.');
  }
  if (fault === 'persistent' || (fault === 'transient' && attempts < MAX_DELIVERIES)) {
    if (attempts === MAX_DELIVERIES) {
      const deadLetters = [...next.deadLetters, { ...delivery, attempts }];
      return record(updateAsset({ ...next, deadLetters }, eventId, 'dead-letter'), eventId, 'dead-letter', 'The final delivery failed. The message moved to the simulated DLQ.');
    }
    const dueAt = now + 5 * attempts;
    const scheduled = { ...next, queue: [...queue, { ...delivery, attempts, dueAt }] };
    return record(updateAsset(scheduled, eventId, 'retrying'), eventId, 'retry', 'Metadata write failed. Delivery ' + (attempts + 1) + ' due at ' + formatClock(dueAt) + ' UTC.');
  }
  return record(updateAsset(next, eventId, 'ready'), eventId, 'processed', 'Metadata and event receipt committed.');
}

export function replay(state: Simulation, eventId: string): Simulation {
  const delivery = state.deadLetters.find((entry) => entry.eventId === eventId);
  if (!delivery) return state;
  const now = state.now + 1;
  const next = updateAsset({
    ...state,
    now,
    deadLetters: state.deadLetters.filter((entry) => entry !== delivery),
    queue: [...state.queue, { ...delivery, dueAt: now, attempts: 0, fault: 'none' }],
  }, eventId, 'queued');
  return record(next, eventId, 'replayed', 'Fault cleared. Original event enqueued with a fresh delivery budget.');
}

export function createDemo(): Simulation {
  const blank: Simulation = { sequence: 1040, now: 0, assets: [], queue: [], deadLetters: [], activity: [] };
  const image = stepQueue(submit(blank, { scenario: 'none', type: 'image', filename: 'street-study.jpg' }));
  const audio = stepQueue(submit(image, { scenario: 'none', type: 'audio', filename: 'field-notes.wav' }));
  const duplicate = stepQueue(submit(audio, { scenario: 'duplicate', eventId: 'evt-1041' }));
  const failing = submit(duplicate, { scenario: 'persistent', type: 'audio', filename: 'tape-transfer.wav' });
  const deadLetter = stepQueue(stepQueue(stepQueue(failing)));
  const video = stepQueue(submit(deadLetter, { scenario: 'transient', type: 'video', filename: 'harbor-cut.mp4' }));
  return submit(video, { scenario: 'none', type: 'image', filename: 'light-meter.webp' });
}

export function loadDemo(): Simulation {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
    if (stored && typeof stored === 'object' && 'sequence' in stored && 'now' in stored
      && 'assets' in stored && 'queue' in stored && 'deadLetters' in stored && 'activity' in stored
      && typeof stored.sequence === 'number' && typeof stored.now === 'number'
      && Array.isArray(stored.assets) && Array.isArray(stored.queue)
      && Array.isArray(stored.deadLetters) && Array.isArray(stored.activity)) {
      return {
        sequence: stored.sequence, now: stored.now, assets: stored.assets,
        queue: stored.queue, deadLetters: stored.deadLetters, activity: stored.activity,
      };
    }
  } catch {
    // A blocked or corrupt store falls back to the deterministic fixture.
  }
  return createDemo();
}

export function saveDemo(state: Simulation): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // The current session remains available if browser storage is blocked or full.
  }
}
