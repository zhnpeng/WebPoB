#!/usr/bin/env node
/**
 * Zero-login live Trade Schema Contract verifier against Tencent CN official
 * Trade APIs (PoE 1 `/api/trade/data/*` & PoE 2 `/api/trade2/data/*`).
 *
 * Uses ONLY public read-only metadata endpoints (no cookies, no login, no auth).
 * Validates:
 *   1. `status.option = 'securable'` is accepted for both PoE 1 & PoE 2 Tencent CN.
 *   2. Permanent league `永久` exists for both PoE 1 & PoE 2.
 *   3. All `type_filters.category` options emitted by WebPoB exist in the official schema.
 *   4. All weighted-sum & gear-drawer `statId`s exist in the official stats schema.
 *   5. `poe{1,2}-bases.json` have 100% zh-CN coverage & key endgame bases match official API `type`s.
 *   6. `poe{1,2}-uniques.json` have 0 invalid `(name, type)` pairs among Tencent-known uniques.
 *   7. PoE 1 Legion / Timeless Jewels (all 11 jewels, 23 active conqueror seed filters, 16 Militant Faith Devotion statIds).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'apps/web/public/data');

const HAS_CJK_RE = /[\u3400-\u9fff]/;

const REQUIRED_CATEGORIES = {
  poe1: [
    'weapon',
    'armour.chest',
    'armour.helmet',
    'armour.gloves',
    'armour.boots',
    'armour.shield',
    'armour.quiver',
    'accessory.amulet',
    'accessory.ring',
    'accessory.belt',
    'flask',
    'jewel',
  ],
  poe2: [
    'weapon',
    'armour.chest',
    'armour.helmet',
    'armour.gloves',
    'armour.boots',
    'armour.shield',
    'armour.buckler',
    'armour.focus',
    'armour.quiver',
    'accessory.amulet',
    'accessory.ring',
    'accessory.belt',
    'flask',
    'jewel',
  ],
};

const REQUIRED_STAT_IDS = {
  poe1: [
    'pseudo.pseudo_total_life',
    'pseudo.pseudo_total_mana',
    'pseudo.pseudo_total_elemental_resistance',
    'pseudo.pseudo_total_fire_resistance',
    'pseudo.pseudo_total_cold_resistance',
    'pseudo.pseudo_total_lightning_resistance',
    'pseudo.pseudo_total_all_elemental_resistances',
    'pseudo.pseudo_total_chaos_resistance',
    'pseudo.pseudo_total_energy_shield',
    'pseudo.pseudo_increased_energy_shield',
    'pseudo.pseudo_increased_movement_speed',
    'pseudo.pseudo_total_strength',
    'pseudo.pseudo_total_dexterity',
    'pseudo.pseudo_total_intelligence',
    'pseudo.pseudo_total_all_attributes',
    'pseudo.pseudo_total_additional_skill_gem_levels',
    'implicit.stat_2974417149',
    'explicit.stat_3299347043',
    'explicit.stat_983749596',
    'explicit.stat_3325883026',
    'explicit.stat_836936635',
    'explicit.stat_789117908',
    'explicit.stat_3489782002',
    'explicit.stat_4080418644',
    'explicit.stat_3261801346',
    'explicit.stat_328541901',
    'explicit.stat_2923486259',
    'explicit.stat_809229260',
    'explicit.stat_3484657501',
    'explicit.stat_1062208444',
    'explicit.stat_2866361420',
    'explicit.stat_2144192055',
    'explicit.stat_53045048',
    'explicit.stat_124859000',
    'explicit.stat_2106365538',
    'explicit.stat_4052037485',
    'explicit.stat_4015621042',
    'explicit.stat_2482852589',
    'explicit.stat_2451402625',
    'explicit.stat_3321629045',
    'explicit.stat_1999113824',
    'explicit.stat_3680664274',
    'explicit.stat_803737631',
    'explicit.stat_691932474',
    'explicit.stat_2250533757',
    'explicit.stat_2974417149',
    'explicit.stat_1509134228',
    'explicit.stat_1310194496',
    'explicit.stat_681332047',
    'explicit.stat_210067635',
    'explicit.stat_2891184298',
    'explicit.stat_587431675',
    'explicit.stat_2375316951',
    'explicit.stat_737908626',
    'explicit.stat_3556824919',
    'explicit.stat_4283407333',
    'explicit.stat_124131830',
    'explicit.stat_591105508',
    'explicit.stat_2254480358',
    'explicit.stat_1545858329',
    'explicit.stat_1600707273',
    'explicit.stat_4226189338',
    'explicit.stat_2162097452',
    'explicit.stat_1940865751',
    'explicit.stat_709508406',
    'explicit.stat_1037193709',
    'explicit.stat_3336890334',
    'explicit.stat_2223678961',
    'explicit.stat_3032590688',
    'explicit.stat_1573130764',
    'explicit.stat_4067062424',
    'explicit.stat_1754445556',
    'explicit.stat_674553446',
    'explicit.stat_2435536961',
    'explicit.stat_1133016593',
    'explicit.stat_2469416729',
    'explicit.stat_2831165374',
    'explicit.stat_3141070085',
    'explicit.stat_387439868',
    'explicit.stat_3962278098',
    'explicit.stat_3291658075',
    'explicit.stat_2231156303',
    'explicit.stat_736967255',
    'explicit.stat_3988349707',
    'explicit.stat_4055307827',
    'explicit.stat_1314617696',
    'explicit.stat_3382807662',
    'explicit.stat_1950806024',
    'explicit.stat_3917489142',
  ],
  poe2: [
    'pseudo.pseudo_total_life',
    'pseudo.pseudo_total_mana',
    'pseudo.pseudo_total_elemental_resistance',
    'pseudo.pseudo_total_fire_resistance',
    'pseudo.pseudo_total_cold_resistance',
    'pseudo.pseudo_total_lightning_resistance',
    'pseudo.pseudo_total_all_elemental_resistances',
    'pseudo.pseudo_total_chaos_resistance',
    'pseudo.pseudo_total_energy_shield',
    'pseudo.pseudo_increased_energy_shield',
    'pseudo.pseudo_increased_movement_speed',
    'pseudo.pseudo_total_strength',
    'pseudo.pseudo_total_dexterity',
    'pseudo.pseudo_total_intelligence',
    'pseudo.pseudo_total_all_attributes',
    'implicit.stat_3981240776',
    'explicit.stat_3299347043',
    'explicit.stat_983749596',
    'explicit.stat_3325883026',
    'explicit.stat_836936635',
    'explicit.stat_789117908',
    'explicit.stat_3489782002',
    'explicit.stat_4080418644',
    'explicit.stat_3261801346',
    'explicit.stat_328541901',
    'explicit.stat_2923486259',
    'explicit.stat_809229260',
    'explicit.stat_3484657501',
    'explicit.stat_1062208444',
    'explicit.stat_2866361420',
    'explicit.stat_2144192055',
    'explicit.stat_53045048',
    'explicit.stat_124859000',
    'explicit.stat_2106365538',
    'explicit.stat_4052037485',
    'explicit.stat_4015621042',
    'explicit.stat_2482852589',
    'explicit.stat_2451402625',
    'explicit.stat_3321629045',
    'explicit.stat_1999113824',
    'explicit.stat_803737631',
    'explicit.stat_691932474',
    'explicit.stat_2250533757',
    'explicit.stat_2974417149',
    'explicit.stat_1509134228',
    'explicit.stat_1310194496',
    'explicit.stat_681332047',
    'explicit.stat_210067635',
    'explicit.stat_2891184298',
    'explicit.stat_587431675',
    'explicit.stat_737908626',
    'explicit.stat_3556824919',
    'explicit.stat_4283407333',
    'explicit.stat_124131830',
    'explicit.stat_591105508',
    'explicit.stat_2254480358',
    'explicit.stat_1545858329',
    'explicit.stat_1600707273',
    'explicit.stat_4226189338',
    'explicit.stat_2162097452',
    'explicit.stat_9187492',
    'explicit.stat_1202301673',
    'explicit.stat_1940865751',
    'explicit.stat_709508406',
    'explicit.stat_1037193709',
    'explicit.stat_3336890334',
    'explicit.stat_2223678961',
    'explicit.stat_3032590688',
    'explicit.stat_1573130764',
    'explicit.stat_4067062424',
    'explicit.stat_1754445556',
    'explicit.stat_674553446',
    'explicit.stat_3141070085',
    'explicit.stat_387439868',
    'explicit.stat_3962278098',
    'explicit.stat_3291658075',
    'explicit.stat_2231156303',
    'explicit.stat_736967255',
    'explicit.stat_3015669065',
    'explicit.stat_2505884597',
    'explicit.stat_3278136794',
    'explicit.stat_3398787959',
    'explicit.stat_3981240776',
    'explicit.stat_3984865854',
    'explicit.stat_3917489142',
  ],
};

const REQUIRED_STAT_SEMANTICS = {
  poe1: [
    { id: 'explicit.stat_2375316951', mustMatch: /该装备.*暴击率|局部|区域/, mustNotMatch: /全域/ },
    { id: 'explicit.stat_587431675', mustMatch: /全域暴击率/, mustNotMatch: /\(区域\)/ },
    { id: 'explicit.stat_3484657501', mustMatch: /护甲.*\(区域\)/ },
    { id: 'explicit.stat_809229260', mustMatch: /护甲/, mustNotMatch: /\(区域\)/ },
    { id: 'explicit.stat_1062208444', mustMatch: /护甲提高.*\(区域\)/ },
    { id: 'explicit.stat_2866361420', mustMatch: /护甲提高/, mustNotMatch: /\(区域\)/ },
    { id: 'explicit.stat_53045048', mustMatch: /闪避值.*\(区域\)/ },
    { id: 'explicit.stat_2144192055', mustMatch: /闪避值/, mustNotMatch: /\(区域\)/ },
    { id: 'explicit.stat_124859000', mustMatch: /闪避值提高.*\(区域\)/ },
    { id: 'explicit.stat_2106365538', mustMatch: /闪避值提高/, mustNotMatch: /\(区域\)/ },
    { id: 'explicit.stat_4052037485', mustMatch: /能量护盾.*\(区域\)/ },
    { id: 'explicit.stat_4015621042', mustMatch: /能量护盾提高.*\(区域\)/ },
    { id: 'explicit.stat_2482852589', mustMatch: /能量护盾上限提高/, mustNotMatch: /\(区域\)/ },
    { id: 'explicit.stat_210067635', mustMatch: /攻击速度.*\(区域\)/ },
    { id: 'explicit.stat_681332047', mustMatch: /攻击速度/, mustNotMatch: /\(区域\)/ },
    { id: 'explicit.stat_691932474', mustMatch: /命中值.*\(区域\)/ },
    { id: 'explicit.stat_803737631', mustMatch: /命中值/, mustNotMatch: /\(区域\)/ },
    { id: 'explicit.stat_1509134228', mustMatch: /物理伤害提高/, mustNotMatch: /全局/ },
    { id: 'explicit.stat_1310194496', mustMatch: /全局物理伤害提高/ },
  ],
  poe2: [
    { id: 'explicit.stat_587431675', mustMatch: /暴击率提高/, mustNotMatch: /\(区域\)/ },
    { id: 'explicit.stat_3484657501', mustMatch: /护甲.*\(区域\)/ },
    { id: 'explicit.stat_809229260', mustMatch: /护甲/, mustNotMatch: /\(区域\)/ },
    { id: 'explicit.stat_1062208444', mustMatch: /护甲提高.*\(区域\)/ },
    { id: 'explicit.stat_2866361420', mustMatch: /护甲提高/, mustNotMatch: /\(区域\)/ },
    { id: 'explicit.stat_53045048', mustMatch: /闪避值.*\(区域\)/ },
    { id: 'explicit.stat_2144192055', mustMatch: /闪避值/, mustNotMatch: /\(区域\)/ },
    { id: 'explicit.stat_124859000', mustMatch: /闪避值提高.*\(区域\)/ },
    { id: 'explicit.stat_2106365538', mustMatch: /闪避值提高/, mustNotMatch: /\(区域\)/ },
    { id: 'explicit.stat_4052037485', mustMatch: /能量护盾.*\(区域\)/ },
    { id: 'explicit.stat_4015621042', mustMatch: /能量护盾提高/ },
    { id: 'explicit.stat_2482852589', mustMatch: /能量护盾上限提高/, mustNotMatch: /\(区域\)/ },
    { id: 'explicit.stat_210067635', mustMatch: /攻击速度.*\(区域\)/ },
    { id: 'explicit.stat_681332047', mustMatch: /攻击速度/, mustNotMatch: /\(区域\)/ },
    { id: 'explicit.stat_691932474', mustMatch: /命中值.*\(区域\)/ },
    { id: 'explicit.stat_803737631', mustMatch: /命中值/, mustNotMatch: /\(区域\)/ },
    { id: 'explicit.stat_1509134228', mustMatch: /物理伤害提高/, mustNotMatch: /全局/ },
    { id: 'explicit.stat_1310194496', mustMatch: /全局物理伤害提高/ },
  ],
};

const REQUIRED_ENDGAME_BASES = {
  poe1: [
    'Necrotic Armour',
    'Twilight Regalia',
    'Conquest Lamellar',
    'Royal Plate',
    "Lich's Circlet",
    'Warlock Gloves',
    'Warlock Boots',
    'Bone Helmet',
    'Titanium Spirit Shield',
    'Opal Ring',
    'Steel Ring',
    'Crystal Belt',
    'Stygian Vise',
    'Profane Wand',
    'Gemini Claw',
    'Vaal Regalia',
    'Heavy Belt',
  ],
  poe2: [
    'Siege Crossbow',
    'Chiming Staff',
    'Siphoning Wand',
    'Attuned Wand',
    'Omen Sceptre',
    'Rattling Sceptre',
    'Vile Robe',
    'Sacramental Robe',
    'Kamasan Tiara',
    'Utility Belt',
    'Heavy Belt',
    'Breach Ring',
    'Stellar Amulet',
    'Solar Amulet',
  ],
};

const REQUIRED_UNIQUES = {
  poe1: ['法师之血', '猎首', '致命的骄傲', '守望之眼', '禁断之火', '禁断之肉', '刺客之影'],
  poe2: ['奇思妙想', '均衡之符', '智行之手', '抗衡黑暗', '无根之源', '信念的棱镜', '轰天雷', '禁域面容', '英雄的悲歌'],
};

const REQUIRED_POE1_TIMELESS_PAIRS = [
  ['致命的骄傲', '永恒珠宝'],
  ['残酷的约束', '永恒珠宝'],
  ['好战的信仰', '永恒珠宝'],
  ['优雅的狂妄', '永恒珠宝'],
  ['英勇悲剧', '永恒珠宝'],
  ['光彩夺目', '永恒珠宝'],
  ['溃烂复仇', '凶残之凝珠宝'],
  ['熄灭之握', '锐利之凝珠宝'],
  ['噩兆统御', '安睡之凝珠宝'],
  ['毁灭渴望', '苍白之凝珠宝'],
  ['再造恶意', '聚合之凝珠宝'],
];

async function fetchJson(url) {
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  return res.json();
}

let failures = 0;
function check(label, ok, detail = '') {
  if (ok) {
    console.log(`  ✓ ${label}${detail ? `: ${detail}` : ''}`);
  } else {
    failures++;
    console.error(`  ✗ ${label}${detail ? `: ${detail}` : ''}`);
  }
}

async function verifyGame(game) {
  const apiPrefix = game === 'poe2' ? 'https://poe.game.qq.com/api/trade2/data' : 'https://poe.game.qq.com/api/trade/data';
  console.log(`\n=== Tencent CN Trade Schema Contract (${game.toUpperCase()}) ===`);

  const [leaguesData, filtersData, statsData, itemsData] = await Promise.all([
    fetchJson(`${apiPrefix}/leagues`),
    fetchJson(`${apiPrefix}/filters`),
    fetchJson(`${apiPrefix}/stats`),
    fetchJson(`${apiPrefix}/items`),
  ]);

  // 1. Leagues
  const leagueIds = new Set(leaguesData.result.map((l) => l.id));
  check('permanent league 永久 present', leagueIds.has('永久'), `${leagueIds.size} leagues`);

  // 2. Status filter
  const statusGroup = filtersData.result.find((g) => g.id === 'status_filters');
  const statusOptions = (statusGroup?.filters?.find((f) => f.id === 'status')?.option?.options ?? []).map((o) => o.id);
  check('status.option=securable supported', statusOptions.includes('securable'), `options=[${statusOptions.join(', ')}]`);

  // 3. Category filters
  const typeGroup = filtersData.result.find((g) => g.id === 'type_filters');
  const categoryIds = new Set(
    (typeGroup?.filters?.find((f) => f.id === 'category')?.option?.options ?? [])
      .map((o) => o.id)
      .filter(Boolean),
  );
  const missingCats = REQUIRED_CATEGORIES[game].filter((c) => !categoryIds.has(c));
  check('all WebPoB category filters valid', missingCats.length === 0, missingCats.length ? `missing: ${missingCats.join(', ')}` : `${REQUIRED_CATEGORIES[game].length}/${REQUIRED_CATEGORIES[game].length}`);

  // 4. Stat IDs & local-vs-global official semantics
  const statTextById = new Map();
  for (const g of statsData.result) {
    for (const e of g.entries) {
      statTextById.set(e.id, e.text ?? '');
    }
  }
  const missingStats = REQUIRED_STAT_IDS[game].filter((id) => !statTextById.has(id));
  check('all WebPoB weighted/drawer statIds valid', missingStats.length === 0, missingStats.length ? `missing: ${missingStats.join(', ')}` : `${REQUIRED_STAT_IDS[game].length}/${REQUIRED_STAT_IDS[game].length}`);

  const semanticFailures = [];
  for (const rule of REQUIRED_STAT_SEMANTICS[game]) {
    const text = statTextById.get(rule.id) ?? '';
    if (!text) {
      semanticFailures.push(`${rule.id} missing`);
      continue;
    }
    if (rule.mustMatch && !rule.mustMatch.test(text)) {
      semanticFailures.push(`${rule.id}="${text}" !~ ${rule.mustMatch}`);
    }
    if (rule.mustNotMatch && rule.mustNotMatch.test(text)) {
      semanticFailures.push(`${rule.id}="${text}" unexpectedly matched ${rule.mustNotMatch}`);
    }
  }
  check(
    'local vs global statId official descriptions verified',
    semanticFailures.length === 0,
    semanticFailures.length ? semanticFailures.join('; ') : `${REQUIRED_STAT_SEMANTICS[game].length}/${REQUIRED_STAT_SEMANTICS[game].length}`,
  );

  // 5. Bases zh-CN coverage & official endgame types
  const apiEntries = itemsData.result.flatMap((g) => g.entries);
  const officialTypes = new Set(apiEntries.filter((e) => e.type).map((e) => e.type.trim()));
  const officialNames = new Set(apiEntries.filter((e) => e.name).map((e) => e.name.trim()));
  const officialUniqueTypes = new Map();
  for (const e of apiEntries) {
    if (e.name && e.type) {
      const n = e.name.trim();
      const t = e.type.trim();
      const arr = officialUniqueTypes.get(n) ?? [];
      if (!arr.includes(t)) arr.push(t);
      officialUniqueTypes.set(n, arr);
    }
  }

  const basesPayload = JSON.parse(fs.readFileSync(path.join(DATA_DIR, `${game}-bases.json`), 'utf8'));
  const allBaseEntries = Object.entries(basesPayload.bases);
  const zhCovered = allBaseEntries.filter(([, b]) => typeof b.zh === 'string' && HAS_CJK_RE.test(b.zh)).length;
  const officialBaseMatches = allBaseEntries.filter(([, b]) => typeof b.zh === 'string' && officialTypes.has(b.zh.trim())).length;
  check(
    `${game}-bases.json zh-CN coverage 100%`,
    zhCovered === allBaseEntries.length,
    `${zhCovered}/${allBaseEntries.length} zh (${officialBaseMatches} exact in live Tencent API)`,
  );

  const badEndgameBases = [];
  for (const en of REQUIRED_ENDGAME_BASES[game]) {
    const zh = basesPayload.bases[en]?.zh;
    if (!zh || !officialTypes.has(zh.trim())) {
      badEndgameBases.push(`${en}->${zh ?? '(missing)'}`);
    }
  }
  check(
    'key endgame bases match official Tencent API types',
    badEndgameBases.length === 0,
    badEndgameBases.length ? `mismatched: ${badEndgameBases.join(', ')}` : `${REQUIRED_ENDGAME_BASES[game].length}/${REQUIRED_ENDGAME_BASES[game].length}`,
  );

  // 6. Uniques (name, type) pair contract
  const uniquesPayload = JSON.parse(fs.readFileSync(path.join(DATA_DIR, `${game}-uniques.json`), 'utf8'));
  const pairMismatches = [];
  let knownInApi = 0;
  for (const u of uniquesPayload.uniques) {
    if (!u.zh) continue;
    const n = u.zh.trim();
    if (!officialUniqueTypes.has(n)) continue;
    knownInApi++;
    if (u.bz && !officialUniqueTypes.get(n).includes(u.bz.trim())) {
      pairMismatches.push(`${u.en} (${n} / ${u.bz} != [${officialUniqueTypes.get(n).join('|')}])`);
    }
  }
  check(
    `${game}-uniques.json (zh, bz) pairs 100% aligned with Tencent API`,
    pairMismatches.length === 0,
    pairMismatches.length ? `mismatches (${pairMismatches.length}): ${pairMismatches.slice(0, 5).join('; ')}` : `${knownInApi} Tencent-known uniques verified`,
  );

  const missingIconicUniques = REQUIRED_UNIQUES[game].filter((n) => !officialNames.has(n));
  check(
    'iconic unique CN names exist verbatim in Tencent API',
    missingIconicUniques.length === 0,
    missingIconicUniques.length ? `missing: ${missingIconicUniques.join(', ')}` : `${REQUIRED_UNIQUES[game].length}/${REQUIRED_UNIQUES[game].length}`,
  );

  // 7. PoE 1 Legion / Timeless Jewel Trade contract (all 11 jewels, 23 conquerors, 16 Devotion variants)
  if (game === 'poe1') {
    const missingTimelessPairs = REQUIRED_POE1_TIMELESS_PAIRS.filter(
      ([name, type]) => !officialUniqueTypes.get(name)?.includes(type),
    );
    check(
      'all 11 PoE 1 Timeless jewel (name, type) pairs exist verbatim in Tencent API',
      missingTimelessPairs.length === 0,
      missingTimelessPairs.length
        ? `mismatched: ${missingTimelessPairs.map(([n, t]) => `${n}|${t}`).join(', ')}`
        : `${REQUIRED_POE1_TIMELESS_PAIRS.length}/${REQUIRED_POE1_TIMELESS_PAIRS.length}`,
    );

    const timelessData = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe1-timeless-jewels.json'), 'utf8'));
    const conquerorIds = [
      ...timelessData.conquerorKeystones
        .filter((c) => !c.legacy)
        .map((c) => `explicit.pseudo_timeless_jewel_${String(c.conqueror).toLowerCase()}`),
      'explicit.pseudo_timeless_jewel_zorath',
    ];
    const badConquerorStats = conquerorIds.filter((id) => {
      const text = statTextById.get(id);
      return !text || !text.includes('#');
    });
    check(
      'all 23 PoE 1 Timeless conqueror seed statIds exist with numeric # slot in Tencent API',
      badConquerorStats.length === 0 && conquerorIds.length === 23,
      badConquerorStats.length
        ? `invalid: ${badConquerorStats.join(', ')}`
        : `${conquerorIds.length}/${conquerorIds.length}`,
    );

    const devotionVariants = timelessData.devotionVariants ?? [];
    const badDevotionStats = devotionVariants.filter((v) => {
      const text = statTextById.get(v.tradeStatId);
      return !text || !text.includes('奉献');
    });
    check(
      'all 16 Militant Faith Devotion tradeStatIds exist with 奉献 semantics in Tencent API',
      badDevotionStats.length === 0 && devotionVariants.length === 16,
      badDevotionStats.length
        ? `invalid: ${badDevotionStats.map((v) => `${v.id}:${v.tradeStatId}`).join(', ')}`
        : `${devotionVariants.length}/${devotionVariants.length}`,
    );
  }
}

try {
  await verifyGame('poe1');
  await verifyGame('poe2');
  console.log('');
  if (failures > 0) {
    console.error(`FAIL: ${failures} Trade Schema Contract check(s) failed.`);
    process.exit(1);
  }
  console.log('PASS: All PoE 1 & PoE 2 Tencent CN Trade Schema Contract checks passed.');
} catch (err) {
  console.error('ERROR running Trade Schema Contract verifier:', err);
  process.exit(1);
}
