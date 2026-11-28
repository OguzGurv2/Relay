import { useEffect, useState, type FormEvent } from 'react';
import {
  createDemo, formatClock, loadDemo, MAX_DELIVERIES, media, nextDelivery, replay, saveDemo, stepQueue, submit,
  type ActivityKind, type Asset, type MediaType, type Scenario, type Simulation, type Status,
} from './simulation';

type View = 'assets' | 'events' | 'deadLetters';

const scenarios = {
  none: { label: 'Object created', text: 'Creates a synthetic S3 notification.' },
  duplicate: { label: 'Duplicate delivery', text: 'Resends a completed event with its original ID.' },
  transient: { label: 'Transient failure', text: 'The write fails twice, then recovers on delivery three.' },
  persistent: { label: 'Retry exhaustion', text: 'The write fails on all three deliveries.' },
  malformed: { label: 'Malformed notification', text: 'A missing object key causes a terminal validation error.' },
} satisfies Record<Scenario, { label: string; text: string }>;

const actions = {
  queued: 'Queued', delivery: 'Delivered', processed: 'Committed', retry: 'Retry scheduled',
  duplicate: 'Duplicate ignored', rejected: 'Rejected', 'dead-letter': 'Dead-lettered', replayed: 'Replayed',
} satisfies Record<ActivityKind, string>;

const statuses = {
  queued: 'Queued', retrying: 'Retrying', ready: 'Ready', 'dead-letter': 'Dead-lettered',
} satisfies Record<Status, string>;

const tabs: { key: View; label: string }[] = [
  { key: 'assets', label: 'Assets' }, { key: 'events', label: 'Event log' }, { key: 'deadLetters', label: 'Dead letters' },
];

function StatusIndicator({ status }: { status: Status }) {
  return <span className="status" data-status={status}>{statuses[status]}</span>;
}

function Pipeline({ deadLetters }: { deadLetters: number }) {
  return (
    <section className="pipeline" aria-labelledby="pipeline-heading">
      <div className="pipeline-header">
        <h2 id="pipeline-heading">Pipeline topology</h2>
        <span>Target AWS architecture</span>
      </div>
      <div className="pipeline-diagram">
        <div className="service"><span>S3</span><strong>Media bucket</strong></div>
        <span className="connector" aria-hidden="true">→</span>
        <div className="service"><span>SQS</span><strong>Processing queue</strong></div>
        <span className="connector" aria-hidden="true">→</span>
        <div className="service"><span>Lambda</span><strong>Media processor</strong></div>
        <span className="connector" aria-hidden="true">→</span>
        <div className="service"><span>DynamoDB</span><strong>Asset state</strong></div>
        <span className="connector" aria-hidden="true">←</span>
        <div className="service"><span>HTTP API + Lambda</span><strong>Read API</strong></div>
        <div className="redrive"><span aria-hidden="true">↳</span> SQS dead-letter queue <span className="redrive-count">{deadLetters}</span></div>
      </div>
      <p className="sr-only">The media bucket sends events to the processing queue. The processor reads the queue and writes asset state. The API reads that state. The processing queue sends exhausted deliveries to a dead-letter queue.</p>
    </section>
  );
}

function Metrics({ state }: { state: Simulation }) {
  const values = [
    { label: 'Queue depth', value: state.queue.length, detail: 'Pending deliveries' },
    { label: 'Assets ready', value: state.assets.filter((asset) => asset.status === 'ready').length, detail: 'Committed metadata' },
    { label: 'Retries scheduled', value: state.activity.filter((entry) => entry.kind === 'retry').length, detail: 'Since simulation reset' },
    { label: 'Dead letters', value: state.deadLetters.length, detail: 'Awaiting replay' },
  ];
  return (
    <section className="metrics" aria-label="Simulated metrics">
      {values.map(({ label, value, detail }) => (
        <div className="metric" key={label}>
          <p>{label}</p><strong>{String(value).padStart(2, '0')}</strong><span>{detail}</span>
        </div>
      ))}
    </section>
  );
}

