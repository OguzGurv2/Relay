import { describe, expect, it } from 'vitest';
import { stepQueue, submit, type Simulation } from './simulation';

const empty: Simulation = { sequence: 0, now: 0, assets: [], queue: [], deadLetters: [], activity: [] };

describe('browser simulation', () => {
  it('processes a synthetic media notification', () => {
    const queued = submit(empty, { scenario: 'none', type: 'image' });
    expect(queued.assets[0]).toMatchObject({ eventId: 'evt-1', status: 'queued' });
    const complete = stepQueue(queued);
    expect(complete.queue).toHaveLength(0);
    expect(complete.assets[0]).toMatchObject({ eventId: 'evt-1', status: 'ready' });
    expect(complete.activity.map(({ kind }) => kind)).toEqual(['queued', 'delivery', 'processed']);
  });

  it('records duplicate and malformed deliveries without committing additional assets', () => {
    const ready = stepQueue(submit(empty, { scenario: 'none', type: 'image' }));
    const duplicate = stepQueue(submit(ready, { scenario: 'duplicate', eventId: 'evt-1' }));
    const invalid = stepQueue(submit(duplicate, { scenario: 'malformed' }));
    expect(invalid.assets).toEqual(ready.assets);
    expect(duplicate.activity.at(-1)?.kind).toBe('duplicate');
    expect(invalid.activity.at(-1)?.kind).toBe('rejected');
  });

  it('recovers from a transient fault on the third delivery', () => {
    const first = stepQueue(submit(empty, { scenario: 'transient', type: 'video' }));
    const complete = stepQueue(stepQueue(first));
    expect(complete.assets[0]?.status).toBe('ready');
    expect(complete.activity.filter(({ kind }) => kind === 'retry')).toHaveLength(2);
  });
});
