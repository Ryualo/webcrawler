import { useState } from 'react';
import { other } from '../../../shared/rules';
import { useNow } from '../../hooks/useNow';
import { connection } from '../../networking/connection';
import { useGame, useMe, usePeer } from '../../stores/game';
import { useUi } from '../../stores/ui';
import { CandlePip, NervePip, SealPip } from '../icons';
import { Button } from '../kit';

const RULES: { at: number; text: React.ReactNode; mark?: React.ReactNode }[] = [
  { at: 0, text: 'This is the Vessel. It is full of sealed omens.', mark: <><SealPip /><SealPip /><SealPip /><SealPip /></> },
  { at: 3_600, text: 'Most are hollow. Some are marked. You will know how many, not which.', mark: <><SealPip omen="hollow" /><SealPip omen="marked" /></> },
  { at: 7_800, text: 'Face it, and the next seal opens on you. If it is hollow, you gain nerve.', mark: <NervePip held /> },
  { at: 12_000, text: 'Turn it, and it opens on them. Nerve makes it worse.', mark: <><CandlePip lit={false} /><CandlePip lit={false} /></> },
  { at: 16_000, text: 'Once a round you may listen, and hear the seal they will have to face. Tell them. Or lie.' },
  { at: 20_300, text: 'Four candles each. Do not let yours go out.', mark: <><CandlePip lit /><CandlePip lit /><CandlePip lit /><CandlePip lit /></> },
];

/** The rules, read to both players at the same moment. */
export function RulesSequence() {
  const g = useGame((s) => s.room!.game);
  const seat = useGame((s) => s.seat);
  const peer = usePeer();
  const now = useNow(150);
  const i = RULES.findLastIndex((r) => now - g.phaseAt >= r.at);
  const r = RULES[Math.max(0, i)];
  const mine = g.skips[seat];
  return (
    <div className="flex w-full max-w-lg flex-col items-center gap-4 text-center" data-testid="rules">
      <div key={i} className="fade min-h-24 rounded-[3px] bg-black/70 px-5 py-3" aria-live="polite">
        {r.mark && <div className="mb-2 flex items-end justify-center gap-1.5" aria-hidden>{r.mark}</div>}
        <p className="font-title text-[clamp(1.35rem,3.6vw,1.9rem)] leading-tight text-balance">{r.text}</p>
      </div>
      <Button className="pointer-events-auto" disabled={mine} onClick={() => connection.send({ t: 'skip' })}>
        {mine ? `Waiting for ${peer?.name ?? 'them'}` : g.skips[other(seat)] ? `${peer?.name ?? 'They'} wants to skip. Skip` : 'Skip'}
      </Button>
    </div>
  );
}

export function Entering() {
  const g = useGame((s) => s.room!.game);
  const now = useNow(200);
  const dt = now - g.phaseAt;
  const text = g.phase === 'finale' ? (dt > 1_600 && dt < 6_400 ? 'Someone is almost out of light.' : '') : dt < 2_300 ? 'The door closes behind you.' : '';
  return text ? <p key={text} className="fade shade font-title text-[clamp(1.5rem,4.5vw,2.4rem)] text-balance text-center">{text}</p> : null;
}

/** The other chair has gone quiet. */
export function Paused() {
  const paused = useGame((s) => s.room!.paused);
  const seat = useGame((s) => s.seat);
  const peer = usePeer();
  const now = useNow(500);
  if (!paused || !paused.missing.includes(other(seat))) return null;
  const wait = Math.max(0, Math.ceil((paused.claimAt - now) / 1_000));
  return (
    <section className="rise plate pointer-events-auto w-full max-w-sm p-5" role="alertdialog" aria-label="Game paused" data-testid="paused">
      <h2 className="font-title text-2xl">{peer?.name ?? 'The other player'} has gone still</h2>
      <p className="mt-1">They lost their connection. The game is paused, and their seat is being kept.</p>
      <Button className="mt-4 w-full" disabled={wait > 0} onClick={() => connection.send({ t: 'claim' })}>
        <span className="num">{wait > 0 ? `End the match in ${wait}s` : 'End the match and win'}</span>
      </Button>
    </section>
  );
}

