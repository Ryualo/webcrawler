import { useEffect, useState } from 'react';
import { type PastMatch, pastMatches } from '../../networking/api';
import { useUi } from '../../stores/ui';
import { Dialog } from '../kit';
import { SealPip } from '../icons';

const ago = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export function History() {
  const open = useUi((s) => s.open);
  const [state, set] = useState<{ error?: string; matches?: PastMatch[] }>({});
  useEffect(() => {
    pastMatches().then(
      (r) => set(r.available ? { matches: r.matches } : { error: 'This server does not keep match history.' }),
      (e: Error) => set({ error: e.message }),
    );
  }, []);
  return (
    <Dialog title="Past matches" onClose={() => open(null)}>
      {state.error ? (
        <p>{state.error}</p>
      ) : !state.matches ? (
        <p className="text-ash">Reading the records</p>
      ) : !state.matches.length ? (
        <p>Nothing yet. Matches you finish in this browser are listed here.</p>
      ) : (
        <ul className="-my-3 divide-y divide-rust">
          {state.matches.map((m) => (
            <li key={m.id} className="py-3">
              <p className="flex items-baseline justify-between gap-3">
                <strong className={m.won ? 'text-bone' : 'text-blood'}>{m.won ? 'You left the table' : 'You stayed'}</strong>
                <span className="text-sm text-ash">{ago.format(m.endedAt)}</span>
              </p>
              <p className="text-ash">
                Against {m.opponent}. {m.reason === 'forfeit' ? 'Ended early.' : `${m.rounds} ${m.rounds === 1 ? 'round' : 'rounds'}, ${Math.max(1, Math.round(m.durationMs / 60_000))} min.`}
              </p>
              <p className="mt-1.5 flex flex-wrap gap-1" aria-hidden>{m.log.map((o) => <SealPip key={o.turnNo} omen={o.omen} />)}</p>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
