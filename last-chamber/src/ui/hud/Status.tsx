import { type Seat, START_CANDLES, MAX_NERVE, TURN_MS, other } from '../../../shared/rules';
import type { PlayerView } from '../../../shared/protocol';
import { useNow } from '../../hooks/useNow';
import { useGame, useMe, usePeer } from '../../stores/game';
import { CandlePip, NervePip, SealPip } from '../icons';

export function PlayerStatus({ who, you, active }: { who: PlayerView | null; you?: boolean; active: boolean }) {
  if (!who) return null;
  return (
    <section className="shade min-w-0" aria-label={you ? 'You' : who.name} data-testid={you ? 'me' : 'peer'}>
      <h2 className={`label max-w-[34vw] truncate text-lg leading-tight ${active ? 'text-wax' : 'text-bone'}`}>{you ? 'You' : who.name}</h2>
      <div className="mt-1 flex items-end gap-1" role="img" aria-label={`${who.candles} of ${START_CANDLES} candles, ${who.nerve} nerve`}>
        {Array.from({ length: START_CANDLES }, (_, i) => <CandlePip key={i} lit={i < who.candles} />)}
        <span className="w-1.5" />
        {Array.from({ length: MAX_NERVE }, (_, i) => <NervePip key={i} held={i < who.nerve} />)}
      </div>
    </section>
  );
}

/** Whose turn, how long, what is left in the Vessel. */
export function TurnPanel() {
  const g = useGame((s) => s.room!.game);
  const paused = useGame((s) => !!s.room!.paused);
  const seat = useGame((s) => s.seat);
  const whisper = useGame((s) => s.whisper);
  const me = useMe();
  const peer = usePeer();
  const now = useNow(200);
  const name = (s: Seat) => (s === seat ? 'You' : (peer?.name ?? 'They'));
  const p = g.pending;
  const o = g.outcome;
  let line = '';
  let sub = '';
  switch (g.phase) {
    case 'selection': line = now - g.phaseAt < 3_800 ? 'The needle chooses who begins' : g.turn === seat ? 'You begin' : `${name(g.turn)} begins`; break;
    case 'round': line = `Round ${g.round}`; sub = `${g.sealsTotal} seals. ${g.markedLeft} are marked.`; break;
    case 'turn': line = g.turn === seat ? 'Your turn' : `${name(g.turn)} is deciding`; break;
    case 'resolving': line = p!.action === 'face' ? (p!.actor === seat ? 'You face it' : `${name(p!.actor)} faces it`) : p!.actor === seat ? `You turn it on ${name(p!.target)}` : `${name(p!.actor)} turns it on you`; break;
    case 'outcome': {
      const you = o!.target === seat;
      if (o!.omen === 'marked') {
        line = 'Marked';
        sub = `${you ? 'You lose' : `${name(o!.target)} loses`} ${o!.lost === 1 ? 'a candle' : `${o!.lost} candles`}.`;
      } else {
        line = 'Hollow';
        sub = o!.nerveGained ? `${name(o!.actor)} ${o!.actor === seat ? 'gain' : 'gains'} nerve.` : o!.nerveSpent ? `${o!.actor === seat ? 'Your' : `${name(o!.actor)}’s`} nerve is spent for nothing.` : 'Nothing happens.';
      }
      if (o!.timedOut) sub = `Time ran out. ${sub}`;
      break;
    }
  }
  if (!line) return null;
  const left = g.phase === 'turn' && g.deadline && !paused ? Math.max(0, g.deadline - now) : null;
  const known = whisper && g.round === whisper.round && whisper.seal >= g.opened.length ? whisper : null;
  return (
    <section className="shade flex flex-col items-center gap-1.5 text-center" data-testid="turn" data-phase={g.phase}>
      <p key={line} aria-live="polite" className={`fade font-title text-[clamp(1.5rem,4.6vw,2.5rem)] leading-none short:text-2xl ${g.phase === 'outcome' && o!.omen === 'marked' ? 'text-blood' : ''}`}>{line}</p>
      {sub && <p>{sub}</p>}
      {left !== null && (
        <div className="flex w-44 items-center gap-2" role="timer" aria-label={`${Math.ceil(left / 1_000)} seconds left`}>
          <div className="h-[3px] flex-1 bg-black/70"><div className={`h-full origin-left ${left < 10_000 ? 'bg-blood' : 'bg-bone'}`} style={{ transform: `scaleX(${left / TURN_MS})`, transition: 'transform .2s linear' }} /></div>
          <span className="num label w-5 text-right">{Math.ceil(left / 1_000)}</span>
        </div>
      )}
      {g.sealsTotal > 0 && g.phase !== 'selection' && (
        <div className="flex items-center gap-1" role="img" aria-label={`${g.sealsLeft} seals left, ${g.markedLeft} marked`}>
          {Array.from({ length: g.sealsTotal }, (_, i) => (
            <span key={i} className={known?.seal === i ? 'relative after:absolute after:-bottom-1 after:left-0 after:h-0.5 after:w-full after:bg-wax' : ''}><SealPip omen={g.opened[i]} next={i === g.opened.length} /></span>
          ))}
          <span className="num ml-2 text-sm">{g.markedLeft} of {g.sealsLeft} left are marked</span>
        </div>
      )}
      {known && g.phase === 'turn' && me && (
        <p className="text-wax" data-testid="whisper">
          {known.seal === g.opened.length ? 'You heard this one:' : 'You heard the one after this:'} <strong>{known.omen}</strong>
        </p>
      )}
    </section>
  );
}

/** Both players' lives, for a glance. */
export function useActive() {
  const g = useGame((s) => s.room!.game);
  const seat = useGame((s) => s.seat);
  const on = g.phase === 'turn' || g.phase === 'resolving';
  return { me: on && g.turn === seat, peer: on && g.turn === other(seat) };
}
