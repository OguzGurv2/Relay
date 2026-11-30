import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDemo, loadDemo, replay, stepQueue, submit, type Simulation } from './simulation';

const empty: Simulation = { sequence: 0, now: 0, assets: [], queue: [], deadLetters: [], activity: [] };

describe('browser simulation', () => {
  it('does not re-commit a duplicate delivery', () => {
    const ready = stepQueue(submit(empty, { scenario: 'none', type: 'image' }));
    const duplicate = stepQueue(submit(ready, { scenario: 'duplicate', eventId: 'evt-1' }));
    expect(duplicate.assets).toEqual(ready.assets);
    expect(duplicate.activity.at(-1)?.kind).toBe('duplicate');
  });

  it('schedules two transient retries at deterministic times', () => {
    const first = stepQueue(submit(empty, { scenario: 'transient', type: 'video' }));
    expect(first.queue[0]).toMatchObject({ attempts: 1, dueAt: 7 });
    const second = stepQueue(first);
    expect(second.queue[0]).toMatchObject({ attempts: 2, dueAt: 17 });
    const complete = stepQueue(second);
    expect(complete.assets[0]?.status).toBe('ready');
    expect(complete.now).toBe(17);
  });

  it('rejects malformed events and preserves replay history for exhausted deliveries', () => {
    const invalid = stepQueue(submit(empty, { scenario: 'malformed' }));
    expect(invalid.activity.at(-1)?.kind).toBe('rejected');
    expect(invalid.assets).toHaveLength(0);
    expect(invalid.queue).toHaveLength(0);

    const submitted = submit(invalid, { scenario: 'persistent', type: 'audio' });
    const exhausted = stepQueue(stepQueue(stepQueue(submitted)));
    expect(exhausted.deadLetters).toHaveLength(1);
    const queued = replay(exhausted, 'evt-2');
    expect(queued.deadLetters).toHaveLength(0);
    const recovered = stepQueue(queued);
    expect(recovered.activity.slice(0, exhausted.activity.length)).toEqual(exhausted.activity);
    expect(recovered.activity.slice(-3).map(({ kind, eventId }) => [kind, eventId])).toEqual([
      ['replayed', 'evt-2'], ['delivery', 'evt-2'], ['processed', 'evt-2'],
    ]);
    expect(recovered.assets[0]).toMatchObject({ id: 'asset-2', eventId: 'evt-2', status: 'ready' });
  });

  it('starts with the same fixture every time', () => {
    expect(createDemo()).toEqual(createDemo());
  });
});

describe('saved browser workspaces', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('restores an existing workspace with pending and exhausted deliveries', () => {
    const saved = submit(createDemo(), { scenario: 'none', type: 'image', filename: 'saved-work.webp' });
    vi.stubGlobal('localStorage', { getItem: () => JSON.stringify(saved) });
    expect(loadDemo()).toEqual(saved);
  });

  it.each([
    { assets: [null] },
    { assets: [{ ...createDemo().assets[0], type: 'unknown' }] },
    { queue: [{ ...createDemo().queue[0], attempts: 3 }] },
    { deadLetters: [{}] },
    { activity: [{ ...createDemo().activity[0], at: 1e90 }] },
  ])('falls back to a usable demo for invalid nested data (%j)', (corrupt) => {
    const saved = submit(createDemo(), { scenario: 'none', type: 'image' });
    vi.stubGlobal('localStorage', { getItem: () => JSON.stringify({ ...saved, ...corrupt }) });
    expect(loadDemo()).toEqual(createDemo());
  });
});
