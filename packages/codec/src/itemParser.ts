import type { ArmourBaseStats, EquipmentSlotId, GameId, Item, ItemRarity, WeaponBaseStats } from '@webpob/core';
import { getPoe2RunesData, isPoe2RenamedOldBase, getBaseItemStats, listBaseItemsForGame, resolveBaseItemName, resolvePoe2RuneNameToEn } from '@webpob/data';
import { normalizeStatLineToEn, normalizeStatLineToPoe2En, toSimplifiedZh } from '@webpob/i18n';
import {
  extractModRanges,
  interpolateModRanges,
  parseModLineRangeTag,
  resolveMagicUtilityFlaskBase,
  shouldIncludeVariantLine,
  type ItemVariantSelection,
} from './pobXmlHelpers.js';

export interface ParseItemOptions {
  /** Selected primary unique variant index from `<Item variant="N">`. */
  variant?: number;
  /** Additional selected alt variant indices from `<Item variantAlt="N" ...>`. */
  variantAlts?: number[];
  /** Preserve fractured, crafted, and desecrated metadata for crafting workflows. */
  preserveCraftTags?: boolean;
}

const UNSCALABLE_VALUE_SUFFIX = /\s*[—–]\s*(?:Unscalable Value|无法缩放的数值|無法縮放的數值)\s*$/i;
const GRANTED_SKILL_LINE = /^(?:Grants\s+Skill|获得技能|獲得技能|赋予技能|賦予技能)\s*[:：]/i;
const ADVANCED_MOD_HEADER_LINE = /^\{\s*(?:Prefix|Suffix|Unique|Implicit|Explicit|Crafted|Fractured|Desecrated|Corrupted|Enchant|Mutated|Vaal|Runic|Rune|Master)\b/i;
const MODIFIER_LINE_SIGNAL = /[\d%+]|\b(?:You|Your|Grants?|Gain|Cannot|Can|Skills?|Hits?|Damage|Converts?|Socketed|Allocates|Has|Have|Counts|Always|Never|Immune|Unaffected|Enemies|Allies|Minions?|Companions?|Nearby|While|When|Adds?|Deals?|Inflict|Trigger|Spells?|Attacks?|Projectiles?|Critical|Armour|Evasion|Energy Shield|Life|Mana|Spirit|Resistances?|Ailments?|Curses?|Flasks?|Charms?|Charges?|Block|Dodge|Stun|Freeze|Chill|Shock|Ignite|Bleed|Poison|Wither|Lucky|Unlucky)\b|技能|伤害|傷害|获得|獲得|无法|無法|不能|可以|抗性|生命|魔力|精魂|护盾|護盾|护甲|護甲|闪避|閃避|暴击|暴擊/i;
const FLAVOUR_SENTENCE_PUNCTUATION = /[.!?…—"”「」『』。！？]/;
const EXPLICIT_FLAVOUR_PLACEHOLDER = /\bflavou?r\s+text\b/i;

// Clipboard flavour has no marker of its own. Only discard a positively identified
// trailing prose section after explicits have started, never sections carrying
// advanced-copy modifier headers or unpunctuated modifier/keystone text.
function isTrailingClipboardFlavourSection(
  section: readonly string[],
  hasAdvancedModHeader: boolean,
): boolean {
  if (hasAdvancedModHeader || section.length === 0) return false;
  if (section.some(line => MODIFIER_LINE_SIGNAL.test(line))) return false;
  return section.some((line) => {
    const trimmed = line.trim();
    return FLAVOUR_SENTENCE_PUNCTUATION.test(trimmed) || EXPLICIT_FLAVOUR_PLACEHOLDER.test(trimmed);
  });
}

/** Shield tags take precedence over names and defences, including Ward-only bases. */
function resolveShieldRuneKey(
  baseName: string,
  craftTags: readonly string[] | undefined,
  armour: { armour?: number; evasion?: number; energyShield?: number } | undefined,
): string {
  if (craftTags?.includes('dex_shield') || craftTags?.includes('buckler')) return 'buckler';
  if (craftTags?.includes('str_dex_shield')) return 'targe';
  if (craftTags?.includes('str_int_shield')) return 'crest shield';
  if (craftTags?.includes('str_shield')) return 'tower shield';
  if (/\bbuckler\b/i.test(baseName)) return 'buckler';
  if (/\btarge\b/i.test(baseName)) return 'targe';
  if (/\bcrest\s+shield\b/i.test(baseName)) return 'crest shield';
  if (/\btower\s+shield\b/i.test(baseName)) return 'tower shield';
  if (armour?.evasion && !armour.armour && !armour.energyShield) return 'buckler';
  if (armour?.armour && armour.evasion) return 'targe';
  if (armour?.armour && armour.energyShield) return 'crest shield';
  return 'tower shield';
}

/** Recover a bounded multiset of augments from the totals on a game clipboard item. */
function inferPastedPoe2Runes(baseName: string, socketCount: number, runeLines: string[], mods: string[]): string[] {
  const dataset = getPoe2RunesData() as import('@webpob/core').Poe2RunesDataset | null;
  if (!dataset?.runes || socketCount < 1 || socketCount > 10 || !runeLines.length) return [];
  const base = getBaseItemStats(baseName, 0, 'poe2');
  const type = (base?.itemType ?? baseName).toLowerCase();
  const keys = /wand|runic fork/.test(type) ? ['wand', 'caster']
    : /sceptre/.test(type) ? ['sceptre', 'caster']
    : type === 'staff' ? ['staff', 'caster']
    : base?.weapon ? [type, 'weapon']
    : /shield|buckler|targe/.test(type) || /\b(?:shield|buckler|targe)\b/i.test(baseName)
      ? [resolveShieldRuneKey(baseName, base?.craftTags, base?.armour), 'shield', 'armour'] : [type, 'armour'];
  const signature = (line: string) => normalizeStatLineToEn(line).toLowerCase().replace(/[+-]?\d+(?:\.\d+)?/g, '#');
  const numbers = (line: string) => [...line.matchAll(/[+-]?\d+(?:\.\d+)?/g)].map(m => Number(m[0]));
  const targets = runeLines.map(line => ({ key: signature(line), nums: numbers(line) }));
  const remaining = targets.flatMap(t => t.nums);
  const candidates: Array<{ name: string; values: number[]; limit: number }> = [];
  const effect = (kind: string) => 1 + mods.reduce((sum, line) => {
    const m = line.match(/^(\d+)% increased effect of Socketed (Runes|Soul Cores|Runes and Soul Cores|Augment Items)$/i);
    return sum + (m && (m[2] === 'Augment Items' || m[2] === 'Runes and Soul Cores' || m[2] === (kind === 'SoulCore' ? 'Soul Cores' : 'Runes')) ? Number(m[1]) : 0);
  }, 0) / 100;
  for (const [name, rawSlots] of Object.entries(dataset.runes)) {
    if (name !== resolvePoe2RuneNameToEn(name)) continue;
    const slots = rawSlots as Record<string, { lines?: string[]; type?: string; limit?: number }>;
    const sub = keys.map(key => slots[key]).find(Boolean);
    if (!sub?.lines?.length) continue;
    const values = remaining.map(() => 0);
    let valid = true;
    for (const line of sub.lines) {
      const index = targets.findIndex(t => t.key === signature(line));
      const nums = numbers(line);
      if (index < 0 || nums.length !== targets[index]!.nums.length) { valid = false; break; }
      const offset = targets.slice(0, index).reduce((n, t) => n + t.nums.length, 0);
      nums.forEach((n, i) => { values[offset + i]! += Math.trunc(n * effect(sub.type ?? 'Rune') * 1000) / 1000; });
    }
    if (valid && values.some(n => n !== 0) && values.every((n, i) => n >= 0 && n <= remaining[i]! + 1e-6)) {
      candidates.push({ name, values, limit: sub.limit ?? socketCount });
    }
  }
  let best: string[] = [], bestKinds = Infinity, attempts = 0;
  const search = (start: number, rest: number[], chosen: string[], kinds: number) => {
    if (++attempts > 50000 || kinds > bestKinds) return;
    if (rest.every(n => Math.abs(n) < 1e-6)) {
      if (kinds < bestKinds || (kinds === bestKinds && chosen.length < best.length)) { best = chosen; bestKinds = kinds; }
      return;
    }
    if (chosen.length >= socketCount) return;
    for (let i = start; i < candidates.length; i++) {
      const c = candidates[i]!;
      for (let count = Math.min(c.limit, socketCount - chosen.length); count > 0; count--) {
        const next = rest.map((n, j) => n - c.values[j]! * count);
        if (next.some(n => n < -1e-6)) continue;
        search(i + 1, next, [...chosen, ...Array<string>(count).fill(c.name)], kinds + 1);
      }
    }
  };
  search(0, remaining, [], 0);
  return best;
}

const CATALYST_KINDS_ZH: ReadonlyMap<string, string> = new Map(Object.entries({
  闪电: 'Lightning', 火焰: 'Fire', 冰霜: 'Cold', 冰冷: 'Cold', 混沌: 'Chaos',
  物理与混沌: 'Physical and Chaos', 物理和混沌: 'Physical and Chaos',
  物理: 'Physical', 元素: 'Elemental', 攻击: 'Attack', 施法: 'Caster', 法术: 'Caster',
  速度: 'Speed', 生命与魔力: 'Life and Mana', 生命和魔力: 'Life and Mana',
  生命: 'Life', 魔力: 'Mana', 防御: 'Defence', 防禦: 'Defence', '护甲、闪避和能量护盾': 'Defence',
  属性: 'Attribute', 抗性: 'Resistance', 暴击: 'Critical',
  召唤生物: 'Minion', 召唤: 'Minion', 前缀: 'Prefix', 后缀: 'Suffix',
}));

/** Shared clipboard/API catalyst property decoder; ordinary quality is deliberately excluded. */
export function parseCatalystQualityProperty(name: string, value: string | number | undefined): {
  catalyst: string;
  catalystQuality: number;
} | undefined {
  const clean = toSimplifiedZh(name.replace(/<<[^>]+>>/g, '')
    .replace(/\[(?:[^|\]]+\|)?([^\]]+)\]/g, '$1')).trim();
  const en = clean.match(/^Quality\s*[（(]\s*(.+?\s+Modifiers)\s*[)）]$/i);
  const zh = clean.match(/^品质\s*[（(]\s*(.+?)(?:词缀|属性)?\s*[)）]$/);
  const kind = zh ? CATALYST_KINDS_ZH.get(zh[1]!.trim().replace(/伤害$/, '')) : undefined;
  const catalyst = en?.[1]?.trim() ?? (kind ? `${kind} Modifiers` : undefined);
  const match = String(value ?? '').match(/[+-]?\d+(?:\.\d+)?/);
  const quality = match ? Math.round(Number(match[0])) : 0;
  return catalyst && quality > 0 ? { catalyst, catalystQuality: quality } : undefined;
}

