import { expect, it } from 'vitest';
import { buildToPobXml, xmlToBuild } from '../pobCode.js';

it.each([[true, 4], [false, 0]] as const)('round-trips Unbound=%s and converted poisons=%i (#2983, #3036)', (unbound, poisons) => {
  const imported = xmlToBuild(`<PathOfBuilding2>
    <Build level="90" className="Monk" ascendClassName="Invoker" />
    <Config>
      <Input name="Unbound" boolean="${unbound}" />
      <Input name="multiplierPoisonsConverted" number="${poisons}" />
    </Config>
  </PathOfBuilding2>`);
  for (const build of [imported, xmlToBuild(buildToPobXml(imported))]) {
    expect(build.config.rawInputs).toMatchObject({ Unbound: unbound, multiplierPoisonsConverted: poisons });
  }
});
