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
});
