import { formatDefaultBuildName } from '../utils/buildDisplayLabels';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  GitCompare,
  ShieldCheck,
  TrendingUp,
  Zap,
} from 'lucide-react';
import {
  DAMAGE_TYPES,
  stripPoe2ClientKeyMarkup,
  syncChargeOverridesInConfigPatch,
  type Build,
  type CalcOutput,
  type DamageType,
  type GameId,
  type Locale,
  type UnparsedModCategory,
} from '@webpob/core';
import { lookupPoe1TattooStats } from '../../../../packages/calc/src/poe1/tattooPassivesData';
import { overrideStatLabel, tattooOptions } from '../utils/poe1/tattooEditor';
import { enumerateGroupActiveSkills } from '@webpob/calc';
import { getGemById, getTreeForGame } from '@webpob/data';
import { DAMAGE_TYPE_LABELS, getSlotLabel, localizeStatLine, localizeText, t, uiText } from '@webpob/i18n';
import { useWebPobStore } from '../store/useWebPobStore';
import {
  buildPassiveNodeNameMap,
  localizeItemNameIfKnown,
  localizePassiveNodeName,
  localizeTreeStatLine,
} from '../utils/breakdownSourceLabel';
import { resolveLocalizedItemDisplay } from '../utils/itemDisplayName';
import { useBuildInspector } from './BuildInspector';
import { CalcsSectionWorkbench, type CalcsWorkbenchHandle } from './CalcsSectionWorkbench';
import { DefenceMitigationPanel } from './DefenceMitigationPanel';
import { useCalculationEpoch } from '../utils/useCalculationEpoch';
import { calculateBatchInWorker } from '../workers/calcWorkerClient';

const DMG_COLOR: Record<string, string> = {
  Physical: 'text-zinc-300',
  Fire: 'text-orange-400',
  Cold: 'text-sky-400',
  Lightning: 'text-amber-300',
  Chaos: 'text-purple-400',
};

const DMG_SEGMENT_COLOR: Record<string, string> = {
  Physical: 'bg-zinc-300',
  Fire: 'bg-orange-500',
  Cold: 'bg-sky-400',
  Lightning: 'bg-amber-300',
  Chaos: 'bg-purple-500',
};

const metricChip = 'flex min-w-0 items-baseline gap-1.5 rounded border border-[var(--line)] bg-[var(--field)] px-2.5 py-1.5 text-zinc-400 transition hover:border-[var(--f-over)] hover:text-zinc-100';
const metricValue = 'font-mono font-semibold tabular-nums text-zinc-100';

