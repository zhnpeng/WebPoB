/**
 * Stage 5 — CalcBreakdown & Tree Node Power:
 *   Finalizes offence-dependent leech recovery caps, builds transparent Calcs Breakdown rows,
 *   computes passive/ascendancy point totals, and simulates tree node power deltas.
 */
import {
  DAMAGE_TYPES,
  formatCompactHitBound,
  isSolverCeilingReached,
  KeywordFlag,
  ModFlag,
  type Build,
  type CalcAllySummary,
  type Mod,
  type CalcOffenceOutput,
  type CalcOutput,
  type NodePowerDelta,
  type PassiveTreeData,
  type StatBreakdownRow,
  type StatBreakdownSectionId,
  type StatBreakdownFormulaStep,
  type StatBreakdownTable,
  type MaxHitReverseBreakdown,
} from '@webpob/core';
import {
  findMutuallyExclusiveMultipleChoiceOptionIds,
  createShortestPathFinder,
  getAscendancyStartNodeId,
  getTreeForGame,
  isUnallocatablePlaceholderNode,
  isWeaponSetDisallowedNode,
  removePassiveNodeWithWeaponSets,
  resolveCanonicalPassiveNodeId,
  resolvePassiveUnlockSet,
} from '@webpob/data';
import type { CalcSetupResult } from './calcSetup.js';
import type { CalcDefenceResult } from './calcDefence.js';
import { calculateBuild, prepareBuildOffenceRunner, arePreparedNodeModsSafe, canReusePassiveNodeStats } from './engine.js';
import { calcActionSpeedMod, matchesModSource } from './calcSharedHelpers.js';
import { formulaStep as step, scalingSteps } from './offenceBreakdown.js';
import { round2 } from './actorRuntimeTypes.js';
import type { EvaluatedStat, ModDB } from './modDb.js';
import { getMainSkillAilmentBreakdownMeta, getMainSkillLeechMeta, getMainSkillMinionBreakdownMeta } from './calcOffence.js';
import { WEAPON_MOD_FLAGS } from './actorBusRuntime.js';
import { parseModLines } from './modParser.js';
import { resolveActiveAlternateClassStartIds } from './alternateClassStart.js';
import { prunePoe2OrphanAllocations } from './poe2/jewelAndTreePoe2.js';
import { collectBuildModCoverage } from './calcCoverage.js';
import { elementalAvoidStats, SELF_SHOCK_EFFECT_STATS, SHOCK_AVOID_STATS, SHOCK_AVOID_TRANSFER } from './setupConfigAndCharges.js';
import { evaluateModTags } from './modTagEval.js';

type Sources = StatBreakdownRow['sources'];
const formatHit = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format;
const manaBeforeLifeStats = ['', 'Elemental', ...DAMAGE_TYPES].flatMap(type =>
  [`${type}DamageTakenFromManaBeforeLife`, `${type}HitDamageTakenFromManaBeforeLife`]);

function maxHitTable(mb: MaxHitReverseBreakdown): StatBreakdownTable {
  const unbounded = Boolean(mb.immune || mb.solverCapped || mb.overallTakenMult <= 0);
  return {
    caption: 'Reverse Max-Hit Split (PoB)', captionZh: '最大单次承伤反向分流拆解', captionZhTw: '最大單次承傷反向分流拆解',
    columns: [
      { key: 'split', label: 'Split', labelZh: '分流去向', labelZhTw: '分流去向', align: 'left' },
      { key: 'pool', label: 'Pool', labelZh: '可用承受池', labelZhTw: '可用承受池', align: 'right' },
      { key: 'incoming', label: 'Incoming', labelZh: '分流来伤', labelZhTw: '分流來傷', align: 'right' },
      { key: 'mult', label: 'Mult', labelZh: '承伤倍率', labelZhTw: '承傷倍率', align: 'right' },
      { key: 'taken', label: 'Taken', labelZh: '实际扣池', labelZhTw: '實際扣池', align: 'right' },
    ],
    rows: mb.splits.map(s => ({
      id: s.toType, damageType: s.toType,
      cells: {
        split: s.sharePct + '%',
        pool: isSolverCeilingReached(s.usablePool) ? formatCompactHitBound(s.usablePool, 'en') : formatHit(s.usablePool),
        incoming: unbounded ? '—' : formatHit(s.incomingAtMax),
        mult: '×' + s.takenMultAtMax.toFixed(3),
        taken: mb.immune ? '0' : unbounded ? '—' : formatHit(s.takenAtMax),
      },
    })),
  };
}

function maxHitSteps(maxHit: number, mb?: MaxHitReverseBreakdown): StatBreakdownFormulaStep[] {
  if (mb?.immune) {
    return [
      step('taken_mult', 'Combined Taken Mult', '综合承伤倍率', '綜合承傷倍率', '×0'),
      step('immune_status', 'Immune (0 Hit Damage Taken)', '免疫（承受击中伤害为 0）', '免疫（承受擊中傷害為 0）', '∞', '='),
    ];
  }
  if (mb && (mb.solverCapped || mb.overallTakenMult <= 0)) {
    return [
      step(
        'used_pool',
        'Used Hit Pool',
        '动用总承受池',
        '動用總承受池',
        mb.usedPool > 0 ? formatCompactHitBound(mb.usedPool, 'en') : '—',
      ),
      step(
        'capped_status',
        'Single-Hit Lethal Prevention Ceiling',
        '单次致死保护求解上限',
        '單次致死保護求解上限',
        formatCompactHitBound(maxHit, 'en'),
        '=',
      ),
    ];
  }
  const steps: StatBreakdownFormulaStep[] = [];
  if (mb) {
    steps.push(
      step('used_pool', 'Used Hit Pool', '动用总承受池', '動用總承受池', formatHit(mb.usedPool)),
      step('taken_mult', 'Combined Taken Mult', '综合承伤倍率', '綜合承傷倍率', '×' + mb.overallTakenMult.toFixed(4), '÷'),
    );
    if (Math.abs(mb.enemyDamageMult - 1) > 1e-4) {
      steps.push(step('enemy_mult', 'Enemy Damage Mult', '敌方伤害倍率', '敵方傷害倍率', '×' + mb.enemyDamageMult.toFixed(4), '÷'));
    }
  }
  steps.push(step('max_hit', 'Max Survivable Hit', '最大可承受单次击中', '最大可承受單次擊中', formatHit(maxHit), '='));
  return steps;
}

const resultStep = (value: number) => step('total', 'Total', '合计', '合計', value, '=');
const reservedSteps = (max: number, reserved: number, available: number) => [
  step('max', 'Maximum', '最大值', '最大值', max),
  step('reserved', 'Reserved', '已保留', '已保留', reserved, '−'),
  step('free', 'Unreserved', '未保留', '未保留', available, '='),
];

// Staged results have already applied their individual scaling buckets. Keep their
// evaluated contributors for inspection without applying INC or MORE a second time.
function stagedSources(stat: EvaluatedStat, qualifierTag?: string): Sources {
  return stat.sources
    .filter(s => s.type !== 'MAX' && s.type !== 'LIST' && (s.type === 'OVERRIDE' || Number(s.value) !== 0))
    .map<Sources[number]>(s => s.type === 'INC' || s.type === 'MORE'
      ? { ...s, type: 'FLAG', value: (Number(s.value) > 0 ? '+' : '') + +Number(s.value).toFixed(4) + '%' }
      : s.source === 'Campaign Penalty' ? { ...s, source: 'Base' } : s)
    .map(s => qualifierTag ? { ...s, source: `${s.source} [${qualifierTag}]` } : s);
}

function poisonTakenSources(taken: EvaluatedStat, activeEnemyDb: ModDB, qualifyEnemyTaken = false): Sources {
  const sources = taken.sources.map(s => {
    if (!matchesModSource(s, 'mech:poe2.festering_wounds', 'Festering Wounds')) return s;
    const festeringStacks = activeEnemyDb.getEvalContext().multipliers.FesteringWounds ?? Math.round(Number(s.value) / 2);
    return { ...s, source: `Festering Wounds (${festeringStacks})` };
  });
  const staged = stagedSources({ ...taken, sources });
  return qualifyEnemyTaken ? staged.map(s => /^(?:Festering Wounds|Withered) \(\d+\)$/.test(s.source)
    ? s : { ...s, source: `${s.source} [Enemy Taken]` }) : staged;
}

function thresholdRows(t: NonNullable<CalcDefenceResult['thresholds']>): StatBreakdownRow[] {
  const life = t.ci
    ? ['Life before Chaos Inoculation', '异灵之体前的生命', '異靈之體前的生命'] as const
    : ['Maximum Life', '生命上限', '生命上限'] as const;
  const half = ` ⌈${t.life} × 50%⌉`;
  const stunBase = t.stunBasedOn === 'Energy Shield' ? ['From Energy Shield', '来自能量护盾', '來自能量護盾'] as const
    : t.stunBasedOn === 'Mana' ? ['From Mana', '来自魔力', '來自魔力'] as const : life;
  const rows = [
    ['Stun Threshold', '晕眩门槛', '暈眩門檻', t.stun, t.stunBasedOn, stunBase],
    ['Elemental Ailment Threshold', '元素异常状态门槛', '元素異常狀態門檻', t.ailment, 'Life',
      [life[0] + half, life[1] + half, life[2] + half]],
  ] as const;
  return rows.map(([label, labelZh, labelZhTw, value, resource, baseLabel]) => {
    const { initial, stat, poolPct, pooled, extraEs, fromArmour, extraInc, base, incPct, total } = value;
    const sources: Sources = [{ source: `Base (${resource})`, type: 'BASE', value: initial }, ...stat.sources];
    const steps = [step('base', baseLabel[0], baseLabel[1], baseLabel[2], initial)];
    if (stat.base) steps.push(step('flat', 'Flat Modifiers', '固定加成', '固定加成', stat.base, '+'));
    if (extraEs) {
      sources.push({ source: 'Base (Energy Shield)', type: 'BASE', value: extraEs });
      steps.push(step('es', 'Additional Energy Shield', '额外能量护盾加成', '額外能量護盾加成', extraEs, '+'));
    }
    if (fromArmour) {
      sources.push({ source: 'Base (Armour)', type: 'BASE', value: fromArmour });
      steps.push(step('armour', 'From Armour', '来自护甲', '來自護甲', fromArmour, '+'));
    }
    if (poolPct.sources.length) {
      // Keep the individual percentages visible without summing them as flat threshold points.
      for (const s of poolPct.sources) {
        if (s.type === 'BASE') sources.push({ ...s, value: s.value + '%' });
      }
      const pool = t.usesMana ? 'Mana' : 'Energy Shield';
      sources.push({ source: `Base (${pool})`, type: 'BASE', value: pooled });
      const formula = ` ⌊${t.pool} × ${poolPct.base}%⌋`;
      steps.push(step('pool', 'Maximum ' + pool + formula, (t.usesMana ? '魔力上限' : '能量护盾上限') + formula,
        (t.usesMana ? '魔力上限' : '能量護盾上限') + formula, pooled, '+'));
    }
    if (extraInc) sources.push({ source: 'Base', type: 'INC', value: extraInc });
    steps.push(
      step('inc', 'Increased / Reduced', '提高与降低', '增加與減少', Math.max(0, 1 + incPct / 100), '×'),
      step('more', 'More / Less', '总增与总降', '更多與更少', stat.moreMultiplier, '×'),
      resultStep(total),
    );
    return { category: 'defence', section: 'def_ailments_stun', unit: '', label, labelZh, labelZhTw,
      base, incPct, moreMultiplier: stat.moreMultiplier, total, sources, formulaSteps: steps };
  });
}

