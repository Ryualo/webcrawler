import { Box, Compass, Minus, Plus, SquareDashedMousePointer } from 'lucide-react';
import { BASEMAPS } from '@/map/types';
import { formatDistance, formatLonLat, scaleBar } from '@/core/geo';
import { useApp, useAppState } from './context';
import { IconButton } from './kit';

/** Coordinates, scale, orientation and credits. */
export function MapHud({ compact }: { compact: boolean }) {
  const app = useApp();
  const { map, cursor, basemap, layer, kind, area } = useAppState((s) => ({ map: s.map, cursor: s.cursor, basemap: s.settings.basemap, layer: s.layer, kind: s.mapKind, area: s.area }));
  if (!map) return null;
  const scale = scaleBar(map.metresPerPixel, compact ? 80 : 130);
  const heading = Math.round(map.heading) % 360;
  return (
    <>
      <div className="map-controls" role="group" aria-label="Map controls">
        {area && <IconButton icon={Box} label={`Back to ${area.label} in 3D`} className="accent" onClick={() => void app.showScene()} />}
        <IconButton icon={SquareDashedMousePointer} label="Select an area" onClick={() => app.setTool('rectangle')} />
        {kind !== 'basic' && (
          <button type="button" className="icon-btn compass" aria-label={`Facing ${heading}°. Turn north up.`} title="Turn north up" onClick={() => app.resetNorth()}>
            <Compass size={20} strokeWidth={1.5} style={{ transform: `rotate(${-map.heading - 45}deg)` }} aria-hidden />
          </button>
        )}
        <IconButton icon={Plus} label="Zoom in" onClick={() => app.zoomBy(2)} />
        <IconButton icon={Minus} label="Zoom out" onClick={() => app.zoomBy(0.5)} />
      </div>
      <div className="hud">
        <div className="readout">
          {scale && (
            <span className="scale" aria-label={`Scale: this bar is ${formatDistance(scale.metres)}`}>
              <i style={{ width: scale.px }} />
              {formatDistance(scale.metres)}
            </span>
          )}
          <span className="coords" data-testid="coordinates">
            {formatLonLat(cursor && !compact ? cursor : map.centre, map.metresPerPixel > 500 ? 2 : 5)}
          </span>
          {!compact && <span>{heading}°</span>}
          {layer.loading && <span className="quiet">Loading buildings…</span>}
          {layer.error && (
            <button type="button" className="link" title={layer.error} onClick={() => app.notify('warn', layer.error!)}>
              Buildings unavailable
            </button>
          )}
        </div>
        <p className="credit">
          {BASEMAPS[basemap].attribution}
          {layer.shown > 0 && basemap !== 'night' && ' · Buildings © OpenStreetMap contributors, Overture Maps Foundation'}
        </p>
      </div>
    </>
  );
}
