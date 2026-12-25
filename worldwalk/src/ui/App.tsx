import { BookOpen, FolderOpen, Globe2, Layers, Library, LoaderCircle, Settings2, WifiOff, X, type LucideIcon } from 'lucide-react';
import { Component, lazy, Suspense, useEffect, useRef, type ReactNode } from 'react';
import type { AppController } from '@/app/controller';
import type { PanelId } from '@/app/store';
import { AreaCard, AreaPanel, ItemChip, MapBuildingPanel, SceneBuildingPanel } from './BuildingPanel';
import { AppContext, useApp, useAppState } from './context';
import { MapHud } from './Hud';
import { Button, ClassBadge, IconButton } from './kit';
import { useLayout } from './layout';
import { MapStage } from './MapStage';
import { AboutPanel } from './panels/AboutPanel';
import { LayersPanel } from './panels/LayersPanel';
import { ProjectsPanel } from './panels/ProjectsPanel';
import { SearchBar } from './SearchBar';
import { WalkHud } from './WalkHud';

const PlanEditor = lazy(() => import('./PlanEditor').then((m) => ({ default: m.PlanEditor })));
const LibraryPanel = lazy(() => import('./panels/LibraryPanel').then((m) => ({ default: m.LibraryPanel })));
const SettingsPanel = lazy(() => import('./panels/SettingsPanel').then((m) => ({ default: m.SettingsPanel })));

const NAV: { id: PanelId; label: string; icon: LucideIcon }[] = [
  { id: 'layers', label: 'Layers', icon: Layers },
  { id: 'projects', label: 'Projects', icon: FolderOpen },
  { id: 'library', label: 'Library', icon: Library },
  { id: 'settings', label: 'Settings', icon: Settings2 },
  { id: 'about', label: 'Reading it', icon: BookOpen },
];

export function App({ controller }: { controller: AppController }) {
  return (
    <AppContext value={controller}>
      <Boundary>
        <Shell />
      </Boundary>
    </AppContext>
  );
}

/** A fault in one panel must not leave a blank page. */
class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="app">
        <div className="stage-message" role="alert">
          <h2>Something went wrong</h2>
          <p>The view stopped working. Saved projects are kept in this browser.</p>
          <Button tone="primary" onClick={() => location.reload()}>Reload</Button>
        </div>
      </div>
    );
  }
}

function Shell() {
  const layout = useLayout();
  const { view, mode, planOpen, selectedId, selection, panel, tool, openId } = useAppState((s) => ({
    view: s.view, mode: s.mode, planOpen: s.planOpen, selectedId: s.selectedId, selection: !!s.selection, panel: s.panel, tool: s.tool, openId: s.openId,
  }));
  const walking = view === 'scene' && mode === 'walk';
  const plan = view === 'scene' && planOpen && openId;
  // On a phone one sheet at a time; the menu's sheet wins because it was asked for last.
  const side = !walking && !plan && tool === 'none' && !(panel && layout.panels === 'sheet');
  return (
    <div className="app" data-layout={layout.kind} data-nav={layout.nav} data-panels={layout.panels} data-view={view} data-walking={walking || undefined} data-plan={(plan && layout.plan) || undefined}>
      <MapStage />
      <SceneStage />
      {!walking && <Navigation labelled={layout.nav !== 'rail'} />}
      {!walking && tool === 'none' && (view === 'map' ? <SearchBar /> : <SceneBar />)}
      {view === 'map' && <MapHud compact={layout.kind === 'mobile'} />}
      {panel && !walking && !plan && <LeftPanel id={panel} />}
      {side && view === 'map' && (selection ? <MapBuildingPanel /> : <AreaCard />)}
      {side && view === 'scene' && (selectedId ? <SceneBuildingPanel key={selectedId} /> : <AreaPanel />)}
      {walking && <WalkHud />}
      {plan && (
        <Suspense fallback={null}>
          <PlanEditor key={openId} />
        </Suspense>
      )}
      {view === 'scene' && <ItemChip />}
      <Status />
    </div>
  );
}

function LeftPanel({ id }: { id: PanelId }) {
  const P = { layers: LayersPanel, projects: ProjectsPanel, library: LibraryPanel, settings: SettingsPanel, about: AboutPanel }[id];
  return (
    <Suspense fallback={null}>
      <P />
    </Suspense>
  );
}

