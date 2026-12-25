import { useEffect, useRef, useState } from 'react';
import { type Appearance, BODIES, DYES, OUTFITS } from '../../shared/characters';
import type { PlayerView } from '../../shared/protocol';
import { connection } from '../networking/connection';
import { useView } from '../scenes/view';
import { useGame, useMe, usePeer } from '../stores/game';
import { toast, useUi } from '../stores/ui';
import { Icon } from './icons';
import { Button, Choice } from './kit';
import { useProfile } from './menu/profile';

async function copy(text: string, done: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast(done);
  } catch {
    toast('Copying is blocked here. Select the code and copy it by hand.');
  }
}

function Invite({ code }: { code: string }) {
  const link = `${location.origin}/?room=${code}`;
  const share = async () => {
    try {
      if (navigator.share) await navigator.share({ title: 'LAST CHAMBER', text: `Sit down across from me. Room ${code}.`, url: link });
      else await copy(link, 'Link copied');
    } catch (e) {
      if ((e as Error).name !== 'AbortError') await copy(link, 'Link copied');
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <div>
        <p className="text-sm text-ash">Room code</p>
        <p data-testid="room-code" className="num font-label text-4xl leading-none font-semibold tracking-[0.16em] select-text">{code}</p>
      </div>
      <div className="ml-auto flex gap-2">
        <Button className="px-3!" onClick={() => void copy(code, 'Code copied')}><Icon name="copy" size={18} />Copy code</Button>
        <Button className="px-3!" onClick={() => void share()}><Icon name="share" size={18} />Share link</Button>
      </div>
    </div>
  );
}

function Seat({ who, you }: { who: PlayerView | null; you?: boolean }) {
  return (
    <li className="flex items-baseline justify-between gap-3 py-2">
      <span className={`truncate ${who ? '' : 'text-ash'}`}>
        {who?.name ?? 'Empty chair'}
        {you && <span className="text-ash"> (you)</span>}
      </span>
      <span className={`flex-none text-sm ${who?.ready ? 'text-wax' : 'text-ash'}`}>
        {!who ? 'Waiting for someone' : !who.connected ? 'Disconnected' : who.ready ? 'Ready' : 'Not ready'}
      </span>
    </li>
  );
}

export function Lobby() {
  const code = useGame((s) => s.room!.code);
  const me = useMe();
  const peer = usePeer();
  const focus = useView((s) => s.focus);
  const open = useUi((s) => s.open);
  const [look, setLook] = useState(false);
  useEffect(() => void useView.setState({ focus: 'self' }), []);
  // Glance at whoever just sat down.
  useEffect(() => {
    if (!peer) return void (useView.getState().focus === 'peer' && useView.setState({ focus: 'self' }));
    useView.setState({ focus: 'peer' });
    const t = setTimeout(() => useView.getState().focus === 'peer' && useView.setState({ focus: 'self' }), 4_500);
    return () => clearTimeout(t);
  }, [!peer]);
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    const measure = () => {
      const r = panel.current!.getBoundingClientRect();
      // Beside the panel if there is room, above it otherwise.
      useView.setState({ inset: innerWidth - r.right > 300 ? { x: r.right, y: 0 } : { x: 0, y: innerHeight - r.top } });
    };
    const o = new ResizeObserver(measure);
    o.observe(panel.current!);
    o.observe(document.body);
    return () => o.disconnect();
  }, []);
  const [worn, setWorn] = useState<Appearance>(() => me?.appearance ?? useProfile.getState().appearance);
  if (!me) return null;
  const wear = (a: Partial<Appearance>) => {
    // Built on the last choice, not the last reply, so quick changes do not undo each other.
    const appearance = { ...worn, ...a };
    setWorn(appearance);
    useProfile.setState({ appearance });
    connection.send({ t: 'appearance', appearance });
    useView.setState({ focus: 'self' });
  };
  return (
    <main className="safe pointer-events-none absolute inset-0 flex flex-col justify-end wide:justify-center short:justify-center">
      <section ref={panel} className="fade plate pointer-events-auto max-h-[62dvh] w-full overflow-y-auto overscroll-contain p-4 sm:max-w-md sm:p-5 short:max-h-full wide:ml-[4vw] wide:max-h-[calc(100dvh-2rem)]" aria-label="Waiting room">
        <Invite code={code} />
        <ul className="mt-3 divide-y divide-rust border-y border-rust" aria-live="polite">
          <Seat who={me} you />
          <Seat who={peer} />
        </ul>
        <div className="mt-3 flex flex-wrap gap-1.5">
          <Button aria-expanded={look} onClick={() => setLook(!look)} className="grow">{look ? 'Done with appearance' : 'Change appearance'}</Button>
          {peer && <Button aria-pressed={focus === 'peer'} onClick={() => useView.setState({ focus: focus === 'peer' ? 'self' : 'peer' })}>{focus === 'peer' ? 'Look at yourself' : 'Look at them'}</Button>}
        </div>
        {look && (
          <div className="mt-3 grid gap-3">
            <Choice label="Person" value={worn.body} options={BODIES} onChange={(body) => wear({ body })} />
            <Choice label="Clothing" value={worn.outfit} options={OUTFITS} onChange={(outfit) => wear({ outfit })} />
            <Choice label="Colour" value={worn.dye} options={DYES.map((d) => ({ id: d.id, label: d.label, swatch: d.color }))} onChange={(dye) => wear({ dye })} />
          </div>
        )}
        <Button kind={me.ready ? 'plain' : 'main'} sound="select" className="mt-4 min-h-13 w-full text-lg" onClick={() => connection.send({ t: 'ready', ready: !me.ready })}>
          {me.ready ? 'Not ready after all' : 'Ready'}
        </Button>
        <p className="mt-2 text-sm text-ash">
          {me.ready ? (peer ? `Waiting for ${peer.name}.` : 'Waiting for someone to join.') : 'The door closes when both of you are ready.'} Headphones help.
        </p>
        <div className="mt-2 flex gap-4 text-ash">
          <button type="button" className="min-h-11 underline underline-offset-4 hover:text-bone" onClick={() => open('howto')}>How to play</button>
          <button type="button" className="min-h-11 underline underline-offset-4 hover:text-bone" onClick={() => connection.leave()}>Leave room</button>
        </div>
      </section>
    </main>
  );
}
