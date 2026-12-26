import { createBlankCraftingItem } from './itemBridge.js';
import { computePoolProbabilities } from './poolResolver.js';
import { instantiateRolledMod } from './rolls.js';
import type {
  CraftDataContext, CraftFormulaArchetype, CraftFormulaBudgetTier, CraftFormulaRecipe,
  CraftFormulaSlot, CraftFormulaStarterModSpec, CraftFormulaStep, CraftingItemState,
} from './types.js';

export function filterFormulaRecipes(recipes: readonly CraftFormulaRecipe[], filters: {
  slot?: CraftFormulaSlot | 'ALL';
  archetype?: CraftFormulaArchetype | 'ALL';
  budget?: CraftFormulaBudgetTier | 'ALL';
  query?: string;
}): CraftFormulaRecipe[] {
  const { slot, archetype, budget } = filters;
  const terms = filters.query?.trim().toLowerCase().split(/\s+/) ?? [];
  return recipes.filter(r => {
    if (slot && slot !== 'ALL' && r.slot !== slot) return false;
    if (budget && budget !== 'ALL' && r.budgetTier !== budget) return false;
    if (archetype && archetype !== 'ALL' && !r.applicableArchetypes.includes(archetype)) return false;
    if (!terms[0]) return true;
    const text = [
      ...Object.values(r).filter(v => typeof v === 'string'), ...r.tags, ...r.applicableArchetypes,
      ...r.steps.flatMap(step => Object.values(step).filter(v => typeof v === 'string')),
      ...r.stopLossWarningsEn, ...r.stopLossWarningsZh, ...r.stopLossWarningsZhTw,
    ].join(' ').toLowerCase();
    return terms.every(term => text.includes(term));
  });
}

export function createFormulaStarterItem(recipe: CraftFormulaRecipe, ctx: CraftDataContext): CraftingItemState {
  const { baseName, recommendedIlvl: itemLevel, starterRarity: rarity } = recipe;
  if (!ctx.bases[baseName]) throw new Error(`Unknown formula base: ${baseName}`);
  const item = createBlankCraftingItem(baseName, ctx, { itemLevel, rarity });
  // The blank item helper floors ilvl at the equip requirement. Preserve the
  // recipe's crafting breakpoint before checking the pool, especially at 35.
  item.itemLevel = itemLevel;
  item.runes = [...(recipe.starterRunes ?? [])];
  item.socketCount = recipe.starterSockets ?? item.runes.length;
  if (item.socketCount > item.socketLimit || item.socketCount < item.runes.length) {
    throw new Error(`Invalid sockets for ${recipe.id}`);
  }
  for (const spec of recipe.starterMods) {
    const mod = ctx.modById.get(spec.modId);
    const pool = computePoolProbabilities(item, ctx, { pool: mod?.p });
    const groups = spec.side === 'P' ? pool.prefixGroups : pool.suffixGroups;
    const tier = groups.find(g => g.group === mod?.g)?.tiers.find(t => t.mod.id === spec.modId);
    if (!mod || !tier) throw new Error(`Invalid starter modifier for ${recipe.id}: ${spec.modId}`);
    const affixes = spec.side === 'P' ? item.prefixes : item.suffixes;
    affixes.push(instantiateRolledMod(mod, spec.side, () => 0.5, { ...spec, tierRank: tier.tierRank }));
  }
  return item;
}

type Copy = [en: string, zh: string, zhTw: string];
type Step = Omit<CraftFormulaStep, 'stepNo'>;

function step(phase: Step['phase'], materialIds: string[], title: Copy, detail: Copy, branch?: Copy): Step {
  return {
    phase, materialIds,
    titleEn: title[0], titleZh: title[1], titleZhTw: title[2],
    detailEn: detail[0], detailZh: detail[1], detailZhTw: detail[2],
    branchNoteEn: branch?.[0], branchNoteZh: branch?.[1], branchNoteZhTw: branch?.[2],
  };
}

function recipe({ title, builds, cost, guide, summary, warnings, steps, ...data }: Pick<CraftFormulaRecipe,
  'id' | 'slot' | 'baseName' | 'recommendedIlvl' | 'ilvlRange' | 'budgetTier' | 'applicableArchetypes' |
  'starterRarity' | 'starterMods' | 'starterSockets' | 'starterRunes' | 'plannerTargets' |
  'promoteSkillPlusOneViaBreach' | 'tags'
> & { title: Copy; builds: Copy; cost: Copy; guide: Copy; summary: Copy; warnings: Copy[]; steps: Step[] }): CraftFormulaRecipe {
  return {
    ...data,
    titleEn: title[0], titleZh: title[1], titleZhTw: title[2],
    applicableBuildsEn: builds[0], applicableBuildsZh: builds[1], applicableBuildsZhTw: builds[2],
    estimatedCostEn: cost[0], estimatedCostZh: cost[1], estimatedCostZhTw: cost[2],
    startingBaseGuideEn: guide[0], startingBaseGuideZh: guide[1], startingBaseGuideZhTw: guide[2],
    summaryEn: summary[0], summaryZh: summary[1], summaryZhTw: summary[2],
    stopLossWarningsEn: warnings.map(w => w[0]),
    stopLossWarningsZh: warnings.map(w => w[1]),
    stopLossWarningsZhTw: warnings.map(w => w[2]),
    steps: steps.map((s, i) => ({ ...s, stepNo: i + 1 })),
  };
}

const prefix = (modId: string): CraftFormulaStarterModSpec => ({ modId, side: 'P' });
const suffix = (modId: string): CraftFormulaStarterModSpec => ({ modId, side: 'S' });
const target = (side: 'P' | 'S', group: string, maxTierRank = 2) => ({ side, group, maxTierRank });
const bloodSuffix = (group: string) => ({ ...target('S', group, 1), sourcePool: 'bloodforged' as const });
// The planner picker lists Perfect and Corrupted essences. Supply the Greater roll's labels here.
const essenceES = {
  ...target('P', 'LocalIncreasedEnergyShieldPercent', 1), sourcePool: 'essence' as const,
  sampleEn: '(68-79)% increased Energy Shield', sampleZh: '该装备的能量护盾提高 (68-79)%', sampleZhTw: '該裝備的能量護盾增加 (68-79)%',
};
const spellLevels = target('S', 'GlobalIncreaseSpellSkillGemLevel', 1);
const spirit = target('P', 'BaseSpirit');
const phys = target('P', 'LocalPhysicalDamagePercent');
const speed = target('S', 'LocalIncreasedAttackSpeed');
const fireRes = 'CurrencyGreaterEssenceFireResist';
const breach = 'CurrencyCorruptedEssenceBreach';
const attack = 'CurrencyPerfectEssenceAttack';
const right = 'OmenofDextralExaltation';
const leftBone = 'OmenofSinistralNecromancy';
const rightBone = 'OmenofDextralNecromancy';
const liege = 'OmenoftheLiege';
const crystal = 'OmenofDextralCrystallisation';
const exalt = 'ExaltedOrb';
const perfect = 'PerfectExaltedOrb';
const gold = 'ConquerorsReforgeJewellery';
const iron = 'ConquerorsReforgeWeapon';
const komaki = 'ConquerorsReforgeKarui';
const catalyse = 'OmenofCatalysingExaltation';
const left = 'OmenofSinistralExaltation';
const greaterExalt = 'OmenofGreaterExaltation';
const sovereignIron = 'ConquerorsReforgeWeaponHigh';
const hide = 'ConquerorsReforgeArmour';
const undying = 'ConquerorsReforgeArmourHigh';
const eldra = 'ConquerorsReforgeEzomyte';
const sevira = 'ConquerorsReforgeVampireJewellery';
const abrasion = step('prefix', ['CurrencyGreaterEssencePhysical'],
  ['Add flat physical damage', '补物理点伤', '補物理點傷'],
  ['Use a Greater Essence of Abrasion on the magic weapon. Keep the physical percentage and add T3 flat damage.', '蓝武器用高阶磨砺精髓升黄，保留物理百分比并补 T3 点伤。', '魔法武器用高階磨礪精髓升稀有，保留物理百分比並補 T3 點傷。']);
const enhanceES = step('prefix', ['CurrencyGreaterEssenceDefences'],
  ['Scale the base shield', '放大基础护盾', '提高基礎護盾'],
  ['Use a Greater Essence of Enhancement for 68–79% increased energy shield. Leave the third prefix open.', '用高阶强化精髓升黄，能量护盾提高 68–79%。留空第三条前缀。', '用高階強化精髓升稀有，能量護盾增加 68–79%。留空第三條前綴。']);
const twoSuffixes = step('suffix', [right, greaterExalt, exalt],
  ['Roll two suffixes', '补两条后缀', '補兩條後綴'],
  ['With two suffixes free, combine Dextral and Greater Exaltation on one Exalted Orb.', '有两个空后缀时，同时开右旋崇高和强效崇高预兆，点一次崇高石。', '有兩個空後綴時，同時開右旋提升與大幅提升之兆，使用一次崇高石。']);
const markBatch: Copy = ['Apply all marks before reforging. The results fracture and block further marks.', '所有印记一次打完再重铸。结果会破溃锁定，无法再打印记。', '所有印記一次打完再重鑄。結果會破裂鎖定，無法再加印記。'];
const spareOnly: Copy = ['Corrupt only a spare. You can lose the finished item.', '只腐化备用件，成品可能报废。', '只汙染備用品，成品可能報廢。'];
const addResistance = step('suffix', [fireRes],
  ['Cover a resistance gap', '补缺失抗性', '補足抗性'],
  ['Upgrade to rare with a Greater resistance essence. Choose fire if cold is already covered.', '用强效抗性精髓升黄。已有冰抗就补火抗。', '用高階抗性精髓升稀有。已有冰抗就補火抗。']);
const fillSuffixes = step('suffix', [right, exalt],
  ['Fill the suffixes', '右旋补满后缀', '右旋補滿後綴'],
  ['Use a fresh Dextral omen for each Exalted Orb until all three suffixes are occupied.', '每次点崇高石前启用右旋崇高预兆，补到三后缀。', '每次使用崇高石前啟用右旋之兆，補到三條後綴。']);
const finishSkills = step('finish', ['SibilantCatalyst', 'NecroticCatalyst', 'ReaverCatalyst'],
  ['Reach +4 at 34%', '34% 品质进位至 +4', '34% 品質提升至 +4'],
  ['Match the catalyst to the skill modifier tag. Raise quality to 34% so +3 scales to +4.', '核对技能词标签，选对应的施法、召唤或攻击催化剂。品质达到 34% 时，+3 进位为 +4。', '核對技能詞綴標籤，選對應的施法、召喚或攻擊催化劑。品質達到 34% 時，+3 提升為 +4。']);
const spiritLoop = step('desecrate', [gold, leftBone, 'AncientCollarbone'],
  ['Cycle Spirit rolls', '循环洗精魂', '反覆洗精神'],
  ['With a prefix open, use Sinistral Necromancy and an Ancient Collarbone. Reveal at the Well of Souls. Mark poor rolls with Auric Gold to clear Desecration.', '留一前缀，开左旋死灵预兆点远古锁骨，到灵魂之井揭露。不满意就用纯皇之金标记该词清除渎灵。', '留一前綴，開左旋死靈之兆使用遠古鎖骨，到靈魂之井揭露。不理想就用燦燿金錠標記該詞清除褻瀆。'],
  ['Keep high Spirit. If full, check which prefixes can be replaced before repeating.', '高精魂就停。词满后先看可替换前缀，再决定是否重试。', '高精神就停。滿詞後先檢查可替換前綴，再決定是否重試。']);
const plusAttack = step('suffix', [crystal, attack],
  ['Trade a suffix for +3', '右旋结晶换 +3', '右旋結晶換 +3'],
  ['Use Dextral Crystallisation with a Perfect attack essence to replace a suffix with +3 to attack skills.', '用右旋结晶预兆配完美激战精髓，牺牲一条后缀换攻击技能 +3。', '用右旋結晶之兆配完美戰鬥精髓，犧牲一條後綴換攻擊技能 +3。']);
const plusAttackBow = step('suffix', [crystal, attack],
  ['Trade a suffix for +2', '右旋结晶换 +2', '右旋結晶換 +2'],
  ['Use Dextral Crystallisation with a Perfect Essence of Battle to replace a suffix with +2 to attack skills on bows.', '用右旋结晶预兆配完美激战精髓，牺牲一条后缀换弓的攻击技能 +2。', '用右旋結晶之兆配完美戰鬥精髓，犧牲一條後綴換弓的攻擊技能 +2。']);
const protectSuffix: Copy = ['Any unprotected suffix can be lost. Check the removal pool first.', '未保护的后缀都可能被吃，先检查移除池。', '未保護的後綴都可能消失，先檢查移除池。'];