function appendWorkbenchRows(build: Build, setup: CalcSetupResult, def: CalcDefenceResult,
  offence: CalcOffenceOutput, offenceRows: StatBreakdownRow[], defenceRows: StatBreakdownRow[]) {
  const { db, auraEnemyDb, ruleset } = setup;
  const { defence: d } = def;
  const ctx = db.getEvalContext();
  const sim = d.mitigationBreakdown;
  const sources = (names: readonly string[], flags = 0): Sources => stagedSources(db.calcStat(names, flags));
  const add = (section: StatBreakdownSectionId, label: string, labelZh: string, labelZhTw: string,
    total: number, unit: StatBreakdownRow['unit'], contributors: Sources, steps: StatBreakdownFormulaStep[] = [], base = total) => {
    const category = section.startsWith('offence_') ? 'offence' : 'defence';
    const target = category === 'offence' ? offenceRows : defenceRows;
    target.push({ category, section, label, labelZh, labelZhTw, total, unit,
      base, incPct: 0, moreMultiplier: 1, sources: contributors,
      formulaSteps: steps.some(s => s.op === '=') ? steps : [...steps, resultStep(total)] });
  };

  const skillFlags = offence.skillType === 'Attack' ? ModFlag.Attack : offence.skillType === 'Spell' ? ModFlag.Spell : 0;
  const minionMeta = getMainSkillMinionBreakdownMeta(offence);
  const baseSource = (value: number): Sources[number] => ({ source: 'Base', type: 'BASE', value });
  if (minionMeta) {
    const { minionDb, hitEnemyDb, flags, kwFlags, isSpell, baseSpeed, cooldownDriven, dominantDamage } = minionMeta;
    const minionSources = (names: string[]) => stagedSources(minionDb.calcStat(names, flags, kwFlags));
    const enemySources = (names: string[]) => stagedSources(hitEnemyDb.calcStat(names, flags, kwFlags));
    const scale = (base: number, stat: EvaluatedStat, floor = 0) => [
      step('base', 'Base', '基础', '基礎', base),
      step('inc', 'Increased / Reduced', '提高与降低', '增加與減少', Math.max(floor, 1 + stat.incPct / 100), '×'),
      step('more', 'More / Less', '总增与总降', '更多與更少', stat.moreMultiplier, '×'),
    ];
    const speed = minionDb.calcStat(cooldownDriven ? 'CooldownRecovery' : 'Speed', flags, kwFlags);
    const action = minionDb.calcStat('ActionSpeed', flags, kwFlags);
    const actionMult = cooldownDriven ? 1 : Math.max(0.1, 1 + action.incPct / 100) * action.moreMultiplier;
    const speedSteps = scale(baseSpeed, speed, cooldownDriven ? 0.01 : 0.1);
    if (actionMult !== 1) speedSteps.push(step('action', 'Action Speed', '行动速度', '行動速度', actionMult, '×'));
    if (minionMeta.speedCapped) {
      speedSteps.push(step('cap', 'Cooldown Cap', '冷却上限', '冷卻上限', offence.speed, '→'));
    }
    add('offence_speed', isSpell ? 'Minion Cast Speed' : 'Minion Attack Speed',
      isSpell ? '召唤物施法速度' : '召唤物攻击速度', isSpell ? '召喚物施法速度' : '召喚物攻擊速度',
      offence.speed, '/s', [baseSource(+baseSpeed.toFixed(4)), ...minionSources(['Speed', 'ActionSpeed', 'CooldownRecovery'])], speedSteps);
    add('offence_hit', 'Minion Damage Scaling', '召唤物伤害提高与总增', '召喚物傷害增加與更多',
      round2(Math.max(0, 1 + dominantDamage.incPct / 100) * dominantDamage.moreMultiplier), 'x',
      stagedSources(dominantDamage), scale(1, dominantDamage));
    add('offence_crit', 'Minion Critical Strike Chance', '召唤物暴击率', '召喚物暴擊率', offence.critChance, '%',
      [baseSource(minionMeta.baseCritChance), ...minionSources(['BaseCritChance', 'CritChance', 'CritChanceCap']),
        ...enemySources(['SelfCritChance'])], [
        step('base', 'Base Crit', '基础暴击几率', '基礎暴擊機率', minionMeta.baseCritChance + '%'),
        step('inc', 'Increased / Reduced', '提高与降低', '增加與減少', Math.max(0, 1 + minionMeta.critInc / 100), '×'),
        step('more', 'More / Less', '总增与总降', '更多與更少', minionMeta.critMore, '×'),
      ]);
    add('offence_crit', 'Minion Critical Strike Multiplier', '召唤物暴击伤害倍率', '召喚物暴擊傷害倍率',
      offence.critMultiplier, '%', [baseSource(minionMeta.baseCritMultiplier),
        ...minionSources(['CritMultiplier', 'CritDamageBonusFlat', 'CritDamageBonusInc']), ...enemySources(['SelfCritMultiplier'])],
      [step('base', 'Base', '基础', '基礎', minionMeta.baseCritMultiplier + '%')]);
    add('offence_crit', 'Minion Hit Chance (%)', '召唤物命中率 (%)', '召喚物命中率 (%)', offence.hitChance, '%',
      [...minionSources(['Accuracy', 'HitChance']), ...enemySources(['Evasion'])],
      minionMeta.accuracyRating === undefined ? [step('base', 'Base', '基础', '基礎', '100%')] : [
        step('accuracy', 'Accuracy', '命中值', '命中值', minionMeta.accuracyRating),
        step('enemy', 'Enemy Evasion', '敌人闪避值', '敵人閃避值', minionMeta.enemyEvasion, '→'),
      ]);
  }
  if (offence.averageHit > 0) {
    const average = Object.values(offence.damageByType).reduce((sum, range) => sum + range.average, 0);
    const hitStats = ['Damage', 'CritMultiplier', 'DoubleDamageChance', 'TripleDamageChance'];
    const present = DAMAGE_TYPES.filter(t => offence.damageByType[t].average > 0);
    const elemental = present.some(t => t !== 'Physical' && t !== 'Chaos');
    const contributors = minionMeta ? [
      baseSource(minionMeta.baseCritMultiplier),
      ...stagedSources(minionMeta.minionDb.calcStat([...hitStats, 'DoubleDamageChanceOnCrit',
        ...present.map(t => t + 'Damage'), ...(elemental ? ['ElementalDamage'] : [])],
        minionMeta.flags | ModFlag.Hit, minionMeta.kwFlags)),
      ...stagedSources(minionMeta.hitEnemyDb.calcStat(['DamageTaken', 'SelfCritMultiplier', ...present.map(t => t + 'DamageTaken'),
        ...(elemental ? ['ElementalDamageTaken'] : [])], minionMeta.flags, minionMeta.kwFlags)),
    ] : sources(hitStats, skillFlags | ModFlag.Hit);
    add('offence_hit', 'Average Hit Damage', '单次平均击中伤害', '單次平均擊中傷害', offence.averageHit, '', contributors, [
        step('hit', 'Average before Crit', '暴击前平均伤害', '暴擊前平均傷害', average),
        step('crit', 'Effective Crit Multiplier', '实际暴击倍率', '實際暴擊倍率', offence.effectiveCritMultiplier, '×'),
        step('double', 'Double / Triple Damage', '双倍与三倍伤害', '雙倍與三倍傷害', minionMeta?.doubleDamageMult ?? offence.offenceSummary?.doubleDamageMult ?? 1, '×'),
      ]);
  }
  if (offence.skillType === 'Attack') add('offence_crit', 'Attack Hit Chance (%)', '攻击命中率 (%)', '攻擊命中率 (%)',
    offence.hitChance, '%', sources(['Accuracy', 'HitChance'], skillFlags), [
      step('accuracy', 'Accuracy', '命中值', '命中值', offence.accuracyRating ?? 0),
      step('enemy', 'Enemy Evasion', '敌人闪避值', '敵人閃避值', offence.enemyEvasion ?? build.config.enemyEvasion, '→'),
    ]);
  if ((offence.areaOfEffectMod ?? 1) !== 1) {
    const area = minionMeta
      ? minionMeta.skillDb.calcStat('AreaOfEffect', minionMeta.aoeFlags, minionMeta.aoeKwFlags)
      : db.calcStat('AreaOfEffect', skillFlags);
    add('offence_speed', 'Area of Effect Multiplier', '范围效果倍率', '範圍效果倍率', offence.areaOfEffectMod!, 'x',
      stagedSources(area), [
        step('inc', 'Increased Area', '范围提高', '範圍增加', 1 + area.incPct / 100),
        step('more', 'More Area', '范围总增', '更多範圍', area.moreMultiplier, '×'),
      ]);
  }
  for (const [name, zh, tw, rate, stats] of [
    ['Ignite', '点燃', '點燃', offence.igniteDps, ['IgniteDamage', 'FireDotMultiplier', 'FireDamage']],
    ['Bleed', '流血', '流血', offence.bleedDps, ['BleedDamage', 'BleedingDamage', 'PhysicalDotMultiplier']],
    ['Poison', '中毒', '中毒', offence.poisonDps, ['PoisonDamage', 'ChaosDotMultiplier', 'ChaosDamage']],
    ['Impale', '穿刺', '穿刺', offence.impaleDps, ['ImpaleEffect', 'ImpaleChance', 'ImpaleDamage']],
  ] as const) {
    if (!rate || rate <= 0) continue;
    const names = name === 'Impale' ? stats : [...stats, 'DamageOverTimeMultiplier', 'DamageOverTime'];
    let mods: EvaluatedStat;
    let extraSources: Sources = [];
    if (minionMeta) {
      const { minionDb, enemyDb, hitEnemyDb, flags, kwFlags, ailmentFlags, ailmentKwFlags } = minionMeta;
      if (name === 'Impale') {
        mods = minionDb.calcStat(['Damage', 'PhysicalDamage', ...stats, 'ImpaleStacksMax'], flags | ModFlag.Hit, kwFlags);
        extraSources = stagedSources(hitEnemyDb.calcStat(['DamageTaken', 'PhysicalDamageTaken'], flags, kwFlags));
      } else {
        const [type, keywords, damageStats] = name === 'Poison'
          ? ['Chaos', KeywordFlag.Poison | KeywordFlag.Chaos | KeywordFlag.ChaosDot, minionMeta.poisonStats] as const
          : name === 'Ignite'
            ? ['Fire', KeywordFlag.Ignite | KeywordFlag.Fire | KeywordFlag.FireDot,
              ['Damage', 'FireDamage', 'ElementalDamage', 'IgniteDamage', 'BurningDamage', 'DotDamage', 'DamageOverTime']] as const
            : ['Physical', KeywordFlag.Bleed | KeywordFlag.Physical | KeywordFlag.PhysicalDot,
              ['Damage', 'PhysicalDamage', 'BleedDamage', 'BleedingDamage', 'DotDamage', 'DamageOverTime']] as const;
        const kw = ailmentKwFlags | keywords;
        mods = minionDb.calcStat(damageStats, ailmentFlags, kw);
        // Damage over time multipliers and faster ailments are separate from increased damage.
        const multipliers = minionDb.calcStat(['DamageOverTimeMultiplier', 'DotMultiplier',
          type + 'DotMultiplier', name + 'DotMultiplier'], ailmentFlags, kw);
        const faster = minionDb.calcStat([name + 'Faster', 'AilmentFaster'], flags | ailmentFlags, kw);
        const taken = enemyDb.calcStat(['DamageTaken', 'DotDamageTaken', 'DamageTakenOverTime', 'DamageOverTimeTaken',
          type + 'DamageTaken', type + 'DamageOverTimeTaken', type + 'DamageTakenOverTime', name + 'DamageTaken',
          type + 'Resist', ...(name === 'Ignite' ? ['ElementalDamageTaken', 'ElementalDamageTakenOverTime', 'ElementalResist'] : [])],
          ailmentFlags, kw);
        extraSources = [...stagedSources(multipliers), ...stagedSources(faster),
          ...(name === 'Poison' ? poisonTakenSources(taken, enemyDb) : stagedSources(taken))];
      }
    } else if (build.game === 'poe2' && name === 'Poison') {
      const ailmentMeta = getMainSkillAilmentBreakdownMeta(offence);
      const skillDb = ailmentMeta?.skillDb ?? db;
      const activeEnemyDb = ailmentMeta?.enemyDb ?? auraEnemyDb;
      const flags = ailmentMeta?.flags ?? skillFlags;
      const ailmentFlags = ModFlag.Dot | ModFlag.Ailment | (flags & WEAPON_MOD_FLAGS);
      const poisonKw = ((ailmentMeta?.keywordFlags ?? 0) & ~KeywordFlag.Hit) |
        KeywordFlag.Ailment | KeywordFlag.Poison | KeywordFlag.Chaos | KeywordFlag.ChaosDot |
        (flags & ModFlag.Attack ? KeywordFlag.Attack : 0) | (flags & ModFlag.Spell ? KeywordFlag.Spell : 0);
      mods = skillDb.calcStat(names, ailmentFlags, poisonKw);
      const magnitude = skillDb.calcStat(['AilmentEffect', 'AilmentMagnitude', 'DamagingAilmentMagnitude', 'PoisonMagnitude'],
        ailmentFlags, poisonKw);
      const poisonRate = skillDb.calcStat(['AilmentFaster', 'PoisonFaster', 'AilmentDealDamageFaster', 'DamageFaster',
        'AilmentSlower', 'PoisonSlower'], flags | ailmentFlags, poisonKw);
      const taken = activeEnemyDb.calcStat(['DamageTaken', 'DotDamageTaken', 'DamageTakenOverTime',
        'ChaosDamageTaken', 'ChaosDamageTakenOverTime', 'PoisonDamageTaken', 'ChaosResist'], ailmentFlags, poisonKw);
      extraSources = [
        ...stagedSources(magnitude, 'Poison Magnitude'),
        ...stagedSources(poisonRate, 'Faster Poison'),
        ...poisonTakenSources(taken, activeEnemyDb, true),
        ...stagedSources(activeEnemyDb.calcStat('SelfPoisonFaster'), 'Faster Poison'),
      ];
    } else {
      mods = db.calcStat(names, skillFlags);
    }
    add('offence_ailment', name + ' DPS', zh + '每秒伤害', tw + '每秒傷害', rate, '/s', [...stagedSources(mods), ...extraSources], [
      step('inc', 'Increased Damage', '伤害提高', '傷害增加', mods.incPct + '%'),
      step('more', 'More Damage', '伤害总增倍率', '更多傷害倍率', mods.moreMultiplier, '→'),
      step('rate', 'Damage per Second', '每秒伤害', '每秒傷害', rate, '='),
    ]);
  }
  for (const [name, zh, cost, perSec] of [
    ['Mana', '魔力', offence.manaCost, offence.manaPerSecond],
    ['Life', '生命', offence.lifeCost, offence.lifePerSecond],
  ] as const) {
    if (!cost || cost <= 0) continue;
    add('offence_cost', 'Skill ' + name + ' Cost', '技能' + zh + '消耗', '技能' + zh + '消耗', cost, '',
      sources([name + 'Cost', 'Cost'], skillFlags), [
        step('cost', 'Cost per Use', '每次消耗', '每次消耗', cost),
        step('rate', 'Uses per Second', '每秒使用次数', '每秒使用次數', offence.speed, '×'),
        step('perSec', 'Cost per Second', '每秒消耗', '每秒消耗', perSec ?? cost * offence.speed, '='),
      ]);
  }

  add('res_life', 'Unreserved Life', '未保留生命', '未保留生命', d.lifeUnreserved, '',
    sources(['LifeReserved', 'LifeReservationEfficiency']), reservedSteps(d.life, d.lifeReserved, d.lifeUnreserved));
  add('res_mana', 'Unreserved Mana', '未保留魔力', '未保留魔力', d.manaUnreserved, '',
    sources(['ManaReserved', 'ManaReservationEfficiency']), reservedSteps(d.mana, d.manaReserved ?? 0, d.manaUnreserved));
  const basePct = db.flag('NoInherentManaRegen') ? 0 : build.game === 'poe2' ? 4 : 1.75;
  const regenPct = basePct + db.sum('BASE', 'ManaRegenPercent');
  const recovery = ['ManaRecoveryRate', 'RecoveryRate'];
  const regen = db.calcStat(build.game === 'poe2' ? ['ManaRegen', ...recovery] : 'ManaRegen');
  const manaRecovery = build.game === 'poe2' ? 1 : Math.max(0, 1 + db.sum('INC', recovery) / 100) * db.more(recovery);
  add('res_mana', 'Mana Regeneration', '每秒魔力回复', '每秒魔力回復', d.manaRegen, '/s',
    [{ source: 'Base', type: 'BASE', value: basePct + '%' }, ...sources(['ManaRegen', 'ManaRegenPercent', ...recovery])], [
      step('percent', 'From Mana', '魔力百分比', '魔力百分比', d.mana + ' × ' + regenPct + '%'),
      step('flat', 'Flat Regen', '固定回复', '固定回復', db.sum('BASE', 'ManaRegen'), '+'),
      step('scaling', 'Regen Multiplier', '回复倍率', '回復倍率', Math.max(0, 1 + regen.incPct / 100) * regen.moreMultiplier, '×'),
      step('recovery', 'Recovery Rate', '回复速率', '回復速率', manaRecovery, '×'),
    ]);
  const recoupDurationSec = d.recoupDurationSec ?? (build.game === 'poe2' ? 8 : 4);
  for (const [name, zh, tw, section, pct, stat, dur = recoupDurationSec] of [
    ['Life', '生命', '生命', 'res_life', d.lifeRecoupPct, 'Life', d.lifeRecoupDurationSec],
    ['Mana', '魔力', '魔力', 'res_mana', d.manaRecoupPct, 'Mana', d.manaRecoupDurationSec],
    ['ES', '能量护盾', '能量護盾', 'res_es', d.esRecoupPct, 'EnergyShield', d.esRecoupDurationSec],
  ] as const) {
    if (pct && pct > 0) {
      const recoveryPct = ctx.stats[stat + 'RecoupRecoveryPct'] ?? pct;
      const recoupStats = [stat + 'Recoup', 'DamageRecoupedAs' + stat, 'RecoupRecoveryAmount', 'RecoupSpeed'];
      if (stat === 'Mana' && db.flag('AddLifeRecoupToManaRecoup')) recoupStats.push('LifeRecoup', 'DamageRecoupedAsLife');
      // Duration overrides are flags, which calcStat omits from numeric provenance.
      const durationSources: Sources = [3, 4].flatMap(seconds =>
        [`${seconds}SecondRecoup`, `${seconds}Second${stat}Recoup`].flatMap(flag => {
          if (!db.flag(flag)) return [];
          const mods = db.entriesByPrefix(flag).find(([name]) => name === flag)?.[1] ?? [];
          return mods.filter(m => m.type === 'FLAG' && m.value === true &&
              !m.flags && !m.keywordFlags && evaluateModTags(m, ctx).active)
            .map(m => ({ source: m.source, nodeId: m.sourceNodeId, type: 'FLAG' as const, value: `${seconds}s` }));
        }));
      add(section, name + ' Recoup (%)', zh + '吸纳 (%)', tw + '吸納 (%)', pct, '%',
        [...sources(recoupStats), ...durationSources], [
          step('duration', 'Recoup Duration', '吸纳持续时间', '吸納持續時間', dur + 's'),
          step('rate', 'Recovery per Second', '每秒恢复', '每秒回復', round2(recoveryPct / dur) + '%/s', '→'),
        ]);
    }
  }
  if (build.game === 'poe2' && def.ward > 0) {
    const { ward, wardEval, wardRegenFromMana } = def;
    const lifeAsWard = wardEval.sources.reduce((total, source) => total +
      (source.source === 'Life Gained as Extra Runic Ward' ? Number(source.value) : 0), 0);
    const wardFlat = db.sum('BASE', 'WardTotal');
    add('res_ward_guard', 'Maximum Runic Ward', '最大符文结界', '最大符文結界', ward, '', [
      ...stagedSources(wardEval), ...sources(['WardTotal']),
    ], [
      step('base', 'Base Runic Ward', '基础符文结界', '基礎符文結界', wardEval.base - lifeAsWard),
      ...(lifeAsWard ? [step('life', 'Extra Runic Ward from Life', '生命提供的额外符文结界', '生命提供的額外符文結界', lifeAsWard, '+')] : []),
      step('inc', 'Increased / Reduced', '提高与降低', '增加與減少', Math.max(0, 1 + wardEval.incPct / 100), '×'),
      step('more', 'More / Less', '总增与总降', '更多與更少', wardEval.moreMultiplier, '×'),
      ...(wardFlat ? [step('flat', 'Runic Ward after Scaling', '倍率结算后符文结界', '倍率結算後符文結界', wardFlat, '+')] : []),
    ]);
    const wardRegenStats = ['WardRegen', 'WardRecoveryRate', 'RecoveryRate'];
    const wardRegen = db.calcStat(wardRegenStats);
    const wardRegenPct = 5 + db.sum('BASE', 'WardRegenPercent');
    const regenDisabled = db.flag(['NoWardRegen', 'CannotGainWard']);
    add('res_ward_guard', 'Runic Ward Regeneration', '每秒符文结界回复', '每秒符文結界回復', d.wardRegen ?? 0, '/s', [
      { source: 'Base', type: 'BASE', value: '5%' }, ...sources([...wardRegenStats, 'WardRegenPercent']),
    ], regenDisabled ? [] : [
      step('percent', 'From Maximum Runic Ward', '符文结界百分比', '符文結界百分比', `${ward} × ${wardRegenPct}%`),
      step('flat', 'Flat Regeneration', '固定回复', '固定回復', db.sum('BASE', 'WardRegen'), '+'),
      step('scaling', 'Regeneration Multiplier', '回复倍率', '回復倍率', Math.max(0, 1 + wardRegen.incPct / 100) * wardRegen.moreMultiplier, '×'),
      ...(wardRegenFromMana > 0 ? [step('mana', 'Mana Regeneration Applied to Runic Ward', '魔力回复同时回复符文结界',
        '魔力回復同時回復符文結界', wardRegenFromMana, '+')] : []),
    ]);
  }
  if (d.poe1GuardPool) {
    const names = { MoltenShell: 'Molten Shell', ArcaneCloak: 'Arcane Cloak', Steelskin: 'Steelskin' };
    const skill = build.config.activeGuardSkill;
    const name = skill && skill !== 'None' ? names[skill] : def.guardSkillName;
    add('res_ward_guard', 'Guard', '护卫', '防衛', d.poe1GuardPool, '',
      [{ source: name ? 'Skill: ' + name : 'Config', type: 'BASE', value: d.poe1GuardPool }],
      [step('absorb', 'Absorption', '吸收比例', '吸收比例', d.poe1GuardAbsorbPct + '%')]);
  }

  const damageNames = {
    Physical: ['物理', '物理'], Fire: ['火焰', '火焰'], Cold: ['冰霜', '冰冷'],
    Lightning: ['闪电', '閃電'], Chaos: ['混沌', '混沌'],
  } as const;
  for (const [name, value, max, over] of [
    ['Fire', d.fireResist, d.fireMaxResist, d.fireResistOvercap],
    ['Cold', d.coldResist, d.coldMaxResist, d.coldResistOvercap],
    ['Lightning', d.lightningResist, d.lightningMaxResist, d.lightningResistOvercap],
    ['Chaos', d.chaosResist, d.chaosMaxResist, d.chaosResistOvercap],
  ] as const) {
    const [zh, tw] = damageNames[name];
    const stat = name + 'Resist';
    const uncapped = ctx.stats['Uncapped' + stat] ?? value + over;
    add('def_resist', name + ' Resistance (%)', zh + '抗性 (%)', tw + '抗性 (%)', value, '%',
      sources(name === 'Chaos' ? [stat] : [stat, 'ElementalResist']), [
        step('raw', 'Uncapped', '未封顶', '未封頂', uncapped + '%'),
        step('cap', 'Maximum', '上限', '上限', max + '%', '→'),
        step('effective', 'Effective', '实际抗性', '實際抗性', value + '%', '='),
        step('over', 'Overcap', '超额抗性', '超額抗性', over + '%'),
      ], uncapped);
    add('def_resist', 'Maximum ' + name + ' Resistance (%)', zh + '抗性上限 (%)', tw + '抗性上限 (%)', max, '%',
      sources([stat + 'Max', 'AllMaxResist', 'AllResistMaxOverride']), [
        step('base', 'Base', '基础', '基礎', ruleset.defaultMaxResist + '%'),
        step('raw', 'Before Cap', '封顶前', '封頂前', db.sum('BASE', stat + 'Max') + '%', '→'),
        step('cap', 'Hard Cap', '最高上限', '最高上限', '90%', '→'),
      ], db.sum('BASE', stat + 'Max'));
  }
  const phys = sim?.byType[0];
  const simulated = Number(build.config.rawInputs?.enemyPhysicalDamage) > 0 && !!phys?.afterShift;
  const extra = db.sum('BASE', 'PhysDamageReduction');
  const endurance = phys?.additionalDrSources.filter(s => /^Endurance Charges/.test(s.source)).reduce((n, s) => n + s.value, 0) ?? 0;
  add('def_armour', 'Physical Damage Reduction (%)', '物理伤害减免 (%)', '物理傷害減免 (%)', d.physDamageReduction, '%',
    sources(['Armour', 'PhysDamageReduction']), [
      step('hit', 'Reference Hit', '参考击中', '參考擊中', simulated ? phys!.afterShift : 1500),
      step('armour', 'Armour Reduction', '护甲减免', '護甲減免', (simulated ? phys!.armourDrPct : def.referenceArmourDrPct) + '%', '→'),
      step('charges', 'Endurance Charges', '耐力球', '耐力球', endurance + '%', '+'),
      step('extra', 'Additional Reduction', '额外减免', '額外減免', (extra - endurance) + '%', '+'),
      step('cap', 'Cap', '上限', '上限', '90%', '→'),
      step('overwhelm', 'Overwhelm', '压制物理减免', '壓制物理減免', (simulated ? phys!.enemyOverwhelmPct : 0) + '%', '−'),
    ]);
  add('def_evasion', 'Evade Chance (%)', '闪避几率 (%)', '閃避機率 (%)', d.evadeChance, '%',
    sources(['Evasion', 'EvadeChance']), [
      step('evasion', 'Evasion', '闪避值', '閃避值', d.evasion),
      step('accuracy', 'Enemy Accuracy', '敌人命中值', '敵人命中值', d.enemyAccuracy ?? 0, '→'),
    ]);
  if (d.deflectionRating || d.deflectChance) add('def_evasion', 'Deflection (%)', '偏斜 (%)', '偏斜 (%)',
    d.deflectChance ?? 0, '%', sources(['DeflectionRating', 'EvasionGainAsDeflection', 'ArmourGainAsDeflection']), [
      step('rating', 'Rating', '偏斜值', '偏斜值', d.deflectionRating ?? 0),
      step('effect', 'Effect', '效果', '效果', d.deflectEffectPct + '%'),
    ]);
  if (d.attackDodgeChance) add('def_evasion', 'Attack Dodge Chance (%)', '攻击躲避几率 (%)', '攻擊躲避機率 (%)',
    d.attackDodgeChance, '%', sources(['AttackDodgeChance']));
  if (d.spellDodgeChance) add('def_evasion', 'Spell Dodge Chance (%)', '法术躲避几率 (%)', '法術躲避機率 (%)',
    d.spellDodgeChance, '%', sources(['SpellDodgeChance']));
  for (const [name, zh, tw, value, raw, cap, stats] of [
    ['Attack', '攻击', '攻擊', d.blockChance, def.rawAttackBlock, d.maxBlockChance, ['BlockChance', 'BlockChanceMax']],
    ['Spell', '法术', '法術', d.spellBlockChance, def.rawSpellBlock, d.maxSpellBlockChance,
      ['SpellBlockChance', 'SpellBlockChanceMax', ...(build.game === 'poe2' ? ['BlockChance', 'BlockChanceMax'] : [])]],
  ] as const) {
    const mods = sources(stats);
    if (name === 'Spell' && !value && !mods.length) continue;
    add('def_block_suppress', name + ' Block Chance (%)', zh + '格挡率 (%)', tw + '格擋率 (%)', value, '%', mods, [
      step('raw', 'Uncapped', '未封顶', '未封頂', raw + '%'),
      step('cap', 'Maximum Block', '格挡上限', '格擋上限', cap + '%', '→'),
    ], raw);
  }
  if (ruleset.supportsSpellSuppression || d.spellSuppressionChance) {
    add('def_block_suppress', 'Spell Suppression Chance (%)', '法术压制率 (%)', '法術壓抑率 (%)',
      d.spellSuppressionChance, '%', sources(['SpellSuppressionChance', 'SpellSuppressionEffect']), [
        step('raw', 'Uncapped', '未封顶', '未封頂', db.sum('BASE', 'SpellSuppressionChance') + '%'),
        step('effect', 'Suppression Effect', '压制效果', '壓抑效果', d.spellSuppressionEffectPct + '%'),
      ], db.sum('BASE', 'SpellSuppressionChance'));
  }
  for (const [name, zh, tw, enabled, maximum] of [
    ['Endurance', '耐力球', '耐力球', build.config.useEnduranceCharges, d.maxEnduranceCharges],
    ['Frenzy', '狂怒球', '狂怒球', build.config.useFrenzyCharges, d.maxFrenzyCharges],
    ['Power', '暴击球', '暴擊球', build.config.usePowerCharges, d.maxPowerCharges],
    ['Rage', '怒火', '怒火', build.config.rage, d.maxRage],
  ] as const) {
    const rage = name === 'Rage';
    const value = ctx.multipliers[rage ? name : name + 'Charge'] ?? 0;
    if (!enabled && !value && (rage || (maximum ?? 3) <= 3)) continue;
    add('def_charges_flasks', rage ? name : name + ' Charges', zh + '上限与当前', tw + '上限與目前', value, 'count',
      sources(rage ? ['MaximumRage'] : ['Max' + name + 'Charges', 'Min' + name + 'Charges']), [
        step('max', 'Maximum', '上限', '上限', maximum ?? 0),
        step('current', 'Current', '当前', '目前', value, '='),
      ]);
  }

  const elemental = elementalAvoidStats(build, db);
  // calcStat only returns numeric modifiers. Include the active transfer flag as provenance.
  const transferSources: Sources = elemental.includes(SHOCK_AVOID_TRANSFER)
    ? db.entriesByPrefix(SHOCK_AVOID_TRANSFER).flatMap(([, mods]) => mods)
      .filter(m => m.name === SHOCK_AVOID_TRANSFER && m.type === 'FLAG' && m.value === true &&
        !m.flags && !m.keywordFlags && evaluateModTags(m, ctx).active)
      .map(m => ({ source: m.source, nodeId: m.sourceNodeId, type: 'FLAG', value: 1 }))
    : [];
  for (const [name, zh, tw, value, stats] of [
    ['Elemental Ailment', '元素异常', '元素異常', Math.max(0, Math.min(100, db.sum('BASE', elemental))), elemental],
    ['Ignite', '点燃', '點燃', d.igniteAvoidChance, ['AvoidIgnite', ...elemental]],
    ['Shock', '感电', '感電', d.shockAvoidChance ?? 0, SHOCK_AVOID_STATS],
    ['Chill & Freeze', '冰缓和冻结', '冰緩與冰凍', Math.min(d.chillAvoidChance ?? 0, d.freezeAvoidChance ?? 0), ['AvoidChill', 'AvoidFreeze', ...elemental]],
    ['Bleed', '流血', '流血', d.bleedAvoidChance, ['AvoidBleed', 'AvoidBleeding', 'AvoidAilments']],
    ['Poison', '中毒', '中毒', d.poisonAvoidChance, ['AvoidPoison', 'AvoidAilments']],
    ['Stun', '晕眩', '暈眩', d.stunAvoidChance, ['AvoidStun']],
  ] as const) {
    if (!value && !['Shock', 'Stun', 'Ignite', 'Chill & Freeze', 'Elemental Ailment'].includes(name)) continue;
    const beforeImmunity = name === 'Chill & Freeze'
      ? db.sum('BASE', elemental) + Math.min(db.sum('BASE', 'AvoidChill'), db.sum('BASE', 'AvoidFreeze'))
      : db.sum('BASE', stats);
    const stages = [step('base', 'Before Immunity', '免疫前', '免疫前', beforeImmunity + '%')];
    if (name === 'Chill & Freeze') stages.push(
      step('chill', 'Chill', '冰缓', '冰緩', (d.chillAvoidChance ?? 0) + '%'),
      step('freeze', 'Freeze', '冻结', '冰凍', (d.freezeAvoidChance ?? 0) + '%'),
    );
    const contributors = sources(stats);
    if (stats.some(stat => stat === SHOCK_AVOID_TRANSFER)) contributors.push(...transferSources);
    add('def_ailments_stun', name + ' Avoidance (%)', '避免' + zh + '几率 (%)', '避免' + tw + '機率 (%)',
      value ?? 0, '%', contributors, stages);
  }
  if (def.thresholds) defenceRows.push(...thresholdRows(def.thresholds));
  for (const [name, zh, tw, value, stats] of [
    ['Curse', '诅咒', '詛咒', d.curseEffectOnSelfPct, ['CurseEffectOnSelf']],
    ['Shock', '感电', '感電', d.shockEffectOnSelfPct, SELF_SHOCK_EFFECT_STATS],
  ] as const) {
    add('def_ailments_stun', name + ' Effect on Self (%)', '自身受到的' + zh + '效果 (%)', '自身受到的' + tw + '效果 (%)',
      value ?? 100, '%', sources(stats), [
        step('base', 'Base', '基础', '基礎', '100%'),
        step('inc', 'Effect Modifier', '效果修正', '效果修正', db.sum('INC', stats) + '%', '+'),
        step('more', 'Effect Multiplier', '效果倍率', '效果倍率', db.more(stats), '×'),
        ...(value === 0 && (1 + db.sum('INC', stats) / 100) * db.more(stats) > 0
          ? [step('prevented', 'Immune or Avoided', '免疫或避免', '免疫或避免', '0%', '→')] : []),
        step('total', 'Total', '合计', '合計', (value ?? 100) + '%', '='),
      ]);
  }

  const momPct = d.momPct ?? 0;
  if (momPct > 0) {
    add('def_damage_taken', 'Damage Taken from Mana before Life (%)', '魔力优先承伤 (%)', '魔力優先承傷 (%)',
      momPct, '%', sources(manaBeforeLifeStats));
  }
  if (!sim) return;
  const pools = sim.pools;
  const momManaPool = sim.pools.manaBefore ?? d.manaUnreserved;
  const ehpImmune = sim.totalIncomingRaw > 0 && sim.totalMitigatedDamage === 0;
  const ehpCapped = !ehpImmune && isSolverCeilingReached(d.effectiveHitPool);
  add('def_damage_taken', 'Effective Hit Pool', '有效生命池', '有效生命池', d.effectiveHitPool, '',
    sources(['DamageTaken', 'DamageTakenWhenHit', 'BlockChance', 'SpellBlockChance', 'SpellSuppressionChance', ...manaBeforeLifeStats]), [
      step('pool', 'Life + ES', '生命与能量护盾', '生命與能量護盾', pools.lifeBefore + pools.esBefore),
      ...(momPct > 0 && momManaPool > 0 ? [step('mana_pool', 'Mana Pool (MoM)', '魔力承伤池', '魔力承傷池', momManaPool, '+')] : []),
      step('mitigation', 'Mitigation', '减伤', '減傷', sim.overallMitigationPct + '%', '→'),
      step('avoidance', 'Avoidance', '避免承伤', '避免承傷', sim.enemyMissChancePct + '%', '→'),
      step('hits', 'Expected Hits', '预计击中次数', '預計擊中次數', ehpImmune || ehpCapped ? '∞' : (sim.expectedHitsBeforeDeath ?? 0), '→'),
      ...(ehpImmune
        ? [step('immune_status', 'Immune (0 Hit Damage Taken)', '免疫（承受击中伤害为 0）', '免疫（承受擊中傷害為 0）', '∞', '=')]
        : ehpCapped
          ? [step('capped_status', 'Effective Hit Pool Ceiling', '有效生命池求解上限', '有效生命池求解上限', formatCompactHitBound(d.effectiveHitPool, 'en'), '=')]
          : []),
    ]);
  const fmtSignedPct = (n: number) => (n > 0 ? '+' : '') + +n.toFixed(2) + '%';
  const identity = ({ sourceId, actor }: { sourceId?: string; actor?: string; source?: string }) => {
    return { ...(sourceId != null && { sourceId }), ...(actor != null && { actor }) };
  };
  type TaggedSource = Sources[number] & { dedupKey: string };
  const tagSources = (
    raw: ReadonlyArray<{ source: string; sourceId?: string; actor?: string; nodeId?: number; type: Sources[number]['type']; value: number | string; stat?: string }>,
    bucket: string,
  ): TaggedSource[] => {
    const occ = new Map<string, number>();
    return raw.map(s => {
      const statKey = !s.sourceId && s.source.startsWith('Endurance Charges') ? 'EnduranceCharges' : (s.stat ?? bucket);
      const baseKey = JSON.stringify([statKey, s.sourceId ?? s.source, s.actor ?? 'player', s.nodeId ?? null, s.type, s.value]);
      const idx = occ.get(baseKey) ?? 0;
      occ.set(baseKey, idx + 1);
      return {
        ...identity(s),
        source: s.source,
        ...(s.nodeId != null ? { nodeId: s.nodeId } : {}),
        type: s.type,
        value: s.value,
        dedupKey: `${baseKey}#${idx}`,
      };
    });
  };
  const poolSources: TaggedSource[] = (sim.activeBuffers ?? [])
    .filter(b => ['guard', 'mom', 'ward', 'prevented_life_loss'].includes(b.kind))
    .flatMap(b => tagSources(
      (b.sources ?? []).map(s => ({
        ...identity(s),
        source: s.source,
        ...(s.nodeId != null ? { nodeId: s.nodeId } : {}),
        type: 'BASE' as const,
        value: b.kind === 'guard'
          ? b.value
          : b.kind === 'ward'
            ? formatHit(s.value)
            : fmtSignedPct(s.value),
        stat: s.stat ?? `buffer:${b.kind}`,
      })),
      `buffer:${b.kind}`,
    ));
  const nonCritMoreSources: TaggedSource[] = tagSources(
    db.calcStat('NonCriticalStrikeDamageTaken').sources
      .filter(s => s.type === 'MORE' && typeof s.value === 'number' && s.value !== 0)
      .map(s => ({
        ...identity(s),
        source: s.source,
        ...(s.nodeId != null ? { nodeId: s.nodeId } : {}),
        type: 'MORE' as const,
        value: Math.max(-100, Number(s.value)),
        stat: 'NonCriticalStrikeDamageTaken',
      })),
    'NonCriticalStrikeDamageTaken',
  );
  const destinationSources = new Map(sim.byType.map(dest => {
    const type = dest.damageType;
    const elemental = type !== 'Physical' && type !== 'Chaos';
    const mechStats: string[] = [];
    if (type !== 'Physical' && !db.flag('SelfIgnore' + type + 'Resistance') &&
      !(type === 'Lightning' && db.flag('DoryanisPrototype'))) {
      mechStats.push(type + 'ResistMax', 'AllMaxResist', 'AllResistMaxOverride');
    }
    if (dest.appliedArmour > 0 || dest.appliedArmourPct) {
      if (type === 'Physical' && build.game === 'poe1' && db.flag(['PhysicalReductionBasedOnWard', 'BlackScytheTraining'])) {
        mechStats.push('PhysicalReductionBasedOnWardPercent');
      } else {
        mechStats.push('ArmourDefendPct', 'ArmourAppliesTo' + type + 'DamageTaken');
        if (elemental) mechStats.push('ArmourAppliesToEle', 'ArmourAppliesToElementalPct');
        if (type === 'Chaos' && build.game === 'poe1') mechStats.push('ArmourAppliesToChaos');
        if (type === 'Chaos' && build.game === 'poe2') {
          mechStats.push('ArmourAppliesToChaosDamage', 'EvasionAppliesToChaosDamageTaken');
        }
      }
    }
    const statEntries = mechStats.flatMap(stat =>
      db.calcStat(stat).sources
        .filter(s => s.type !== 'MAX' && s.type !== 'LIST' && (s.type === 'OVERRIDE' || Number(s.value) !== 0))
        .map(s => ({
          ...identity(s),
          source: s.source,
          ...(s.nodeId != null ? { nodeId: s.nodeId } : {}),
          type: (s.type === 'OVERRIDE' ? 'OVERRIDE' : 'BASE') as Sources[number]['type'],
          value: s.type === 'OVERRIDE' ? '=' + +Number(s.value).toFixed(2) + '%' : fmtSignedPct(Number(s.value)),
          stat,
        })),
    );
    const addDrEntries = dest.additionalDrSources.map(s => ({
      ...identity(s),
      source: s.source,
      ...(s.nodeId != null ? { nodeId: s.nodeId } : {}),
      type: 'BASE' as const,
      value: fmtSignedPct(s.value),
      stat: s.stat ?? 'AdditionalDR',
    }));
    const incEntries = dest.additiveTakenSources.map(s => ({
      ...identity(s),
      source: s.source,
      ...(s.nodeId != null ? { nodeId: s.nodeId } : {}),
      type: 'INC' as const,
      value: s.value,
      stat: s.stat ?? 'AdditiveTaken',
    }));
    const moreEntries = dest.multiplicativeFactors
      .filter(f => f.id !== 'crit_branch_taken' && f.id !== 'non_crit_branch_taken' && f.id !== 'companion_redirect')
      .map(factor => ({
        ...identity(factor),
        source: factor.source ?? 'Config: ' + factor.labelEn,
        ...(factor.nodeId != null ? { nodeId: factor.nodeId } : {}),
        type: 'MORE' as const,
        value: Math.max(-100, factor.pctDelta),
        stat: factor.stat ?? factor.id,
      }));
    const entries: TaggedSource[] = [
      ...tagSources(statEntries, 'mechStat'),
      ...tagSources(addDrEntries, 'additionalDr'),
      ...tagSources(incEntries, 'additiveTaken'),
      ...tagSources(moreEntries, 'moreTaken'),
      ...nonCritMoreSources,
    ];
    return [type, entries] as const;
  }));
  for (const row of sim.byType) {
    const name = row.damageType;
    const [zh, tw] = damageNames[name];
    const mb = row.maxHitBreakdown;
    const destinations = mb ? mb.splits.filter(s => s.sharePct > 0).map(s => s.toType) : [name];
    const shiftEntries = tagSources(
      row.shiftedOut.flatMap(shift => shift.sources.map(s => ({
        ...identity(s),
        source: s.source,
        ...(s.nodeId != null ? { nodeId: s.nodeId } : {}),
        type: 'BASE' as const,
        value: fmtSignedPct(s.value),
        stat: s.stat ?? `${name}TakenAs${shift.to}`,
      }))),
      'shiftedOut',
    );
    const companionEntries: TaggedSource[] = mb?.companionRedirectPct && mb.companionRedirectPct > 0
      ? tagSources([{
          source: 'Config: Companion Damage Transfer',
          type: 'MORE' as const,
          value: Math.max(-100, -mb.companionRedirectPct),
          stat: 'companion_redirect',
        }], 'companion')
      : [];
    const contributors: Sources = [];
    const seen = new Set<string>();
    let incPct = 0;
    let moreMultiplier = 1;
    for (const s of [
      ...shiftEntries,
      ...destinations.flatMap(type => destinationSources.get(type) ?? []),
      ...companionEntries,
      ...poolSources,
    ]) {
      if (seen.has(s.dedupKey)) continue;
      seen.add(s.dedupKey);
      const { dedupKey: _dedupKey, ...clean } = s;
      contributors.push(clean);
      if (clean.type === 'INC' && typeof clean.value === 'number') incPct += clean.value;
      if (clean.type === 'MORE' && typeof clean.value === 'number') {
        moreMultiplier *= Math.max(0, 1 + clean.value / 100);
      }
    }
    // Normalize the generic scaling fields for inspector consumers. The threshold itself
    // is solved jointly across destinations and explained by the reverse equation.
    const scale = Math.max(0, 1 + incPct / 100) * moreMultiplier;
    defenceRows.push({
      category: 'defence', section: 'def_damage_taken', unit: '',
      label: name + ' Max Hit', labelZh: '最大' + zh + '单次承伤', labelZhTw: '最大' + tw + '單次承傷',
      base: scale > 0 ? row.maxHitTaken / scale : row.maxHitTaken, incPct, moreMultiplier,
      total: row.maxHitTaken, sources: contributors, formulaSteps: maxHitSteps(row.maxHitTaken, mb),
      ...(mb && Number.isFinite(row.maxHitTaken) && { breakdownTable: maxHitTable(mb) }),
    });
    const dotNames = ['DamageTaken', name + 'DamageTaken', 'DotDamageTaken', name + 'DotDamageTaken',
      'DamageTakenOverTime', name + 'DamageTakenOverTime', ...(name !== 'Chaos' && name !== 'Physical'
        ? ['ElementalDamageTaken', 'ElementalDotDamageTaken', 'ElementalDamageTakenOverTime'] : [])];
    add('def_damage_taken', name + ' DoT Pool', zh + '持续伤害承受池', tw + '持續傷害承受池',
      row.dotEhp, '', sources(dotNames), [
        step('pool', 'Usable Pool', '可用资源', '可用資源', def.dotPools[name]),
        step('taken', 'DoT Taken Multiplier', '持续承伤倍率', '持續承傷倍率', row.dotTakenMult, row.dotTakenMult ? '÷' : '→'),
      ]);
  }
}