/** Shared canonical base resolution for clipboard imports and Desktop PoB XML. */
export function resolveItemBaseName(baseName: string, game: GameId, itemClassHint?: string): string {
  return resolveBaseItemName(baseName, game, itemClassHint) ?? baseName;
}

/** An unknown generic offhand still needs a real base for Desktop PoB to retain it. */
function resolveGenericPoe2ExportBase(item: Item): string {
  const kind = item.baseName;
  if (!['Shield', 'Buckler', 'Quiver', 'Focus'].includes(kind)) return kind;
  if (kind === 'Quiver') return 'Blunt Quiver';
  const expected = item.armourStats ?? {};
  const fields = ['armour', 'evasion', 'energyShield', 'ward'] as const;
  const flat = { armour: 0, evasion: 0, energyShield: 0, ward: 0 };
  const increased = { ...flat };
  const labels = { armour: 'Armour', evasion: 'Evasion(?: Rating)?', energyShield: '(?:maximum )?Energy Shield', ward: '(?:Runic )?Ward' };
  for (const raw of [...item.implicits, ...item.explicits]) {
    const line = normalizeStatLineToEn(raw);
    for (const field of fields) {
      const label = labels[field];
      const added = line.match(new RegExp(`^\\+(\\d+) to ${label}$`, 'i'));
      if (added) flat[field] += Number(added[1]);
      const inc = line.match(/^(\d+)% (increased|reduced) (.+)$/i);
      if (inc && !/Global/i.test(inc[3]!) && new RegExp(label, 'i').test(inc[3]!)) {
        increased[field] += Number(inc[1]) * (inc[2]!.toLowerCase() === 'reduced' ? -1 : 1);
      }
    }
  }
  const candidates = listBaseItemsForGame('poe2').filter(({ name, entry }) => {
    if (!entry.armour || /^(?:Advanced|Expert) /.test(name)) return false;
    return kind === 'Focus' ? /Focus$/.test(name) : kind === 'Buckler' ? /Buckler$/.test(name) : /(?:Shield|Targe)$/.test(name);
  });
  let best: { name: string; score: number } | undefined;
  for (const { name, entry } of candidates) {
    let score = 0;
    for (const field of fields) {
      const actual = expected[field] ?? 0;
      const base = entry.armour?.[field] ?? 0;
      if (Boolean(actual) !== Boolean(base)) score += 100;
      const projected = Math.round((base + flat[field]) * (1 + increased[field] / 100) * (1 + item.quality / 100));
      score += Math.abs(projected - actual) / Math.max(1, actual);
    }
    if (expected.blockChance) score += Math.abs((entry.armour?.blockChance ?? 0) - expected.blockChance) / 100;
    if (!best || score < best.score) best = { name, score };
  }
  return best?.name ?? (kind === 'Focus' ? 'Antler Focus' : kind === 'Buckler' ? 'Aegis Buckler' : 'Blacksteel Crest Shield');
}

const RARITY_MAP: Record<string, ItemRarity> = {
  normal: 'NORMAL',
  magic: 'MAGIC',
  rare: 'RARE',
  unique: 'UNIQUE',
  relic: 'UNIQUE',
  普通: 'NORMAL',
  魔法: 'MAGIC',
  稀有: 'RARE',
  传奇: 'UNIQUE',
  暗金: 'UNIQUE',
  古物: 'UNIQUE',
};

const VISCERA_SUBTITLES: Readonly<Record<string, EquipmentSlotId>> = {
  head: 'Head', '头部': 'Head', '頭部': 'Head', torso: 'Body', '躯干': 'Body', '軀幹': 'Body',
  'upper limb': 'Arm', '上肢': 'Arm', 'lower limb': 'Leg', '下肢': 'Leg',
};
const WICKERMAN_ATTACHMENT = /^(?:Take this to the Wickerman in a town or hideout to attach it\.|将此物带到城镇或藏身处的柳条人处安装。|將此物帶到城鎮或藏身處的柳條人處安裝。)$/i;

const VISCERA_BASE_SLOT_OVERRIDES: Readonly<Record<string, EquipmentSlotId>> = {
  'coagulated essence': 'Leg',
  'elemental essence': 'Body',
  'voltaic apparatus': 'Head',
  'defaced bust': 'Head',
  'broken bust': 'Head',
  'terrifying maw': 'Head',
  'spectral hood': 'Head',
  'necromancer\'s mask': 'Head',
  'arachnid fangs': 'Head',
  'gelid fangs': 'Head',
  'chimeral eye': 'Head',
  'engorged eye': 'Head',
  'bat\'s wings': 'Body',
  'diseased wing': 'Body',
  'nightmarish wings of catarina': 'Body',
  'nightmarish wings of lycia': 'Body',
  'golemic stone': 'Body',
  'maven\'s orrery': 'Body',
  'hallowed descry': 'Body',
  'searing exarch\'s descry': 'Body',
  'flaming furnace': 'Body',
  'ursine flesh': 'Body',
  'vulture\'s gut': 'Body',
  'sun-bleached breastplate': 'Body',
  'skeleton wheel': 'Leg',
  'carved haunches': 'Leg',
  'lithic haunches': 'Leg',
  'golden ankh': 'Arm',
  'flaming ribbon': 'Arm',
  'flesh-fused lantern': 'Arm',
  'devourer\'s antenna': 'Arm',
  'heretical tome': 'Arm',
  'incarnation of neglect\'s cube': 'Arm',
  'nightmarish book of depravity': 'Arm',
  'venarius\' scripture': 'Arm',
  'overseer\'s whip': 'Arm',
  'resplendent sceptre': 'Arm',
  'scarecrow\'s pitchfork': 'Arm',
  'ancestor\'s club': 'Arm',
  'osseous talon': 'Arm',
  'osseous scythe': 'Arm',
  'desert sword': 'Arm',
  'lunar bow': 'Arm',
  'scout\'s bow': 'Arm',
};

function inferVisceraSlot(baseName: string): EquipmentSlotId {
  const normalized = baseName.trim().toLowerCase().replace(/^(?:greater|lesser)\s+/i, '');
  const exact = VISCERA_BASE_SLOT_OVERRIDES[normalized];
  if (exact) return exact;
  if (/\b(?:Visage|Head|Horn|Tricorne|Crown|Skull|Eyes?|Brain|Cranial|Fangs?|Bust|Hood|Helm|Mask|Maw|Apparatus)\b|头部|頭部|头|頭|颅|顱|脑|腦|面具|兜帽|王冠|头冠|頭冠|眼|牙/i.test(baseName)) return 'Head';
  if (/\b(?:Torso|Essence|Carapace|Heart|Husk|Pelt|Wings?|Lungs?|Ribcage|Banner|Core|Stomach|Egg\s+Sac|Furnace|Descry|Orrery|Stinger|Breastplate|Flesh|Gut|Stone)\b|躯干|軀幹|胸|心|肺|胃|腹|翼|翅|壳|殼|肋|核|旗/i.test(baseName)) return 'Body';
  if (/\b(?:Arm|Claws?|Hand|Shield|Fist|Blade|Club|Appendage|Sword|Antenna|Ribbon|Lantern|Ankh|Tome|Cube|Bow|Book|Scythe|Talon|Whip|Sceptre|Pitchfork|Scripture)\b|上肢|臂|爪|手|拳|刃|剑|劍|盾|棍|鞭|弓|杖|镰|鐮|书|書|典/i.test(baseName)) return 'Arm';
  if (/\b(?:Leg|Tentacle|Hoof|Foot|Tail|Roots|Haunches|Wheel)\b|下肢|腿|足|脚|腳|蹄|尾|触手|觸手|根|轮|輪/i.test(baseName)) return 'Leg';
  return 'Body';
}

