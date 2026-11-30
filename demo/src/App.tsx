import { useEffect, useState, type FormEvent } from 'react';
import { formatClock, loadDemo, media, nextDelivery, saveDemo, stepQueue, submit, type Asset, type MediaType, type Status, type Scenario } from './simulation';

const scenarios = {
  none: 'Object created', duplicate: 'Duplicate delivery', malformed: 'Malformed notification', transient: 'Transient failure',
} satisfies Record<Scenario, string>;

const statuses = {
  queued: 'Queued', retrying: 'Retrying', ready: 'Ready', 'dead-letter': 'Dead-lettered',
} satisfies Record<Status, string>;

function StatusIndicator({ status }: { status: Status }) {
  return <span className="status" data-status={status}>{statuses[status]}</span>;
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

export function App() {
  const [state, setState] = useState(loadDemo);
  const [type, setType] = useState<MediaType>('image');
  const [scenario, setScenario] = useState<Scenario>('none');
  const [selected, setSelected] = useState('evt-1041');
  const delivery = nextDelivery(state);
  const asset = state.assets.find((entry) => entry.eventId === selected);
  const history = state.activity.filter((entry) => entry.eventId === selected).reverse();
  const completed = state.assets.find((entry) => entry.status === 'ready');
  useEffect(() => { saveDemo(state); }, [state]);

  function enqueue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = scenario === 'duplicate' ? submit(state, { scenario, eventId: completed?.eventId ?? '' })
      : scenario === 'malformed' ? submit(state, { scenario }) : submit(state, { scenario, type });
    setState(next);
    setSelected(next.activity.at(-1)?.eventId ?? selected);
  }

  function deliver() {
    if (!delivery) return;
    setState(stepQueue(state));
    setSelected(delivery.eventId);
  }

  return (
    <>
      <header className="topbar"><div className="topbar-inner"><div className="brand">Relay</div><span className="mode">Browser simulation</span></div></header>
      <main className="shell">
        <div className="page-heading"><div><h1>Media pipeline</h1><p>Send synthetic events and inspect the resulting asset history.</p></div></div>
        <section className="pipeline" aria-labelledby="pipeline-heading">
          <div className="pipeline-header"><h2 id="pipeline-heading">Pipeline topology</h2><span>Target AWS architecture</span></div>
          <div className="pipeline-diagram">
            {['S3 · Media bucket', 'SQS · Processing queue', 'Lambda · Media processor', 'DynamoDB · Asset state'].map((step) => <div className="service" key={step}><strong>{step}</strong></div>)}
          </div>
        </section>
        <div className="workspace">
          <section className="panel controls">
            <div className="section-heading"><h2>Send an event</h2></div>
            <div className="controls-body">
              <form className="event-form" onSubmit={enqueue}>
                <label className="field"><span>Scenario</span><select value={scenario} onChange={(event) => setScenario(event.target.value as Scenario)}>
                  {Object.entries(scenarios).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select></label>
                <label className="field"><span>Media type</span><select value={type} onChange={(event) => setType(event.target.value as MediaType)}>
                  {Object.entries(media).map(([value, option]) => <option key={value} value={value}>{option.name}</option>)}
                </select></label>
                <button className="primary-button" type="submit" disabled={scenario === 'duplicate' && !completed}>Enqueue event</button>
              </form>
              <div className="delivery-control">
                <p className="form-note">{state.queue.length} pending deliveries</p>
                <button className="secondary-button" type="button" disabled={!delivery} onClick={deliver}>Step queue</button>
              </div>
            </div>
          </section>
          <section className="panel records" aria-label="Assets">
            <div className="section-heading"><h2>Assets</h2></div>
            <AssetTable assets={state.assets} selected={selected} onSelect={setSelected} />
          </section>
          <section className="panel inspector" aria-labelledby="history-heading">
            <div className="section-heading"><h2 id="history-heading">{asset ? 'Asset history' : 'Event history'}</h2></div>
            <div className="inspector-body">
              <p className="selected-name">{asset?.filename ?? selected}</p>
              <ol className="history" aria-live="polite">
                {history.map((entry) => <li key={entry.id}><div className="history-heading"><strong>{entry.kind}</strong><span>{formatClock(entry.at)}</span></div><p>{entry.detail}</p></li>)}
              </ol>
            </div>
          </section>
        </div>
      </main>
    </>
  );
}
