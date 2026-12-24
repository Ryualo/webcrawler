import { type FormEvent, useEffect, useRef, useState } from 'react';
import { CHAT_MAX, type ChatMessage, REACTIONS, type Reaction } from '../../../shared/protocol';
import { useKeys } from '../../hooks/useKeys';
import { serverNow } from '../../networking/clock';
import { connection } from '../../networking/connection';
import { useGame, useMe, usePeer } from '../../stores/game';
import { useUi } from '../../stores/ui';
import { Icon } from '../icons';
import { Button } from '../kit';

const time = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
const LABEL: Record<Reaction, string> = { nod: 'Nod', shake: 'Shake head', tap: 'Tap table', lean: 'Lean in', stare: 'Stare', sigh: 'Exhale' };

export function ChatToggle() {
  const { chatOpen, unread, set } = useUi();
  useKeys((e) => {
    if (e.code !== 'KeyT') return;
    e.preventDefault();
    if (document.pointerLockElement) document.exitPointerLock();
    set({ chatOpen: true, unread: 0 });
  });
  return (
    <Button className="relative min-h-13 w-13! touch:min-h-16 touch:w-16!" kind="plain" aria-expanded={chatOpen} aria-label={unread ? `Chat, ${unread} unread` : 'Chat'} onClick={() => set({ chatOpen: !chatOpen, unread: 0 })} data-testid="chat-toggle">
      <Icon name="chat" />
      {unread > 0 && <span className="num absolute -top-1.5 -right-1.5 grid h-5 min-w-5 place-items-center rounded-full bg-wax px-1 text-xs font-semibold text-ink">{unread}</span>}
    </Button>
  );
}

/** The last thing they said, for a few seconds, while the chat is closed. */
export function ChatPreview() {
  const last = useGame((s) => s.chat.at(-1));
  const seat = useGame((s) => s.seat);
  const open = useUi((s) => s.chatOpen);
  const peer = usePeer();
  const [shown, setShown] = useState<ChatMessage | null>(null);
  useEffect(() => {
    if (!last || open || last.seat === seat || serverNow() - last.at > 6_000) return setShown(null);
    setShown(last);
    const t = setTimeout(() => setShown(null), 6_000);
    return () => clearTimeout(t);
  }, [last, open, seat]);
  if (!shown) return null;
  return (
    <button type="button" className="rise plate pointer-events-auto max-w-[min(20rem,70vw)] px-3 py-2 text-left" onClick={() => useUi.setState({ chatOpen: true, unread: 0 })}>
      <span className="line-clamp-3 [overflow-wrap:anywhere]"><strong className="font-medium text-ash">{peer?.name ?? 'They'}</strong> {shown.text ?? REACTIONS[shown.reaction!]}</span>
    </button>
  );
}

export function ChatPanel() {
  const { chatOpen, set } = useUi();
  const chat = useGame((s) => s.chat);
  const seat = useGame((s) => s.seat);
  const last = useGame((s) => s.lastPeer);
  const me = useMe();
  const [text, setText] = useState('');
  const list = useRef<HTMLOListElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => void list.current?.scrollTo({ top: list.current.scrollHeight }), [chat, chatOpen]);
  // On a phone this would throw the keyboard up over the room.
  useEffect(() => void (chatOpen && matchMedia('(pointer: fine)').matches && input.current?.focus()), [chatOpen]);
  if (!chatOpen) return null;
  const close = () => set({ chatOpen: false, unread: 0 });
  const send = (e: FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    connection.send({ t: 'chat', text: t });
    setText('');
  };
  return (
    <section aria-label="Chat" data-testid="chat" onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), close())} className="rise plate pointer-events-auto flex max-h-[min(24rem,52dvh)] w-full flex-col short:max-h-[calc(100dvh-1.5rem)] sm:w-80">
      <header className="flex items-center justify-between border-b border-rust pl-3">
        <h2 className="label">Between the two of you</h2>
        <Button kind="bare" sound="back" className="btn-icon" aria-label="Close chat" onClick={close}><Icon name="close" size={18} /></Button>
      </header>
      <ol ref={list} aria-live="polite" className="min-h-16 flex-1 overflow-y-auto overscroll-contain px-3 py-2 select-text">
        {!chat.length && <li className="text-ash">Nothing said yet.</li>}
        {chat.map((m) => (
          <li key={m.id} className={`py-1 [overflow-wrap:anywhere] ${m.reaction ? 'text-ash italic' : ''}`}>
            <time className="num mr-2 text-xs text-ash not-italic" dateTime={new Date(m.at).toISOString()}>{time.format(m.at)}</time>
            <strong className={`font-medium not-italic ${m.seat === seat ? 'text-ash' : 'text-wax'}`}>{m.seat === seat ? (me?.name ?? 'You') : (last?.name ?? 'They')}</strong>{' '}
            {m.text ?? REACTIONS[m.reaction!]}
          </li>
        ))}
      </ol>
      <div className="flex gap-1 overflow-x-auto border-t border-rust px-2 py-1.5" role="group" aria-label="Gestures">
        {(Object.keys(REACTIONS) as Reaction[]).map((r) => (
          <button key={r} type="button" className="label min-h-10 flex-none rounded-[3px] px-2 text-ash hover:bg-white/10 hover:text-bone" onClick={() => connection.send({ t: 'react', reaction: r })}>{LABEL[r]}</button>
        ))}
      </div>
      <form onSubmit={send} className="flex gap-1.5 border-t border-rust p-1.5">
        <input ref={input} className="field" aria-label="Message" placeholder="Say something" maxLength={CHAT_MAX} value={text} onChange={(e) => setText(e.target.value)} enterKeyHint="send" autoComplete="off" />
        <Button type="submit" sound={null} className="btn-icon" aria-label="Send" disabled={!text.trim()}><Icon name="send" size={20} /></Button>
      </form>
    </section>
  );
}
