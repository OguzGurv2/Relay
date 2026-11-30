import {
  createDemo, loadDemo, nextDelivery, replay, stepQueue, submit,
  type Activity, type MediaType, type Scenario, type Simulation,
} from './simulation';

export type View = 'assets' | 'events' | 'deadLetters';
export type GuidePreference = 'dismissed' | 'completed' | null;
export type MetricKey = 'queue' | 'ready' | 'retries' | 'deadLetters';
export type GuideTarget = 'scenario' | 'enqueue' | 'step' | 'replay' | 'continue';

export type Lesson =
  | { step: 'sample' }
  | { step: 'delivery'; eventId: string }
  | { step: 'failure' }
  | { step: 'attempts'; eventId: string }
  | { step: 'recovery'; eventId: string }
  | { step: 'done'; eventId: string };

export interface Workspace {
  simulation: Simulation;
  view: View;
  selected: string | null;
  scenario: Scenario;
  mediaType: MediaType;
  duplicateId: string | null;
  notice: string;
  activity: Activity | null;
  changedMetrics: MetricKey[];
}

export interface Practice {
  workspace: Workspace;
  lesson: Lesson;
}

export interface Dashboard {
  free: Workspace;
  practice: Practice | null;
  preference: GuidePreference;
}

export type DashboardAction =
  | { type: 'startWalkthrough' | 'exitWalkthrough' | 'dismissPrompt' | 'showRecovery' }
  | { type: 'setScenario'; scenario: Scenario }
  | { type: 'setMediaType'; mediaType: MediaType }
  | { type: 'setDuplicateId'; eventId: string }
  | { type: 'setView'; view: View }
  | { type: 'selectEvent'; eventId: string }
  | { type: 'enqueue' | 'step' | 'replay' | 'reset' };

const GUIDE_STORAGE_KEY = 'relay:guide:v1';

export const activityLabels = {
  queued: 'Queued', delivery: 'Delivered', processed: 'Committed', retry: 'Retry scheduled',
  duplicate: 'Duplicate ignored', rejected: 'Rejected', 'dead-letter': 'Dead-lettered', replayed: 'Replayed',
} satisfies Record<Activity['kind'], string>;

export function loadGuidePreference(): GuidePreference {
  try {
    const value = localStorage.getItem(GUIDE_STORAGE_KEY);
    return value === 'dismissed' || value === 'completed' ? value : null;
  } catch {
    return null;
  }
}

export function saveGuidePreference(preference: GuidePreference) {
  if (!preference) return;
  try {
    localStorage.setItem(GUIDE_STORAGE_KEY, preference);
  } catch {
    // The walkthrough remains available when browser storage is disabled.
  }
}

function createWorkspace(simulation: Simulation): Workspace {
  const selected = simulation.assets.find((asset) => asset.eventId === 'evt-1044')
    ?? simulation.assets.at(-1);
  return {
    simulation, view: 'assets', selected: selected?.eventId ?? simulation.activity.at(-1)?.eventId ?? null,
    scenario: 'none', mediaType: 'image', duplicateId: 'evt-1041', notice: '', activity: null, changedMetrics: [],
  };
}

export function initializeDashboard(): Dashboard {
  return { free: createWorkspace(loadDemo()), practice: null, preference: loadGuidePreference() };
}

function startPractice(): Practice {
  const sample: Simulation = { sequence: 0, now: 0, assets: [], queue: [], deadLetters: [], activity: [] };
  return { workspace: createWorkspace(sample), lesson: { step: 'sample' } };
}

export function duplicateSource(workspace: Workspace) {
  const completed = workspace.simulation.assets.filter((asset) => asset.status === 'ready')
    .sort((left, right) => right.updatedAt - left.updatedAt);
  return completed.find((asset) => asset.eventId === workspace.duplicateId) ?? completed[0];
}

export function walkthroughTarget(practice: Practice): GuideTarget {
  const { lesson, workspace } = practice;
  switch (lesson.step) {
    case 'sample': return 'enqueue';
    case 'delivery':
    case 'attempts': return 'step';
    case 'failure': return workspace.scenario === 'persistent' ? 'enqueue' : 'scenario';
    case 'recovery':
      return workspace.simulation.deadLetters.some((letter) => letter.eventId === lesson.eventId) ? 'replay' : 'step';
    case 'done': return 'continue';
  }
}

function advanceLesson(lesson: Lesson, previous: Simulation, current: Simulation, activity: Activity | null): Lesson {
  if (!activity || current.activity.length === previous.activity.length) return lesson;
  const { eventId, kind } = activity;

  switch (lesson.step) {
    case 'sample':
      return kind === 'queued' && current.queue.some((entry) => entry.eventId === eventId && entry.fault === 'none')
        ? { step: 'delivery', eventId } : lesson;
    case 'delivery':
      return eventId === lesson.eventId && kind === 'processed' ? { step: 'failure' } : lesson;
    case 'failure':
      return kind === 'queued' && current.queue.some((entry) => entry.eventId === eventId && entry.fault === 'persistent')
        ? { step: 'attempts', eventId } : lesson;
    case 'attempts':
      return eventId === lesson.eventId && kind === 'dead-letter' ? { step: 'recovery', eventId } : lesson;
    case 'recovery':
      return eventId === lesson.eventId && kind === 'processed'
        && current.activity.some((entry) => entry.eventId === eventId && entry.kind === 'replayed')
        ? { step: 'done', eventId } : lesson;
    case 'done': return lesson;
  }
}

