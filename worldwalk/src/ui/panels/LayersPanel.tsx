import { BASEMAPS, type BasemapId } from '@/map/types';
import { useApp, useAppState } from '../context';
import { Button, Panel, Section, Segmented, Toggle } from '../kit';

export function LayersPanel() {
  const app = useApp();
  const { settings, kind, failed, layer, terrainOk, streetsOk } = useAppState((s) => ({ settings: s.settings, kind: s.mapKind, failed: s.basemapFailed, layer: s.layer, terrainOk: s.terrainOk, streetsOk: s.streetsOk }));
  const token = !!(settings.ionToken || app.config.ionToken);
  return (
    <Panel side="left" title="Layers" onClose={() => app.setPanel(null)}>
      <Section title="Base map">
        <div className="choices" role="radiogroup" aria-label="Base map">
          {(Object.keys(BASEMAPS) as BasemapId[]).map((id) => {
            const off = id === 'ion' && (!token || kind !== 'globe');
            return (
              <label key={id} className={`choice ${settings.basemap === id ? 'on' : ''} ${off ? 'disabled' : ''}`}>
                <input type="radio" name="basemap" checked={settings.basemap === id} disabled={off} onChange={() => app.updateSettings({ basemap: id })} />
                <span className={`swatch swatch-${id}`} aria-hidden />
                <span>
                  <b>{BASEMAPS[id].label}</b>
                  <small>{off ? (token ? 'Available on the globe only' : 'Unavailable: add your own Cesium ion token in Settings') : BASEMAPS[id].detail}</small>
                </span>
              </label>
            );
          })}
        </div>
        {failed && (
          <div className="hint warn">
            {BASEMAPS[settings.basemap].label} tiles are not loading.{' '}
            <Button onClick={() => app.updateSettings({ basemap: 'night' })}>Use Night relief</Button>
          </div>
        )}
        {settings.basemap === 'night' && !terrainOk && <p className="hint warn">Elevation is not loading, so land is drawn without relief.</p>}
        {settings.basemap === 'night' && !streetsOk && <p className="hint warn">Streets are not loading right now.</p>}
      </Section>
      <Section title="On the map">
        <Toggle label="3D buildings" hint={layer.error ?? (layer.tooFar ? 'They appear when you zoom in to street level' : `${layer.shown.toLocaleString('en')} in view`)} checked={settings.buildings} onChange={(buildings) => app.updateSettings({ buildings })} />
        <Toggle label="Terrain" hint={kind === 'globe' ? 'Raises mountains on the globe' : 'Only on the 3D globe'} checked={settings.terrain} disabled={kind !== 'globe'} onChange={(terrain) => app.updateSettings({ terrain })} />
        <Toggle label="Place names" checked={settings.labels} onChange={(labels) => app.updateSettings({ labels })} />
        <dl className="legend">
          <dt><i className="key known" /></dt><dd>Height recorded</dd>
          <dt><i className="key guessed" /></dt><dd>Height estimated or unknown</dd>
        </dl>
      </Section>
      <Section title="Map view">
        <Segmented label="Kind of map" hideLabel value={settings.map === 'auto' ? (kind ?? 'globe') : settings.map} options={[{ value: 'globe', label: 'Globe' }, { value: 'flat', label: 'Flat' }, { value: 'basic', label: '2D' }]} onChange={(map) => app.updateSettings({ map })} />
        {!app.hints.webgl && <p className="hint">This browser has no 3D graphics, so only the 2D map is available.</p>}
      </Section>
    </Panel>
  );
}