// These defence rows depend on the selected skill's weapon set.
const skillRecoveryRows = new WeakSet<StatBreakdownRow>();
export function isSkillRecoveryRow(row: StatBreakdownRow): boolean {
  return skillRecoveryRows.has(row);
}

function buildBreakdownRows(
  build: Build,
  setup: CalcSetupResult,
  def: CalcDefenceResult,
  offence: CalcOffenceOutput,
  poe2LeechRows: StatBreakdownRow[],
  leechMeta: ReturnType<typeof getMainSkillLeechMeta>,
  fallbackSkillFlags: number,
  leechSteps: StatBreakdownFormulaStep[],
  rawEsLeech: number,
  capEsLeech: number,
): StatBreakdownRow[] {
  const { db, ruleset } = setup;
  const {
    defence,
    str,
    dex,
    int,
    strStat,
    dexStat,
    intStat,
    life,
    lifeEval,
    energyShield,
    esEval,
    ward,
    wardEval,
    mana,
    manaEval,
    spirit,
    spiritEval,
    nightguardPool,
    nightguardReserved,
    nightguardUnreserved,
    armour,
    armourEval,
    evasion,
    evasionEval,
    moveSpeedEval,
    momPct,
    lifeRecoveryRateMod,
    poe2Guard,
  } = def;

  const offenceRows: StatBreakdownRow[] = (offence.offenceBreakdowns ?? []).map((row) => ({
    ...row,
    category: row.category ?? 'offence',
  }));
  const isPoe2AdditiveLifeRegen = build.game === 'poe2';
  const lifeRegenBaseOnlyEval = db.calcStat('LifeRegen');
  const lifeRegenEval = isPoe2AdditiveLifeRegen
    ? db.calcStat(['LifeRegen', 'LifeRecoveryRate', 'RecoveryRate'])
    : lifeRegenBaseOnlyEval;
  const lifeRegenPctEval = db.calcStat('LifeRegenPercent');
  const lifeRecRateEval = db.calcStat(['LifeRecoveryRate', 'RecoveryRate']);
  const lifeRecRateSources =
    !isPoe2AdditiveLifeRegen && Math.abs(lifeRecoveryRateMod - 1) > 1e-4
      ? lifeRecRateEval.sources
          .filter((s) => (s.type === 'INC' || s.type === 'MORE') && typeof s.value === 'number' && Math.abs(s.value) > 1e-6)
          .map((s) => ({
            ...s,
            source: `${s.source} (Life Recovery Rate)`,
            type: 'FLAG' as const,
            value: Math.round((s.value as number) * 10) / 10,
          }))
      : [];
  const lifeRegenSources = [
    ...(isPoe2AdditiveLifeRegen
      ? [
          ...lifeRegenBaseOnlyEval.sources.filter((s) => s.type === 'BASE'),
          ...lifeRegenEval.sources.filter((s) => s.type !== 'BASE'),
        ]
      : lifeRegenEval.sources
    ).map((s) => ({
      ...s,
      value: typeof s.value === 'number' ? Math.round(s.value * 10) / 10 : s.value,
    })),
    ...lifeRegenPctEval.sources
      .filter((s) => s.type === 'BASE' && typeof s.value === 'number' && Math.abs(s.value) > 1e-6)
      .map((s) => ({
        ...s,
        type: 'BASE' as const,
        value: `${Math.round(((life * (s.value as number)) / 100) * 10) / 10} (${s.value}% Life)`,
      })),
    ...lifeRecRateSources,
    ...(!isPoe2AdditiveLifeRegen && Math.abs(lifeRecoveryRateMod - 1) > 1e-4
      ? [{ source: 'Life Recovery Rate Total', type: 'MORE' as const, value: (lifeRecoveryRateMod - 1) * 100 }]
      : []),
  ];
  const lifeRegenBaseTotal =
    Math.round((lifeRegenBaseOnlyEval.base + (life * lifeRegenPctEval.base) / 100) * 100) / 100;
  const effLifeRegenMore = isPoe2AdditiveLifeRegen
    ? Math.round(lifeRegenEval.moreMultiplier * 100) / 100
    : Math.round(lifeRegenEval.moreMultiplier * lifeRecoveryRateMod * 100) / 100;

  const movementActionSpeed = calcActionSpeedMod(db, build.game);
  const movementSpeed: typeof moveSpeedEval = {
    ...moveSpeedEval,
    moreMultiplier: moveSpeedEval.moreMultiplier * movementActionSpeed,
    sources: [
      ...moveSpeedEval.sources,
      ...(movementActionSpeed !== 1
        ? [{ source: 'Action Speed Total', type: 'MORE' as const, value: (movementActionSpeed - 1) * 100 }]
        : []),
    ],
  };

  // Conversions and per-slot defence modifiers take effect after global scaling.
  function withPoolAdjustment(stat: typeof lifeEval, total: number, source: string): typeof lifeEval {
    const difference = Math.round((total - stat.total) * 100) / 100;
    if (Math.abs(difference) <= 0.5 || stat.sources.some((entry) => entry.type === 'OVERRIDE')) {
      return stat;
    }
    return { ...stat, sources: [...stat.sources, { source, type: 'FLAG', value: `${difference > 0 ? '+' : ''}${difference}` }] };
  }
  const rechargeBaseRate = db.override('EnergyShieldRecharge') ?? (build.game === 'poe2' ? 0.125 : 1 / 3);
  const rechargeEval = db.calcStat(['EnergyShieldRecharge', 'EnergyShieldRechargeRate']);
  const esRecoveryEval = db.calcStat(['EnergyShieldRecoveryRate', 'RecoveryRate']);
  const esRecoveryRateMod = Math.max(0, 1 + esRecoveryEval.incPct / 100) * esRecoveryEval.moreMultiplier;
  const esRecRateSources = Math.abs(esRecoveryRateMod - 1) > 1e-4
    ? esRecoveryEval.sources
        .filter((s) => (s.type === 'INC' || s.type === 'MORE') && typeof s.value === 'number' && Math.abs(s.value) > 1e-6)
        .map((s) => ({
          ...s,
          source: `${s.source} (ES Recovery Rate)`,
          type: 'FLAG' as const,
          value: Math.round((s.value as number) * 10) / 10,
        }))
    : [];
  const rechargeAppliesToLife = db.flag(['EnergyShieldRechargeAppliesToLife', 'EternalYouth']) && !db.flag('CannotRecoverLifeOutsideLeech');
  const rechargeDisabled = db.flag(['NoEnergyShieldRecharge', 'NoEsRecharge', 'CannotGainEnergyShield']) || rechargeAppliesToLife;
  const esRechargeMore = rechargeDisabled ? 0 : rechargeEval.moreMultiplier * esRecoveryRateMod;
  const esRechargeSources = [
    ...rechargeEval.sources,
    ...esRecRateSources,
    ...(!rechargeDisabled && Math.abs(esRecoveryRateMod - 1) > 1e-4
      ? [{ source: 'ES Recovery Rate Total', type: 'MORE' as const, value: (esRecoveryRateMod - 1) * 100 }]
      : []),
    ...(rechargeDisabled
      ? [{ source: rechargeAppliesToLife ? 'Eternal Youth (Redirected to Life)' : 'Energy Shield Recharge Disabled', type: 'MORE' as const, value: -100 }]
      : []),
  ];
  const esRegenDisabled = db.flag(['NoEnergyShieldRegen', 'NoEsRegen', 'CannotGainEnergyShield']);
  const lifeRegenBlocked = db.flag('NoLifeRegen') || db.flag('CannotGainLife') || db.flag('CannotRecoverLifeOutsideLeech');
  const zoPoe1 = build.game === 'poe1' && !lifeRegenBlocked && db.flag('ZealotsOath');
  const lifeToEsConv = !lifeRegenBlocked && !zoPoe1
    ? Math.min(100, Math.max(0, db.sum('BASE', 'LifeRegenAppliesToEnergyShield'))) / 100
    : 0;
  const esRegenFlatEval = db.calcStat('EnergyShieldRegen');
  const esRegenPctEval = db.calcStat('EnergyShieldRegenPercent');
  const regenNames = build.game === 'poe2'
    ? ['EnergyShieldRegen', 'EnergyShieldRecoveryRate', 'RecoveryRate']
    : ['EnergyShieldRegen'];
  const esRegenEval = db.calcStat(regenNames);
  const zoExtraFlat = zoPoe1
    ? Math.max(0, lifeRegenBaseOnlyEval.base)
    : lifeToEsConv > 0
      ? Math.floor(lifeRegenBaseOnlyEval.base * lifeToEsConv * 100) / 100
      : 0;
  const zoExtraPct = zoPoe1
    ? Math.max(0, lifeRegenPctEval.base)
    : lifeToEsConv > 0
      ? Math.floor(lifeRegenPctEval.base * lifeToEsConv * 100) / 100
      : 0;
  const esRegenBaseTotal = Math.round(
    (esRegenFlatEval.base + zoExtraFlat + (energyShield * (esRegenPctEval.base + zoExtraPct)) / 100) * 100,
  ) / 100;
  const esRegenMore = esRegenDisabled
    ? 0
    : esRegenEval.moreMultiplier * (build.game !== 'poe2' ? esRecoveryRateMod : 1);
  const esRegenRawSources = [
    ...esRegenEval.sources,
    ...esRegenPctEval.sources
      .filter((s) => s.type === 'BASE' && typeof s.value === 'number' && Math.abs(s.value) > 1e-6)
      .map((s) => ({
        ...s,
        type: 'BASE' as const,
        value: `${Math.round(((energyShield * (s.value as number)) / 100) * 10) / 10} (${s.value}% ES)`,
      })),
    ...(zoPoe1 || lifeToEsConv > 0
      ? [
          ...lifeRegenBaseOnlyEval.sources
            .filter((s) => s.type === 'BASE' && typeof s.value === 'number' && Math.abs(s.value) > 1e-6)
            .map((s) => ({
              ...s,
              source: `${s.source} (Zealot's Oath)`,
              type: 'BASE' as const,
              value: zoPoe1 ? (s.value as number) : Math.floor((s.value as number) * lifeToEsConv * 100) / 100,
            })),
          ...lifeRegenPctEval.sources
            .filter((s) => s.type === 'BASE' && typeof s.value === 'number' && Math.abs(s.value) > 1e-6)
            .map((s) => {
              const effPct = zoPoe1 ? (s.value as number) : Math.floor((s.value as number) * lifeToEsConv * 100) / 100;
              return {
                ...s,
                source: `${s.source} (Zealot's Oath)`,
                type: 'BASE' as const,
                value: `${Math.round(((energyShield * effPct) / 100) * 10) / 10} (${effPct}% ES)`,
              };
            }),
        ]
      : []),
    ...(!esRegenDisabled && build.game !== 'poe2' ? esRecRateSources : []),
    ...(!esRegenDisabled && build.game !== 'poe2' && Math.abs(esRecoveryRateMod - 1) > 1e-4
      ? [{ source: 'ES Recovery Rate Total', type: 'MORE' as const, value: (esRecoveryRateMod - 1) * 100 }]
      : []),
    ...(esRegenDisabled
      ? [{ source: 'Energy Shield Regeneration Disabled', type: 'MORE' as const, value: -100 }]
      : []),
  ];
  const esRegenAdjusted = withPoolAdjustment(
    {
      base: esRegenBaseTotal,
      incPct: esRegenEval.incPct,
      moreMultiplier: esRegenMore,
      total: esRegenBaseTotal * Math.max(0, 1 + esRegenEval.incPct / 100) * esRegenMore,
      sources: esRegenRawSources,
    },
    defence.esRegen,
    'Energy Shield Regeneration Overflow and Recovery',
  );
  const rechargeDelayBase = db.override('EnergyShieldRechargeBase') ?? (build.game === 'poe2' ? 4 + db.sum('BASE', 'EnergyShieldRechargeFaster') : 2);
  const rechargeDelayEval = db.calcStat(['EnergyShieldRechargeFaster', 'EnergyShieldRechargeDelay']);
  const delayDivisor = Math.max(0.01, 1 + rechargeDelayEval.incPct / 100);
  const delayMore = (defence.esRechargeDelay ?? 0) === 0 ? 0 : 1 / delayDivisor;
  const rechargeDelaySources = [
    ...rechargeDelayEval.sources.map((s) =>
      s.type === 'INC' || s.type === 'MORE'
        ? { ...s, type: 'FLAG' as const, value: `${Number(s.value) >= 0 ? '+' : ''}${s.value}% faster start` }
        : s,
    ),
    ...((defence.esRechargeDelay ?? 0) === 0
      ? [{ source: 'Energy Shield Recharge Disabled', type: 'MORE' as const, value: -100 }]
      : Math.abs(delayMore - 1) > 1e-6
        ? [{ source: 'Faster Start Divisor', type: 'MORE' as const, value: (delayMore - 1) * 100 }]
        : []),
  ];
  const esRecoveryRows: StatBreakdownRow[] = energyShield > 0 || defence.esRegen !== 0 || (defence.esRecharge ?? 0) > 0 ? [
    { label: 'ES Regen', labelZh: '能量护盾再生', labelZhTw: '能量護盾再生', category: 'defence', unit: '/s',
      ...esRegenAdjusted, total: defence.esRegen },
    { label: 'ES Recharge Rate', labelZh: '能量护盾充能速率', labelZhTw: '能量護盾充能速率', category: 'defence', unit: '/s',
      base: Math.round(energyShield * rechargeBaseRate * 100) / 100, incPct: rechargeEval.incPct, moreMultiplier: esRechargeMore,
      total: defence.esRecharge ?? 0, sources: esRechargeSources,
      note: `Base: ${(rechargeBaseRate * 100).toFixed(1)}% of Maximum ES per second.`,
      noteZh: `基础：每秒恢复最大能量护盾的 ${(rechargeBaseRate * 100).toFixed(1)}%。`,
      noteZhTw: `基礎：每秒恢復最大能量護盾的 ${(rechargeBaseRate * 100).toFixed(1)}%。` },
    { label: 'ES Recharge Delay', labelZh: '能量护盾充能延迟', labelZhTw: '能量護盾充能延遲', category: 'defence',
      base: rechargeDelayBase, incPct: 0, moreMultiplier: delayMore, total: defence.esRechargeDelay ?? 0, sources: rechargeDelaySources,
      note: `Base delay: ${rechargeDelayBase.toFixed(1)}s; divided by faster start modifier.`,
      noteZh: `基础延迟：${rechargeDelayBase.toFixed(1)} 秒；除以充能提前修正。`,
      noteZhTw: `基礎延遲：${rechargeDelayBase.toFixed(1)} 秒；除以充能提前修正。` },
    ...(!leechMeta?.poe2 && defence.esLeechRate && defence.esLeechRate > 0 ? [{
      label: 'ES Leech Rate', labelZh: '能量护盾偷取速率', labelZhTw: '能量護盾偷取速率',
      category: 'defence' as const, unit: '/s' as const, ...db.calcStat('EsLeech'), total: defence.esLeechRate,
      formulaSteps: [
        step('raw', 'Raw Leech', '未封顶偷取速率', '未封頂偷取速率', Number(rawEsLeech.toFixed(2)) + '/s'),
        step('cap', 'Leech Cap', '偷取速率上限', '偷取速率上限', Number(capEsLeech.toFixed(2)) + '/s', '→'),
        step('effective', 'Effective Leech', '实际偷取速率', '實際偷取速率', defence.esLeechRate + '/s', '='),
      ],
    }] : []),
  ] : [];
  const charmSlots = db.calcStat('CharmSlots');
  const omniSteps = (): StatBreakdownFormulaStep[] => {
    const attrs = ['Str', 'Dex', 'Int'];
    const omni = ['Omniscience', 'Omni'];
    const base = setup.preUniqueRes.restoredBaseAttributes;
    const converted = db.sumOmni('BASE', attrs) - (base ? base.str + base.dex + base.int : 0);
    const flat = Math.max(0, db.sum('BASE', omni) + converted);
    const inc = db.sum('INC', omni) + db.sumOmni('INC', attrs);
    const more = db.more(omni) * db.moreOmni(attrs);
    const total = defence.omniscience ?? setup.preUniqueRes.omniscienceTotal;
    const steps = [
      step('base', 'Base after Attribute Conversion', '属性转换后基础值', '屬性轉換後基礎值', flat),
      step('inc', 'Increased / Reduced', '提高与降低', '增加與減少', Math.max(0, 1 + inc / 100), '×'),
      step('more', 'More / Less', '总增与总降', '更多與更少', more, '×'),
    ];
    // Later stat changes may alter attribute inputs after the two-pass conversion was locked.
    if (Math.round(flat * Math.max(0, 1 + inc / 100) * more) !== total) {
      return [step('converted', 'Omniscience after Conversion', '转换后全知', '轉換後全知', total, '=')];
    }
    return [...steps, resultStep(total)];
  };
  const defenceRows: StatBreakdownRow[] = [
    ...poe2LeechRows,
    ...(!leechMeta?.poe2 && defence.lifeLeechRate ? [{
      label: 'Life Leech Rate', labelZh: '生命偷取速率', labelZhTw: '生命偷取速率', category: 'defence' as const,
      section: 'res_life' as const, unit: '/s' as const, base: defence.lifeLeechRate, incPct: 0, moreMultiplier: 1,
      total: defence.lifeLeechRate, sources: db.calcStat('LifeLeech', fallbackSkillFlags).sources
        .map(s => ({ ...s, type: 'FLAG' as const })), formulaSteps: leechSteps,
    }] : []),
    ...(build.game === 'poe2' && (charmSlots.base > 0 || charmSlots.total > 0)
      ? [{ label: 'Charm Limit', labelZh: '咒符栏位上限', labelZhTw: '護符欄位上限',
          category: 'defence' as const, ...charmSlots }] : []),
    ...esRecoveryRows,
    { label: 'Maximum Life', labelZh: '最大生命', labelZhTw: '最大生命', category: 'defence', ...withPoolAdjustment(lifeEval, life, 'Life After Conversion'), total: life },
    ...(defence.lifeRegen > 0
      ? [
          {
            label: 'Life Regeneration',
            labelZh: '每秒生命回复',
            labelZhTw: '每秒生命回復',
            category: 'defence' as const,
            unit: '/s' as const,
            ...(!isPoe2AdditiveLifeRegen && Math.abs(lifeRecoveryRateMod - 1) > 1e-4
              ? {
                  note: `Includes Life Recovery Rate ×${lifeRecoveryRateMod.toFixed(2)}`,
                  noteZh: `已计入生命回复速率倍率 ×${lifeRecoveryRateMod.toFixed(2)}`,
                  noteZhTw: `已計入生命回復速率倍率 ×${lifeRecoveryRateMod.toFixed(2)}`,
                }
              : {}),
            base: lifeRegenBaseTotal,
            incPct: Math.round(lifeRegenEval.incPct * 10) / 10,
            moreMultiplier: effLifeRegenMore,
            total: defence.lifeRegen,
            sources: lifeRegenSources,
          },
        ]
      : []),
    { label: 'Maximum Energy Shield', labelZh: '最大能量护盾', labelZhTw: '最大能量護盾', category: 'defence', ...withPoolAdjustment(esEval, energyShield, 'Energy Shield After Equipment Modifiers and Conversion'), total: energyShield },
    ...(build.game === 'poe1' && ward > 0 ? [{ label: 'Ward', labelZh: '结界', labelZhTw: '結界', category: 'defence' as const, ...wardEval, total: ward }] : []),
    ...(build.game === 'poe2' && poe2Guard && poe2Guard.guardPool > 0 ? [{
      label: 'Guard', labelZh: '护卫', labelZhTw: '防衛', category: 'defence' as const,
      base: poe2Guard.guardPool, incPct: 0, moreMultiplier: 1, total: poe2Guard.guardPool,
      sources: poe2Guard.sources.map(source => ({ ...source, type: 'FLAG' as const })),
      note: `Maximum of active sources; capped at 200% of maximum ${poe2Guard.capSource === 'life' ? 'Life' : 'Energy Shield'} (${poe2Guard.maxGuardCap}).`,
      noteZh: `取生效来源中的最大值；上限为最大${poe2Guard.capSource === 'life' ? '生命' : '能量护盾'}的 200%（${poe2Guard.maxGuardCap}）。`,
      noteZhTw: `取生效來源中的最大值；上限為最大${poe2Guard.capSource === 'life' ? '生命' : '能量護盾'}的 200%（${poe2Guard.maxGuardCap}）。`,
    }] : []),
    ...(nightguardPool > 0 ? [{
      label: 'Nightguard', labelZh: '夜卫', labelZhTw: '夜衛', category: 'defence' as const,
      base: nightguardPool, incPct: 0, moreMultiplier: 1, total: nightguardPool,
      sources: [
        { source: 'Base', type: 'BASE' as const, value: nightguardPool },
        { source: `Config: ${nightguardReserved}`, type: 'FLAG' as const, value: nightguardReserved },
        { source: `${nightguardPool} − ${nightguardReserved}`, type: 'FLAG' as const, value: nightguardUnreserved },
      ],
      note: `Total: ${nightguardPool}; reserved: ${nightguardReserved}; unreserved: ${nightguardUnreserved}. Only unreserved Nightguard can reserve whole hits.`,
      noteZh: `总量：${nightguardPool}；已预留：${nightguardReserved}；未预留：${nightguardUnreserved}。仅未预留的夜卫可承受完整击中。`,
      noteZhTw: `總量：${nightguardPool}；已預留：${nightguardReserved}；未預留：${nightguardUnreserved}。僅未預留的夜衛可承受完整擊中。`,
    }] : []),
    { label: 'Maximum Mana', labelZh: '最大魔力', labelZhTw: '最大魔力', category: 'defence', ...manaEval, total: mana },
    ...(ruleset.supportsSpirit
      ? [{ label: 'Spirit', labelZh: '精魂', labelZhTw: '精魂', category: 'defence' as const, ...spiritEval, total: spirit }]
      : []),
    { label: 'Armour', labelZh: '护甲', labelZhTw: '護甲', category: 'defence', ...withPoolAdjustment(armourEval, armour, 'Armour After Equipment Modifiers and Conversion'), total: armour },
    { label: 'Evasion Rating', labelZh: '闪避值', labelZhTw: '閃避值', category: 'defence', ...withPoolAdjustment(evasionEval, evasion, 'Evasion After Equipment Modifiers'), total: evasion },
    { label: 'Strength', labelZh: '力量', labelZhTw: '力量', category: 'defence', ...strStat, total: str },
    { label: 'Dexterity', labelZh: '敏捷', labelZhTw: '敏捷', category: 'defence', ...dexStat, total: dex },
    { label: 'Intelligence', labelZh: '智慧', labelZhTw: '智慧', category: 'defence', ...intStat, total: int },
    ...(build.game === 'poe1' && setup.preUniqueRes.crystallisedOmniscienceActive
      ? [
          {
            label: 'Omniscience',
            labelZh: '全知',
            labelZhTw: '全知',
            category: 'defence' as const,
            ...db.calcStat('Omniscience'),
            formulaSteps: omniSteps(),
            total: defence.omniscience ?? setup.preUniqueRes.omniscienceTotal,
          },
        ]
      : []),
    { label: 'Movement Speed (%)', labelZh: '移动速度 (%)', labelZhTw: '移動速度 (%)', category: 'defence', unit: '%' as const, ...movementSpeed, total: defence.movementSpeedPct },
    ...(momPct > 0
      ? [
          {
            label: 'Mind Over Matter (%)',
            labelZh: build.game === 'poe2' ? '魔力优先承伤 (%)' : '心灵升华魔力承伤 (%)',
            labelZhTw: build.game === 'poe2' ? '魔力優先承傷 (%)' : '心靈昇華魔力承傷 (%)',
            category: 'defence' as const,
            unit: '%' as const,
            ...db.calcStat('DamageTakenFromManaBeforeLife'),
            total: momPct,
          },
        ]
      : []),
  ];
  for (const row of defenceRows) {
    if (row.label === 'Spirit') row.formulaSteps = reservedSteps(spirit, defence.spiritReserved, defence.spiritUnreserved);
    if (row.label === 'Nightguard') row.formulaSteps = reservedSteps(nightguardPool, nightguardReserved, nightguardUnreserved);
    if (row.label === 'Guard' && poe2Guard) row.formulaSteps = [
      step('cap', 'Guard Cap', '护卫上限', '防衛上限', poe2Guard.maxGuardCap), resultStep(row.total),
    ];
    row.section ??= row.label.startsWith('ES ') || row.label === 'Maximum Energy Shield' ? 'res_es'
      : ['Maximum Life', 'Life Regeneration'].includes(row.label) ? 'res_life'
      : ['Maximum Mana', 'Mind Over Matter (%)'].includes(row.label) ? 'res_mana'
      : ['Ward', 'Guard', 'Nightguard', 'Charm Limit', 'Spirit'].includes(row.label) ? 'res_ward_guard'
      : row.label === 'Armour' ? 'def_armour'
      : ['Evasion Rating', 'Movement Speed (%)'].includes(row.label) ? 'def_evasion' : 'res_attributes';
  }
  appendWorkbenchRows(build, setup, def, offence, offenceRows, defenceRows);
  const breakdowns: StatBreakdownRow[] = [...offenceRows, ...defenceRows];
  for (const row of breakdowns) {
    row.section ??= 'offence_hit';
    row.formulaSteps ??= scalingSteps(row);
  }
  return breakdowns;
}

