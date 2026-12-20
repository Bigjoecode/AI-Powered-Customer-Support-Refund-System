import { useState, type FormEvent } from 'react';
import { api, RequestError, type AdminRefundDetail, type AuditEvent, type Overview, type Status } from './api';
import { Conversation, errorText, formatTime, formatUsd, StatusBadge, usePolling, useSessionState } from './shared';

export function SupportView() {
  const [token, setToken] = useSessionState<string>('admin');
  return token ? <Dashboard token={token} onSignOut={() => setToken(null)} /> : <SignIn onSignIn={setToken} />;
}

function SignIn({ onSignIn }: { onSignIn: (token: string) => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError('');
    api.signInAdmin(password).then((r) => onSignIn(r.token)).catch((e) => setError(errorText(e)));
  };
  return (
    <form className="sign-in" onSubmit={submit}>
      <h1>Support sign-in</h1>
      <label htmlFor="password">Password</label>
      <input id="password" type="password" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
      <p className="muted">The demo password is in the README.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary" disabled={!password}>Sign in</button>
    </form>
  );
}

const FILTERS: [Status | 'all', string][] = [
  ['all', 'All'],
  ['escalated', 'Escalated'],
  ['approved', 'Approved'],
  ['denied', 'Denied'],
  ['needs_info', 'Needs info'],
];

function Dashboard({ token, onSignOut }: { token: string; onSignOut: () => void }) {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [filter, setFilter] = useState<Status | 'all'>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const handleError = (e: unknown) => {
    if (e instanceof RequestError && e.status === 401) onSignOut();
    else setError(errorText(e));
  };
  const refresh = () =>
    api.overview(token).then((next) => {
      setOverview(next);
      setError('');
    }).catch(handleError);
  usePolling(refresh, token);

  const reset = () => {
    if (!window.confirm('Delete all refund requests and restore the sample data?')) return;
    api.reset(token).then(() => {
      setSelectedId(null);
      return refresh();
    }).catch(handleError);
  };

  const rows = overview?.requests.filter((r) => filter === 'all' || r.status === filter) ?? [];

  return (
    <section className={`page wide ${selectedId ? 'with-detail' : ''}`}>
      <div className="dashboard">
        <div className="list-head">
          <h1>Refund requests</h1>
          <span>
            <button className="link" onClick={reset}>Reset demo data</button>
            <button className="link" onClick={onSignOut}>Sign out</button>
          </span>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        {overview && (
          <dl className="stats">
            <div><dt>Waiting for review</dt><dd>{overview.totals.escalated}</dd></div>
            <div><dt>Approved</dt><dd>{overview.totals.approved}</dd></div>
            <div><dt>Denied</dt><dd>{overview.totals.denied}</dd></div>
            <div><dt>Total approved</dt><dd>{formatUsd(overview.approvedCents)}</dd></div>
          </dl>
        )}
        <div className="chips" role="group" aria-label="Filter by status">
          {FILTERS.map(([value, label]) => (
            <button key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</button>
          ))}
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Customer</th><th>Item</th><th className="num">Amount</th><th>Decision</th><th>Why</th><th>Updated</th></tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={r.id === selectedId ? 'selected' : ''} onClick={() => setSelectedId(r.id)}>
                  <td><button className="link" onClick={() => setSelectedId(r.id)}>{r.customerName}</button></td>
                  <td>{r.itemName}</td>
                  <td className="num">{formatUsd(r.amountCents)}</td>
                  <td><StatusBadge status={r.status} /></td>
                  <td>
                    {r.resolvedBy ? 'Decided by support' : r.appealed ? 'Customer appealed' : r.decisionReason?.split(':')[0]}
                    {r.suspicious && <span className="badge warn">Suspicious</span>}
                  </td>
                  <td className="muted nowrap">{formatTime(r.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {overview && rows.length === 0 && <p className="muted empty">No requests here.</p>}
          {!overview && !error && <p className="muted empty">Loading requests...</p>}
        </div>
      </div>
      {selectedId && <Detail key={selectedId} id={selectedId} token={token} onClose={() => setSelectedId(null)} onChange={refresh} onError={handleError} />}
    </section>
  );
}

interface DetailProps {
  id: string;
  token: string;
  onClose: () => void;
  onChange: () => Promise<void>;
  onError: (error: unknown) => void;
}

function Detail({ id, token, onClose, onChange, onError }: DetailProps) {
  const [detail, setDetail] = useState<AdminRefundDetail | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const load = () => api.detail(token, id).then(setDetail).catch(onError);
  usePolling(load, id);

  async function resolve(decision: 'approved' | 'denied') {
    setBusy(true);
    try {
      await api.resolve(token, id, decision, note);
      await Promise.all([load(), onChange()]);
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  }

  if (!detail) return <aside className="detail"><p className="muted">Loading...</p></aside>;
  return (
    <aside className="detail" aria-label={`Request ${detail.id}`}>
      <div className="list-head">
        <h2>{detail.itemName}</h2>
        <button className="link" onClick={onClose}>Close</button>
      </div>
      <p className="muted">{detail.customerName} &middot; {detail.orderId} &middot; {formatUsd(detail.amountCents)} &middot; {detail.id}</p>
      <p><StatusBadge status={detail.status} /> {detail.resolvedBy && <span className="muted">Decided by support</span>}</p>

      <h3>Why</h3>
      <p>{detail.decisionReason ?? 'Not decided yet.'}</p>
      {detail.aiSummary && (
        <p className="muted">
          {detail.aiMode === 'openai' || detail.aiMode === 'claude' ? 'AI summary' : 'Summary'}: {detail.aiSummary}
          {detail.sentiment && ` Customer seems ${detail.sentiment}.`}
        </p>
      )}

      {detail.status === 'escalated' && (
        <div className="resolve">
          <label htmlFor="note">Note to customer</label>
          <textarea id="note" rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Explain your decision. The customer will see this." />
          <div className="actions">
            <button className="primary" disabled={busy || !note.trim()} onClick={() => resolve('approved')}>Approve refund</button>
            <button className="danger" disabled={busy || !note.trim()} onClick={() => resolve('denied')}>Deny refund</button>
          </div>
        </div>
      )}

      <h3>Conversation</h3>
      <div className="transcript"><Conversation messages={detail.messages} /></div>

      <h3>Audit trail</h3>
      <ol className="audit">
        {detail.audit.map((event) => <AuditEntry key={event.id} event={event} />)}
      </ol>
    </aside>
  );
}

function AuditEntry({ event }: { event: AuditEvent }) {
  const { rules, model, latencyMs, inputTokens, outputTokens, rejectedReply, note } = event.detail;
  return (
    <li>
      <span className="muted">{formatTime(event.createdAt)}</span>
      <p>{event.summary}</p>
      {model && (
        <p className="muted">
          {model}
          {latencyMs ? ` · ${(latencyMs / 1000).toFixed(1)}s` : ''}
          {inputTokens !== undefined && ` · ${inputTokens} in / ${outputTokens} out tokens`}
        </p>
      )}
      {note && <p className="muted">Note: {note}</p>}
      {rejectedReply && <p className="muted">Rejected text: {rejectedReply}</p>}
      {rules && (
        <details>
          <summary>All policy checks</summary>
          <ul className="rules">
            {rules.map((r, i) => (
              <li key={i} className={r.triggered ? 'hit' : ''}>
                <strong>{r.ruleId} {r.title}{r.triggered && ' (applies)'}</strong>
                <span className="muted">{r.detail}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}
