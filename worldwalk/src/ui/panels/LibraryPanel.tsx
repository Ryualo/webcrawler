import { Check, Download, FilePlus2, MoveUpRight, PackageCheck, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { describeError } from '@/core/errors';
import { CHECKS, KIND_LABEL, LICENCES, reviewBlockers, submitBlockers, type CheckId, type Contribution, type ContributionKind, type Decision, type Licence, type SpaceKind } from '@/io/contributions';
import { FloorStepper } from '../BuildingPanel';
import { useApp, useAppState } from '../context';
import { Button, ClassBadge, Dialog, NumberField, Panel, Section, Segmented, Select, Slider, TextField, Toggle } from '../kit';

const ACCEPT = '.png,.jpg,.jpeg,.webp,.glb,.gltf,.obj,.ply,.stl,.geojson,.json';
const STATE = { private: 'Private, only in this browser', submitted: 'Waiting for review', approved: 'Approved for sharing', rejected: 'Rejected' } as const;
const SPACES: { value: SpaceKind; label: string }[] = [{ value: 'public', label: 'Open to the public' }, { value: 'workplace', label: 'Workplace' }, { value: 'home', label: 'Someone’s home' }];

export function LibraryPanel() {
  const app = useApp();
  const { list, target, canLayout } = useAppState((s) => {
    const id = s.openId ?? s.selectedId;
    const model = s.openId ? s.interiors[s.openId] : undefined;
    return { list: s.contributions, target: id ? (s.area?.specs[id] ?? null) : null, canLayout: !!model && !model.mapped };
  });
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<Contribution | null>(null);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);

  const start = (kind: ContributionKind, name: string, more: Partial<Contribution>): Contribution => ({
    id: crypto.randomUUID(), kind, name, createdAt: new Date().toISOString(), buildingId: target?.id ?? null, buildingName: target?.name, position: target?.frame.lonLat ?? null, floor: app.state.cut ?? 0, file: null, author: '', licence: 'All rights reserved',
    origin: '', space: target?.category.value === 'residential' ? 'home' : 'workplace', consent: false, review: { state: 'private', checks: [] }, details: { warnings: [] }, ...more,
  });

  const read = async (file: File) => {
    setBusy(true);
    setError(null);
    try {
      const { importPlanImage, importModel, parseIndoorGeoJSON, extensionOf, MODEL_FORMATS, disposeModel } = await import('@/io/importers');
      const ext = extensionOf(file.name);
      const name = file.name.replace(/\.[^.]+$/, '');
      if (['png', 'jpg', 'jpeg', 'webp'].includes(ext)) {
        const p = await importPlanImage(file);
        const width = target ? Math.max(8, Math.sqrt(target.areaM2) * 1.4) : 20;
        setBlob(p.blob);
        setDraft(start('floorplan', name, { file: { name: file.name, type: 'image/webp', bytes: p.blob.size, format: 'webp' }, details: { pixels: p.pixels, warnings: [] }, underlay: { scale: width / p.pixels[0], u: 0, v: 0, angle: 0, opacity: 0.55 } }));
      } else if ((MODEL_FORMATS as readonly string[]).includes(ext)) {
        const m = await importModel(file, file.name);
        disposeModel(m.object);
        setBlob(file);
        setDraft(start(m.points > 0 ? 'scan' : 'model', name, { file: { name: file.name, type: file.type || 'application/octet-stream', bytes: file.size, format: ext }, details: { triangles: m.triangles, points: m.points, size: m.size, warnings: m.warnings }, placement: app.placementFor(m.size) }));
      } else if (ext === 'geojson' || ext === 'json') {
        const map = parseIndoorGeoJSON(await file.text(), file.name);
        setBlob(file);
        setDraft(start('indoor-map', name, { file: { name: file.name, type: 'application/geo+json', bytes: file.size, format: 'geojson' }, details: { rooms: map.areas.length, warnings: [] } }));
      } else setError(`Can’t open .${ext} files.`);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel side="left" title="Library" onClose={() => app.setPanel(null)} tall>
      <p>Add floor plans, models, scans and indoor maps to a building. Everything stays private in this browser unless you export it yourself.</p>
      <p className="small">{target ? <>New items attach to <b>{target.name ?? 'the selected building'}</b>.</> : 'Open an area in 3D and pick a building first, so items know where they belong.'}</p>
      <input ref={input} type="file" accept={ACCEPT} hidden data-testid="library-file" onChange={(e) => {
        const f = e.target.files?.[0];
        e.target.value = '';
        if (f) void read(f);
      }} />
      <div className="row">
        <Button tone="primary" icon={FilePlus2} disabled={busy || !target} onClick={() => input.current?.click()}>{busy ? 'Reading…' : 'Add a file'}</Button>
        <Button disabled={!canLayout} onClick={() => {
          const l = app.layoutFile();
          if (!l) return;
          setBlob(l.blob);
          setDraft(start('layout', `Layout of ${target?.name ?? 'building'}`, { file: { name: 'layout.json', type: 'application/json', bytes: l.blob.size, format: 'json' }, details: { rooms: l.rooms, warnings: [] } }));
        }}>Keep this layout</Button>
      </div>
      <p className="small">Pictures: PNG, JPEG, WebP. Models and scans: GLB, GLTF, OBJ, PLY, STL. Indoor maps: GeoJSON.</p>
      {error && <p className="hint warn" role="alert">{error}</p>}
      {list.length === 0 && <p className="quiet">Nothing here yet.</p>}
      <ul className="library">
        {list.map((c) => (
          <Entry key={c.id} c={c} open={editing === c.id} onToggle={() => setEditing(editing === c.id ? null : c.id)} />
        ))}
      </ul>
      {draft && (
        <Dialog title={`Add ${KIND_LABEL[draft.kind].toLowerCase()}`} onClose={() => setDraft(null)} actions={
          <>
            <Button tone="primary" icon={Check} disabled={!draft.name.trim()} onClick={() => void app.addContribution(draft, blob ?? undefined).then((ok) => {
              if (!ok) return;
              setEditing(draft.id);
              setDraft(null);
            })}>Add to library</Button>
            <Button tone="quiet" onClick={() => setDraft(null)}>Cancel</Button>
          </>
        }>
          <Details c={draft} />
          <Fields c={draft} set={(change) => setDraft({ ...draft, ...change })} />
          {draft.kind === 'floorplan' && <p className="small">The picture was redrawn, so location data hidden in the original is gone.</p>}
        </Dialog>
      )}
    </Panel>
  );
}

function Details({ c }: { c: Contribution }) {
  const d = c.details;
  const text = [d.size && d.size.map((v) => v.toFixed(1)).join(' × ') + ' m', d.triangles && `${d.triangles.toLocaleString('en')} triangles`, d.points && `${d.points.toLocaleString('en')} points`, d.pixels && `${d.pixels[0]} × ${d.pixels[1]} pixels`, d.rooms && `${d.rooms} rooms`, c.file && `${(c.file.bytes / 1e6).toFixed(1)} MB`].filter(Boolean).join(' · ');
  return (
    <>
      <p className="small">{text}</p>
      {d.warnings.map((w) => <p className="hint warn" key={w}>{w}</p>)}
    </>
  );
}

function Fields({ c, set }: { c: Contribution; set: (change: Partial<Contribution>) => void }) {
  return (
    <div className="fields">
      <TextField label="Name" value={c.name} onChange={(name) => set({ name })} />
      <TextField label="Made by" value={c.author} onChange={(author) => set({ author })} />
      <TextField label="Where it comes from" placeholder="Measured by hand, architect’s drawing, phone scan…" value={c.origin} onChange={(origin) => set({ origin })} />
      <Select label="Licence" value={c.licence} options={LICENCES.map((l) => ({ value: l, label: l }))} onChange={(licence: Licence) => set({ licence })} />
      <Select label="This place is" value={c.space} options={SPACES} onChange={(space) => set({ space, consent: false })} />
      {c.space === 'home' && <Toggle label="Everyone living there agreed to sharing it" hint="Precise layouts of homes can put people at risk." checked={c.consent} onChange={(consent) => set({ consent })} />}
    </div>
  );
}

function Entry({ c, open, onToggle }: { c: Contribution; open: boolean; onToggle: () => void }) {
  const app = useApp();
  const here = useAppState((s) => !!(c.buildingId && s.area?.specs[c.buildingId]));
  const [reviewing, setReviewing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [edit, setEdit] = useState<Contribution>(c);
  const dirty = (['name', 'author', 'origin', 'licence', 'space', 'consent'] as const).some((k) => edit[k] !== c[k]);
  const blockers = submitBlockers(c);
  const p = c.placement;
  const place = (change: Partial<NonNullable<typeof p>>) => void app.updateContribution(c.id, { placement: { ...p!, ...change } });
  return (
    <li className={open ? 'open' : ''}>
      <button type="button" className="entry" aria-expanded={open} onClick={onToggle}>
        <span>
          <b>{c.name}</b>
          <small>{KIND_LABEL[c.kind]}{c.buildingName && `, ${c.buildingName}`}</small>
        </span>
        <span className={`state state-${c.review.state}`}>{STATE[c.review.state]}</span>
      </button>
      {open && (
        <div className="entry-body">
          <ClassBadge of={c.verified ? 'verified' : 'contributed'} />
          <Details c={c} />
          {c.review.state === 'rejected' && <p className="hint warn">{c.review.reviewer}: {c.review.note}</p>}
          {c.verified && <p className="small">Verified by {c.verified.by}: {c.verified.method}, {c.verified.reference}</p>}
          <div className="row">
            {(c.kind === 'layout' || c.kind === 'indoor-map') && <Button icon={MoveUpRight} disabled={!here} onClick={() => void app.applyContribution(c.id)}>Use in the building</Button>}
            {here && (c.placement || c.underlay) && (
              <Button icon={MoveUpRight} onClick={() => {
                app.selectInScene(c.buildingId, true);
                if (c.underlay) app.openPlan(c.floor);
                else app.lookInside(c.buildingId!, c.floor);
              }}>{c.underlay ? 'Trace it on the plan' : 'Show it'}</Button>
            )}
          </div>
          {!here && c.buildingId && <p className="small">Open the area with this building to use it.</p>}
          {p && here && (
            <Section title="Placement" open={false}>
              <div className="pair">
                <NumberField label="Sideways" unit="m" value={p.u} min={-300} max={300} onCommit={(u) => place({ u })} />
                <NumberField label="Forward" unit="m" value={p.v} min={-300} max={300} onCommit={(v) => place({ v })} />
              </div>
              <div className="pair">
                <NumberField label="Height" unit="m" value={p.z} min={-20} max={900} onCommit={(z) => place({ z })} />
                <NumberField label="Scale" value={p.scale} min={0.0001} max={1000} digits={4} step={0.01} onCommit={(scale) => place({ scale })} />
              </div>
              <Slider label="Turn" value={Math.round((p.angle * 180) / Math.PI)} min={-180} max={180} step={1} format={(v) => `${v}°`} onCommit={(v) => place({ angle: (v * Math.PI) / 180 })} />
              <p className="small">You can walk through uploaded models; only the building’s own walls stop you.</p>
            </Section>
          )}
          {c.underlay && <FloorStepper count={99} floor={c.floor} onFloor={(floor) => void app.updateContribution(c.id, { floor })} />}
          <Section title="Details" open={false}>
            <Fields c={edit} set={(change) => setEdit({ ...edit, ...change })} />
            <Button disabled={!dirty} onClick={() => void app.updateContribution(c.id, { name: edit.name, author: edit.author, origin: edit.origin, licence: edit.licence, space: edit.space, consent: edit.consent })}>Save details</Button>
            {dirty && c.review.state !== 'private' && <p className="hint">Saving sends it back to private, because the review covered the old details.</p>}
          </Section>
          <Section title="Sharing" open={c.review.state !== 'private'}>
            <p className="small">This app has no public archive and never uploads anything. After a second person has reviewed an item you can export it as a package and publish it where you choose.</p>
            {(c.review.state === 'private' || c.review.state === 'rejected') && (
              <>
                {blockers.length > 0 && <ul className="blockers">{blockers.map((b) => <li key={b}>{b}</li>)}</ul>}
                <Button disabled={blockers.length > 0} onClick={() => void app.submitContribution(c.id)}>Submit for review</Button>
              </>
            )}
            <div className="row">
              {c.review.state === 'submitted' && <Button tone="primary" icon={PackageCheck} onClick={() => setReviewing(true)}>Review it</Button>}
              {c.review.state === 'approved' && <Button tone="primary" icon={Download} onClick={() => void app.exportContribution(c.id)}>Export package</Button>}
              {(c.review.state === 'submitted' || c.review.state === 'approved') && <Button onClick={() => void app.withdrawContribution(c.id)}>Make private again</Button>}
            </div>
          </Section>
          <Button tone="danger" icon={Trash2} onClick={() => setRemoving(true)}>Delete</Button>
          {reviewing && <ReviewDialog c={c} onClose={() => setReviewing(false)} />}
          {removing && (
            <Dialog title={`Delete “${c.name}”?`} onClose={() => setRemoving(false)} actions={
              <>
                <Button tone="danger" icon={Trash2} onClick={() => void app.deleteContribution(c.id)}>Delete item</Button>
                <Button tone="quiet" onClick={() => setRemoving(false)}>Keep it</Button>
              </>
            }>
              <p>The file is removed from this browser. It can’t be undone.</p>
            </Dialog>
          )}
        </div>
      )}
    </li>
  );
}

function ReviewDialog({ c, onClose }: { c: Contribution; onClose: () => void }) {
  const app = useApp();
  const [d, setD] = useState<Decision>({ approve: true, reviewer: '', checks: [], note: '' });
  const blockers = reviewBlockers(c, d);
  return (
    <Dialog title={`Review “${c.name}”`} onClose={onClose} actions={
      <>
        <Button tone={d.approve ? 'primary' : 'danger'} disabled={blockers.length > 0} onClick={() => (void app.reviewContribution(c.id, d), onClose())}>{d.approve ? 'Approve' : 'Reject'}</Button>
        <Button tone="quiet" onClick={onClose}>Cancel</Button>
      </>
    }>
      <p className="small">By {c.author}. {c.origin}. {c.licence}.</p>
      <TextField label="Reviewer" value={d.reviewer} onChange={(reviewer) => setD({ ...d, reviewer })} />
      <Segmented label="Decision" value={d.approve ? 'yes' : 'no'} options={[{ value: 'yes', label: 'Approve' }, { value: 'no', label: 'Reject' }]} onChange={(v) => setD({ ...d, approve: v === 'yes' })} />
      {d.approve ? (
        <>
          {(Object.keys(CHECKS) as CheckId[]).map((k) => (
            <Toggle key={k} label={CHECKS[k]} checked={d.checks.includes(k)} onChange={(on) => setD({ ...d, checks: on ? [...d.checks, k] : d.checks.filter((x) => x !== k) })} />
          ))}
          <Toggle label="I compared it with the real building" hint="Marks it as verified. Leave off if you only checked it for sharing." checked={!!d.verification} onChange={(on) => setD({ ...d, verification: on ? { method: '', reference: '' } : undefined })} />
          {d.verification && (
            <>
              <TextField label="How" placeholder="Laser measurement on site" value={d.verification.method} onChange={(method) => setD({ ...d, verification: { ...d.verification!, method } })} />
              <TextField label="Reference" placeholder="Date, drawing number or link" value={d.verification.reference} onChange={(reference) => setD({ ...d, verification: { ...d.verification!, reference } })} />
            </>
          )}
        </>
      ) : (
        <TextField label="Reason" multiline value={d.note} onChange={(note) => setD({ ...d, note })} />
      )}
      {blockers.length > 0 && <ul className="blockers">{blockers.map((b) => <li key={b}>{b}</li>)}</ul>}
    </Dialog>
  );
}
