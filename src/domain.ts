export type MediaType = "image" | "audio" | "video";
export type AssetStatus = "ready" | "retrying" | "failed";
export type Outcome = AssetStatus | "superseded";

export interface MediaEvent {
  id: string;
  assetId: string;
  bucket: string;
  key: string;
  mediaType: MediaType;
  extension: string;
  sizeBytes: number;
  sequencer: string;
  eventTime: string;
  versionId?: string;
}

export interface Asset extends Omit<MediaEvent, "assetId"> {
  eventId: string;
  status: AssetStatus;
  updatedAt: string;
  revision: number;
}

export interface EventState {
  eventId: string;
  outcome: Outcome;
  attempt: number;
  delivery: string;
}

export interface HistoryEntry {
  assetId: string;
  eventId: string;
  attempt: number;
  state: Outcome | "processing";
  at: string;
  correlationId: string;
  reason?: string;
}

export interface Diagnostic {
  id: string;
  eventId: string;
  classification: "validation" | "retry_exhausted";
  reason: string;
  correlationId: string;
  at: string;
}

export interface AssetFilter {
  mediaType?: MediaType;
  status?: AssetStatus;
}

export interface Page<T> {
  items: T[];
  after?: string;
}

export interface Mutation {
  expectedRevision: number;
  asset: Asset;
  event: EventState;
  history: HistoryEntry[];
}

export interface Repository {
  snapshot(assetId: string, eventId: string): Promise<{ asset?: Asset; event?: EventState }>;
  commit(mutation: Mutation): Promise<boolean>;
  diagnose(diagnostic: Diagnostic): Promise<void>;
  getAsset(assetId: string): Promise<Asset | undefined>;
  listAssets(filter: AssetFilter, limit: number, after?: string): Promise<Page<Asset>>;
  history(assetId: string, limit: number, after?: string): Promise<Page<HistoryEntry>>;
}

export type Log = (fields: Record<string, unknown>) => void;
export const logJson: Log = (fields) => console.log(JSON.stringify(fields));
export const now = () => new Date().toISOString();
export const historyKey = (revision: number, entry: number) =>
  `HISTORY#${String(revision).padStart(16, "0")}#${entry}`;
