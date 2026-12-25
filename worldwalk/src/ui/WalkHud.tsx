import { ArrowUpFromLine, DoorOpen, LogOut, Map as MapIcon, PencilRuler } from 'lucide-react';
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { formatLonLat } from '@/core/geo';
import { floorName } from './BuildingPanel';
import { useApp, useAppState } from './context';
import { Button, ClassBadge, IconButton } from './kit';
import { useLayout } from './layout';
import { MiniPlan } from './MiniPlan';

export function WalkHud() {
  const app = useApp();
  const layout = useLayout();
  const { walk, spec, model, lift, joystick } = useAppState((s) => ({
    walk: s.walk, spec: s.openId ? s.area?.specs[s.openId] : undefined, model: s.openId ? s.interiors[s.openId] : undefined, lift: s.liftOpen, joystick: s.settings.joystick,
  }));
  const stick = joystick === 'on' || (joystick === 'auto' && layout.touch);
  const [help, setHelp] = useState(true);
  useEffect(() => {
    const t = setTimeout(() => setHelp(false), 9000);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    // Escape first releases the mouse (the browser does that); pressed again it leaves the walk.
    const key = (e: KeyboardEvent) => e.key === 'Escape' && !document.pointerLockElement && !(e.target as HTMLElement).closest('dialog') && app.stopWalk();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [app]);
  const floors = useRef<HTMLElement>(null);
  const at = walk?.floor;
  useEffect(() => {
    // Newer browsers return a promise here, which React would take for a clean-up function.
    void floors.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'center' });
  }, [at, spec?.id]);
  if (!walk) return null;
  const { prompt, inside } = walk;
  const verb = !prompt ? null : prompt.kind === 'elevator' ? 'Use the lift' : prompt.kind === 'enter' ? `Open ${prompt.name}` : prompt.open ? 'Close the door' : 'Open the door';
  return (
    <div className="walk" data-testid="walk-hud">
      <div className="walk-where">
        <b>{inside ? (walk.room ?? floorName(walk.floor)) : 'Outside'}</b>
        <span>{inside ? `${floorName(walk.floor)}${spec?.name ? `, ${spec.name}` : ''}` : <span className="mono">{formatLonLat(walk.position, 5)}</span>}</span>
        {inside && model && <ClassBadge of={model.classification} />}
      </div>
      <div className="walk-exit">
        {inside && <IconButton icon={LogOut} label="Leave the building" onClick={() => app.leaveBuilding()} />}
        {inside && !model?.mapped && <IconButton icon={PencilRuler} label="Edit this floor" onClick={() => app.openPlan(walk.floor)} />}
        <Button icon={ArrowUpFromLine} onClick={() => app.stopWalk()}>
          Stop walking
        </Button>
        <IconButton icon={MapIcon} label="Back to the map" onClick={() => app.showMap()} />
      </div>
      <i className="crosshair" aria-hidden />
      {inside && spec && spec.floors.length > 1 && (
        <nav className="floors" ref={floors} aria-label="Floors">
          {spec.floors.slice().reverse().map((f) => (
            <button type="button" key={f.index} aria-current={f.index === walk.floor || undefined} aria-label={floorName(f.index)} onClick={() => app.goToFloor(f.index)}>
              {f.index === 0 ? 'G' : f.index}
            </button>
          ))}
        </nav>
      )}
      {inside && layout.kind !== 'mobile' && <MiniPlan />}
      {verb && (
        <button type="button" className="prompt" data-testid="prompt" onClick={() => app.interact()}>
          {layout.touch ? <DoorOpen size={18} aria-hidden /> : <kbd>E</kbd>}
          {verb}
        </button>
      )}
      {stick && <Joystick />}
      {help && !layout.touch && (
        <p className="walk-help">
          <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> walk · <kbd>Shift</kbd> run · click to look freely, or drag · wheel zooms · <kbd>[</kbd><kbd>]</kbd> change floor · <kbd>Esc</kbd> stop
        </p>
      )}
      {help && layout.touch && <p className="walk-help">Left stick walks. Drag to look, pinch to zoom, tap doors to open them.</p>}
      {lift && spec && (
        <div className="lift" role="dialog" aria-label="Choose a floor">
          <b>Lift</b>
          <div>
            {spec.floors.slice().reverse().map((f) => (
              <button type="button" key={f.index} disabled={f.index === walk.floor} onClick={() => app.goToFloor(f.index)}>
                {f.index === 0 ? 'G' : f.index}
              </button>
            ))}
          </div>
          <Button tone="quiet" onClick={() => app.closeLift()}>Stay here</Button>
        </div>
      )}
    </div>
  );
}

const REACH = 46;

function Joystick() {
  const app = useApp();
  const knob = useRef<HTMLElement>(null);
  const active = useRef<number | null>(null);
  const put = (x: number, y: number) => {
    if (knob.current) knob.current.style.transform = `translate(${x}px, ${y}px)`;
    // A dead zone stops a resting thumb from creeping.
    const l = Math.hypot(x, y) / REACH;
    const k = l < 0.14 ? 0 : 1 / REACH;
    app.setStick(x * k, -y * k);
  };
  const move = (e: PointerEvent) => {
    if (active.current !== e.pointerId) return;
    const r = e.currentTarget.getBoundingClientRect();
    let x = e.clientX - r.left - r.width / 2;
    let y = e.clientY - r.top - r.height / 2;
    const l = Math.hypot(x, y);
    if (l > REACH) [x, y] = [(x / l) * REACH, (y / l) * REACH];
    put(x, y);
  };
  const end = (e: PointerEvent) => {
    if (active.current !== e.pointerId) return;
    active.current = null;
    put(0, 0);
  };
  useEffect(() => () => app.setStick(0, 0), [app]);
  return (
    <div
      className="joystick" data-testid="joystick" role="application" aria-label="Walking stick"
      onPointerDown={(e) => {
        active.current = e.pointerId;
        e.currentTarget.setPointerCapture(e.pointerId);
        move(e);
      }}
      onPointerMove={move} onPointerUp={end} onPointerCancel={end}
    >
      <i ref={knob} />
    </div>
  );
}