export function assembleCalcOutput(
  build: Build,
  setup: CalcSetupResult,
  def: CalcDefenceResult,
  offence: CalcOffenceOutput,
  cachedCoverage?: CalcOutput['coverage'],
  allies?: CalcAllySummary[],
  allyAggregates?: { alliesFullDps?: number; alliesArmyDps?: number },
  skipBreakdowns = false,
): CalcOutput {
  const { db, tree, warnings } = setup;
  const { defence, life, energyShield } = def;

  // PoE 2 computes recovery per hit and active instance. Only PoE 1 uses the pool caps below.
  const leechMeta = getMainSkillLeechMeta(offence);
  const poe2LeechRows: StatBreakdownRow[] = [];
  for (const leech of leechMeta?.poe2 ?? []) {
    const { resource, source, main, off, instant, duration, rate, perHit, onHit } = leech;
    if (main > 0 || off) {
      if (resource === 'Life') defence.lifeLeechRate = round2(rate);
      if (resource === 'Mana') defence.manaLeechRate = round2(rate);
      if (resource === 'EnergyShield') defence.esLeechRate = round2(rate);
    }
    if (skipBreakdowns) continue;

    const [en, zh, tw] = {
      Life: ['Life', '生命', '生命'], Mana: ['Mana', '魔力', '魔力'],
      EnergyShield: ['ES', '能量护盾', '能量護盾'],
    }[resource] as [string, string, string];
    const [origin, originZh, originTw] = {
      trap: ['Trap', '陷阱', '陷阱'], mine: ['Mine', '地雷', '地雷'],
      twoHand: ['Two-handed weapon', '双手武器', '雙手武器'],
      weapon: ['Main hand', '主手', '主手'], skill: ['Skill', '技能', '技能'],
    }[source] as [string, string, string];
    const row = (label: string, labelZh: string, labelZhTw: string, value: number): StatBreakdownRow => ({
      label: en + ' ' + label, labelZh: zh + labelZh, labelZhTw: tw + labelZhTw,
      section: resource === 'Life' ? 'res_life' : resource === 'Mana' ? 'res_mana' : 'res_es',
      category: 'defence', base: round2(value), incPct: 0, moreMultiplier: 1, total: round2(value), sources: [],
    });
    if (main > 0 || off) {
      poe2LeechRows.push(row('Leech Base · ' + origin, '偷取基础值 · ' + originZh, '偷取基礎值 · ' + originTw, main));
      if (off !== undefined) poe2LeechRows.push(row('Leech Base · Off hand', '偷取基础值 · 副手', '偷取基礎值 · 副手', off));
      const rateRow = { ...row('Leech Rate', '偷取速率', '偷取速率', rate), unit: '/s' as const };
      poe2LeechRows.push(offence.showAverage ? {
        ...rateRow,
        base: round2(perHit - instant), moreMultiplier: 1 / duration,
        sources: [{ source: 'Base', type: 'MORE', value: (1 / duration - 1) * 100 }],
        note: `Over-time recovery over ${duration.toFixed(2)} s. Instant leech is counted per use.`,
        noteZh: `持续恢复时间为 ${duration.toFixed(2)} 秒。立即偷取按每次使用计算。`,
        noteZhTw: `持續恢復時間為 ${duration.toFixed(2)} 秒。立即偷取按每次使用計算。`,
      } : rateRow);
      if (instant > 0 && offence.showAverage) poe2LeechRows.push(row('Instant Leech per Use', '每次使用立即偷取', '每次使用立即偷取', instant));
      poe2LeechRows.push(row('Leech per Hit', '每次击中偷取', '每次擊中偷取', perHit));
    }
    if (onHit > 0) {
      poe2LeechRows.push(row('Gain on Hit', '击中回复', '擊中回復', onHit),
        row('Recovery per Hit', '每次击中总回复', '每次擊中總回復', perHit + onHit));
      if (!offence.showAverage) poe2LeechRows.push({
        ...row('Leech and Gain on Hit Rate', '偷取与击中回复速率', '偷取與擊中回復速率', rate + leech.onHitRate), unit: '/s',
      });
    }
  }
  for (const row of poe2LeechRows) skillRecoveryRows.add(row);
  const fallbackSkillFlags =
    offence.skillType === 'Attack'
      ? ModFlag.Attack | ModFlag.Hit
      : offence.skillType === 'Spell'
        ? ModFlag.Spell | ModFlag.Hit
        : 0;
  const leechSteps: StatBreakdownFormulaStep[] = [];
  const rawLifeLeech =
    leechMeta !== undefined
      ? leechMeta.rawLifeLeechPerSec
      : offence.hitDps > 0
        ? offence.hitDps * (db.sum('BASE', 'LifeLeech', fallbackSkillFlags) / 100)
        : 0;
  if (rawLifeLeech > 0) {
    const instantPct =
      leechMeta !== undefined
        ? leechMeta.instantLifeLeechPct
        : Math.min(
            100,
            Math.max(
              0,
              db.flag('InstantLifeLeech', fallbackSkillFlags)
                ? 100
                : db.sum('BASE', ['InstantLifeLeech', 'LifeInstantLeechPct', 'InstantLeechPct'], fallbackSkillFlags),
            ),
          );
    const instantGainPerSec = rawLifeLeech * (instantPct / 100);
    const nonInstantRaw = rawLifeLeech * (1 - instantPct / 100);
    const capLifeLeech =
      life *
      ((20 + db.sum('BASE', ['MaxLifeLeechRate', 'LifeMaxLeechRateInc'])) / 100) *
      (1 + db.sum('INC', ['MaxLifeLeechRate', 'LifeMaxLeechRateInc']) / 100) *
      db.more(['MaxLifeLeechRate', 'LifeMaxLeechRateInc']);
    const nonInstantGainPerSec = db.flag('UnaffectedByNonInstantLifeLeech')
      ? 0
      : Math.min(nonInstantRaw, capLifeLeech);
    const totalLifeLeech = nonInstantGainPerSec + instantGainPerSec;
    if (!skipBreakdowns) leechSteps.push(
      step('raw', 'Over Time', '持续偷取', '持續偷取', nonInstantRaw),
      step('cap', 'Recovery Cap', '回复上限', '回復上限', capLifeLeech, '→'),
      step('instant', 'Instant Leech', '立即偷取', '立即偷取', instantGainPerSec, '+'),
      resultStep(totalLifeLeech),
    );
    if (totalLifeLeech > 0) {
      defence.lifeLeechRate =
        totalLifeLeech < 1 ? Math.round(totalLifeLeech * 100) / 100 : Math.round(totalLifeLeech);
    }
  }
  const rawEsLeech =
    leechMeta !== undefined
      ? leechMeta.rawEsLeechPerSec
      : offence.hitDps > 0
        ? offence.hitDps * (db.sum('BASE', 'EsLeech', fallbackSkillFlags) / 100)
        : 0;
  const capEsLeech = energyShield * 0.1 * (1 + db.sum('INC', 'EsMaxLeechRateInc') / 100);
  if (rawEsLeech > 0) {
    defence.esLeechRate = Math.round(Math.min(rawEsLeech, capEsLeech));
  }

  const breakdowns = skipBreakdowns
    ? []
    : buildBreakdownRows(build, setup, def, offence, poe2LeechRows, leechMeta, fallbackSkillFlags, leechSteps, rawEsLeech, capEsLeech);
  // Avoid duplicating breakdown arrays inside `offence` once assembled into `CalcOutput.breakdowns`
  const cleanOffence: CalcOffenceOutput = offence.offenceBreakdowns
    ? { ...offence, offenceBreakdowns: undefined }
    : offence;

  // Exclude start node and ascendancy nodes from main passive point count (just like PoB)
  const startNodeId = tree.classStartNodeIds[build.classId];
  const ascStartNodeId = getAscendancyStartNodeId(tree, build.ascendancyId);
  const secondaryAscStartNodeId =
    build.game === 'poe1' ? getAscendancyStartNodeId(tree, build.secondaryAscendancyId) : undefined;
  const isFullPoe2Tree = build.game === 'poe2' && Object.keys(tree.nodes).length > 50;
  const canonicalAllocated = [
    ...new Set(build.tree.allocatedNodeIds.map((id) => resolveCanonicalPassiveNodeId(tree, id))),
  ].filter((id) => !isFullPoe2Tree || setup.activeTreeNodes.has(id));
  const allocatedPoints = canonicalAllocated.filter((id) => {
    if (id === startNodeId) return false;
    const node = tree.nodes[id];
    if (!node || node.isFreeAllocate) return false;
    return !node.ascendancyId;
  }).length;
  const ascendancyPoints = canonicalAllocated.filter((id) => {
    if (id === ascStartNodeId || id === secondaryAscStartNodeId) return false;
    const node = tree.nodes[id];
    if (!node?.ascendancyId) return false;
    return !node.isFreeAllocate && !node.isMultipleChoiceOption;
  }).length;
  let weaponSet1Points = build.tree.weaponSet1NodeIds.length;
  let weaponSet2Points = build.tree.weaponSet2NodeIds.length;
  let weaponSet3Points = build.tree.weaponSet3NodeIds?.length ?? 0;
  if (isFullPoe2Tree && (weaponSet1Points > 0 || weaponSet2Points > 0 || weaponSet3Points > 0)) {
    const ws1Canon = [...new Set(build.tree.weaponSet1NodeIds.map((id) => resolveCanonicalPassiveNodeId(tree, id)))];
    const ws2Canon = [...new Set(build.tree.weaponSet2NodeIds.map((id) => resolveCanonicalPassiveNodeId(tree, id)))];
    const ws3Canon = canonicalizeTreeNodeIds(tree, build.tree.weaponSet3NodeIds ?? []);
    const activeUnion = new Set<number>([...canonicalAllocated, ...ws1Canon, ...ws2Canon, ...ws3Canon]);
    prunePoe2OrphanAllocations(
      {
        ...build,
        tree: {
          ...build.tree,
          allocatedNodeIds: canonicalAllocated,
          weaponSet1NodeIds: ws1Canon,
          weaponSet2NodeIds: ws2Canon,
          weaponSet3NodeIds: ws3Canon,
        },
      },
      tree,
      activeUnion,
    );
    weaponSet1Points = ws1Canon.filter((id) => activeUnion.has(id)).length;
    weaponSet2Points = ws2Canon.filter((id) => activeUnion.has(id)).length;
    weaponSet3Points = ws3Canon.filter((id) => activeUnion.has(id)).length;
  }

  const coverage = skipBreakdowns ? undefined : cachedCoverage ?? collectBuildModCoverage(build, setup);

  return {
    game: build.game,
    offence: cleanOffence,
    defence,
    breakdowns,
    allocatedPoints,
    ascendancyPoints,
    weaponSet1Points,
    weaponSet2Points,
    weaponSet3Points,
    warnings,
    coverage,
    allies: allies ?? [],
    alliesFullDps: allyAggregates?.alliesFullDps ?? 0,
    alliesArmyDps: allyAggregates?.alliesArmyDps ?? 0,
    allyPresence: setup.activation?.presence
      ? { ...setup.activation.presence, autoSources: [...setup.activation.presence.autoSources] }
      : setup.allyPresence,
  };
}

