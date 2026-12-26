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
    tags: ['日曜项链', '日曜項鍊'],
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
    tags: ['日曜项链', '日曜項鍊', 'ES'],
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
    tags: ['双刃砍刀', '雙刃砍刀', 'Astrid'],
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
    tags: ['轰炸战弩', '轟炸戰弩', 'Aldur'],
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
    tags: ['寻战之弓', '尋戰之弓', 'poison'],
    title: ['Two salvage routes for a Warmonger Bow', '低成本两手翻盘寻战之弓', '低成本雙路補救尋戰之弓'],
    builds: ['Deadeye and Pathfinder using poison, fire poison or physical elemental bows.', '锐眼、追猎者的毒弓、火毒弓与物理元素弓。', '銳眼、追獵者的毒弓、火毒弓與物理元素弓。'],
    cost: ['1 essence + 1 Jawbone + reforge marks', '1 精髓 + 1 颚骨 + 重铸印记', '1 精髓 + 1 顎骨 + 重鑄印記'],
    summary: ['Keep the physical base and reforge weak rolls together.', '保物理底，一次重铸多条废词。', '保物理基底，一次重鑄多條廢詞。'],
    guide: ['Buy normal level 82 bows in small batches. Keep high physical prefixes.', '小批买 82 白弓，筛高物理前缀。', '小批買 82 白弓，篩高物理前綴。'],
    steps: [
      step('base', ['PerfectOrbofTransmutation', 'OrbofAugmentation', 'RegalOrb'], ['Screen the bases', '筛底升黄', '篩選基底升稀有'],
        ['Transmute for physical damage, augment a suffix and Regal. Accept +2 skills on a budget.', '蜕变出物理，增幅补后再富豪。预算紧可留 +2 技能。', '蛻變出物理，增幅補後再富豪。預算緊可留 +2 技能。']),
      plusAttack,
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
    tags: ['调谐法杖', '調諧法杖'],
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
    tags: ['鸣谐长杖', '鳴諧長杖', 'alloy'],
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
    tags: ['圣地权杖', '聖地權杖'],
    title: ['Low-level +3 minion sceptre', '低物等必升 +3 召唤圣地权杖', '低物等必升 +3 召喚聖地權杖'],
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
    tags: ['羽饰冠冕', '羽飾冠冕', 'Spirit'],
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
    tags: ['邪恶束衣', '邪惡束衣', 'ES'],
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
    tags: ['飞矢箭袋', '飛矢箭袋', 'arrow'],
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
];
