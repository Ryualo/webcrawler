import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import sans from '@fontsource-variable/instrument-sans/files/instrument-sans-latin-wght-normal.woff2?url';
import mono from '@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2?url';
import '../ui/ui.css';
import { loadFonts } from '../companion/mount';
import { inExtension } from '../core/rpc';
import { Icon, Mark } from '../ui/bits';
import { Camera } from './Camera';
import { Attention, Chats, Notes } from './Library';
import { FirstIntro, IntroButton } from './Intro';
import { Memory } from './Memory';
import { Outline } from './Outline';
import { Popup } from './Popup';
import { Read } from './Read';
import { Research } from './Research';
import { Settings } from './Settings';

const VIEWS: Record<string, [string, string, React.FC]> = {
  read: ['Read', 'read', Read], research: ['Research', 'search', Research], memory: ['Memory', 'brain', Memory], notes: ['Notes', 'save', Notes], chats: ['Conversations', 'chat', Chats],
  outline: ['Outline', 'outline', Outline], attention: ['Attention', 'chart', Attention], camera: ['Camera Mode', 'cam', Camera], settings: ['Settings', 'gear', Settings]
};

function Welcome() {
  return <div className="page text"><FirstIntro /><div className="stack"><Mark size={64} /><h1>SPIDAR is installed</h1><p className="sub">A spider now sits in the corner of the pages you visit. Click it to read the page, ask a question or save a passage. It reads nothing until you ask.</p></div><div className="stack"><h2>Three things to know</h2><Item t="Get free written answers">Summaries work at once by picking the page’s key sentences. For written answers, download a free AI model that runs on this computer, or add your own key. <a href="#settings">Choose in Settings</a></Item><Item t="Memory stays here">What you save is stored on this device with its source, and you can edit, export or delete it.</Item><Item t="The camera is off">Camera Mode is optional and starts only when you turn it on.</Item></div><div className="row wrap"><a className="btn main" href="#read">Try it on a sample</a><a className="btn" href="#settings">Add a model</a><IntroButton /></div></div>;
}
const Item = ({ t, children }: { t: string; children: React.ReactNode }) => <div><h3>{t}</h3><p className="hint">{children}</p></div>;

function App() {
  const get = () => location.hash.slice(1).split('/')[0] || (/options\.html/.test(location.pathname) ? 'settings' : 'read');
  const [view, setView] = useState(get);
  useEffect(() => { const f = () => (setView(get()), scrollTo(0, 0)); addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  const V = VIEWS[view]?.[2] || (view === 'welcome' ? Welcome : Read);
  useEffect(() => { document.title = `${VIEWS[view]?.[0] || 'Welcome'} · SPIDAR`; }, [view]);
  return (
    <div className="app s">
      <nav className="side" aria-label="SPIDAR" data-spidar-ui><div className="brand"><Mark size={26} />SPIDAR</div>{Object.entries(VIEWS).map(([k, [l, i]]) => <a key={k} href={`#${k}`} aria-current={view === k ? 'page' : undefined}><Icon n={i} />{l}</a>)}{!inExtension() && <p className="faint" style={{ marginTop: 'auto', padding: 10 }}>Web preview. Data stays in this browser. <a href="./spidar-extension.zip" style={{ display: 'inline', padding: 0, color: 'var(--accent)' }}>Get the extension</a></p>}</nav>
      <main className="content"><V /></main>
    </div>
  );
}

async function start() {
  document.documentElement.classList.add('spidar-ui');
  document.body.style.cssText = 'margin:0;background:#0d0f12';
  loadFonts(sans, mono);
  if (!inExtension()) (await import('./preview')).mountPreview();
  createRoot(document.getElementById('root')!).render(/popup\.html/.test(location.pathname) ? <Popup /> : <App />);
}
void start();