function canonicalizeTreeNodeIds(tree: PassiveTreeData, ids: readonly number[]): number[] {
  const out: number[] = [];
  const seen = new Set<number>();
  for (const rawId of ids) {
    const cid = resolveCanonicalPassiveNodeId(tree, rawId);
    if (!seen.has(cid)) {
      seen.add(cid);
      out.push(cid);
    }
  }
  return out;
}

function createNodePowerContext(build: Build) {
  const tree = getTreeForGame(build.game, build.tree.treeVersion);
  const canonicalShared = canonicalizeTreeNodeIds(tree, build.tree.allocatedNodeIds);
  const canonicalWs1 = canonicalizeTreeNodeIds(tree, build.tree.weaponSet1NodeIds);
  const canonicalWs2 = canonicalizeTreeNodeIds(tree, build.tree.weaponSet2NodeIds);
  const canonicalWs3 = canonicalizeTreeNodeIds(tree, build.tree.weaponSet3NodeIds ?? []);
  const canonicalSets = [canonicalWs1, canonicalWs2, canonicalWs3];
  const startNodeId = tree.classStartNodeIds[build.classId] ?? canonicalShared[0] ?? 0;
  const ascStartNodeId = getAscendancyStartNodeId(tree, build.ascendancyId);
  const secondaryAscStartNodeId =
    build.game === 'poe1' ? getAscendancyStartNodeId(tree, build.secondaryAscendancyId) : undefined;
  const rootIds = [startNodeId, ascStartNodeId, secondaryAscStartNodeId].filter(
    (id): id is number => id !== undefined,
  );

  const allAllocated = new Set<number>([
    ...canonicalShared,
    ...(build.game === 'poe2'
      ? canonicalSets[build.activeWeaponSet - 1]!
      : []),
  ]);

  return { tree, rootIds, allAllocated, canonicalShared, canonicalSets };
}

