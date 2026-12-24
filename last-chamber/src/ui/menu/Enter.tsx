import { type FormEvent, useState } from 'react';
import { CODE_LENGTH, NAME_MAX, isCode, normalizeCode } from '../../../shared/protocol';
import { audio } from '../../audio/engine';
import { createRoom, joinRoom } from '../../networking/api';
import { connection } from '../../networking/connection';
import { useUi } from '../../stores/ui';
import { Button, Dialog } from '../kit';
import { useProfile } from './profile';

/** Accepts a bare code or a whole pasted invitation link. */
const readCode = (text: string) => normalizeCode(/[?&]room=([A-Za-z0-9]+)/.exec(text)?.[1] ?? text);

export function Enter({ mode }: { mode: 'create' | 'join' }) {
  const { joinCode, set, open } = useUi();
  const { name, appearance } = useProfile();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    audio.unlock();
    const n = name.trim();
    if (!n) return setError('Give a name first. The other player will see it.');
    if (mode === 'join' && !isCode(joinCode)) return setError(`A room code is ${CODE_LENGTH} characters. It never contains 0, O, 1, I or L.`);
    setBusy(true);
    setError('');
    try {
      const s = mode === 'create' ? await createRoom(n, appearance) : await joinRoom(joinCode, n, appearance);
      useProfile.setState({ name: n });
      set({ panel: null, joinCode: '' });
      connection.start(s);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <Dialog title={mode === 'create' ? 'Create a room' : 'Join a room'} onClose={() => open(null)}>
      <form onSubmit={submit} noValidate className="grid gap-4">
        {mode === 'join' && (
          <label className="grid gap-1.5">
            Room code
            <input
              className="field num font-label text-3xl font-semibold tracking-[0.22em] uppercase"
              value={joinCode}
              onChange={(e) => set({ joinCode: readCode(e.target.value) })}
              autoFocus={!joinCode}
              autoComplete="off"
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              aria-invalid={!!error}
            />
          </label>
        )}
        <label className="grid gap-1.5">
          Your name
          <input className="field" value={name} maxLength={NAME_MAX} autoFocus={mode === 'create' || !!joinCode} autoComplete="nickname" onChange={(e) => useProfile.setState({ name: e.target.value })} />
        </label>
        {error && <p role="alert" className="text-blood">{error}</p>}
        <Button type="submit" kind="main" disabled={busy}>
          {busy ? 'Opening the door' : mode === 'create' ? 'Create room' : 'Join room'}
        </Button>
        {mode === 'create' && <p className="text-sm text-ash">You get a six-character code and a link. Only one other person can use it.</p>}
      </form>
    </Dialog>
  );
}
