import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDemo, saveDemo } from './simulation';
import {
  initializeDashboard, loadGuidePreference, reduceDashboard, saveGuidePreference, walkthroughTarget,
  type Dashboard, type DashboardAction,
} from './walkthrough';

function run(dashboard: Dashboard, ...actions: DashboardAction[]) {
  return actions.reduce(reduceDashboard, dashboard);
}

function practice(dashboard: Dashboard) {
  if (!dashboard.practice) throw new Error('Expected the walkthrough to be open');
  return dashboard.practice;
}

afterEach(() => { vi.unstubAllGlobals(); });

describe('walkthrough', () => {
  it('teaches enqueue, delivery, retries and same-ID replay through the simulator', () => {
    const start = run(initializeDashboard(), { type: 'startWalkthrough' });
    expect(walkthroughTarget(practice(start))).toBe('enqueue');
    expect(reduceDashboard(start, { type: 'step' })).toBe(start);

    const sent = run(start, { type: 'enqueue' });
    const sampleId = practice(sent).workspace.selected;
    expect(practice(sent).lesson).toEqual({ step: 'delivery', eventId: sampleId });
    expect(walkthroughTarget(practice(sent))).toBe('step');

    const delivered = run(sent, { type: 'step' });
    expect(practice(delivered).workspace.simulation.assets[0]?.status).toBe('ready');
    expect(walkthroughTarget(practice(delivered))).toBe('scenario');
    expect(reduceDashboard(delivered, { type: 'enqueue' })).toBe(delivered);

    const failing = run(delivered, { type: 'setScenario', scenario: 'persistent' }, { type: 'enqueue' });
    const failureId = practice(failing).workspace.selected;
    expect(practice(failing).lesson).toEqual({ step: 'attempts', eventId: failureId });
    const retrying = run(failing, { type: 'step' }, { type: 'step' });
    expect(practice(retrying).workspace.simulation.queue[0]?.attempts).toBe(2);
    expect(practice(retrying).lesson.step).toBe('attempts');

    const exhausted = run(retrying, { type: 'step' });
    expect(practice(exhausted).workspace.view).toBe('deadLetters');
    expect(practice(exhausted).lesson).toEqual({ step: 'recovery', eventId: failureId });
    expect(walkthroughTarget(practice(exhausted))).toBe('replay');
    expect(practice(exhausted).workspace.simulation.deadLetters[0]?.attempts).toBe(3);

    const recovering = run(exhausted, { type: 'replay' });
    expect(practice(recovering).lesson.step).toBe('recovery');
    expect(walkthroughTarget(practice(recovering))).toBe('step');
    const complete = run(recovering, { type: 'step' });
    const simulation = practice(complete).workspace.simulation;
    expect(practice(complete).lesson).toEqual({ step: 'done', eventId: failureId });
    expect(simulation.assets.find((asset) => asset.eventId === failureId)?.status).toBe('ready');
    expect(simulation.activity.filter((entry) => entry.eventId === failureId).map((entry) => entry.kind))
      .toEqual(['queued', 'delivery', 'retry', 'delivery', 'retry', 'delivery', 'dead-letter', 'replayed', 'delivery', 'processed']);
    expect(complete.preference).toBe('completed');
  });

  it('advances only for the tracked completed delivery', () => {
    const start = run(initializeDashboard(), { type: 'startWalkthrough' }, { type: 'enqueue' });
    const { workspace, lesson } = practice(start);
    const unrelated = {
      eventId: 'evt-other', attempts: 0, dueAt: 0, fault: 'malformed',
    } as const;
    const withOther: Dashboard = {
      ...start,
      practice: {
        lesson,
        workspace: { ...workspace, simulation: { ...workspace.simulation, queue: [unrelated, ...workspace.simulation.queue] } },
      },
    };
    const afterOther = run(withOther, { type: 'step' });
    expect(practice(afterOther).workspace.activity?.kind).toBe('rejected');
    expect(practice(afterOther).lesson).toEqual(lesson);
    expect(practice(run(afterOther, { type: 'step' })).lesson.step).toBe('failure');
  });

  it('restores free play on exit and uses a fresh practice workspace on restart', () => {
    const free = run(initializeDashboard(), { type: 'setView', view: 'deadLetters' });
    const active = run(free, { type: 'startWalkthrough' }, { type: 'enqueue' });
    expect(practice(active).workspace.simulation.assets).toHaveLength(1);
    const restart = run(active, { type: 'startWalkthrough' });
    expect(practice(restart).lesson).toEqual({ step: 'sample' });
    expect(practice(restart).workspace.simulation.assets).toHaveLength(0);
    expect(restart.free).toBe(free.free);

    const exit = run(active, { type: 'exitWalkthrough' });
    expect(exit.practice).toBeNull();
    expect(exit.free.simulation).toBe(free.free.simulation);
    expect(exit.free.view).toBe('deadLetters');
    expect(exit.free.selected).toBe(free.free.selected);
    expect(exit.preference).toBe('dismissed');
  });
});

describe('walkthrough persistence', () => {
  it('leaves the existing free workspace format intact and reloads free play', () => {
    const storage = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    });
    const saved = createDemo();
    saveDemo(saved);
    const serialized = storage.get('relay:console:v1');
    const active = run(initializeDashboard(), { type: 'startWalkthrough' }, { type: 'enqueue' });
    saveDemo(active.free.simulation);
    saveGuidePreference('dismissed');

    expect(storage.get('relay:console:v1')).toBe(serialized);
    expect(storage.get('relay:guide:v1')).toBe('dismissed');
    const reloaded = initializeDashboard();
    expect(reloaded.practice).toBeNull();
    expect(reloaded.free.simulation).toEqual(saved);
    expect(reloaded.preference).toBe('dismissed');
  });

  it('keeps onboarding available with corrupt or blocked storage', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => 'broken',
      setItem: () => { throw new Error('Storage is disabled'); },
    });
    expect(loadGuidePreference()).toBeNull();
    expect(() => saveGuidePreference('completed')).not.toThrow();
    const initial = initializeDashboard();
    expect(practice(run(initial, { type: 'startWalkthrough' })).lesson.step).toBe('sample');
  });
});