type NodePowerContext = ReturnType<typeof createNodePowerContext>;

function createNodePowerPaths(build: Build, { tree, canonicalShared, allAllocated }: NodePowerContext) {
  const activeAlternateStarts = resolveActiveAlternateClassStartIds(build, tree);
  const sharedSet = new Set(canonicalShared);
  const unlock = (roots: ReadonlySet<number>, starts: ReadonlySet<number>) =>
    resolvePassiveUnlockSet(tree, new Set([...roots, ...starts]), build.tree.masteryEffects, build.ascendancyId);
  const active = unlock(allAllocated, activeAlternateStarts);
  const activePath = createShortestPathFinder(tree, active);
  let weapon: typeof activePath | undefined;
  let shared: typeof activePath | undefined;
  return {
    activeAlternateStarts, activePath,
    weaponPath(id: number) {
      weapon ??= createShortestPathFinder(tree, active, { forbidUnallocatedGlobalNodes: true });
      return weapon(id);
    },
    sharedPath(id: number) {
      shared ??= createShortestPathFinder(tree, unlock(sharedSet, resolveActiveAlternateClassStartIds(build, tree, { mode: 0 })));
      return shared(id);
    },
    attachesToShared(path: readonly number[]) {
      return path.some(id => tree.nodes[id]?.adjacent.some(neighbor =>
        sharedSet.has(neighbor) || activeAlternateStarts.has(neighbor)));
    },
  };
}

