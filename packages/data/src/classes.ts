import type { CharacterClassDef, GameId } from '@webpob/core';

export const POE1_CLASSES: CharacterClassDef[] = [
  {
    id: 'Witch',
    name: { en: 'Witch', zh: '女巫', zhTw: '女巫' },
    baseStr: 14,
    baseDex: 14,
    baseInt: 32,
    ascendancies: [
      { id: 'Elementalist', name: { en: 'Elementalist', zh: '元素使', zhTw: '元素使' }, summary: { en: 'Elemental ailments, golems & exposure', zh: '元素异常、魔像与曝光' } },
      { id: 'Occultist', name: { en: 'Occultist', zh: '秘术家', zhTw: '秘術家' }, summary: { en: 'Energy shield, curses, cold & chaos', zh: '能量护盾、诅咒、冰霜与混沌' } },
      { id: 'Necromancer', name: { en: 'Necromancer', zh: '死灵师', zhTw: '死靈師' }, summary: { en: 'Minions, offerings & bone armour', zh: '召唤物、奉献与骨甲' } },
    ],
  },
  {
    id: 'Ranger',
    name: { en: 'Ranger', zh: '游侠', zhTw: '遊俠' },
    baseStr: 14,
    baseDex: 32,
    baseInt: 14,
    ascendancies: [
      { id: 'Deadeye', name: { en: 'Deadeye', zh: '锐眼', zhTw: '銳眼' }, summary: { en: 'Projectiles, tailwind & marks', zh: '投射物、顺风与印记' } },
      { id: 'Pathfinder', name: { en: 'Pathfinder', zh: '追猎者', zhTw: '追獵者' }, summary: { en: 'Flask sustain & poison proliferation', zh: '药剂续航与中毒扩散' } },
      { id: 'Warden', name: { en: 'Warden', zh: '守望者', zhTw: '守林人' }, summary: { en: 'Elemental tinctures, scorch & barkskin', zh: '元素酊剂、焦灼与树皮护甲' } },
    ],
  },
  {
    id: 'Duelist',
    name: { en: 'Duelist', zh: '决斗者', zhTw: '決鬥者' },
    baseStr: 23,
    baseDex: 23,
    baseInt: 14,
    ascendancies: [
      { id: 'Slayer', name: { en: 'Slayer', zh: '处刑者', zhTw: '處刑者' }, summary: { en: 'Overleech, culling strike & base crit', zh: '过量偷取、终结与基础暴击' } },
      { id: 'Gladiator', name: { en: 'Gladiator', zh: '卫士', zhTw: '衛士' }, summary: { en: 'Lucky block & bleed explosions', zh: '幸运格挡与流血爆炸' } },
      { id: 'Champion', name: { en: 'Champion', zh: '冠军', zhTw: '冠軍' }, summary: { en: 'Permanent fortify, taunt & impale', zh: '常驻护体、嘲讽与穿刺' } },
    ],
  },
  {
    id: 'Marauder',
    name: { en: 'Marauder', zh: '野蛮人', zhTw: '野蠻人' },
    baseStr: 32,
    baseDex: 14,
    baseInt: 14,
    ascendancies: [
      { id: 'Juggernaut', name: { en: 'Juggernaut', zh: '勇士', zhTw: '勇士' }, summary: { en: 'Unstoppable, armour & endurance charges', zh: '势不可挡、护甲与耐力球' } },
      { id: 'Berserker', name: { en: 'Berserker', zh: '暴徒', zhTw: '暴徒' }, summary: { en: 'Rage, massive attack speed & blitz', zh: '盛怒、极限攻速与闪电战' } },
      { id: 'Chieftain', name: { en: 'Chieftain', zh: '酋长', zhTw: '酋長' }, summary: { en: 'Fire resistance stacking & warcries', zh: '火抗堆叠与战吼' } },
    ],
  },
  {
    id: 'Templar',
    name: { en: 'Templar', zh: '圣堂武僧', zhTw: '聖堂武僧' },
    baseStr: 23,
    baseDex: 14,
    baseInt: 23,
    ascendancies: [
      { id: 'Inquisitor', name: { en: 'Inquisitor', zh: '判官', zhTw: '判官' }, summary: { en: 'Crit ignores resists & consecrated ground', zh: '暴击无视抗性与奉献地面' } },
      { id: 'Hierophant', name: { en: 'Hierophant', zh: '圣宗', zhTw: '聖宗' }, summary: { en: 'Mana stacking, totems & arcane surge', zh: '堆魔力、图腾与秘术增强' } },
      { id: 'Guardian', name: { en: 'Guardian', zh: '守护者', zhTw: '守護者' }, summary: { en: 'Auras, block & sentinel relics', zh: '光环、格挡与圣物' } },
    ],
  },
  {
    id: 'Shadow',
    name: { en: 'Shadow', zh: '暗影刺客', zhTw: '暗影刺客' },
    baseStr: 14,
    baseDex: 23,
    baseInt: 23,
    ascendancies: [
      { id: 'Trickster', name: { en: 'Trickster', zh: '欺诈师', zhTw: '詐欺師' }, summary: { en: 'ES/Evasion hybrid, action speed & overleech', zh: '盾闪双修、行动速度与护盾偷取' } },
      { id: 'Assassin', name: { en: 'Assassin', zh: '刺客', zhTw: '刺客' }, summary: { en: 'Power charges, elusive & poison crits', zh: '暴击球、灵巧与暴击中毒' } },
      { id: 'Saboteur', name: { en: 'Saboteur', zh: '破坏者', zhTw: '破壞者' }, summary: { en: 'Traps, mines & triggerbots', zh: '陷阱、地雷与触发机器人' } },
    ],
  },
  {
    id: 'Scion',
    name: { en: 'Scion', zh: '贵族', zhTw: '貴族' },
    baseStr: 20,
    baseDex: 20,
    baseInt: 20,
    ascendancies: [
      { id: 'Ascendant', name: { en: 'Ascendant', zh: '升华使徒', zhTw: '昇華使徒' }, summary: { en: 'Combines two ascendancy paths', zh: '融合双升华之力' } },
      { id: 'Reliquarian', name: { en: 'Reliquarian', zh: '圣物师', zhTw: '遺守使徒' }, summary: { en: 'Unique relic powers & forbidden synergies', zh: '传奇圣物之力与跨系协同' } },
      { id: 'Luminary', name: { en: 'Luminary', zh: '辉光使者', zhTw: '輝耀使徒' }, summary: { en: 'Radiant shrines, elemental light & auras', zh: '圣辉神龛、元素光耀与光环' } },
    ],
  },
];