function AssetTable({ assets, selected, onSelect }: {
  assets: Asset[];
  selected: string;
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

function Inspector({ state, eventId, onReplay }: { state: Simulation; eventId: string; onReplay: () => void }) {
  const asset = state.assets.find((entry) => entry.eventId === eventId);
  const entries = state.activity.filter((entry) => entry.eventId === eventId).reverse();
  const deadLetter = state.deadLetters.some((entry) => entry.eventId === eventId);
  return (
    <section className="panel inspector" aria-labelledby="history-heading">
      <div className="section-heading">
        <h2 id="history-heading">{asset ? 'Asset history' : 'Event history'}</h2>
        {asset ? <StatusIndicator status={asset.status} /> : null}
      </div>
      <div className="inspector-body">
        <p className="selected-name">{asset?.filename ?? eventId}</p>
        <p className="identifier">{asset ? asset.eventId + ' / ' + asset.id : 'Synthetic notification'}</p>
        {deadLetter ? (
          <div className="replay-area">
            <p>Replay clears the injected fault and keeps this event ID.</p>
            <button type="button" className="secondary-button" onClick={onReplay}>Replay event <span aria-hidden="true">↻</span></button>
          </div>
        ) : null}
        <ol className="history">
          {entries.map((entry) => (
            <li key={entry.id} data-kind={entry.kind}>
              <div className="history-heading"><strong>{actions[entry.kind]}</strong><span>{formatClock(entry.at)}</span></div>
              <p>{entry.detail}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

export function App() {
  const [state, setState] = useState(loadDemo);
  const [view, setView] = useState<View>('assets');
  const [selected, setSelected] = useState('evt-1044');
  const [scenario, setScenario] = useState<Scenario>('none');
  const [type, setType] = useState<MediaType>('image');
  const [duplicateId, setDuplicateId] = useState('evt-1041');
  const [announcement, setAnnouncement] = useState('');
  useEffect(() => { saveDemo(state); }, [state]);

  const assets = [...state.assets].sort((left, right) => right.updatedAt - left.updatedAt);
  const deadLetters = assets.filter((asset) => asset.status === 'dead-letter');
  const completed = assets.filter((asset) => asset.status === 'ready');
  const duplicateSource = completed.find((asset) => asset.eventId === duplicateId) ?? completed[0];
  const delivery = nextDelivery(state);
  const counts = { assets: assets.length, events: state.activity.length, deadLetters: deadLetters.length };

  function switchView(nextView: View) {
    setView(nextView);
    const visibleAssets = nextView === 'deadLetters' ? deadLetters : assets;
    if (nextView !== 'events' && !visibleAssets.some((asset) => asset.eventId === selected)) {
      const first = visibleAssets[0];
      if (first) setSelected(first.eventId);
    }
  }

  function sendEvent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = scenario === 'duplicate' ? submit(state, { scenario, eventId: duplicateSource?.eventId ?? '' })
      : scenario === 'malformed' ? submit(state, { scenario }) : submit(state, { scenario, type });
    const sent = next.activity.at(-1);
    if (!sent || next === state) return;
    setState(next);
    setSelected(sent.eventId);
    setView(scenario === 'malformed' ? 'events' : 'assets');
    setAnnouncement(sent.eventId + ' enqueued.');
  }

  function deliverMessage() {
    const next = stepQueue(state);
    const outcome = next.activity.at(-1);
    if (!outcome || next === state) return;
    setState(next);
    setSelected(outcome.eventId);
    if (outcome.kind === 'dead-letter') setView('deadLetters');
    else if (outcome.kind === 'rejected') setView('events');
    else if (view === 'deadLetters') setView('assets');
    setAnnouncement(outcome.eventId + ' · ' + actions[outcome.kind] + '.');
  }

  function replayEvent() {
    const next = replay(state, selected);
    if (next === state) return;
    setState(next);
    setView('assets');
    setAnnouncement(selected + ' re-enqueued.');
  }

  function reset() {
    setState(createDemo());
    setSelected('evt-1044');
    setView('assets');
    setScenario('none');
    setType('image');
    setDuplicateId('evt-1041');
    setAnnouncement('Simulation reset.');
  }

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <img className="brand" src={import.meta.env.BASE_URL + 'relay-wordmark.svg'} alt="Relay" width="112" height="37" />
          <span className="mode">Browser simulation</span>
        </div>
      </header>
      <main className="shell">
        <div className="page-heading">
          <div><h1>Media pipeline</h1><p>Synthetic events and metrics</p></div>
          <div className="clock"><span>Simulated clock</span><time>{formatClock(state.now)} UTC</time></div>
        </div>
        <Metrics state={state} />
        <Pipeline deadLetters={state.deadLetters.length} />
        <div className="workspace">
          <section className="panel controls" aria-labelledby="controls-heading">
            <div className="section-heading"><h2 id="controls-heading">Send an event</h2></div>
            <div className="controls-body">
              <form className="grid gap-3" onSubmit={sendEvent}>
                <label className="field">
                  <span>Scenario</span>
                  <select value={scenario} onChange={(event) => setScenario(event.target.value as Scenario)}>
                    {Object.entries(scenarios).map(([value, option]) => <option key={value} value={value}>{option.label}</option>)}
                  </select>
                </label>
                {scenario === 'duplicate' ? (
                  <label className="field">
                    <span>Original asset</span>
                    <select value={duplicateSource?.eventId ?? ''} onChange={(event) => setDuplicateId(event.target.value)}>
                      {completed.map((asset) => <option key={asset.eventId} value={asset.eventId}>{asset.filename}</option>)}
                    </select>
                  </label>
                ) : scenario !== 'malformed' ? (
                  <label className="field">
                    <span>Media type</span>
                    <select value={type} onChange={(event) => setType(event.target.value as MediaType)}>
                      {Object.entries(media).map(([value, option]) => <option key={value} value={value}>{option.name}</option>)}
                    </select>
                  </label>
                ) : null}
                <p className="form-note">{scenarios[scenario].text}</p>
                <button type="submit" className="primary-button" disabled={scenario === 'duplicate' && !duplicateSource}>
                  Enqueue event <span aria-hidden="true">↗</span>
                </button>
              </form>
              <div className="delivery-control">
                <h3>Process queue</h3>
                <p className="form-note">
                  {delivery
                    ? <>{delivery.eventId} · delivery {delivery.attempts + 1} of {MAX_DELIVERIES}<br />{delivery.dueAt <= state.now ? 'Available now' : 'Scheduled for ' + formatClock(delivery.dueAt) + ' UTC'}</>
                    : 'No deliveries pending.'}
                </p>
                <button type="button" className="secondary-button" onClick={deliverMessage} disabled={!delivery}>
                  Step queue <span aria-hidden="true">→</span>
                </button>
              </div>
              <p className="feedback" role="status">{announcement}</p>
            </div>
          </section>
          <section className="panel records" aria-label="Pipeline records">
            <div className="record-tabs" aria-label="Record views">
              {tabs.map((tab) => (
                <button key={tab.key} type="button" aria-pressed={view === tab.key} onClick={() => switchView(tab.key)}>
                  {tab.label} <span>{counts[tab.key]}</span>
                </button>
              ))}
            </div>
            {view === 'events' ? (
              <div className="table-frame">
                <table>
                  <thead><tr><th scope="col">Event</th><th scope="col">Action</th><th scope="col">Time UTC</th></tr></thead>
                  <tbody>
                    {[...state.activity].reverse().map((entry) => (
                      <tr key={entry.id} data-selected={entry.eventId === selected}>
                        <th scope="row"><button type="button" className="event-link" aria-pressed={entry.eventId === selected} onClick={() => setSelected(entry.eventId)}>{entry.eventId}</button></th>
                        <td>{actions[entry.kind]}</td><td className="timestamp">{formatClock(entry.at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : view === 'deadLetters' && deadLetters.length === 0 ? (
              <p className="empty">The dead-letter queue is empty.</p>
            ) : (
              <AssetTable assets={view === 'assets' ? assets : deadLetters} selected={selected} onSelect={setSelected} />
            )}
            {view === 'assets' ? <p className="panel-footnote">Select an asset to inspect its event history.</p> : null}
          </section>
          <Inspector state={state} eventId={selected} onReplay={replayEvent} />
        </div>
        <footer>
          <p>One delivery per step · simulated retry delays of 5s and 10s</p>
          <button type="button" onClick={reset}>Reset simulation <span aria-hidden="true">↻</span></button>
        </footer>
      </main>
    </>
  );
}
