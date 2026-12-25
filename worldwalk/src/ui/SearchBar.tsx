import { Crosshair, LoaderCircle, MapPin, Search, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { SamplePlace } from '@/app/controller';
import { describeError, isCancelled } from '@/core/errors';
import type { PlaceResult } from '@/data/providers';
import { useApp } from './context';
import { IconButton } from './kit';

type Results = { list: PlaceResult[]; note?: string };

/** Suggestions come from Photon while typing; Enter also asks Nominatim, which doesn't allow search-as-you-type. */
export function SearchBar() {
  const app = useApp();
  const id = useId();
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<Results | null>(null);
  const [active, setActive] = useState(-1);
  const [samples, setSamples] = useState<SamplePlace[]>([]);
  const abort = useRef<AbortController | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    app.samples().then(setSamples, () => undefined);
  }, [app]);

  const run = async (query: string, typing: boolean): Promise<PlaceResult[]> => {
    abort.current?.abort();
    const mine = (abort.current = new AbortController());
    setBusy(true);
    try {
      const r = await app.search(query, { typing, signal: mine.signal });
      if (mine.signal.aborted) return [];
      const note = r.offline ? `Online search did not answer. ${r.results.length ? 'Showing built-in country and city names.' : 'Only countries, larger cities and coordinates can be found right now.'}` : r.results.length ? undefined : typing ? 'No suggestions. Press Enter for a full search.' : 'Nothing found. Check the spelling, or add the city or country.';
      setResults({ list: r.results, note });
      setActive(-1);
      return r.results;
    } catch (error) {
      if (!isCancelled(error)) setResults({ list: [], note: describeError(error) });
      return [];
    } finally {
      if (abort.current === mine) setBusy(false);
    }
  };

  useEffect(() => {
    const q = text.trim();
    if (q.length < 2) {
      abort.current?.abort();
      setBusy(false);
      setResults(null);
      return;
    }
    const t = setTimeout(() => void run(q, true), 280);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  useEffect(() => {
    const away = (e: PointerEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    const slash = (e: globalThis.KeyboardEvent) => {
      if (e.key !== '/' || (e.target as HTMLElement).closest('input, textarea, select')) return;
      e.preventDefault();
      input.current?.focus();
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', slash);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', slash);
    };
  }, []);

  const choose = (p: PlaceResult) => {
    setOpen(false);
    input.current?.blur();
    app.goTo(p);
  };
  const onKey = async (e: KeyboardEvent) => {
    const list = results?.list ?? [];
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setOpen(true);
      if (list.length) setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : list.length) + (a < 0 && e.key === 'ArrowUp' ? 1 : 0)) % list.length);
    } else if (e.key === 'Escape') setOpen(false);
    else if (e.key === 'Enter' && text.trim().length > 1) {
      e.preventDefault();
      if (active >= 0 && list[active]) return choose(list[active]);
      const found = await run(text.trim(), false);
      if (found.length === 1) choose(found[0]);
      else setOpen(true);
    }
  };

  return (
    <div className="search" ref={root}>
      <div className="search-field">
        <Search size={17} strokeWidth={1.75} aria-hidden />
        <input
          ref={input} type="search" role="combobox" aria-expanded={open} aria-controls={id} aria-autocomplete="list" aria-activedescendant={active >= 0 ? `${id}-${active}` : undefined} aria-label="Search for a place"
          placeholder="Search a place or address" autoComplete="off" spellCheck={false} enterKeyHint="search" value={text}
          onChange={(e) => (setText(e.target.value), setOpen(true))} onFocus={() => setOpen(true)} onKeyDown={(e) => void onKey(e)}
        />
        {busy && <LoaderCircle className="spin" size={16} aria-label="Searching" />}
        {text && <IconButton icon={X} label="Clear search" onClick={() => (setText(''), input.current?.focus())} />}
        <IconButton icon={Crosshair} label="Go to my location" onClick={() => app.locate()} />
      </div>
      {open && (
        <div className="search-results">
          {results ? (
            <>
              {results.note && <p className="search-note" role="status">{results.note}</p>}
              <ul id={id} role="listbox" aria-label="Places">
                {results.list.map((p, i) => (
                  <li key={p.id} id={`${id}-${i}`} role="option" aria-selected={i === active} className={i === active ? 'on' : ''} onPointerEnter={() => setActive(i)} onClick={() => choose(p)}>
                    <MapPin size={16} strokeWidth={1.5} aria-hidden />
                    <span>
                      <b>{p.name}</b>
                      <small>{[p.detail, p.kind !== 'coordinates' && p.kind].filter(Boolean).join(' · ')}</small>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            samples.length > 0 && (
              <>
                <p className="search-note">Stored places, open in 3D without a connection</p>
                <ul id={id}>
                  {samples.map((s) => (
                    <li key={s.id}>
                      <button type="button" onClick={() => (setOpen(false), void app.openSample(s))}>
                        <b>{s.name}</b>
                        <small>
                          {s.detail} · {s.buildings} buildings
                        </small>
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )
          )}
        </div>
      )}
    </div>
  );
}
