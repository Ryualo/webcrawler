/** The introduction film: shown once on the first visit, and again from Settings. */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import film from '../media/intro.mp4?url';
import poster from '../media/intro.jpg?url';
import captions from '../media/intro.vtt?url';
import { Icon } from '../ui/bits';

const KEY = 'spidar-intro-seen';
const seen = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return true; } };
const remember = () => { try { localStorage.setItem(KEY, '1'); } catch { /* storage is off; it will be offered again */ } };

export function Intro({ onClose }: { onClose: () => void }) {
  const v = useRef<HTMLVideoElement>(null), box = useRef<HTMLDialogElement>(null), [state, setState] = useState<'ready' | 'playing' | 'ended' | 'failed'>('ready');
  const close = useCallback(() => { remember(); v.current?.pause(); onClose(); }, [onClose]);
  // Browsers only allow sound after a click, so a refusal just leaves the play button there.
  const play = () => void v.current?.play().catch(() => undefined);
  useEffect(() => {
    box.current?.showModal();
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) play();
  }, []);
  return (
    <dialog ref={box} className="intro s" aria-label="Introduction to SPIDAR" onCancel={(e) => { e.preventDefault(); close(); }}>
      <video ref={v} src={film} poster={poster} controls={state === 'playing'} playsInline preload="auto" onPlay={() => setState('playing')} onEnded={() => { remember(); setState('ended'); }} onError={() => setState('failed')}>
        <track kind="captions" src={captions} srcLang="en" label="English" />
      </video>
      {state === 'ready' && <button className="intro-play" onClick={play}><Icon n="play" /><span>Play the introduction</span></button>}
      {state === 'failed' && <p className="note bad" role="alert">The film could not be played. Nothing else depends on it.</p>}
      {state === 'ended' && <img className="intro-card" src={poster} alt="" />}
      {state === 'ended' && <div className="intro-end"><button className="btn" onClick={() => { v.current!.currentTime = 0; play(); }}>Watch again</button><button className="btn main" onClick={close}>Get started</button></div>}
      {state !== 'ended' && <button className="btn intro-skip" onClick={close}>{state === 'failed' ? 'Close' : 'Skip'}</button>}
    </dialog>
  );
}

/** On the welcome page: opens by itself the first time. */
export function FirstIntro() {
  const [open, setOpen] = useState(() => !seen());
  return open ? <Intro onClose={() => setOpen(false)} /> : null;
}

export function IntroButton({ children = 'Watch the introduction', className = 'btn' }: { children?: React.ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  return <><button type="button" className={className} onClick={() => setOpen(true)}><Icon n="play" />{children}</button>{open && <Intro onClose={() => setOpen(false)} />}</>;
}