export function getMetrics(simulation: Simulation): Record<MetricKey, number> {
  return {
    queue: simulation.queue.length,
    ready: simulation.assets.filter((asset) => asset.status === 'ready').length,
    retries: simulation.activity.filter((entry) => entry.kind === 'retry').length,
    deadLetters: simulation.deadLetters.length,
  };
}

function changedMetrics(previous: Simulation, current: Simulation): MetricKey[] {
  const before = getMetrics(previous);
  const after = getMetrics(current);
  return (Object.keys(before) as MetricKey[]).filter((key) => before[key] !== after[key]);
}

function updateWorkspace(workspace: Workspace, action: DashboardAction): Workspace {
  const { simulation, selected, scenario, mediaType } = workspace;

  switch (action.type) {
    case 'setScenario': return { ...workspace, scenario: action.scenario };
    case 'setMediaType': return { ...workspace, mediaType: action.mediaType };
    case 'setDuplicateId': return { ...workspace, duplicateId: action.eventId };
    case 'selectEvent': return { ...workspace, selected: action.eventId, activity: null, changedMetrics: [] };
    case 'setView': {
      const visible = action.view === 'events'
        ? simulation.activity.map((entry) => entry.eventId)
        : simulation.assets.filter((asset) => action.view === 'assets' || asset.status === 'dead-letter')
          .map((asset) => asset.eventId);
      return {
        ...workspace, view: action.view, activity: null, changedMetrics: [],
        selected: selected !== null && visible.includes(selected) ? selected : visible.at(-1) ?? null,
      };
    }
    case 'enqueue': {
      const next = scenario === 'duplicate' ? submit(simulation, { scenario, eventId: duplicateSource(workspace)?.eventId ?? '' })
        : scenario === 'malformed' ? submit(simulation, { scenario }) : submit(simulation, { scenario, type: mediaType });
      const activity = next.activity.at(-1);
      if (next === simulation || !activity) return workspace;
      return {
        ...workspace, simulation: next, selected: activity.eventId, view: scenario === 'malformed' ? 'events' : 'assets',
        activity, changedMetrics: changedMetrics(simulation, next), notice: activity.eventId + ' entered the queue.',
      };
    }
    case 'step': {
      if (!nextDelivery(simulation)) return workspace;
      const next = stepQueue(simulation);
      const activity = next.activity.at(-1);
      if (!activity) return workspace;
      const view = activity.kind === 'dead-letter' ? 'deadLetters'
        : activity.kind === 'rejected' ? 'events'
        : workspace.view === 'deadLetters' ? 'assets' : workspace.view;
      return {
        ...workspace, simulation: next, selected: activity.eventId, view, activity,
        changedMetrics: changedMetrics(simulation, next),
        notice: activity.eventId + ' · ' + activityLabels[activity.kind] + '.',
      };
    }
    case 'replay': {
      if (!selected) return workspace;
      const next = replay(simulation, selected);
      if (next === simulation) return workspace;
      return {
        ...workspace, simulation: next, view: 'assets', activity: next.activity.at(-1) ?? null,
        changedMetrics: changedMetrics(simulation, next),
        notice: selected + ' returned to the queue.',
      };
    }
    case 'reset': return { ...createWorkspace(createDemo()), notice: 'Simulation reset.' };
    default: return workspace;
  }
}

export function reduceDashboard(dashboard: Dashboard, action: DashboardAction): Dashboard {
  if (action.type === 'startWalkthrough') return { ...dashboard, practice: startPractice() };
  if (action.type === 'dismissPrompt') return { ...dashboard, preference: 'dismissed' };
  if (action.type === 'exitWalkthrough') {
    return {
      ...dashboard, practice: null, preference: dashboard.preference ?? 'dismissed',
      free: { ...dashboard.free, activity: null, changedMetrics: [] },
    };
  }
  const { practice } = dashboard;
  if (!practice) {
    const free = updateWorkspace(dashboard.free, action);
    return free === dashboard.free ? dashboard : { ...dashboard, free };
  }

  const { lesson, workspace } = practice;
  const target = walkthroughTarget(practice);
  if (action.type === 'showRecovery' && lesson.step === 'recovery' && target === 'replay') {
    return { ...dashboard, practice: { lesson, workspace: { ...workspace, view: 'deadLetters', selected: lesson.eventId } } };
  }
  if ((action.type === 'enqueue' && target !== 'enqueue')
    || (action.type === 'step' && target !== 'step')
    || (action.type === 'replay' && (target !== 'replay' || lesson.step !== 'recovery' || workspace.selected !== lesson.eventId))
    || (action.type === 'setScenario' && lesson.step !== 'failure')
    || action.type === 'reset') return dashboard;

  const nextWorkspace = updateWorkspace(workspace, action);
  if (nextWorkspace === workspace) return dashboard;
  const nextLesson = advanceLesson(lesson, workspace.simulation, nextWorkspace.simulation, nextWorkspace.activity);
  return {
    ...dashboard,
    practice: { workspace: nextWorkspace, lesson: nextLesson },
    preference: nextLesson.step === 'done' ? 'completed' : dashboard.preference,
  };
}