/**
 * Simulates toggling a passive skill node (allocating shortest path or removing+pruning)
 * to compute live `NodePowerDelta` (`ΔDPS`, `ΔLife`, `ΔES`, `ΔEHP`) for tree hover tooltips.
 */
export function computeNodePowerWithRunner(
  build: Build,
  rawNodeId: number,
  calculateFn: (b: Build) => CalcOutput,
  baseline?: CalcOutput,
  context = createNodePowerContext(build),
): NodePowerDelta {
  return simulateNodePower(build, rawNodeId, calculateFn, baseline ?? calculateFn(build), context,
    () => createNodePowerPaths(build, context));
}

function simulateNodePower(
  build: Build,
  rawNodeId: number,
  calculateFn: (b: Build) => CalcOutput,
  baseOut: CalcOutput,
  context: NodePowerContext,
  getPaths: () => ReturnType<typeof createNodePowerPaths>,
  pathCosts?: Map<number, number>,
): NodePowerDelta {
  const { tree, rootIds, allAllocated, canonicalShared, canonicalSets } = context;
  const targetNodeId = resolveCanonicalPassiveNodeId(tree, rawNodeId);

  const isAllocated = allAllocated.has(targetNodeId);
  let simulatedBuild: Build;

  if (isAllocated) {
    if (rootIds.includes(targetNodeId)) {
      return { nodeId: rawNodeId, isAllocated: true, dpsDelta: 0, dpsDeltaPct: 0, lifeDelta: 0, esDelta: 0, ehpDelta: 0 };
    }
    const activeSetMode: 'set1' | 'set2' | 'set3' =
      build.activeWeaponSet === 1 ? 'set1' : build.activeWeaponSet === 2 ? 'set2' : 'set3';
    const removalMode: 'shared' | 'set1' | 'set2' | 'set3' =
      build.game !== 'poe2' || canonicalShared.includes(targetNodeId)
        ? 'shared'
        : canonicalSets[build.activeWeaponSet - 1]?.includes(targetNodeId)
          ? activeSetMode
          : canonicalSets[0]!.includes(targetNodeId)
            ? 'set1'
            : canonicalSets[1]!.includes(targetNodeId)
              ? 'set2'
              : 'set3';
    const removalRoots = [...new Set([...rootIds, ...resolveActiveAlternateClassStartIds(build, tree)])];
    const nextTreeSets = removePassiveNodeWithWeaponSets(
      tree,
      {
        allocatedNodeIds: canonicalShared,
        weaponSet1NodeIds: canonicalSets[0]!,
        weaponSet2NodeIds: canonicalSets[1]!,
        weaponSet3NodeIds: canonicalSets[2]!,
      },
      removalRoots,
      targetNodeId,
      removalMode,
    );

    simulatedBuild = {
      ...build,
      tree: {
        ...build.tree,
        allocatedNodeIds: nextTreeSets.allocatedNodeIds,
        weaponSet1NodeIds: nextTreeSets.weaponSet1NodeIds,
        weaponSet2NodeIds: nextTreeSets.weaponSet2NodeIds,
        weaponSet3NodeIds: nextTreeSets.weaponSet3NodeIds,
      },
    };
  } else {
    if (isUnallocatablePlaceholderNode(tree.nodes[targetNodeId])) {
      return { nodeId: rawNodeId, isAllocated: false, dpsDelta: 0, dpsDeltaPct: 0, lifeDelta: 0, esDelta: 0, ehpDelta: 0 };
    }
    const paths = getPaths();
    const { activeAlternateStarts } = paths;
    const activeWsNodes = build.game === 'poe2' ? canonicalSets[build.activeWeaponSet - 1]! : [];
    const targetNode = tree.nodes[targetNodeId];
    let path = paths.activePath(targetNodeId);
    if (path.length === 0) {
      return { nodeId: rawNodeId, isAllocated: false, dpsDelta: 0, dpsDeltaPct: 0, lifeDelta: 0, esDelta: 0, ehpDelta: 0 };
    }
    let allocateIntoActiveWeaponSet = false;
    if (build.game === 'poe2' && activeWsNodes.length > 0 && !paths.attachesToShared(path)) {
      const guardedWsPath = !isWeaponSetDisallowedNode(targetNode)
        ? paths.weaponPath(targetNodeId)
        : [];
      if (guardedWsPath.length > 0) {
        path = guardedWsPath;
        allocateIntoActiveWeaponSet = !paths.attachesToShared(path);
      } else {
        // Target or its only route requires a global node (Keystone/Jewel Socket): recompute a valid Shared path.
        path = paths.sharedPath(targetNodeId);
        if (path.length === 0) {
          return { nodeId: rawNodeId, isAllocated: false, dpsDelta: 0, dpsDeltaPct: 0, lifeDelta: 0, esDelta: 0, ehpDelta: 0 };
        }
      }
    }
    // The chosen path includes mastery unlocks and any fallback to shared
    // allocations for a keystone or jewel. Unreachable candidates have no cost.
    pathCosts?.set(rawNodeId, path.length);
    const pathSet = new Set(path);

    // Preserve the runner's identity guards only for unchanged, already canonical sets.
    const nextSet = (index: number, original?: number[]) => {
      const ids = canonicalSets[index]!;
      if (allocateIntoActiveWeaponSet && index + 1 === build.activeWeaponSet) return [...new Set([...ids, ...path])];
      if (ids.some(id => pathSet.has(id))) return ids.filter(id => !pathSet.has(id));
      return ids.length === (original?.length ?? 0) && ids.every((id, i) => Object.is(id, original?.[i]))
        ? original : ids;
    };
    let nextTreeSpec: Build['tree'] = {
      ...build.tree,
      allocatedNodeIds: allocateIntoActiveWeaponSet
        ? canonicalShared : [...new Set([...canonicalShared, ...path])],
      ...(build.game === 'poe2' ? {
        weaponSet1NodeIds: nextSet(0, build.tree.weaponSet1NodeIds)!,
        weaponSet2NodeIds: nextSet(1, build.tree.weaponSet2NodeIds)!,
        weaponSet3NodeIds: nextSet(2, build.tree.weaponSet3NodeIds),
      } : {}),
    };
    const excludedOptions = allocateIntoActiveWeaponSet
      ? []
      : findMutuallyExclusiveMultipleChoiceOptionIds(tree, nextTreeSpec.allocatedNodeIds, path);
    if (excludedOptions.length > 0) {
      const removalRoots = [...new Set([...rootIds, ...activeAlternateStarts])];
      for (const excludedId of excludedOptions) {
        nextTreeSpec = {
          ...nextTreeSpec,
          ...removePassiveNodeWithWeaponSets(tree, nextTreeSpec, removalRoots, excludedId, 'shared'),
        };
      }
      if (nextTreeSpec.attributeOverrides) {
        const remaining = new Set([
          ...nextTreeSpec.allocatedNodeIds,
          ...nextTreeSpec.weaponSet1NodeIds,
          ...nextTreeSpec.weaponSet2NodeIds,
          ...(nextTreeSpec.weaponSet3NodeIds ?? []),
        ]);
        const attributeOverrides = { ...nextTreeSpec.attributeOverrides };
        for (const id of Object.keys(attributeOverrides)) {
          if (!remaining.has(Number(id))) delete attributeOverrides[Number(id)];
        }
        nextTreeSpec = { ...nextTreeSpec, attributeOverrides };
      }
    }
    simulatedBuild = {
      ...build,
      tree: nextTreeSpec,
    };
  }

  const nextOut = calculateFn(simulatedBuild);
  const baseDps = baseOut.offence.fullDps ?? baseOut.offence.totalDps;
  const nextDps = baseOut.offence.fullDps !== undefined
    ? nextOut.offence.fullDps ?? nextOut.offence.totalDps : nextOut.offence.totalDps;
  const dpsDelta = nextDps - baseDps;
  const dpsDeltaPct =
    baseDps > 0
      ? Math.round((dpsDelta / baseDps) * 1000) / 10
      : 0;

  return {
    nodeId: rawNodeId,
    isAllocated,
    dpsDelta,
    dpsDeltaPct,
    lifeDelta: nextOut.defence.life - baseOut.defence.life,
    esDelta: nextOut.defence.energyShield - baseOut.defence.energyShield,
    ehpDelta: nextOut.defence.effectiveHitPool - baseOut.defence.effectiveHitPool,
  };
}