export const POE2_CLASSES: CharacterClassDef[] = [
  {
    id: 'Sorceress',
    name: { en: 'Sorceress', zh: '魔巫', zhTw: '女術者' },
    baseStr: 7,
    baseDex: 7,
    baseInt: 15,
    ascendancies: [
      { id: 'Stormweaver', name: { en: 'Stormweaver', zh: '风暴编织者', zhTw: '風暴編織者' }, summary: { en: 'Double shock, elemental storms & arcane surge', zh: '双层感电、元素风暴与秘术涌动' } },
      { id: 'Chronomancer', name: { en: 'Chronomancer', zh: '塑时术师', zhTw: '時空幻術師' }, summary: { en: 'Time freeze, cooldown resets & temporal rift', zh: '时间冻结、冷却重置与时空裂隙' } },
      { id: 'Disciple of Varashta', name: { en: 'Disciple of Varashta', zh: '瓦拉煞的门徒', zhTw: '瓦拉什塔門徒' }, summary: { en: 'Elemental invocations & arcane mastery', zh: '元素祈唤与奥术专精' } },
    ],
  },
  {
    id: 'Monk',
    name: { en: 'Monk', zh: '行者', zhTw: '僧侶' },
    baseStr: 7,
    baseDex: 11,
    baseInt: 11,
    ascendancies: [
      { id: 'Invoker', name: { en: 'Invoker', zh: '祈求者', zhTw: '祈靈者' }, summary: { en: 'Spirit scaling, unbound avatar & elemental crits', zh: '精魂加成、无拘化身与元素暴击' } },
      { id: 'Acolyte of Chayula', name: { en: 'Acolyte of Chayula', zh: '夏乌拉追随者', zhTw: '夏烏拉侍僧' }, summary: { en: 'Darkness, chaos damage & mana leech', zh: '黑暗护盾、混沌增伤与魔力偷取' } },
      { id: 'Martial Artist', name: { en: 'Martial Artist', zh: '武圣', zhTw: '武聖' }, summary: { en: 'Combo strikes & unarmed precision', zh: '连击招式与徒手专精' } },
    ],
  },
  {
    id: 'Ranger',
    name: { en: 'Ranger', zh: '游侠', zhTw: '遊俠' },
    baseStr: 7,
    baseDex: 15,
    baseInt: 7,
    ascendancies: [
      { id: 'Deadeye', name: { en: 'Deadeye', zh: '锐眼', zhTw: '銳眼' }, summary: { en: 'Tailwind, extra projectiles & frenzy synergy', zh: '顺风、额外投射物与狂怒协同' } },
      { id: 'Pathfinder', name: { en: 'Pathfinder', zh: '追猎者', zhTw: '追獵者' }, summary: { en: 'Double poison stacks & concoctions', zh: '双倍中毒层数与药剂调合' } },
    ],
  },
  {
    id: 'Warrior',
    name: { en: 'Warrior', zh: '战士', zhTw: '戰士' },
    baseStr: 15,
    baseDex: 7,
    baseInt: 7,
    ascendancies: [
      { id: 'Titan', name: { en: 'Titan', zh: '泰坦', zhTw: '泰坦' }, summary: { en: 'Heavy stun, slam aftershocks & hulking form', zh: '重度眩晕、猛击余震与巨像形态' } },
      { id: 'Warbringer', name: { en: 'Warbringer', zh: '战争使者', zhTw: '戰爭使者' }, summary: { en: 'Armour break, warcry totems & block', zh: '破甲、战吼图腾与格挡' } },
      { id: 'Smith of Kitava', name: { en: 'Smith of Kitava', zh: '奇塔弗匠师', zhTw: '奇塔弗工匠' }, summary: { en: 'Forged armour, fire resists & tempering', zh: '锻造护甲、火抗转化与淬火' } },
    ],
  },
  {
    id: 'Mercenary',
    name: { en: 'Mercenary', zh: '佣兵', zhTw: '傭兵' },
    baseStr: 11,
    baseDex: 11,
    baseInt: 7,
    ascendancies: [
      { id: 'Witchhunter', name: { en: 'Witchhunter', zh: '猎巫人', zhTw: '女巫獵人' }, summary: { en: 'Weapon set passives, sorcery ward & culling', zh: '武器组天赋专精、巫术结界与终结' } },
      { id: 'Gemling Legionnaire', name: { en: 'Gemling Legionnaire', zh: '古灵使徒斗士', zhTw: '古靈軍團' }, summary: { en: 'Extra skill slots, gem quality & attribute stacking', zh: '额外技能槽、宝石品质与全属性堆叠' } },
      { id: 'Tactician', name: { en: 'Tactician', zh: '战术家', zhTw: '智勇軍師' }, summary: { en: 'Pinning shots, banners & reservation efficiency', zh: '定身射击、战旗与保留效率' } },
    ],
  },
  {
    id: 'Witch',
    name: { en: 'Witch', zh: '女巫', zhTw: '女巫' },
    baseStr: 7,
    baseDex: 7,
    baseInt: 15,
    ascendancies: [
      { id: 'Infernalist', name: { en: 'Infernalist', zh: '驱炎使', zhTw: '獄火師' }, summary: { en: 'Demon form, hellhound & spirit from life', zh: '恶魔形态、地狱犬与生命转精魂' } },
      { id: 'Blood Mage', name: { en: 'Blood Mage', zh: '命源法师', zhTw: '血法師' }, summary: { en: 'Life remnants, spell crit & life overflow', zh: '生命残片、法术暴击与生命溢出' } },
      { id: 'Lich', name: { en: 'Lich', zh: '巫妖', zhTw: '巫妖' }, summary: { en: 'Unholy might, phylactery & eternal life', zh: '邪恶之力、命匣与不朽生命' } },
      { id: 'Abyssal Lich', name: { en: 'Abyssal Lich', zh: '深渊巫妖', zhTw: '深淵妖巫' }, summary: { en: 'Abyssal curses, chaos power & dark phylactery', zh: '深渊诅咒、混沌之力与暗黑命匣' } },
    ],
  },
  {
    id: 'Huntress',
    name: { en: 'Huntress', zh: '女猎手', zhTw: '女獵人' },
    baseStr: 7,
    baseDex: 15,
    baseInt: 7,
    ascendancies: [
      { id: 'Amazon', name: { en: 'Amazon', zh: '亚马逊', zhTw: '亞馬遜' }, summary: { en: 'Accuracy to crit & elemental infusion', zh: '命中转暴击与元素灌注' } },
      { id: 'Ritualist', name: { en: 'Ritualist', zh: '仪祭师', zhTw: '儀式行者' }, summary: { en: 'Extra ring slot & blood boil', zh: '额外戒指槽与沸血仪式' } },
      { id: 'Spirit Walker', name: { en: 'Spirit Walker', zh: '灵魂行者', zhTw: '魂靈行者' }, summary: { en: 'Ancestral spirits, agility & spectral strikes', zh: '先祖之灵、灵动闪避与幽魂打击' } },
    ],
  },
  {
    id: 'Druid',
    name: { en: 'Druid', zh: '德鲁伊', zhTw: '德魯伊' },
    baseStr: 11,
    baseDex: 7,
    baseInt: 11,
    ascendancies: [
      { id: 'Oracle', name: { en: 'Oracle', zh: '神谕者', zhTw: '天啟先知' }, summary: { en: 'Foresight, elemental harmony & spirit', zh: '先见、元素和谐与精魂' } },
      { id: 'Shaman', name: { en: 'Shaman', zh: '萨满', zhTw: '狂徒薩滿' }, summary: { en: 'Totems, storm fury & shapeshift', zh: '图腾、风暴之怒与变形' } },
    ],
  },
  {
    id: 'Duelist',
    name: { en: 'Duelist', zh: '决斗者', zhTw: '決鬥者' },
    baseStr: 11,
    baseDex: 11,
    baseInt: 7,
    ascendancies: [
      { id: 'Master at Arms', name: { en: 'Master at Arms', zh: '武器大师', zhTw: '武器大師' }, summary: { en: 'Cross-weapon mastery & weapon-swap stances', zh: '跨武器专精与武器切换姿态' } },
      { id: 'Knight', name: { en: 'Knight', zh: '骑士', zhTw: '騎士' }, summary: { en: 'Squire companion, banners, valour & glory', zh: '侍从同伴、军旗、勇武与荣耀' } },
    ],
  },
  {
    id: 'Shadow',
    name: { en: 'Shadow', zh: '暗影', zhTw: '暗影刺客' },
    baseStr: 7,
    baseDex: 11,
    baseInt: 11,
    ascendancies: [
      { id: 'Assassin', name: { en: 'Assassin', zh: '刺客', zhTw: '刺客' }, summary: { en: 'Stealth burst, critical strikes & poison', zh: '潜行爆发、暴击与中毒' } },
      { id: 'Infiltrator', name: { en: 'Infiltrator', zh: '潜行者', zhTw: '潛入者' }, summary: { en: 'Chain-detonating traps & tactical positioning', zh: '连锁引爆陷阱与战术机动' } },
    ],
  },
];

