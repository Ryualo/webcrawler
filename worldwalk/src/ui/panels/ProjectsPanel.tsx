import { Download, FolderOpen, Save, Trash2, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { SamplePlace } from '@/app/controller';
import type { ProjectSummary } from '@/storage/projects';
import { useApp, useAppState } from '../context';
import { Button, Dialog, IconButton, Panel, Section, TextField, Toggle } from '../kit';

export function ProjectsPanel() {
  const app = useApp();
  const { projects, project, area, saveState, uploads } = useAppState((s) => ({
    projects: s.projects, project: s.project, area: s.area, saveState: s.saveState, uploads: s.contributions.filter((c) => s.area?.specs[c.buildingId ?? '']).length,
  }));
  const [name, setName] = useState('');
  const [removing, setRemoving] = useState<ProjectSummary | null>(null);
  const [withUploads, setWith] = useState(false);
  const [samples, setSamples] = useState<SamplePlace[]>([]);
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => setName(project?.name ?? area?.label ?? ''), [project?.id, area?.label, project?.name]);
  useEffect(() => void app.samples().then(setSamples, () => undefined), [app]);
  return (
    <Panel side="left" title="Projects" onClose={() => app.setPanel(null)}>
      {area ? (
        <Section title="This area">
          <TextField label="Name" value={name} onChange={setName} />
          <div className="row">
            <Button tone="primary" icon={Save} disabled={saveState === 'saving' || (saveState === 'saved' && name === project?.name)} onClick={() => void app.saveProject(name)}>
              {project ? 'Save' : 'Save project'}
            </Button>
            <Button icon={Download} onClick={() => void app.exportProject(withUploads)}>Save as file</Button>
          </div>
          <p className="small" role="status">
            {saveState === 'saved' ? 'Saved in this browser. Later changes save by themselves.' : saveState === 'saving' ? 'Saving…' : saveState === 'failed' ? 'Not saved.' : project ? 'Changes will be saved in a moment.' : 'Not saved yet. Projects stay in this browser and open without a connection.'}
          </p>
          {uploads > 0 && <Toggle label={`Put ${uploads} ${uploads === 1 ? 'upload' : 'uploads'} in the file`} hint="Leave this off if they show private spaces and you plan to pass the file on." checked={withUploads} onChange={setWith} />}
        </Section>
      ) : (
        <p>Rebuild an area in 3D, then save it here to keep your changes.</p>
      )}
      <Section title="Saved in this browser">
        {projects === null ? <p className="quiet">Reading…</p> : projects.length === 0 ? <p className="quiet">Nothing saved yet.</p> : (
          <ul className="cards">
            {projects.map((p) => (
              <li key={p.id} className={p.id === project?.id ? 'on' : ''}>
                <button type="button" onClick={() => void app.openProject(p.id)}>
                  {p.thumbnail ? <img src={p.thumbnail} alt="" /> : <span className="no-thumb" aria-hidden><FolderOpen size={18} /></span>}
                  <span>
                    <b>{p.name}</b>
                    <small>
                      {p.buildings} buildings{p.interiors > 0 && `, ${p.interiors} ${p.interiors === 1 ? 'interior' : 'interiors'}`}
                      <br />
                      {new Date(p.updatedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}
                    </small>
                  </span>
                </button>
                <IconButton icon={Trash2} label={`Delete ${p.name}`} onClick={() => setRemoving(p)} />
              </li>
            ))}
          </ul>
        )}
        <input ref={file} type="file" accept=".zip,.json,application/zip,application/json" hidden onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void app.importProject(f);
        }} />
        <Button icon={Upload} onClick={() => file.current?.click()}>Open a project file</Button>
      </Section>
      <Section title="Stored places" open={!projects?.length}>
        <p className="small">Real map data shipped with the app. They open without a connection.</p>
        <ul className="cards">
          {samples.map((s) => (
            <li key={s.id}>
              <button type="button" onClick={() => void app.openSample(s)}>
                <span>
                  <b>{s.name}</b>
                  <small>{s.detail}. {s.buildings} buildings</small>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </Section>
      {removing && (
        <Dialog title={`Delete “${removing.name}”?`} onClose={() => setRemoving(null)} actions={
          <>
            <Button tone="danger" icon={Trash2} onClick={() => (void app.deleteProject(removing.id), setRemoving(null))}>Delete project</Button>
            <Button tone="quiet" onClick={() => setRemoving(null)}>Keep it</Button>
          </>
        }>
          <p>This removes the project from this browser. It can’t be undone. Uploads in your library stay.</p>
        </Dialog>
      )}
    </Panel>
  );
}
