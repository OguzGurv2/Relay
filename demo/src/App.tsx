import { useEffect, useReducer, useRef, type FormEvent, type Ref } from 'react';
import {
  formatClock, MAX_DELIVERIES, media, nextDelivery, saveDemo,
  type Activity, type Asset, type MediaType, type Scenario, type Status,
} from './simulation';
import {
  activityLabels, duplicateSource, getMetrics, initializeDashboard, reduceDashboard, saveGuidePreference,
  walkthroughTarget, type GuideTarget, type Lesson, type MetricKey, type Practice, type View, type Workspace,
} from './walkthrough';

const scenarios = {
  none: { label: 'Object created', text: 'Queue a synthetic S3 object-created notification.' },
  duplicate: { label: 'Duplicate delivery', text: 'Send a completed event again with its original ID.' },
  transient: { label: 'Transient failure', text: 'Fail two writes, then recover on the third delivery.' },
  persistent: { label: 'Retry exhaustion', text: 'Fail all three deliveries and move the event to dead letters.' },
  malformed: { label: 'Malformed notification', text: 'Send a notification with its object key missing.' },
} satisfies Record<Scenario, { label: string; text: string }>;

const statuses = {
  queued: 'Queued', retrying: 'Retrying', ready: 'Ready', 'dead-letter': 'Dead-lettered',
} satisfies Record<Status, string>;

const views: { key: View; label: string }[] = [
  { key: 'assets', label: 'Assets' }, { key: 'events', label: 'Event log' }, { key: 'deadLetters', label: 'Dead letters' },
];

const lessons = {
  sample: { count: 1, title: 'Queue a synthetic upload', text: 'Choose a media type, then select Enqueue event. The message will wait in the processing queue.' },
  delivery: { count: 2, title: 'Process one delivery', text: 'Select Step queue to deliver the message to the processor. The asset moves to Ready when the metadata is committed.' },
  failure: { count: 3, title: 'Give the processor a failing event', text: 'Choose Retry exhaustion in Scenario, then select Enqueue event again.' },
  attempts: { count: 4, title: 'Follow the retries', text: 'Select Step queue for each attempt. The simulated clock jumps to the next delivery, and three failed attempts send the event to Dead letters.' },
  recovery: { count: 5, title: 'Replay the dead letter', text: 'See the failed attempts in Asset history. Select Replay event, then Step queue to process the original event with the fault cleared.' },
  done: { count: 5, title: 'The original event is ready', text: 'The replay kept its event ID and the earlier failures in its history. Return to your saved workspace to try the other scenarios.' },
} satisfies Record<Lesson['step'], { count: number; title: string; text: string }>;

const metricCopy: { key: MetricKey; title: string; hint: string }[] = [
  { key: 'queue', title: 'Queue depth', hint: 'Pending deliveries' },
  { key: 'ready', title: 'Assets ready', hint: 'Committed metadata' },
  { key: 'retries', title: 'Retries scheduled', hint: 'Since workspace reset' },
  { key: 'deadLetters', title: 'Dead letters', hint: 'Available for replay' },
];

type Node = 's3' | 'queue' | 'processor' | 'state' | 'dead';
type Route = 'intake' | 'deliver' | 'commit' | 'retry' | 'dead' | 'replay';

const trace: Record<Activity['kind'], { node: Node; routes: readonly Route[] }> = {
  queued: { node: 'queue', routes: ['intake'] },
  delivery: { node: 'processor', routes: ['deliver'] },
  processed: { node: 'state', routes: ['deliver', 'commit'] },
  retry: { node: 'queue', routes: ['deliver', 'retry'] },
  duplicate: { node: 'processor', routes: ['deliver'] },
  rejected: { node: 'processor', routes: ['deliver'] },
  'dead-letter': { node: 'dead', routes: ['deliver', 'dead'] },
  replayed: { node: 'queue', routes: ['replay'] },
};