const SLOT_KEYWORDS: Array<{ pattern: RegExp; slot: EquipmentSlotId | 'Any'; weaponType?: WeaponBaseStats['weaponType']; twoHanded?: boolean }> = [
  { pattern: /\bjewel\b|珠宝/i, slot: 'Any' },
  { pattern: /\bgraft\b|uulgraft|eshgraft|xophgraft|tulgraft|chayulagraft/i, slot: 'Graft 1' },
  { pattern: /\b(?:flask|tincture)\b|药剂|酊剂/i, slot: 'Flask 1' },
  { pattern: /\bcharm\b|咒符|护符/i, slot: 'Charm 1' },
  // Jewellery & specific armour slots BEFORE Body Armour (so "Plate Greaves", "Leather Belt", "Chainmail Gauntlets" never match "Plate"/"Leather"/"Mail")
  { pattern: /\b(?:belt|vise|sash|obi)\b|腰带|束带/i, slot: 'Belt' },
  { pattern: /\b(?:ring|signet)\b|戒指|指环/i, slot: 'Ring 1' },
  { pattern: /\b(?:amulet|talisman)\b|项链|护颈|护身符/i, slot: 'Amulet' },
  { pattern: /\b(?:gloves|gauntlets|mitts|bracers|wraps|cuffs|manchettes|handwraps|vambraces|knuckles|gages|fists of stone)\b|手套|护手|手甲|护腕|石拳/i, slot: 'Gloves' },
  { pattern: /\b(?:boots|greaves|sandals|shoes|slippers|sabatons|leggings|sollerets|calkins|buskins|treads|moccasins|footwraps|striders)\b|鞋子|长靴|战靴|便鞋|行靴|护胫|靴/i, slot: 'Boots' },
  { pattern: /\b(?:helmet|circlet|crown|tiara|helm|mask|hood|cap|burgonet|pelt|bascinet|sallet|coif|visage|casque|tricorne|cage|greathelm|barbute|guise|veil|diadem|hat|skullcap)\b|头盔|头环|王冠|冠冕|头冠|之冠|帽|面具|兜帽/i, slot: 'Helmet' },
  { pattern: /\b(?:shield|buckler|focus|quiver|targe|aegis)\b|盾|法器|箭袋/i, slot: 'Weapon 2' },
  // Weapons (strict English word boundaries so "Daggerfoot Shoes" or "Ornate Ringmail" never collide)
  { pattern: /\b(?:wands?|horns?)\b|法杖|魔杖/i, slot: 'Weapon 1', weaponType: 'Wand', twoHanded: false },
  { pattern: /\bquartersta(?:ff|ves)\b|节杖|细杖/i, slot: 'Weapon 1', weaponType: 'Quarterstaff', twoHanded: true },
  { pattern: /\b(?:staff|staves|warstaff|warstaves|runic fork|lathi|gnarled branch|rods?)\b|长杖|符文之叉/i, slot: 'Weapon 1', weaponType: 'Staff', twoHanded: true },
  { pattern: /\b(?:crossbows?|arbalests?|cannons?)\b|战弩|十字弓|弩/i, slot: 'Weapon 1', weaponType: 'Crossbow', twoHanded: true },
  { pattern: /\b(?:bows?|longbow|shortbow|recurve)\b|长弓|弓/i, slot: 'Weapon 1', weaponType: 'Bow', twoHanded: true },
  { pattern: /\bspears?\b|\bglaives?\b|\bpikes?\b|\blances?\b|\bharpoons?\b|\btridents?\b|\bpartisans?\b|战矛|长矛/i, slot: 'Weapon 1', weaponType: 'Sword', twoHanded: false },
  { pattern: /\b(?:daggers?|ambushers?|kris|sai|poignard|stiletto|dirk|skean|knife|trisula)\b|匕首/i, slot: 'Weapon 1', weaponType: 'Dagger', twoHanded: false },
  { pattern: /\b(?:claws?|paws?|stabbers?|fists?|katar|talon|awl|gouger|ripper)\b|爪/i, slot: 'Weapon 1', weaponType: 'Claw', twoHanded: false },
  { pattern: /\b(?:two[\s-]hand(?:ed)? sword|greatsword|longsword|claymore|bastard sword|exquisite blade)\b|双手剑/i, slot: 'Weapon 1', weaponType: 'Sword', twoHanded: true },
  { pattern: /\b(?:swords?|rapier|foil|estoc|sabre|cutlass|scimitar|gladius|falchion|blade|spiritblade|spike)\b|剑/i, slot: 'Weapon 1', weaponType: 'Sword', twoHanded: false },
  { pattern: /\b(?:two[\s-]hand(?:ed)? axe|greataxe|chopper|labrys|fleshripper|poleaxe|halberd|bardiche|woodsplitter)\b|双手斧/i, slot: 'Weapon 1', weaponType: 'Axe', twoHanded: true },
  { pattern: /\b(?:axes?|cleaver|hatchet|tomahawk)\b|斧/i, slot: 'Weapon 1', weaponType: 'Axe', twoHanded: false },
  { pattern: /\b(?:two[\s-]hand(?:ed)? mace|greatmace|greatclub|greathammer|maul|sledgehammer|sledge|piledriver|meatgrinder)\b|双手锤/i, slot: 'Weapon 1', weaponType: 'Mace', twoHanded: true },
  { pattern: /\b(?:maces?|sceptres?|flails?|hammers?|clubs?|gavel|cudgel|bludgeon|morning\s*star|fetish|sekhem|veridical chain)\b|权杖|短杖|连枷|锤/i, slot: 'Weapon 1', weaponType: 'Mace', twoHanded: false },
  // Body Armour (checked after Gloves/Boots/Helmet/Belt/Shield/Weapons)
  { pattern: /\b(?:body armour|robe|garb|plate|regalia|vestments?|vest|coat|tunic|brigandine|doublet|jacket|cuirass|armour|hauberk|lamellar|lamellae|chainmail|ringmail|scalemail|mail|mantle|raiment|leather|dragonscale|wyrmscale|wyvernscale|garment|markings|jerkin|silks|corselet|breastplate|kaftan|shroud|toga|surcoat)\b|胸甲|长袍|战甲|法衣|背心|外衣|护胸|盔甲|束衣/i, slot: 'Body Armour' },
];

function inferSlotAndWeapon(hintText: string, game: GameId = 'poe1'): {
  slotType: EquipmentSlotId | 'Any';
  weaponType?: WeaponBaseStats['weaponType'];
  twoHanded?: boolean;
} {
  const normalizedHint = toSimplifiedZh(hintText);
  if (game === 'poe2' && /Prospero's Coin|普洛斯彼罗的硬币/i.test(normalizedHint)) {
    return { slotType: "Prospero's Coin 1" };
  }
  if (game === 'poe2' && /\btalisman\b|魔符/i.test(normalizedHint) && !/\bamulet\b|项链/i.test(normalizedHint)) {
    return {
      slotType: 'Weapon 1',
      weaponType: 'Talisman',
      twoHanded: true,
    };
  }
  for (const entry of SLOT_KEYWORDS) {
    if (entry.pattern.test(normalizedHint)) {
      return {
        slotType: entry.slot,
        weaponType: entry.weaponType,
        twoHanded: entry.twoHanded,
      };
    }
  }
  return { slotType: 'Any' };
}

function stripAugmented(val: string): string {
  return val
    .replace(/\(augmented\)|\(unmet\)|\(fire\)|\(cold\)|\(lightning\)|\(chaos\)|（已增强）|（已增強）|（未满足）|（未滿足）/gi, '')
    .trim();
}

function parseDamageRange(val: string): [number, number] | null {
  const m = stripAugmented(val).match(/(\d+)\s*(?:-|–|~|至|到)\s*(\d+)/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2])];
}

function parseAllDamageRanges(val: string): Array<[number, number]> {
  const cleaned = stripAugmented(val);
  const ranges: Array<[number, number]> = [];
  const re = /(\d+)\s*(?:-|–|~|至|到)\s*(\d+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(cleaned)) !== null) {
    ranges.push([Number(m[1]), Number(m[2])]);
  }
  return ranges;
}

/**
 * Parses both English and Chinese Path of Exile 1/2 in-game `Ctrl+C` item text
 * as well as Path of Building XML `<Item>` text blocks into a normalized `Item`.
 */