const card = 'min-w-0 space-y-3 rounded-md border border-[var(--line)] bg-[var(--plate)] px-3 pb-3';
const cardHeader = '-mx-3 flex flex-wrap items-center justify-between gap-2 rounded-t-md border-b border-[var(--line)] bg-[var(--high)]/55 px-3 py-2';
const coverageButton = 'inline-flex items-center gap-1 rounded border border-[var(--line)] bg-[var(--field)] px-2 py-1 text-[11px] text-zinc-200 hover:border-[var(--f-over)] hover:text-zinc-100 transition-colors';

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
  const { locale, build, calc, calcReady, calcError, dataLoading, treeRevision, setActiveTab, focusPassiveNode, updateConfig, setMainSkillGroup } = useWebPobStore();
  const ready = calcReady && !dataLoading;
  // Keep the focused numeric field and scroll position across its own worker requests.
  const hitInputs = useRef<Build['config']['rawInputs']>(undefined);
  const editingHit = !dataLoading && !calcError && hitInputs.current && hitInputs.current === build.config.rawInputs;
  useEffect(() => {
    if (ready) hitInputs.current = undefined;
  }, [ready, calc]);
  const inspect = useBuildInspector();
  const { offence, defence } = calc;
  const workbench = useRef<CalcsWorkbenchHandle>(null);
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
            ...syncChargeOverridesInConfigPatch(b.config, {
              usePowerCharges: true,
              powerCharges: Math.max(3, b.config.powerCharges),
              useFrenzyCharges: true,
              frenzyCharges: Math.max(3, b.config.frenzyCharges),
              useEnduranceCharges: true,
              enduranceCharges: Math.max(3, b.config.enduranceCharges),
              onslaught: true,
              enemyShocked: true,
              shockValue: Math.max(20, b.config.shockValue),
            }),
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

  const jumpToBreakdownRow = (predicate: (label: string) => boolean) => {
    const target = calc.breakdowns.find(row => predicate(row.label));
    if (target) workbench.current?.reveal(target);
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

  const [showDamage, setShowDamage] = useState(false);

  if (!ready && !editingHit) return <div className="experience-page" data-testid="calcs-pending-view" aria-busy="true"><h2>{t(locale, 'calcs.title')}</h2><p>{t(locale, 'calcs.subtitle')}</p><p role="status">{uiText(locale, '等待当前数据与计算完成…', 'Waiting for current data and calculation…', '等待目前資料與計算完成…')}</p></div>;

  const skills = build.skills.flatMap(group => {
    if (!group.enabled) return [];
    const actives = enumerateGroupActiveSkills(build.game, group,
      id => getGemById(build.game, id, build.tree.treeVersion));
    const active = actives[Math.max(0, Math.min(actives.length - 1, (group.mainActiveSkillIndex ?? 1) - 1))];
    if (!active) return [];
    const name = stripPoe2ClientKeyMarkup(localizeText(active.def.name, locale));
    const count = active.inst.count ?? 1;
    return [{ id: group.id, label: count > 1 ? `${name} ×${count}` : name }];
  });
  const currentSkill = skills.find(skill => skill.id === build.mainSkillGroupId);
  const summary = offence.offenceSummary;
  const attackSpeed = offence.skillType === 'Attack' || calc.breakdowns.some(row => row.label === 'Minion Attack Speed');
  const supports = summary?.itemGrantedSupports?.filter(s => s.applied) ?? [];

  return (
    <div data-calcs-scroll-root="" className="h-full min-w-0 space-y-3 overflow-y-auto bg-[var(--paper)] p-2 text-zinc-100 sm:p-3.5">
      <h2 className="sr-only">{t(locale, 'calcs.title')}</h2>
      <div data-testid="calcs-main-skill-damage" className="min-w-0 space-y-2 rounded-lg border border-[var(--hair)] bg-[image:var(--hero)] px-3.5 py-2.5 shadow-md text-xs text-zinc-400">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <label className="flex min-w-0 max-w-full items-center gap-2">
            <span className="shrink-0 text-[var(--accent)] font-medium">{uiText(locale, '技能', 'Skill')}</span>
            <select data-testid="calcs-skill-select" value={currentSkill?.id ?? ''}
              disabled={!skills.length || !setMainSkillGroup}
              onChange={event => setMainSkillGroup?.(event.target.value)}
              className="h-7 min-w-0 max-w-56 truncate rounded border border-[var(--f-edge)] bg-[var(--field)] px-2 text-xs font-semibold text-zinc-100 hover:border-[var(--f-over)] focus:border-[var(--accent)] focus:outline-none">
              {!currentSkill && (
                <option value="" disabled>{stripPoe2ClientKeyMarkup(localizeText(offence.mainSkillName, locale))}</option>
              )}
              {skills.map(skill => <option key={skill.id} value={skill.id}>{skill.label}</option>)}
            </select>
          </label>
          {offence.mainSkillLevel !== undefined && (
            <span className="font-mono text-[11px] tabular-nums">
              Lv.{offence.mainSkillLevel}
              {offence.mainSkillBaseLevel !== undefined && offence.mainSkillLevel > offence.mainSkillBaseLevel &&
                ` (+${offence.mainSkillLevel - offence.mainSkillBaseLevel})`}
              {offence.mainSkillQuality !== undefined && ` · Q${offence.mainSkillQuality}%`}
              {offence.mainSkillQuality !== undefined && offence.mainSkillBaseQuality !== undefined &&
                offence.mainSkillQuality > offence.mainSkillBaseQuality &&
                ` (+${offence.mainSkillQuality - offence.mainSkillBaseQuality}%)`}
            </span>
          )}
          <div className="flex h-1.5 min-w-16 flex-1 basis-20 overflow-hidden rounded-sm bg-[var(--field)]">
            {damageComposition.segments.map(segment => (
              <span key={segment.type} className={DMG_SEGMENT_COLOR[segment.type]}
                style={{ width: `${segment.pct}%` }}
                title={`${damageLabel(segment.type)} ${segment.pct.toFixed(1)}%`} />
            ))}
          </div>
          <span className="flex items-baseline gap-1.5">
            {uiText(locale, '总 DPS', 'Total DPS', '總 DPS')}
            <strong className="font-mono text-lg font-bold tabular-nums text-[var(--lit)]">{Math.round(offence.totalDps).toLocaleString()}</strong>
          </span>
          {(offence.fullDps ?? 0) > offence.totalDps && (
            <span className="rounded-full border border-[var(--hair)] bg-[var(--fade)] text-[var(--lit)] px-2.5 py-0.5">
              {uiText(locale, '全技能 DPS', 'Full DPS', '全技能 DPS')}{' '}
              <strong className="font-mono tabular-nums text-[var(--lit)]">{Math.round(offence.fullDps!).toLocaleString()}</strong>
            </span>
          )}
          <button type="button" className="ml-auto inline-flex items-center gap-1 py-1 hover:text-[var(--lit)] transition"
            aria-expanded={showDamage} aria-controls="calcs-damage-details" onClick={() => setShowDamage(!showDamage)}>
            {showDamage ? uiText(locale, '收起伤害构成', 'Hide Details', '收起傷害構成')
              : uiText(locale, '展开伤害构成', 'Skill Details', '展開傷害構成')}
            <ChevronDown size={13} className={showDamage ? 'rotate-180' : ''} aria-hidden />
          </button>
        </div>

        {(summary || offence.speed > 0 || offence.totalDps > 0) && (
          <div data-testid="calcs-offence-summary" className="flex min-w-0 flex-wrap items-center gap-1 text-[11px] leading-tight">
            {summary && (
              <button type="button" className={metricChip} onClick={() => jumpToBreakdownRow(l => /Damage Scaling/i.test(l))}>
                {uiText(locale, '增伤', 'Inc / More', '增傷')}
                <span className={metricValue}>{summary.dominantIncDamagePct >= 0 && '+'}{Math.round(summary.dominantIncDamagePct)}% · ×{summary.dominantMoreDamageMult.toFixed(2)}</span>
              </button>
            )}
            <button type="button" className={metricChip} onClick={() => jumpToBreakdownRow(l => /^(?:Minion )?Critical Strike Chance$/i.test(l))}>
              {uiText(locale, '暴击', 'Crit', '暴擊')}
              <span className={metricValue}>{(summary?.effectiveCritChance ?? offence.critChance).toFixed(1)}%</span>
            </button>
            <button type="button" className={metricChip} onClick={() => jumpToBreakdownRow(l => /^(?:Minion )?(?:Accuracy Rating|Attack Hit Chance|Hit Chance)/i.test(l))}>
              {uiText(locale, '命中', 'Hit')}
              <span className={metricValue}>{offence.hitChance}%</span>
              {summary?.cannotBeEvaded && uiText(locale, '必中', "Can't Evade", '必中')}
            </button>
            {offence.speed > 0 && (
              <button type="button" className={metricChip} onClick={() => jumpToBreakdownRow(l => /^(?:Minion )?(?:Attack|Cast) Speed$/i.test(l))}>
                {attackSpeed ? uiText(locale, '攻速', 'Attack', '攻速') : uiText(locale, '施法', 'Cast')}
                <span className={metricValue}>{offence.speed.toFixed(2)} /s</span>
              </button>
            )}
            {summary?.projectileCount !== undefined && (
              <button type="button" data-testid="calcs-projectile-card" className={metricChip}
                onClick={() => jumpToBreakdownRow(l => l === 'Projectile Count')}>
                {uiText(locale, '投射物', 'Projectiles')}
                <span className={metricValue}>{summary.projectileCount}</span>
                {(summary.secondaryProjectileCount ?? 0) > 0 &&
                  uiText(locale, `每箭 ${summary.secondaryProjectileCount} 次级`, `${summary.secondaryProjectileCount} secondary`, `每箭 ${summary.secondaryProjectileCount} 次級`)}
              </button>
            )}
            {summary?.dominantPenetrationPct !== undefined && (
              <button type="button" className={metricChip} onClick={() => jumpToBreakdownRow(l => /Penetration & Enemy Res/i.test(l))}>
                {uiText(locale, '穿透', 'Pen')}
                <span className={metricValue}>{summary.dominantPenetrationPct}%</span>
              </button>
            )}
            {summary && (summary.doubleDamageChance ?? 0) > 0 && (
              <button type="button" className={metricChip} onClick={() => jumpToBreakdownRow(l => /Double|Damage Taken/i.test(l))}>
                {uiText(locale, '双倍伤害', 'Double Dmg', '雙倍傷害')}
                <span className={metricValue}>{summary.doubleDamageChance?.toFixed(1)}%</span>
              </button>
            )}
            {supports.length > 0 && (
              <div data-testid="calcs-item-supports-banner" className="flex min-w-0 flex-wrap gap-x-2 rounded border border-zinc-800 bg-black/35 px-2.5 py-1.5">
                <span>{uiText(locale, '装备辅助', 'Item Supports', '裝備輔助')} ({getSlotLabel(locale, supports[0]!.slot)})</span>
                {supports.map(s => (
                  <span className="text-zinc-200" key={`${s.gemId}-${s.level}`}>
                    {stripPoe2ClientKeyMarkup(localizeText(s.name, locale))} Lv.{s.level}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        <div id="calcs-damage-details" hidden={!showDamage} className="space-y-2 border-t border-zinc-800/90 pt-2">
          <div className="flex flex-wrap gap-x-4 gap-y-1 tabular-nums">
            <span>{uiText(locale, '暴击前均伤', 'Pre-Crit Hit', '暴擊前均傷')} {Math.round(damageComposition.total).toLocaleString()}</span>
            {offence.averageHit > 0 && (
              <span>{uiText(locale, '平均击中', 'Avg Hit', '平均擊中')} {Math.round(offence.averageHit).toLocaleString()}</span>
            )}
            <span>{uiText(locale, '暴伤', 'Crit Multi', '暴傷')} {offence.critMultiplier}%</span>
            {summary && <>
              <span>{uiText(locale, '面板暴击', 'Sheet Crit', '面板暴擊')} {summary.preEffectiveCritChance.toFixed(1)}%</span>
              {summary.accuracyRating !== undefined && <span>{uiText(locale, '命中值', 'Accuracy')} {summary.accuracyRating.toLocaleString()}</span>}
              {summary.enemyEvasion !== undefined && <span>{uiText(locale, '敌方闪避', 'Enemy Evasion')} {summary.enemyEvasion.toLocaleString()}</span>}
              {summary.dominantEnemyDamageTakenPct !== undefined && <span>{uiText(locale, '敌方承伤', 'Enemy Damage Taken')} {summary.dominantEnemyDamageTakenPct}%</span>}
            </>}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-right tabular-nums">
              <thead>
                <tr>
                  <th className="text-left">{t(locale, 'calcs.damageType')}</th>
                  <th>{t(locale, 'calcs.min')}</th>
                  <th>{t(locale, 'calcs.max')}</th>
                  <th>{t(locale, 'calcs.avg')}</th>
                </tr>
              </thead>
              <tbody className="font-mono text-zinc-100">
                {DAMAGE_TYPES.map(dt => {
                  const range = offence.damageByType[dt];
                  const pct = damageComposition.segments.find(s => s.type === dt)?.pct ?? 0;
                  return (
                    <tr key={dt} className="border-t border-zinc-800/70">
                      <td className={`py-1 text-left font-sans ${DMG_COLOR[dt]}`}>{damageLabel(dt)} {pct.toFixed(1)}%</td>
                      <td className="pl-2">{range.min.toLocaleString()}</td>
                      <td className="pl-2">{range.max.toLocaleString()}</td>
                      <td className="pl-2 font-semibold">{range.average.toLocaleString()}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <CalcsSectionWorkbench
        ref={workbench}
        locale={locale}
        game={build.game}
        rows={calc.breakdowns}
        sourceContext={sourceLabelContext}
        inspect={inspect}
        focusPassiveNode={focusPassiveNode}
        setActiveTab={setActiveTab}
        hasCoverage={!!calc.coverage?.totalLines}
      />

      <div id="calcs-survive-lab" className="min-w-0 scroll-mt-3 space-y-3">
        <header className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--line)] bg-[var(--plate)] px-3 py-2">
          <h3 className="flex items-center gap-1.5 text-xs font-semibold text-zinc-100">
            <ShieldCheck className="size-4 text-sky-300" />
            {uiText(locale, '防御与生存', 'Defence & Survival', '防禦與生存')}
          </h3>
          {(defence.energyShield > 0 || defence.esRegen !== 0 || (defence.esRecharge ?? 0) > 0) && (
            <div data-testid="calcs-es-recovery-summary" className="grid min-w-0 grid-cols-3 gap-1 text-[11px]">
              {[
                { label: uiText(locale, '护盾每秒再生', 'ES Regen', '護盾每秒再生'), metric: 'ES Regen', value: defence.esRegen },
                { label: uiText(locale, '护盾充能速率', 'ES Recharge', '護盾充能速率'), metric: 'ES Recharge Rate', value: defence.esRecharge ?? 0, delay: defence.esRechargeDelay },
                { label: uiText(locale, '护盾偷取速率', 'ES Leech Rate', '護盾偷取速率'), metric: 'ES Leech Rate', value: defence.esLeechRate ?? 0 },
              ].map(({ label, metric, value, delay }) => (
                <button key={metric} type="button" className="min-w-0 rounded border border-[var(--line)] bg-[var(--field)] px-2 py-1.5 text-left text-zinc-100 hover:border-[var(--f-over)] hover:text-white" onClick={() => { jumpToBreakdownRow(l => l === metric); inspect(metric); }}>
                  <span className="block truncate text-zinc-400">{label}</span>
                  <span className="font-mono break-words">{value > 0 ? '+' : ''}{value.toLocaleString()} /s{delay !== undefined ? ` (${delay}s)` : ''}</span>
                </button>
              ))}
            </div>
          )}
        </header>
        <DefenceMitigationPanel
          locale={locale}
          build={build}
          defence={defence}
          sourceContext={sourceLabelContext}
          pending={!ready}
          onInspectMetric={metric => jumpToBreakdownRow(label => label === metric)}
          updateConfig={patch => {
            hitInputs.current = patch.rawInputs;
            updateConfig(patch);
          }}
        />
      </div>

      {/* Level & Main Gem Progression Scaling Curve */}
      <div data-testid="calcs-progression" id="calcs-progression" className={card}>
        <div className={cardHeader}>
          <h3 className="text-xs font-semibold text-zinc-100 flex items-center gap-1.5">
            <TrendingUp className="w-4 h-4 text-emerald-400" />
            {uiText(
              locale,
              '等级与主技能宝石成长曲线（收益预测）',
              'Level & Gem Progression Scaling Curve',
              '等級與主技能寶石成長曲線（收益預測）',
            )}
          </h3>
          <div className="flex flex-wrap items-center gap-1 rounded bg-[var(--field)] p-0.5 border border-[var(--line)] text-[11px]">
            <button
              type="button"
              onClick={() => setCurveMode('gem')}
              className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${
                curveMode === 'gem'
                  ? 'border border-[var(--hair)] bg-[var(--fade)] text-[var(--lit)]'
                  : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              {uiText(locale, '主技能宝石 Lv.18–30', 'Main Gem Lv.18–30')}
            </button>
            <button
              type="button"
              onClick={() => setCurveMode('char')}
              className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${
                curveMode === 'char'
                  ? 'border border-[var(--hair)] bg-[var(--fade)] text-[var(--lit)]'
                  : 'text-zinc-400 hover:text-zinc-100'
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
                className={`grid grid-cols-[auto_1fr_auto] items-center gap-x-2 gap-y-1 rounded px-2.5 py-1.5 text-xs font-mono sm:grid-cols-12 ${
                  row.isCurrent
                    ? 'border border-[var(--f-over)] bg-[var(--high)]'
                    : 'bg-[var(--field)] border border-[var(--line)]'
                }`}
              >
                <div className="flex flex-wrap items-center gap-1.5 sm:col-span-2 font-semibold text-zinc-200">
                  <span>{row.displayLabel}</span>
                  {row.isCurrent && (
                    <span className="text-[9px] px-1 py-0.5 rounded border border-[var(--f-edge)] bg-[var(--plate)] text-zinc-200">
                      {uiText(locale, '当前', 'NOW', '目前')}
                    </span>
                  )}
                </div>
                <div className="col-span-2 row-start-2 sm:col-span-5 sm:row-auto">
                  <div className="h-2 w-full rounded-full bg-zinc-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all ${
                        useEhpBar
                          ? 'bg-gradient-to-r from-sky-600 to-sky-400'
                          : row.isCurrent
                          ? 'bg-gradient-to-r from-sky-500 to-sky-300'
                          : 'bg-gradient-to-r from-zinc-600 to-zinc-400'
                      }`}
                      style={{ width: `${barWidth}%` }}
                    />
                  </div>
                </div>
                <div className="sm:col-span-2 text-right font-semibold text-zinc-100">
                  {Math.round(row.dps).toLocaleString()}
                </div>
                <div
                  className={`text-right text-[10px] sm:text-[11px] ${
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
                <div className="sm:col-span-2 text-right text-[10px] sm:text-[11px] text-zinc-300">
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
      <div data-testid="calcs-scenarios" className={card}>
        <div className={cardHeader}>
          <h3 className="text-xs font-semibold text-zinc-100 flex items-center gap-1.5">
            <Zap className="w-4 h-4 text-sky-300" />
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
              className="rounded bg-[var(--field)] border border-[var(--line)] px-3 py-2 flex flex-col justify-between gap-1.5"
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
              return 'bg-orange-500/15 border-orange-500/35 text-orange-300';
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
            id="calcs-mod-coverage"
            className={card}
          >
            <div className={cardHeader}>
              <div className="flex items-center gap-2 min-w-0">
                {cov.unparsedMods.length === 0 ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                )}
                <h3 className="text-xs font-semibold text-zinc-100">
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
                      className={coverageButton}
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
                      className={coverageButton}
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
              <div className="h-2 w-full rounded-full bg-zinc-800 overflow-hidden">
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
                        ? 'border-[var(--f-over)] bg-[var(--high)] text-zinc-100 font-semibold'
                        : 'bg-[var(--field)] border-[var(--line)] hover:border-[var(--f-over)] text-zinc-400 hover:text-zinc-100'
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
                              ? 'border-[var(--f-over)] bg-[var(--high)] text-zinc-100 font-semibold'
                              : 'bg-[var(--field)] border-[var(--line)] hover:border-[var(--f-over)] text-zinc-400 hover:text-zinc-100'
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
                      className="rounded bg-[var(--field)] border border-[var(--line)] px-2.5 py-1.5 text-xs flex flex-col sm:flex-row sm:items-start gap-1.5"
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

      <button type="button" className="inline-flex items-center gap-1.5 rounded-md border border-[var(--line)] bg-[var(--plate)] px-3 py-2 text-xs text-zinc-200 hover:border-[var(--f-over)] hover:text-white" onClick={() => setActiveTab('compare')}><GitCompare size={16} />{uiText(locale, '打开只读参考对比', 'Open reference comparison', '開啟唯讀參考對比')}</button>
    </div>
  );
}