function Navigation({ labelled }: { labelled: boolean }) {
  const app = useApp();
  const panel = useAppState((s) => s.panel);
  return (
    <nav className="nav" aria-label="Main">
      <button type="button" className="brand" aria-label="WORLDWALK, go to the map" onClick={() => (app.setPanel(null), app.showMap())}>
        <Globe2 size={21} strokeWidth={1.5} aria-hidden />
        <span>World</span>
      </button>
      {NAV.map(({ id, label, icon: Icon }) => (
        <button type="button" key={id} aria-pressed={panel === id} aria-label={label} title={labelled ? undefined : label} onClick={() => app.setPanel(panel === id ? null : id)}>
          <Icon size={20} strokeWidth={1.5} aria-hidden />
          <span>{label}</span>
        </button>
      ))}
    </nav>
  );
}

function SceneBar() {
  const app = useApp();
  const { label, project, save, cls, cut } = useAppState((s) => ({ label: s.area?.label ?? '', project: s.project?.name, save: s.saveState, cls: s.openId && s.cut !== null ? s.interiors[s.openId]?.classification : undefined, cut: s.cut }));
  return (
    <div className="scene-bar">
      <Button icon={Globe2} onClick={() => app.showMap()}>
        Map
      </Button>
      <span className="scene-title">
        <b>{project ?? label}</b>
        <small>{project ? { saved: 'Saved', saving: 'Saving…', unsaved: 'Saving soon', failed: 'Not saved' }[save] : 'Not saved'}</small>
      </span>
      {cls && cut !== null && <ClassBadge of={cls} />}
    </div>
  );
}

function SceneStage() {
  const app = useApp();
  const host = useRef<HTMLDivElement>(null);
  const { view, state, open } = useAppState((s) => ({ view: s.view, state: s.scene3d, open: !!s.openId }));
  useEffect(() => app.mountScene(host.current!), [app]);
  return (
    <div className="stage scene-stage" hidden={view !== 'scene'} data-testid="scene-stage" data-state={state}>
      <div className="scene-host" ref={host} />
      {state === 'lost' && (
        <div className="stage-message" role="alert">
          <h2>Graphics were interrupted</h2>
          <p>The browser is restoring them. If nothing happens, rebuild the view. Your work is kept.</p>
          <Button tone="primary" onClick={() => void app.rebuildScene()}>Rebuild the view</Button>
        </div>
      )}
      {state === 'unavailable' && !open && (
        <div className="stage-message">
          <h2>No 3D on this device</h2>
          <p>This browser can’t draw in 3D. You can still pick a building in the list, see its details and draw floor plans.</p>
          <BuildingList />
        </div>
      )}
    </div>
  );
}

/** Stands in for clicking buildings when there is no 3D picture to click on. */
function BuildingList() {
  const app = useApp();
  const area = useAppState((s) => s.area);
  const list = Object.values(area?.specs ?? {}).sort((a, b) => Number(!!b.name) - Number(!!a.name) || b.areaM2 - a.areaM2).slice(0, 60);
  return (
    <ul className="cards">
      {list.map((s) => (
        <li key={s.id}>
          <button type="button" onClick={() => app.selectInScene(s.id)}>
            <span>
              <b>{s.name ?? 'Unnamed building'}</b>
              <small>{Math.round(s.areaM2)} m², {s.floors.length} {s.floors.length === 1 ? 'floor' : 'floors'}</small>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Status() {
  const app = useApp();
  const { task, notices, online } = useAppState((s) => ({ task: s.task, notices: s.notices, online: s.online }));
  return (
    <div className="status">
      {!online && (
        <p className="offline" role="status">
          <WifiOff size={15} aria-hidden /> No connection. Saved projects and stored places still open.
        </p>
      )}
      {notices.map((n) => (
        <div key={n.id} className={`notice notice-${n.kind}`} role={n.kind === 'error' ? 'alert' : 'status'}>
          <p>{n.text}</p>
          {n.action && <Button onClick={() => (app.dismiss(n.id), n.action!.run())}>{n.action.label}</Button>}
          <IconButton icon={X} label="Dismiss" onClick={() => app.dismiss(n.id)} />
        </div>
      ))}
      {task && (
        <div className="task" role="status" data-testid="task">
          <LoaderCircle className="spin" size={17} aria-hidden />
          <span>{task.label}</span>
          {task.fraction !== null && <progress value={task.fraction} max={1} aria-label={task.label} />}
          <Button tone="quiet" onClick={() => app.cancelTask()}>Cancel</Button>
        </div>
      )}
    </div>
  );
}
