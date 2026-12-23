/** Attention results, shared by the on-page panel and the app. */
import React from 'react';
import { classify, expectedMs, summarizeSession, type ReadingSession } from '../gaze/attention';
import { dur } from './bits';

export function Quality({ s }: { s: ReadingSession }) {
  const total = Math.max(1, s.trackedMs + s.uncertainMs + s.lostMs);
  const parts = [['Usable', s.trackedMs, '#6cc7f0'], ['Uncertain', s.uncertainMs, '#3f7893'], ['Not tracked', s.lostMs, '#3a424d']] as const;
  return (
    <div className="stack tight">
      <div style={{ display: 'flex', gap: 2, height: 8 }} role="img" aria-label={parts.map(([n, v]) => `${n} ${Math.round((v / total) * 100)}%`).join(', ')}>
        {parts.map(([n, v, c]) => v > 0 && <i key={n} title={`${n}: ${dur(v)}`} style={{ width: `${(v / total) * 100}%`, minWidth: 2, background: c, borderRadius: 2 }} />)}
      </div>
      <div className="row wrap hint num" style={{ columnGap: 14 }}>
        {parts.map(([n, v, c]) => <span key={n} className="row" style={{ gap: 6 }}><i style={{ width: 8, height: 8, borderRadius: 2, background: c }} />{n} {dur(v)}</span>)}
      </div>
    </div>
  );
}

export function Stats({ s }: { s: ReadingSession }) {
  const a = summarizeSession(s);
  return (
    <div className="num" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))", gap: 14 }}>
      <div className="stat"><b>{dur(s.endedAt - s.startedAt)}</b><span className="hint">Session</span></div>
      <div className="stat"><b>{Math.round(a.coverage * 100)}%</b><span className="hint">Estimated reading</span></div>
      <div className="stat"><b>{s.rough || s.trackedMs < 15_000 ? '–' : a.limited.length}</b><span className="hint">Limited attention</span></div>
      <div className="stat"><b>{a.revisited.length}</b><span className="hint">Revisited</span></div>
    </div>
  );
}

const WORD = { read: 'Likely read', glanced: 'Glanced at', limited: 'Limited estimated attention', unknown: 'Not enough data' };

/** In page order: estimated dwell against the time a typical reader needs. */
export function Distribution({ s, onPick, limit = 200 }: { s: ReadingSession; onPick?: (id: string) => void; limit?: number }) {
  const rows = s.blocks.filter((b) => b.kind !== 'nav' && b.kind !== 'form' && (b.kind !== 'heading' || b.ms > 0)).slice(0, limit);
  return (
    <ul className="stack tight">
      {rows.map((b) => {
        const c = classify(b), need = expectedMs(b);
        const body = (
          <>
            <span className="row" style={{ justifyContent: 'space-between' }}><span className="cut" style={{ fontWeight: b.kind === 'heading' ? 600 : 400 }}>{b.title || b.kind}</span><span className="faint num" style={{ flex: 'none' }}>{(b.ms / 1000).toFixed(1)} s</span></span>
            <span className={`bar ${c === 'read' ? '' : 'low'}`} style={{ display: 'block', marginTop: 4 }}><i style={{ width: `${Math.min(100, (b.ms / need) * 100)}%` }} /></span>
          </>
        );
        const tip = `${WORD[c]}. ${(b.ms / 1000).toFixed(1)} s of about ${(need / 1000).toFixed(0)} s, ${b.visits} visit${b.visits === 1 ? '' : 's'}`;
        return <li key={b.id} title={tip}>{onPick ? <button type="button" className="linkrow" onClick={() => onPick(b.id)}>{body}</button> : <div style={{ padding: '4px 0' }}>{body}</div>}</li>;
      })}
    </ul>
  );
}
