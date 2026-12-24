import { Component, useEffect, type ReactNode } from 'react'
import { href, PAGES, useRoute, type Page } from './app/router'
import { useChallenge, useCoach } from './app/session'
import { useApp } from './app/store'
import { Icon } from './components/icons'
import { Analysis } from './pages/Analysis'
import { Challenge } from './pages/Challenge'
import { Coach } from './pages/Coach'
import { Dashboard } from './pages/Dashboard'
import { Development } from './pages/Development'
import { Openings } from './pages/Openings'
import { SettingsPage } from './pages/Settings'
import { Training } from './pages/Training'

const VIEW: Record<Page, (p: { arg: string }) => ReactNode> = {
  dashboard: () => <Dashboard />, challenge: () => <Challenge />, coach: () => <Coach />, analysis: ({ arg }) => <Analysis arg={arg} />,
  training: ({ arg }) => <Training arg={arg} />, openings: () => <Openings />, development: ({ arg }) => <Development arg={arg} />, settings: () => <SettingsPage />,
}

class Boundary extends Component<{ children: ReactNode; page: string }, { error: Error | null }> {
  state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error) {
    return { error }
  }
  componentDidUpdate(p: { page: string }) {
    if (p.page !== this.props.page && this.state.error) this.setState({ error: null })
  }
  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="empty">
        <h1>This page ran into a problem</h1>
        <p>{this.state.error.message}. Your saved games are not affected.</p>
        <button className="btn" onClick={() => location.reload()}>Reload</button>
      </div>
    )
  }
}

export function App() {
  const { status, error, load, review } = useApp()
  const { page, arg } = useRoute()
  useEffect(() => void load(), [load])
  useEffect(() => {
    if (status === 'ready') {
      void useChallenge.getState().restore()
      void useCoach.getState().restore()
    }
  }, [status])
  useEffect(() => {
    document.title = `${PAGES.find(([p]) => p === page)![1]} · Angel Engine`
    scrollTo(0, 0)
  }, [page])

  if (status !== 'ready') {
    return (
      <div className="loading">
        <img src="./angel.svg" alt="" />
        {status === 'loading' ? <p>Loading your games…</p> : (
          <>
            <h1>Angel cannot open its storage</h1>
            <p>{error || 'Private browsing windows may block it.'}</p>
            <button className="btn" onClick={() => location.reload()}>Try again</button>
          </>
        )}
      </div>
    )
  }
  const View = VIEW[page]
  return (
    <div className="shell">
      <nav className="nav" aria-label="Main">
        <div className="brand"><img src="./angel.svg" alt="" />Angel</div>
        <ul>
          {PAGES.map(([p, label, short]) => (
            <li key={p}><a href={href(p)} aria-label={label} aria-current={p === page ? 'page' : undefined}><Icon name={p} /><span className="full">{label}</span><span className="short">{short ?? label}</span></a></li>
          ))}
        </ul>
        <div className="status" aria-live="polite">
          {review && (
            <div className="stack tight">
              {review.stage === 'moves' ? 'Reviewing your last game' : 'Building exercises'}
              <progress max={review.total || 1} value={review.done} aria-label="Review progress" />
            </div>
          )}
        </div>
      </nav>
      <main className="main">
        <Boundary page={page}><View arg={arg} /></Boundary>
      </main>
    </div>
  )
}