export function EndScreen() {
  const { room, seat, lastPeer } = useGame();
  const g = room!.game;
  const me = useMe();
  const peer = usePeer();
  const now = useNow(300);
  const [hidden, setHidden] = useState(false);
  const won = g.winner === seat;
  const them = (peer ?? lastPeer)?.name ?? 'Your opponent';
  // The dark comes first.
  if (now - g.phaseAt < 3_900) return null;
  if (hidden) return <Button className="pointer-events-auto" onClick={() => setHidden(false)}>Show result</Button>;
  const tally = (s: 0 | 1) => {
    const mine = g.log.filter((o) => o.actor === s);
    return { faced: mine.filter((o) => o.action === 'face').length, turned: mine.filter((o) => o.action === 'turn').length, taken: g.log.filter((o) => o.target !== s).reduce((n, o) => n + o.lost, 0) };
  };
  const rows = [tally(seat), tally(other(seat))];
  return (
    <section className="fade plate pointer-events-auto max-h-full w-full max-w-md overflow-y-auto p-5 sm:p-6" data-testid="end" data-won={won} aria-live="polite">
      <h2 className={`font-title text-[clamp(2.2rem,7vw,3.2rem)] leading-none ${won ? '' : 'text-blood'}`}>{won ? 'You leave the table' : 'You stay'}</h2>
      <p className="mt-2 text-balance">
        {g.endReason === 'forfeit'
          ? won ? `${them} is gone. Their chair is still warm.` : 'You were away too long.'
          : won ? `When the light came back, ${them}’s chair was empty.` : `${them} walked out. The door closed. The lamp is still on.`}
      </p>
      <table className="num mt-4 w-full text-left">
        <thead className="text-sm text-ash"><tr><th className="font-normal"> </th><th className="pb-1 font-normal">You</th><th className="max-w-24 truncate pb-1 font-normal">{them}</th></tr></thead>
        <tbody>
          {([['Seals faced', 'faced'], ['Seals turned', 'turned'], ['Candles taken', 'taken']] as const).map(([l, k]) => (
            <tr key={k} className="border-t border-rust"><th className="py-1.5 font-normal">{l}</th><td>{rows[0][k]}</td><td>{rows[1][k]}</td></tr>
          ))}
          <tr className="border-t border-rust"><th className="py-1.5 font-normal">Matches won</th><td>{g.score[seat]}</td><td>{g.score[other(seat)]}</td></tr>
        </tbody>
      </table>
      {peer ? (
        <>
          <Button kind={me?.ready ? 'plain' : 'main'} className="mt-5 min-h-12 w-full" onClick={() => connection.send({ t: 'ready', ready: !me?.ready })} data-testid="again">
            {me?.ready ? `Waiting for ${peer.name}` : peer.ready ? `${peer.name} wants to play again. Sit down` : 'Play again'}
          </Button>
        </>
      ) : (
        <p className="mt-4 text-ash">{them} has left. Room {room!.code} stays open for someone else.</p>
      )}
      <div className="mt-2 grid grid-cols-2 gap-2">
        <Button onClick={() => setHidden(true)}>Look around</Button>
        <Button onClick={() => connection.leave()}>Leave</Button>
      </div>
    </section>
  );
}

export function LeaveDialogButton({ children }: { children: React.ReactNode }) {
  const [ask, setAsk] = useState(false);
  const inMatch = useGame((s) => !['lobby', 'over'].includes(s.room!.game.phase));
  if (ask)
    return (
      <div className="plate flex items-center gap-2 p-1.5 pl-3">
        <span className="text-sm">{inMatch ? 'Leaving forfeits the match.' : 'Leave the room?'}</span>
        <Button sound="back" onClick={() => setAsk(false)}>Stay</Button>
        <Button onClick={() => (useUi.setState({ chatOpen: false }), connection.leave())}>Leave</Button>
      </div>
    );
  return <Button className="btn-icon" aria-label="Leave" onClick={() => setAsk(true)}>{children}</Button>;
}
