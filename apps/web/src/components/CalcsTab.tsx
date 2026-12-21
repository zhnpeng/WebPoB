import { formatDefaultBuildName } from '../utils/buildDisplayLabels';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownWideNarrow,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Crosshair,
  GitCompare,
  ShieldCheck,
  TrendingUp,
  Zap,
} from 'lucide-react';
import {
  DAMAGE_TYPES,
  type Build,
  type CalcOutput,
  type DamageType,
  type ModType,
  type GameId,
  type Locale,
  type UnparsedModCategory,
} from '@webpob/core';
import { lookupPoe1TattooStats } from '../../../../packages/calc/src/poe1/tattooPassivesData';
import { overrideStatLabel, tattooOptions } from '../utils/poe1/tattooEditor';
import { getTreeForGame } from '@webpob/data';
import { DAMAGE_TYPE_LABELS, getSlotLabel, localizeStatLine, localizeText, t, uiText } from '@webpob/i18n';
import { useWebPobStore } from '../store/useWebPobStore';
import {
  buildPassiveNodeNameMap,
  classifyBreakdownSourceCategory,
  extractBreakdownSortValue,
  localizeBreakdownModType,
  localizeBreakdownSource,
  localizeBreakdownValue,
  localizeItemNameIfKnown,
  localizePassiveNodeName,
  localizeTreeStatLine,
  type BreakdownSourceCategory,
} from '../utils/breakdownSourceLabel';
import { resolveLocalizedItemDisplay } from '../utils/itemDisplayName';
import { useBuildInspector } from './BuildInspector';
import { useCalculationEpoch } from '../utils/useCalculationEpoch';
import { calculateBatchInWorker } from '../workers/calcWorkerClient';

const DMG_COLOR: Record<string, string> = {
  Physical: 'text-zinc-200',
  Fire: 'text-orange-400',
  Cold: 'text-sky-300',
  Lightning: 'text-yellow-300',
  Chaos: 'text-purple-400',
};

const DMG_SEGMENT_COLOR: Record<string, string> = {
  Physical: 'bg-zinc-300',
  Fire: 'bg-orange-500',
  Cold: 'bg-sky-400',
  Lightning: 'bg-yellow-400',
  Chaos: 'bg-purple-500',
};

const DMG_PILL_COLOR: Record<string, string> = {
  Physical: 'bg-zinc-300/15 border-zinc-300/40 text-zinc-200',
  Fire: 'bg-orange-500/15 border-orange-500/40 text-orange-300',
  Cold: 'bg-sky-400/15 border-sky-400/40 text-sky-300',
  Lightning: 'bg-yellow-400/15 border-yellow-400/40 text-yellow-300',
  Chaos: 'bg-purple-500/15 border-purple-500/40 text-purple-300',
};

const DAMAGE_COMPOSITION_ORDER: DamageType[] = [
  'Physical',
  'Fire',
  'Cold',
  'Lightning',
  'Chaos',
];

// The editor only lists selectable overrides. Imported builds can use the full
// PoE 1 catalog. Match effects by canonical text so a reordered list stays safe.
const runegraftNames: Record<string, [string, string]> = {
  'Runegraft of Bellows': ['风箱符文嫁接', '風箱符文嫁接'],
  'Runegraft of Blasphemy': ['亵渎符文嫁接', '褻瀆符文嫁接'],
  'Runegraft of Connection': ['连接符文嫁接', '連結符文嫁接'],
  'Runegraft of Consecration': ['奉献符文嫁接', '奉獻符文嫁接'],
  'Runegraft of Fury': ['愤怒符文嫁接', '憤怒符文嫁接'],
  'Runegraft of Loyalty': ['忠诚符文嫁接', '忠誠符文嫁接'],
  'Runegraft of Quaffing': ['畅饮符文嫁接', '暢飲符文嫁接'],
  'Runegraft of Rallying': ['集结符文嫁接', '集結符文嫁接'],
  'Runegraft of Refraction': ['折射符文嫁接', '折射符文嫁接'],
  'Runegraft of Restitching': ['缝合符文嫁接', '縫合符文嫁接'],
  'Runegraft of Resurgence': ['复苏符文嫁接', '復甦符文嫁接'],
  'Runegraft of Rotblood': ['腐血符文嫁接', '腐血符文嫁接'],
  'Runegraft of Stability': ['稳定符文嫁接', '穩定符文嫁接'],
  'Runegraft of Suffering': ['苦难符文嫁接', '苦難符文嫁接'],
  'Runegraft of Time': ['时间符文嫁接', '時間符文嫁接'],
  'Runegraft of Treachery': ['背叛符文嫁接', '背叛符文嫁接'],
  'Runegraft of the Agile': ['敏捷符文嫁接', '敏捷符文嫁接'],
  'Runegraft of the Angler': ['垂钓者符文嫁接', '垂釣者符文嫁接'],
  'Runegraft of the Bound': ['束缚符文嫁接', '束縛符文嫁接'],
  'Runegraft of the Combatant': ['斗士符文嫁接', '鬥士符文嫁接'],
  'Runegraft of the Gauche': ['左手符文嫁接', '左手符文嫁接'],
  'Runegraft of the Imbued': ['灌注符文嫁接', '灌注符文嫁接'],
  'Runegraft of the Jeweller': ['珠宝匠符文嫁接', '珠寶匠符文嫁接'],
  'Runegraft of the Novamark': ['新星印记符文嫁接', '新星印記符文嫁接'],
  'Runegraft of the River': ['河流符文嫁接', '河流符文嫁接'],
  'Runegraft of the Sinistral': ['左撇子符文嫁接', '左撇子符文嫁接'],
  'Runegraft of the Soulwick': ['灵魂灯芯符文嫁接', '靈魂燈芯符文嫁接'],
  'Runegraft of the Spellbound': ['法缚符文嫁接', '法縛符文嫁接'],
  'Runegraft of the Warp': ['扭曲符文嫁接', '扭曲符文嫁接'],
  'Runegraft of the Witchmark': ['女巫印记符文嫁接', '女巫印記符文嫁接'],
};

const runegraftEffects: Record<string, [string, string]> = {
  "100% increased Warcry Speed if you have not Warcried Recently": ['若近期未战吼，战吼速度提高 100%', '若近期沒有戰吼，增加 100% 戰吼速度'],
  "30% chance to Curse non-Cursed Enemies with a random Hex on Hit": ['击中未被诅咒的敌人时有 30% 几率施加随机咒术', '擊中未被詛咒的敵人時有 30% 機率施加隨機咒術'],
  "Link Skills have 50% increased range": ['连接技能范围提高 50%', '連結技能增加 50% 範圍'],
  "Consecrated Ground you create grants 30% increased Mana Regeneration": ['你创造的奉献地面使你和友军的', '你創造的奉獻地面使你和友方的'],
  "Rate to you and Allies": ['魔力回复速度提高 30%', '魔力回復率增加 30%'],
  "Gain 3 Rage when you use a Life Flask": ['使用生命药剂时获得 3 点怒火', '使用生命藥劑時獲得 3 點盛怒'],
  "40% chance for Elemental Ailments inflicted on you to": ['你受到的元素异常状态有 40% 几率', '你受到的元素異常狀態有 40% 機率'],
  "be inflicted on a Minion within 4 metres instead": ['改为施加给 4 米内的一个召唤生物', '改為施加給 4 公尺內的 1 個召喚物'],
  "25% reduced Mana Recovery from Flasks": ['药剂的魔力回复量降低 25%', '減少 25% 藥劑的魔力回復量'],
  "Non-instant Mana Recovery from Flasks is also Recovered as Life": ['药剂非瞬间回复的魔力也会回复等量生命', '藥劑非立即回復的魔力也會回復等量生命'],
  "Gain 1 Fortification per 5 Valour consumed to place a Banner": ['放置旗帜时每消耗 5 点勇气获得 1 层护体', '放置旗幟時每消耗 5 點勇氣獲得 1 層護體'],
  "Fire at most 1 Projectile": ['最多发射 1 个投射物', '最多發射 1 個投射物'],
  "Projectiles Fork": ['投射物分裂', '投射物分裂'],
  "Projectiles Chain an additional time": ['投射物额外连锁 1 次', '投射物額外連鎖 1 次'],
  "40% of Damage taken from Critical Strikes Recouped as Life": ['受到的暴击伤害有 40% 补偿为生命', '受到的暴擊傷害有 40% 補償為生命'],
  "Arcane Surge also grants 15% increased Life Regeneration Rate to you": ['秘术增强还使你的生命再生速度提高 15%', '秘能波動也使你增加 15% 生命再生率'],
  "Enemies Poisoned by you have 10% of Physical Damage they deal converted to Chaos": ['因你而中毒的敌人造成的物理伤害有 10% 转化为混沌伤害', '因你而中毒的敵人造成的物理傷害有 10% 轉換為混沌傷害'],
  "Your Lucky or Unlucky effects are instead Unexciting": ['你的幸运或不幸效果改为平淡无奇', '你的幸運或不幸效果改為平淡無奇'],
  "50% increased Damage with Damaging Ailments you inflict while you have that same Ailment on you": ['你身上有相同异常状态时，你施加的伤害型异常状态伤害提高 50%', '你身上有相同異常狀態時，你施加的傷害型異常狀態增加 50% 傷害'],
  "20% chance for Skills to not consume a Cooldown on use": ['使用技能时有 20% 几率不消耗冷却次数', '使用技能時有 20% 機率不消耗冷卻次數'],
  "15% increased Reservation Efficiency of Skills": ['技能的保留效能提高 15%', '增加 15% 技能的保留效用'],
  "Auras from your Skills which affect Allies also affect Enemies": ['你技能中影响友军的光环也会影响敌人', '你技能中影響友方的光環也會影響敵人'],
  "Elusive's Effect on you is increased instead for the first 2 seconds": ['你身上的灵巧效果在最初 2 秒内改为增强', '你身上的靈巧效果在最初 2 秒內改為增強'],
  "All hits are Critical Strikes while holding a Fishing Rod": ['持鱼竿时所有击中都是暴击', '持釣竿時所有擊中都是暴擊'],
  "20% reduced bonuses gained from Equipped Boots": ['装备的鞋子提供的加成降低 20%', '減少 20% 裝備的鞋子提供的加成'],
  "20% increased bonuses gained from Equipped Gloves": ['装备的手套提供的加成提高 20%', '增加 20% 裝備的手套提供的加成'],
  "50% increased Attack Damage against Enemies with a higher percentage of their Life remaining than you": ['对剩余生命百分比高于你的敌人的攻击伤害提高 50%', '對剩餘生命百分比高於你的敵人增加 50% 攻擊傷害'],
  "Hit Damage with your Off Hand treats Enemy Monster": ['你的副手击中伤害视敌方怪物的', '你的副手擊中傷害視敵方怪物的'],
  "Elemental Resistance values as inverted": ['元素抗性数值为相反数', '元素抗性數值為相反數'],
  "Tinctures applied to you have 30% increased Effect while affected by no Flasks": ['未受药剂影响时，施加于你的酊剂效果提高 30%', '未受藥劑影響時，施加於你的萃取物增加 30% 效果'],
  "10% increased Damage for each unlinked Socket in Equipped Two Handed Weapon": ['装备的双手武器上每有 1 个未连接插槽，伤害提高 10%', '裝備的雙手武器上每有 1 個未連結插槽，增加 10% 傷害'],
  "Nova Spells Cast at a Marked target instead of around you if possible": ['若可行，新星法术改为以被标记的目标为中心施放', '若可行，新星法術改為以被標記的目標為中心施放'],
  "20% chance on reaching Low Life to recover to Full Life": ['进入低血状态时有 20% 几率回复至满血', '進入貧血狀態時有 20% 機率回復至滿血'],
  "10% more Attack speed with Offhand": ['副手攻击速度总增 10%', '副手有 10% 更多攻擊速度'],
  "Gain 1 Vaal Soul per second": ['每秒获得 1 个瓦尔之灵', '每秒獲得 1 個瓦爾靈魂'],
  "Spells have Added Spell Damage equal to 30% of Physical Damage of": ['法术附加等同于你装备的双手武器', '法術附加等同於你裝備的雙手武器'],
  "your Equipped Two handed Weapon": ['物理伤害 30% 的法术伤害', '物理傷害 30% 的法術傷害'],
  "Buffs on you expire 30% slower": ['你身上的增益效果消退速度减慢 30%', '你身上的增益效果消退速度減慢 30%'],
  "Debuffs on you expire 30% faster": ['你身上的减益效果消退速度加快 30%', '你身上的減益效果消退速度加快 30%'],
  "Spells deal added Chaos Damage equal to 2% of your maximum Life": ['法术附加等同于你最大生命 2% 的混沌伤害', '法術附加等同於你最大生命 2% 的混沌傷害'],
  "Spells Cost +8% of Life": ['法术额外消耗 8% 生命', '法術額外消耗 8% 生命'],
};