// Costs describe materials for one pass. Market prices and retry counts vary.
export const POE2_CRAFT_FORMULA_RECIPES: readonly CraftFormulaRecipe[] = [
  recipe({
    id: 'amulet-starter-plus2-skills', slot: 'Amulet', baseName: 'Crimson Amulet', recommendedIlvl: 64, ilvlRange: [41, 64],
    budgetTier: 'starter', applicableArchetypes: ['all', 'caster', 'melee', 'bow_crossbow', 'minion'],
    starterRarity: 'MAGIC', starterMods: [prefix('IncreasedLife8'), suffix('GlobalSpellGemsLevel2')],
    plannerTargets: [target('S', 'GlobalIncreaseSpellSkillGemLevel'), target('P', 'IncreasedLife', 3), target('S', 'FireResistance', 4)],
    tags: ['赤红项链', '赤紅項鍊', 'resistance'],
    title: ['Budget +2 defensive amulet', '全职业低价 +2 技能防御抗性项链', '全職業平價 +2 技能防禦抗性項鍊'],
    builds: ['All classes while levelling, including casters, bows, crossbows, melee and minions.', '全职业开荒过渡，法系、弓弩、近战、召唤均可。', '全職業拓荒過渡，法術、弓弩、近戰與召喚皆適用。'],
    cost: ['1 essence + 3 Exalted Orbs + bone', '1 精髓 + 3 崇高 + 锁骨', '1 精髓 + 3 崇高 + 鎖骨'],
    summary: ['Stay at or below 64 to use cheap Gnawed Collarbones.', '卡物等 ≤64，省下高阶锁骨费用。', '卡物等 ≤64，節省高階鎖骨費用。'],
    guide: ['Buy a magic +2 for your skill family with a common Life or Mana prefix. The example uses spells.', '淘对应技能 +2 蓝底，用高权重生命或魔力占前缀。演练以法术为例。', '買對應技能 +2 魔法基底，以高權重生命或魔力占前綴。範例採用法術。'],
    steps: [
      addResistance,
      step('prefix', [exalt], ['Fill six slots', '补满六词', '補滿六詞'],
        ['Exalt to six modifiers. Identify the weakest rolls on each side.', '用崇高石补满六词，标出两侧最差的词。', '用崇高石補滿六詞，找出兩側最差的詞綴。']),
      step('desecrate', ['GnawedCollarbone', 'CurrencyPerfectEssenceDefences'], ['Roll defences', '渎灵补防御', '褻瀆補防禦'],
        ['Use a Gnawed Collarbone and reveal at the Well of Souls. Prefer Spirit or defences.', '点啃噬锁骨，在灵魂之井优先选精魂或防御。', '用啃噬鎖骨，在靈魂之井優先選精神或防禦。'],
        ['If the essence roll is lost, consider a Perfect defence essence only with a disposable prefix.', '精髓词被吃且有废前缀时，可用完美强化精髓兜底。', '精髓詞消失且有廢前綴時，可用完美強化精髓補救。']),
      step('mark', ['ConquerorsReforgeJewelleryLow'], ['Reforge weak rolls', '多词重铸', '多詞重鑄'],
        ['Mark weak rolls with Vermilion Gold and reveal together at the Reforging Bench.', '用赤红之金逐条标记废词，到重铸台一起揭露，保留好词。', '以朱紅金錠逐條標記廢詞，在重鑄台一起揭露，保留好詞。']),
    ],
    warnings: [['Stop if +2 is lost. Compare the price of another base first.', '+2 被吃就停，先比价换底。', '+2 消失就停，先比價換基底。']],
  }),
  recipe({
    id: 'amulet-endgame-plus4-spirit', slot: 'Amulet', baseName: 'Solar Amulet', recommendedIlvl: 78, ilvlRange: [75, 78],
    budgetTier: 'endgame', applicableArchetypes: ['all', 'caster', 'melee', 'minion'],
    starterRarity: 'MAGIC', starterMods: [suffix('GlobalSpellGemsLevel3')],
    plannerTargets: [spellLevels, spirit, target('S', 'IncreasedCastSpeed')],
    promoteSkillPlusOneViaBreach: true,
    tags: ['日曜项链', '日耀項鍊', '日曜項鍊'],
    title: ['+4 Spirit amulet without Light', '免光明 +4 技能精魂毕业项链', '免光明 +4 技能精神畢業項鍊'],
    builds: ['Stormweaver, Blood Mage, Chronomancer, Titan, Weapon Master and minion builds.', '风暴编织者、血法师、时空术士、泰坦、武器大师与召唤全系。', '風暴編織者、血法師、時空術士、泰坦、武器大師與召喚流派。'],
    cost: ['1 Breach essence + 34% quality + rerolls', '裂隙精髓 + 34% 品质 + 重铸费', '裂痕精髓 + 34% 品質 + 重鑄費'],
    summary: ['Roll Spirit before raising the quality cap.', '先洗精魂，再扩品质上限。', '先洗精神，再提高品質上限。'],
    guide: ['Find a magic +3 with high implicit Spirit. Match the skill tag to your build.', '找高精魂基底的 +3 蓝项链，技能标签要匹配主技能。', '找高精神基底的 +3 魔法項鍊，技能標籤要符合主技能。'],
    steps: [
      step('suffix', ['RegalOrb', 'SibilantCatalyst', catalyse, right, exalt], ['Weight the suffixes', '催化右旋补后', '催化右旋補後綴'],
        ['Regal, apply caster quality and combine Catalysing with Dextral Exaltation for cast speed. Fill remaining suffixes.', '富豪升黄，打施法品质，催化崇高配右旋崇高追施法速度，补满后缀。', '富豪升稀有，打施法品質，催化搭配右旋崇高追施放速度，補滿後綴。']),
      spiritLoop,
      step('prefix', [breach, 'OmenofSinistralCrystallisation'], ['Raise the cap', '扩品质上限', '提高品質上限'],
        ['Spend a spare prefix on Essence of Breach for +20% maximum quality. Check Spirit exposure first.', '左旋结晶配裂隙精髓，用废前换 +20% 品质上限，先检查精魂是否也会被移除。', '左旋結晶配裂痕精髓，用廢前換 +20% 品質上限，先確認精神是否也可能被移除。']),
      finishSkills,
    ],
    warnings: [['Never mark +3. Price a replacement before risking Spirit.', '别标记 +3，冒险替换精魂前先看成品价。', '別標記 +3，冒險替換精神前先看成品價。']],
  }),
  recipe({
    id: 'amulet-double-fracture-plus4-crit', slot: 'Amulet', baseName: 'Crimson Amulet', recommendedIlvl: 82, ilvlRange: [82, 82],
    budgetTier: 'midgame', applicableArchetypes: ['caster', 'melee'],
    starterRarity: 'RARE', starterMods: [prefix('IncreasedLife8'), prefix('IncreasedMana9'), suffix('GlobalSpellGemsLevel3'), suffix('ColdResist6')],
    plannerTargets: [spellLevels, target('S', 'CriticalStrikeChance'), spirit],
    promoteSkillPlusOneViaBreach: true,
    tags: ['赤红项链', '赤紅項鍊', '双分裂'],
    title: ['Double-fractured +4 crit amulet', '双破溃 +4 技能暴击项链', '雙分裂 +4 技能暴擊項鍊'],
    builds: ['Crit Stormweaver, Blood Mage, Weapon Master and Monk.', '暴击法系风暴编织者、血法师，暴击近战武器大师、武僧。', '暴擊法術風暴編織者、血法師，暴擊近戰武器大師、武僧。'],
    cost: ['1 fracture per try + Breach essence', '每次 1 破溃宝珠 + 裂隙精髓', '每次 1 破裂石 + 裂痕精髓'],
    summary: ['Protect two modifiers before rolling for crit.', '锁两词后再洗暴击率。', '鎖兩詞後再洗暴擊率。'],
    guide: ['Buy a four-mod rare with +3 spells or melee and three cheap rolls.', '淘四词黄底，+3 法术或近战，其余三词越便宜越好。', '買四詞稀有基底，+3 法術或近戰，其餘三詞越便宜越好。'],
    steps: [
      step('base', ['FracturingOrb'], ['Fracture +3', '四锁一', '四選一分裂'],
        ['Use a Fracturing Orb with exactly four eligible modifiers for a one in four chance at +3.', '恰好四条可选词时点破溃宝珠，命中 +3 的机会为四分之一。', '正好四條可選詞時使用破裂石，命中 +3 的機率為四分之一。'],
        ['On a miss, switch bases.', '没中就换底。', '沒中就換基底。']),
      step('prefix', [breach], ['Add the second fracture', '追加永久破溃', '追加永久分裂'],
        ['Essence of Breach adds a fractured +20% maximum quality prefix.', '裂隙精髓必加第二条破溃词，品质上限 +20%。', '裂痕精髓必加第二條分裂詞，品質上限 +20%。']),
      step('desecrate', ['ChaosOrb', exalt, 'PreservedCollarbone'], ['Tune the open slots', '混沌洗暴击', '混沌洗暴擊'],
        ['Chaos preserves both fractures. Stop at crit or Spirit, exalt to five mods and reveal a Preserved Collarbone.', '混沌石保留双破溃，洗出暴击率或精魂后崇高补到五词，遗存锁骨收尾。', '混沌石保留雙分裂，洗出暴擊率或精神後崇高補到五詞，完好鎖骨收尾。']),
      finishSkills,
    ],
    warnings: [['Chaos can replace every unlocked roll, including crit.', '混沌石仍可吃掉未锁的暴击词。', '混沌石仍可移除未鎖的暴擊詞。']],
  }),
  recipe({
    id: 'amulet-ilvl78-no-light-defense', slot: 'Amulet', baseName: 'Solar Amulet', recommendedIlvl: 78, ilvlRange: [75, 78],
    budgetTier: 'endgame', applicableArchetypes: ['caster', 'minion', 'es_defense'],
    starterRarity: 'MAGIC', starterMods: [prefix('IncreasedEnergyShieldPercent7'), suffix('GlobalMinionSpellSkillGemLevel3')],
    plannerTargets: [target('P', 'GlobalEnergyShieldPercent'), spirit, target('S', 'GlobalIncreaseMinionSpellSkillGemLevel', 1)],
    tags: ['日曜项链', '日耀項鍊', '日曜項鍊', 'ES'],
    title: ['High Spirit and ES without locks or Light', '无锁无光明高精魂防御项链', '免鎖免光明高精神防禦項鍊'],
    builds: ['Lich, Infernalist, Chronomancer and Stormweaver stacking Energy Shield.', '高精魂护盾流巫妖、狱火师、时空术士、风暴编织者。', '高精神能量護盾流巫妖、獄火師、時空術士、風暴編織者。'],
    cost: ['1 mark + 1 Ancient Collarbone per cycle', '每轮 1 印记 + 1 远古锁骨', '每輪 1 印記 + 1 遠古鎖骨'],
    summary: ['Keep two strong defensive prefixes and recycle weak rolls.', '保双高阶前缀，反复重铸废词。', '留雙高階前綴，反覆重鑄廢詞。'],
    guide: ['Look for high ES and +3. Stop at 78 to exclude level 79 mana regeneration and Life recoup.', '找高护盾与 +3 蓝底，卡 78 屏蔽 79 级回魔与生命补偿后缀。', '找高護盾與 +3 魔法基底，卡 78 排除 79 級回魔與生命補償後綴。'],
    steps: [
      addResistance, spiritLoop,
      step('finish', ['CurrencyPerfectEssenceDefences', gold], ['Complete the defence trio', '补全局防御', '補全域防禦'],
        ['With two strong prefixes and a disposable suffix, add global defences. Reforge any remaining marks at the bench.', '双高阶前缀成型并有废后缀时，补完美强化精髓的全局防御，再到重铸台揭露强效印记。', '雙高階前綴成形且有廢後綴時，補完美強化精髓的全域防禦，再到重鑄台揭露高階印記。']),
    ],
    warnings: [protectSuffix, ['Stop when the next cycle risks both prefixes.', '下一轮可能损失两个核心前缀时停手。', '下一輪可能損失兩個核心前綴時停手。']],
  }),
  recipe({
    id: 'ring-caster-bloodmark-exposure', slot: 'Ring', baseName: 'Sapphire Ring', recommendedIlvl: 82, ilvlRange: [82, 82],
    budgetTier: 'midgame', applicableArchetypes: ['caster'],
    starterRarity: 'MAGIC', starterMods: [suffix('ColdResist8')],
    plannerTargets: [target('S', 'ColdResistance'), target('P', 'IncreasedMana'), target('P', 'SpellDamage')],
    tags: ['蓝玉戒指', '藍玉戒指', 'exposure'],
    title: ['Rithva storm resistance ring', '风暴减抗瑞瑟瓦血瓶戒指', '風暴降抗瑞瑟瓦血瓶戒指'],
    builds: ['Elemental Stormweaver, Blood Mage and Infernalist.', '元素法师，风暴编织者、血法师、狱火师。', '元素法術流，風暴編織者、血法師、獄火師。'],
    cost: ['1 vial + catalysts + Exalted Orbs', '1 血瓶 + 催化剂 + 崇高', '1 血瓶 + 催化劑 + 崇高'],
    summary: ['Reveal the Bloodmark before investing in prefixes.', '先验血瓶再投入前缀。', '先看血印結果再投資前綴。'],
    guide: ['Buy a magic cold resistance ring with an open prefix.', '买高冰抗蓝戒，前缀留空。', '買高冰抗魔法戒指，前綴留空。'],
    steps: [
      addResistance, fillSuffixes,
      step('mark', ['ConquerorsReforgeMaraketh'], ['Check the storm roll', '重铸验货', '重鑄驗貨'],
        ['Apply a Bloodvial of Rithva to the weakest suffix. Reforge for reduced elemental resistances in your storms.', '瑞瑟瓦血瓶标记最差后缀，重铸台找风暴内敌人元素抗性降低。', '瑞瑟瓦的血瓶標記最差後綴，重鑄台找風暴內敵人元素抗性降低。'],
        ['Keep resistance reduction. Consider selling skill speed.', '减抗留用，技能速度可出售回本。', '降抗留用，技能速度可出售回本。']),
      step('prefix', ['NeuralCatalyst', 'SibilantCatalyst', catalyse, exalt], ['Weight mana or spells', '满催化冲魔力或法伤', '滿催化拚魔力或法傷'],
        ['Max mana or caster quality before Catalysing Exaltation. Cast speed needs a free suffix.', '打满魔力或施法品质再点催化崇高。追施法速度需留后缀。', '打滿魔力或施法品質再點催化崇高。追施放速度需留後綴。']),
    ],
    warnings: [['Check that your skill creates a storm before buying.', '买底前确认主技能能制造风暴。', '買基底前確認主技能能製造風暴。']],
  }),
  recipe({
    id: 'ring-attack-quad-res-flat', slot: 'Ring', baseName: 'Prismatic Ring', recommendedIlvl: 82, ilvlRange: [82, 82],
    budgetTier: 'midgame', applicableArchetypes: ['bow_crossbow', 'melee'],
    starterRarity: 'MAGIC', starterMods: [prefix('AddedPhysicalDamage9'), suffix('ColdResist8')],
    plannerTargets: [target('P', 'PhysicalDamage'), target('P', 'FireDamage'), target('S', 'ColdResistance')],
    tags: ['三相戒指', 'flat damage'],
    title: ['Four-resistance flat damage ring', '四抗多点伤三相攻击戒指', '四抗多點傷三相攻擊戒指'],
    builds: ['Deadeye archers, Mercenary crossbows, Warriors and Monks.', '锐眼弓手、雇佣兵战弩、战士与武僧攻击系。', '銳眼弓手、傭兵弩、戰士與武僧攻擊流。'],
    cost: ['1 bone + 1 boss omen + 2 exalts', '1 锁骨 + 1 首领预兆 + 2 崇高', '1 鎖骨 + 1 首領之兆 + 2 崇高'],
    summary: ['Count the implicit as one resistance roll.', '基底抗性算一条，再补三条抗性。', '固定抗性算一條，再補三條抗性。'],
    guide: ['Start with one strong flat attack prefix and one resistance suffix.', '淘一前一后蓝戒，高攻击点伤搭配单抗。', '買一前一後魔法戒指，高攻擊點傷配單抗。'],
    steps: [
      addResistance,
      step('desecrate', [rightBone, 'PreservedCollarbone', 'OmenoftheSovereign', liege, 'OmenoftheBlackblooded'],
        ['Choose one boss', '选单个首领池', '選單一首領池'],
        ['Use Dextral Necromancy with a Collarbone. Pick one of Ulaman, Amanamu or Kurgal for the missing resistance. Skip Echoes.', '右旋死灵配锁骨，按缺抗在乌拉曼、领主、黑血中三选一，省去回响。', '右旋死靈配鎖骨，依缺抗從烏拉曼、諸侯、黑血者三選一，省下回響。']),
      step('prefix', ['ReaverCatalyst', catalyse, exalt, perfect], ['Stack attack damage', '追多条点伤', '追多條點傷'],
        ['Use attack quality and a cheap Catalysing Exaltation. Save a Perfect Exalted Orb for the last prefix.', '攻击品质配普通催化崇高，最后一前再用完美崇高追点伤。', '攻擊品質配普通催化崇高，最後一前再用完美崇高追點傷。']),
    ],
    warnings: [['Skip the Perfect Orb if the first added prefix misses.', '第一条补出的前缀差就省下完美崇高。', '第一條補出的前綴差就省下完美崇高。']],
  }),
  recipe({
    id: 'ring-breach-60q-ward-alloy', slot: 'Ring', baseName: 'Breach Ring', recommendedIlvl: 82, ilvlRange: [82, 82],
    budgetTier: 'endgame', applicableArchetypes: ['all', 'es_defense', 'minion'],
    starterRarity: 'RARE', starterMods: [prefix('IncreasedMana9'), suffix('ColdResist8'), suffix('FireResist7')],
    plannerTargets: [target('S', 'ColdResistance'), target('S', 'FireResistance'),
      { side: 'P', group: 'LocalMaximumQuality', maxTierRank: 1, sourcePool: 'essence' }],
    tags: ['裂隙戒指', '裂痕戒指', 'Verisium'],
    title: ['60% quality Breach utility ring', '60% 品质上限裂隙合金功能戒', '60% 品質上限裂痕合金功能戒'],
    builds: ['ES casters, summoners and any build short on resistance slots.', '护盾法系、召唤全系与终局抗性压缩配装。', '護盾法術、召喚流派與終局集中補抗配裝。'],
    cost: ['1 Breach essence + up to 60% quality', '1 裂隙精髓 + 至多 60% 品质', '1 裂痕精髓 + 至多 60% 品質'],
    summary: ['Choose a catalyst or Runic Ward route to suit your build.', '按缺口选择催化或符文结界路线。', '依缺口選擇催化或符文結界路線。'],
    guide: ['Buy a +20% maximum quality implicit with two resistances and a replaceable prefix.', '选品质上限 +20% 的裂隙戒，双抗配可牺牲前缀。', '選品質上限 +20% 的裂痕戒指，雙抗配可犧牲前綴。'],
    steps: [
      step('prefix', [breach, 'OmenofSinistralCrystallisation'], ['Reach a 60% cap', '叠到 60% 上限', '疊到 60% 上限'],
        ['Replace the lone prefix with Essence of Breach. Base 20%, implicit 20% and essence 20% stack.', '左旋结晶配裂隙精髓替换唯一前缀。基础、基底、精髓各给 20%。', '左旋結晶配裂痕精髓替換唯一前綴。基礎、基底、精髓各給 20%。']),
      step('finish', ['CurrencyJewelQualityMinion', 'CurrencyJewelQualityCold', catalyse, exalt], ['Match catalyst tags', '对准催化标签', '對準催化標籤'],
        ['Use refined cold or minion catalysts. At 60%, matching weights multiply by seven for Catalysing Exaltation.', '精炼冰霜或召唤催化剂打到 60%，催化崇高的匹配权重为 7 倍。', '精煉冰冷或召喚催化劑打到 60%，催化崇高的對應權重為 7 倍。']),
      step('prefix', ['alloy:AlloyMaximumRunicWard1'], ['Ward alternative', '结界备选', '結界備選'],
        ['For Runic Ward, reserve a crafted slot for Verisium alloy instead of the essence.', '想补符文结界就改走维里西姆合金，把精髓占用的工艺位留给合金。', '想補符文結界就改用維里西姆合金，把精髓占用的工藝位留給合金。']),
    ],
    warnings: [['Check the crafted limit before buying alloy. Sevenfold weight still allows misses.', '买合金前检查工艺上限，七倍权重仍可能落空。', '買合金前檢查工藝上限，七倍權重仍可能落空。']],
  }),
  recipe({
    id: 'weapon-2hsword-phys-starter', slot: 'Weapon', baseName: 'Broad Greatsword', recommendedIlvl: 80, ilvlRange: [75, 80],
    budgetTier: 'midgame', applicableArchetypes: ['melee'],
    starterRarity: 'MAGIC', starterMods: [prefix('LocalIncreasedPhysicalDamagePercent7'), suffix('LocalCriticalMultiplier5')],
    plannerTargets: [phys, target('P', 'LocalPhysicalDamage'), target('P', 'LocalIncreasedPhysicalDamagePercentAndAccuracyRating')],
    tags: ['阔刃巨剑', '闊刃巨劍'],
    title: ['650–700 DPS physical greatsword', '650–700 DPS 物理大伤双手巨剑', '650–700 DPS 高物傷雙手巨劍'],
    builds: ['Physical Warrior, Titan, Warbringer and Duelist.', '战士、泰坦、战争使者、决斗者物理巨剑流。', '戰士、泰坦、戰爭使者、決鬥者物理巨劍流。'],
    cost: ['Perfect Regal + vial + Jawbone', '完美富豪 + 血瓶 + 颚骨', '完美富豪 + 血瓶 + 顎骨'],
    summary: ['Combine flat, percentage and hybrid physical damage.', '叠物理点伤、物理百分比与复合物理。', '疊物理點傷、物理百分比與複合物理。'],
    guide: ['Buy T2 increased physical damage with a spare suffix or use Perfect Transmutations on normal swords.', '买 T2 以上物理百分比配废后缀的蓝剑，或用完美蜕变筛白剑。', '買 T2 以上物理百分比配廢後綴的魔法劍，或用完美蛻變篩白劍。'],
    steps: [
      step('mark', ['PerfectOrbofTransmutation', komaki], ['Reserve a suffix', '血瓶锁后', '血瓶鎖後綴'],
        ['Once the magic base is ready, mark the suffix with a Bloodvial of Komaki. Delay the reveal.', '蓝底成型后用科马基血瓶标记后缀，暂不揭露。', '魔法基底備妥後用科馬凱的血瓶標記後綴，暫不揭露。']),
      step('base', ['PerfectRegalOrb', right, exalt], ['Read the Regal roll', '完美富豪分流', '完美富豪分流'],
        ['Use a Perfect Regal. On flat physical, fill the suffixes with Dextral Exaltation.', '点完美富豪，出物理点伤就右旋崇高满后。', '點完美富豪，出物理點傷就右旋崇高補滿後綴。'],
        ['On a useful suffix, keep a prefix open for flat damage. Recycle a weak prefix.', '出好后缀就留前缀补点伤，出废前则回炉。', '出好後綴就留前綴補點傷，出廢前則回爐。']),
      plusAttack,
      step('desecrate', ['PreservedJawbone'], ['Find hybrid physical', '揭露物理复合', '揭露複合物理'],
        ['With full suffixes, use a Preserved Jawbone for hybrid physical. Reveal the Bloodmark last.', '满后点遗存颚骨找物理复合，最后重铸血瓶。', '滿後用完好顎骨找複合物理，最後重鑄血瓶。']),
    ],
    warnings: [protectSuffix],
  }),
  recipe({
    id: 'weapon-2hsword-800dps-dual-craft', slot: 'Weapon', baseName: 'Claymore', recommendedIlvl: 80, ilvlRange: [75, 80],
    budgetTier: 'endgame', applicableArchetypes: ['melee'],
    starterRarity: 'MAGIC', starterMods: [suffix('LocalIncreasedAttackSpeed8')], starterSockets: 1,
    plannerTargets: [speed, phys, target('P', 'LocalPhysicalDamage', 3)],
    tags: ['双刃砍刀', '雙手大劍', '雙刃砍刀', 'Astrid'],
    title: ['800+ DPS dual-craft greatsword', '800+ DPS 攻速双工艺巨剑', '800+ DPS 攻速雙工藝巨劍'],
    builds: ['Endgame two-handed Warrior, Duelist or Titan.', '战士、决斗者、泰坦终局物理双手剑。', '戰士、決鬥者、泰坦終局物理雙手劍。'],
    cost: ['Astrid rune + 2 essences + Ancient Jawbone', '创造符文 + 2 精髓 + 远古颚骨', '創造符文 + 2 精髓 + 遠古顎骨'],
    summary: ['Stay below 81 to avoid the top elemental tiers.', '卡 75–80 屏蔽 81 级元素点伤。', '卡 75–80 排除 81 級元素點傷。'],
    guide: ['Buy a fast magic sword with a socket. Mark only an expendable speed roll.', '找有孔攻速蓝剑。只标记能接受重洗的攻速词。', '找有洞攻速魔法劍。只標記能接受重洗的攻速詞。'],
    steps: [
      step('mark', [iron, 'OrbofAnnulment', 'PerfectOrbofAugmentation'], ['Cycle prefixes', '循环筛物理', '反覆篩物理'],
        ['Sanguine Iron reserves the suffix but rerolls it on reveal. Annul bad prefixes and use Perfect Augmentation for T2 physical.', '血色之铁锁后缀位，揭露会重洗攻速。剥离废前，完美增幅追 T2 以上物理百分比。', '緋紅鐵錠鎖後綴位，揭露會重洗攻速。剝離廢前，完美增幅追 T2 以上物理百分比。']),
      step('prefix', ['CurrencyGreaterEssencePhysical', leftBone, 'AncientJawbone'], ['Build physical damage', '堆物理前缀', '堆物理前綴'],
        ['Upgrade with a Greater physical essence, then roll hybrid physical with a Sinistral Ancient Jawbone.', '强效磨砺精髓升黄补点伤，左旋远古颚骨追物理复合。', '高階磨礪精髓升稀有補點傷，左旋遠古顎骨追複合物理。']),
      step('finish', ['ArtificersOrb', right, exalt], ['Unlock the second craft', '开启第二工艺位', '開啟第二工藝位'],
        ["Socket Astrid's Creativity and add a disposable suffix before the second craft.", '插阿斯特丽德的创造，再右旋崇高垫一条废后缀。', '插入阿斯特麗德的創造，再右旋崇高墊一條廢後綴。'],
        ["Serle's Triumph adds a suffix slot and Thrud's Might unlocks Destruction modifiers. Neither grants a second craft.", '瑟尔的凯旋增加后缀位，斯鲁德的神力解锁毁灭词缀。两者都不能增加工艺位。', '瑟爾的凱旋增加後綴位，斯魯德的神力解鎖毀滅詞綴。兩者都無法增加工藝位。']),
      plusAttack,
    ],
    warnings: [protectSuffix],
  }),
  recipe({
    id: 'weapon-crossbow-aldur-fire', slot: 'Weapon', baseName: 'Bombard Crossbow', recommendedIlvl: 82, ilvlRange: [82, 82],
    budgetTier: 'starter', applicableArchetypes: ['bow_crossbow'],
    starterRarity: 'RARE', starterSockets: 1, starterMods: [prefix('LocalAddedColdDamageTwoHand10'), prefix('WeaponElementalDamageOnTwohandWeapon6'), prefix('LocalAddedPhysicalDamageTwoHand3'), suffix('LocalCriticalMultiplier5')],
    plannerTargets: [target('P', 'LocalFireDamage'), target('P', 'IncreasedWeaponElementalDamagePercent'), target('S', 'LocalCriticalStrikeMultiplier')],
    tags: ['轰炸战弩', '轟擊十字弓', '轟炸戰弩', 'Aldur'],
    title: ['Aldur fire crossbow', '奥杜尔冰转火战弩', '奧杜爾冰轉火弩'],
    builds: ['Fire and ignite Mercenary, Witchhunter and Tactician.', '雇佣兵、猎魔人、战术家火焰与燃烧战弩流。', '傭兵、巫獵者、戰術家火焰與點燃弩流。'],
    cost: ['1 iron + 1 essence + Passion of Aldur', '1 铁 + 1 精髓 + 奥杜尔之热情', '1 鐵錠 + 1 精髓 + 奧杜爾之熱情'],
    summary: ['Keep the elemental damage bonus and convert T1 added cold damage to fire.', '保留攻击元素伤害加成，将 T1 冰霜点伤转为火焰点伤。', '保留攻擊元素傷害加成，將 T1 冰冷點傷轉為火焰點傷。'],
    guide: ['Start with T1 added cold damage, increased elemental damage with attacks, a weak physical prefix, critical damage bonus and an open socket.', '选带 T1 冰霜点伤、攻击技能元素伤害提高和低阶物理前缀的战弩，另需暴击伤害加成和一个空插槽。', '選有 T1 冰冷點傷、增加攻擊元素傷害和低階物理前綴的弩，另需暴擊傷害加成和一個空插槽。'],
    steps: [
      step('mark', [iron], ['Reforge the weak physical prefix', '重铸低阶物理前缀', '重鑄低階物理前綴'],
        ['Use a Greater Forgemark on the physical prefix. If you roll added fire or lightning damage, stop to avoid blocking the cold conversion.', '用血色之铁给物理前缀打强效熔炉印记。若重铸出火焰或闪电点伤就停手，以免影响冰转火。', '用緋紅鐵錠給物理前綴打高階熔爐印記。若重鑄出火焰或閃電點傷就停手，以免影響冰轉火。']),
      step('suffix', [exalt, attack], ['Add +3 to all attack skills', '所有攻击技能等级 +3', '全部攻擊技能等級 +3'],
        ['Fill all three suffixes with Exalted Orbs. Use Perfect Essence of Battle to replace a random suffix with +3 to all attack skills.', '用崇高石补满三条后缀，再用完美激战精髓随机替换一条后缀，获得所有攻击技能等级 +3。', '用崇高石補滿三條後綴，再用完美戰鬥精髓隨機替換一條後綴，獲得全部攻擊技能等級 +3。']),
      step('finish', [], ['Socket Passion of Aldur', '镶嵌奥杜尔之热情', '鑲嵌奧杜爾之熱情'],
        ['Check that there is no added fire damage prefix. Socket Passion of Aldur to convert T1 added cold damage to T1 added fire damage.', '确认没有火焰点伤前缀后，镶嵌奥杜尔之热情，将 T1 冰霜点伤转为 T1 火焰点伤。', '確認沒有火焰點傷前綴後，鑲嵌奧杜爾之熱情，將 T1 冰冷點傷轉為 T1 火焰點傷。']),
    ],
    warnings: [['Passion of Aldur cannot be removed.', '奥杜尔之热情不可拆卸。', '奧杜爾之熱情無法移除。']],
  }),
  recipe({
    id: 'weapon-bow-poison-fire-endgame', slot: 'Weapon', baseName: 'Warmonger Bow', recommendedIlvl: 82, ilvlRange: [82, 82],
    budgetTier: 'endgame', applicableArchetypes: ['bow_crossbow'],
    starterRarity: 'NORMAL', starterMods: [],
    plannerTargets: [phys, target('P', 'LocalPhysicalDamage'), speed],
    tags: ['寻战之弓', '狂戰者之弓', '尋戰之弓', 'poison'],
    title: ['Two salvage routes for a Warmonger Bow', '低成本两手翻盘寻战之弓', '低成本雙路補救狂戰者之弓'],
    builds: ['Deadeye and Pathfinder using poison, fire poison or physical elemental bows.', '锐眼、追猎者的毒弓、火毒弓与物理元素弓。', '銳眼、追獵者的毒弓、火毒弓與物理元素弓。'],
    cost: ['1 essence + 1 Jawbone + reforge marks', '1 精髓 + 1 颚骨 + 重铸印记', '1 精髓 + 1 顎骨 + 重鑄印記'],
    summary: ['Keep the physical base and reforge weak rolls together.', '保物理底，一次重铸多条废词。', '保物理基底，一次重鑄多條廢詞。'],
    guide: ['Buy normal level 82 bows in small batches. Keep high physical prefixes.', '小批买 82 白弓，筛高物理前缀。', '小批買 82 白弓，篩高物理前綴。'],
    steps: [
      step('base', ['PerfectOrbofTransmutation', 'OrbofAugmentation', 'RegalOrb'], ['Screen the bases', '筛底升黄', '篩選基底升稀有'],
        ['Transmute for physical damage, augment a suffix and Regal. Accept +2 skills on a budget.', '蜕变出物理，增幅补后再富豪。预算紧可留 +2 技能。', '蛻變出物理，增幅補後再富豪。預算緊可留 +2 技能。']),
      plusAttackBow,
      step('desecrate', [rightBone, liege, 'AncientJawbone'], ['Reveal attack speed', '揭露攻速', '揭露攻速'],
        ['Combine Dextral Necromancy and the Liege. With at most three eligible Amanamu suffix families, take attack speed at the Well.', '右旋死灵配领主点颚骨。阿曼纳姆可选后缀组不超过三组且含攻速时，灵魂之井三选一必见攻速。', '右旋死靈配諸侯用顎骨。阿曼納姆可選後綴組不超過三組且含攻速時，靈魂之井三選一必見攻速。']),
      step('finish', ['OmenofGreaterExaltation', perfect, 'ConquerorsReforgeWeaponHigh', iron], ['Salvage weak hits', '双路翻盘', '雙路補救'],
        ['Use Greater Exaltation with a Perfect Exalted Orb. Mark poor hits together for the bench.', '强效崇高预兆配完美崇高石，废词一起标记上重铸台。', '強效崇高之兆配完美崇高石，廢詞一起標記上重鑄台。'],
        ['Use Sovereign Iron for a strong base or Sanguine Iron for a budget retry.', '好底用君王之铁，低价补救用血色之铁。', '好基底用君王鐵錠，平價補救用緋紅鐵錠。']),
    ],
    warnings: [protectSuffix],
  }),
  recipe({
    id: 'weapon-wand-3prefix-guaranteed', slot: 'Weapon', baseName: 'Attuned Wand', recommendedIlvl: 82, ilvlRange: [82, 82],
    budgetTier: 'starter', applicableArchetypes: ['caster'],
    starterRarity: 'MAGIC', starterMods: [prefix('GlobalLightningSpellGemsLevelWeaponPrefix4'), suffix('IncreasedCastSpeed6')],
    plannerTargets: [target('P', 'GlobalIncreaseLightningSpellSkillGemLevelWeapon', 1), target('P', 'WandMoreSpellDamage', 3), target('S', 'IncreasedCastSpeed')],
    tags: ['调谐法杖', '調和法杖', '調諧法杖'],
    title: ['Guaranteed three-prefix levelling wand', '必成三前缀过渡法杖', '必成三前綴過渡法杖'],
    builds: ['Early Witch, Infernalist, Stormweaver and Blood Mage.', '女巫、狱火师、风暴编织者、血法师开荒中期。', '女巫、獄火師、風暴編織者、血法師拓荒中期。'],
    cost: ['1 essence + 2 exalts + Jawbone', '1 精髓 + 2 崇高 + 颚骨', '1 精髓 + 2 崇高 + 顎骨'],
    summary: ['Force the Jawbone into the last prefix.', '满后锁定最后一个前缀。', '滿後鎖定最後一個前綴。'],
    guide: ['Shop for +4 to the right element and cast speed. This example uses lightning.', '找对应元素 +4 配施法速度的蓝杖，以闪电为例。', '找對應元素 +4 配施放速度的魔法杖，範例採用閃電。'],
    steps: [
      step('prefix', ['CurrencyGreaterEssenceCaster'], ['Add spell damage', '精髓补法伤', '精髓補法傷'],
        ['Upgrade with a Greater caster essence to occupy the spell damage group.', '强效巫术精髓升黄，占住法伤组。', '高階巫術精髓升稀有，占住法傷組。']),
      step('suffix', [right, 'OmenofGreaterExaltation', exalt], ['Fill both openings', '补满三后', '補滿三後'],
        ['Combine Greater and Dextral Exaltation to add two suffixes.', '强效与右旋崇高预兆一起开，一次补两个后缀。', '強效與右旋崇高之兆一起開，一次補兩個後綴。']),
      step('desecrate', [liege, 'PreservedJawbone'], ['Take elemental damage', '锁元素伤', '鎖元素傷'],
        ['Use an Amanamu Jawbone reveal. After group exclusions, three or fewer available prefixes guarantee the elemental option if eligible.', '领主预兆配深渊颚骨。同组互斥后，阿曼纳姆前缀池含元素伤且至多三组时，揭露必出元素伤选项。', '諸侯之兆配深淵顎骨。同組互斥後，阿曼納姆前綴池含元素傷且至多三組時，揭露必出元素傷選項。']),
      step('mark', [komaki, iron], ['Clean up suffixes', '重铸收尾', '重鑄收尾'],
        ['Reforge a weak suffix with Komaki or Sanguine Iron.', '废后缀用科马基血瓶或血色之铁重铸。', '廢後綴用科馬凱的血瓶或緋紅鐵錠重鑄。']),
    ],
    warnings: [['Confirm two prefixes and three suffixes before using the bone.', '点颚骨前确认两前三后。', '使用顎骨前確認兩前三後。']],
  }),
  recipe({
    id: 'weapon-staff-mana-block-endgame', slot: 'Weapon', baseName: 'Chiming Staff', recommendedIlvl: 82, ilvlRange: [82, 82],
    budgetTier: 'endgame', applicableArchetypes: ['caster'],
    starterRarity: 'RARE', starterMods: [{ ...prefix('GlobalSpellGemsLevelTwoHandWeaponPrefix4'), isFractured: true }, prefix('IncreasedManaTwoHandWeapon8_'), suffix('IncreasedCastSpeedTwoHand6')],
    plannerTargets: [target('P', 'GlobalIncreaseSpellSkillGemLevelWeapon', 1), target('P', 'StaffMoreSpellDamage'), target('S', 'IncreasedCastSpeed')],
    tags: ['鸣谐长杖', '鳴響長杖', '鳴諧長杖', 'alloy'],
    title: ['Endgame mana-blocking alloy staff', '魔力锁池合金毕业长杖', '魔力鎖池合金畢業長杖'],
    builds: ['Elemental staff casters, Blood Mage and Stormweaver.', '元素法师、血法师、风暴编织者毕业长杖流。', '元素法術、血法師、風暴編織者畢業長杖流。'],
    cost: ['Fractured base + alloy + Light', '破溃底 + 合金 + 光明', '分裂基底 + 合金 + 光明'],
    summary: ['Protect spell levels before narrowing the prefix pool.', '先保技能等级，再压缩前缀池。', '先保技能等級，再縮小前綴池。'],
    guide: ['Buy fractured +4 to all spells or fracture it yourself. Leave a single expendable prefix.', '买破溃 +4 全法底，或用破溃宝珠自锁。只垫一条废前。', '買分裂 +4 全法基底，或用破裂石自行鎖定。只墊一條廢前。'],
    steps: [
      step('prefix', ['FracturingOrb', 'OmenofSinistralCrystallisation', 'alloy:AlloyCastSpeedDamageAsExtraColdHybrid1'], ['Protect +4', '锁 +4 上合金', '鎖 +4 上合金'],
        ['With +4 fractured and one removable prefix, use Sinistral Crystallisation for the cast speed alloy. Leave a suffix open.', '确认 +4 已破溃且只有废前可移除，留后缀，左旋结晶上超凡施法速度合金。', '確認 +4 已分裂且只有廢前可移除，留後綴，左旋結晶上超凡施放速度合金。']),
      step('desecrate', [leftBone, 'AncientJawbone'], ['Check the mana group', '检查魔力占位', '檢查魔力占位'],
        ['Look for maximum Mana on a Desecrated prefix to block the heavy mana group.', '左旋远古颚骨找最大魔力渎灵前缀，屏蔽高权重魔力组。', '左旋遠古顎骨找最大魔力褻瀆前綴，排除高權重魔力組。'],
        ['If absent, use a normal mana prefix or skip blocking. Damage per mana is a different group.', '池中没有就用普通魔力前缀或跳过。每百点魔力法伤属于另一组。', '池中沒有就用普通魔力前綴或略過。每百點魔力法傷屬於另一組。']),
      step('finish', [perfect, 'OmenofLight', 'OrbofAnnulment', liege, 'AncientJawbone'], ['Roll both spell prefixes', '追双高阶法伤', '追雙高階法傷'],
        ['Exalt for spell damage. Remove only Desecrated mana with Light and Annulment, then use the Liege and an Ancient Jawbone for a second damage prefix.', '完美崇高追法伤。仅对渎灵魔力用光明剥离，再用诸侯预兆配远古颚骨追第二条法伤。', '完美崇高追法傷。僅對褻瀆魔力用光明剝離，再用諸侯之兆配遠古顎骨追第二條法傷。']),
    ],
    warnings: [['Light cannot target ordinary mana. Never annul it blindly.', '光明不能定向剥普通魔力，切勿盲剥。', '光明無法指定普通魔力，切勿盲剝。']],
  }),
  recipe({
    id: 'weapon-sceptre-ilvl35-minion', slot: 'Weapon', baseName: 'Shrine Sceptre', recommendedIlvl: 35, ilvlRange: [26, 35],
    budgetTier: 'starter', applicableArchetypes: ['minion'],
    starterRarity: 'MAGIC', starterMods: [prefix('GlobalMinionSpellSkillGemLevelWeaponPrefix2')],
    plannerTargets: [target('P', 'GlobalIncreaseMinionSpellSkillGemLevelWeapon', 2), target('P', 'AlliesInPresenceAllDamage', 5)],
    tags: ['圣地权杖', '神殿權杖', '聖地權杖'],
    title: ['Low-level +3 minion sceptre', '低物等必升 +3 召唤圣地权杖', '低物等必升 +3 召喚神殿權杖'],
    builds: ['All summoners including Witch, Lich and Infernalist.', '女巫、巫妖、狱火师与召唤全系。', '女巫、巫妖、獄火師與召喚流派。'],
    cost: ['1 Copper + 1 essence + Gnawed Jawbone', '赤红之铜 + 精髓 + 啃噬颚骨', '腥紅銅錠 + 精髓 + 啃噬顎骨'],
    summary: ['Start at +2 and use an upgrading mark to cross the level limit.', '从 +2 起手，用升级印记跨物等。', '從 +2 起手，用升級印記跨物等。'],
    guide: ['Look for unfractured +2 minion skills on a magic sceptre at item level 35 or less.', '找物等 ≤35、未破溃的 +2 召唤蓝权杖。', '找物等 ≤35、未分裂的 +2 召喚魔法權杖。'],
    steps: [
      step('mark', ['ConquerorsReforgeWeaponModTier'], ['Lock +3', '锁定 +3', '鎖定 +3'],
        ['Mark +2 with Crimson Copper. Reforge at the bench for a one-tier upgrade to +3.', '赤红之铜标记 +2，重铸台跨物等必升一阶并锁定 +3。', '腥紅銅錠標記 +2，重鑄台跨物等必升一階並鎖定 +3。']),
      step('prefix', ['CurrencyGreaterEssenceAlly'], ['Boost nearby allies', '补友军伤害', '補友方傷害'],
        ['Use a Greater ally essence to upgrade to rare with damage for nearby allies.', '强效统御精髓升黄，补身边友军伤害。', '高階統御精髓升稀有，補周圍友方傷害。']),
      step('desecrate', ['GnawedJawbone'], ['Reveal a bonus', '颚骨收尾', '顎骨收尾'],
        ['Use a Gnawed Jawbone and choose a useful aura or ally modifier at the Well.', '啃噬颚骨渎灵，灵魂之井优先选光环或友军词。', '啃噬顎骨褻瀆，靈魂之井優先選光環或友方詞。']),
    ],
    warnings: [['Above 35 the upgrading mark is unavailable.', '超过 35 不能用赤红之铜。', '超過 35 無法使用腥紅銅錠。']],
  }),
  recipe({
    id: 'boots-es-35ms-bloodmark', slot: 'Boots', baseName: 'Luxurious Slippers', recommendedIlvl: 72, ilvlRange: [72, 82],
    budgetTier: 'midgame', applicableArchetypes: ['all', 'es_defense', 'caster', 'minion'],
    starterRarity: 'RARE', starterMods: [prefix('LocalIncreasedEnergyShield7'), prefix('LocalIncreasedEnergyShieldPercent7_'), suffix('ColdResist7')],
    plannerTargets: [target('P', 'LocalEnergyShield', 1), target('P', 'LocalEnergyShieldPercent', 1), target('P', 'MovementVelocity')],
    tags: ['奢华便鞋', '奢華便鞋', 'ES', '35ms'],
    title: ['Double T1 ES boots with 30/35% speed and immunity', '双 T1 护盾 30/35 移速冰缓或冻结免疫鞋', '雙 T1 護盾 30/35 移速冰緩或冰凍免疫鞋'],
    builds: ['ES casters, summoners, Deadeye and Monk.', '护盾法系、召唤、锐眼、武僧。', '能量護盾法術、召喚、銳眼、武僧。'],
    cost: ['1 Rib + 1 essence + Eldra vial', '1 肋骨 + 1 精髓 + 艾德拉血瓶', '1 肋骨 + 1 精髓 + 艾爾德拉血瓶'],
    summary: ['Use 72 for 30% movement speed or 82 for a natural 35% roll.', '卡 72 做 30 移速，82 可冲自然 35。', '卡 72 做 30 跑速，82 可拚自然 35。'],
    guide: ['Find flat and percentage T1 ES with one open prefix. Check item level separately from equip level.', '淘双 T1 纯盾鞋，留一前缀。区分装备需求与物等，确认市场有对应底材。', '買雙 T1 純護盾鞋，留一前綴。分清裝備需求與物等，確認市場有對應基底。'],
    steps: [
      step('desecrate', [rightBone, 'PreservedRib'], ['Prepare a spare suffix', '右旋肋骨挡刀', '右旋肋骨墊詞'],
        ['Force the Rib to a suffix and reveal a disposable roll.', '右旋死灵配肋骨，揭露一条可牺牲的渎灵后缀。', '右旋死靈配肋骨，揭露一條可犧牲的褻瀆後綴。']),
      step('prefix', [crystal, 'CurrencyCorruptedEssenceHysteria'], ['Add movement speed', '补移速', '補跑速'],
        ['Use Dextral Crystallisation and Essence of Hysteria for 30%. For 35%, roll naturally at 82 instead.', '右旋结晶配浮夸精髓上 30 移速。要 35 就改用 82 底自然洗。', '右旋結晶配狂妄精髓上 30 跑速。要 35 就改用 82 基底自然洗。']),
      step('mark', ['ConquerorsReforgeEzomyte'], ['Choose an immunity', '血瓶选免疫', '血瓶選免疫'],
        ['Mark a weak suffix with Eldra. Look for chill immunity, freeze prevention or Decompose.', '艾德拉血瓶标记废后，重铸台三选一找免疫冰缓、无法被冻结或降解。', '艾爾德拉的血瓶標記廢後，重鑄台三選一找免疫冰緩、無法被冰凍或分解。'],
        ['If the Desecrated roll survived, marking it clears Desecration before the Bloodmark reveal.', '渎灵词还在就用未揭露血瓶印记覆盖，先清渎灵再补救。', '褻瀆詞仍在就用未揭露血印覆蓋，先清褻瀆再補救。']),
    ],
    warnings: [protectSuffix],
  }),
  recipe({
    id: 'helmet-ilvl35-minion-upgrade', slot: 'Helmet', baseName: 'Feathered Tiara', recommendedIlvl: 35, ilvlRange: [33, 35],
    budgetTier: 'starter', applicableArchetypes: ['minion'],
    starterRarity: 'MAGIC', starterMods: [suffix('GlobalMinionSpellSkillGemLevel1')],
    plannerTargets: [target('S', 'GlobalIncreaseMinionSpellSkillGemLevel', 1), target('S', 'FireResistance', 6)],
    tags: ['羽饰冠冕', '羽毛頭冠', '羽飾冠冕', 'Spirit'],
    title: ['+2 minion Spirit helmet with a +4 stretch goal', '低物等 +2/+4 召唤精魂头盔', '低物等 +2/+4 召喚精神頭盔'],
    builds: ['Levelling Witch, Lich, Infernalist and other summoners.', '女巫、巫妖、狱火师与召唤全系开荒进阶。', '女巫、巫妖、獄火師與召喚流派拓荒進階。'],
    cost: ['1 essence + 4 exalts + Leather', '1 精髓 + 4 崇高 + 赤红之革', '1 精髓 + 4 崇高 + 腥紅皮革'],
    summary: ['Secure +2 first. Reserve corruption for a spare helmet.', '先保 +2，有备用头再瓦。', '先保 +2，有備用頭再瓦。'],
    guide: ['Check for an unfractured +1 minion magic helmet at item level 35 or lower. Verify availability before buying materials.', '找物等 ≤35 未破溃的 +1 召唤蓝头，先确认有货再买材料。', '找物等 ≤35 未分裂的 +1 召喚魔法頭盔，先確認有貨再買材料。'],
    steps: [
      addResistance,
      step('mark', [exalt, 'ConquerorsReforgeArmourModTier'], ['Upgrade +1 to +2', '跨物等升 +2', '跨物等升 +2'],
        ['Exalt to full, mark +1 with Crimson Leather and lock +2 at the Reforging Bench.', '崇高补满，赤红之革标记 +1 召唤，重铸台跨物等锁定 +2。', '崇高補滿，腥紅皮革標記 +1 召喚，重鑄台跨物等鎖定 +2。']),
      step('finish', ['ArtificersOrb', 'CurrencyCorrupt'], ['Optional corruption', '进阶腐化', '進階汙染'],
        ['Socket before using a Vaal Orb for a chance at another +1. Reaching +4 requires a separate additional level.', '先打孔，再用瓦尔宝珠冲腐化 +1。要到 +4 还需额外一级来源。', '先打洞，再用瓦爾寶珠拚汙染 +1。要到 +4 還需額外一級來源。']),
    ],
    warnings: [['Corruption can ruin the helmet. Keep your only +2 intact.', '腐化可能毁装，唯一的 +2 头别瓦。', '汙染可能毀裝，唯一的 +2 頭別瓦。']],
  }),
  recipe({
    id: 'body-es-cold', slot: 'BodyArmour', baseName: 'Vile Robe', recommendedIlvl: 82, ilvlRange: [82, 100],
    budgetTier: 'midgame', applicableArchetypes: ['es_defense', 'caster'],
    starterRarity: 'MAGIC', starterMods: [prefix('LocalIncreasedEnergyShield11'), suffix('ColdResist8')],
    plannerTargets: [target('P', 'LocalEnergyShield', 1), target('S', 'ColdResistance', 1), target('P', 'LocalEnergyShieldPercent')],
    tags: ['邪恶束衣', '惡毒長袍', '邪惡束衣', '秽恶长袍', '穢惡長袍', 'ES'],
    title: ['Double energy shield robe with cold resistance', '双能量护盾冰抗胸甲', '雙能量護盾冰抗胸甲'],
    builds: ['Energy shield casters and Chaos Inoculation builds.', '能量护盾法系与异灵之体流派。', '能量護盾法系與異靈之體流派。'],
    cost: ['1 Regal, up to 2 omens and 2 Exalts', '1 富豪，最多 2 预兆与 2 崇高', '1 富豪，最多 2 預兆與 2 崇高'],
    summary: ['Scale a flat shield roll with a local percentage prefix.', '用本地百分比前缀放大固定护盾值。', '用區域百分比前綴提高固定護盾值。'],
    guide: ['Buy a magic robe with 91+ energy shield added and 41%+ cold resistance.', '买附加至少 91 护盾、冰抗至少 41% 的蓝色胸甲。', '買附加至少 91 護盾、冰抗至少 41% 的魔法胸甲。'],
    steps: [
      step('prefix', ['RegalOrb'], ['Upgrade the robe', '升为稀有', '升為稀有'],
        ['Use a Regal Orb. Stop on a top-two-tier increased energy shield prefix.', '点富豪石，出前两阶护盾百分比就停。', '使用富豪石，出前兩階護盾百分比就停。']),
      step('prefix', ['OmenofSinistralExaltation', exalt], ['Target open prefixes', '定向补前缀', '指定補前綴'],
        ['If the family is absent, pair each Exalt with a Sinistral omen while prefixes remain open. Spirit is a useful fallback.', '未出该词族且有空前缀时，每次用左旋崇高预兆配崇高石。出精魂也可留用。', '未出該詞族且有空前綴時，每次用左旋之兆配崇高石。出精神也可留用。']),
    ],
    warnings: [['A low percentage roll blocks a second roll of the same family.', '低阶百分比会挡住同族高阶词，别继续追。', '低階百分比會擋住同族高階詞，別繼續追。']],
  }),
  recipe({
    id: 'gloves-physical-speed-life', slot: 'Gloves', baseName: 'Vaal Gloves', recommendedIlvl: 82, ilvlRange: [75, 100],
    budgetTier: 'midgame', applicableArchetypes: ['melee', 'bow_crossbow'],
    starterRarity: 'MAGIC', starterMods: [prefix('AddedPhysicalDamage9'), suffix('IncreasedAttackSpeed4')],
    plannerTargets: [target('P', 'PhysicalDamage', 1), target('S', 'IncreasedAttackSpeed', 1), target('P', 'IncreasedLife', 3)],
    tags: ['瓦尔手套', '瓦爾手套', 'attack'],
    title: ['Physical attack speed gloves with life', '物理点伤攻速生命手套', '物理點傷攻速生命手套'],
    builds: ['Fast physical attacks and bow hits.', '高攻速物理近战与弓系直击。', '高攻速物理近戰與弓系擊中。'],
    cost: ['1 Greater life essence', '1 强效生命精髓', '1 高階生命精髓'],
    summary: ['Buy both damage rolls and add life in one step.', '双输出蓝底，一步补生命。', '雙輸出魔法基底，一步補生命。'],
    guide: ['Look for T1 physical damage to attacks and 14%+ attack speed. Check the Intelligence requirement.', '找 T1 攻击附加物理伤害和至少 14% 攻速，先核对智慧需求。', '找 T1 攻擊附加物理傷害和至少 14% 攻速，先核對智慧需求。'],
    steps: [
      step('prefix', ['CurrencyGreaterEssenceLife'], ['Guarantee life', '锁定生命', '鎖定生命'],
        ['Use a Greater Essence of the Body on the magic gloves for 100–119 life.', '蓝手套用强效生命精髓升黄，得到 100–119 生命。', '魔法手套用高階生命精髓升稀有，得到 100–119 生命。']),
      step('finish', [], ['Check your resistances', '检查抗性', '檢查抗性'],
        ['Equip if capped. Otherwise keep both suffixes open for resistances.', '抗性满就穿，否则留两条后缀补抗。', '抗性滿就穿，否則留兩條後綴補抗。']),
    ],
    warnings: [['A Regal Orb first closes the magic essence upgrade.', '先点富豪石就不能用该精髓升黄。', '先用富豪石就不能用該精髓升稀有。']],
  }),
  recipe({
    id: 'belt-life-dual-res', slot: 'Belt', baseName: 'Wide Belt', recommendedIlvl: 82, ilvlRange: [82, 100],
    budgetTier: 'starter', applicableArchetypes: ['all'],
    starterRarity: 'MAGIC', starterMods: [prefix('IncreasedLife10'), suffix('ColdResist8')],
    plannerTargets: [target('P', 'IncreasedLife', 1), target('S', 'ColdResistance', 1), target('S', 'FireResistance', 3)],
    tags: ['宽大腰带', '寬大腰帶', 'flask'],
    title: ['Life and double resistance flask belt', '生命双抗药剂腰带', '生命雙抗藥劑腰帶'],
    builds: ['Life builds relying on charms and flask charges.', '依赖护符与药剂充能的生命流派。', '依賴護符與藥劑充能的生命流派。'],
    cost: ['1 Greater fire resistance essence', '1 强效火抗精髓', '1 高階火抗精髓'],
    summary: ['Keep the flask charge implicit and cover fire and cold.', '保留药剂充能基底，补火抗与冰抗。', '保留藥劑充能基底，補火抗與冰抗。'],
    guide: ['Start with 160+ life and 41%+ cold resistance on a magic belt.', '选至少 160 生命与 41% 冰抗的蓝腰带。', '選至少 160 生命與 41% 冰抗的魔法腰帶。'],
    steps: [
      step('base', [], ['Count charm slots', '核对护符槽', '核對護符欄位'],
        ['Check the actual implicit rolls before buying. Prefer three charm slots.', '买前看清实际基底数值，优先三个护符槽。', '買前看清實際基底數值，優先三個護符欄位。']),
      addResistance,
    ],
    warnings: [['Stop at 31–35% fire resistance if it caps you.', '31–35% 火抗能补满就停手。', '31–35% 火抗能補滿就停手。']],
  }),
  recipe({
    id: 'shield-block-life', slot: 'Shield', baseName: 'Vaal Tower Shield', recommendedIlvl: 82, ilvlRange: [82, 100],
    budgetTier: 'midgame', applicableArchetypes: ['melee'],
    starterRarity: 'MAGIC', starterMods: [prefix('LocalBlockChance3'), suffix('ColdResist8')],
    plannerTargets: [target('P', 'LocalIncreasedBlockPercentage', 1), target('S', 'ColdResistance', 1), target('P', 'IncreasedLife', 4)],
    tags: ['瓦尔塔盾', '瓦爾塔盾', 'block'],
    title: ['Block and life tower shield', '格挡生命塔盾', '格擋生命塔盾'],
    builds: ['Armour builds with a one-handed weapon.', '单手武器护甲格挡流派。', '單手武器護甲格擋流派。'],
    cost: ['1 Greater life essence', '1 强效生命精髓', '1 高階生命精髓'],
    summary: ['Keep local block on a high-armour base and add life.', '高护甲底材保留本地格挡，再补生命。', '高護甲基底保留區域格擋，再補生命。'],
    guide: ['Buy a magic shield with 25–30% increased block chance and 41%+ cold resistance.', '买格挡率提高 25–30%、冰抗至少 41% 的蓝盾。', '買格擋率提高 25–30%、冰抗至少 41% 的魔法盾牌。'],
    steps: [
      step('prefix', ['CurrencyGreaterEssenceLife'], ['Add 120–139 life', '补 120–139 生命', '補 120–139 生命'],
        ['Upgrade with a Greater Essence of the Body, preserving the block prefix.', '用强效生命精髓升黄，保留格挡前缀。', '用高階生命精髓升稀有，保留格擋前綴。']),
      step('finish', [], ['Check block chance', '检查格挡率', '檢查格擋率'],
        ['Check the equipped block chance before investing in the last armour prefix.', '先看穿戴后的格挡率，再决定是否投资最后一条护甲前缀。', '先看穿戴後的格擋率，再決定是否投資最後一條護甲前綴。']),
    ],
    warnings: [['Local block scales the base chance. It does not add 25 points.', '本地格挡按基础值放大，并非直接加 25 个百分点。', '區域格擋按基礎值放大，並非直接加 25 個百分點。']],
  }),
  recipe({
    id: 'quiver-bow-speed-crit', slot: 'Quiver', baseName: 'Volant Quiver', recommendedIlvl: 82, ilvlRange: [81, 100],
    budgetTier: 'midgame', applicableArchetypes: ['bow_crossbow'],
    starterRarity: 'MAGIC', starterMods: [prefix('DamageWithBows6'), suffix('IncreasedAttackSpeed4')],
    plannerTargets: [target('P', 'DamageWithBowSkills', 1), target('S', 'IncreasedAttackSpeed', 1), target('S', 'AttackCriticalStrikeChance')],
    tags: ['飞矢箭袋', '速射箭袋', '飛矢箭袋', 'arrow'],
    title: ['Fast critical bow quiver', '弓伤攻速暴击箭袋', '弓傷攻速暴擊箭袋'],
    builds: ['Critical bow attacks that benefit from arrow speed.', '需要箭矢速度的暴击弓。', '需要箭矢速度的暴擊弓。'],
    cost: ['1 Regal, up to 2 omens and 2 Exalts', '1 富豪，最多 2 预兆与 2 崇高', '1 富豪，最多 2 預兆與 2 崇高'],
    summary: ['Combine arrow speed, bow damage and attack speed before chasing critical chance.', '先拿箭速、弓伤与攻速，再追暴击率。', '先拿箭速、弓傷與攻速，再追暴擊率。'],
    guide: ['Choose a magic quiver with 41%+ bow skill damage and 14%+ attack speed.', '选弓技能伤害至少 41%、攻速至少 14% 的蓝箭袋。', '選弓技能傷害至少 41%、攻速至少 14% 的魔法箭袋。'],
    steps: [
      step('suffix', ['RegalOrb'], ['Try for critical chance', '尝试暴击率', '嘗試暴擊率'],
        ['Regal the quiver. Stop on T1 or T2 attack critical chance.', '点富豪石，出前两阶攻击暴击率就停。', '使用富豪石，出前兩階攻擊暴擊率就停。']),
      step('suffix', [right, exalt], ['Use remaining suffixes', '利用空后缀', '利用空後綴'],
        ['If critical chance is absent, use one Dextral omen per Exalt while suffixes remain open.', '没有暴击率且有空后缀时，每次用右旋崇高预兆配崇高石。', '沒有暴擊率且有空後綴時，每次用右旋之兆配崇高石。']),
    ],
    warnings: [['Keep a useful critical damage roll if the last suffix misses.', '最后一条没中但有暴击伤害就留用。', '最後一條沒中但有暴擊傷害就留用。']],
  }),
  recipe({
    id: 'jewel-es-cast-crit', slot: 'Jewel', baseName: 'Sapphire', recommendedIlvl: 82, ilvlRange: [1, 100],
    budgetTier: 'starter', applicableArchetypes: ['caster', 'es_defense'],
    starterRarity: 'MAGIC', starterMods: [prefix('JewelEnergyShield'), suffix('JewelCastSpeed')],
    plannerTargets: [target('P', 'GlobalEnergyShieldPercent', 1), target('S', 'IncreasedCastSpeed', 1), target('S', 'CriticalStrikeMultiplier', 1)],
    tags: ['蓝玉', '藍玉', 'spell'],
    title: ['Energy shield and cast speed Sapphire', '护盾施法速度蓝玉', '護盾施法速度藍玉'],
    builds: ['Self-cast critical spells with energy shield.', '能量护盾自施法暴击流。', '能量護盾自施法暴擊流。'],
    cost: ['1 Regal and at most 1 Exalt', '1 富豪，最多 1 崇高', '1 富豪，最多 1 崇高'],
    summary: ['Keep two useful rolls and try for critical damage in the second suffix.', '保留两条实用词，第二条后缀追暴击伤害。', '保留兩條實用詞，第二條後綴拚暴擊傷害。'],
    guide: ['Start with a magic Sapphire with increased maximum energy shield and cast speed.', '找提高能量护盾上限和施法速度的蓝色蓝玉。', '找提高能量護盾上限和施法速度的魔法藍玉。'],
    steps: [
      step('suffix', ['RegalOrb'], ['Check the third roll', '看第三条词', '看第三條詞'],
        ['Regal once. If it adds a suffix, both suffixes are now occupied.', '点一次富豪石。若出后缀，两条后缀就满了。', '使用一次富豪石。若出後綴，兩條後綴就滿了。']),
      step('finish', [exalt], ['Finish an open suffix', '补空后缀', '補空後綴'],
        ['If the Regal added a prefix, one Exalt fills the last suffix and can hit critical damage bonus.', '若富豪出了前缀，用一次崇高石补最后的后缀，有机会出暴击伤害加成。', '若富豪出了前綴，用一次崇高石補最後的後綴，有機會出暴擊傷害加成。']),
    ],
    warnings: [['Stop at two suffixes. Keep the jewel for its shield and speed.', '两条后缀满就停，保留护盾与施法速度。', '兩條後綴滿就停，保留護盾與施法速度。']],
  }),
  recipe({
    id: 'weapon-trap-phys-cooldown-10', slot: 'Weapon', baseName: 'Heavy Trap', recommendedIlvl: 82, ilvlRange: [81, 82],
    budgetTier: 'endgame', applicableArchetypes: ['melee', 'bow_crossbow'],
    starterRarity: 'MAGIC', starterMods: [prefix('LocalIncreasedPhysicalDamagePercent7'), suffix('GlobalTrapSkillGemLevelWeapon5')],
    plannerTargets: [phys, target('P', 'LocalPhysicalDamage', 3), target('S', 'GlobalIncreaseTrapSkillGemLevelWeapon', 1),
      target('S', 'TrapCooldownRecoveryWeapon', 1), { ...target('P', 'TrapAdditionalCooldown', 1), sourcePool: 'desecrated' }],
    tags: ['重型陷阱', '穿刺', 'Kurgal', 'impale'],
    title: ['+5 physical trap with an extra cooldown use', '+5 物理陷阱与额外冷却次数', '+5 物理陷阱與額外冷卻次數'],
    builds: ['Physical trap hits and Impale.', '物理直击与穿刺陷阱。', '物理擊中與穿刺陷阱。'],
    cost: ['1 essence, 1 jawbone, 4 omens, 1 Exalt and optional marks', '1 精髓、1 颚骨、4 预兆、1 崇高，印记可选', '1 精髓、1 顎骨、4 預兆、1 崇高，印記可選'],
    summary: ['Pair an extra cooldown use with 32–38% recovery for throwing traps.', '额外冷却次数搭配 32–38% 陷阱投掷冷却回复速度。', '額外冷卻次數搭配 32–38% 陷阱投擲冷卻恢復率。'],
    guide: ['At item level 81+, buy a magic Heavy Trap with +5 trap skills and at least 155% physical damage.', '物等 81 起，买陷阱技能 +5、物理伤害提高至少 155% 的蓝色重型陷阱。', '物等 81 起，買陷阱技能 +5、物理傷害增加至少 155% 的魔法重型陷阱。'],
    steps: [
      abrasion,
      step('desecrate', ['OmenoftheBlackblooded', leftBone, 'PreservedJawbone', 'AncientJawbone'],
        ['Take the Kurgal prefix', '选古加尔前缀', '選古加爾前綴'],
        ['Combine Blackblooded and Sinistral Necromancy with either jawbone. Choose +1 cooldown use at the Well of Souls.', '开黑血和左旋死灵预兆，用完好或远古颚骨，在灵魂之井选陷阱冷却次数 +1。', '開黑血者與左旋死靈術之兆，用完好或遠古顎骨，在靈魂之井選陷阱冷卻次數 +1。'],
        ['Ambushing critical chance is an alternative Ulaman suffix. Reserve a suffix and skip the double Exalt on that path.', '伏击暴击率是另一条乌拉曼后缀路线。改走该路线要留一个后缀，跳过双崇高。', '伏擊暴擊率是另一條烏拉曼後綴路線。改走該路線要留一個後綴，跳過雙崇高。']),
      twoSuffixes,
      step('mark', [iron, sovereignIron, komaki], ['Keep cooldown recovery', '保留冷却回复', '保留冷卻恢復'],
        ['Use Sanguine or Sovereign Iron on weak rolls for recovery. For Impale, put Komaki on one expendable suffix for a chance to extract an extra Impale.', '用血色之铁或君王之铁标记弱词追冷却回复。穿刺流可给一条废后缀打科马基血瓶，争取额外提取一层穿刺的溢出几率。', '用緋紅或君王鐵錠標記弱詞拚冷卻恢復。穿刺流可給一條廢後綴用科馬凱的血瓶，爭取額外抽取一次穿刺的滿溢機率。']),
    ],
    warnings: [markBatch, ['Never mark +5 or the extra use.', '别标记 +5 和额外冷却次数。', '別標記 +5 和額外冷卻次數。']],
  }),
  recipe({
    id: 'focus-es-spell-eldra-10', slot: 'Shield', baseName: 'Tasalian Focus', recommendedIlvl: 82, ilvlRange: [82, 82],
    budgetTier: 'endgame', applicableArchetypes: ['caster', 'es_defense', 'minion'],
    starterRarity: 'MAGIC', starterMods: [prefix('GlobalSpellGemsLevelFociPrefix1'), suffix('IncreasedCastSpeed6')],
    plannerTargets: [target('P', 'GlobalIncreaseSpellSkillGemLevel', 1), essenceES, target('P', 'FocusMoreSpellDamage'),
      target('S', 'IncreasedCastSpeed', 1), bloodSuffix('GlobalCooldownRecovery')],
    tags: ['塔萨里奥法器', '塔薩里奧法器', 'ES', 'totem'],
    title: ['Eldra +1 spell energy shield Focus', '艾德拉 +1 法术护盾法器', '艾爾德拉 +1 法術護盾法器'],
    builds: ['Fast casters, totems and summoners.', '高速施法、图腾与召唤。', '高速施法、圖騰與召喚。'],
    cost: ['1 essence, 2 Dextral Exalts, 1 Ancient Rib and 1 vial', '1 精髓、2 次右旋崇高、1 远古肋骨、1 血瓶', '1 精髓、2 次右旋崇高、1 遠古肋骨、1 血瓶'],
    summary: ['Scale the 91 base shield and reserve the last prefix for more spell damage.', '放大基底的 91 点护盾，最后一条前缀追法术总伤害。', '提高基底的 91 點護盾，最後一條前綴拚更多法術傷害。'],
    guide: ['Buy a magic Focus with +1 spell skills and 25–27% cast speed. +1 is the highest spell prefix here.', '买法术技能 +1、施法速度 25–27% 的蓝法器。该法术前缀最高 +1。', '買法術技能 +1、施法速度 25–27% 的魔法法器。該法術前綴最高 +1。'],
    steps: [
      enhanceES, fillSuffixes,
      step('desecrate', [leftBone, 'AncientRib'], ['Reveal the last prefix', '揭露最后一条前缀', '揭露最後一條前綴'],
        ['Use Sinistral Necromancy with the rib. Pick 18–21% more spell damage if offered.', '开左旋死灵预兆点远古肋骨，优先选法术总伤害额外提高 18–21%。', '開左旋死靈術之兆用遠古肋骨，優先選 18–21% 更多法術傷害。'],
        ['Summoners can take the Amanamu +1 minion prefix instead. Liege cannot force it on a Focus.', '召唤流可改选阿曼娜姆的召唤技能 +1。法器不能用领主预兆指定来源。', '召喚流可改選阿曼娜姆的召喚技能 +1。法器不能用諸侯之兆指定來源。']),
      step('mark', [eldra], ['Replace the weakest suffix', '替换最弱后缀', '替換最弱後綴'],
        ['Use Eldra for 20–30% cooldown recovery, +1 totem or reduced critical damage taken. Keep cast speed.', '用艾德拉血瓶追 20–30% 冷却回复速度、图腾上限 +1 或降低承受的暴击伤害，保留施法速度。', '用艾爾德拉的血瓶拚 20–30% 冷卻恢復率、圖騰上限 +1 或降低承受的暴擊傷害，保留施法速度。']),
    ],
    warnings: [['Stop if both new suffixes are worth keeping.', '两条新后缀都有用就别打血瓶。', '兩條新後綴都有用就別用血瓶。']],
  }),
  recipe({
    id: 'belt-sevira-bloodmark-endgame', slot: 'Belt', baseName: 'Fine Belt', recommendedIlvl: 82, ilvlRange: [82, 82],
    budgetTier: 'endgame', applicableArchetypes: ['all'],
    starterRarity: 'RARE', starterMods: [prefix('IncreasedMana1'), suffix('ColdResist7'), suffix('FireResist1')],
    // Mage's Legacy is the representative Sevira outcome in the planner.
    plannerTargets: [bloodSuffix('ModType:12391'), target('P', 'IncreasedLife'), target('S', 'ColdResistance')],
    tags: ['精致腰带', '精良腰帶', '精緻腰帶', 'Mageblood Legacy', 'Purity'],
    title: ['Sevira belt for Mage’s Legacy or ring effect', '塞维拉法师传承或戒指效果腰带', '瑟薇拉法師傳承或戒指效果腰帶'],
    builds: ['Any build with a strong ring or a charm shortage.', '戒指强力或缺咒符栏的各类流派。', '戒指強力或缺護符欄位的各類流派。'],
    cost: ['1 vial, optional Hide, then prefix Exalts', '1 血瓶，可选皮革，命中后再补前缀崇高', '1 血瓶，可選皮革，命中後再補前綴崇高'],
    summary: ['Test the Bloodmark on a cheap belt before spending on life or armour.', '先在便宜腰带上验证鲜血印记，命中后再投资生命或护甲。', '先在便宜腰帶上驗證鮮血印記，命中後再投資生命或護甲。'],
    guide: ['Choose an unfractured rare Fine Belt with useful cold resistance, low fire resistance and two open prefixes.', '选未破溃的稀有精致腰带，留高冰抗、低火抗和两个空前缀。', '選未破裂的稀有精良腰帶，留高冰抗、低火抗和兩個空前綴。'],
    steps: [
      step('mark', [sevira], ['Test Sevira first', '先验塞维拉血瓶', '先驗瑟薇拉的血瓶'],
        ['Mark the weakest suffix first. Aim for Mage’s Legacy, 15–20% more bonuses from the left or right ring, +1 charm slot or a Purity aura.', '先给最弱的火抗后缀打塞维拉血瓶。目标为法师的传承、左或右戒指加成提高 15–20%、咒符栏 +1 或元素净化光环。', '先給最弱的火抗後綴用瑟薇拉的血瓶。目標為法師的傳承、左或右戒指加成增加 15–20%、護符欄位 +1 或元素淨化光環。']),
      step('mark', [hide, undying], ['Resolve the batch', '一起重铸', '一起重鑄'],
        ['Optionally mark the low mana roll with Incurable or Undying Hide before using the bench. Reforge once and check Sevira first.', '可在上台前用无愈之皮或不朽之皮标记低魔力。一起重铸，先看塞维拉结果。', '可在上台前用無救或不死皮革標記低魔力。一起重鑄，先看瑟薇拉結果。']),
      step('prefix', [left, exalt], ['Invest only on a hit', '命中才补前缀', '命中才補前綴'],
        ['Keep the stronger ring on the matching side. Use Sinistral Exalts for life and armour in the open slots.', '把强戒指放到对应一侧，空前缀用左旋崇高追生命和护甲。', '把強戒指放到對應一側，空前綴用左旋崇高拚生命和護甲。']),
    ],
    warnings: [['If Sevira misses, stop before spending on prefixes.', '塞维拉没中就停，别再投资前缀。', '瑟薇拉沒中就停，別再投資前綴。'], markBatch],
  }),
  recipe({
    id: 'amulet-sevira-skill-endgame', slot: 'Amulet', baseName: 'Solar Amulet', recommendedIlvl: 82, ilvlRange: [78, 82],
    budgetTier: 'endgame', applicableArchetypes: ['caster', 'melee'],
    starterRarity: 'RARE', starterMods: [prefix('IncreasedLife8'), suffix('CastSpeedJewellery6'), suffix('FireResist1')],
    // Unleash is the caster branch.
    plannerTargets: [bloodSuffix('ModType:13160'), spirit, target('P', 'GlobalEnergyShieldPercent')],
    tags: ['日曜项链', '日耀項鍊', '日曜項鍊', 'Unleash', 'Spirit'],
    title: ['Sevira skill and Spirit amulet', '塞维拉技能精魂项链', '瑟薇拉技能精神項鍊'],
    builds: ['Spellcasters, chaos darkness and physical leech builds.', '法系、混沌黑暗与物理偷取流派。', '法術、混沌黑暗與物理偷取流派。'],
    cost: ['1 vial, then 1 Ancient Collarbone and catalysts', '1 血瓶，命中后再用远古锁骨和催化剂', '1 血瓶，命中後再用遠古鎖骨和催化劑'],
    summary: ['Verify Unleash, Impurity or another vampire bloodforged suffix before rolling Spirit.', '先验释出、不净等血族词缀，再洗精魂。', '先驗釋出、不淨等血族詞綴，再洗精神。'],
    guide: ['Find a rare Solar Amulet with two open prefixes and a disposable suffix. Keep cast speed for spells.', '找两个空前缀和一条废后缀的稀有日曜项链，法系留施法速度。', '找兩個空前綴和一條廢後綴的稀有日耀項鍊，法系留施法速度。'],
    steps: [
      step('mark', [sevira], ['Check the bloodforged suffix first', '先验鲜血后缀', '先驗鮮血後綴'],
        ['Use Sevira on the weakest suffix and reforge. Look for Unleash, Impurity, Blood Ground boost, Opening Blows physical leech or Darkness on Chaos hit.', '最弱后缀用塞维拉血瓶重铸，找释出、不净、鲜血地面加持、起手重击物理偷取或混沌击中获得黑暗。', '最弱後綴用瑟薇拉的血瓶重鑄，找釋出、不淨、鮮血地面加持、起手重擊物理偷取或混沌擊中獲得黑暗。'],
        ['Spellslinger, Sigil of Power and +2–3 Warcry levels belong to Bloodvial of Rithva instead of Sevira.', '法术节魔、威能法印与战吼等级 +2–3 属于瑞瑟瓦血瓶池，不在塞维拉池内。', '法術節魔、威能法印與戰吼等級 +2–3 屬於瑞瑟瓦的血瓶池，不在瑟薇拉池內。']),
      step('desecrate', [leftBone, 'AncientCollarbone'], ['Add Spirit', '补精魂', '補精神'],
        ['Only after a hit, use Sinistral Necromancy and an Ancient Collarbone. Choose Spirit or increased defences.', '命中后开左旋死灵预兆点远古锁骨，选精魂或防御提高。', '命中後開左旋死靈術之兆用遠古鎖骨，選精神或防禦增加。']),
      step('prefix', ['CarapaceCatalyst', catalyse, left, exalt], ['Weight the last defence roll', '提高防御词权重', '提高防禦詞權重'],
        ['With Spirit secured, add Carapace quality and consume it with Catalysing and Sinistral Exaltation for shield or armour.', '已有精魂时，用甲壳催化剂上品质，搭配催化和左旋崇高预兆点崇高石，追护盾或护甲。', '已有精神時，用甲殼催化劑上品質，搭配催化喜悅與左旋提升之兆使用崇高石，拚護盾或護甲。']),
    ],
    warnings: [['If Sevira misses, save the collarbone and catalysts for another base.', '塞维拉没中就换底，省下锁骨和催化剂。', '瑟薇拉沒中就換基底，省下鎖骨和催化劑。']],
  }),
  recipe({
    id: 'body-es-spirit-eldra-endgame', slot: 'BodyArmour', baseName: 'Vile Robe', recommendedIlvl: 82, ilvlRange: [82, 82],
    budgetTier: 'endgame', applicableArchetypes: ['es_defense', 'caster', 'minion'],
    starterRarity: 'MAGIC', starterMods: [prefix('LocalIncreasedEnergyShield11'), suffix('ColdResist8')],
    plannerTargets: [target('P', 'LocalEnergyShield', 1), essenceES, spirit, target('S', 'ColdResistance', 1), bloodSuffix('CorruptedBloodImmunity')],
    tags: ['邪恶束衣', '惡毒長袍', '邪惡束衣', '秽恶长袍', '穢惡長袍', 'ES', 'immunity'],
    title: ['Eldra energy shield and Spirit robe', '艾德拉高护盾精魂胸甲', '艾爾德拉高護盾精神胸甲'],
    builds: ['Energy shield casters and minion builds reserving Spirit.', '需要精魂的护盾法系与召唤流。', '需要精神的護盾法術與召喚流。'],
    cost: ['1 essence, 1 rib, 3 omens, 1 Exalt and 1 mark', '1 精髓、1 肋骨、3 预兆、1 崇高、1 印记', '1 精髓、1 肋骨、3 預兆、1 崇高、1 印記'],
    summary: ['Use the last prefix for Spirit and a weak suffix for Corrupted Blood immunity.', '最后一条前缀补精魂，弱后缀追腐化之血免疫。', '最後一條前綴補精神，弱後綴拚腐化之血免疫。'],
    guide: ['Buy a magic Vile Robe with 91–96 added shield and 41–45% cold resistance.', '买附加 91–96 护盾、冰抗 41–45% 的蓝色邪恶束衣。', '買附加 91–96 護盾、冰抗 41–45% 的魔法惡毒長袍。'],
    steps: [
      enhanceES,
      step('desecrate', [leftBone, 'AncientRib'], ['Check Spirit requirements', '核对精魂需求', '核對精神需求'],
        ['Use Sinistral Necromancy with an Ancient Rib. Take Spirit to meet reservation costs or hybrid shield if already covered.', '左旋死灵预兆配远古肋骨。精魂不足就选精魂，够用则选复合护盾。', '左旋死靈術之兆配遠古肋骨。精神不足就選精神，夠用則選複合護盾。']),
      twoSuffixes,
      step('mark', [undying, eldra], ['Choose the suffix replacement', '选择后缀替换方式', '選擇後綴替換方式'],
        ['Use Undying Hide for a normal suffix or Eldra for 5–10% of life as extra shield or Corrupted Blood immunity. Reforge only the weakest suffix.', '只重铸最弱后缀。不朽之皮洗普通词，艾德拉血瓶追生命上限的 5–10% 作为额外护盾或免疫腐化之血。', '只重鑄最弱後綴。不死皮革洗一般詞，艾爾德拉的血瓶拚最大生命的 5–10% 作為額外護盾或免疫腐化之血。']),
      step('finish', ['ArtificersOrb', 'CurrencyCorrupt'], ['Socket before corruption', '先打孔再腐化', '先打洞再汙染'],
        ['Use Artificer’s Orbs to reach two sockets. Vaal corruption is optional.', '用工匠石开到两孔，最后可选瓦尔宝珠腐化。', '用工匠石開到兩洞，最後可選瓦爾寶珠汙染。']),
    ],
    warnings: [spareOnly],
  }),
  recipe({
    id: 'helmet-es-corrupt-endgame', slot: 'Helmet', baseName: 'Ancestral Tiara', recommendedIlvl: 82, ilvlRange: [82, 82],
    budgetTier: 'endgame', applicableArchetypes: ['es_defense', 'caster', 'minion'],
    starterRarity: 'RARE', starterMods: [prefix('LocalIncreasedEnergyShield8'), prefix('LocalIncreasedEnergyShieldPercent7_'),
      suffix('CriticalStrikeChance5'), suffix('ColdResist8')],
    plannerTargets: [target('P', 'LocalEnergyShield', 1), target('P', 'LocalEnergyShieldPercent', 1),
      target('P', 'LocalIncreasedEnergyShieldAndMana'), target('S', 'CriticalStrikeChance'), target('S', 'ColdResistance')],
    tags: ['先祖冠冕', '先祖頭冠', 'ES', 'Twice Corrupted'],
    title: ['Double T1 energy shield tiara with optional corruption', '双 T1 护盾冠冕与可选腐化', '雙 T1 護盾冠冕與可選汙染'],
    builds: ['Critical casters and summoners stacking energy shield.', '堆护盾的暴击法系与召唤流。', '堆護盾的暴擊法術與召喚流。'],
    cost: ['1 rib, 1 Exalt, optional Hide and up to 2 corruptions', '1 肋骨、1 崇高，可选皮革和最多两次腐化', '1 肋骨、1 崇高，可選皮革和最多兩次汙染'],
    summary: ['Keep both T1 shield rolls, critical chance and cold resistance.', '保留双 T1 护盾、暴击率和冰抗。', '保留雙 T1 護盾、暴擊率和冰抗。'],
    guide: ['Find a rare Ancestral Tiara with 61–73 flat shield, 92–100% increased shield and one open prefix.', '找附加 61–73 护盾、护盾提高 92–100% 且空一前缀的稀有先祖冠冕。', '找附加 61–73 護盾、護盾增加 92–100% 且空一前綴的稀有先祖頭冠。'],
    steps: [
      step('desecrate', [leftBone, 'AncientRib'], ['Add hybrid shield', '补复合护盾', '補複合護盾'],
        ['Pair Sinistral Necromancy with the rib for shield plus mana or life.', '左旋死灵预兆配远古肋骨，找护盾与魔力或生命的复合词。', '左旋死靈術之兆配遠古肋骨，找護盾與魔力或生命的複合詞。']),
      step('suffix', [right, exalt], ['Fill the final suffix', '补最后的后缀', '補最後的後綴'],
        ['Use a Dextral Exalt for another resistance or minion levels.', '右旋崇高追另一条抗性或召唤技能等级。', '右旋崇高拚另一條抗性或召喚技能等級。']),
      step('mark', [hide, undying], ['Clean up a miss', '处理废词', '處理廢詞'],
        ['If the suffix misses, mark only that roll with Incurable or Undying Hide and reforge.', '若没中，只用无愈之皮或不朽之皮标记新后缀再重铸。', '若沒中，只用無救或不死皮革標記新後綴再重鑄。']),
      step('finish', ['ArtificersOrb', 'CurrencyCorrupt', 'ArchitectsOrb'], ['Open the socket first', '先开满孔', '先開滿洞'],
        ['Open the single socket with an Artificer’s Orb. Optionally use a Vaal Orb, then an Architect’s Orb only if willing to risk a second corruption.', '用工匠石开满一孔。可选瓦尔宝珠腐化，能承受第二次风险才用建筑师宝珠双重腐化。', '用工匠石開滿一洞。可選瓦爾寶珠汙染，能承受第二次風險才用建築師寶珠雙重汙染。']),
    ],
    warnings: [spareOnly],
  }),
  recipe({
    id: 'weapon-sceptre-endgame-plus4-minion', slot: 'Weapon', baseName: 'Rattling Sceptre', recommendedIlvl: 82, ilvlRange: [78, 82],
    budgetTier: 'endgame', applicableArchetypes: ['minion'],
    starterRarity: 'RARE', starterMods: [prefix('GlobalMinionSpellSkillGemLevelWeaponPrefix4'), prefix('NearbyAlliesAllDamage6'),
      prefix('LocalIncreasedSpiritPercent7'), suffix('NearbyAlliesIncreasedAttackSpeed4')],
    plannerTargets: [target('P', 'GlobalIncreaseMinionSpellSkillGemLevelWeapon', 1), target('P', 'AlliesInPresenceAllDamage', 3),
      target('P', 'LocalIncreasedSpiritPercent'), target('S', 'AlliesInPresenceAllResistances')],
    tags: ['罪孽权杖', '雜響權杖', '罪孽權杖', 'Spirit', 'allies'],
    title: ['+4 minion sceptre with Spirit and ally damage', '+4 召唤精魂友军伤害权杖', '+4 召喚精神友軍傷害權杖'],
    builds: ['Summoners with attacking or casting minions.', '攻击或施法召唤物流派。', '攻擊或施法召喚物流派。'],
    cost: ['1 fracture attempt or Iron marks, 2 Dextral Exalts and optional Divines', '1 次破溃或铁印记、2 次右旋崇高，神圣石可选', '1 次破裂或鐵錠印記、2 次右旋崇高，神聖石可選'],
    summary: ['Protect +4 or keep the sceptre unfractured for targeted suffix reforging.', '可锁定 +4，也可保留未破溃状态定向重铸后缀。', '可鎖定 +4，也可保留未破裂狀態指定重鑄後綴。'],
    guide: ['At level 78+, start with a four-mod rare with +4 minions, Spirit, ally damage and speed. A pre-fractured +4 also works.', '物等 78 起，选四词稀有权杖，带召唤 +4、精魂、友军伤害和速度。也可买已破溃的 +4 底。', '物等 78 起，選四詞稀有權杖，帶召喚 +4、精神、友軍傷害和速度。也可買已破裂的 +4 基底。'],
    steps: [
      step('base', ['CurrencyGreaterEssenceAlly', left, exalt], ['Prepare the four rolls', '准备四词底', '準備四詞基底'],
        ['Skip on the rare starter. From magic +4 and ally speed, use Greater Essence of Command for 75–89% ally damage, then a Sinistral Exalt for Spirit.', '已有四词就跳过。蓝底带 +4 和友军速度时，用高阶统御精髓补 75–89% 友军伤害，再左旋崇高追精魂。', '已有四詞就跳過。魔法基底帶 +4 和友軍速度時，用高階統御精髓補 75–89% 友軍傷害，再左旋崇高拚精神。']),
      step('prefix', ['FracturingOrb'], ['Choose whether to lock +4', '决定是否锁定 +4', '決定是否鎖定 +4'],
        ['On four eligible mods, a Fracturing Orb has a one in four chance to lock +4. Skip for a pre-fractured base or the Iron branch.', '四条可选词时，破溃宝珠有四分之一几率锁定 +4。已破溃或要用铁印记就跳过。', '四條可選詞時，破裂石有四分之一機率鎖定 +4。已破裂或要用鐵錠印記就跳過。']),
      fillSuffixes,
      step('mark', [iron, sovereignIron], ['Iron branch only', '仅限铁印记路线', '僅限鐵錠印記路線'],
        ['On an unfractured sceptre, mark weak suffixes with Sanguine or Sovereign Iron together for ally resistances or speed.', '仅未破溃权杖可用血色之铁或君王之铁，一起标记弱后缀追友军抗性或速度。', '僅未破裂權杖可用緋紅或君王鐵錠，一起標記弱後綴拚友軍抗性或速度。']),
      step('finish', ['DivineOrb'], ['Tune the rolls', '调整数值', '調整數值'],
        ['Use a Divine only if better unlocked rolls can reach a Spirit breakpoint.', '仅当未锁定词提高后能达到精魂门槛时才用神圣石。', '僅當未鎖定詞提高後能達到精神門檻時才用神聖石。']),
    ],
    warnings: [['Any fracture blocks Iron, even if it missed +4.', '破溃即使没中 +4 也无法再用铁印记。', '破裂即使沒中 +4 也無法再用鐵錠印記。']],
  }),
  recipe({
    id: 'gloves-melee-plus2-eldra-endgame', slot: 'Gloves', baseName: 'Sirenscale Gloves', recommendedIlvl: 82, ilvlRange: [82, 82],
    budgetTier: 'endgame', applicableArchetypes: ['melee'],
    starterRarity: 'RARE', starterMods: [prefix('AddedPhysicalDamage9'), suffix('GlobalMeleeSkillGemLevel2'),
      suffix('IncreasedAttackSpeed4'), suffix('FireResist1')],
    // Eldra's Critical Culling Strike occupies the third suffix.
    plannerTargets: [target('P', 'PhysicalDamage', 1), target('P', 'IncreasedLife', 3), target('S', 'GlobalIncreaseMeleeSkillGemLevel', 1),
      target('S', 'IncreasedAttackSpeed', 1), bloodSuffix('ModType:13028')],
    tags: ['海妖之鳞手套', '海妖鱗手套', '海妖之鱗手套', 'Culling Strike'],
    title: ['Eldra +2 melee gloves with critical culling', '艾德拉 +2 近战暴击终结手套', '艾爾德拉 +2 近戰暴擊撲殺手套'],
    builds: ['Fast physical melee attacks with frequent critical hits.', '高攻速物理暴击近战。', '高攻速物理暴擊近戰。'],
    cost: ['1 Eldra, 1 rib and optional Vaal Orb', '1 艾德拉血瓶、1 肋骨，可选瓦尔宝珠', '1 艾爾德拉的血瓶、1 肋骨，可選瓦爾寶珠'],
    summary: ['Keep +2 melee and 14–16% attack speed while replacing the third suffix.', '保留近战 +2 和 14–16% 攻速，只换第三条后缀。', '保留近戰 +2 和 14–16% 攻速，只換第三條後綴。'],
    guide: ['Start with rare gloves with T1 physical damage, both key suffixes and one weak resistance. Leave room for life.', '选带 T1 物理点伤、两条核心后缀和一条低抗的稀有手套，留前缀补生命。', '選帶 T1 物理點傷、兩條核心後綴和一條低抗的稀有手套，留前綴補生命。'],
    steps: [
      step('mark', [eldra], ['Trade low resistance for culling', '低抗换终结', '低抗換撲殺'],
        ['Apply Eldra to the low fire resistance and reforge for Critical Strikes have Culling Strike.', '低火抗用艾德拉血瓶重铸，追暴击具有终结效果。', '低火抗用艾爾德拉的血瓶重鑄，拚暴擊具有撲殺。']),
      step('desecrate', [leftBone, 'PreservedRib', 'AncientRib'], ['Reveal life', '揭露生命', '揭露生命'],
        ['Use Sinistral Necromancy with a Preserved or Ancient Rib for life.', '左旋死灵预兆配完好或远古肋骨追生命。', '左旋死靈術之兆配完好或遠古肋骨拚生命。']),
      step('finish', ['CurrencyCorrupt'], ['Optional melee implicit', '可选近战基底词', '可選近戰固定詞'],
        ['A Vaal Orb can add a +1 melee implicit. Keep the +2 pair intact if it is your only one.', '瓦尔宝珠有机会出近战 +1 基底词，只有一双 +2 就留用。', '瓦爾寶珠有機會出近戰 +1 固定詞，只有一雙 +2 就留用。']),
    ],
    warnings: [spareOnly],
  }),
  recipe({
    id: 'quiver-proj-crit-forgemark-endgame', slot: 'Quiver', baseName: 'Volant Quiver', recommendedIlvl: 82, ilvlRange: [82, 82],
    budgetTier: 'endgame', applicableArchetypes: ['bow_crossbow'],
    starterRarity: 'RARE', starterMods: [prefix('DamageWithBows6'), prefix('AddedPhysicalDamage1'), suffix('GlobalProjectileSkillGemLevel1'),
      suffix('AttackCriticalStrikeChance6'), suffix('AttackCriticalStrikeMultiplier1')],
    plannerTargets: [target('P', 'DamageWithBowSkills', 1), target('S', 'GlobalIncreaseProjectileSkillGemLevel', 1),
      target('S', 'AttackCriticalStrikeChance', 1), target('S', 'AttackCriticalStrikeMultiplier')],
    tags: ['飞矢箭袋', '速射箭袋', '飛矢箭袋', 'Forgemark'],
    title: ['+1 projectile double-crit quiver', '+1 投射物双暴箭袋', '+1 投射物雙暴箭袋'],
    builds: ['Critical bow attacks scaling projectile levels.', '依赖投射物等级的暴击弓。', '依賴投射物等級的暴擊弓。'],
    cost: ['1–2 Sanguine or Sovereign Iron', '1–2 个血色之铁或君王之铁', '1–2 個緋紅或君王鐵錠'],
    summary: ['Preserve +1 projectiles and attack critical chance. Reforge weak damage rolls together.', '保留投射物 +1 和攻击暴击率，集中重铸低阶伤害词。', '保留投射物 +1 和攻擊暴擊率，集中重鑄低階傷害詞。'],
    guide: ['Find an unfractured rare with 41–45% bow damage, +1 projectile skills and 35–38% attack critical chance.', '选未破溃的稀有箭袋，带 41–45% 弓伤、投射物技能 +1 和 35–38% 攻击暴击率。', '選未破裂的稀有箭袋，帶 41–45% 弓傷、投射物技能 +1 和 35–38% 攻擊暴擊率。'],
    steps: [
      step('suffix', [], ['Choose three suffixes', '选定三条后缀', '選定三條後綴'],
        ['+1 is the maximum projectile roll. Use the other two suffixes for attack critical chance and critical damage.', '投射物等级最高 +1。另两个后缀选攻击暴击率与暴击伤害。', '投射物等級最高 +1。另兩個後綴選攻擊暴擊率與暴擊傷害。'],
        ['If you need attack speed, take 14–16% in place of one critical roll.', '需要攻速时，牺牲一条暴击词换 14–16% 攻速。', '需要攻速時，犧牲一條暴擊詞換 14–16% 攻速。']),
      step('mark', [iron, sovereignIron], ['Batch the weak rolls', '批量标记弱词', '批次標記弱詞'],
        ['Quivers accept weapon Iron. Mark low critical damage and weak flat physical damage, then reforge once. Sovereign Iron excludes levels below 50.', '箭袋可用武器铁印记。标记低暴伤和低物理点伤后一起重铸，君王之铁排除 50 级以下的词。', '箭袋可用武器鐵錠。標記低暴傷和低物理點傷後一起重鑄，君王鐵錠排除 50 級以下的詞。']),
    ],
    warnings: [markBatch],
  }),
  recipe({
    id: 'jewel-sevira-bloodstone-endgame', slot: 'Jewel', baseName: 'Sapphire', recommendedIlvl: 82, ilvlRange: [82, 82],
    budgetTier: 'endgame', applicableArchetypes: ['caster', 'bow_crossbow', 'melee', 'es_defense'],
    starterRarity: 'MAGIC', starterMods: [prefix('JewelEnergyShield'), suffix('JewelCastSpeed')],
    plannerTargets: [target('P', 'GlobalEnergyShieldPercent', 1), target('S', 'IncreasedCastSpeed', 1),
      target('P', 'WeaponSpellDamage', 1), target('S', 'CriticalStrikeMultiplier', 1)],
    tags: ['蓝玉', '藍玉', 'Refined Catalyst', 'Sevira'],
    title: ['Four-mod Sapphire and Sevira Bloodstone check', '四词蓝玉与塞维拉血石检查', '四詞藍玉與瑟薇拉血石檢查'],
    builds: ['Shield casters here. For bow or melee jewels, match the catalyst to attack tags.', '示例为护盾法系，弓或近战珠宝按攻击标签选催化剂。', '範例為護盾法系，弓或近戰珠寶按攻擊標籤選催化劑。'],
    cost: ['1 Regal, 1 refined catalyst, 1 omen, 1 Exalt and optional Raw Bloodstone', '1 富豪、1 精炼催化剂、1 预兆、1 崇高，可选原生血石', '1 富豪、1 精製催化劑、1 預兆、1 崇高，可選粗劣血石'],
    summary: ['Weight the fourth roll and check the eligible suffixes before spending a Bloodstone.', '提高第四词权重，用血石前先检查可出后缀。', '提高第四詞權重，用血石前先檢查可出後綴。'],
    guide: ['Start with a magic Sapphire with energy shield and cast speed. A rare jewel holds two prefixes and two suffixes.', '蓝色蓝玉起手，带护盾和施法速度。稀有珠宝最多两前两后。', '魔法藍玉起手，帶護盾和施法速度。稀有珠寶最多兩前兩後。'],
    steps: [
      step('base', ['RegalOrb'], ['Roll the third modifier', '补第三词', '補第三詞'],
        ['Regal once. A critical damage suffix leaves one prefix open for spell damage.', '点一次富豪石。出暴击伤害后缀就剩一个空前缀追法术伤害。', '用一次富豪石。出暴擊傷害後綴就剩一個空前綴拚法術傷害。']),
      step('prefix', ['CurrencyJewelQualityCaster', catalyse, exalt], ['Weight spell damage', '提高法伤权重', '提高法傷權重'],
        ['For an open prefix, apply a Refined Sibilant Catalyst, then Catalysing Exaltation and an Exalt. If only a suffix is open, use a plain Exalt for critical damage.', '空前缀用精炼嘶语催化剂，再开催化崇高预兆点崇高石。只空后缀就直接点崇高石追暴击伤害。', '空前綴用精製嘶鳴催化劑，再開催化喜悅之兆用崇高石。只空後綴就直接用崇高石拚暴擊傷害。']),
      step('mark', ['ConquerorsReforgeJewel', 'ConquerorsReforgeVampireJewel'], ['Check Sevira before reforging', '重铸前检查塞维拉', '重鑄前檢查瑟薇拉'],
        ['Use Raw Bloodstone to replace a weak roll. Check Bloodstone of Sevira on the weakest suffix before reforging. The current Sapphire pool has no exclusive bloodforged suffix, so skip Sevira.', '原生血石标记弱词。重铸前检查最弱后缀能否用塞维拉血石。当前蓝玉没有可用的专属血铸后缀，跳过塞维拉。', '粗劣血石標記弱詞。重鑄前檢查最弱後綴能否用瑟薇拉的血石。目前藍玉沒有可用的專屬血鑄後綴，跳過瑟薇拉。']),
    ],
    warnings: [markBatch],
  }),
  recipe({
    id: 'weapon-bow-budget-phys-liege', slot: 'Weapon', baseName: 'Obliterator Bow', recommendedIlvl: 82, ilvlRange: [81, 82],
    budgetTier: 'midgame', applicableArchetypes: ['bow_crossbow'],
    starterRarity: 'MAGIC', starterMods: [prefix('LocalIncreasedPhysicalDamagePercent7')],
    plannerTargets: [phys, target('P', 'LocalPhysicalDamage', 3), { ...target('S', 'EssenceAttackSkillLevel', 1), sourcePool: 'essence' },
      { ...target('S', 'CompanionAndLocalAttackSpeed', 1), sourcePool: 'desecrated' }],
    tags: ['毁灭者之弓', '毀滅者之弓', 'Amanamu', 'physical'],
    title: ['Budget physical bow with Liege attack speed', '平价物理弓与领主攻速', '平價物理弓與諸侯攻速'],
    builds: ['Physical bow attacks and companion builds.', '物理弓攻击与伙伴流派。', '物理弓攻擊與夥伴流派。'],
    cost: ['2 essences, 2 Exalts, 5 omens and 1 Preserved Jawbone', '2 精髓、2 崇高、5 预兆、1 完好颚骨', '2 精髓、2 崇高、5 預兆、1 完好顎骨'],
    summary: ['Build physical prefixes first, then add attack levels and reveal attack speed.', '先做物理前缀，再补攻击等级和揭露攻速。', '先做物理前綴，再補攻擊等級和揭露攻速。'],
    guide: ['Buy a magic Obliterator Bow with at least 155% physical damage and no suffix.', '买物理伤害提高至少 155% 且无后缀的蓝色毁灭者之弓。', '買物理傷害增加至少 155% 且無後綴的魔法毀滅者之弓。'],
    steps: [
      abrasion,
      step('suffix', [right, exalt], ['Make a replaceable suffix', '补一条可替换后缀', '補一條可替換後綴'],
        ['Use one Dextral Exalt. If the suffix is valuable, consider keeping it and skipping the essence swap.', '右旋崇高补一条后缀。若价值高，可保留并跳过精髓置换。', '右旋崇高補一條後綴。若價值高，可保留並跳過精髓置換。']),
      step('prefix', [left, perfect], ['Try for hybrid physical damage', '追复合物理伤害', '拚複合物理傷害'],
        ['Use Sinistral Exaltation and a Perfect Exalt on the last prefix for physical damage and accuracy.', '左旋崇高预兆配完美崇高石，最后一前缀追物理伤害与命中。', '左旋提升之兆配完美崇高石，最後一前綴拚物理傷害與命中。']),
      step('suffix', [crystal, attack], ['Swap for +2 attack skills', '置换攻击技能 +2', '置換攻擊技能 +2'],
        ['Use Dextral Crystallisation and a Perfect Essence of Battle on the lone suffix. The bow roll grants +2 attack skills.', '右旋结晶预兆配完美战斗精髓替换唯一后缀。弓获得攻击技能 +2。', '右旋結晶之兆配完美戰鬥精髓替換唯一後綴。弓獲得攻擊技能 +2。']),
      step('desecrate', [rightBone, liege, 'PreservedJawbone'], ['Reveal Amanamu speed', '揭露阿曼娜姆攻速', '揭露阿曼娜姆攻速'],
        ['Use Dextral Necromancy and Liege with a Preserved Jawbone. Pick the 12–18% attack speed roll for you and your companions from the three suffixes.', '右旋死灵预兆和领主预兆配完好颚骨。三选一取自身与伙伴攻速提高 12–18%。', '右旋死靈術之兆與諸侯之兆配完好顎骨。三選一取自身與夥伴攻速增加 12–18%。']),
    ],
    warnings: [['Stop after the physical prefixes if the remaining steps exceed your budget.', '剩余步骤超预算就做完物理前缀停手。', '剩餘步驟超預算就做完物理前綴停手。']],
  }),
];
