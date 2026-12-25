import { useEffect, useRef, useState } from 'react';
import { type Action, candlesLost, damageOf } from '../../../shared/rules';
import { synth } from '../../audio/synth';
import { useKeys } from '../../hooks/useKeys';
import { connection } from '../../networking/connection';
import { useGame, useMe, usePeer } from '../../stores/game';
import { Button } from '../kit';

const plural = (n: number, w: string) => (n === 1 ? `a ${w}` : `${n} ${w}s`);

/** Choose, then confirm. The server decides whether it counts, and what happens. */
export function Actions() {
  const g = useGame((s) => s.room!.game);
  const seat = useGame((s) => s.seat);
  const blocked = useGame((s) => !!s.room!.paused || s.connection !== 'open');
  const me = useMe();
  const peer = usePeer();
  const [choice, setChoice] = useState<Action | null>(null);
  const [sent, setSent] = useState(false);
  const id = useRef('');
  const mine = g.phase === 'turn' && g.turn === seat;

  useEffect(() => {
    setChoice(null);
    setSent(false);
    id.current = crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
  }, [g.turnNo, g.phase, g.match]);
  useEffect(() => {
    if (!sent) return;
    // If the answer never came the same action can be sent again; the server ignores repeats.
    const t = setTimeout(() => setSent(false), 3_000);
    return () => clearTimeout(t);
  }, [sent]);

  const canListen = mine && !blocked && !!me && me.whispers > 0 && g.sealsLeft > 1;
  const listen = () => {
    if (!canListen) return;
    synth.whisperTo();
    connection.send({ t: 'listen', turnNo: g.turnNo });
  };
  const choose = (a: Action | null) => mine && !blocked && !sent && setChoice(a);
  const confirm = () => {
    if (!choice || blocked || sent) return;
    setSent(true);
    connection.send({ t: 'act', action: choice, turnNo: g.turnNo, id: id.current });
  };
  useKeys((e) => {
    if (!mine) return;
    if (e.code === 'Digit1') choose('face');
    else if (e.code === 'Digit2') choose('turn');
    else if (e.code === 'Digit3') listen();
    else if (e.code === 'Enter' && choice && !(e.target as HTMLElement).closest?.('button')) confirm();
    else if (e.code === 'Backspace') setChoice(null);
    else return;
    e.preventDefault();
  });

  if (!mine || !me) return null;
  const power = candlesLost(damageOf('turn', me.nerve), peer?.candles ?? 4);
  const them = peer?.name ?? 'them';
  return (
    <section className="rise plate pointer-events-auto w-full max-w-xl p-2 sm:p-2.5" aria-label="Your decision" data-testid="actions">
      {choice ? (
        <div className="grid grid-cols-[1fr_auto] items-center gap-2 sm:gap-3">
          <p className="col-span-2 px-1 sm:col-span-1">
            {choice === 'face' ? 'Open the next seal on yourself?' : `Turn the next seal on ${them}?`}
            <span className="block text-sm text-ash">{choice === 'face' ? 'If it is marked, you lose a candle.' : `If it is marked, they lose ${plural(power, 'candle')}.${me.nerve ? ' Your nerve is spent either way.' : ''}`}</span>
          </p>
          <div className="col-span-2 grid grid-cols-[auto_1fr] gap-2 sm:col-span-1">
            <Button sound="back" onClick={() => setChoice(null)} disabled={sent}>Back</Button>
            <Button kind="main" sound={null} className="min-h-12" onClick={confirm} disabled={blocked || sent} data-testid="confirm">{choice === 'face' ? 'Face it' : 'Turn it'}</Button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
          <Option k="1" title="Face it" text={me.nerve < 2 ? 'On yourself. Hollow gives nerve.' : 'On yourself. Your nerve is full.'} onClick={() => choose('face')} disabled={blocked} />
          <Option k="2" title="Turn it" text={`On ${them}. Marked takes ${plural(power, 'candle')}.`} onClick={() => choose('turn')} disabled={blocked} />
          <Option k="3" title="Listen" text={me.whispers < 1 ? 'Used this round.' : g.sealsLeft < 2 ? 'Nothing after this one.' : 'Hear the seal after this one.'} onClick={listen} disabled={!canListen} />
        </div>
      )}
    </section>
  );
}

function Option({ k, title, text, onClick, disabled }: { k: string; title: string; text: string; onClick: () => void; disabled?: boolean }) {
  return (
    <Button sound={title === 'Listen' ? null : 'select'} className="min-h-16 flex-col gap-0.5! px-2! py-2! short:min-h-12 short:py-1!" onClick={onClick} disabled={disabled} data-testid={title.toLowerCase().replace(' ', '-')}>
      <span className="text-lg leading-tight"><kbd className="num mr-1.5 font-sans text-xs font-normal text-ash touch:hidden">{k}</kbd>{title}</span>
      <span className="max-w-full overflow-hidden font-sans text-[0.8125rem] leading-tight font-normal text-ash [overflow-wrap:anywhere] short:hidden">{text}</span>
    </Button>
  );
}