function StatusIndicator({ status }: { status: Status }) {
  return <span className="status" data-status={status}>{statuses[status]}</span>;
}

function Pipeline({ activity, deadLetters, delivery }: {
  activity: Activity | null;
  deadLetters: number;
  delivery: ReturnType<typeof nextDelivery>;
}) {
  const phase = activity && trace[activity.kind];

  function node(id: Node, service: string, title: string) {
    return (
      <div className="service" data-active={phase?.node === id}>
        <span className="service-type">{service}</span>
        <strong>{title}</strong>
      </div>
    );
  }

  function link(route: Route) {
    const active = phase?.routes.includes(route) ?? false;
    return (
      <span className="trace-link" data-route={route} data-active={active} aria-hidden="true">
        <span className="trace-arrow" />
        {active && activity && <span className="trace-signal" key={activity.id} />}
      </span>
    );
  }

  return (
    <section className="pipeline" aria-labelledby="pipeline-heading">
      <div className="pipeline-header">
        <div>
          <h2 id="pipeline-heading">Pipeline topology</h2>
          <p>Target AWS architecture</p>
        </div>
        <span className="trace-receipt">
          {activity ? <><b>{activity.eventId}</b> {activityLabels[activity.kind]}</> : 'Step the queue to trace a delivery'}
        </span>
      </div>
      <div className="pipeline-diagram">
        {node('s3', 'S3', 'Media bucket')}
        {link('intake')}
        {node('queue', 'SQS', 'Processing queue')}
        {link('deliver')}
        {node('processor', 'Lambda', 'Media processor')}
        {link('commit')}
        {node('state', 'DynamoDB', 'Asset state')}
      </div>
      <div className="pipeline-branches">
        <div className="trace-branch" data-active={phase?.routes.includes('retry') ?? false}>
          {link('retry')}
          <span><strong>Retry</strong> {delivery?.attempts ? 'Next delivery at ' + formatClock(delivery.dueAt) + ' UTC' : 'Returns to the processing queue'}</span>
        </div>
        <div className="trace-branch" data-active={phase?.node === 'dead' || phase?.routes.includes('replay') || false}>
          {link(phase?.routes.includes('replay') ? 'replay' : 'dead')}
          <span><strong>Dead letters</strong> {deadLetters ? deadLetters + ' awaiting replay' : 'Receives exhausted deliveries'}</span>
        </div>
        <div className="trace-branch read-branch">
          <span><strong>Read API</strong> API Gateway and Lambda read asset state</span>
        </div>
      </div>
      <p className="sr-only">S3 sends notifications to SQS. The Lambda processor writes to DynamoDB. Retries return to the processing queue. The dead-letter queue holds exhausted deliveries for replay.</p>
    </section>
  );
}

function Metrics({ workspace }: { workspace: Workspace }) {
  const values = getMetrics(workspace.simulation);
  return (
    <section className="metrics" aria-label="Simulated metrics">
      {metricCopy.map(({ key, title, hint }) => (
        <div className="metric" key={key} data-metric={key}>
          {workspace.activity && workspace.changedMetrics.includes(key) && (
            <span className="metric-signal" aria-hidden="true" key={workspace.activity.id} />
          )}
          <p>{title}</p><strong>{String(values[key]).padStart(2, '0')}</strong><span className="metric-hint">{hint}</span>
        </div>
      ))}
    </section>
  );
}