/** Batch advisor: reuse the prepared player for plain offensive paths, fully simulate every other node. */
export function computeNodePowerBatch(
  build: Build,
  candidateNodeIds: readonly number[],
  baseline?: CalcOutput,
): Map<number, NodePowerDelta> {
  if (candidateNodeIds.length === 0) return new Map();
  return runNodePowerBatch(build, candidateNodeIds, false, baseline).deltas;
}

/** Heatmaps never display removal deltas. Keep this filter out of hover and general batches. */
export function computeHeatmapBatch(build: Build, candidateNodeIds: readonly number[]) {
  return runNodePowerBatch(build, candidateNodeIds, true);
}

function runNodePowerBatch(build: Build, candidateNodeIds: readonly number[], unallocatedOnly: boolean, baseline?: CalcOutput) {
  const runner = prepareBuildOffenceRunner(build, baseline);
  const baseOut = runner.baseline;
  const context = createNodePowerContext(build);
  const { tree } = context;
  let paths: ReturnType<typeof createNodePowerPaths> | undefined;
  const getPaths = () => paths ??= createNodePowerPaths(build, context);
  const allocated = context.allAllocated;
  const parsed = new Map<number, Mod[] | null>();
  const getPlainMods = (id: number): Mod[] | null => {
    if (parsed.has(id)) return parsed.get(id)!;
    const node = tree.nodes[id];
    let mods: Mod[] | null = null;
    if (canReusePassiveNodeStats(node)) {
      // Match CalcSetup's legacy passive parser context; speed/reservation clauses are excluded by the allowlist.
      const candidate = parseModLines(node.stats, `Tree: ${node.name.en}`, { game: build.game });
      if (arePreparedNodeModsSafe(candidate)) mods = candidate;
    }
    parsed.set(id, mods);
    return mods;
  };
  const calculateCandidate = (candidate: Build): CalcOutput => {
    if (
      runner.canReuseNodes &&
      candidate.tree.weaponSet1NodeIds === build.tree.weaponSet1NodeIds &&
      candidate.tree.weaponSet2NodeIds === build.tree.weaponSet2NodeIds &&
      candidate.tree.weaponSet3NodeIds === build.tree.weaponSet3NodeIds &&
      build.tree.allocatedNodeIds.every((id) => candidate.tree.allocatedNodeIds.includes(id))
    ) {
      const added = candidate.tree.allocatedNodeIds.filter((id) => !allocated.has(id));
      const mods = added.map(getPlainMods);
      if (mods.length && mods.every((value): value is Mod[] => value !== null)) {
        return runner.evaluateNodeMods(candidate, mods.flat());
      }
    }
    return calculateBuild(candidate);
  };
  const results = new Map<number, NodePowerDelta>();
  const pathCosts = new Map<number, number>();
  for (const nodeId of candidateNodeIds) {
    if (results.has(nodeId) || (unallocatedOnly && allocated.has(resolveCanonicalPassiveNodeId(tree, nodeId)))) continue;
    results.set(nodeId, simulateNodePower(build, nodeId, calculateCandidate, baseOut, context, getPaths, unallocatedOnly ? pathCosts : undefined));
  }
  return { baseline: baseOut, deltas: results, pathCosts };
}
