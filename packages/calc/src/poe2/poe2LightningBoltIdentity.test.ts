import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { findGemByName, getGemById, registerGemsData, resolveGemFromPobRef, type CompactGemEntry } from '@webpob/data';
import { xmlToBuild } from '@webpob/codec';
import { calculateBuild } from '../engine.js';

const normalId = 'poe2_lightningbolt';
const breachId = 'poe2_uniquebreachlightningbolt';
const payload = JSON.parse(fs.readFileSync(new URL('../../../../apps/web/public/data/poe2-gems.json', import.meta.url), 'utf8'));

beforeAll(() => { registerGemsData('poe2', payload); });

function importBolt(identity: string) {
  return xmlToBuild(`<PathOfBuilding2>
    <Build level="90" className="Sorceress" ascendClassName="None" mainSocketGroup="1"/>
    <Tree activeSpec="1"><Spec treeVersion="1_0" classId="7" ascendClassId="0" nodes=""/></Tree>
    <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem nameSpec="Lightning Bolt" ${identity} level="20" quality="0" enabled="true"/>
    </Skill></SkillSet></Skills>
    <Items activeItemSet="1"><ItemSet id="1"/></Items>
    <Config><Input name="enemyIsBoss" string="None"/><Input name="enemyLightningResist" number="0"/>
      <Input name="customMods" string="200% increased Cast Speed"/></Config>
  </PathOfBuilding2>`);
}

