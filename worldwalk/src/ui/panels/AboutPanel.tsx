import { useApp } from '../context';
import { BasisMark, ClassBadge, Panel, Section } from '../kit';

export function AboutPanel() {
  const app = useApp();
  const { providers } = app.services.data;
  const list = [...new Map([...providers.buildings, ...providers.context, ...providers.geocoding, providers.elevation, ...providers.indoor].map((p) => [p.id, p])).values()];
  return (
    <Panel side="left" title="How to read this" onClose={() => app.setPanel(null)}>
      <p>WORLDWALK rebuilds buildings from open map data. Some of what you see is on record; the rest is filled in. The line style tells you which.</p>
      <dl className="reading">
        <dt><BasisMark basis="documented" source="" /></dt><dd>Written down in the source dataset by a survey or a mapper.</dd>
        <dt><BasisMark basis="derived" source="" /></dt><dd>Computed from recorded values, or estimated by a machine from aerial images.</dd>
        <dt><BasisMark basis="assumed" source="" /></dt><dd>A default from Settings. It says nothing about the real building.</dd>
        <dt><BasisMark basis="edited" source="" /></dt><dd>Set by you in this project.</dd>
      </dl>
      <h3>Interiors</h3>
      <div className="stack">
        <ClassBadge of="simulated" long />
        <ClassBadge of="contributed" long />
        <ClassBadge of="verified" long />
      </div>
      <p>Unless it says otherwise, every room, door and piece of furniture is simulated. Don’t use it to plan a visit, a rescue or a purchase.</p>
      <Section title="Data and licences" open={false}>
        <dl className="plain">
          {list.map((p) => (
            <div key={p.id}>
              <dt>{p.label}</dt>
              <dd>{p.attribution}. {p.license}</dd>
            </div>
          ))}
          <div>
            <dt>Drawn with</dt>
            <dd>CesiumJS, Three.js, MapLibre GL JS and Turf.js</dd>
          </div>
        </dl>
      </Section>
      <Section title="Privacy" open={false}>
        <p>There is no account and no server behind this app. Projects, uploads and settings stay in this browser. Searches go to Photon and Nominatim; map requests go to the data services listed above.</p>
      </Section>
    </Panel>
  );
}
