import { useEffect, useState } from 'react';
import type { JoinResult } from '../../../shared/protocol';
import { roomStatus } from '../../networking/api';
import { connection } from '../../networking/connection';
import { clearSession, lastSession } from '../../networking/session';
import { type Panel, useUi } from '../../stores/ui';
import { Button } from '../kit';

/** The seat from a closed tab, if the room still holds it. */
function useHeldSeat() {
  const [held, set] = useState<JoinResult | null>(null);
  useEffect(() => {
    const s = lastSession();
    if (!s) return;
    let live = true;
    roomStatus(s.code, s.token).then(
      (r) => {
        if (!live) return;
        if (r.seat === null) clearSession();
        else set({ ...s, seat: r.seat });
      },
      () => {},
    );
    return () => void (live = false);
  }, []);
  return held;
}

export function MainMenu() {
  const open = useUi((s) => s.open);
  const held = useHeldSeat();
  const item = (p: Panel, text: string, main = false) => (
    <Button kind={main ? 'main' : 'plain'} sound="select" className="w-full justify-start px-5 short:min-h-11 sm:min-h-13 sm:text-lg" onClick={() => open(p)}>
      {text}
    </Button>
  );
  return (
    <main className="safe absolute inset-0 flex flex-col justify-between bg-linear-to-t from-black/85 via-black/10 to-black/40 short:flex-row short:items-center short:gap-8 short:bg-linear-to-r wide:bg-linear-to-r wide:from-black/80 wide:via-black/30 wide:to-transparent">
      <header className="fade shade px-2 pt-[7dvh] short:min-w-0 short:flex-1 short:pt-0 wide:px-[5vw] wide:pt-[14dvh]">
        <h1 className="tube font-title text-[clamp(3.1rem,15.5vw,7.5rem)] leading-[0.9] short:text-[clamp(2.6rem,8.5vw,4.4rem)] wide:text-[clamp(4.5rem,8.6vw,8.5rem)]">
          LAST<br />CHAMBER
        </h1>
        <p className="label mt-4 text-[clamp(1.05rem,2vw,1.45rem)] text-bone short:mt-2">TWO ENTER. ONE LEAVES THE TABLE.</p>
      </header>
      <div className="fade w-full pb-[2dvh] [animation-delay:0.25s] short:w-72 short:pb-0 sm:max-w-xs wide:mx-[5vw] wide:pb-[8dvh]">
        <nav className="grid gap-2" aria-label="Main menu">
          {held && (
            <Button kind="main" className="w-full justify-start px-5 sm:min-h-13 sm:text-lg" onClick={() => connection.start(held)}>
              RETURN TO ROOM {held.code}
            </Button>
          )}
          {item('create', 'CREATE ROOM', !held)}
          {item('join', 'JOIN ROOM')}
          {item('howto', 'HOW TO PLAY')}
          {item('settings', 'SETTINGS')}
        </nav>
        <button type="button" className="shade mt-2 min-h-11 px-1 text-ash underline underline-offset-4 hover:text-bone" onClick={() => open('history')}>
          Past matches
        </button>
      </div>
    </main>
  );
}