export function localizeTreeOverride(game: GameId, source: string, locale: Locale, stat?: string): string | undefined {
  if (game !== 'poe1' || locale === 'en') return undefined;
  const key = source.trim();
  if (!/^(Runegraft|Tattoo) of /.test(key)) return undefined;
  const option = tattooOptions.find(entry => entry.name === key);
  const index = locale === 'zh-TW' ? 1 : 0;
  const name = option ? (index ? option.zhTw : option.zh) : runegraftNames[key]?.[index];
  if (!name || stat === undefined) return name;
  const line = stat.trim();
  if (!lookupPoe1TattooStats(key)?.includes(line)) return undefined;
  if (line === `Limited to 1 ${key}`) return index ? `限定 1 個${name}` : `限用 1 个${name}`;
  return runegraftEffects[line]?.[index] ?? overrideStatLabel(line, locale);
}

export function CalcsTab() {
  const { epoch, current: currentEpoch } = useCalculationEpoch();
  const { locale, build, calc, calcReady, dataLoading, treeRevision, setActiveTab, focusPassiveNode } = useWebPobStore();
  const ready = calcReady && !dataLoading;
  const inspect = useBuildInspector();
  const { offence, defence } = calc;
  const [breakdownFilter, setBreakdownFilter] = useState<'all' | 'offence' | 'defence'>('all');
  const [breakdownSearch, setBreakdownSearch] = useState('');
  const [selectedLabel, setSelectedLabel] = useState<string>('');
  const [sourceTypeFilter, setSourceTypeFilter] = useState<'all' | ModType>('all');
  const [sourceCategoryFilter, setSourceCategoryFilter] = useState<'all' | BreakdownSourceCategory>('all');
  const [sortSourcesByImpact, setSortSourcesByImpact] = useState(true);
  const breakdownSectionRef = useRef<HTMLDivElement | null>(null);
  const [curveMode, setCurveMode] = useState<'gem' | 'char'>('gem');
  const [unparsedFilter, setUnparsedFilter] = useState<'all' | UnparsedModCategory>('all');
  const [unparsedExpanded, setUnparsedExpanded] = useState(true);
  const [copiedUnparsed, setCopiedUnparsed] = useState(false);

  // Live Quick Scenario What-If Analysis (Flasks, Charges, Pinnacle Boss, +2 Gem Level, Shock/Onslaught)
  const [scenarioOutputs, setScenarioOutputs] = useState<Record<string, CalcOutput>>({});
  const [scenarioContext, setScenarioContext] = useState<{ build: Build; locale: string; revision: number; epoch: number } | null>(null);
  const scenarioDefs = useMemo(() => {
    const allFlaskSlots = (['Flask 1', 'Flask 2', 'Flask 3', 'Flask 4', 'Flask 5'] as const).reduce(
      (acc, slot) => {
        if (build.equipped[slot]) acc[slot] = true;
        return acc;
      },
      {} as NonNullable<Build['activeFlaskSlots']>,
    );

    return [
      {
        id: 'plus2_gem',
        labelEn: '+2 to All Skill Gems (What-If)',
        labelZh: '假设所有技能宝石等级 +2',
        mutate: (b: Build): Build => ({
          ...b,
          config: {
            ...b.config,
            customMods: `${b.config.customMods ? `${b.config.customMods}\n` : ''}+2 to Level of all Skill Gems`,
          },
        }),
      },
      {
        id: 'pinnacle',
        labelEn: 'vs Pinnacle Boss (50% Ele / 30% Chaos Res)',
        labelZh: '对阵巅峰 Boss（高抗性）',
        mutate: (b: Build): Build => ({
          ...b,
          config: {
            ...b.config,
            enemyIsBoss: 'Pinnacle',
            enemyFireResist: 50,
            enemyColdResist: 50,
            enemyLightningResist: 50,
            enemyChaosResist: 30,
          },
        }),
      },
      {
        id: 'mapping',
        labelEn: 'vs Normal Mapping Mob (0% Resist)',
        labelZh: '对阵普通刷图怪物（0% 抗性）',
        mutate: (b: Build): Build => ({
          ...b,
          config: {
            ...b.config,
            enemyIsBoss: 'None',
            enemyFireResist: 0,
            enemyColdResist: 0,
            enemyLightningResist: 0,
            enemyChaosResist: 0,
            enemyArmour: 0,
            enemyEvasion: 0,
          },
        }),
      },
      {
        id: 'no_charges',
        labelEn: 'Without Any Charges / Onslaught',
        labelZh: '无充能球与猛攻（裸状态）',
        mutate: (b: Build): Build => ({
          ...b,
          config: {
            ...b.config,
            usePowerCharges: false,
            useFrenzyCharges: false,
            useEnduranceCharges: false,
            onslaught: false,
          },
        }),
      },
      {
        id: 'full_buffs',
        labelEn: 'Full Charges (3/3/3) + Onslaught + 20% Shock',
        labelZh: '满三球 (3/3/3) + 猛攻 + 20% 感电',
        mutate: (b: Build): Build => ({
          ...b,
          config: {
            ...b.config,
            usePowerCharges: true,
            powerCharges: Math.max(3, b.config.powerCharges),
            useFrenzyCharges: true,
            frenzyCharges: Math.max(3, b.config.frenzyCharges),
            useEnduranceCharges: true,
            enduranceCharges: Math.max(3, b.config.enduranceCharges),
            onslaught: true,
            enemyShocked: true,
            shockValue: Math.max(20, b.config.shockValue),
          },
        }),
      },
      {
        id: 'all_flasks',
        labelEn: Object.keys(allFlaskSlots).length > 0 ? 'All Equipped Flasks Active' : 'No Equipped Flasks (Baseline)',
        labelZh: Object.keys(allFlaskSlots).length > 0 ? '全部已装备药剂开启' : '未装备药剂（基准）',
        mutate: (b: Build): Build => ({
          ...b,
          activeFlaskSlots: allFlaskSlots,
        }),
      },
    ];
  }, [build.equipped]);

  useEffect(() => {
    let cancelled = false;
    const requestEpoch = currentEpoch.current;
    if (!ready) return;
    const batch = [{ key: '__baseline', build }, ...scenarioDefs.map((sc) => ({ key: sc.id, build: sc.mutate(build) }))];
    void calculateBatchInWorker(batch, locale)
      .then((res) => {
        if (!cancelled && currentEpoch.current === requestEpoch) { setScenarioOutputs(res); setScenarioContext({ build, locale, revision: treeRevision, epoch: requestEpoch }); }
      })
      .catch(() => {
        if (!cancelled && currentEpoch.current === requestEpoch) setScenarioOutputs({});
      });
    return () => {
      cancelled = true;
    };
  }, [build, scenarioDefs, locale, ready, treeRevision, epoch]);

  const scenarioRows = useMemo(() => {
    if (!ready || scenarioContext?.epoch !== epoch || scenarioContext?.build !== build || scenarioContext.locale !== locale || scenarioContext.revision !== treeRevision || !scenarioOutputs.__baseline) return [];
    const baseline = scenarioOutputs.__baseline;
    const baseDps = baseline.offence.fullDps ?? baseline.offence.totalDps;
    const baseEhp = baseline.defence.effectiveHitPool;
    return scenarioDefs.map((sc) => {
      const res = scenarioOutputs[sc.id]!;
      const nextDps = res.offence.fullDps ?? res.offence.totalDps;
      const nextEhp = res.defence.effectiveHitPool;
      const dpsDelta = nextDps - baseDps;
      const dpsPct = baseDps > 0 ? (dpsDelta / baseDps) * 100 : 0;
      const ehpDelta = nextEhp - baseEhp;
      const ehpPct = baseEhp > 0 ? (ehpDelta / baseEhp) * 100 : 0;
      return {
        id: sc.id,
        label: uiText(locale, sc.labelZh, sc.labelEn),
        nextDps,
        dpsPct,
        nextEhp,
        ehpPct,
      };
    });
  }, [scenarioDefs, scenarioOutputs, build, locale, ready, scenarioContext, treeRevision, epoch]);

  // Live Character Level (60->100) & Main Gem Level (18->30) Progression Curve
  const [progressionOutputs, setProgressionOutputs] = useState<Record<string, CalcOutput>>({});
  const [progressionContext, setProgressionContext] = useState<{ build: Build; locale: string; mode: string; revision: number; epoch: number } | null>(null);
  useEffect(() => {
    let cancelled = false;
    const requestEpoch = currentEpoch.current;
    if (!ready) return;
    const batch: Array<{ key: string; build: Build }> = [{ key: '__baseline', build }];
    if (curveMode === 'char') {
      for (const lv of [60, 70, 80, 90, 95, 100]) {
        batch.push({ key: `Lv.${lv}`, build: { ...build, level: lv } });
      }
    } else {
      const mainGroup = build.skills.find((g) => g.id === build.mainSkillGroupId) ?? build.skills[0];
      for (const glv of [18, 19, 20, 21, 23, 25, 28, 30]) {
        const mutated: Build = mainGroup
          ? {
              ...build,
              skills: build.skills.map((g) =>
                g.id === mainGroup.id
                  ? {
                      ...g,
                      gems: g.gems.map((gem, idx) => (idx === 0 ? { ...gem, level: glv } : gem)),
                    }
                  : g,
              ),
            }
          : build;
        batch.push({ key: `Gem ${glv}`, build: mutated });
      }
    }
    void calculateBatchInWorker(batch, locale)
      .then((res) => {
        if (!cancelled && currentEpoch.current === requestEpoch) { setProgressionOutputs(res); setProgressionContext({ build, locale, mode: curveMode, revision: treeRevision, epoch: requestEpoch }); }
      })
      .catch(() => {
        if (!cancelled && currentEpoch.current === requestEpoch) setProgressionOutputs({});
      });
    return () => {
      cancelled = true;
    };
  }, [build, curveMode, locale, ready, treeRevision, epoch]);

  const progressionRows = useMemo(() => {
    if (!ready || progressionContext?.epoch !== epoch || progressionContext?.build !== build || progressionContext.locale !== locale || progressionContext.mode !== curveMode || progressionContext.revision !== treeRevision || !progressionOutputs.__baseline) return [];
    const baseline = progressionOutputs.__baseline;
    const baseDps = baseline.offence.fullDps ?? baseline.offence.totalDps;
    const baseEhp = baseline.defence.effectiveHitPool;
    if (curveMode === 'char') {
      const levels = [60, 70, 80, 90, 95, 100];
      return levels.map((lv) => {
        const key = `Lv.${lv}`;
        const res = progressionOutputs[key]!;
        const dps = res.offence.fullDps ?? res.offence.totalDps;
        const pct = baseDps > 0 ? ((dps - baseDps) / baseDps) * 100 : 0;
        const ehp = res.defence.effectiveHitPool;
        return {
          key,
          displayLabel: key,
          isCurrent: build.level === lv,
          dps,
          dpsPct: pct,
          life: res.defence.life,
          es: res.defence.energyShield,
          ehp,
          ehpPct: baseEhp > 0 ? ((ehp - baseEhp) / baseEhp) * 100 : 0,
        };
      });
    }
    const gemLevels = [18, 19, 20, 21, 23, 25, 28, 30];
    const mainGroup = build.skills.find((g) => g.id === build.mainSkillGroupId) ?? build.skills[0];
    const curGemLv = calc.offence.mainSkillBaseLevel ?? mainGroup?.gems[0]?.level ?? 20;
    return gemLevels.map((glv) => {
      const key = `Gem ${glv}`;
      const res = progressionOutputs[key]!;
      const dps = res.offence.fullDps ?? res.offence.totalDps;
      const pct = baseDps > 0 ? ((dps - baseDps) / baseDps) * 100 : 0;
      const ehp = res.defence.effectiveHitPool;
      return {
        key,
        displayLabel: uiText(locale, `宝石 ${glv}`, `Gem ${glv}`, `寶石 ${glv}`),
        isCurrent: curGemLv === glv,
        dps,
        dpsPct: pct,
        life: res.defence.life,
        es: res.defence.energyShield,
        ehp,
        ehpPct: baseEhp > 0 ? ((ehp - baseEhp) / baseEhp) * 100 : 0,
      };
    });
  }, [build, calc, curveMode, progressionOutputs, ready, locale, progressionContext, treeRevision, epoch]);

  const maxProgressionDps = Math.max(1, ...progressionRows.map((r) => r.dps));
  const maxProgressionEhp = Math.max(1, ...progressionRows.map((r) => r.ehp));
  const progressionDpsValues = progressionRows.map((r) => r.dps);
  const isFlatDpsProgression =
    progressionDpsValues.length > 0 &&
    Math.max(...progressionDpsValues) - Math.min(...progressionDpsValues) < 1;

  const sourceLabelContext = useMemo(() => {
    void treeRevision;
    void locale;
    const tree = getTreeForGame(build.game, build.tree.treeVersion);
    return {
      build,
      tree,
      nodeNameMap: buildPassiveNodeNameMap(tree),
    };
  }, [build, treeRevision, locale]);

  const query = breakdownSearch.trim().toLowerCase();
  const matches = useMemo(() => {
    if (!query) return calc.breakdowns;
    return calc.breakdowns.filter(row =>
      [row.label, row.labelZh, row.labelZhTw, row.note, row.noteZh, row.noteZhTw]
        .some(text => text?.toLowerCase().includes(query)) ||
      row.sources.some(s => s.source.toLowerCase().includes(query) ||
        localizeBreakdownSource(s.source, locale, build.game, sourceLabelContext).toLowerCase().includes(query)),
    );
  }, [calc.breakdowns, query, locale, build.game, sourceLabelContext]);
  const filteredBreakdowns = breakdownFilter === 'all' ? matches : matches.filter(row =>
    breakdownFilter === 'offence' ? row.category === 'offence' : row.category !== 'offence');
  const offenceBreakdownCount = matches.filter(r => r.category === 'offence').length;
  const defenceBreakdownCount = matches.length - offenceBreakdownCount;
  const selectedRow =
    filteredBreakdowns.find((r) => r.label === selectedLabel) ?? filteredBreakdowns[0];

  useEffect(() => {
    setSourceTypeFilter('all');
    setSourceCategoryFilter('all');
  }, [selectedRow?.label]);

  const jumpToBreakdownRow = (predicate: (label: string) => boolean) => {
    const target = calc.breakdowns.find((r) => predicate(r.label));
    if (!target) return;
    if (breakdownFilter === 'defence' && target.category === 'offence') {
      setBreakdownFilter('all');
    } else if (breakdownFilter === 'offence' && target.category !== 'offence') {
      setBreakdownFilter('all');
    }
    setBreakdownSearch('');
    setSelectedLabel(target.label);
    breakdownSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const selectedSourceTypeCounts = useMemo(() => {
    const counts: Partial<Record<ModType, number>> = {};
    for (const s of selectedRow?.sources ?? []) {
      counts[s.type] = (counts[s.type] ?? 0) + 1;
    }
    return counts;
  }, [selectedRow]);

  const selectedSourceCategoryCounts = useMemo(() => {
    const counts: Partial<Record<BreakdownSourceCategory, number>> = {};
    for (const s of selectedRow?.sources ?? []) {
      if (sourceTypeFilter !== 'all' && s.type !== sourceTypeFilter) continue;
      const cat = classifyBreakdownSourceCategory(s.source);
      counts[cat] = (counts[cat] ?? 0) + 1;
    }
    return counts;
  }, [selectedRow, sourceTypeFilter]);

  const visibleSelectedSources = useMemo(() => {
    const raw = selectedRow?.sources ?? [];
    const filtered = raw.filter((s) => {
      if (sourceTypeFilter !== 'all' && s.type !== sourceTypeFilter) return false;
      if (
        sourceCategoryFilter !== 'all' &&
        classifyBreakdownSourceCategory(s.source) !== sourceCategoryFilter
      ) {
        return false;
      }
      return true;
    });
    if (!sortSourcesByImpact) return filtered;
    const typeRank: Record<string, number> = { OVERRIDE: 0, MORE: 1, INC: 2, BASE: 3, FLAG: 4 };
    return [...filtered].sort((a, b) => {
      const ra = typeRank[a.type] ?? 9;
      const rb = typeRank[b.type] ?? 9;
      if (ra !== rb) return ra - rb;
      return extractBreakdownSortValue(b) - extractBreakdownSortValue(a);
    });
  }, [selectedRow, sourceTypeFilter, sourceCategoryFilter, sortSourcesByImpact]);

  const modTypeBadgeClass = (type: ModType): string => {
    if (type === 'MORE') return 'bg-amber-500/20 text-amber-200 border border-amber-400/35';
    if (type === 'INC') return 'bg-sky-500/20 text-sky-200 border border-sky-400/35';
    if (type === 'BASE') return 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/35';
    if (type === 'OVERRIDE') return 'bg-violet-500/20 text-violet-200 border border-violet-400/35';
    return 'bg-[#1b2133] text-zinc-300 border border-[#2a334c]';
  };
  const formatBreakdownValue = (val: number, unit?: '' | '%' | 'x' | '/s' | 'count') => {
    if (unit === 'count') {
      const n = Math.round(val);
      return uiText(locale, `${n} 条`, `${n} mods`, `${n} 條`);
    }
    if (unit === 'x') return `×${val.toFixed(2)}`;
    if (unit === '/s') return `${val.toFixed(2)} /s`;
    if (unit === '%') {
      return Number.isInteger(val) ? `${val}%` : `${val.toFixed(1)}%`;
    }
    return Math.round(val).toLocaleString();
  };
  const formatBreakdownBase = (val: number, unit?: '' | '%' | 'x' | '/s' | 'count') => {
    if (unit === 'count') return '—';
    if (unit === 'x') return `×${val.toFixed(2)}`;
    if (unit === '/s') return val.toFixed(2);
    if (unit === '%') return Number.isInteger(val) ? `${val}%` : `${val.toFixed(2)}%`;
    return Math.round(val).toLocaleString();
  };

  const damageComposition = useMemo(() => {
    const total = DAMAGE_COMPOSITION_ORDER.reduce(
      (sum, dt) => sum + calc.offence.damageByType[dt].average,
      0,
    );
    return {
      total,
      segments: DAMAGE_COMPOSITION_ORDER.map((dt) => ({
        type: dt,
        average: calc.offence.damageByType[dt].average,
        pct: total > 0 ? (calc.offence.damageByType[dt].average / total) * 100 : 0,
      })).filter((s) => s.average > 0),
    };
  }, [calc.offence.damageByType]);

  const damageLabel = (dt: string) =>
    locale === 'zh-TW'
      ? DAMAGE_TYPE_LABELS[dt]?.zhTw ?? dt
      : locale === 'zh-CN'
        ? DAMAGE_TYPE_LABELS[dt]?.zh ?? dt
        : DAMAGE_TYPE_LABELS[dt]?.en ?? dt;

  const hitPoolSegments = useMemo(() => {
    const pool = Math.max(1, defence.life + defence.energyShield + (defence.ward ?? 0));
    return [
      {
        key: 'life',
        label: uiText(locale, '生命', 'Life'),
        value: defence.life,
        pct: (defence.life / pool) * 100,
        bar: 'bg-rose-500',
        text: 'text-rose-300',
      },
      {
        key: 'es',
        label: uiText(locale, '能量护盾', 'Energy Shield'),
        value: defence.energyShield,
        pct: (defence.energyShield / pool) * 100,
        bar: 'bg-sky-400',
        text: 'text-sky-300',
      },
      ...((defence.ward ?? 0) > 0
        ? [
            {
              key: 'ward',
              label: uiText(locale, '结界', 'Ward'),
              value: defence.ward!,
              pct: (defence.ward! / pool) * 100,
              bar: 'bg-violet-400',
              text: 'text-violet-300',
            },
          ]
        : []),
    ];
  }, [defence.life, defence.energyShield, defence.ward, locale]);

  const mitigationMeters = useMemo(
    () => [
      {
        key: 'pdr',
        label: uiText(locale, '物理减伤', 'Phys Reduction'),
        display: `${defence.physDamageReduction.toFixed(1)}%`,
        pct: defence.physDamageReduction,
        bar: 'bg-gradient-to-r from-amber-600 to-amber-300',
      },
      {
        key: 'evade',
        label: uiText(locale, '闪避几率', 'Evade Chance'),
        display: `${defence.evadeChance.toFixed(1)}%`,
        pct: defence.evadeChance,
        bar: 'bg-gradient-to-r from-emerald-600 to-emerald-300',
      },
      {
        key: 'block',
        label: uiText(locale, '攻击格挡', 'Attack Block'),
        display: `${defence.blockChance.toFixed(1)}%`,
        pct: defence.blockChance,
        bar: 'bg-gradient-to-r from-cyan-600 to-cyan-300',
      },
      {
        key: 'spellBlock',
        label: uiText(locale, '法术格挡', 'Spell Block'),
        display: `${defence.spellBlockChance.toFixed(1)}%`,
        pct: defence.spellBlockChance,
        bar: 'bg-gradient-to-r from-sky-600 to-sky-300',
      },
      ...(build.game === 'poe1'
        ? [
            {
              key: 'suppress',
              label: uiText(locale, '法术压制', 'Spell Suppression'),
              display: `${defence.spellSuppressionChance.toFixed(1)}%`,
              pct: defence.spellSuppressionChance,
              bar: 'bg-gradient-to-r from-teal-600 to-teal-300',
            },
          ]
        : []),
    ],
    [defence, build.game, locale],
  );

  const resistancePills = useMemo(
    () =>
      (
        [
          ['Fire', uiText(locale, '火焰', 'Fire'), defence.fireResist, defence.fireMaxResist, defence.fireResistOvercap, 'bg-orange-500/15 border-orange-500/40 text-orange-300'],
          ['Cold', uiText(locale, '冰霜', 'Cold', '冰冷'), defence.coldResist, defence.coldMaxResist, defence.coldResistOvercap, 'bg-sky-400/15 border-sky-400/40 text-sky-300'],
          ['Lightning', uiText(locale, '闪电', 'Lightning'), defence.lightningResist, defence.lightningMaxResist, defence.lightningResistOvercap, 'bg-yellow-400/15 border-yellow-400/40 text-yellow-300'],
          ['Chaos', uiText(locale, '混沌', 'Chaos'), defence.chaosResist, defence.chaosMaxResist, defence.chaosResistOvercap, 'bg-purple-500/15 border-purple-500/40 text-purple-300'],
        ] as const
      ).map(([key, label, current, max, overcap, tone]) => ({
        key,
        label,
        current,
        max,
        overcap,
        tone,
        capped: current >= max,
        deficit: max - current,
      })),
    [defence, locale],
  );

  if (!ready) return <div className="experience-page" data-testid="calcs-pending-view" aria-busy="true"><h2>{t(locale, 'calcs.title')}</h2><p>{t(locale, 'calcs.subtitle')}</p><p role="status">{uiText(locale, '等待当前数据与计算完成…', 'Waiting for current data and calculation…', '等待目前資料與計算完成…')}</p></div>;

  return (
    <div className="h-full overflow-y-auto p-5 space-y-5">
      <div>
        <h2 className="text-base font-bold text-amber-200">{t(locale, 'calcs.title')}</h2>
        <p className="text-xs text-zinc-400 mt-0.5">{t(locale, 'calcs.subtitle')}</p>
      </div>

      {/* Main Skill Damage Table */}
      <div data-testid="calcs-main-skill-damage" className="pob-panel rounded-lg p-4">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-xs font-bold text-amber-200 uppercase tracking-wider">
            {t(locale, 'calcs.damageBreakdown')} — {localizeText(calc.offence.mainSkillName, locale)}
            {calc.offence.mainSkillLevel !== undefined && (
              <span className="ml-2 font-mono text-[11px] font-normal text-cyan-300 normal-case">
                Lv.{calc.offence.mainSkillLevel}
                {calc.offence.mainSkillBaseLevel !== undefined &&
                  calc.offence.mainSkillLevel > calc.offence.mainSkillBaseLevel &&
                  ` (+${calc.offence.mainSkillLevel - calc.offence.mainSkillBaseLevel})`}
                {calc.offence.mainSkillQuality !== undefined && calc.offence.mainSkillQuality > 0
                  ? ` · Q${calc.offence.mainSkillQuality}%${
                      calc.offence.mainSkillBaseQuality !== undefined &&
                      calc.offence.mainSkillQuality > calc.offence.mainSkillBaseQuality
                        ? ` (+${calc.offence.mainSkillQuality - calc.offence.mainSkillBaseQuality}%)`
                        : ''
                    }`
                  : ''}
              </span>
            )}
          </h3>
          <span className="text-xs font-mono text-amber-300">
            {uiText(locale, '总 DPS：', 'Total DPS: ', '總 DPS：')}
            {Math.round(calc.offence.totalDps).toLocaleString()}
          </span>
        </div>
        {/* Damage Type Composition Bar */}
        <div className="mb-3 space-y-1.5">
          <div className="h-2.5 rounded-full overflow-hidden flex bg-[#0a0c12]">
            {damageComposition.segments.map((segment) => (
              <div
                key={segment.type}
                className={`h-full transition-all ${DMG_SEGMENT_COLOR[segment.type]}`}
                style={{ width: `${segment.pct}%` }}
                title={`${damageLabel(segment.type)} ${segment.pct.toFixed(1)}%`}
              />
            ))}
            {damageComposition.segments.length === 0 && <div className="h-full w-full bg-[#1a2030]" />}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {damageComposition.segments.map((segment) => (
              <span
                key={segment.type}
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-mono font-semibold ${DMG_PILL_COLOR[segment.type]}`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${DMG_SEGMENT_COLOR[segment.type]}`} />
                {damageLabel(segment.type)} {segment.pct.toFixed(1)}%
              </span>
            ))}
            {damageComposition.segments.length === 0 && (
              <span className="text-[10px] text-zinc-500">
                {uiText(locale, '无伤害数据', 'No damage data')}
              </span>
            )}
            {damageComposition.segments.length > 0 && (
              <span className="ml-auto text-[10px] font-mono text-zinc-500">
                {uiText(locale, '平均击中', 'Avg Hit')}{' '}
                {Math.round(damageComposition.total).toLocaleString()}
              </span>
            )}
          </div>
        </div>
        <table className="w-full text-xs text-left">
          <thead>
            <tr className="border-b border-[#242a3c] text-zinc-400">
              <th className="py-1.5">{t(locale, 'calcs.damageType')}</th>
              <th className="py-1.5 text-right">{t(locale, 'calcs.min')}</th>
              <th className="py-1.5 text-right">{t(locale, 'calcs.max')}</th>
              <th className="py-1.5 text-right">{t(locale, 'calcs.avg')}</th>
            </tr>
          </thead>
          <tbody className="font-mono">
            {DAMAGE_TYPES.map((dt) => {
              const range = calc.offence.damageByType[dt];
              const label =
                locale === 'zh-TW'
      ? DAMAGE_TYPE_LABELS[dt]?.zhTw ?? dt
      : locale === 'zh-CN'
        ? DAMAGE_TYPE_LABELS[dt]?.zh ?? dt
        : DAMAGE_TYPE_LABELS[dt]?.en ?? dt;
              return (
                <tr key={dt} className="border-b border-[#1c2130]">
                  <td className={`py-1.5 font-sans font-semibold ${DMG_COLOR[dt]}`}>{label}</td>
                  <td className="py-1.5 text-right text-zinc-300">{range.min.toLocaleString()}</td>
                  <td className="py-1.5 text-right text-zinc-300">{range.max.toLocaleString()}</td>
                  <td className="py-1.5 text-right font-bold text-zinc-100">{range.average.toLocaleString()}</td>
                </tr>
              );
            })}
          </tbody>
        </table>

        {/* Offence Multiplier Pipeline & Projectile / Item-Support Summary */}
        {offence.offenceSummary && (
          <div
            data-testid="calcs-offence-summary"
            className="mt-3 pt-3 border-t border-[#242a3c] space-y-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
              <span className="uppercase tracking-wider text-zinc-400 font-semibold">
                {uiText(
                  locale,
                  '核心增伤倍率与投射物总览',
                  'Offence Multipliers & Projectile Summary',
                  '核心增傷倍率與投射物總覽',
                )}
              </span>
              <span className="text-zinc-500">
                {uiText(
                  locale,
                  '点击卡片可直达对应词缀来源明细',
                  'Click any card to inspect modifier sources',
                  '點擊卡片可直達對應詞綴來源明細',
                )}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs">
              <button
                type="button"
                onClick={() => jumpToBreakdownRow((l) => /Damage Scaling/i.test(l))}
                className="rounded bg-[#0c0e15] border border-[#1f2436] hover:border-amber-400/45 hover:bg-[#131826] px-2.5 py-1.5 min-w-0 text-left cursor-pointer transition"
              >
                <div className="text-[10px] text-zinc-400 truncate">
                  {uiText(locale, '伤害提高 / 总增', 'Inc / More Dmg', '傷害提高 / 更多')}
                </div>
                <div className="font-mono font-bold text-amber-200 truncate">
                  +{Math.round(offence.offenceSummary.dominantIncDamagePct)}% · ×
                  {offence.offenceSummary.dominantMoreDamageMult.toFixed(2)}
                </div>
              </button>
              <button
                type="button"
                onClick={() => jumpToBreakdownRow((l) => l === 'Critical Strike Chance')}
                className="rounded bg-[#0c0e15] border border-[#1f2436] hover:border-yellow-400/45 hover:bg-[#131826] px-2.5 py-1.5 min-w-0 text-left cursor-pointer transition"
              >
                <div className="text-[10px] text-zinc-400 truncate">
                  {uiText(locale, '暴击率 (面板 / 有效)', 'Crit (Sheet / Eff)', '暴擊率 (面板 / 有效)')}
                </div>
                <div className="font-mono font-bold text-yellow-300 truncate">
                  {offence.offenceSummary.effectiveCritChance.toFixed(1)}%
                  {offence.hitChance < 100 &&
                    Math.abs(
                      offence.offenceSummary.preEffectiveCritChance -
                        offence.offenceSummary.effectiveCritChance,
                    ) >= 0.05 && (
                      <span className="text-[10px] text-zinc-400 font-normal ml-1">
                        ({uiText(locale, '面板', 'Sheet', '面板')}{' '}
                        {offence.offenceSummary.preEffectiveCritChance.toFixed(0)}%)
                      </span>
                    )}
                </div>
                <div className="text-[10px] font-mono text-zinc-500 truncate">
                  {uiText(locale, '暴伤', 'Multi', '暴傷')} {offence.critMultiplier}%
                </div>
              </button>
              <button
                type="button"
                onClick={() => jumpToBreakdownRow((l) => l === 'Accuracy Rating')}
                className="rounded bg-[#0c0e15] border border-[#1f2436] hover:border-cyan-400/45 hover:bg-[#131826] px-2.5 py-1.5 min-w-0 text-left cursor-pointer transition"
              >
                <div className="text-[10px] text-zinc-400 truncate">
                  {uiText(locale, '命中率 / 命中值', 'Hit / Accuracy', '命中率 / 命中值')}
                </div>
                <div className="font-mono font-bold text-zinc-100 truncate">
                  {offence.hitChance}%
                  {offence.offenceSummary.cannotBeEvaded ? (
                    <span className="text-[10px] text-emerald-300 font-normal ml-1">
                      ({uiText(locale, '必中', "Can't Evade", '必中')})
                    </span>
                  ) : offence.offenceSummary.accuracyRating !== undefined ? (
                    <span className="text-[10px] text-zinc-400 font-normal ml-1">
                      ({offence.offenceSummary.accuracyRating.toLocaleString()})
                    </span>
                  ) : null}
                </div>
                {offence.offenceSummary.enemyEvasion !== undefined &&
                  !offence.offenceSummary.cannotBeEvaded && (
                    <div className="text-[10px] font-mono text-zinc-500 truncate">
                      {uiText(locale, '敌闪', 'Eva', '敵閃')}{' '}
                      {offence.offenceSummary.enemyEvasion.toLocaleString()}
                    </div>
                  )}
              </button>
              <button
                type="button"
                onClick={() => jumpToBreakdownRow((l) => l === 'Attack Speed' || l === 'Cast Speed')}
                className="rounded bg-[#0c0e15] border border-[#1f2436] hover:border-sky-400/45 hover:bg-[#131826] px-2.5 py-1.5 min-w-0 text-left cursor-pointer transition"
              >
                <div className="text-[10px] text-zinc-400 truncate">
                  {offence.skillType === 'Attack'
                    ? uiText(locale, '攻击速度', 'Attack Speed', '攻擊速度')
                    : uiText(locale, '施法速度', 'Cast Speed', '施放速度')}
                </div>
                <div className="font-mono font-bold text-sky-300 truncate">
                  {offence.speed.toFixed(2)} /s
                </div>
              </button>
              {offence.offenceSummary.projectileCount !== undefined && (
                <button
                  type="button"
                  data-testid="calcs-projectile-card"
                  onClick={() => jumpToBreakdownRow((l) => l === 'Projectile Count')}
                  className="rounded bg-[#0c0e15] border border-cyan-500/35 hover:border-cyan-400/70 hover:bg-[#131826] px-2.5 py-1.5 min-w-0 text-left cursor-pointer transition"
                >
                  <div className="text-[10px] text-cyan-300/90 truncate">
                    {uiText(locale, '投射物数量', 'Projectiles', '投射物數量')}
                  </div>
                  <div className="font-mono font-bold text-cyan-200 truncate">
                    {offence.offenceSummary.projectileCount}
                    {uiText(locale, ' 箭', ' proj', ' 箭')}
                  </div>
                  {(offence.offenceSummary.secondaryProjectileCount ?? 0) > 0 && (
                    <div className="text-[10px] font-mono text-cyan-400/90 truncate">
                      {uiText(
                        locale,
                        `每箭 ${offence.offenceSummary.secondaryProjectileCount} 次级`,
                        `${offence.offenceSummary.secondaryProjectileCount} secondary`,
                        `每箭 ${offence.offenceSummary.secondaryProjectileCount} 次級`,
                      )}
                    </div>
                  )}
                </button>
              )}
              {(offence.offenceSummary.dominantPenetrationPct !== undefined ||
                (offence.offenceSummary.doubleDamageChance ?? 0) > 0) && (
                <button
                  type="button"
                  onClick={() =>
                    jumpToBreakdownRow((l) =>
                      offence.offenceSummary?.dominantPenetrationPct !== undefined
                        ? /Penetration & Enemy Res/i.test(l)
                        : /Double|Damage Taken/i.test(l),
                    )
                  }
                  className="rounded bg-[#0c0e15] border border-[#1f2436] hover:border-emerald-400/45 hover:bg-[#131826] px-2.5 py-1.5 min-w-0 text-left cursor-pointer transition"
                >
                  <div className="text-[10px] text-zinc-400 truncate">
                    {offence.offenceSummary.dominantPenetrationPct !== undefined
                      ? uiText(locale, '抗性穿透 / 承伤', 'Pen / Taken', '抗性穿透 / 承傷')
                      : uiText(locale, '双倍伤害', 'Double Dmg', '雙倍傷害')}
                  </div>
                  <div className="font-mono font-bold text-emerald-300 truncate">
                    {offence.offenceSummary.dominantPenetrationPct !== undefined
                      ? `${offence.offenceSummary.dominantPenetrationPct}% ${uiText(locale, '穿', 'Pen', '穿')}`
                      : `${offence.offenceSummary.doubleDamageChance?.toFixed(1)}%`}
                  </div>
                  {(offence.offenceSummary.doubleDamageChance ?? 0) > 0 &&
                  offence.offenceSummary.dominantPenetrationPct !== undefined ? (
                    <div className="text-[10px] font-mono text-amber-300/90 truncate">
                      {uiText(locale, '双倍', 'DD', '雙倍')}{' '}
                      {offence.offenceSummary.doubleDamageChance!.toFixed(1)}%
                    </div>
                  ) : offence.offenceSummary.dominantEnemyDamageTakenPct !== undefined ? (
                    <div className="text-[10px] font-mono text-zinc-400 truncate">
                      {uiText(locale, '敌承伤', 'Taken', '敵承傷')} +
                      {offence.offenceSummary.dominantEnemyDamageTakenPct}%
                    </div>
                  ) : null}
                </button>
              )}
            </div>

            {offence.offenceSummary.itemGrantedSupports &&
              offence.offenceSummary.itemGrantedSupports.some((s) => s.applied) && (
                <div
                  data-testid="calcs-item-supports-banner"
                  className="flex flex-wrap items-center gap-1.5 rounded border border-emerald-500/35 bg-emerald-950/20 px-2.5 py-1.5 text-[11px]"
                >
                  <span className="font-semibold text-emerald-300 shrink-0">
                    {uiText(
                      locale,
                      `已计入装备自带辅助 (${getSlotLabel(locale, offence.offenceSummary.itemGrantedSupports[0]!.slot)})：`,
                      `Active Item-Granted Supports (${getSlotLabel(locale, offence.offenceSummary.itemGrantedSupports[0]!.slot)}):`,
                      `已計入裝備自帶輔助 (${getSlotLabel(locale, offence.offenceSummary.itemGrantedSupports[0]!.slot)})：`,
                    )}
                  </span>
                  {offence.offenceSummary.itemGrantedSupports
                    .filter((s) => s.applied)
                    .map((s) => (
                      <span
                        key={`${s.gemId}-${s.level}`}
                        className="rounded border border-emerald-400/40 bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] text-emerald-100"
                      >
                        {localizeText(s.name, locale)} Lv.{s.level}
                      </span>
                    ))}
                </div>
              )}
          </div>
        )}
      </div>

      {/* Stat Breakdown Table + Source Inspector */}
      <div ref={breakdownSectionRef} className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-6 pob-panel rounded-lg p-4 space-y-2.5 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#242a3c] pb-2">
            <span className="text-xs font-bold text-amber-200">
              {uiText(locale, '进攻与防御明细', 'Offence & Defence Breakdowns', '進攻與防禦明細')}
            </span>
            <input
              type="search"
              data-testid="calcs-search"
              aria-label={uiText(locale, '搜索计算明细', 'Search breakdowns', '搜尋計算明細')}
              placeholder={uiText(locale, '搜索属性或来源', 'Search stats or sources', '搜尋屬性或來源')}
              value={breakdownSearch}
              onChange={event => {
                setBreakdownSearch(event.target.value);
                setBreakdownFilter('all');
              }}
              className="min-w-0 w-full rounded border border-[#343d56] bg-[#0c0e15] px-2 py-1.5 text-xs text-zinc-100 focus:border-amber-400 focus:outline-none"
            />
            <div className="inline-flex max-w-full flex-wrap items-center gap-1 rounded border border-[#2a3147] bg-[#0c0e15] p-0.5 text-[11px]">
              {(
                [
                  {
                    id: 'all' as const,
                    label: uiText(
                      locale,
                      `全部 (${matches.length})`,
                      `All (${matches.length})`,
                      `全部 (${matches.length})`,
                    ),
                  },
                  {
                    id: 'offence' as const,
                    label: uiText(
                      locale,
                      `伤害与进攻 (${offenceBreakdownCount})`,
                      `Offence (${offenceBreakdownCount})`,
                      `傷害與進攻 (${offenceBreakdownCount})`,
                    ),
                  },
                  {
                    id: 'defence' as const,
                    label: uiText(
                      locale,
                      `防御与属性 (${defenceBreakdownCount})`,
                      `Defence (${defenceBreakdownCount})`,
                      `防禦與屬性 (${defenceBreakdownCount})`,
                    ),
                  },
                ]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  data-testid={`breakdown-filter-${tab.id}`}
                  aria-pressed={breakdownFilter === tab.id}
                  data-search-match={Boolean(query && (tab.id === 'all' ? matches.length
                    : tab.id === 'offence' ? offenceBreakdownCount : defenceBreakdownCount))}
                  onClick={() => setBreakdownFilter(tab.id)}
                  className={`px-2 py-0.5 rounded font-medium cursor-pointer transition data-[search-match=true]:text-amber-200 data-[search-match=true]:ring-1 data-[search-match=true]:ring-inset data-[search-match=true]:ring-amber-400/70 ${
                    breakdownFilter === tab.id
                      ? 'bg-amber-500/25 text-amber-200 border border-amber-400/40'
                      : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-[#242a3c] text-zinc-400">
                  <th className="py-1.5">{t(locale, 'calcs.stat')}</th>
                  <th className="py-1.5 text-right">{t(locale, 'calcs.base')}</th>
                  <th className="py-1.5 text-right">{t(locale, 'calcs.inc')}</th>
                  <th className="py-1.5 text-right">{t(locale, 'calcs.more')}</th>
                  <th className="py-1.5 text-right">{t(locale, 'calcs.total')}</th>
                </tr>
              </thead>
              <tbody className="font-mono">
                {filteredBreakdowns.length === 0 && query && (
                  <tr><td colSpan={5} className="py-3 text-center font-sans text-zinc-400">
                    {uiText(locale, '未找到匹配的明细', 'No matching breakdowns', '找不到符合的明細')}
                  </td></tr>
                )}
                {filteredBreakdowns.map((row) => {
                  const isSelected = selectedRow?.label === row.label;
                  return (
                    <tr
                      key={row.label}
                      data-testid={`breakdown-row-${row.category ?? 'defence'}`}
                      onClick={() => setSelectedLabel(row.label)}
                      className={`border-b border-[#1b2030] cursor-pointer transition ${
                        isSelected ? 'bg-amber-500/15' : 'hover:bg-[#191e2c]'
                      }`}
                    >
                      <td className="py-2 font-sans font-medium text-zinc-200 pr-2">
                        <span
                          className={`inline-block w-1.5 h-1.5 rounded-full mr-1.5 align-middle ${
                            row.category === 'offence' ? 'bg-amber-400' : 'bg-emerald-400'
                          }`}
                        />
                        {uiText(locale, row.labelZh, row.label, row.labelZhTw)}
                        {row.sources.length > 0 && (
                          <span className="ml-1.5 font-mono text-[10px] text-zinc-500">
                            ({row.sources.length})
                          </span>
                        )}
                      </td>
                      <td className="py-2 text-right text-zinc-300 whitespace-nowrap">
                        {formatBreakdownBase(row.base, row.unit)}
                      </td>
                      <td className="py-2 text-right text-sky-300 whitespace-nowrap">
                        {row.unit === 'count'
                          ? '—'
                          : row.incPct >= 0
                            ? `+${Math.round(row.incPct)}%`
                            : `${Math.round(row.incPct)}%`}
                      </td>
                      <td className="py-2 text-right text-amber-300 whitespace-nowrap">
                        {row.unit === 'count' ? '—' : `×${row.moreMultiplier.toFixed(2)}`}
                      </td>
                      <td className="py-2 text-right font-bold text-emerald-300 whitespace-nowrap">
                        {formatBreakdownValue(row.total, row.unit)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Source Attribution Panel */}
        <div
          data-testid="calcs-source-inspector"
          className="lg:col-span-6 pob-panel rounded-lg p-4 min-w-0 space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#242a3c] pb-2 min-w-0">
            <h3 className="text-xs font-bold text-amber-200 min-w-0 break-words">
              {t(locale, 'calcs.sources')} —{' '}
              {selectedRow
                ? uiText(locale, selectedRow.labelZh, selectedRow.label, selectedRow.labelZhTw)
                : ''}
              {selectedRow && (
                <span className="ml-1.5 font-mono text-[10px] font-normal text-zinc-400">
                  ({visibleSelectedSources.length}/{selectedRow.sources.length})
                </span>
              )}
            </h3>
            {selectedRow && <button type="button" className="experience-button" data-testid="calcs-open-inspector" onClick={() => inspect(selectedRow.label)}>{uiText(locale, '打开来源检查器', 'Open source inspector', '開啟來源檢查器')}</button>}
            {selectedRow && selectedRow.sources.length > 1 && (
              <button
                type="button"
                data-testid="breakdown-sort-toggle"
                onClick={() => setSortSourcesByImpact((v) => !v)}
                className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-medium border cursor-pointer transition shrink-0 ${
                  sortSourcesByImpact
                    ? 'bg-amber-500/20 border-amber-400/40 text-amber-200'
                    : 'bg-[#0c0e15] border-[#252c42] text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <ArrowDownWideNarrow className="w-3 h-3" />
                {sortSourcesByImpact
                  ? uiText(locale, '按贡献排序', 'By Impact', '按貢獻排序')
                  : uiText(locale, '默认顺序', 'Default Order', '預設順序')}
              </button>
            )}
          </div>

          {selectedRow && (selectedRow.note || selectedRow.noteZh) && (
            <div
              data-testid="breakdown-selected-note"
              className="rounded border border-amber-500/30 bg-amber-950/20 px-2.5 py-1.5 text-[11px] text-amber-100/95 break-words"
            >
              {uiText(
                locale,
                selectedRow.noteZh ?? selectedRow.note ?? '',
                selectedRow.note ?? selectedRow.noteZh ?? '',
                selectedRow.noteZhTw || undefined,
              )}
            </div>
          )}

          {/* Mod Type Filter Pills (BASE / INC / MORE) */}
          {selectedRow && Object.keys(selectedSourceTypeCounts).length > 1 && (
            <div
              data-testid="breakdown-source-type-filters"
              className="flex flex-wrap items-center gap-1 text-[10px]"
            >
              <button
                type="button"
                data-testid="source-type-filter-all"
                onClick={() => setSourceTypeFilter('all')}
                className={`px-2 py-0.5 rounded border font-medium cursor-pointer transition ${
                  sourceTypeFilter === 'all'
                    ? 'bg-amber-500/25 border-amber-400/45 text-amber-100'
                    : 'bg-[#0c0e15] border-[#242b3f] text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {uiText(locale, '全部类型', 'All Types', '全部類型')} ({selectedRow.sources.length})
              </button>
              {(['MORE', 'INC', 'BASE', 'OVERRIDE'] as const).map((mt) => {
                const cnt = selectedSourceTypeCounts[mt] ?? 0;
                if (cnt === 0) return null;
                return (
                  <button
                    key={mt}
                    type="button"
                    data-testid={`source-type-filter-${mt.toLowerCase()}`}
                    onClick={() => setSourceTypeFilter(mt)}
                    className={`px-2 py-0.5 rounded border font-medium cursor-pointer transition ${
                      sourceTypeFilter === mt
                        ? modTypeBadgeClass(mt)
                        : 'bg-[#0c0e15] border-[#242b3f] text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {localizeBreakdownModType(mt, locale)} ({cnt})
                  </button>
                );
              })}
            </div>
          )}

          {/* Source Category Filter Pills (Gear / Tree / Skills / Auras & Spectres / Config) */}
          {selectedRow &&
            selectedRow.sources.length >= 4 &&
            Object.keys(selectedSourceCategoryCounts).length > 1 && (
              <div
                data-testid="breakdown-source-category-filters"
                className="flex flex-wrap items-center gap-1 text-[10px]"
              >
                {(
                  [
                    { id: 'all' as const, label: uiText(locale, '全部来源', 'All Sources', '全部來源') },
                    { id: 'gear' as const, label: uiText(locale, '装备', 'Gear', '裝備') },
                    { id: 'tree' as const, label: uiText(locale, '天赋与珠宝', 'Tree & Jewels', '天賦與珠寶') },
                    { id: 'skills' as const, label: uiText(locale, '技能与辅助', 'Skills & Supports', '技能與輔助') },
                    { id: 'auras' as const, label: uiText(locale, '光环与召唤', 'Auras & Minions', '光環與召喚') },
                    { id: 'config' as const, label: uiText(locale, '药剂与配置', 'Flasks & Config', '藥劑與配置') },
                  ]
                ).map((cat) => {
                  const cnt =
                    cat.id === 'all'
                      ? Object.values(selectedSourceCategoryCounts).reduce((a, b) => a + (b ?? 0), 0)
                      : (selectedSourceCategoryCounts[cat.id] ?? 0);
                  if (cat.id !== 'all' && cnt === 0) return null;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      data-testid={`source-cat-filter-${cat.id}`}
                      onClick={() => setSourceCategoryFilter(cat.id)}
                      className={`px-2 py-0.5 rounded border font-medium cursor-pointer transition ${
                        sourceCategoryFilter === cat.id
                          ? 'bg-cyan-500/20 border-cyan-400/45 text-cyan-100'
                          : 'bg-[#0c0e15] border-[#1f2638] text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {cat.label} ({cnt})
                    </button>
                  );
                })}
              </div>
            )}

          <div
            data-testid="breakdown-source-list"
            className="space-y-1 max-h-[30rem] overflow-y-auto text-xs pr-0.5"
          >
            {visibleSelectedSources.map((src, idx) => (
              <div
                key={`${src.source}-${src.type}-${idx}`}
                data-testid="breakdown-source-item"
                className="flex items-start justify-between gap-2 rounded bg-[#0c0e15] px-2.5 py-1.5 border border-[#1f2436] min-w-0"
              >
                {src.nodeId != null ? (
                  <button
                    type="button"
                    data-testid={'calcs-source-jump-' + src.nodeId}
                    title={uiText(locale, '点击定位至天赋树', 'Jump to passive node', '點擊定位至天賦樹')}
                    onClick={() => focusPassiveNode(src.nodeId!)}
                    className="flex min-w-0 items-start gap-1 text-left leading-snug text-sky-200 hover:text-amber-200 hover:underline"
                  >
                    <Crosshair aria-hidden="true" className="mt-0.5 h-3 w-3 shrink-0" />
                    <span className="min-w-0 break-words">
                      {localizeBreakdownSource(src.source, locale, build.game, sourceLabelContext)}
                    </span>
                  </button>
                ) : (
                  <span className="text-zinc-200 break-words min-w-0 leading-snug">
                    {localizeBreakdownSource(src.source, locale, build.game, sourceLabelContext)}
                  </span>
                )}
                <span className="font-mono shrink-0 flex items-center gap-1.5 pt-0.5">
                  <span
                    className={`text-[10px] px-1.5 py-0.5 rounded font-sans font-semibold ${modTypeBadgeClass(src.type)}`}
                  >
                    {localizeBreakdownModType(src.type, locale)}
                  </span>
                  <span className="text-amber-200 font-semibold whitespace-nowrap">
                    {typeof src.value === 'number'
                      ? src.type === 'BASE'
                        ? `${src.value >= 0 ? '+' : ''}${src.value}`
                        : src.type === 'OVERRIDE'
                          ? `=${src.value}`
                          : `${src.value >= 0 ? '+' : ''}${src.value}%`
                      : localizeBreakdownValue(src.value, locale)}
                  </span>
                </span>
              </div>
            ))}
            {selectedRow && visibleSelectedSources.length === 0 && (
              <div className="text-xs text-zinc-500 py-3 text-center">
                {selectedRow.sources.length > 0
                  ? uiText(locale, '当前筛选条件下无匹配词缀来源', 'No modifiers match the active filter.', '目前篩選條件下無匹配詞綴來源')
                  : uiText(locale, '无额外词缀来源（使用基础值）', 'Base value only (no additional modifiers)', '無額外詞綴來源（使用基礎值）')}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Defence & Mitigation Overview Dashboard */}
      <div className="pob-panel rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#242a3c] pb-2">
          <h3 className="text-xs font-bold text-amber-200 flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            {uiText(locale, '防御与减伤全景', 'Defence & Mitigation Overview')}
          </h3>
          <span className="text-[10px] font-mono text-emerald-300">
            {uiText(locale, '有效生命池', 'EHP')} {defence.effectiveHitPool.toLocaleString()}
          </span>
        </div>

        {/* Hit Pool Composition */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-zinc-400 font-semibold">
            <span>{uiText(locale, '生命池构成', 'Hit Pool Composition')}</span>
            <span className="font-mono normal-case tracking-normal text-zinc-300">
              {hitPoolSegments
                .reduce((sum, segment) => sum + segment.value, 0)
                .toLocaleString()}
            </span>
          </div>
          <div className="h-2.5 rounded-full overflow-hidden flex bg-[#0a0c12]">
            {hitPoolSegments.map((segment) => (
              <div
                key={segment.key}
                className={`h-full transition-all ${segment.bar}`}
                style={{ width: `${segment.pct}%` }}
                title={`${segment.label} ${segment.value.toLocaleString()}`}
              />
            ))}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {hitPoolSegments.map((segment) => (
              <span
                key={segment.key}
                className="inline-flex items-center gap-1 rounded-full bg-[#0c0e15] border border-[#252b3d] px-2 py-0.5 text-[10px] font-mono"
              >
                <span className={`w-1.5 h-1.5 rounded-full ${segment.bar}`} />
                <span className="text-zinc-400">{segment.label}</span>
                <span className={segment.text}>{segment.value.toLocaleString()}</span>
                <span className="text-zinc-500">({segment.pct.toFixed(0)}%)</span>
              </span>
            ))}
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 border border-emerald-500/35 px-2 py-0.5 text-[10px] font-mono">
              <span className="text-zinc-400">{uiText(locale, '有效血池', 'EHP', '有效血池')}</span>
              <span className="text-emerald-300 font-semibold">
                {defence.effectiveHitPool.toLocaleString()}
              </span>
            </span>
          </div>
        </div>

        {(defence.energyShield > 0 || defence.esRegen !== 0 || (defence.esRecharge ?? 0) > 0) && (
          <div data-testid="calcs-es-recovery-summary" className="grid grid-cols-1 sm:grid-cols-3 gap-2 min-w-0 border-t border-[#242a3c] pt-3">
            {[
              { label: uiText(locale, '护盾每秒再生', 'ES Regen', '護盾每秒再生'), metric: 'ES Regen', value: defence.esRegen },
              { label: uiText(locale, '护盾充能速率', 'ES Recharge', '護盾充能速率'), metric: 'ES Recharge Rate', value: defence.esRecharge ?? 0, delay: defence.esRechargeDelay },
              { label: uiText(locale, '护盾偷取速率', 'ES Leech Rate', '護盾偷取速率'), metric: 'ES Leech Rate', value: defence.esLeechRate ?? 0 },
            ].map(({ label, metric, value, delay }) => (
              <button key={metric} type="button" className="min-w-0 rounded border border-sky-400/20 bg-sky-400/5 px-2 py-1.5 text-left text-xs text-sky-300" onClick={() => { jumpToBreakdownRow(l => l === metric); inspect(metric); }}>
                <span className="block truncate text-zinc-400">{label}</span>
                <span className="font-mono break-words">{value > 0 ? '+' : ''}{value.toLocaleString()} /s{delay !== undefined ? ` (${delay}s)` : ''}</span>
              </button>
            ))}
          </div>
        )}

        {/* Mitigation & Avoidance Meters */}
        <div className="grid grid-cols-2 gap-x-4 gap-y-2 border-t border-[#242a3c] pt-3">
          {mitigationMeters.map((meter) => (
            <div key={meter.key} className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-zinc-400 truncate">{meter.label}</span>
                <span className="font-mono font-semibold text-zinc-100 shrink-0">{meter.display}</span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-[#171c2b] overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${meter.bar}`}
                  style={{ width: `${Math.max(2, Math.min(100, meter.pct))}%` }}
                />
              </div>
            </div>
          ))}
          <div className="grid grid-cols-2 gap-2 col-span-2">
            {(
              [
                [
                  uiText(locale, '最大物理承受', 'Max Phys Hit'),
                  defence.maxPhysHitTaken,
                  'text-amber-200',
                ],
                [
                  uiText(locale, '最大元素承受', 'Max Ele Hit'),
                  defence.maxEleHitTaken,
                  'text-sky-200',
                ],
              ] as const
            ).map(([label, value, tone]) => (
              <div
                key={label}
                className="rounded bg-[#0c0e15] border border-[#1f2436] px-2.5 py-1.5"
              >
                <div className="text-[10px] text-zinc-500">{label}</div>
                <div className={`font-mono font-bold text-sm ${tone}`}>{value.toLocaleString()}</div>
              </div>
            ))}
          </div>
        </div>

        {/* Resistance Cap & Overcap Pills */}
        <div className="border-t border-[#242a3c] pt-3 space-y-1.5">
          <div className="text-[10px] uppercase tracking-wider text-zinc-400 font-semibold">
            {uiText(locale, '抗性上限与溢出', 'Resistance Cap & Overcap')}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {resistancePills.map((pill) => (
              <span
                key={pill.key}
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-mono ${pill.tone}`}
              >
                <span className="font-semibold">{pill.label}</span>
                <span className="text-zinc-100">
                  {pill.current}/{pill.max}%
                </span>
                {pill.capped ? (
                  <span className="text-emerald-400">+{pill.overcap}%</span>
                ) : (
                  <span className="text-rose-400">-{pill.deficit}%</span>
                )}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* Level & Main Gem Progression Scaling Curve */}
      <div data-testid="calcs-progression" className="pob-panel rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#242a3c] pb-2">
          <h3 className="text-xs font-bold text-amber-200 flex items-center gap-1.5">
            <TrendingUp className="w-4 h-4 text-emerald-400" />
            {uiText(
              locale,
              '等级与主技能宝石成长曲线（收益预测）',
              'Level & Gem Progression Scaling Curve',
              '等級與主技能寶石成長曲線（收益預測）',
            )}
          </h3>
          <div className="flex items-center gap-1 rounded bg-[#0a0c12] p-0.5 border border-[#252b3d] text-[11px]">
            <button
              type="button"
              onClick={() => setCurveMode('gem')}
              className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${
                curveMode === 'gem'
                  ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-500/40'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {uiText(locale, '主技能宝石 Lv.18–30', 'Main Gem Lv.18–30')}
            </button>
            <button
              type="button"
              onClick={() => setCurveMode('char')}
              className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${
                curveMode === 'char'
                  ? 'bg-amber-500/20 text-amber-200 border border-amber-500/40'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {uiText(locale, '角色等级 Lv.60–100', 'Character Lv.60–100')}
            </button>
          </div>
        </div>

        <div className="space-y-1.5">
          {progressionRows.map((row) => {
            const useEhpBar = curveMode === 'char' && isFlatDpsProgression;
            const barWidth = Math.max(
              4,
              Math.min(
                100,
                useEhpBar
                  ? (row.ehp / maxProgressionEhp) * 100
                  : (row.dps / maxProgressionDps) * 100,
              ),
            );
            return (
              <div
                key={row.key}
                className={`grid grid-cols-12 items-center gap-2 rounded px-2.5 py-1.5 text-xs font-mono ${
                  row.isCurrent
                    ? 'bg-amber-500/15 border border-amber-500/45'
                    : 'bg-[#0c0e15] border border-[#1d2233]'
                }`}
              >
                <div className="col-span-2 flex items-center gap-1.5 font-semibold text-zinc-200">
                  <span>{row.displayLabel}</span>
                  {row.isCurrent && (
                    <span className="text-[9px] px-1 py-0.2 rounded bg-amber-500/30 text-amber-200">
                      {uiText(locale, '当前', 'NOW', '目前')}
                    </span>
                  )}
                </div>
                <div className="col-span-3 sm:col-span-5">
                  <div className="h-2 w-full rounded-full bg-[#171c2b] overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all ${
                        useEhpBar
                          ? 'bg-gradient-to-r from-sky-600 to-cyan-300'
                          : row.isCurrent
                          ? 'bg-gradient-to-r from-amber-500 to-yellow-300'
                          : 'bg-gradient-to-r from-emerald-600 to-cyan-400'
                      }`}
                      style={{ width: `${barWidth}%` }}
                    />
                  </div>
                </div>
                <div className="col-span-2 sm:col-span-2 text-right font-semibold text-zinc-100">
                  {Math.round(row.dps).toLocaleString()}
                </div>
                <div
                  className={`col-span-2 sm:col-span-1 text-right text-[10px] sm:text-[11px] ${
                    curveMode === 'char'
                      ? Math.abs(row.ehpPct) < 0.05
                        ? 'text-zinc-500'
                        : row.ehpPct > 0
                          ? 'text-sky-300'
                          : 'text-rose-400'
                      : Math.abs(row.dpsPct) < 0.05
                      ? 'text-zinc-500'
                      : row.dpsPct > 0
                        ? 'text-emerald-400'
                        : 'text-rose-400'
                  }`}
                >
                  {curveMode === 'char' ? (
                    <>
                      {uiText(locale, 'Δ有效血池', 'ΔEHP', 'Δ有效血池')} {row.ehpPct > 0 ? '+' : ''}
                      {row.ehpPct.toFixed(1)}%
                    </>
                  ) : (
                    <>
                      {row.dpsPct > 0 ? '+' : ''}
                      {row.dpsPct.toFixed(1)}%
                    </>
                  )}
                </div>
                <div className="col-span-3 sm:col-span-2 text-right text-[10px] sm:text-[11px] text-sky-300">
                  {curveMode === 'char' ? (
                    <span className="text-zinc-400">
                      {uiText(locale, '生命', 'Life', '生命')} {row.life.toLocaleString()} ·{' '}
                      {uiText(locale, '有效血池', 'EHP', '有效血池')} {row.ehp.toLocaleString()}
                    </span>
                  ) : (
                    <>
                      {uiText(locale, '有效血池', 'EHP', '有效血池')} {row.ehp.toLocaleString()}
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Quick Combat Scenario & What-If Simulator */}
      <div data-testid="calcs-scenarios" className="pob-panel rounded-lg p-4 space-y-3">
        <div className="flex items-center justify-between border-b border-[#242a3c] pb-2">
          <h3 className="text-xs font-bold text-amber-200 flex items-center gap-1.5">
            <Zap className="w-4 h-4 text-amber-400" />
            {uiText(
              locale,
              '快速情景与假设收益模拟',
              'Quick Combat Scenario & What-If Simulator',
              '快速情景與假設收益模擬',
            )}
          </h3>
          <span className="text-[10px] text-zinc-400">
            {uiText(locale, '基于当前构筑实时重算', 'Simulated live from current build')}
          </span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
          {scenarioRows.map((row) => (
            <div
              key={row.id}
              className="rounded bg-[#0c0e15] border border-[#1f2436] px-3 py-2 flex flex-col justify-between gap-1.5"
            >
              <div className="text-xs text-zinc-200 font-medium">{row.label}</div>
              <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                <span
                  className={
                    Math.abs(row.dpsPct) < 0.05
                      ? 'text-zinc-500'
                      : row.dpsPct > 0
                        ? 'text-emerald-400 font-semibold'
                        : 'text-rose-400 font-semibold'
                  }
                >
                  DPS {row.dpsPct > 0 ? '+' : ''}
                  {row.dpsPct.toFixed(1)}%
                  <span className="text-[10px] text-zinc-400 font-normal ml-1">
                    ({Math.round(row.nextDps).toLocaleString()})
                  </span>
                </span>
                <span
                  className={
                    Math.abs(row.ehpPct) < 0.05
                      ? 'text-zinc-500'
                      : row.ehpPct > 0
                        ? 'text-sky-300 font-semibold'
                        : 'text-rose-400 font-semibold'
                  }
                >
                  {uiText(locale, '有效血池', 'EHP', '有效血池')} {row.ehpPct > 0 ? '+' : ''}
                  {row.ehpPct.toFixed(1)}%
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Transparent Modifier Coverage & Unparsed Alerts */}
      {calc.coverage && calc.coverage.totalLines > 0 && (() => {
        const cov = calc.coverage;
        const pct = Math.min(100, (cov.parsedLines / cov.totalLines) * 100);
        const categoryCounts: Partial<Record<UnparsedModCategory, number>> = {};
        for (const entry of cov.unparsedMods) {
          categoryCounts[entry.category] = (categoryCounts[entry.category] ?? 0) + 1;
        }
        const activeFilter: 'all' | UnparsedModCategory =
          unparsedFilter === 'all' || (categoryCounts[unparsedFilter] ?? 0) > 0
            ? unparsedFilter
            : 'all';
        const visibleUnparsed =
          activeFilter === 'all'
            ? cov.unparsedMods
            : cov.unparsedMods.filter((m) => m.category === activeFilter);
        const categoryLabel = (cat: UnparsedModCategory) => {
          switch (cat) {
            case 'item':
              return uiText(locale, '装备', 'Items');
            case 'tree':
              return uiText(locale, '天赋树', 'Tree');
            case 'jewel':
              return uiText(locale, '珠宝', 'Jewels');
            case 'flask':
              return uiText(locale, '药剂', 'Flasks');
            case 'custom':
              return uiText(locale, '自定义', 'Custom', '自訂');
          }
        };
        const categoryBadgeClass = (cat: UnparsedModCategory) => {
          switch (cat) {
            case 'item':
              return 'bg-amber-500/15 border-amber-500/35 text-amber-300';
            case 'tree':
              return 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300';
            case 'jewel':
              return 'bg-sky-500/15 border-sky-500/35 text-sky-300';
            case 'flask':
              return 'bg-violet-500/15 border-violet-500/35 text-violet-300';
            case 'custom':
              return 'bg-zinc-500/20 border-zinc-500/40 text-zinc-200';
          }
        };
        const barColor =
          pct >= 90
            ? 'bg-gradient-to-r from-emerald-600 to-emerald-300'
            : pct >= 75
              ? 'bg-gradient-to-r from-amber-600 to-amber-300'
              : 'bg-gradient-to-r from-rose-600 to-rose-400';
        const pctColor =
          pct >= 90 ? 'text-emerald-300' : pct >= 75 ? 'text-amber-300' : 'text-rose-300';

        const formatSource = (category: UnparsedModCategory, source: string) => {
          if (source === 'Custom Config') {
            return uiText(locale, '自定义词缀', 'Custom Config', '自訂詞綴');
          }
          if (category === 'tree') {
            return localizeTreeOverride(build.game, source, locale) ??
              localizePassiveNodeName(source, locale, sourceLabelContext);
          }
          if (category === 'jewel') {
            const trimmed = source.trim();
            const socketedIds = new Set(Object.values(build.tree.socketedJewels ?? {}));
            const matchedJewel =
              [...socketedIds]
                .map((id) => build.items[id])
                .find((item) => item && (item.name.trim() === trimmed || item.baseName.trim() === trimmed)) ??
              Object.values(build.items).find((item) => item.name.trim() === trimmed);
            if (matchedJewel) {
              const disp = resolveLocalizedItemDisplay(matchedJewel, locale, build.game);
              if (disp.listTitle) return disp.listTitle;
              if (disp.displayBase) return disp.displayBase;
            }
            return localizeItemNameIfKnown(trimmed, locale, build.game, undefined, sourceLabelContext);
          }
          if (category === 'item' || category === 'flask') {
            const colonIdx = source.indexOf(': ');
            if (colonIdx > 0) {
              const slotPart = source.slice(0, colonIdx);
              const rest = source.slice(colonIdx + 2);
              const localizedSlot = getSlotLabel(locale, slotPart as Parameters<typeof getSlotLabel>[1]);
              const localizedItem = localizeItemNameIfKnown(
                rest,
                locale,
                build.game,
                slotPart,
                sourceLabelContext,
              );
              return `${localizedSlot}: ${localizedItem}`;
            }
            return localizeItemNameIfKnown(source, locale, build.game, undefined, sourceLabelContext);
          }
          const colonIdx = source.indexOf(': ');
          if (colonIdx > 0) {
            const slotPart = source.slice(0, colonIdx);
            const rest = source.slice(colonIdx + 2);
            const localizedSlot = getSlotLabel(locale, slotPart as Parameters<typeof getSlotLabel>[1]);
            return `${localizedSlot}: ${rest}`;
          }
          return source;
        };

        const handleCopyUnparsed = () => {
          const lines = [
            `WebPoB ${uiText(locale, '词缀解析覆盖率', 'Modifier Coverage', '詞綴解析覆蓋率')} (${build.game.toUpperCase()} - ${formatDefaultBuildName(build.name, build.classId, build.game, locale)})`,
            `${uiText(locale, '已解析', 'Parsed', '已解析')}: ${cov.parsedLines}/${cov.totalLines} (${pct.toFixed(1)}%) | ${uiText(locale, '未识别', 'Unparsed', '未識別')}: ${cov.unparsedMods.length}`,
            ...cov.unparsedMods.map((m) => `[${categoryLabel(m.category)}] ${m.category === 'tree' ? m.source : formatSource(m.category, m.source)}: ${m.text}`),
          ].join('\n');
          if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
            void navigator.clipboard.writeText(lines).then(() => {
              setCopiedUnparsed(true);
              window.setTimeout(() => setCopiedUnparsed(false), 1800);
            });
          }
        };

        return (
          <div
            data-testid="calcs-mod-coverage"
            className="pob-panel rounded-lg p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#242a3c] pb-2">
              <div className="flex items-center gap-2 min-w-0">
                {cov.unparsedMods.length === 0 ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                )}
                <h3 className="text-xs font-bold text-amber-200">
                  {uiText(
                    locale,
                    '词缀解析覆盖率与未识别告警',
                    'Modifier Parse Coverage & Unparsed Alerts',
                  )}
                </h3>
                <span className={`font-mono text-xs font-semibold ${pctColor}`}>
                  {cov.parsedLines}/{cov.totalLines} ({pct.toFixed(1)}%)
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                {cov.unparsedMods.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={handleCopyUnparsed}
                      className="inline-flex items-center gap-1 rounded border border-[#2c3349] bg-[#101420] px-2 py-1 text-[11px] text-zinc-200 hover:border-amber-400/50 hover:text-amber-200 transition-colors"
                    >
                      {copiedUnparsed ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5 text-zinc-400" />
                      )}
                      {copiedUnparsed
                        ? uiText(locale, '已复制', 'Copied')
                        : uiText(locale, '复制未识别清单', 'Copy Unparsed')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setUnparsedExpanded((prev) => !prev)}
                      className="inline-flex items-center gap-1 rounded border border-[#2c3349] bg-[#101420] px-2 py-1 text-[11px] text-zinc-300 hover:border-[#3d4663] transition-colors"
                    >
                      {unparsedExpanded ? (
                        <ChevronUp className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" />
                      )}
                      {unparsedExpanded
                        ? uiText(locale, '收起', 'Hide')
                        : uiText(locale, '展开', 'Show')}
                    </button>
                  </>
                )}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="h-2 w-full rounded-full bg-[#171c2b] overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${barColor}`}
                  style={{ width: `${pct}%` }}
                />
              </div>
              <p className="text-[11px] text-zinc-400 leading-relaxed">
                {cov.unparsedMods.length === 0
                  ? uiText(
                      locale,
                      '当前扫描未发现未知词缀；识别文本不代表所有机制均已完整计算，扫描范围也可能有限。',
                      'No unknown modifiers were found in this scan. Text recognition does not establish complete mechanic support or complete scan scope.',
                    )
                  : uiText(
                      locale,
                      `扫描发现 ${cov.unparsedMods.length} 条未识别词缀；请核对其来源和机制支持，避免将解析率视作准确率。`,
                      `The scan found ${cov.unparsedMods.length} unrecognized line(s). Review their sources and mechanic support; parser recognition is not an accuracy score.`,
                    )}
              </p>
            </div>

            {cov.unparsedMods.length > 0 && unparsedExpanded && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setUnparsedFilter('all')}
                    className={`rounded px-2 py-0.5 text-[11px] border transition-colors ${
                      activeFilter === 'all'
                        ? 'bg-amber-500/20 border-amber-400/50 text-amber-200 font-semibold'
                        : 'bg-[#0c0e15] border-[#22283a] text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {uiText(locale, '全部', 'All')} ({cov.unparsedMods.length})
                  </button>
                  {(['item', 'tree', 'jewel', 'flask', 'custom'] as UnparsedModCategory[]).map(
                    (cat) => {
                      const count = categoryCounts[cat] ?? 0;
                      if (count === 0) return null;
                      return (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setUnparsedFilter(cat)}
                          className={`rounded px-2 py-0.5 text-[11px] border transition-colors ${
                            activeFilter === cat
                              ? 'bg-amber-500/20 border-amber-400/50 text-amber-200 font-semibold'
                              : 'bg-[#0c0e15] border-[#22283a] text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          {categoryLabel(cat)} ({count})
                        </button>
                      );
                    },
                  )}
                </div>

                <div className="max-h-64 overflow-y-auto space-y-1.5 pr-1">
                  {visibleUnparsed.map((entry, idx) => (
                    <div
                      key={`${entry.category}-${entry.source}-${idx}`}
                      className="rounded bg-[#0c0e15] border border-[#1f2436] px-2.5 py-1.5 text-xs flex flex-col sm:flex-row sm:items-start gap-1.5"
                    >
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${categoryBadgeClass(entry.category)}`}
                        >
                          {categoryLabel(entry.category)}
                        </span>
                        <span className="text-[11px] text-zinc-400 break-words">
                          {formatSource(entry.category, entry.source)}
                        </span>
                      </div>
                      <span className="text-zinc-200 font-mono text-[11px] min-w-0 break-words sm:ml-auto sm:text-right">
                        {(entry.category === 'tree'
                          ? localizeTreeOverride(build.game, entry.source, locale, entry.text) ?? localizeTreeStatLine(
                              sourceLabelContext.tree,
                              entry.source,
                              entry.text,
                              locale,
                              build.classId,
                              build.ascendancyId,
                            )
                          : null) ?? localizeStatLine(entry.text, locale, build.game)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        );
      })()}

      <button type="button" className="experience-button" onClick={() => setActiveTab('compare')}><GitCompare size={16} />{uiText(locale, '打开只读参考对比', 'Open reference comparison', '開啟唯讀參考對比')}</button>
    </div>
  );
}