describe('PoE2 Lightning Bolt identity through XML import and calculation', () => {
  it.each([
    ['skillId="LightningBoltPlayer"', normalId, undefined],
    ['gemId="SkillGemLightningBolt"', normalId, undefined],
    ['skillId="UniqueBreachLightningBoltPlayer"', breachId, 0.5],
    ['gemId="SkillGemUniqueBreachLightningBolt"', breachId, 0.5],
    ['gemId="Metadata/Items/Gems/SkillGemUniqueBreachLightningBolt"', breachId, 0.5],
    ['', normalId, undefined],
    ['gemId="poe2_lightningbolt"', normalId, undefined],
  ] as const)('resolves %s to %s without conflating its cooldown', (identity, expectedId, cooldown) => {
    const build = importBolt(identity);
    expect(build.game).toBe('poe2');
    expect(build.skills[0]!.gems[0]!.gemId).toBe(expectedId);
    const definition = getGemById('poe2', expectedId)!;
    expect(definition.cooldown).toBe(cooldown);
    expect(definition.castTime).toBe(0.85);
    const result = calculateBuild(build);
    expect(result.offence.mainSkillName.en).toBe('Lightning Bolt');
    expect(result.offence.totalDps).toBeGreaterThan(0);
    if (cooldown === undefined) expect(result.offence.speed).toBeCloseTo(3 / 0.85, 2);
    else expect(result.offence.speed).toBeLessThanOrEqual(2);
  });

  it('caps the unique trigger cadence below the normal cast cadence with the same damage', () => {
    const normal = calculateBuild(importBolt('skillId="LightningBoltPlayer"')).offence;
    const breach = calculateBuild(importBolt('skillId="UniqueBreachLightningBoltPlayer"')).offence;
    expect(normal.speed).toBeCloseTo(3 / 0.85, 2);
    expect(breach.speed).toBeGreaterThan(0);
    expect(breach.speed).toBeLessThanOrEqual(2);
    expect(breach.averageHit).toBeCloseTo(normal.averageHit, 5);
    expect(breach.totalDps).toBeLessThan(normal.totalDps);
    expect(breach.totalDps / normal.totalDps).toBeCloseTo(breach.speed / normal.speed, 2);
    console.info(`Lightning Bolt: normal ${normal.speed}/s, DPS=${normal.totalDps}, cd=absent; unique ${breach.speed}/s, DPS=${breach.totalDps}, cd=0.5`);
  });

  it('keeps the item-only variant out of pickers and preserves the legacy name default', () => {
    const normal = payload.gems.find((g: { id: string }) => g.id === normalId);
    const breach = payload.gems.find((g: { id: string }) => g.id === breachId);
    expect(normal.altIds).toEqual(['LightningBolt', 'LightningBoltPlayer', 'SkillGemLightningBolt']);
    expect(breach.altIds).toEqual(['SkillGemUniqueBreachLightningBolt', 'UniqueBreachLightningBolt', 'UniqueBreachLightningBoltPlayer']);
    expect(breach.internalOnly).toBe(true);
    expect(getGemById('poe2', breachId)?.internalOnly).toBe(true);
    expect(breach.cls).toEqual([]);
    expect(breach.tier).toBe(0);
    expect(breach.qmods).toBeUndefined();
    expect(breach.bd).toEqual(normal.bd);
    expect(breach.ls).toEqual(normal.ls);
    expect(payload.gems.find((g: { en: string }) => g.en === 'Lightning Bolt').id).toBe(normalId);
    expect(breach.zh).toBe('闪电');
    expect(breach.zhTw).toBe('雷彈');
  });

  it('registers distinct same-name IDs while keeping exact curated identity ahead of name matching', () => {
    const base: CompactGemEntry = { id: 'poe2_spark', en: 'Renamed Spark', cat: 'active', color: 'blue', tags: ['spell'], ct: 0.7, cc: 9 };
    const other = { ...base, id: 'synthetic_other_spark', en: 'Spark', cc: 1 };
    try {
      const registered = registerGemsData('poe2', { game: 'poe2', count: 3, gems: [other, base, base] });
      expect(getGemById('poe2', 'poe2_spark')?.name.en).toBe('Renamed Spark');
      expect(getGemById('poe2', 'poe2_spark')?.baseCritChance).toBe(9);
      expect(getGemById('poe2', other.id)?.baseCritChance).toBe(1);
      expect(registered.filter(gem => gem.id === base.id)).toHaveLength(1);
      expect(registered.filter(gem => gem.id === other.id)).toHaveLength(1);
    } finally { registerGemsData('poe2', payload); }
  });

  it('keeps legacy names on the public skill even when the internal variant is registered first', () => {
    try {
      registerGemsData('poe2', { ...payload, gems: [...payload.gems].reverse() });
      for (const name of ['Lightning Bolt', '闪电', '雷彈']) {
        expect(findGemByName('poe2', name)?.id).toBe(normalId);
      }
      expect(importBolt('').skills[0]!.gems[0]!.gemId).toBe(normalId);
      expect(importBolt('gemId="SkillGemUniqueBreachLightningBolt"').skills[0]!.gems[0]!.gemId).toBe(breachId);
      expect(getGemById('poe2', breachId)?.cooldown).toBe(0.5);
    } finally { registerGemsData('poe2', payload); }
  });

  it('preserves explicit unique Lightning Bolt identity across EN, ZH-CN and ZH-TW nameSpec values', () => {
    for (const gemId of ['SkillGemUniqueBreachLightningBolt', breachId]) {
      for (const nameSpec of ['Lightning Bolt', '闪电', '雷彈']) {
        const resolved = resolveGemFromPobRef('poe2', { gemId, nameSpec });
        expect(resolved?.id, `${gemId} + ${nameSpec}`).toBe(breachId);
        expect(resolved?.cooldown, `${gemId} + ${nameSpec}`).toBe(0.5);
      }
    }
    const twBuild = xmlToBuild(`<PathOfBuilding2>
      <Build level="90" className="Sorceress" ascendClassName="None" mainSocketGroup="1"/>
      <Tree activeSpec="1"><Spec treeVersion="1_0" classId="7" ascendClassId="0" nodes=""/></Tree>
      <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
        <Gem gemId="SkillGemUniqueBreachLightningBolt" nameSpec="雷彈" level="20" quality="0" enabled="true"/>
      </Skill></SkillSet></Skills>
      <Items activeItemSet="1"><ItemSet id="1"/></Items>
      <Config><Input name="customMods" string="200% increased Cast Speed"/></Config>
    </PathOfBuilding2>`);
    expect(twBuild.skills[0]!.gems[0]!.gemId).toBe(breachId);
    expect(calculateBuild(twBuild).offence.speed).toBeLessThanOrEqual(2);
  });

  it('prefers the first public entry for curated name fallback while preserving internal identities', () => {
    const publicGem: CompactGemEntry = { id: 'synthetic_public_spark', en: 'Spark', cat: 'active', color: 'blue', tags: ['spell'], ct: 0.7, cc: 9 };
    const internalGem = { ...publicGem, id: 'synthetic_internal_spark', internalOnly: true, cc: 1 };
    const laterGem = { ...publicGem, id: 'synthetic_later_spark', cc: 2 };
    try {
      const registered = registerGemsData('poe2', { game: 'poe2', count: 3, gems: [internalGem, publicGem, laterGem] });
      expect(getGemById('poe2', 'poe2_spark')?.baseCritChance).toBe(9);
      expect(getGemById('poe2', publicGem.id)?.id).toBe('poe2_spark');
      expect(registered.some(gem => gem.id === publicGem.id)).toBe(false);
      expect(getGemById('poe2', internalGem.id)?.internalOnly).toBe(true);
      expect(getGemById('poe2', laterGem.id)?.baseCritChance).toBe(2);
    } finally { registerGemsData('poe2', payload); }
  });
});