/**
 * Dynamically registered class/ascendancy data loaded from `/data/poe*-classes.json`.
 * When present these datasets override the offline
 * `POE1_CLASSES` / `POE2_CLASSES` fallback defaults so new leagues or the 1.0
 * launch ship without a client rebuild.
 */
const registeredClasses: Partial<Record<GameId, CharacterClassDef[]>> = {};

const FALLBACK_CLASSES: Record<GameId, CharacterClassDef[]> = {
  poe1: POE1_CLASSES,
  poe2: POE2_CLASSES,
};

/** Registers pipeline-provided classes for a game, overriding the offline defaults. */
export function registerClassesData(game: GameId, classes: CharacterClassDef[]): CharacterClassDef[] {
  if (!Array.isArray(classes) || classes.length === 0) {
    delete registeredClasses[game];
    return getClassesForGame(game);
  }
  registeredClasses[game] = classes;
  return classes;
}

/** Clears any dynamically registered classes (mainly for tests). */
export function clearRegisteredClasses(game?: GameId): void {
  if (game) {
    delete registeredClasses[game];
    return;
  }
  delete registeredClasses.poe1;
  delete registeredClasses.poe2;
}

/** True when pipeline classes (not the offline fallback) are active for `game`. */
export function hasRegisteredClasses(game: GameId): boolean {
  return Boolean(registeredClasses[game]?.length);
}

export function getClassesForGame(game: GameId): CharacterClassDef[] {
  return registeredClasses[game] ?? FALLBACK_CLASSES[game] ?? POE1_CLASSES;
}

export function getClassDef(game: GameId, classId: string): CharacterClassDef {
  const list = getClassesForGame(game);
  return list.find((c) => c.id === classId) ?? list[0]!;
}