export function parseItemText(
  rawText: string,
  idOverride?: string,
  game: GameId = 'poe1',
  options?: ParseItemOptions,
): Item | null {
  const trimmed = rawText
    .trim()
    .replace(/&apos;|&#39;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&amp;/gi, '&');
  if (!trimmed) return null;

  const modRanges = extractModRanges(trimmed);
  const lines = trimmed
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length === 0) return null;

  let rarity: ItemRarity = 'RARE';
  let itemClassHint = '';
  let quality = 0;
  let sockets: string | undefined;
  let socketCount: number | undefined;
  const runes: string[] = [];
  let catalyst: string | undefined;
  let catalystQuality: number | undefined;
  let levelReq: number | undefined;
  let itemLevel: number | undefined;
  let implicitCountHint: number | null = null;
  let variantListCount = 0;
  let usesVariantGroups = false;
  let allowDuplicateVariants = false;
  let selectedVersion: number | undefined;
  let selectedVariantFromText: number | undefined;
  const selectedAltVariantsFromText: number[] = [];
  const variantGroupSelections = new Map<number, number>();

  const armourStats: ArmourBaseStats = {};
  let hasArmourStats = false;
  let physDamage: [number, number] | null = null;
  let critChance: number | null = null;
  let aps: number | null = null;
  const eleDamage: NonNullable<WeaponBaseStats['elementalDamage']> = {};

  // Split by PoE clipboard separator "--------" if present
  const hasSeparators = lines.some((l) => /^-{4,}$/.test(l));
  const sections: string[][] = [];
  if (hasSeparators) {
    let current: string[] = [];
    for (const line of lines) {
      if (/^-{4,}$/.test(line)) {
        if (current.length > 0) sections.push(current);
        current = [];
      } else {
        current.push(line);
      }
    }
    if (current.length > 0) sections.push(current);
  } else {
    sections.push(lines);
  }

  // Extract header info (Section 0)
  const headerLines = sections[0] ?? [];
  const nameCandidates: string[] = [];
  let bodyStartIdxInFlatLines = 0;

  if (hasSeparators) {
    for (const line of headerLines) {
      const sLine = toSimplifiedZh(line);
      const classMatch = sLine.match(/^(?:Item Class|物品类别|物品种类|物品类型)\s*[:：]\s*(.+)$/i);
      if (classMatch) {
        itemClassHint = classMatch[1]!.trim();
        continue;
      }
      const rarityMatch = sLine.match(/^(?:Rarity|稀\s*有\s*度)\s*[:：]\s*(.+)$/i);
      if (rarityMatch) {
        const key = rarityMatch[1]!.trim().toLowerCase();
        rarity = RARITY_MAP[key] ?? RARITY_MAP[rarityMatch[1]!.trim()] ?? 'RARE';
        continue;
      }
      nameCandidates.push(line);
    }
  } else {
    // Standard Path of Building XML <Item> text format (no "--------" separators):
    // Rarity: RARE -> Line 1: Name -> Line 2: BaseName (for RARE/UNIQUE) -> remaining lines are properties & mods
    let idx = 0;
    while (idx < lines.length) {
      const line = lines[idx]!;
      const sLine = toSimplifiedZh(line);
      const classMatch = sLine.match(/^(?:Item Class|物品类别|物品种类|物品类型)\s*[:：]\s*(.+)$/i);
      if (classMatch) {
        itemClassHint = classMatch[1]!.trim();
        idx++;
        continue;
      }
      const rarityMatch = sLine.match(/^(?:Rarity|稀\s*有\s*度)\s*[:：]\s*(.+)$/i);
      if (rarityMatch) {
        const key = rarityMatch[1]!.trim().toLowerCase();
        rarity = RARITY_MAP[key] ?? RARITY_MAP[rarityMatch[1]!.trim()] ?? 'RARE';
        idx++;
        continue;
      }
      break;
    }
    const expectedHeaderLines = rarity === 'NORMAL' || rarity === 'MAGIC' ? 1 : 2;
    for (let k = 0; k < expectedHeaderLines && idx < lines.length; k++) {
      const candidate = lines[idx]!;
      if (/^(?:Unidentified|未鉴定|未鑑定)$/i.test(candidate)) break;
      if (/^(?:Unique ID|Item Level|Quality|Sockets|LevelReq|Implicits|Armour|Evasion|Energy Shield|Runic Ward|Ward|Physical Damage)\s*[:：]/i.test(candidate)) {
        break;
      }
      nameCandidates.push(candidate);
      idx++;
    }
    bodyStartIdxInFlatLines = idx;
  }

  const isViscera = game === 'poe1' && (/^(?:Viscera|脏器|臟器)$/i.test(itemClassHint) || lines.some(line => WICKERMAN_ATTACHMENT.test(line)));
  const visceraSubtitle = isViscera ? lines.find(line => VISCERA_SUBTITLES[line.toLowerCase()]) : undefined;
  if (isViscera) {
    for (let i = nameCandidates.length - 1; i >= 0; i--) {
      if (VISCERA_SUBTITLES[nameCandidates[i]!.toLowerCase()] || WICKERMAN_ATTACHMENT.test(nameCandidates[i]!)) nameCandidates.splice(i, 1);
    }
  }

  let name = nameCandidates[0] ?? 'Custom Item';
  let baseName = nameCandidates.length >= 2 ? nameCandidates[1]! : name;
  if (rarity === 'NORMAL' || rarity === 'MAGIC') {
    baseName = name;
    if (rarity === 'MAGIC') {
      const canonicalFlaskBase = resolveMagicUtilityFlaskBase(name);
      if (canonicalFlaskBase) {
        baseName = canonicalFlaskBase;
      }
    }
  }
  if (game === 'poe2' && /Prospero's Coin|普洛斯彼[罗羅]的硬[币幣]/i.test(`${itemClassHint} ${baseName}`)) {
    baseName = "Prospero's Coin";
  }
  const unresolvedBaseName = baseName;
  baseName = resolveItemBaseName(baseName, game, itemClassHint);

  const rawStatCandidates: string[] = [];
  const rawTaggedImplicits: string[] = [];
  const implicits: string[] = [];
  const explicits: string[] = [];

  // Process all lines for property metadata & stat lines
  const bodyLines = hasSeparators
    ? sections.slice(1).flatMap((sec, idx) => (idx > 0 ? ['__SEC__', ...sec] : sec))
    : lines.slice(bodyStartIdxInFlatLines);

  let afterImplicitsMarker = false;
  let corrupted = false;
  const rawCollectedSections: string[][] = [[]];

  for (const rawLine of bodyLines) {
    if (rawLine === '__SEC__') {
      if (rawCollectedSections[rawCollectedSections.length - 1]!.length > 0) {
        rawCollectedSections.push([]);
      }
      continue;
    }

    if (isViscera && (VISCERA_SUBTITLES[rawLine.toLowerCase()] || WICKERMAN_ATTACHMENT.test(rawLine))) continue;
    const line = toSimplifiedZh(rawLine);

    // Metadata properties
    const qualMatch = line.match(/^(?:Quality|品质)\s*[:：]\s*\+?(\d+)%?/i);
    if (qualMatch) {
      quality = Number(qualMatch[1]);
      continue;
    }

    const sockMatch = line.match(/^(?:Sockets|插槽)\s*[:：]\s*(.+)$/i);
    if (sockMatch) {
      sockets = sockMatch[1]!.trim();
      const tokens = sockets
        .split(/[\s-]+/)
        .map((t) => t.trim())
        .filter((t) => t.length > 0);
      if (tokens.length > 0) {
        socketCount = tokens.length;
      }
      continue;
    }

    const runeMatch = line.match(/^(?:Rune|符文)\s*[:：]\s*(.+)$/i);
    if (runeMatch) {
      const runeName = runeMatch[1]!
        .trim()
        .replace(/&apos;|&#39;/gi, "'")
        .replace(/&quot;/gi, '"')
        .replace(/&amp;/gi, '&');
      if (runeName && !/^(?:none|无|無)$/i.test(runeName)) {
        runes.push(game === 'poe2' ? resolvePoe2RuneNameToEn(runeName) : runeName);
      }
      continue;
    }

    const catalystMatch = line.match(/^Catalyst\s*[:：]\s*(.+)$/i);
    if (catalystMatch) {
      const catName = catalystMatch[1]!.trim();
      if (catName) catalyst = catName;
      continue;
    }

    const catalystQualMatch = line.match(/^CatalystQuality\s*[:：]\s*\+?(\d+)%?$/i);
    if (catalystQualMatch) {
      catalystQuality = Number(catalystQualMatch[1]);
      continue;
    }

    const itemLvlMatch = line.match(/^(?:Item Level|ItemLevel|物品等级|物品等級)\s*[:：]\s*(\d+)/i);
    if (itemLvlMatch) {
      const parsedIlvl = Number(itemLvlMatch[1]);
      if (Number.isFinite(parsedIlvl) && parsedIlvl > 0) itemLevel = parsedIlvl;
      continue;
    }

    const lvlMatch = line.match(/^(?:(?:LevelReq|Level|等级)\s*[:：]\s*|Requires\s*:?\s*Level\s+)(\d+)/i);
    if (lvlMatch) {
      levelReq = Number(lvlMatch[1]);
      continue;
    }

    const impCountMatch = line.match(/^Implicits\s*[:：]\s*(\d+)$/i);
    if (impCountMatch) {
      implicitCountHint = Number(impCountMatch[1]);
      afterImplicitsMarker = true;
      continue;
    }

    // PoB Variant / Version header lines
    if (/^Variant\s*[:：]\s*/i.test(line)) {
      variantListCount++;
      continue;
    }
    if (/^Version\s*[:：]\s*/i.test(line)) {
      usesVariantGroups = true;
      continue;
    }
    const selVariantMatch = line.match(/^Selected Variant\s*[:：]\s*(\d+)$/i);
    if (selVariantMatch) {
      selectedVariantFromText = Number(selVariantMatch[1]);
      continue;
    }
    const selAltVariantMatch = line.match(
      /^Selected Alt Variant(?:\s+(?:Two|Three|Four|Five))?\s*[:：]\s*(\d+)$/i,
    );
    if (selAltVariantMatch) {
      selectedAltVariantsFromText.push(Number(selAltVariantMatch[1]));
      continue;
    }
    const selVersionMatch = line.match(/^Selected Version\s*[:：]\s*(\d+)$/i);
    if (selVersionMatch) {
      selectedVersion = Number(selVersionMatch[1]);
      usesVariantGroups = true;
      continue;
    }
    const selVariantGroupMatch = line.match(/^Selected Variant Group\s*[:：]\s*(\d+)\s*=\s*(\d+)$/i);
    if (selVariantGroupMatch) {
      variantGroupSelections.set(Number(selVariantGroupMatch[1]), Number(selVariantGroupMatch[2]));
      usesVariantGroups = true;
      continue;
    }
    const dupVarMatch = line.match(/^Allow Duplicate Variants\s*[:：]\s*(true|false)$/i);
    if (dupVarMatch) {
      allowDuplicateVariants = dupVarMatch[1]!.toLowerCase() === 'true';
      continue;
    }

    if (/^(?:Corrupted|Twice Corrupted|已腐化|已污染|双重腐化)$/i.test(line)) {
      corrupted = true;
      continue;
    }

    const qualModMatch = line.match(/^((?:Quality|品质)\s*[（(][^)）]+[)）])\s*[:：]\s*(.*)$/i);
    if (qualModMatch) {
      const parsed = parseCatalystQualityProperty(qualModMatch[1]!, qualModMatch[2]);
      if (parsed) {
        catalyst ??= parsed.catalyst;
        catalystQuality ??= parsed.catalystQuality;
      } else {
        const fallbackQ = qualModMatch[2]?.match(/\+?(\d+)/);
        if (fallbackQ && !quality) quality = Number(fallbackQ[1]);
      }
      continue;
    }

    if (
      /^(?:Unique ID|Requirements|需求|Item Level|物品等级|Requires|需求等级|Note|备注|Weapon Range|攻击范围|Limited to|仅限|Radius|影响范围|ArmourBasePercentile|EvasionBasePercentile|EnergyShieldBasePercentile|WardBasePercentile|<ModRange\b)/i.test(line) ||
      /^(?:Rune|符文|Crafted|Prefix|Suffix|League|Source|Upgrade|Unreleased|Catalyst|CatalystQuality|Cluster Jewel Skill|Cluster Jewel Node Count|Talisman Tier|Memory Strands|Graftblood|Intangibility|Charm Slots|Has Alt Variant(?:\s+(?:Two|Three|Four|Five))?|Allow Duplicate Variants|Has Variants|Selected Variants)\s*[:：]/i.test(line) ||
      /^(?:Str|Dex|Int|Strength|Dexterity|Intelligence|力量|敏捷|智慧|Class|职业)\s*[:：]\s*\d+/i.test(line) ||
      /^(?:Unidentified|未鉴定|未鑑定|Mirrored|已复制|已複製|Split|已分裂|Sanctified|已圣化|已聖化|Historic|Foulborn Unique|Foil Unique(?:\s*\([^)]*\))?|Synthesised Item|追忆物品|追憶物品|Fractured Item|分裂物品|破溃物品|破潰物品|Searing Exarch Item|Eater of Worlds Item|Shaper Item|Elder Item|Crusader Item|Hunter Item|Redeemer Item|Warlord Item)$/i.test(line)
    ) {
      continue;
    }

    // Defensive base stats (header properties before `Implicits:` only; skip stray post-Implicits
    // summary lines such as `Runic Ward: 106` on Runeforged Fists of Stone so they do not double-count)
    const armMatch = line.match(/^(?:Armour|护甲值|护甲)\s*[:：]\s*(\d+)/i);
    if (armMatch) {
      if (!afterImplicitsMarker) {
        armourStats.armour = Number(armMatch[1]);
        hasArmourStats = true;
      }
      continue;
    }
    const evaMatch = line.match(/^(?:Evasion Rating|Evasion|闪避值|闪避)\s*[:：]\s*(\d+)/i);
    if (evaMatch) {
      if (!afterImplicitsMarker) {
        armourStats.evasion = Number(evaMatch[1]);
        hasArmourStats = true;
      }
      continue;
    }
    const esMatch = line.match(/^(?:Energy Shield|能量护盾)\s*[:：]\s*(\d+)/i);
    if (esMatch) {
      if (!afterImplicitsMarker) {
        armourStats.energyShield = Number(esMatch[1]);
        hasArmourStats = true;
      }
      continue;
    }
    const wardMatch = line.match(/^(?:Runic Ward|Ward|符文结界|结界)\s*[:：]\s*(\d+)/i);
    if (wardMatch) {
      if (!afterImplicitsMarker) {
        armourStats.ward = Number(wardMatch[1]);
        hasArmourStats = true;
      }
      continue;
    }
    const blkMatch = line.match(/^(?:Chance to Block|Block Chance|格挡几率|格挡率)\s*[:：]\s*(\d+)%/i);
    if (blkMatch) {
      if (!afterImplicitsMarker) {
        armourStats.blockChance = Number(blkMatch[1]);
        hasArmourStats = true;
      }
      continue;
    }
    const spiritPropMatch = line.match(/^(?:Spirit|精魂)\s*[:：]\s*\+?(\d+)/i);
    if (spiritPropMatch) {
      implicits.push(`+${Number(spiritPropMatch[1])} to Spirit`);
      continue;
    }

    // Weapon base stats
    const physMatch = line.match(/^(?:Physical Damage|物理伤害)\s*[:：]\s*(.+)$/i);
    if (physMatch) {
      physDamage = parseDamageRange(physMatch[1]!);
      continue;
    }
    const fireDmgMatch = line.match(/^(?:Fire Damage|火焰伤害)\s*[:：]\s*(.+)$/i);
    if (fireDmgMatch) {
      const range = parseDamageRange(fireDmgMatch[1]!);
      if (range) eleDamage.Fire = range;
      continue;
    }
    const coldDmgMatch = line.match(/^(?:Cold Damage|冰霜伤害|冰冷伤害)\s*[:：]\s*(.+)$/i);
    if (coldDmgMatch) {
      const range = parseDamageRange(coldDmgMatch[1]!);
      if (range) eleDamage.Cold = range;
      continue;
    }
    const lightDmgMatch = line.match(/^(?:Lightning Damage|闪电伤害)\s*[:：]\s*(.+)$/i);
    if (lightDmgMatch) {
      const range = parseDamageRange(lightDmgMatch[1]!);
      if (range) eleDamage.Lightning = range;
      continue;
    }
    const chaosDmgMatch = line.match(/^(?:Chaos Damage|混沌伤害)\s*[:：]\s*(.+)$/i);
    if (chaosDmgMatch) {
      const range = parseDamageRange(chaosDmgMatch[1]!);
      if (range) eleDamage.Chaos = range;
      continue;
    }
    const eleMatch = line.match(/^(?:Elemental Damage|元素伤害)\s*[:：]\s*(.+)$/i);
    if (eleMatch) {
      const ranges = parseAllDamageRanges(eleMatch[1]!);
      const slots: Array<'Fire' | 'Cold' | 'Lightning'> = ['Fire', 'Cold', 'Lightning'];
      ranges.forEach((r, idx) => {
        const target = slots[idx] ?? 'Lightning';
        const prev = eleDamage[target];
        eleDamage[target] = prev ? [prev[0] + r[0], prev[1] + r[1]] : r;
      });
      continue;
    }
    const critMatch = line.match(/^(?:Critical Strike Chance|Critical Hit Chance|攻击暴击率|暴击几率|暴击率)\s*[:：]\s*(\d+(?:\.\d+)?)%/i);
    if (critMatch) {
      critChance = Number(critMatch[1]);
      continue;
    }
    const apsMatch = line.match(/^(?:Attacks per Second|每秒攻击次数)\s*[:：]\s*(\d+(?:\.\d+)?)/i);
    if (apsMatch) {
      aps = Number(apsMatch[1]);
      continue;
    }

    // Skip standalone weapon class lines like "Wand" or "One Handed Sword" (only before Implicits marker!)
    if (
      !afterImplicitsMarker &&
      /^(?:(?:One Handed|Two Handed)\s+(?:Sword|Axe|Mace|Staff)|Bow|Bows|Wand|Wands|Staff|Staves|Warstaff|Warstaves|Quarterstaff|Quarterstaves|Crossbow|Crossbows|Spear|Spears|Sceptre|Sceptres|Flail|Flails|Dagger|Daggers|Rune Dagger|Claw|Claws|Talisman|Talismans|单手剑|单手斧|单手锤|双手剑|双手斧|双手锤|弓|法杖|魔杖|细杖|长杖|权杖|战矛|战弩|十字弓|爪|匕首|魔符)$/i.test(
        line.trim(),
      )
    ) {
      itemClassHint = itemClassHint || line.trim();
      continue;
    }

    // Preserve section boundaries here; clipboard flavour is handled after grouping.
    const isImplicitTag = /\((?:implicit|enchant|rune)\)|(?:（|\()(?:基底|固有|固定|附魔|符文)(?:）|\))/i.test(line);

    if (afterImplicitsMarker && implicitCountHint !== null) {
      rawStatCandidates.push(line);
    } else if (isImplicitTag) {
      rawTaggedImplicits.push(line);
    } else {
      rawCollectedSections[rawCollectedSections.length - 1]!.push(line);
    }
  }

  // Resolve active unique variants (PoB `<Item variant="...">` / `Selected Variant: N` / `Variant:` list)
  const resolvedPrimaryVariant =
    options?.variant ??
    selectedVariantFromText ??
    (variantListCount > 0 ? variantListCount : undefined);
  const resolvedAltVariants =
    options?.variantAlts ?? selectedAltVariantsFromText;
  const selectedVariantList: number[] = [];
  if (resolvedPrimaryVariant !== undefined && Number.isFinite(resolvedPrimaryVariant)) {
    selectedVariantList.push(resolvedPrimaryVariant);
  }
  for (const alt of resolvedAltVariants) {
    if (Number.isFinite(alt) && alt > 0) {
      selectedVariantList.push(alt);
    }
  }
  const activeVariants = new Set<number>(selectedVariantList);
  const variantSelection: ItemVariantSelection = {
    activeVariants,
    usesVariantGroups,
    selectedVersion,
    variantGroupSelections,
  };

  const getDuplicateVariantRepeatCount = (rawLine: string): number => {
    if (!allowDuplicateVariants || selectedVariantList.length <= 1) return 1;
    const m = rawLine.match(/\{variant:([\d,\s]+)\}/i);
    if (!m?.[1]) return 1;
    const lineVariants = new Set(
      m[1]
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isFinite(n)),
    );
    let matches = 0;
    for (const v of selectedVariantList) {
      if (lineVariants.has(v)) matches++;
    }
    return Math.max(1, matches);
  };

  let runeImplicitsCount = 0;
  const isRuneLine = (rawLine: string): boolean => /\{rune\}|\(rune\)|（符文）/i.test(rawLine);

  const POE1_CATALYST_TAG_GROUPS: Readonly<Record<string, readonly string[]>> = {
    'physical and chaos damage': ['physical_damage', 'chaos_damage', 'physical', 'chaos'],
    'elemental damage': ['jewellery_elemental', 'elemental_damage', 'elemental'],
    'defences': ['jewellery_defense', 'defences', 'armour', 'evasion', 'energyshield'],
    'resistances': ['jewellery_resistance', 'elemental_resistance', 'chaos_resistance', 'resistance'],
    'attributes': ['jewellery_attribute', 'attribute'],
    'lightning damage': ['lightning_damage', 'lightning'],
    'fire damage': ['fire_damage', 'fire'],
    'cold damage': ['cold_damage', 'cold'],
    'chaos damage': ['chaos_damage', 'chaos'],
    'physical damage': ['physical_damage', 'physical'],
    abrasive: ['attack'],
    attack: ['attack'],
    accelerating: ['speed'],
    speed: ['speed'],
    dextral: ['suffix'],
    suffix: ['suffix'],
    fertile: ['resource', 'life', 'mana'],
    'life and mana': ['resource', 'life', 'mana'],
    imbued: ['caster'],
    caster: ['caster'],
    intrinsic: ['jewellery_attribute', 'attribute'],
    attribute: ['jewellery_attribute', 'attribute'],
    noxious: ['physical_damage', 'chaos_damage', 'physical', 'chaos'],
    'physical and chaos': ['physical_damage', 'chaos_damage', 'physical', 'chaos'],
    prismatic: ['jewellery_resistance', 'elemental_resistance', 'chaos_resistance', 'resistance'],
    resistance: ['jewellery_resistance', 'elemental_resistance', 'chaos_resistance', 'resistance'],
    sinistral: ['prefix'],
    prefix: ['prefix'],
    tempering: ['jewellery_defense', 'defences', 'armour', 'evasion', 'energyshield'],
    defence: ['jewellery_defense', 'defences', 'armour', 'evasion', 'energyshield'],
    turbulent: ['jewellery_elemental', 'elemental_damage', 'elemental'],
    elemental: ['jewellery_elemental', 'elemental_damage', 'elemental'],
    unstable: ['critical'],
    critical: ['critical'],
  };
  const POE2_CATALYST_TAG_GROUPS: Readonly<Record<string, readonly string[]>> = {
    'physical and chaos damage': ['physical_damage', 'chaos_damage', 'physical', 'chaos'],
    'elemental damage': ['jewellery_elemental', 'elemental_damage', 'elemental'],
    'defences': ['jewellery_defense', 'defences', 'armour', 'evasion', 'energyshield'],
    'resistances': ['jewellery_resistance', 'elemental_resistance', 'chaos_resistance', 'resistance'],
    'attributes': ['jewellery_attribute', 'attribute'],
    'lightning damage': ['lightning_damage', 'lightning'],
    'fire damage': ['fire_damage', 'fire'],
    'cold damage': ['cold_damage', 'cold'],
    'chaos damage': ['chaos_damage', 'chaos'],
    'physical damage': ['physical_damage', 'physical'],
    flesh: ['life'],
    life: ['life'],
    neural: ['mana'],
    mana: ['mana'],
    carapace: ['defences', 'armour', 'evasion', 'energyshield'],
    defence: ['defences', 'armour', 'evasion', 'energyshield'],
    "uul-netol's": ['physical'],
    'uul-netol': ['physical'],
    physical: ['physical'],
    "xoph's": ['fire'],
    xoph: ['fire'],
    fire: ['fire'],
    "tul's": ['cold'],
    tul: ['cold'],
    cold: ['cold'],
    "esh's": ['lightning'],
    esh: ['lightning'],
    lightning: ['lightning'],
    "chayula's": ['chaos'],
    chayula: ['chaos'],
    chaos: ['chaos'],
    reaver: ['attack'],
    attack: ['attack'],
    sibilant: ['caster'],
    caster: ['caster'],
    skittering: ['speed'],
    speed: ['speed'],
    adaptive: ['attribute'],
    attribute: ['attribute'],
    necrotic: ['minion'],
    minion: ['minion'],
  };
  const normCatalystKey = catalyst
    ? catalyst.trim().toLowerCase().replace(/\s*modifiers\s*$/i, '')
    : '';
  const activeCatalystTags =
    normCatalystKey && catalystQuality && catalystQuality > 0
      ? (game === 'poe2' ? POE2_CATALYST_TAG_GROUPS : POE1_CATALYST_TAG_GROUPS)[normCatalystKey]
      : undefined;

  const resolveAndNormalizeModLine = (rawLine: string, rawModIndex?: number): string | null => {
    if (/\{disabled\}/i.test(rawLine) || /^\s*\/\//.test(rawLine)) {
      return null;
    }
    if (!shouldIncludeVariantLine(rawLine, variantSelection)) {
      return null;
    }
    if (isRuneLine(rawLine)) {
      runeImplicitsCount++;
    }
    const isUnscalable = /\{unscalable\}|\bunscalable value\b/i.test(rawLine) || UNSCALABLE_VALUE_SUFFIX.test(rawLine);
    rawLine = rawLine.replace(UNSCALABLE_VALUE_SUFFIX, '');
    const inlineRanges = parseModLineRangeTag(rawLine);
    const modRangeOverride =
      inlineRanges ?? (rawModIndex !== undefined ? modRanges.get(rawModIndex) : undefined);
    // PoE 2 `{corruptedRange:X}` (upstream PoB2 ItemTools.lua baseValueScalar) and
    // PoE 1/2 Catalyst scaling (upstream PoB Item.lua:1198 `itemLib.applyRange`):
    // - When a line has `(min-max)` ranges, scale ONLY the interpolated range values (never fixed
    //   divisors like `per 100 Maximum Mana` or `every 10 Intelligence`).
    // - When a Catalyst-tagged trade-exported line has NO `(min-max)` ranges, scale its numeric
    //   values while still skipping non-scalable divisors/limits/durations (`per N`, `every N`,
    //   `up to N`, `for N seconds`, etc.).
    const hasExplicitRange = /\(-?\d+(?:\.\d+)?--?\d+(?:\.\d+)?\)/.test(rawLine);
    const corruptedRangeMatch = rawLine.match(/\{corruptedRange:([+-]?\d+(?:\.\d+)?)\}/i);
    const corruptedRangeScalar = corruptedRangeMatch ? Number(corruptedRangeMatch[1]) : 1;
    const applyCorruptedScale =
      !isUnscalable &&
      hasExplicitRange &&
      Number.isFinite(corruptedRangeScalar) &&
      corruptedRangeScalar > 0 &&
      corruptedRangeScalar !== 1;
    let catMult = 1;
    if (!isUnscalable && activeCatalystTags && catalystQuality) {
      const mTags = rawLine.match(/\{tags:([^}]*)\}/i);
      const lineTags = mTags?.[1]
        ? mTags[1]
            .toLowerCase()
            .split(',')
            .map((t) => t.trim())
        : [];
      if (/\{prefix\}/i.test(rawLine)) lineTags.push('prefix');
      if (/\{suffix\}/i.test(rawLine)) lineTags.push('suffix');
      // Upstream PoB1 `Classes/Item.lua:36`: Catalyst scaling strictly requires matching
      // explicit tags (`{tags:...}` / `{prefix}` / `{suffix}`). Untagged lines (in-game
      // copies and already-baked lines emitted by `formatItemToPobText`) must NEVER be
      // rescaled, guaranteeing idempotent `parse -> format -> parse` round-trips.
      if (lineTags.length > 0 && activeCatalystTags.some((ct) => lineTags.includes(ct))) {
        catMult = 1 + catalystQuality / 100;
      }
    }
    let interpolated: string;
    if ((applyCorruptedScale || catMult !== 1) && hasExplicitRange) {
      const ranges =
        typeof modRangeOverride === 'number' && Number.isFinite(modRangeOverride)
          ? [modRangeOverride]
          : Array.isArray(modRangeOverride) && modRangeOverride.length > 0
            ? modRangeOverride
            : [0.5];
      let rangeIdx = 0;
      const preScaled = rawLine.replace(
        /([+-]?)\((-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)\)/g,
        (_full, sign: string, minStr: string, maxStr: string) => {
          const r = ranges[rangeIdx] ?? ranges[0] ?? 0.5;
          rangeIdx++;
          const min = Number(minStr);
          const max = Number(maxStr);
          const minDec = minStr.includes('.') ? minStr.length - minStr.indexOf('.') - 1 : 0;
          const maxDec = maxStr.includes('.') ? maxStr.length - maxStr.indexOf('.') - 1 : 0;
          const decimals = Math.max(minDec, maxDec);
          const factor = Math.pow(10, decimals);
          let val = Math.round((min + (max - min) * r) * factor) / factor;
          if (sign === '-') val = -val;
          if (applyCorruptedScale) {
            val = Math.round(val * corruptedRangeScalar * factor) / factor;
          }
          if (catMult !== 1) {
            val = Math.trunc(val * catMult * factor + Math.sign(val) * 1e-9) / factor;
          }
          const formatted = decimals > 0 ? val.toFixed(decimals).replace(/\.?0+$/, '') : String(val);
          return sign === '+' && val > 0 ? `+${formatted}` : formatted;
        },
      );
      interpolated = interpolateModRanges(preScaled, modRangeOverride);
    } else if (catMult !== 1 && !hasExplicitRange) {
      // Plain trade-exported Catalyst-tagged line without `(min-max)` ranges:
      // strip leading `{...}` tags before scanning numbers so `{variant:1}` isn't scaled,
      // and skip non-scalable divisors/limits/durations (`per 100`, `every 10`, `for 4 seconds`, etc.).
      const tagPrefixMatch = rawLine.match(/^((?:\{[^}]+\}\s*)+)/);
      const tagPrefix = tagPrefixMatch ? tagPrefixMatch[1]! : '';
      const body = rawLine.slice(tagPrefix.length);
      const scaledBody = body.replace(
        /([+-]?)(\d+(?:\.\d+)?)/g,
        (full, sign: string, numStr: string, offset: number, src: string) => {
          const before = src.slice(Math.max(0, offset - 20), offset);
          const after = src.slice(offset + full.length, offset + full.length + 14);
          if (
            /\b(?:per|every|up to|for|within|over|last|past|at least|at most|maximum of)\s+$/i.test(before) ||
            /^\s*(?:seconds?|metres?|meters?|stacks?|times?|enemies|allies)\b/i.test(after)
          ) {
            return full;
          }
          const decimals = numStr.includes('.') ? numStr.length - numStr.indexOf('.') - 1 : 0;
          const factor = Math.pow(10, decimals);
          let val = Number(numStr);
          if (sign === '-') val = -val;
          val = Math.trunc(val * catMult * factor + Math.sign(val) * 1e-9) / factor;
          const formatted = decimals > 0 ? val.toFixed(decimals).replace(/\.?0+$/, '') : String(val);
          return sign === '+' && val > 0 ? `+${formatted}` : formatted;
        },
      );
      interpolated = interpolateModRanges(tagPrefix + scaledBody, modRangeOverride);
    } else {
      interpolated = interpolateModRanges(rawLine, modRangeOverride);
    }
    let prefixTags = '';
    if (options?.preserveCraftTags) {
      if (/\{fractured\}|[（(](?:fractured|分裂|破溃|破潰|已锁定|已鎖定|锁定|鎖定)[）)]/i.test(rawLine)) prefixTags += '{fractured}';
      if (/\{crafted\}|[（(](?:crafted|工艺|工藝)[）)]/i.test(rawLine)) prefixTags += '{crafted}';
      if (/\{desecrated\}|[（(](?:desecrated|渎灵|瀆靈|亵渎|褻瀆|褻渎|深渊|深淵)[）)]/i.test(rawLine)) prefixTags += '{desecrated}';
    }
    interpolated = interpolated.replace(
      /\s*[（(](?:fractured|分裂|破溃|破潰|已锁定|已鎖定|锁定|鎖定|crafted|工艺|工藝|desecrated|渎灵|瀆靈|亵渎|褻瀆|褻渎|深渊|深淵|implicit|enchant|rune|基底|固有|固定|附魔|符文)[）)]/gi,
      '',
    );
    const normalized = normalizeStatLineToEn(interpolated);
    if (!normalized) return null;
    return prefixTags ? normalized.split(/\r?\n/).filter(Boolean).map(line => prefixTags + line).join('\n') : normalized;
  };

  const mergeWrappedModLines = (rawLines: readonly string[]): string[] => {
    const merged: string[] = [];
    const danglingEndRe =
      /\b(?:for|per|between|while|among|with|from|into|of|to|an|or|and|is|are|as|than|their|your|if|when|until|without|containing|instead grants \d+(?:\.\d+)?% increased Melee)$/i;
    for (const raw of rawLines) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      if (
        merged.length > 0 &&
        !trimmed.startsWith('<') &&
        !/^(?:Corrupted|Mirrored|Split|Unidentified|Fractured|Synthesised|Grants\s+Skill:|Allocates\s)/i.test(trimmed)
      ) {
        const prev = merged[merged.length - 1]!;
        if (!trimmed.startsWith('{')) {
          const startsLower = /^[a-z]/.test(trimmed);
          const endsDangling = danglingEndRe.test(prev.replace(/\s+$/, ''));
          if (startsLower || endsDangling) {
            merged[merged.length - 1] = `${prev.replace(/\s+$/, '')} ${trimmed}`;
            continue;
          }
        } else {
          // Handle PoB wrapped rune/enchant lines where both halves carry the identical leading tag prefix
          // (e.g. `{enchant}{rune}Bonded: ... to gain an` + `{enchant}{rune}additional Elemental Infusion...`)
          const prevTagPrefix = prev.match(/^((?:\{[^}]+\})+)/)?.[1] ?? '';
          const curTagPrefix = trimmed.match(/^((?:\{[^}]+\})+)/)?.[1] ?? '';
          if (prevTagPrefix && curTagPrefix === prevTagPrefix) {
            const prevBody = prev.slice(prevTagPrefix.length).replace(/\s+$/, '');
            const curBody = trimmed.slice(curTagPrefix.length).trim();
            if (curBody && (/^[a-z]/.test(curBody) || danglingEndRe.test(prevBody))) {
              merged[merged.length - 1] = `${prevTagPrefix}${prevBody} ${curBody}`;
              continue;
            }
          }
        }
      }
      merged.push(raw);
    }
    return merged;
  };

  for (const rawImp of rawTaggedImplicits) {
    const normalized = resolveAndNormalizeModLine(rawImp);
    if (!normalized) continue;
    const count = getDuplicateVariantRepeatCount(rawImp);
    for (let r = 0; r < count; r++) implicits.push(normalized);
  }

  if (implicitCountHint !== null) {
    const joinedCandidates = mergeWrappedModLines(rawStatCandidates);
    for (let i = 0; i < joinedCandidates.length; i++) {
      const rawLine = joinedCandidates[i]!;
      const normalized = resolveAndNormalizeModLine(rawLine, i + 1);
      if (!normalized) continue;
      const count = getDuplicateVariantRepeatCount(rawLine);
      for (let r = 0; r < count; r++) {
        if (i < implicitCountHint) {
          implicits.push(normalized);
        } else {
          explicits.push(normalized);
        }
      }
    }
  } else {
    let modIdx = 1;
    const nonEmptySections = rawCollectedSections
      .map((sec) => {
        const out: string[] = [];
        const hasAdvancedModHeader = sec.some(line => ADVANCED_MOD_HEADER_LINE.test(line.trim()));
        // Advanced copies put modifier metadata on standalone lines. Those lines
        // must not affect section classification or wrapped-line joining.
        const sectionLines = game === 'poe2' && hasSeparators
          ? sec.filter(line => line.replace(/\{[^}]+\}/g, '').trim())
          : sec;
        for (const rawLine of mergeWrappedModLines(sectionLines)) {
          const normalized = resolveAndNormalizeModLine(rawLine, modIdx++);
          if (!normalized) continue;
          const count = getDuplicateVariantRepeatCount(rawLine);
          for (let r = 0; r < count; r++) out.push(normalized);
        }
        return { lines: out, hasAdvancedModHeader };
      })
      .filter((s) => s.lines.length > 0);
    if (game === 'poe2' && hasSeparators) {
      let explicitStarted = false;
      const lastIndex = nonEmptySections.length - 1;
      for (let i = 0; i < nonEmptySections.length; i++) {
        const { lines: section, hasAdvancedModHeader } = nonEmptySections[i]!;
        const isLast = i === lastIndex;
        const nextSection = nonEmptySections[i + 1];
        const nextIsTrailingFlavour =
          i + 1 === lastIndex &&
          Boolean(nextSection) &&
          isTrailingClipboardFlavourSection(nextSection!.lines, nextSection!.hasAdvancedModHeader);
        if (!explicitStarted && section.every(line => GRANTED_SKILL_LINE.test(line))) {
          // Sceptre Spirit and rune implicits may already exist. A dedicated
          // skill section is still implicit; a mixed section stays explicit.
          implicits.push(...section);
        } else if (explicitStarted && isLast && isTrailingClipboardFlavourSection(section, hasAdvancedModHeader)) {
          continue;
        } else if (
          !explicitStarted && implicits.length === 0 && i === 0 && section.length <= 2 &&
          nextSection && !nextIsTrailingFlavour &&
          !section.some(line => GRANTED_SKILL_LINE.test(line))
        ) {
          // Retain the existing untagged implicit-section heuristic, but do not
          // mistake a lone explicit followed by trailing flavour for an implicit.
          implicits.push(...section);
        } else {
          explicits.push(...section);
          explicitStarted = true;
        }
      }
    } else if (nonEmptySections.length >= 2 && implicits.length === 0) {
      // Heuristic: if first mod section has <= 2 lines, treat as implicits and last as explicits
      if (nonEmptySections[0]!.lines.length <= 2) {
        implicits.push(...nonEmptySections[0]!.lines);
        for (let i = 1; i < nonEmptySections.length; i++) {
          explicits.push(...nonEmptySections[i]!.lines);
        }
      } else {
        for (const sec of nonEmptySections) {
          explicits.push(...sec.lines);
        }
      }
    } else {
      for (const sec of nonEmptySections) {
        explicits.push(...sec.lines);
      }
    }
  }

  // Prioritize official Item Class + Base Name before item display Name so rare random titles
  // containing words like "Shield" or "Focus" never misclassify Helmets/Body Armours/Gloves/Boots.
  const primarySlotHint = `${itemClassHint} ${baseName}`.trim();
  let inferred = isViscera
    ? { slotType: visceraSubtitle ? VISCERA_SUBTITLES[visceraSubtitle.toLowerCase()]! : inferVisceraSlot(baseName) }
    : inferSlotAndWeapon(primarySlotHint, game);
  if (inferred.slotType === 'Any' && name && name !== baseName) {
    inferred = inferSlotAndWeapon(name, game);
  }
  const explicitWeaponInHeader = Boolean(
    physDamage || Object.keys(eleDamage).length > 0 || aps !== null || critChance !== null,
  );
  const explicitArmourInHeader = hasArmourStats;
  const lookupBaseStats = (qual: number) => {
    const direct = getBaseItemStats(baseName, qual, game);
    if (direct) return direct;
    const stripped = baseName.replace(/^(?:Superior|Synthesised|Fractured)\s+/i, '').trim();
    if (stripped && stripped !== baseName) {
      return getBaseItemStats(stripped, qual, game);
    }
    return undefined;
  };
  const directRawOfficialBase = getBaseItemStats(baseName, 0, game);
  const rawOfficialBase = lookupBaseStats(0);
  // Only recompute PoE 2 XML local stats when `localItem.ts` can resolve the exact `baseName` directly
  // (e.g. `Superior Soldier Cuirass` carries precomputed `Armour: 961` and cannot be looked up verbatim in localItem.ts).
  const recomputePoe2XmlLocal =
    game === 'poe2' && !hasSeparators && (unresolvedBaseName === baseName || isPoe2RenamedOldBase(unresolvedBaseName)) && Boolean(directRawOfficialBase?.armour || directRawOfficialBase?.weapon);
  const localStatsPrecomputed = recomputePoe2XmlLocal
    ? false
    : explicitWeaponInHeader || explicitArmourInHeader;
  const officialBase = localStatsPrecomputed ? lookupBaseStats(quality) : rawOfficialBase;

  if (officialBase?.weapon) {
    inferred = {
      slotType: inferred.slotType === 'Any' ? 'Weapon 1' : inferred.slotType,
      weaponType: officialBase.weapon.weaponType ?? inferred.weaponType,
      twoHanded: officialBase.weapon.twoHanded ?? inferred.twoHanded,
    };
  } else if (officialBase?.armour?.blockChance !== undefined && inferred.slotType === 'Any') {
    inferred = { slotType: 'Weapon 2' };
  }

  let weaponStats: WeaponBaseStats | undefined;
  if (explicitWeaponInHeader) {
    weaponStats = {
      physicalMin: physDamage?.[0] ?? officialBase?.weapon?.physicalMin ?? 10,
      physicalMax: physDamage?.[1] ?? officialBase?.weapon?.physicalMax ?? 20,
      elementalDamage: Object.keys(eleDamage).length > 0 ? eleDamage : undefined,
      attacksPerSecond: aps ?? officialBase?.weapon?.attacksPerSecond ?? 1.2,
      critChance: critChance ?? officialBase?.weapon?.critChance ?? 6,
      weaponType: officialBase?.weapon?.weaponType ?? inferred.weaponType ?? 'Sword',
      twoHanded: officialBase?.weapon?.twoHanded ?? inferred.twoHanded ?? false,
    };
  } else if (officialBase?.weapon) {
    weaponStats = { ...officialBase.weapon };
  }

  // Merge official base armour/evasion/ES stats if item text omitted explicit defense lines.
  // Also preserve shield base `blockChance` when XML provides Armour/Evasion/ES without `Chance to Block:`.
  if (!hasArmourStats && officialBase?.armour) {
    Object.assign(armourStats, officialBase.armour);
    hasArmourStats = true;
  } else if (
    hasArmourStats &&
    armourStats.blockChance === undefined &&
    officialBase?.armour?.blockChance !== undefined
  ) {
    armourStats.blockChance = officialBase.armour.blockChance;
  }

  if (game === 'poe2' && runes.length === 0 && socketCount && hasSeparators) {
    const pastedRunes = rawTaggedImplicits.filter(isRuneLine).map(line => normalizeStatLineToEn(line));
    runes.push(...inferPastedPoe2Runes(baseName, socketCount, pastedRunes, [...implicits, ...explicits]));
  }
  const isChineseName = /[\u4e00-\u9fff]/.test(name);
  const rawFilledSockets = Math.max(runes.length, runeImplicitsCount);
  const filledSocketCount =
    socketCount !== undefined
      ? Math.min(rawFilledSockets, socketCount)
      : rawFilledSockets > 0
        ? rawFilledSockets
        : undefined;

  return {
    id: idOverride ?? `item_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name,
    nameZh: isChineseName ? name : undefined,
    baseName,
    baseNameZh: /[\u4e00-\u9fff]/.test(baseName) ? baseName : undefined,
    rarity,
    slotType: inferred.slotType,
    quality,
    sockets,
    ...(socketCount !== undefined ? { socketCount } : {}),
    ...(filledSocketCount !== undefined ? { filledSocketCount } : {}),
    ...(runes.length > 0 ? { runes } : {}),
    ...(catalyst ? { catalyst } : {}),
    ...(catalystQuality !== undefined ? { catalystQuality } : {}),
    levelReq,
    ...(itemLevel !== undefined ? { itemLevel } : {}),
    weaponStats,
    armourStats: hasArmourStats ? armourStats : undefined,
    implicits: implicits.flatMap(line => line.split(/\r?\n/).filter(Boolean)),
    explicits: explicits.flatMap(line => line.split(/\r?\n/).filter(Boolean)),
    rawText: trimmed,
    ...(corrupted ? { corrupted: true } : {}),
    ...(resolvedPrimaryVariant !== undefined ? { variant: resolvedPrimaryVariant } : {}),
    ...(selectedVariantFromText !== undefined ? { selectedVariant: selectedVariantFromText } : {}),
    localStatsPrecomputed,
  };
}

function coerceItemModStrings(input: unknown, depth = 0): string[] {
  if (depth > 4 || input === null || input === undefined) return [];
  if (typeof input === 'string') return input ? [input] : [];
  if (Array.isArray(input)) {
    const out: string[] = [];
    for (const entry of input) {
      out.push(...coerceItemModStrings(entry, depth + 1));
    }
    return out;
  }
  if (typeof input === 'object') {
    const obj = input as Record<string, unknown>;
    for (const key of ['description', 'text', 'mod', 'value'] as const) {
      const candidate = obj[key];
      if (typeof candidate === 'string' && candidate.trim()) {
        return [candidate];
      }
    }
    for (const key of ['mods', 'stats', 'values'] as const) {
      const candidate = obj[key];
      if (Array.isArray(candidate)) {
        return coerceItemModStrings(candidate, depth + 1);
      }
    }
  }
  return [];
}

/**
 * Formats a normalized Item into Path of Building's canonical `<Item>` text format.
 */
export function formatItemToPobText(item: Item, game: GameId = 'poe1'): string {
  const safeBaseName = typeof item.baseName === 'string' ? item.baseName : '';
  const safeName = typeof item.name === 'string' ? item.name : safeBaseName;
  const safeRarity = item.rarity ?? 'NORMAL';
  const safeRunes = Array.isArray(item.runes)
    ? item.runes.filter((rune): rune is string => typeof rune === 'string' && rune.length > 0)
    : [];
  const canonicalBase = game === 'poe2'
    ? resolveGenericPoe2ExportBase({ ...item, name: safeName, baseName: resolveItemBaseName(safeBaseName, game) })
    : safeBaseName;
  const rawImplicits = coerceItemModStrings(item.implicits);
  const rawExplicits = coerceItemModStrings(item.explicits);
  const exportedRuneTags = new Map((item.rawText ?? '').split(/\r?\n/)
    .filter(line => /\{rune\}|\(rune\)|（符文）/i.test(line))
    .map(line => [normalizeStatLineToEn(line.replace(/\{[^}]+\}/g, '')),
      /\{rune\}/i.test(line) && !/\{enchant\}/i.test(line) ? '{rune}' : '{enchant}{rune}']));
  const canonicalMods = (mods: readonly string[]): string[] => mods.flatMap(raw => {
    let tags = raw.match(/\{[^}]+\}/g)?.join('') ?? '';
    if (game === 'poe2' && !/\{rune\}/i.test(tags)) tags += exportedRuneTags.get(normalizeStatLineToEn(raw)) ?? '';
    // PoB rebuilds Bonded rune modifiers from Rune headers instead of parsing
    // the display prefix as an unconditional modifier.
    if (game === 'poe2' && safeRunes.length > 0 && /^(?:\{[^}]+\})*Bonded:/i.test(raw) && !/\{rune\}/i.test(tags)) tags += '{rune}';
    const body = raw.replace(/\{[^}]+\}/g, '').replace(UNSCALABLE_VALUE_SUFFIX, '');
    const normalized = game === 'poe2'
      ? normalizeStatLineToPoe2En(tags + body, { item: true })
      : normalizeStatLineToEn(raw).split(/\r?\n/).map(line => tags + line).join('\n');
    return normalized.split(/\r?\n/).filter(Boolean);
  });
  const canonicalImplicits = canonicalMods(rawImplicits);
  const canonicalExplicits = canonicalMods(rawExplicits);
  const lines: string[] = [];
  lines.push(`Rarity: ${safeRarity}`);
  lines.push(game === 'poe2' && (safeRarity === 'NORMAL' || safeRarity === 'MAGIC') ? canonicalBase : safeName);
  if (
    safeRarity !== 'NORMAL' &&
    safeRarity !== 'MAGIC' &&
    canonicalBase
  ) {
    lines.push(canonicalBase);
  }
  if (item.quality > 0) {
    lines.push(`Quality: ${item.quality}`);
  }
  if (item.catalyst) {
    lines.push(`Catalyst: ${item.catalyst}`);
  }
  if (item.catalystQuality !== undefined && item.catalystQuality > 0) {
    lines.push(`CatalystQuality: ${item.catalystQuality}`);
  }
  if (item.sockets) {
    lines.push(`Sockets: ${item.sockets}`);
  } else if (game === 'poe2' && safeRunes.length > 0) {
    lines.push(`Sockets: ${Array(safeRunes.length).fill('S').join(' ')}`);
  }
  if (safeRunes.length > 0) {
    for (const rune of safeRunes) {
      lines.push(`Rune: ${game === 'poe2' ? resolvePoe2RuneNameToEn(rune) : rune}`);
    }
  }
  if (item.levelReq) {
    lines.push(`LevelReq: ${item.levelReq}`);
  }
  if (item.itemLevel) {
    lines.push(`ItemLevel: ${item.itemLevel}`);
  }
  // Emit PoB2 jewel Radius header so From Nothing, Controlled Metamorphosis, Against the Darkness,
  // Heroic Tragedy, and Time-Lost Jewels retain full radius & connectivity in Desktop PoB2 / LuaJIT.
  const allItemLines = [...rawImplicits, ...rawExplicits, ...canonicalImplicits, ...canonicalExplicits];
  const explicitRadius = allItemLines.find(line => /^Radius\s*:/i.test(line)) ?? item.rawText?.split(/\r?\n/).find(line => /^Radius\s*:/i.test(line));
  if (explicitRadius) {
    lines.push(explicitRadius);
  } else if (/^(?:From Nothing|无根之源|無根之源|从无到有|從無到有|无中生有|無中生有)$/i.test(safeName)) {
    lines.push('Radius: Small');
  } else if (/^Controlled Metamorphosis$/i.test(safeName) || allItemLines.some((l) => /Only affects Passives in .* Ring/i.test(l))) {
    lines.push('Radius: Variable');
  } else if (/^Undying Hate$/i.test(safeName)) {
    lines.push('Radius: Very Large');
  } else if (/^Heroic Tragedy$/i.test(safeName)) {
    lines.push(game === 'poe2' ? 'Radius: Very Large' : 'Radius: Large');
  } else if (/^(?:Lethal Pride|Brutal Restraint|Glorious Vanity|Militant Faith|Elegant Hubris)$/i.test(safeName)) {
    lines.push('Radius: Large');
  } else if (/^(?:Against the Darkness|抗衡黑暗)$/i.test(safeName)) {
    lines.push('Radius: Small');
  } else if (/^Time-Lost /i.test(safeBaseName) || allItemLines.some((l) => /Passive Skills in Radius/i.test(l))) {
    const mUp = allItemLines.map((l) => l.match(/^Upgrades radius to (Medium|Large|Very Large)$/i)).find(Boolean);
    lines.push(`Radius: ${mUp ? mUp[1] : 'Small'}`);
  }
  // Only emit precomputed armour/weapon header lines when `localStatsPrecomputed !== false`.
  // Crafted items and items whose local runes were edited mark `localStatsPrecomputed = false`
  // so WebPoB and Desktop PoB1/PoB2 recompute local stats from base + Quality + local affixes/runes
  // instead of treating stale/uncomputed base numbers as final precomputed panels.
  if (item.localStatsPrecomputed !== false) {
    if (item.armourStats?.armour) {
      lines.push(`Armour: ${item.armourStats.armour}`);
    }
    if (item.armourStats?.evasion) {
      lines.push(`Evasion: ${item.armourStats.evasion}`);
    }
    if (item.armourStats?.energyShield) {
      lines.push(`Energy Shield: ${item.armourStats.energyShield}`);
    }
    if (item.armourStats?.ward) {
      lines.push(`Ward: ${item.armourStats.ward}`);
    }
    if (item.armourStats?.blockChance) {
      lines.push(`Chance to Block: ${item.armourStats.blockChance}%`);
    }
    if (item.weaponStats) {
      lines.push(`Physical Damage: ${item.weaponStats.physicalMin}-${item.weaponStats.physicalMax}`);
      if (item.weaponStats.elementalDamage) {
        for (const dt of ['Fire', 'Cold', 'Lightning', 'Chaos'] as const) {
          const range = item.weaponStats.elementalDamage[dt];
          if (range && (range[0] > 0 || range[1] > 0)) {
            lines.push(`${dt} Damage: ${range[0]}-${range[1]}`);
          }
        }
      }
      lines.push(`Critical Strike Chance: ${item.weaponStats.critChance}%`);
      lines.push(`Attacks per Second: ${item.weaponStats.attacksPerSecond}`);
    }
  }
  // PoE 2 Sceptres carry total Spirit as a `Spirit: <N>` header property rather than an implicit line
  // so Desktop PoB 2 / LuaJIT does not double-add the Sceptre's inherent +100 base Spirit.
  let exportImplicits = canonicalImplicits;
  if (/\bSceptre\b/i.test(canonicalBase) || /权杖/.test(item.baseNameZh ?? '')) {
    const spiritImpIdx = canonicalImplicits.findIndex((imp) => /^\+\d+ to Spirit$/i.test(imp.trim()));
    if (spiritImpIdx >= 0) {
      const mSp = canonicalImplicits[spiritImpIdx]!.trim().match(/^\+(\d+) to Spirit$/i);
      if (mSp) {
        lines.push(`Spirit: ${mSp[1]}`);
        exportImplicits = canonicalImplicits.filter((_, idx) => idx !== spiritImpIdx);
        if (game === 'poe2') {
          // The API supplies total Spirit and may omit the local roll. Desktop
          // PoB recalculates Spirit from the native 100 base, ignoring the total.
          const localLines = [...exportImplicits, ...canonicalExplicits].map(line => line.replace(/\{[^}]+\}/g, ''));
          const flat = localLines.reduce((sum, line) => sum + Number(line.match(/^\+(\d+) to Spirit$/i)?.[1] ?? 0), 0);
          const increased = localLines.reduce((sum, line) => {
            const match = line.match(/^(\d+(?:\.\d+)?)% (increased|reduced) Spirit$/i);
            return sum + (match ? Number(match[1]) * (match[2]!.toLowerCase() === 'reduced' ? -1 : 1) : 0);
          }, 0);
          const target = Number(mSp[1]);
          if (Math.round((100 + flat) * (1 + increased / 100)) !== target) {
            const delta = (target / (100 + flat) - 1) * 100 - increased;
            canonicalExplicits.push(`${Number(Math.abs(delta).toFixed(6))}% ${delta < 0 ? 'reduced' : 'increased'} Spirit`);
          }
        }
      }
    }
  }
  lines.push(`Implicits: ${exportImplicits.length}`);
  for (const imp of exportImplicits) {
    lines.push(imp);
  }
  for (const exp of canonicalExplicits) {
    lines.push(exp);
  }
  if (game === 'poe2' && item.corrupted) lines.push('Corrupted');
  return lines.join('\n');
}