function AssetTable({ assets, selected, activity, onSelect }: {
  assets: Asset[];
  selected: string | null;
  activity: Activity | null;
  onSelect: (eventId: string) => void;
}) {
  return (
    <div className="table-frame">
      <table>
        <thead><tr><th scope="col">Asset</th><th scope="col">Status</th><th scope="col">Updated UTC</th></tr></thead>
        <tbody>
          {assets.map((asset) => (
            <tr key={asset.id} data-selected={asset.eventId === selected}>
              <th scope="row">
                {activity?.eventId === asset.eventId && <span className="row-signal" key={activity.id} aria-hidden="true" />}
                <button className="asset-link" type="button" aria-pressed={asset.eventId === selected} onClick={() => onSelect(asset.eventId)}>
                  <span className="media-code" data-type={asset.type} aria-label={media[asset.type].name}>{media[asset.type].code}</span>
                  <span className="name-stack"><strong>{asset.filename}</strong><span>{asset.id}</span></span>
                </button>
              </th>
              <td><StatusIndicator status={asset.status} /></td>
              <td className="timestamp">{formatClock(asset.updatedAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Inspector({ workspace, allowReplay, guideTarget, replayRef, onReplay }: {
  workspace: Workspace;
  allowReplay: boolean;
  guideTarget: GuideTarget | null;
  replayRef: Ref<HTMLButtonElement>;
  onReplay: () => void;
}) {
  const { simulation, selected } = workspace;
  const asset = simulation.assets.find((entry) => entry.eventId === selected);
  const entries = simulation.activity.filter((entry) => entry.eventId === selected).reverse();
  const canReplay = allowReplay && simulation.deadLetters.some((entry) => entry.eventId === selected);

  return (
    <section className="panel inspector" aria-labelledby="history-heading">
      <div className="section-heading">
        <h2 id="history-heading">{selected && !asset ? 'Event history' : 'Asset history'}</h2>
        {asset && <StatusIndicator status={asset.status} />}
      </div>
      <div className="inspector-body">
        {selected ? (
          <>
            <p className="selected-name">{asset?.filename ?? selected}</p>
            <p className="identifier">{asset ? asset.eventId + ' / ' + asset.id : 'Synthetic notification'}</p>
            {canReplay && (
              <div className="replay-area">
                <p>Replay clears the injected fault and keeps this event ID.</p>
                <button
                  ref={replayRef}
                  type="button"
                  className="action-button action-secondary"
                  data-guided={guideTarget === 'replay'}
                  aria-describedby={guideTarget === 'replay' ? 'walkthrough-instructions' : undefined}
                  onClick={onReplay}
                >
                  Replay event <span aria-hidden="true">↻</span>
                </button>
              </div>
            )}
            <ol className="history">
              {entries.map((entry) => (
                <li key={entry.id} data-kind={entry.kind}>
                  <div className="history-heading"><strong>{activityLabels[entry.kind]}</strong><span>{formatClock(entry.at)}</span></div>
                  <p>{entry.detail}</p>
                </li>
              ))}
            </ol>
          </>
        ) : <p className="empty">Select an event or asset to see its history.</p>}
      </div>
    </section>
  );
}

function WalkthroughPanel({ practice, showPrompt, titleRef, startRef, continueRef, onStart, onDismiss, onExit, onFocus }: {
  practice: Practice | null;
  showPrompt: boolean;
  titleRef: Ref<HTMLHeadingElement>;
  startRef: Ref<HTMLButtonElement>;
  continueRef: Ref<HTMLButtonElement>;
  onStart: () => void;
  onDismiss: () => void;
  onExit: () => void;
  onFocus: () => void;
}) {
  const videoHref = import.meta.env.BASE_URL + 'relay-walkthrough.mp4';
  const video = <a className="text-action video-link" href={videoHref} target="_blank" rel="noreferrer">Watch tutorial video <span aria-hidden="true">↗</span></a>;

  if (!practice) {
    return (
      <section className="walkthrough walkthrough-entry" data-intro={showPrompt} aria-label="Help using Relay">
        <div className="walkthrough-copy">
          <h2>{showPrompt ? 'New to Relay?' : 'Walkthrough'}</h2>
          {showPrompt && <p>Practice sending a synthetic event, tracing retries, and replaying a failed event in a temporary workspace.</p>}
        </div>
        <div className="walkthrough-actions">
          <button ref={startRef} type="button" className="action-button action-secondary walkthrough-start" onClick={onStart}>
            Start walkthrough <span aria-hidden="true">→</span>
          </button>
          {video}
          {showPrompt && <button type="button" className="dismiss-button" aria-label="Dismiss walkthrough prompt" onClick={onDismiss}>×</button>}
        </div>
      </section>
    );
  }

  const { lesson, workspace } = practice;
  const copy = lessons[lesson.step];
  const isDone = lesson.step === 'done';
  const attempt = lesson.step === 'attempts'
    ? workspace.simulation.queue.find((entry) => entry.eventId === lesson.eventId)?.attempts ?? 0 : 0;

  return (
    <section className="walkthrough walkthrough-active" aria-labelledby="walkthrough-heading">
      <div className="walkthrough-copy">
        <div className="walkthrough-progress">
          <span>Practice workspace</span>
          <progress aria-label="Walkthrough progress" max={5} value={isDone ? 5 : copy.count - 1} />
          <span>{isDone ? 'Complete' : 'Step ' + copy.count + ' of 5'}</span>
        </div>
        <h2 ref={titleRef} id="walkthrough-heading" tabIndex={-1}>{copy.title}</h2>
        <p id="walkthrough-instructions">{copy.text}</p>
        {lesson.step === 'attempts' && <p className="walkthrough-receipt">{attempt} of {MAX_DELIVERIES} deliveries attempted</p>}
        {isDone && <p className="walkthrough-receipt"><b>{lesson.eventId}</b> · Ready after replay</p>}
      </div>
      <div className="walkthrough-actions">
        {isDone ? (
          <button ref={continueRef} className="action-button action-primary" type="button" onClick={onExit}>Continue exploring <span aria-hidden="true">→</span></button>
        ) : (
          <button className="action-button action-secondary" type="button" onClick={onFocus}>Go to control <span aria-hidden="true">↓</span></button>
        )}
        <div className="guide-links">
          <button className="text-action" type="button" onClick={onStart}>Restart walkthrough</button>
          {!isDone && <button className="text-action" type="button" onClick={onExit}>Exit walkthrough</button>}
          {video}
        </div>
      </div>
    </section>
  );
}

export function App() {
  const [dashboard, dispatch] = useReducer(reduceDashboard, undefined, initializeDashboard);
  const { practice } = dashboard;
  const workspace = practice?.workspace ?? dashboard.free;
  const { simulation, view, selected, scenario, mediaType, activity } = workspace;
  const activeGuide = practice ? walkthroughTarget(practice) : null;
  const guideTitleRef = useRef<HTMLHeadingElement>(null);
  const startRef = useRef<HTMLButtonElement>(null);
  const continueRef = useRef<HTMLButtonElement>(null);
  const scenarioRef = useRef<HTMLSelectElement>(null);
  const enqueueRef = useRef<HTMLButtonElement>(null);
  const stepRef = useRef<HTMLButtonElement>(null);
  const replayRef = useRef<HTMLButtonElement>(null);
  const focusRequest = useRef<'guide' | 'entry' | 'action' | 'target' | null>(null);

  useEffect(() => { saveDemo(dashboard.free.simulation); }, [dashboard.free.simulation]);
  useEffect(() => { saveGuidePreference(dashboard.preference); }, [dashboard.preference]);

  useEffect(() => {
    const request = focusRequest.current;
    focusRequest.current = null;
    if (request === 'guide') guideTitleRef.current?.focus();
    if (request === 'entry') startRef.current?.focus();
    const current = document.activeElement;
    if (activeGuide && (request === 'target' || (request === 'action'
        && (current === document.body || (current instanceof HTMLButtonElement && current.disabled))))) {
      const target = { scenario: scenarioRef, enqueue: enqueueRef, step: stepRef, replay: replayRef, continue: continueRef };
      target[activeGuide].current?.focus();
    }
  }, [dashboard, activeGuide]);

  const assets = [...simulation.assets].sort((left, right) => right.updatedAt - left.updatedAt);
  const deadLetters = assets.filter((asset) => asset.status === 'dead-letter');
  const completed = assets.filter((asset) => asset.status === 'ready');
  const duplicate = duplicateSource(workspace);
  const delivery = nextDelivery(simulation);
  const counts = { assets: assets.length, events: simulation.activity.length, deadLetters: deadLetters.length };
  const allowEnqueue = (!activeGuide || activeGuide === 'enqueue') && (scenario !== 'duplicate' || !!duplicate);
  const allowStep = !!delivery && (!activeGuide || activeGuide === 'step');

  function startWalkthrough() {
    focusRequest.current = 'guide';
    dispatch({ type: 'startWalkthrough' });
  }

  function exitWalkthrough() {
    focusRequest.current = 'entry';
    dispatch({ type: 'exitWalkthrough' });
  }

  function dismissPrompt() {
    focusRequest.current = 'entry';
    dispatch({ type: 'dismissPrompt' });
  }

  function focusGuideControl() {
    if (!activeGuide) return;
    const target = { scenario: scenarioRef, enqueue: enqueueRef, step: stepRef, replay: replayRef, continue: continueRef };
    if (activeGuide === 'replay' && !replayRef.current) {
      focusRequest.current = 'target';
      dispatch({ type: 'showRecovery' });
      return;
    }
    target[activeGuide].current?.focus();
  }

  function act(type: 'enqueue' | 'step' | 'replay') {
    if (practice) focusRequest.current = 'action';
    dispatch({ type });
  }

  function sendEvent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (allowEnqueue) act('enqueue');
  }

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <img className="brand" src={import.meta.env.BASE_URL + 'relay-wordmark.svg'} alt="Relay" width="126" height="40" />
          <span className="mode">Browser simulation</span>
        </div>
      </header>
      <main className="shell">
        <div className="page-heading">
          <div><h1>Media pipeline</h1><p>Send synthetic media, follow its delivery, and inspect the outcome.</p></div>
          <div className="clock"><span>Simulated clock</span><time>{formatClock(simulation.now)} UTC</time></div>
        </div>
        <WalkthroughPanel
          practice={practice} showPrompt={!dashboard.preference}
          titleRef={guideTitleRef} startRef={startRef} continueRef={continueRef}
          onStart={startWalkthrough} onDismiss={dismissPrompt} onExit={exitWalkthrough} onFocus={focusGuideControl}
        />
        <Metrics workspace={workspace} />
        <Pipeline activity={activity} deadLetters={deadLetters.length} delivery={delivery} />
        <div className="workspace">
          <section className="panel controls" aria-labelledby="controls-heading">
            <div className="section-heading"><h2 id="controls-heading">Send an event</h2></div>
            <div className="controls-body">
              <form className="event-form" onSubmit={sendEvent}>
                <label className="field">
                  <span>Scenario</span>
                  <select
                    ref={scenarioRef}
                    value={scenario}
                    disabled={!!practice && practice.lesson.step !== 'failure'}
                    data-guided={activeGuide === 'scenario'}
                    aria-describedby={activeGuide === 'scenario' ? 'walkthrough-instructions' : undefined}
                    onChange={(event) => dispatch({ type: 'setScenario', scenario: event.target.value as Scenario })}
                  >
                    {Object.entries(scenarios).map(([value, option]) => <option key={value} value={value}>{option.label}</option>)}
                  </select>
                </label>
                {scenario === 'duplicate' ? (
                  <label className="field">
                    <span>Original asset</span>
                    <select value={duplicate?.eventId ?? ''} onChange={(event) => dispatch({ type: 'setDuplicateId', eventId: event.target.value })}>
                      {completed.map((asset) => <option key={asset.eventId} value={asset.eventId}>{asset.filename}</option>)}
                    </select>
                  </label>
                ) : scenario !== 'malformed' && (
                  <label className="field">
                    <span>Media type</span>
                    <select value={mediaType} onChange={(event) => dispatch({ type: 'setMediaType', mediaType: event.target.value as MediaType })}>
                      {Object.entries(media).map(([value, option]) => <option key={value} value={value}>{option.name}</option>)}
                    </select>
                  </label>
                )}
                <p className="form-note">{scenarios[scenario].text}</p>
                <button
                  ref={enqueueRef}
                  type="submit"
                  className="action-button action-primary"
                  disabled={!allowEnqueue}
                  data-guided={activeGuide === 'enqueue'}
                  aria-describedby={activeGuide === 'enqueue' ? 'walkthrough-instructions' : undefined}
                >
                  Enqueue event <span aria-hidden="true">↗</span>
                </button>
              </form>
              <div className="delivery-control">
                <h3>Process queue</h3>
                <p className="form-note">
                  {delivery
                    ? <>{delivery.eventId} · delivery {delivery.attempts + 1} of {MAX_DELIVERIES}<br />{delivery.dueAt <= simulation.now ? 'Available now' : 'Scheduled for ' + formatClock(delivery.dueAt) + ' UTC'}</>
                    : 'No deliveries pending.'}
                </p>
                <button
                  ref={stepRef}
                  type="button"
                  className="action-button action-secondary"
                  disabled={!allowStep}
                  data-guided={activeGuide === 'step'}
                  aria-describedby={activeGuide === 'step' ? 'walkthrough-instructions' : undefined}
                  onClick={() => act('step')}
                >
                  Step queue <span aria-hidden="true">→</span>
                </button>
              </div>
              <p className="feedback" role="status" aria-atomic="true">
                {workspace.notice}
                {practice && <span className="sr-only"> {lessons[practice.lesson.step].title}.</span>}
              </p>
            </div>
          </section>
          <section className="panel records" aria-label="Pipeline records">
            <div className="record-tabs" aria-label="Record views">
              {views.map((tab) => (
                <button key={tab.key} type="button" aria-pressed={view === tab.key} onClick={() => dispatch({ type: 'setView', view: tab.key })}>
                  {tab.label} <span>{counts[tab.key]}</span>
                </button>
              ))}
            </div>
            {view === 'events' ? (
              simulation.activity.length ? (
                <div className="table-frame">
                  <table>
                    <thead><tr><th scope="col">Event</th><th scope="col">Action</th><th scope="col">Time UTC</th></tr></thead>
                    <tbody>
                      {[...simulation.activity].reverse().map((entry) => (
                        <tr key={entry.id} data-selected={entry.eventId === selected}>
                          <th scope="row">
                            {activity?.id === entry.id && <span className="row-signal" key={activity.id} aria-hidden="true" />}
                            <button type="button" className="event-link" aria-pressed={entry.eventId === selected} onClick={() => dispatch({ type: 'selectEvent', eventId: entry.eventId })}>{entry.eventId}</button>
                          </th>
                          <td>{activityLabels[entry.kind]}</td><td className="timestamp">{formatClock(entry.at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : <p className="empty">Actions will appear here as events move through the queue.</p>
            ) : (
              (view === 'assets' ? assets : deadLetters).length ? (
                <AssetTable assets={view === 'assets' ? assets : deadLetters} selected={selected} activity={activity}
                  onSelect={(eventId) => dispatch({ type: 'selectEvent', eventId })} />
              ) : <p className="empty">{view === 'assets' ? 'Enqueue a synthetic event to add an asset.' : 'The dead-letter queue is empty.'}</p>
            )}
          </section>
          <Inspector
            workspace={workspace} allowReplay={!activeGuide || activeGuide === 'replay'}
            guideTarget={activeGuide} replayRef={replayRef} onReplay={() => act('replay')}
          />
        </div>
        <footer>
          <p>One delivery per step · simulated retry delays of 5s and 10s</p>
          {!practice && <button type="button" className="text-action" onClick={() => dispatch({ type: 'reset' })}>Reset simulation <span aria-hidden="true">↻</span></button>}
        </footer>
      </main>
    </>
  );
}
