import {
  historyKey,
  type Asset,
  type AssetFilter,
  type Diagnostic,
  type EventState,
  type HistoryEntry,
  type Mutation,
  type Page,
  type Repository,
} from "../domain";

export class MemoryRepository implements Repository {
  private readonly assets = new Map<string, Asset>();
  private readonly events = new Map<string, EventState>();
  private readonly histories = new Map<string, Map<string, HistoryEntry>>();
  private readonly diagnostics = new Map<string, Diagnostic>();

  async snapshot(assetId: string, eventId: string) {
    return structuredClone({
      asset: this.assets.get(assetId),
      event: this.events.get(eventId),
    });
  }

  async commit({ expectedRevision, asset, event, history }: Mutation) {
    if ((this.assets.get(asset.id)?.revision ?? 0) !== expectedRevision) {
      return false;
    }

    // This compare and the writes run without yielding to a competing promise.
    const entries = this.histories.get(asset.id) ?? new Map<string, HistoryEntry>();
    for (const [index, entry] of history.entries()) {
      entries.set(historyKey(asset.revision, index), structuredClone(entry));
    }
    this.histories.set(asset.id, entries);
    this.assets.set(asset.id, structuredClone(asset));
    this.events.set(event.eventId, structuredClone(event));
    return true;
  }

  async diagnose(diagnostic: Diagnostic) {
    if (!this.diagnostics.has(diagnostic.id)) {
      this.diagnostics.set(diagnostic.id, structuredClone(diagnostic));
    }
  }

  getDiagnostics() {
    return structuredClone([...this.diagnostics.values()]);
  }

  async getAsset(assetId: string) {
    return structuredClone(this.assets.get(assetId));
  }

  async listAssets(filter: AssetFilter, limit: number, after = "") {
    const entries = [...this.assets].map(([id, asset]): [string, Asset] => ["ASSET#" + id + "|META", asset]).sort(([left], [right]) => left.localeCompare(right));
    return this.page(entries.filter(([id, asset]) =>
      id > after &&
      (!filter.mediaType || filter.mediaType === asset.mediaType) &&
      (!filter.status || filter.status === asset.status),
    ), limit);
  }

  async history(assetId: string, limit: number, after = "") {
    const entries = this.histories.get(assetId) ?? [];
    return this.page([...entries].filter(([key]) => key > after), limit);
  }

  private page<T>(entries: [string, T][], limit: number): Page<T> {
    const page = entries.slice(0, limit);
    const last = page.at(-1);
    return {
      items: structuredClone(page.map(([, item]) => item)),
      ...(entries.length > limit && last && { after: last[0] }),
    };
  }
}
