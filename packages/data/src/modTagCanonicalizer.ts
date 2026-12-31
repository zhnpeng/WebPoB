import { ModFlag, type CompiledGemMod, type GameId, type ModTag } from '@webpob/core';

export interface GemTagContext {
  game: GameId;
  gemId: string;
}

interface UpstreamMultiplierTagPatch {
  varName: string;
  limitTotal?: boolean;
  divToPerStat?: number;
}

// Metadata omitted from earlier compact catalog exports.
const UPSTREAM_MULTIPLIER_TAG_PATCHES: Readonly<
  Record<GameId, Readonly<Record<string, readonly UpstreamMultiplierTagPatch[]>>>
> = {
  poe1: {
    poe1_supportfocusedchannelling: [{ varName: 'ChannellingTime', limitTotal: true }],
    poe1_supportexemplar: [{ varName: 'CritRecently', limitTotal: true }],
    poe1_supportinvention: [{ varName: 'PlacedDuration', limitTotal: true }],
    poe1_lightningconduit: [{ varName: 'ShockEffect', divToPerStat: 5 }],
    poe1_galvanicfield: [{ varName: 'ShockEffect', divToPerStat: 5 }],
    poe1_frostblinkaltx: [{ varName: 'ChillEffect', divToPerStat: 5 }],
    poe1_supportbloodsoakedbanner: [{ varName: 'ValourStacks', divToPerStat: 8 }],
    poe1_chainhook: [{ varName: 'Rage', divToPerStat: 5 }],
    poe1_chainhookalty: [{ varName: 'Rage', divToPerStat: 5 }],
    poe1_cleavealtx: [{ varName: 'Rage', divToPerStat: 5 }],
  },
  poe2: {
    poe2_incisionsupport: [{ varName: 'IncisionConsumedRecently', limitTotal: true }],
    poe2_lightningconduit: [{ varName: 'ShockEffect', divToPerStat: 5 }],
  },
};

const PRE_DIVIDED_MULTIPLIERS: Readonly<Record<string, number>> = {
  ResonanceCount: 30,
  ChannelledLifeReservedPerStage: 10,
  ShockEffect: 5,
};

function canonicalizeMultiplier(
  tag: Extract<ModTag, { type: 'Multiplier' }>,
  context: GemTagContext,
): ModTag {
  const { type, var: name, div, noFloor, ...metadata } = tag;
  const patch = UPSTREAM_MULTIPLIER_TAG_PATCHES[context.game][context.gemId]?.find(p => p.varName === name);
  // Offence setup already divides these values. Use a restored divisor when an
  // older export omitted it and the gem has an explicit upstream patch.
  const divisor = div === PRE_DIVIDED_MULTIPLIERS[name] ? patch?.divToPerStat : div ?? patch?.divToPerStat;
  if (patch?.limitTotal && tag.limit !== undefined) metadata.limitTotal = true;
  if (divisor === undefined || divisor <= 0 || noFloor) {
    return {
      type,
      var: name,
      ...(divisor !== undefined ? { div: divisor } : {}),
      ...(noFloor !== undefined ? { noFloor } : {}),
      ...metadata,
    };
  }
  return { type: 'PerStat', stat: name, div: divisor, ...metadata };
}

function parseRamp(spec: string): ReadonlyArray<readonly [number, number]> | undefined {
  const points: Array<readonly [number, number]> = [];
  for (const point of spec.split(',')) {
    const [distance, multiplier, extra] = point.split(':').map(value => value.trim());
    if (!distance || !multiplier || extra !== undefined) return undefined;
    const d = Number(distance);
    const m = Number(multiplier);
    if (!Number.isFinite(d) || !Number.isFinite(m)) return undefined;
    points.push([d, m]);
  }
  return points.length >= 2 ? points : undefined;
}

