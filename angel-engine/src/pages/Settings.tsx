import { useState } from 'react'
import { resources, type ResourceMode } from '../app/resources'
import { useApp, type BoardTheme, type Settings } from '../app/store'
import { useChallenge, useCoach } from '../app/session'
import { Board } from '../components/Board'
import { Check, download, Head, Seg } from '../components/ui'

const TIER = { low: 'low: one worker, small hash table', normal: 'normal: separate workers for play, analysis and review', high: 'high: large hash tables and deeper reviews' }

export function SettingsPage() {
  const { settings: s, set, games, exercises, exportProfile, importProfile, reset } = useApp()
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  const [sure, setSure] = useState(false)
  const [pending, setPending] = useState<{ text: string; name: string } | null>(null)
  const act = async (f: () => Promise<string>) => {
    try {
      setNote({ ok: true, text: await f() })
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : String(e) })
    }
  }
  const toggle = (k: keyof Settings) => (v: boolean) => set({ [k]: v })
  const themes: [BoardTheme, string][] = [['patina', 'Patina'], ['slate', 'Slate'], ['walnut', 'Walnut'], ['mono', 'Mono']]
  return (
    <>
      <Head title="Settings">Everything is stored in this browser. Nothing is sent anywhere.</Head>
      <div className="cols">
        <div className="panel">
          <section className="stack">
            <h2>Board</h2>
            <Seg label="Board theme" value={s.board} onChange={(board) => set({ board })} options={themes} />
            <div style={{ maxWidth: 340 }}><Board fen="r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/2N2N2/PPPP1PPP/R1BQK2R w KQkq - 6 5" lastMove="f8c5" label="Board preview" /></div>
            <Check checked={s.showLegal} onChange={toggle('showLegal')}>Highlight legal moves</Check>
            <Check checked={s.coordinates} onChange={toggle('coordinates')}>Show coordinates</Check>
            <Check checked={s.animate} onChange={toggle('animate')}>Animate moves</Check>
          </section>
        </div>
        <div className="stack">
          <div className="panel">
            <section className="stack">
              <h2>Engine</h2>
              <div className="field">
                <span className="label">Device use</span>
                <Seg<ResourceMode> label="Device use" value={s.resource} onChange={(resource) => set({ resource })} options={[['auto', 'Automatic'], ['low', 'Low'], ['normal', 'Normal'], ['high', 'High']]} />
                <span className="small faint">Running at {TIER[resources().tier]}.</span>
              </div>
              <Check checked={s.autoReview} onChange={toggle('autoReview')}>Review finished games automatically<br /><span className="small muted">The player profile, exercises and adaptation all depend on reviews.</span></Check>
            </section>
            <section className="field">
              <span className="label">The coach interrupts after</span>
              <Seg label="Coach interrupts after" value={s.coachStop} onChange={(coachStop) => set({ coachStop })} options={[['inaccuracy', 'Inaccuracies'], ['mistake', 'Mistakes'], ['blunder', 'Blunders only']]} />
            </section>
          </div>
          <div className="panel">
            <section className="stack">
              <h2>Your data</h2>
              <p className="muted">{games.length} games and {exercises.length} exercises.</p>
              <div className="row">
                <button className="btn" onClick={() => void act(async () => { download(`angel-profile-${new Date().toISOString().slice(0, 10)}.json`, await exportProfile(), 'application/json'); return 'Profile exported.' })}>Export profile</button>
              </div>
              <div className="field">
                <label htmlFor="imp">Import a profile</label>
                <input id="imp" type="file" accept="application/json,.json" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) setPending({ text: await f.text(), name: f.name }) }} />
              </div>
              {pending && (
                <div className="note stack">
                  <p>Replace everything stored here with {pending.name}?</p>
                  <div className="row">
                    <button className="btn danger" onClick={() => { const t = pending.text; setPending(null); void act(async () => { await importProfile(t); reload(); return 'Profile imported.' }) }}>Replace my data</button>
                    <button className="btn quiet" onClick={() => setPending(null)}>Keep my data</button>
                  </div>
                </div>
              )}
              {note && <div className={`note${note.ok ? '' : ' error'}`} role="status">{note.text}</div>}
            </section>
            <section className="stack">
              <h3>Start over</h3>
              {sure ? (
                <div className="stack">
                  <p>This deletes all games, exercises, statistics and settings in this browser. It cannot be undone.</p>
                  <div className="row">
                    <button className="btn danger" onClick={() => { setSure(false); void act(async () => { await reset(); reload(); return 'Everything was deleted.' }) }}>Delete everything</button>
                    <button className="btn quiet" onClick={() => setSure(false)}>Cancel</button>
                  </div>
                </div>
              ) : <div><button className="btn" onClick={() => setSure(true)}>Delete all data</button></div>}
            </section>
          </div>
        </div>
      </div>
    </>
  )
}

/** Running games live in the replaced database, so both sessions start again from it. */
function reload() {
  for (const s of [useChallenge, useCoach]) void s.getState().reloadFromStorage()
}