function canonicalizeTag(tag: ModTag, mod: CompiledGemMod, context: GemTagContext): ModTag {
  if (tag.type === 'Multiplier') return canonicalizeMultiplier(tag, context);
  if (tag.type !== 'Condition' || tag.varList) return tag;

  const { game, gemId } = context;
  const [prefix, name, bound, direction] = tag.var.split(':');
  if (name === undefined && prefix !== 'DistanceRamp') return tag;
  const negation = tag.neg ? { neg: true } : {};
  switch (prefix) {
    case 'MultiplierThreshold':
    case 'StatThreshold': {
      const names = (name ?? '').split('|').map(value => value.trim());
      const upper = bound === 'upper' || direction === 'upper';
      const numericBound = Number(bound === 'upper' ? 0 : bound ?? 0);
      let thresholdVar = Number.isFinite(numericBound) ? undefined : bound;
      if (game === 'poe2' && numericBound === 0 && prefix === 'MultiplierThreshold') {
        if (gemId === 'poe2_attrition' && mod.name === 'CanCull' && name === 'EnemyPresenceSeconds') {
          thresholdVar = 'AttritionCullSeconds';
        } else if ((gemId === 'poe2_refractionsupport' || gemId === 'poe2_refractionsupporttwo') && name === 'ValourStacks') {
          thresholdVar = 'RefractionMinimumValour';
        }
      }
      const bounds = {
        threshold: Number.isFinite(numericBound) ? numericBound : 0,
        ...(thresholdVar ? { thresholdVar } : {}),
        ...(upper ? { upper: true } : {}),
        ...negation,
      };
      const first = names[0] ?? '';
      return prefix === 'MultiplierThreshold'
        ? { type: prefix, ...(names.length > 1 ? { varList: names } : { var: first }), ...bounds }
        : { type: prefix, ...(names.length > 1 ? { statList: names } : { stat: first }), ...bounds };
    }
    case 'SkillName': {
      const reaperPenalty = game === 'poe1' && /^poe1_summonreaper(?:alt[xy])?$/.test(gemId) &&
        name === 'Summon Reaper' && mod.target === 'minion' && (mod.name === 'Life' || mod.name === 'Damage') &&
        mod.type === 'MORE' && typeof mod.value === 'number' && mod.value < 0;
      return { type: prefix, skillName: name, includeTransfigured: true, ...(reaperPenalty ? { neg: true } : negation) };
    }
    case 'SkillId':
      return { type: prefix, skillId: name ?? '', ...negation };
    case 'DistanceRamp': {
      const ramp = tag.var === 'DistanceRamp' && gemId === 'poe1_shieldcharge'
        ? [[0, 0], [60, 1]] as const
        : parseRamp(tag.var.slice('DistanceRamp:'.length));
      return { type: prefix, ...(ramp ? { ramp } : {}) };
    }
    case 'PercentStat': {
      const percent = Number(bound ?? 100);
      const flaskConsumption = game === 'poe2' && mod.value === 1 &&
        /^Multiplier:(?:Life|Mana)FlaskChargeConsumed$/.test(mod.name);
      return {
        type: prefix,
        stat: name ?? '',
        ...(Number.isFinite(percent) ? { percent } : { percentVar: bound }),
        // Compact Arcane Cloak and Kiloava values carry the final percentage
        // in the modifier and use a continuous value through this stage.
        ...(flaskConsumption ? { floor: true } : { continuous: true }),
      };
    }
    default:
      return tag;
  }
}

export function canonicalizeCompiledGemMod(mod: CompiledGemMod, context: GemTagContext): CompiledGemMod {
  if (!mod.tags?.length) return mod;
  const flags = context.gemId === 'poe1_shieldcharge' &&
    mod.tags.some(tag => tag.type === 'Condition' && tag.var === 'DistanceRamp')
    ? ModFlag.Hit : mod.flags;
  return { ...mod, flags, tags: mod.tags.map(tag => canonicalizeTag(tag, mod, context)) };
}
