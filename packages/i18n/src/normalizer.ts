import type { Locale } from '@webpob/core';
import { toSimplifiedZh, toTraditionalZh } from './traditional.js';

interface StatRewriteRule {
  zhPattern: RegExp;
  toEn: (...args: string[]) => string;
}

interface EnToZhRule {
  enPattern: RegExp;
  toZh: (...args: string[]) => string;
}

const ZH_DAMAGE_TYPE_TO_EN: Record<string, string> = {
  物理: 'Physical',
  火焰: 'Fire',
  冰霜: 'Cold',
  冰冷: 'Cold',
  闪电: 'Lightning',
  混沌: 'Chaos',
  元素: 'Elemental',
};

const EN_DAMAGE_TYPE_TO_ZH: Record<string, string> = {
  Physical: '物理',
  Fire: '火焰',
  Cold: '冰霜',
  Lightning: '闪电',
  Chaos: '混沌',
  Elemental: '元素',
};

const ZH_ATTR_TO_EN: Record<string, string> = {
  力量: 'Strength',
  敏捷: 'Dexterity',
  智慧: 'Intelligence',
  全属性: 'all Attributes',
  所有属性: 'all Attributes',
};

const EN_ATTR_TO_ZH: Record<string, string> = {
  Strength: '力量',
  Dexterity: '敏捷',
  Intelligence: '智慧',
  'all Attributes': '全属性',
};

const ZH_TO_EN_RULES: StatRewriteRule[] = [
  // PoE 2 CN character exports use these client phrasings in equipment and augments.
  { zhPattern: /^使用时造成持续 (\d+) 秒的燃烧地面，地面点燃敌人时造成等同你最大生命 (\d+)% 的火焰伤害$/, toEn: (_, t, n) => `Creates Burning Ground on use for ${t} seconds that Ignites Enemies for ${n}% of your maximum Life as Fire Damage` },
  { zhPattern: /^你近期因击中失去的每 (\d+)% 符文结界上限，使符文结界再生率总增 (\d+)%，最多总增 (\d+)%$/, toEn: (_, per, n, cap) => `${n}% more Runic Ward Regeneration rate per ${per}% of maximum Runic Ward lost to Hits Recently, up to ${cap}%` },
  { zhPattern: /^总共消耗 (\d+) 点魔力后，能量护盾充能开始，每 (\d+) 秒最多触发一次$/, toEn: (_, mana, t) => `Energy Shield Recharge starts after Spending a total of ${mana} Mana, no more than once every ${t} seconds` },
  { zhPattern: /^植物首次进入在场范围时，有 (\d+)% 的几率立即蔓生$/, toEn: (_, n) => `${n}% chance for Plants to Overgrow immediately when first entering your Presence` },
  { zhPattern: /^赞颂以阿曼娜姆之名亵渎的 (\d+) 个灵魂 范围内的天赋被深渊抑制 渎灵会使物品不稳定。$/, toEn: (_, n) => `Honouring ${n} souls desecrated in the name of Amanamu\nPassives in radius are Conquered by the Abyss\nDesecration makes this item Unstable` },
  { zhPattern: /^纪念 (\d+) 件(欧罗什|沃拉娜)世系值得传唱的事迹 范围内的天赋被卡古兰抑制$/, toEn: (_, n, name) => `Remembrancing ${n} songworthy deeds by the line of ${name === '欧罗什' ? 'Olroth' : 'Vorana'}\nPassives in radius are Conquered by the Kalguur` },
  { zhPattern: /^每消耗总计 (\d+) 点怒火，获得 (\d+) 点德鲁伊之力$/, toEn: (_, rage, n) => `Gain ${n} Druidic Prowess per ${rage} Rage Spent` },
  { zhPattern: /^使用时被(巨熊|头狼|野猪|蛮牛|枭|豹|狂猿|蛇)之灵附身 (\d+) 秒$/, toEn: (_, t, n) => `Possessed by the Spirit of the ${({ 巨熊: 'Bear', 头狼: 'Wolf', 野猪: 'Boar', 蛮牛: 'Ox', 枭: 'Owl', 豹: 'Cat', 狂猿: 'Primate', 蛇: 'Serpent' } as Record<string, string>)[t]} for ${n} seconds on use` },
  { zhPattern: /^使用时回复 (\d+) (生命|魔力)$/, toEn: (_, n, t) => `Recover ${n} ${t === '生命' ? 'Life' : 'Mana'} on use` },
  { zhPattern: /^使用时回复等于(生命|魔力)药剂回复量的 (\d+)% 的(生命|魔力)$/, toEn: (_, a, n, b) => `Recover ${n}% of ${a === '生命' ? 'Life' : 'Mana'} Flask Recovery as ${b === '生命' ? 'Life' : 'Mana'} on use` },
  { zhPattern: /^效果期间，每秒回复符文结界上限的 (\d+(?:\.\d+)?)%$/, toEn: (_, n) => `Regenerate ${n}% of maximum Runic Ward per second during Effect` },
  { zhPattern: /^效果结束时，获得相当于当前符文结界的防卫，持续 (\d+) 秒$/, toEn: (_, n) => `Gain Guard equal to Current Runic Ward for ${n} seconds when Effect ends` },
  { zhPattern: /^溢出生命回复转化为防卫，持续 (\d+) 秒$/, toEn: (_, n) => `Excess Life Recovery added as Guard for ${n} seconds` },
  { zhPattern: /^效果期间以 (\d+)% 的护甲防御$/, toEn: (_, n) => `Defend with ${n}% of Armour during Effect` },
  { zhPattern: /^效果期间没有符文结界时，每秒损失 (\d+)% 的生命$/, toEn: (_, n) => `Lose ${n}% Life per second while you have no Runic Ward during Effect` },
  { zhPattern: /^效果期间，你被击中时阻挡的混沌伤害的 (\d+)% 吸纳为生命和魔力$/, toEn: (_, n) => `Recoup ${n}% of Chaos Damage prevented from Hits as Life and Mana during Effect` },
  { zhPattern: /^当你击败稀有怪物时，获得它的词缀，持续 (\d+) 秒$/, toEn: (_, n) => `When you kill a Rare monster, you gain its Modifiers for ${n} seconds` },
  { zhPattern: /^使用时会移除魔力，等同于生命回复值的 (\d+)%$/, toEn: (_, n) => `Removes Mana equal to ${n}% of Life Recovery on use` },
  { zhPattern: /^被击败的敌人掉落的金币数量提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Quantity of Gold Dropped by Slain Enemies` },
  { zhPattern: /^若你近期内造成过暴击，则符文结界回复速度提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Runic Ward Recovery rate if you've dealt a Critical Hit Recently` },
  { zhPattern: /^护甲完全破损效果提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Effect of Fully Broken Armour` },
  { zhPattern: /^在低魔时，魔力消耗效能提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Mana Cost Efficiency while on Low Mana` },
  { zhPattern: /^(\d+)% 的几率穿透一个敌人$/, toEn: (_, n) => `${n}% chance to Pierce an Enemy` },
  { zhPattern: /^此武器的近战打击范围提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Melee Strike Range with this Weapon` },
  { zhPattern: /^光环技能的强度提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Magnitude of Aura Skills` },
  { zhPattern: /^在场的友军每秒回复相当于你最大生命 (\d+)% 的生命$/, toEn: (_, n) => `Allies in your Presence Regenerate ${n}% of your Maximum Life per second` },
  { zhPattern: /^非凡技能获得的能量提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Energy gained by Meta Skills` },
  { zhPattern: /^品质上限为 (\d+)%$/, toEn: (_, n) => `Maximum Quality is ${n}%` },
  { zhPattern: /^品质上限 \+(\d+)%$/, toEn: (_, n) => `+${n}% to Maximum Quality` },
  { zhPattern: /^获得 (\d+) 个额外技能栏位$/, toEn: (_, n) => `Grants ${n} additional Skill Slots` },
  { zhPattern: /^敌人击中你的伤害有 (\d+)% 的几率不幸$/, toEn: (_, n) => `Damage of Enemy Hits against you is Unlucky with ${n}% chance` },
  { zhPattern: /^收集元素灌注时有 (\d+)% 的几率 额外获得一个同类型的元素灌注$/, toEn: (_, n) => `${n}% chance to gain an additional Infusion of the same type when you Collect an Elemental Infusion` },
  { zhPattern: /^当你施放法术时，获得最大生命 (\d+)% 的生命偷取$/, toEn: (_, n) => `Leech ${n}% of maximum Life when you Cast a Spell` },
  { zhPattern: /^每个耐力球每秒受到 (\d+) 点混沌伤害$/, toEn: (_, n) => `Take ${n} Chaos damage per second per Endurance Charge` },
  { zhPattern: /^\+(\d+)% 的溢出几率发射(一支额外箭矢|一个额外投射物)$/, toEn: (_, n, t) => `${n}% chance to fire an additional ${t.includes('箭矢') ? 'Arrow' : 'Projectile'}` },
  { zhPattern: /^若你近期未被晕眩，晕眩阈值提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Stun Threshold if you haven't been Stunned Recently` },
  { zhPattern: /^招架伤害提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Parry Damage` },
  { zhPattern: /^诅咒激活速度加快 (\d+)%$/, toEn: (_, n) => `Curses activate ${n}% faster` },
  { zhPattern: /^法术技能有 (\d+)% 的几率发射 (\d+) 个额外投射物$/, toEn: (_, n, count) => `Spell Skills have ${n}% chance to fire ${count} additional Projectiles` },
  { zhPattern: /^每一点怒火还会使法术伤害提高 (\d+)%$/, toEn: (_, n) => `Every Rage also grants ${n}% increased Spell Damage` },
  { zhPattern: /^所有(高爆榴弹|震地战吼|冰霜新星|爆炸射击|剧毒增生)技能等级 \+(\d+)$/, toEn: (_, s, n) => `+${n} to Level of all ${({ 高爆榴弹: 'Explosive Grenade', 震地战吼: 'Seismic Cry', 冰霜新星: 'Ice Nova', 爆炸射击: 'Explosive Shot', 剧毒增生: 'Toxic Growth' } as Record<string, string>)[s]} Skills` },
  { zhPattern: /^裂缝技能的上限 \+(\d+)$/, toEn: (_, n) => `+${n} to Limit of Breach Skills` },
  { zhPattern: /^击败敌人时有 (\d+)% 的几率为所有战弩技能装填一发弩箭$/, toEn: (_, n) => `${n}% chance to load a bolt into all Crossbow skills on Kill` },
  { zhPattern: /^献祭 (\d+) 生命，以在发射时不消耗最后一发弩箭$/, toEn: (_, n) => `Sacrifice ${n} Life to not consume the last bolt when firing` },
  { zhPattern: /^处于怒火上限状态时，获得一个随机能量球，每 (\d+(?:\.\d+)?) 秒只能获得一次$/, toEn: (_, n) => `Gain a random Charge on reaching Maximum Rage, no more than once every ${n} seconds` },
  { zhPattern: /^过去 (\d+) 秒内每使用一次需要荣耀的技能时，怒火上限 \+(\d+)$/, toEn: (_, t, n) => `+${n} to Maximum Rage per Glory Skill used in the past ${t} seconds` },
  { zhPattern: /^近期每施放一个不同的非瞬发法术，施法速度提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Cast Speed for each different Non-Instant Spell you've Cast Recently` },
  { zhPattern: /^巨熊形态技能将 (\d+)% 的物理伤害转化为火焰伤害$/, toEn: (_, n) => `Bear Form Skills Convert ${n}% of Physical Damage to Fire Damage` },
  { zhPattern: /^需要荣耀的技能每 (\d+) 秒再生 (\d+) 点荣耀$/, toEn: (_, t, n) => `Glory Skills Regenerate ${n} Glory every ${t} seconds` },
  { zhPattern: /^技能在效果持续期间的完美时机窗口延长 (\d+)%$/, toEn: (_, n) => `Skills have ${n}% longer Perfect Timing window during effect` },
  { zhPattern: /^你的印记技能效果提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Effect of your Mark Skills` },
  { zhPattern: /^危害伤害提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Hazard Damage` },
  { zhPattern: /^奉献的最大生命提高 (\d+)%$/, toEn: (_, n) => `Offerings have ${n}% increased maximum Life` },
  { zhPattern: /^攻击投射物会在穿透至少 (\d+) 次后归返$/, toEn: (_, n) => `Attack Projectiles Return to you after Piercing at least ${n} targets` },
  { zhPattern: /^你生成的残片效果(提高|降低) (\d+)%$/, toEn: (_, d, n) => `${n}% ${d === '提高' ? 'increased' : 'reduced'} Effect of Remnants you create` },
  { zhPattern: /^残片收集距离延长 (\d+)%$/, toEn: (_, n) => `${n}% increased Remnant Pickup Range` },
  { zhPattern: /^曝露效果提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Exposure Effect` },
  { zhPattern: /^获得的魔力药剂充能提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Mana Flask Charges gained` },
  { zhPattern: /^植物技能的效果持续时间提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Skill Effect Duration of Plant Skills` },
  { zhPattern: /^格挡时回复 (\d+) 层符文结界$/, toEn: (_, n) => `Recover ${n} Runic Ward on Block` },
  { zhPattern: /^符文结界全满时，所有元素抗性上限 \+(\d+)%$/, toEn: (_, n) => `+${n}% to all Maximum Elemental Resistances while on Full Runic Ward` },
  { zhPattern: /^技能效果持续时间降低 (\d+)%$/, toEn: (_, n) => `${n}% reduced Skill Effect Duration` },
  { zhPattern: /^每 (\d+)% 格挡几率获得相当于伤害 (\d+)% 的火焰伤害$/, toEn: (_, per, n) => `Gain ${n}% of damage as Fire damage per ${per}% Chance to Block` },
  { zhPattern: /^战吼引爆灵柩，造成其生命 (\d+)% 的物理伤害$/, toEn: (_, n) => `Warcries Explode Corpses dealing ${n}% of their Life as Physical Damage` },
  { zhPattern: /^含有被腐化的魔法珠宝的 珠宝插槽天赋效果提高 (\d+)%$/, toEn: (_, n) => `Jewel Socket Passive Skills containing Corrupted Magic Jewels have ${n}% increased Effect` },
  { zhPattern: /^(\d+)% 的偷取立即生效$/, toEn: (_, n) => `${n}% of Leech is Instant` },
  { zhPattern: /^物品稀有度提高 (\d+)% 你的其他 物品稀有度词缀均不生效$/, toEn: (_, n) => `${n}% increased Rarity of Items found\nOther Modifiers to Rarity of Items found do not apply` },
  { zhPattern: /^榴弹有 (\d+)% 的几率再次激活$/, toEn: (_, n) => `Grenades have ${n}% chance to Reactivate` },
  { zhPattern: /^致盲效果提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Blind Effect` },
  { zhPattern: /^投射物分叉时，有 (\d+)% 的几率发射一个额外投射物$/, toEn: (_, n) => `${n}% chance to fire an additional Projectile when Forking` },
  { zhPattern: /^你身上的减益消失速度加快 (\d+)%$/, toEn: (_, n) => `Debuffs on you expire ${n}% faster` },
  { zhPattern: /^若你在过去 (\d+) 秒内造成过投射物攻击击中，近战伤害提高 (\d+)%$/, toEn: (_, t, n) => `${n}% increased Melee Damage if you've Hit with a Projectile Attack in the past ${t} seconds` },
  { zhPattern: /^捷技能的保留效能提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Reservation Efficiency of Herald Skills` },
  { zhPattern: /^获得(耐力球|暴击球)时有 (\d+)% 的几率额外获得一个(?:耐力球|暴击球)$/, toEn: (_, t, n) => `${n}% chance to gain an additional ${t === '耐力球' ? 'Endurance' : 'Power'} Charge when you gain ${t === '耐力球' ? 'an Endurance' : 'a Power'} Charge` },
  { zhPattern: /^回复效果在低魔下使用时总增 (\d+)%$/, toEn: (_, n) => `${n}% more Recovery if used while on Low Mana` },
  { zhPattern: /^恢复效果在低血状态下使用时总增 (\d+)%$/, toEn: (_, n) => `${n}% more Recovery if used while on Low Life` },
  { zhPattern: /^给召唤生物提供 (\d+)% 生命恢复效果$/, toEn: (_, n) => `${n}% of Life Recovery applies to Minions` },
  { zhPattern: /^具有 (\d+) 个护符栏$/, toEn: (_, n) => `Has ${n} Charm Slots` },
  { zhPattern: /^生命药剂回复总降 (\d+)%$/, toEn: (_, n) => `${n}% less Life Flask Recovery` },
  { zhPattern: /^闪避翻滚距离 \+(\d+(?:\.\d+)?) 米$/, toEn: (_, n) => `+${n} metres to Dodge Roll Distance` },
  { zhPattern: /^闪避翻滚速度提高 (\d+)%$/, toEn: (_, n) => `${n}% faster Dodge Roll` },
  { zhPattern: /^若你近期没有使用闪避翻滚，则护甲提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Armour if you haven't Dodge Rolled Recently` },
  { zhPattern: /^闪避翻滚时，获得相当于失去的能量护盾 (\d+)% 的 防卫，持续 (\d+) 秒$/, toEn: (_, n, t) => `Gain Guard equal to ${n}% of missing Energy Shield for ${t} seconds when you Dodge Roll` },
  { zhPattern: /^法术暴击会粉碎护甲，相当于造成物理伤害的 (\d+)%$/, toEn: (_, n) => `Critical Hits with Spells Break Armour equal to ${n}% of Physical Damage dealt` },
  { zhPattern: /^\+(\d+) 傀儡大师层数上限$/, toEn: (_, n) => `+${n} to Maximum Puppet Master Stacks` },
  { zhPattern: /^使用命令技能时，有 (\d+)% 的溢出几率获得一层傀儡大师$/, toEn: (_, n) => `${n}% chance to gain a Puppet Master Stack when you use a Command Skill` },
  { zhPattern: /^晕眩回复提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Stun Recovery` },
  { zhPattern: /^低血时移动速度提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Movement Speed when on Low Life` },
  { zhPattern: /^终结敌人时，获得 (\d+) 个恐惧化身$/, toEn: (_, n) => `Gain ${n} Fear Incarnate when you Cull a target` },
  { zhPattern: /^吸纳效果的速度提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Recoup Effect Speed` },
  { zhPattern: /^非吟唱法术额外消耗 (\d+)% 的最大生命$/, toEn: (_, n) => `Non-Channelling Spells cost an additional ${n}% of your maximum Life` },
  { zhPattern: /^伙伴的攻击速度提高 (\d+)%$/, toEn: (_, n) => `Companions have ${n}% increased Attack Speed` },
  { zhPattern: /^伙伴的最大生命提高 (\d+)%$/, toEn: (_, n) => `Companions have ${n}% increased maximum Life` },
  { zhPattern: /^在场的友军的攻击速度提高 (\d+)%$/, toEn: (_, n) => `Allies in your Presence have ${n}% increased Attack Speed` },
  { zhPattern: /^在场的友军的暴击伤害加成提高 (\d+)%$/, toEn: (_, n) => `Allies in your Presence have ${n}% increased Critical Damage Bonus` },
  { zhPattern: /^在场的友军的所有元素抗性 \+(\d+)%$/, toEn: (_, n) => `Allies in your Presence have +${n}% to all Elemental Resistances` },
  { zhPattern: /^当你的伙伴在你在场范围内时，攻击速度提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Attack Speed while your Companion is in your Presence` },
  { zhPattern: /^当你的伙伴在你在场范围内时，护甲，闪避与能量护盾提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Armour, Evasion and Energy Shield while your Companion is in your Presence` },
  { zhPattern: /^伙伴在场时，魔力回复速度提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Mana Recovery rate while your Companion is in your Presence` },
  { zhPattern: /^你的伙伴在场时，法术伤害提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Spell Damage while your Companion is in your Presence` },
  { zhPattern: /^当你在场时，伙伴获得 (\d+)% 的伤害作为额外随机元素伤害$/, toEn: (_, n) => `Companions in your Presence Gain ${n}% of Damage as Extra Damage of a random Element` },
  { zhPattern: /^召唤生物获得相当于物理伤害 (\d+)% 的额外(火焰|冰霜|闪电|混沌)伤害$/, toEn: (_, n, t) => `Minions Gain ${n}% of Physical Damage as Extra ${ZH_DAMAGE_TYPE_TO_EN[t]} Damage` },
  { zhPattern: /^召唤生物的冷却回复率提高 (\d+)%$/, toEn: (_, n) => `Minions have ${n}% increased Cooldown Recovery Rate` },
  { zhPattern: /^召唤生物使用命令技能造成的伤害提高 (\d+)%$/, toEn: (_, n) => `Minions deal ${n}% increased Damage with Command Skills` },
  { zhPattern: /^召唤生物的复活速度加快 (\d+)%$/, toEn: (_, n) => `Minions Revive ${n}% faster` },
  { zhPattern: /^召唤生物技能的保留效能降低 (\d+)%$/, toEn: (_, n) => `${n}% reduced Reservation Efficiency of Minion Skills` },
  { zhPattern: /^临时召唤生物技能的召唤生物上限 \+(\d+)$/, toEn: (_, n) => `+${n} to Limit of Temporary Minions` },
  { zhPattern: /^每个召唤生物使伤害提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Damage per Minion` },
  { zhPattern: /^若你近期内击中敌人，则召唤生物的伤害提高 (\d+)%$/, toEn: (_, n) => `Minions deal ${n}% increased Damage if you've Hit Recently` },
  { zhPattern: /^命令技能的魔力消耗效能降低 (\d+)%$/, toEn: (_, n) => `${n}% reduced Mana Cost Efficiency of Command Skills` },
  { zhPattern: /^攻击获得相当于伤害 (\d+)% 的额外(火焰|冰霜|闪电|混沌)伤害$/, toEn: (_, n, t) => `Attacks Gain ${n}% of Damage as Extra ${ZH_DAMAGE_TYPE_TO_EN[t]} Damage` },
  { zhPattern: /^目标身上每有一层诅咒，使用法术击中时，获得相当于伤害 (\d+)% 的额外(火焰|冰霜|闪电|物理|混沌)伤害$/, toEn: (_, n, t) => `Spell Hits Gain ${n}% of Damage as Extra ${ZH_DAMAGE_TYPE_TO_EN[t]} Damage per Curse on target` },
  { zhPattern: /^战矛的攻击速度提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Attack Speed with Spears` },
  { zhPattern: /^战弩的伤害提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Damage with Crossbows` },
  { zhPattern: /^战吼的伤害提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Warcry Damage` },
  { zhPattern: /^捷技能造成的伤害提高 (\d+)%$/, toEn: (_, n) => `Herald Skills deal ${n}% increased Damage` },
  { zhPattern: /^被触发法术的法术伤害提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Spell Damage with Triggered Spells` },
  { zhPattern: /^能量护盾全满时，法术伤害提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Spell Damage while on Full Energy Shield` },
  { zhPattern: /^当你低血时你的攻击伤害提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Attack Damage when on Low Life` },
  { zhPattern: /^攻击速度降低 (\d+)%$/, toEn: (_, n) => `${n}% reduced Attack Speed` },
  { zhPattern: /^诅咒的效果范围提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Area of Effect of Curses` },
  { zhPattern: /^战吼技能的效果范围提高 (\d+)%$/, toEn: (_, n) => `Warcry Skills have ${n}% increased Area of Effect` },
  { zhPattern: /^效果区域提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Area of Effect` },
  { zhPattern: /^受到你诅咒的敌人承受的伤害提高 (\d+)%$/, toEn: (_, n) => `Enemies you Curse take ${n}% increased Damage` },
  { zhPattern: /^技能速度提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Skill Speed` },
  { zhPattern: /^生命再生率(提高|降低) (\d+)%$/, toEn: (_, d, n) => `${n}% ${d === '提高' ? 'increased' : 'reduced'} Life Regeneration rate` },
  { zhPattern: /^回复速度降低 (\d+)%$/, toEn: (_, n) => `${n}% reduced Recovery rate` },
  { zhPattern: /^充能次数降低 (\d+)%$/, toEn: (_, n) => `${n}% reduced Charges` },
  { zhPattern: /^每秒获得 (\d+(?:\.\d+)?) 次充能$/, toEn: (_, n) => `Gains ${n} Charges per Second` },
  { zhPattern: /^护符每秒获得 (\d+(?:\.\d+)?) 次充能$/, toEn: (_, n) => `Charms gain ${n} Charges per second` },
  { zhPattern: /^获得的(?:护符|咒符)充能(提高|降低) (\d+)%$/, toEn: (_, d, n) => `${n}% ${d === '提高' ? 'increased' : 'reduced'} Charm Charges gained` },
  { zhPattern: /^使用的(?:护符|咒符)充能(提高|降低) (\d+)%$/, toEn: (_, d, n) => `${n}% ${d === '提高' ? 'increased' : 'reduced'} Charm Charges used` },
  { zhPattern: /^(?:护符|咒符)效果的持续时间提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Charm Effect Duration` },
  { zhPattern: /^装填速度降低 (\d+)%$/, toEn: (_, n) => `${n}% reduced Reload Speed` },
  { zhPattern: /^装备(左|右)边戒指获得的加成提高 (\d+)%$/, toEn: (_, side, n) => `${n}% increased bonuses gained from ${side === '左' ? 'left' : 'right'} Equipped Ring` },
  { zhPattern: /^镶嵌的符文效果提高 (\d+)%$/, toEn: (_, n) => `${n}% increased effect of Socketed Runes` },
  { zhPattern: /^此物品可作为(头盔|手套)获得镶嵌物的加成$/, toEn: (_, slot) => `This item gains bonuses from Socketed Items as though it was a ${slot === '头盔' ? 'Helmet' : 'Gloves'}` },
  { zhPattern: /^外延(速度|元素伤害|物理伤害|抗性)词缀增幅提高 (\d+)%$/, toEn: (_, t, n) => `${n}% increased Explicit ${({ 速度: 'Speed', 元素伤害: 'Elemental', 物理伤害: 'Physical', 抗性: 'Resistance' } as Record<string, string>)[t]} Modifier magnitudes` },
  { zhPattern: /^照亮范围(提高|降低) (\d+)%$/, toEn: (_, d, n) => `${n}% ${d === '提高' ? 'increased' : 'reduced'} Light Radius` },
  { zhPattern: /^在场范围降低 (\d+)%$/, toEn: (_, n) => `${n}% reduced Presence Area of Effect` },
  { zhPattern: /^\+(\d+) (智慧|力量|敏捷)需求$/, toEn: (_, n, t) => `+${n} ${ZH_ATTR_TO_EN[t]} Requirement` },
  { zhPattern: /^获得相当于能量护盾上限 (\d+)% 的晕眩阈值$/, toEn: (_, n) => `Gain Stun Threshold equal to ${n}% of maximum Energy Shield` },
  { zhPattern: /^每有一级玩家等级，\+(\d+) 闪避值$/, toEn: (_, n) => `+${n} to Evasion Rating per Level` },
  { zhPattern: /^每有一级玩家等级，\+(\d+) 能量护盾上限$/, toEn: (_, n) => `+${n} to maximum Energy Shield per Level` },
  { zhPattern: /^攻击击中承受 (-\d+) 物理伤害$/, toEn: (_, n) => `${n} Physical Damage taken from Attack Hits` },
  { zhPattern: /^每个镶嵌的插槽使晕眩阈值 \+(\d+)$/, toEn: (_, n) => `+${n} to Stun Threshold per Socketed Item` },
  { zhPattern: /^被包围需要的敌人减少 (\d+) 名$/, toEn: (_, n) => `Require ${n} fewer enemies to be Surrounded` },
  { zhPattern: /^击中时(?:赋予|获得) (\d+) 点?怒火$/, toEn: (_, n) => `Gain ${n} Rage on Hit` },
  { zhPattern: /^近战击中时获得 (\d+) 怒火$/, toEn: (_, n) => `Gain ${n} Rage on Melee Hit` },
  { zhPattern: /^被敌人击中时获得 (\d+) 点怒火$/, toEn: (_, n) => `Gain ${n} Rage when Hit by an Enemy` },
  { zhPattern: /^击中时有 (\d+)% 的几率造成流血$/, toEn: (_, n) => `${n}% chance to cause Bleeding on Hit` },
  { zhPattern: /^击中时有 (\d+)% 的几率使目标中毒$/, toEn: (_, n) => `${n}% chance to Poison on Hit` },
  { zhPattern: /^击中时有 (\d+)% 的几率使目标恍惚$/, toEn: (_, n) => `${n}% chance to Daze on Hit` },
  { zhPattern: /^击中有 (\d+)% 的几率获得 (\d+) 秒猛攻$/, toEn: (_, n, t) => `${n}% chance to gain Onslaught for ${t} seconds on Hit` },
  { zhPattern: /^此武器进行造成最后一击时有 (\d+)% 的几率获得猛攻$/, toEn: (_, n) => `${n}% chance to gain Onslaught on Killing Blow with this Weapon` },
  { zhPattern: /^造成异常状态的几率提高 (\d+)%$/, toEn: (_, n) => `${n}% increased chance to inflict Ailments` },
  { zhPattern: /^中毒持续时间降低 (\d+)%$/, toEn: (_, n) => `${n}% reduced Poison Duration` },
  { zhPattern: /^目标可以同时受到你造成的 \+(\d+) 个中毒效果影响$/, toEn: (_, n) => `Targets can be affected by +${n} of your Poisons at the same time` },
  { zhPattern: /^点燃强度提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Ignite Magnitude` },
  { zhPattern: /^易燃强度提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Flammability Magnitude` },
  { zhPattern: /^敌人被点燃的持续时间降低 (\d+)%$/, toEn: (_, n) => `${n}% reduced Ignite Duration on Enemies` },
  { zhPattern: /^敌人被冰缓的持续时间提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Chill Duration on Enemies` },
  { zhPattern: /^敌人受到的元素异常状态时间提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Elemental Ailment Duration on Enemies` },
  { zhPattern: /^你被感电的持续时间降低 (\d+)%$/, toEn: (_, n) => `${n}% reduced Shock Duration on you` },
  { zhPattern: /^你受到的非伤害性异常状态的效果降低 (\d+)%$/, toEn: (_, n) => `${n}% reduced Effect of Non-Damaging Ailments on you` },
  { zhPattern: /^你的暴击造成的伤害性异常状态强度提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Magnitude of Damaging Ailments you inflict with Critical Hits` },
  { zhPattern: /^法术伤害的 (\d+)% 转化为生命偷取$/, toEn: (_, n) => `${n}% of Spell Damage Leeched as Life` },
  { zhPattern: /^(生命|魔力)偷取量提高 (\d+)%$/, toEn: (_, t, n) => `${n}% increased amount of ${t === '生命' ? 'Life' : 'Mana'} Leeched` },
  { zhPattern: /^对你的击中的暴击伤害加成降低 (\d+)%$/, toEn: (_, n) => `${n}% reduced Extra Damage taken from Critical Hits` },
  { zhPattern: /^使用技能时失去 (\d+) 生命$/, toEn: (_, n) => `Lose ${n} Life when you use a Skill` },
  { zhPattern: /^每点燃 1 个敌人，则受到 (\d+) 火焰伤害$/, toEn: (_, n) => `Take ${n} Fire Damage when you Ignite an Enemy` },
  { zhPattern: /^(\d+) - (\d+) 物理荆棘伤害$/, toEn: (_, a, b) => `${a} to ${b} Physical Thorns damage` },
  { zhPattern: /^荆棘伤害提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Thorns Damage` },
  // Flat Life / Mana / ES / Spirit / Ward (supports PoE 1 最大生命, PoE 2 生命上限, and TW variants)
  {
    zhPattern: /^(?:(?:最大生命值?|生命值?上限)\s*\+?(\d+)|\+(\d+)\s*点?(?:最大生命值?|生命值?上限|生命))$/,
    toEn: (_, a, b) => `+${a || b} to maximum Life`,
  },
  {
    zhPattern: /^(?:(?:最大魔力值?|魔力值?上限)\s*\+?(\d+)|\+(\d+)\s*点?(?:最大魔力值?|魔力值?上限|魔力))$/,
    toEn: (_, a, b) => `+${a || b} to maximum Mana`,
  },
  {
    zhPattern: /^(?:(?:最大能量护盾|能量护盾上限|能量护盾)\s*\+?(\d+)|\+(\d+)\s*点?(?:最大能量护盾|能量护盾上限|能量护盾))$/,
    toEn: (_, a, b) => `+${a || b} to maximum Energy Shield`,
  },
  {
    zhPattern: /^(?:(?:最大精魂|精魂上限|精魂)\s*\+?(\d+)|\+(\d+)\s*点?(?:最大)?精魂(?:上限)?)$/,
    toEn: (_, a, b) => `+${a || b} to Spirit`,
  },
  {
    zhPattern: /^(?:(?:最大)?(?:符文)?结界(?:上限)?\s*\+?(\d+)|\+(\d+)\s*点?(?:最大)?(?:符文)?结界(?:上限)?)$/,
    toEn: (_, a, b) => `+${a || b} to Ward`,
  },
  // Increased % Life / ES / Mana / Armour / Evasion / Ward / Hybrid Defences
  {
    zhPattern: /^(?:最大生命值?|生命值?上限)(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased maximum Life`,
  },
  {
    zhPattern: /^(?:最大能量护盾|能量护盾上限)(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased maximum Energy Shield`,
  },
  {
    zhPattern: /^能量护盾(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Energy Shield`,
  },
  {
    zhPattern: /^(?:最大魔力值?|魔力值?上限)(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased maximum Mana`,
  },
  {
    zhPattern: /^(?:符文)?结界(?:上限)?(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Ward`,
  },
  {
    zhPattern: /^全局护甲值?[，,、]\s*闪避值?[和与]\s*能量护盾(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Global Defences`,
  },
  {
    zhPattern: /^护甲值?[，,、]\s*闪避值?[和与]\s*能量护盾(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Armour, Evasion and Energy Shield`,
  },
  {
    zhPattern: /^护甲值?[和与]闪避值?(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Armour and Evasion`,
  },
  {
    zhPattern: /^闪避值?[和与]护甲值?(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Evasion Rating and Armour`,
  },
  {
    zhPattern: /^(?:护甲值?[和与]能量护盾|能量护盾[和与]护甲值?)(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Armour and Energy Shield`,
  },
  {
    zhPattern: /^(?:闪避值?[和与]能量护盾|能量护盾[和与]闪避值?)(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Evasion and Energy Shield`,
  },
  {
    zhPattern: /^护甲值?(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Armour`,
  },
  {
    zhPattern: /^闪避值?(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Evasion Rating`,
  },
  {
    zhPattern: /^(?:护甲值?\s*\+(\d+)|\+(\d+)\s*点?护甲值?)$/,
    toEn: (_, a, b) => `+${a || b} to Armour`,
  },
  {
    zhPattern: /^(?:闪避值?\s*\+(\d+)|\+(\d+)\s*点?闪避值?)$/,
    toEn: (_, a, b) => `+${a || b} to Evasion Rating`,
  },
  // Attributes (single, dual, all)
  {
    zhPattern: /^(?:\+(\d+)\s*(力量|敏捷|智慧)[和与](力量|敏捷|智慧)|(力量|敏捷|智慧)[和与](力量|敏捷|智慧)\s*\+(\d+))$/,
    toEn: (_, v1, a1, b1, a2, b2, v2) => {
      const v = v1 || v2;
      const first = ZH_ATTR_TO_EN[a1 || a2] ?? (a1 || a2);
      const second = ZH_ATTR_TO_EN[b1 || b2] ?? (b1 || b2);
      return `+${v} to ${first} and ${second}`;
    },
  },
  {
    zhPattern: /^\+(\d+)\s*点?(力量|敏捷|智慧|全属性|所有属性)$/,
    toEn: (_, v, attr) => `+${v} to ${ZH_ATTR_TO_EN[attr] ?? attr}`,
  },
  {
    zhPattern: /^(力量|敏捷|智慧|全属性|所有属性)\s*\+(\d+)$/,
    toEn: (_, attr, v) => `+${v} to ${ZH_ATTR_TO_EN[attr] ?? attr}`,
  },
  // Resistances (all elemental, dual, max, single)
  {
    zhPattern: /^(?:全元素抗性|所有元素抗性)\s*([+-]?\d+)%$/,
    toEn: (_, v) => `${v.startsWith('-') ? v : `+${v.replace(/^\+/, '')}`}% to all Elemental Resistances`,
  },
  {
    zhPattern: /^([+-]?\d+)%\s*(?:全元素抗性|所有元素抗性)$/,
    toEn: (_, v) => `${v.startsWith('-') ? v : `+${v.replace(/^\+/, '')}`}% to all Elemental Resistances`,
  },
  {
    zhPattern: /^(?:(?:所有|全)?元素抗性上限\s*([+-]?\d+)%|([+-]?\d+)%\s*(?:所有|全)?元素抗性上限)$/,
    toEn: (_, a, b) => {
      const raw = (a || b)!;
      const signed = raw.startsWith('-') ? raw : `+${raw.replace(/^\+/, '')}`;
      return `${signed}% to all maximum Elemental Resistances`;
    },
  },
  // PoE 2 Mageblood Legacies, Kalandra's Touch, Morior Invictus (per Socket filled), Atziri's Disdain & 0.5 CN mods
  {
    zhPattern: /^(紫晶|玄武岩|灰岩|钻石|黄金|坚岩|青玉|水银|红玉|蓝玉|白银|辉锑|硫磺|黄玉)\s*继承$/,
    toEn: (_, k) => {
      const legacyMap: Record<string, string> = {
        紫晶: 'Amethyst',
        玄武岩: 'Basalt',
        灰岩: 'Bismuth',
        钻石: 'Diamond',
        黄金: 'Gold',
        坚岩: 'Granite',
        青玉: 'Jade',
        水银: 'Quicksilver',
        红玉: 'Ruby',
        蓝玉: 'Sapphire',
        白银: 'Silver',
        辉锑: 'Stibnite',
        硫磺: 'Sulphur',
        黄玉: 'Topaz',
      };
      return `Legacy of ${legacyMap[k] ?? k}`;
    },
  },
  {
    zhPattern: /^你每拥有一个重复的法师遗产[，,]\s*所有法师遗产效果提高\s*(\d+)%$/,
    toEn: (_, v) => `All Mage's Legacies have ${v}% increased effect per duplicate Mage's Legacy you have`,
  },
  {
    zhPattern: /^映射另一枚戒指$/,
    toEn: () => 'Reflects your other Ring',
  },
  {
    zhPattern: /^每个镶嵌的插槽使所有元素抗性\s*\+?(\d+)%$/,
    toEn: (_, v) => `+${v}% to all Elemental Resistances per Socket filled`,
  },
  {
    zhPattern: /^每个镶嵌的插槽使(火焰|冰霜|冰冷|闪电|混沌)抗性\s*\+?(\d+)%$/,
    toEn: (_, el, v) => `+${v}% to ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Resistance per Socket filled`,
  },
  {
    zhPattern: /^每个镶嵌的插槽使所有属性\s*\+?(\d+)$/,
    toEn: (_, v) => `+${v} to all Attributes per Socket filled`,
  },
  {
    zhPattern: /^每个镶嵌的插槽使(力量|敏捷|智慧)\s*\+?(\d+)$/,
    toEn: (_, attr, v) => `+${v} to ${ZH_ATTR_TO_EN[attr] ?? attr} per Socket filled`,
  },
  {
    zhPattern: /^每个镶嵌的插槽使精魂\s*\+?(\d+)$/,
    toEn: (_, v) => `+${v} to Spirit per Socket filled`,
  },
  {
    zhPattern: /^每个镶嵌的插槽使(?:最大生命|生命上限)\s*\+?(\d+)$/,
    toEn: (_, v) => `+${v} to maximum Life per Socket filled`,
  },
  {
    zhPattern: /^每个镶嵌的插槽使(?:最大魔力|魔力上限)\s*\+?(\d+)$/,
    toEn: (_, v) => `+${v} to maximum Mana per Socket filled`,
  },
  {
    zhPattern: /^每个镶嵌的插槽使(?:最大能量护盾|能量护盾上限)\s*\+?(\d+)$/,
    toEn: (_, v) => `+${v} to maximum Energy Shield per Socket filled`,
  },
  {
    zhPattern: /^每个镶嵌的插槽使?(?:最大生命|生命上限)(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased maximum Life per Socket filled`,
  },
  {
    zhPattern: /^每个镶嵌的插槽使?(?:最大魔力|魔力上限)(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased maximum Mana per Socket filled`,
  },
  {
    zhPattern: /^每个镶嵌的插槽使?全局护甲值?[，,、]\s*闪避值?[和与]\s*能量护盾(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Global Defences per Socket filled`,
  },
  {
    zhPattern: /^(?:最大生命|生命上限)总降\s*(\d+)%$/,
    toEn: (_, v) => `${v}% less maximum Life`,
  },
  {
    zhPattern: /^(?:最大生命|生命上限)总增\s*(\d+)%$/,
    toEn: (_, v) => `${v}% more maximum Life`,
  },
  {
    zhPattern: /^(?:最大能量护盾|能量护盾上限)总降\s*(\d+)%$/,
    toEn: (_, v) => `${v}% less maximum Energy Shield`,
  },
  {
    zhPattern: /^(?:最大能量护盾|能量护盾上限)总增\s*(\d+)%$/,
    toEn: (_, v) => `${v}% more maximum Energy Shield`,
  },
  {
    zhPattern: /^你的抗性上限为\s*(\d+)%$/,
    toEn: (_, v) => `Your Maximum Resistances are ${v}%`,
  },
  {
    zhPattern: /^每个暴击球使所有元素抗性\s*([+-]?\d+)%$/,
    toEn: (_, v) => `${v}% to all Elemental Resistances per Power Charge`,
  },
  {
    zhPattern: /^每件有(火焰|冰霜|冰冷|闪电|混沌)抗性词缀的装备物品[，,]\s*使(火焰|冰霜|冰冷|闪电|混沌)[与和](火焰|冰霜|冰冷|闪电|混沌)抗性\s*\+(\d+)%$/,
    toEn: (_, condEl, e1, e2, v) =>
      `+${v}% to ${ZH_DAMAGE_TYPE_TO_EN[e1] ?? e1} and ${ZH_DAMAGE_TYPE_TO_EN[e2] ?? e2} Resistances per Equipped Item with a ${ZH_DAMAGE_TYPE_TO_EN[condEl] ?? condEl} Resistance Modifier`,
  },
  {
    zhPattern: /^(前缀|后缀)效果(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, affix, v) => `${v}% increased effect of ${affix === '前缀' ? 'Prefix' : 'Suffix'} Modifiers`,
  },
  {
    zhPattern: /^(力量|敏捷|智慧)(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, attr, v) => `${v}% increased ${ZH_ATTR_TO_EN[attr] ?? attr}`,
  },
  {
    zhPattern: /^(?:所有|全)属性(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Attributes`,
  },
  {
    zhPattern: /^获得等同(?:于)?(?:最大生命|生命上限)\s*(\d+)%\s*的额外(?:最大)?能量护盾$/,
    toEn: (_, v) => `Gain ${v}% of Maximum Life as Extra Maximum Energy Shield`,
  },
  {
    zhPattern: /^\+?(\d+)%\s*的护甲同样作用于元素伤害$/,
    toEn: (_, v) => `${v}% of Armour also applies to Elemental Damage`,
  },
  {
    zhPattern: /^镶嵌的增幅器物品效果(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased effect of Socketed Items`,
  },
  {
    zhPattern: /^镶嵌在该物品上的雕像获得其自身的绑定词缀的强化效果$/,
    toEn: () => 'Idols socketed in this item gain the benefits of their Bonded modifiers',
  },
  {
    zhPattern: /^已装备的头盔每有\s*(\d+)\s*点护甲[，,]\s*(?:最大生命|生命上限)\s*\+(\d+)$/,
    toEn: (_, per, val) => `+${val} to maximum Life per ${per} Armour on Equipped Helmet`,
  },
  {
    zhPattern: /^装备法器的能量护盾(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Energy Shield from Equipped Focus`,
  },
  {
    zhPattern: /^同时获得\s*(\d+)\s*防卫$/,
    toEn: (_, v) => `+${v} to Ward`,
  },
  {
    zhPattern: /^冷却回复速度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Cooldown Recovery Rate`,
  },
  {
    zhPattern: /^召唤生物的暴击伤害加成(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `Minions have ${v}% increased Critical Damage Bonus`,
  },
  {
    zhPattern: /^具有\s*(\d+)\s*个(?:咒|护)符位$/,
    toEn: (_, v) => `Has ${v} Charm Slots`,
  },
  {
    zhPattern: /^(?:(火焰|冰霜|冰冷|闪电|混沌)[和与](火焰|冰霜|冰冷|闪电|混沌)抗性\s*\+?(\d+)%|\+(\d+)%\s*(火焰|冰霜|冰冷|闪电|混沌)[和与](火焰|冰霜|冰冷|闪电|混沌)抗性)$/,
    toEn: (_, e1, e2, v1, v2, e3, e4) => {
      const v = v1 || v2;
      const first = ZH_DAMAGE_TYPE_TO_EN[e1 || e3] ?? (e1 || e3);
      const second = ZH_DAMAGE_TYPE_TO_EN[e2 || e4] ?? (e2 || e4);
      return `+${v}% to ${first} and ${second} Resistances`;
    },
  },
  {
    zhPattern: /^(火焰|冰霜|冰冷|闪电|混沌)抗性上限\s*([+-]?\d+)%$/,
    toEn: (_, el, v) => `${v.startsWith('-') ? v : `+${v.replace(/^\+/, '')}`}% to maximum ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Resistance`,
  },
  {
    zhPattern: /^([+-]?\d+)%\s*(?:最大)?(火焰|冰霜|冰冷|闪电|混沌)抗性上限$/,
    toEn: (_, v, el) => `${v.startsWith('-') ? v : `+${v.replace(/^\+/, '')}`}% to maximum ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Resistance`,
  },
  {
    zhPattern: /^\+(\d+)%\s*最大(火焰|冰霜|冰冷|闪电|混沌)抗性$/,
    toEn: (_, v, el) => `+${v}% to maximum ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Resistance`,
  },
  {
    zhPattern: /^(火焰|冰霜|冰冷|闪电|混沌)抗性\s*([+-]?\d+)%$/,
    toEn: (_, el, v) => `${v.startsWith('-') ? v : `+${v.replace(/^\+/, '')}`}% to ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Resistance`,
  },
  {
    zhPattern: /^([+-]?\d+)%\s*(火焰|冰霜|冰冷|闪电|混沌)抗性$/,
    toEn: (_, v, el) => `${v.startsWith('-') ? v : `+${v.replace(/^\+/, '')}`}% to ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Resistance`,
  },
  // Added flat damage
  {
    zhPattern: /^(?:击中)?附加\s*(\d+)\s*(?:-|–|~|到|至)\s*(\d+)\s*点?(?:基础)?(物理|火焰|冰霜|冰冷|闪电|混沌)伤害$/,
    toEn: (_, min, max, el) => `Adds ${min} to ${max} ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Damage`,
  },
  {
    zhPattern: /^法术附加\s*(\d+)\s*(?:-|–|~|到|至)\s*(\d+)\s*点?(?:基础)?(物理|火焰|冰霜|冰冷|闪电|混沌)伤害$/,
    toEn: (_, min, max, el) => `Adds ${min} to ${max} ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Damage to Spells`,
  },
  {
    zhPattern: /^攻击附加\s*(\d+)\s*(?:-|–|~|到|至)\s*(\d+)\s*点?(?:基础)?(物理|火焰|冰霜|冰冷|闪电|混沌)伤害$/,
    toEn: (_, min, max, el) => `Adds ${min} to ${max} ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Damage to Attacks`,
  },
  // Gain as Extra Damage (PoE 1 & PoE 2)
  {
    zhPattern: /^获得相当于伤害\s*(\d+)%\s*的所有元素额外伤害$/,
    toEn: (_, v) => `Gain ${v}% of Damage as Extra Elemental Damage`,
  },
  {
    zhPattern: /^获得相当于伤害\s*(\d+)%\s*的额外(火焰|冰霜|冰冷|闪电|混沌)伤害$/,
    toEn: (_, v, el) => `Gain ${v}% of Damage as Extra ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Damage`,
  },
  {
    zhPattern: /^获得相当于物理伤害\s*(\d+)%\s*的额外(火焰|冰霜|冰冷|闪电|混沌)伤害$/,
    toEn: (_, v, el) => `Gain ${v}% of Physical Damage as Extra ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Damage`,
  },
  {
    zhPattern: /^获得相当于元素伤害\s*(\d+)%\s*的额外混沌伤害$/,
    toEn: (_, v) => `Gain ${v}% of Elemental Damage as Extra Chaos Damage`,
  },
  // Increased / More Damage
  {
    zhPattern: /^(物理|火焰|冰霜|冰冷|闪电|混沌|元素)伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, el, v) => `${v}% increased ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Damage`,
  },
  {
    zhPattern: /^攻击(?:技能的?)?(物理|火焰|冰霜|冰冷|闪电|混沌|元素)伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, el, v) => `${v}% increased ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Damage with Attack Skills`,
  },
  {
    zhPattern: /^法术伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Spell Damage`,
  },
  {
    zhPattern: /^攻击伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Attack Damage`,
  },
  {
    zhPattern: /^投射物伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Projectile Damage`,
  },
  {
    zhPattern: /^近战物理伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Melee Physical Damage`,
  },
  {
    zhPattern: /^近战伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Melee Damage`,
  },
  {
    zhPattern: /^范围伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Area Damage`,
  },
  {
    zhPattern: /^伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Damage`,
  },
  {
    zhPattern: /^(物理|火焰|冰霜|冰冷|闪电|混沌|元素)伤害总增\s*(\d+)%$/,
    toEn: (_, el, v) => `${v}% more ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Damage`,
  },
  {
    zhPattern: /^法术伤害总增\s*(\d+)%$/,
    toEn: (_, v) => `${v}% more Spell Damage`,
  },
  {
    zhPattern: /^攻击伤害总增\s*(\d+)%$/,
    toEn: (_, v) => `${v}% more Attack Damage`,
  },
  {
    zhPattern: /^伤害总增\s*(\d+)%$/,
    toEn: (_, v) => `${v}% more Damage`,
  },
  // Speed
  {
    zhPattern: /^攻击[和与]施法速度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Attack and Cast Speed`,
  },
  {
    zhPattern: /^攻击速度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Attack Speed`,
  },
  {
    zhPattern: /^施法速度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Cast Speed`,
  },
  {
    zhPattern: /^移动速度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Movement Speed`,
  },
  // Crit
  {
    zhPattern: /^法术暴击(?:率|几率)(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Critical Strike Chance for Spells`,
  },
  {
    zhPattern: /^全局暴击(?:率|几率)(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Global Critical Strike Chance`,
  },
  {
    zhPattern: /^(?:攻击)?暴击(?:率|几率)(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Critical Strike Chance`,
  },
  {
    zhPattern: /^(?:全局|法术)?暴击伤害加成(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `+${v}% to Global Critical Strike Multiplier`,
  },
  {
    zhPattern: /^(?:全局|法术)?暴击伤害加成\s*\+?(\d+)%$/,
    toEn: (_, v) => `+${v}% to Global Critical Strike Multiplier`,
  },
  {
    zhPattern: /^\+(\d+)%\s*(?:全局|法术)?暴击伤害加成$/,
    toEn: (_, v) => `+${v}% to Global Critical Strike Multiplier`,
  },
  // Accuracy, Block, Spell Suppression, Regen, Mana Regen, Penetration
  {
    zhPattern: /^(?:命中值?\s*\+?(\d+)|\+(\d+)\s*点?命中值?)$/,
    toEn: (_, a, b) => `+${a || b} to Accuracy Rating`,
  },
  {
    zhPattern: /^命中值?(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Accuracy Rating`,
  },
  {
    zhPattern: /^魔力(?:再生率|回复速度)(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Mana Regeneration Rate`,
  },
  {
    zhPattern: /^(?:法术伤害压制率\s*\+?(\d+)%|\+(\d+)%\s*法术伤害压制率)$/,
    toEn: (_, a, b) => `+${a || b}% chance to Suppress Spell Damage`,
  },
  {
    zhPattern: /^(?:\+(\d+)%\s*攻击格挡(?:率|几率)|攻击格挡(?:率|几率)\s*\+?(\d+)%)$/,
    toEn: (_, a, b) => `+${a || b}% Chance to Block Attack Damage`,
  },
  {
    zhPattern: /^(?:\+(\d+)%\s*法术格挡(?:率|几率)|法术格挡(?:率|几率)\s*\+?(\d+)%)$/,
    toEn: (_, a, b) => `+${a || b}% Chance to Block Spell Damage`,
  },
  {
    zhPattern: /^(?:每秒再生\s*(\d+(?:\.\d+)?)\s*(?:点)?生命|每秒(?:生命再生|回复)\s*(\d+(?:\.\d+)?)\s*(?:点)?生命?)$/,
    toEn: (_, a, b) => `Regenerate ${a || b} Life per second`,
  },
  {
    zhPattern: /^每秒(?:再生|回复|生命再生)\s*(\d+(?:\.\d+)?)%\s*(?:最大)?生命$/,
    toEn: (_, v) => `Regenerate ${v}% of Life per second`,
  },
  {
    zhPattern: /^(?:伤害|该武器的攻击)穿透\s*(\d+)%\s*的?(火焰|冰霜|冰冷|闪电|混沌|元素)抗性$/,
    toEn: (_, v, el) => `Damage Penetrates ${v}% ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Resistance`,
  },
  {
    zhPattern: /^武器攻击的基础暴击率为\s*(\d+(?:\.\d+)?)%$/,
    toEn: (_, v) => `Base Critical Strike Chance for Attacks with Weapons is ${v}%`,
  },
  {
    zhPattern: /^击中基础暴击率\s*\+?(\d+(?:\.\d+)?)%$/,
    toEn: (_, v) => `Hits have +${v}% to Critical Strike Chance`,
  },
  {
    zhPattern: /^装备的胸甲提供的护甲翻倍$/,
    toEn: () => `Armour from Equipped Body Armour is doubled`,
  },
  {
    zhPattern: /^护甲值的\s*(\d+)%\s*同样作用于承受的火焰、冰霜和闪电击中伤害$/,
    toEn: (_, v) => `${v}% of Armour applies to Fire, Cold and Lightning Damage taken from Hits`,
  },
  {
    zhPattern: /^最大(暴击|狂怒|耐力)球数量\s*\+?(\d+)$/,
    toEn: (_, charge, v) => {
      const map: Record<string, string> = { 暴击: 'Power', 狂怒: 'Frenzy', 耐力: 'Endurance' };
      return `+${v} to Maximum ${map[charge] ?? charge} Charges`;
    },
  },
  {
    zhPattern: /^非诅咒光环效果(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased effect of Non-Curse Auras from your Skills`,
  },
  {
    zhPattern: /^诅咒效果(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Effect of your Curses`,
  },
  {
    zhPattern: /^(\d+)%\s*闪电伤害转化为冰霜伤害$/,
    toEn: (_, v) => `${v}% of Lightning Damage Converted to Cold Damage`,
  },
  {
    zhPattern: /^(\d+)%\s*冰霜伤害转化为火焰伤害$/,
    toEn: (_, v) => `${v}% of Cold Damage Converted to Fire Damage`,
  },
  {
    zhPattern: /^(\d+)%\s*火焰伤害转化为混沌伤害$/,
    toEn: (_, v) => `${v}% of Fire Damage Converted to Chaos Damage`,
  },
  {
    zhPattern: /^额外物理伤害减免\s*\+?(\d+)%$/,
    toEn: (_, v) => `+${v}% additional Physical Damage Reduction`,
  },
  {
    zhPattern: /^每个(暴击|狂怒|耐力)球使(法术)?伤害提高\s*(\d+)%$/,
    toEn: (_, charge, spell, v) => {
      const map: Record<string, string> = { 暴击: 'Power', 狂怒: 'Frenzy', 耐力: 'Endurance' };
      return `${v}% increased ${spell ? 'Spell ' : ''}Damage per ${map[charge] ?? charge} Charge`;
    },
  },
  {
    zhPattern: /^每个暴击球提供\s*\+?(\d+)%\s*暴击伤害加成$/,
    toEn: (_, v) => `+${v}% to Critical Strike Multiplier per Power Charge`,
  },
  {
    zhPattern: /^每\s*(\d+)\s*点(力量|敏捷|智慧)使(法术|攻击)?伤害提高\s*(\d+)%$/,
    toEn: (_, n, attr, scope, v) => {
      const scopeEn = scope === '法术' ? 'Spell ' : scope === '攻击' ? 'Attack ' : '';
      return `${v}% increased ${scopeEn}Damage per ${n} ${ZH_ATTR_TO_EN[attr] ?? attr}`;
    },
  },
  {
    zhPattern: /^伤害的\s*(\d+(?:\.\d+)?)%\s*偷取为(生命|能量护盾|魔力)$/,
    toEn: (_, v, pool) => {
      const map: Record<string, string> = { 生命: 'Life', 能量护盾: 'Energy Shield', 魔力: 'Mana' };
      return `${v}% of Damage Leeched as ${map[pool] ?? pool}`;
    },
  },
  {
    zhPattern: /^获得等同于最大魔力\s*(\d+)%\s*的额外最大能量护盾$/,
    toEn: (_, v) => `Gain ${v}% of Maximum Mana as Extra Maximum Energy Shield`,
  },
  {
    zhPattern: /^周围敌人的(火焰|冰霜|闪电|混沌)抗性\s*([+-]?\d+)%$/,
    toEn: (_, el, v) => `Nearby Enemies have ${v}% to ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Resistance`,
  },
  {
    zhPattern: /^被你嘲讽的敌人承受的伤害提高\s*(\d+)%$/,
    toEn: (_, v) => `Enemies Taunted by you take ${v}% increased Damage`,
  },
  {
    zhPattern: /^闪避值和护甲提高\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Evasion Rating and Armour`,
  },
  {
    zhPattern: /^最小(暴击|狂怒|耐力)球数量\s*\+?(\d+)$/,
    toEn: (_, charge, v) => {
      const map: Record<string, string> = { 暴击: 'Power', 狂怒: 'Frenzy', 耐力: 'Endurance' };
      return `+${v} to Minimum ${map[charge] ?? charge} Charges`;
    },
  },
  {
    zhPattern: /^每点怒火(?:同时)?提供\s*(\d+)%\s*攻击速度(?:提高|增加)$/,
    toEn: (_, v) => `Every Rage also grants ${v}% increased Attack Speed`,
  },
  {
    zhPattern: /^力量的伤害加成也作用于所有法术伤害$/,
    toEn: () => `Strength's Damage bonus applies to all Spell Damage as well`,
  },
  {
    zhPattern: /^受到的伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Damage taken`,
  },
  // Skill Gem Level & Quality bonuses (PoE 1 & PoE 2 Chinese/TW clipboard / custom mods)
  {
    zhPattern: /^(?:\+(\d+)\s*)?所有技能(?:宝石|石)的?等级(?:\s*\+(\d+))?$/,
    toEn: (_, a, b) => `+${a || b} to Level of all Skill Gems`,
  },
  {
    zhPattern: /^(?:\+(\d+)\s*)?所有技能的?等级(?:\s*\+(\d+))?$/,
    toEn: (_, a, b) => `+${a || b} to Level of all Skills`,
  },
  {
    zhPattern: /^(?:\+(\d+)\s*)?所有(火焰|冰霜|冰冷|闪电|物理|混沌|元素)法术技能(?:宝石|石)?的?等级(?:\s*\+(\d+))?$/,
    toEn: (_, a, el, b) => `+${a || b} to Level of all ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Spell Skill Gems`,
  },
  {
    zhPattern: /^(?:\+(\d+)\s*)?所有(法术|攻击|近战|投射物|弓|召唤生物|光环|诅咒|火焰|冰霜|冰冷|闪电|物理|混沌|元素)技能(?:宝石|石)?的?等级(?:\s*\+(\d+))?$/,
    toEn: (_, a, tag, b) => {
      const map: Record<string, string> = {
        法术: 'Spell',
        攻击: 'Attack',
        近战: 'Melee',
        投射物: 'Projectile',
        弓: 'Bow',
        召唤生物: 'Minion',
        光环: 'Aura',
        诅咒: 'Curse',
        ...ZH_DAMAGE_TYPE_TO_EN,
      };
      return `+${a || b} to Level of all ${map[tag] ?? tag} Skill Gems`;
    },
  },
  {
    zhPattern: /^(?:\+(\d+)%\s*)?所有技能(?:宝石|石)?的?品质(?:\s*\+(\d+)%)?$/,
    toEn: (_, a, b) => `+${a || b}% to Quality of all Skill Gems`,
  },
  {
    zhPattern: /^所有元素抗性上限\s*\+(\d+)%$/,
    toEn: (_, v) => `+${v}% to all maximum Elemental Resistances`,
  },
  {
    zhPattern: /^此物品上插槽中(?:(?:火焰|冰霜|冰冷|闪电|物理|混沌|元素|召唤生物|法术|攻击|光环|辅助|力量|敏捷|智慧)?)?(?:技能)?宝石等级\s*\+(\d+)$/,
    toEn: (full, v) => {
      const m = full.match(/插槽中(火焰|冰霜|冰冷|闪电|物理|混沌|元素|召唤生物|法术|攻击|光环|辅助|力量|敏捷|智慧)/);
      const map: Record<string, string> = {
        召唤生物: 'Minion',
        法术: 'Spell',
        攻击: 'Attack',
        光环: 'Aura',
        辅助: 'Support',
        力量: 'Strength',
        敏捷: 'Dexterity',
        智慧: 'Intelligence',
        ...ZH_DAMAGE_TYPE_TO_EN,
      };
      const tag = m?.[1] ? `${map[m[1]] ?? m[1]} ` : '';
      return `+${v} to Level of Socketed ${tag}Gems`;
    },
  },
  // PoE 2 Crossbow reload / bolt count
  {
    zhPattern: /^(?:弩|十字弓)装填速度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Crossbow Reload Speed`,
  },
  {
    zhPattern: /^(?:弩|十字弓)可额外装填\s*1\s*发弩箭$/,
    toEn: () => 'Crossbows load an additional Bolt',
  },
  {
    zhPattern: /^可额外装填\s*1\s*发弩箭$/,
    toEn: () => 'Loads an additional Bolt',
  },
  {
    zhPattern: /^有\s*(\d+)%\s*几率不消耗弩箭$/,
    toEn: (_, v) => `${v}% chance to not consume a Bolt`,
  },
  // PoE 2 Archon / Culling / Spirit / Reservation / Exposure / Curse & Ailment Magnitudes
  {
    zhPattern: /^执政官增益效果(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Effect of Archon Buffs on you`,
  },
  {
    zhPattern: /^扑杀阈值(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Culling Strike Threshold`,
  },
  {
    zhPattern: /^扑杀$/,
    toEn: () => 'Culling Strike',
  },
  {
    zhPattern: /^(?:最大)?精魂(?:上限)?(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Spirit`,
  },
  {
    zhPattern: /^精魂保留效能(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Spirit Reservation Efficiency`,
  },
  {
    zhPattern: /^技能的?魔力保留效能(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Mana Reservation Efficiency of Skills`,
  },
  {
    zhPattern: /^(?:你施加的)?诅咒幅度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Curse Magnitudes`,
  },
  {
    zhPattern: /^光环技能幅度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `Aura Skills have ${v}% increased Magnitude`,
  },
  {
    zhPattern: /^你可以额外施加\s*1\s*个诅咒$/,
    toEn: () => 'You can apply an additional Curse',
  },
  {
    zhPattern: /^你施加的曝露使对应抗性额外降低\s*(\d+)%$/,
    toEn: (_, v) => `Exposure you inflict lowers the affected Resistance by an additional ${v}%`,
  },
  {
    zhPattern: /^你施加的(火焰|冰霜|冰冷|闪电)曝露使总(?:火焰|冰霜|冰冷|闪电)抗性额外降低\s*(\d+)%$/,
    toEn: (_, el, v) => {
      const enEl = ZH_DAMAGE_TYPE_TO_EN[el] ?? el;
      return `${enEl} Exposure you inflict lowers Total ${enEl} Resistance by an extra ${v}%`;
    },
  },
  {
    zhPattern: /^(?:你施加的)?凋零(?:幅度|效果)(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Withered Magnitude`,
  },
  {
    zhPattern: /^(?:你施加的)?感电(?:幅度|效果)(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Magnitude of Shock you inflict`,
  },
  {
    zhPattern: /^(?:符文)?结界恢复速度加快\s*(\d+)%$/,
    toEn: (_, v) => `${v}% faster Restoration of Ward`,
  },
  // PoE 1 Impale / Overleech / Suppression / DoT Multiplier
  {
    zhPattern: /^攻击击中时有\s*(\d+)%\s*几率穿刺敌人$/,
    toEn: (_, v) => `${v}% chance to Impale Enemies on Hit with Attacks`,
  },
  {
    zhPattern: /^穿刺效果(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Impale Effect`,
  },
  {
    zhPattern: /^未保留生命回满时不会移除生命偷取效果$/,
    toEn: () => 'Life Leech effects are not removed when Unreserved Life is Filled',
  },
  {
    zhPattern: /^压制法术伤害时额外防止\s*\+?(\d+)%\s*伤害$/,
    toEn: (_, v) => `Prevent +${v}% of Suppressed Spell Damage`,
  },
  {
    zhPattern: /^(物理|火焰|冰霜|冰冷|闪电|混沌)?持续伤害加成\s*\+?(\d+)%$/,
    toEn: (_, el, v) =>
      el
        ? `+${v}% to ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Damage over Time Multiplier`
        : `+${v}% to Damage over Time Multiplier`,
  },
  // Keystones (PoE 1 3.30 / Timeless / Bloodline & PoE 2)
  { zhPattern: /^灵魂[升昇]华$/, toEn: () => 'Transfiguration of Soul' },
  { zhPattern: /^心灵[升昇]华$/, toEn: () => 'Transfiguration of Mind' },
  { zhPattern: /^躯体[升昇]华$/, toEn: () => 'Transfiguration of Body' },
  { zhPattern: /^腐化之魂$/, toEn: () => 'Corrupted Soul' },
  { zhPattern: /^神圣血肉$/, toEn: () => 'Divine Flesh' },
  { zhPattern: /^永恒青春$/, toEn: () => 'Eternal Youth' },
  { zhPattern: /^苦痛灵曲$/, toEn: () => 'Pain Attunement' },
  { zhPattern: /^钢铁意志$/, toEn: () => 'Iron Will' },
  { zhPattern: /^零点射击$/, toEn: () => 'Point Blank' },
  { zhPattern: /^巨人之血$/, toEn: () => "Giant's Blood" },
  // PoE 2 WeGame CN high-frequency item & passive lines (Wave 6G Addendum)
  {
    zhPattern: /^(?:(?:暴击几率|暴击率)\s*\+(\d+(?:\.\d+)?)%|\+(\d+(?:\.\d+)?)%\s*(?:暴击几率|暴击率))$/,
    toEn: (_, a, b) => `+${a || b}% to Critical Hit Chance`,
  },
  {
    zhPattern: /^(暴击|狂怒|耐力)球数量上限\s*\+?(\d+)$/,
    toEn: (_, charge, v) => {
      const map: Record<string, string> = { 暴击: 'Power', 狂怒: 'Frenzy', 耐力: 'Endurance' };
      return `+${v} to Maximum ${map[charge] ?? charge} Charges`;
    },
  },
  {
    zhPattern: /^召唤生物的?伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `Minions deal ${v}% increased Damage`,
  },
  {
    zhPattern: /^投射物速度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Projectile Speed`,
  },
  {
    zhPattern: /^获得相当于闪避值\s*(\d+)%\s*的偏转值$/,
    toEn: (_, v) => `Gain Deflection Rating equal to ${v}% of Evasion Rating`,
  },
  {
    zhPattern: /^将所受伤害的\s*(\d+(?:\.\d+)?)%\s*吸纳为(生命|魔力|能量护盾)$/,
    toEn: (_, v, pool) => {
      const map: Record<string, string> = { 生命: 'Life', 魔力: 'Mana', 能量护盾: 'Energy Shield' };
      return `${v}% of Damage Taken Recouped as ${map[pool] ?? pool}`;
    },
  },
  {
    zhPattern: /^生命每秒再生\s*(\d+(?:\.\d+)?)%$/,
    toEn: (_, v) => `Regenerate ${v}% of Life per second`,
  },
  {
    zhPattern: /^生命每秒再生\s*(\d+(?:\.\d+)?)$/,
    toEn: (_, v) => `Regenerate ${v} Life per second`,
  },
  {
    zhPattern: /^在场的友军获得相当于伤害\s*(\d+)%\s*的额外(物理|火焰|冰霜|冰冷|闪电|混沌)伤害$/,
    toEn: (_, v, el) =>
      `Allies in your Presence Gain ${v}% of Damage as Extra ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Damage`,
  },
  {
    zhPattern: /^在场的敌人根据最低的抗性抵抗元素伤害$/,
    toEn: () => 'Enemies in your Presence resist Elemental Damage based on their Lowest Resistance',
  },
  {
    zhPattern: /^属性需求(?:降低|减少)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% reduced Attribute Requirements`,
  },
  {
    zhPattern: /^你受到的诅咒效果(提高|增加|降低|减少)\s*(\d+)%$/,
    toEn: (_, dir, v) =>
      `${v}% ${dir === '提高' || dir === '增加' ? 'increased' : 'reduced'} Effect of Curses on you`,
  },
  {
    zhPattern: /^晕眩阈值(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Stun Threshold`,
  },
  {
    zhPattern: /^(?:\+(\d+)\s*晕眩阈值|晕眩阈值\s*\+(\d+))$/,
    toEn: (_, a, b) => `+${a || b} to Stun Threshold`,
  },
  // Wave 6H: High-frequency poe2-wegame-cn combat, defence, minion, presence, flask & unique lines
  { zhPattern: /^你不具有精魂$/, toEn: () => 'You have no Spirit' },
  { zhPattern: /^你不具有元素抗性$/, toEn: () => 'You have no Elemental Resistances' },
  {
    zhPattern: /^(\d+)%\s*的伤害优先从魔力扣除$/,
    toEn: (_, v) => `${v}% of Damage is taken from Mana before Life`,
  },
  {
    zhPattern: /^(?:最大生命|生命上限)的\s*(\d+)%\s*转化为能量护盾$/,
    toEn: (_, v) => `${v}% of Maximum Life Converted to Energy Shield`,
  },
  {
    zhPattern: /^你的暴击伤害加成为\s*(\d+)%$/,
    toEn: (_, v) => `Your Critical Damage Bonus is ${v}%`,
  },
  {
    zhPattern: /^攻击伤害的暴击伤害加成\s*\+?(\d+)%$/,
    toEn: (_, v) => `${v}% increased Critical Damage Bonus for Attacks`,
  },
  {
    zhPattern: /^法术伤害的暴击伤害加成\s*\+?(\d+)%$/,
    toEn: (_, v) => `${v}% increased Critical Damage Bonus for Spells`,
  },
  {
    zhPattern: /^战矛暴击伤害加成\s*\+?(\d+)%$/,
    toEn: (_, v) => `${v}% increased Critical Damage Bonus with Spears`,
  },
  {
    zhPattern: /^每\s*(\d+)\s*点?(?:最大生命|生命上限)使非吟唱(?:法术|技能)的(?:法术)?暴击(?:率|几率)(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, per, v) => `Non-Channelling Spells have ${v}% increased Critical Hit Chance per ${per} maximum Life`,
  },
  {
    zhPattern: /^每\s*(\d+)\s*点?(?:最大生命|生命上限)使非吟唱(?:法术|技能)的伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, per, v) => `Non-Channelling Spells deal ${v}% increased Damage per ${per} maximum Life`,
  },
  {
    zhPattern: /^每\s*(\d+)\s*点?(?:最大魔力|魔力上限)使非吟唱(?:法术|技能)的(?:法术)?暴击(?:率|几率)(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, per, v) => `Non-Channelling Spells have ${v}% increased Critical Hit Chance per ${per} maximum Mana`,
  },
  {
    zhPattern: /^消耗生命的法术造成的法术伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Spell Damage with Spells that Cost Life`,
  },
  {
    zhPattern: /^召唤生物的攻击[和与]施法速度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `Minions have ${v}% increased Attack and Cast Speed`,
  },
  {
    zhPattern: /^召唤生物的暴击(?:率|几率)(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `Minions have ${v}% increased Critical Hit Chance`,
  },
  {
    zhPattern: /^召唤生物的(?:生命上限|最大生命)(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `Minions have ${v}% increased maximum Life`,
  },
  {
    zhPattern: /^召唤生物有\s*\+?(\d+)%\s*(?:所有|全)?元素抗性$/,
    toEn: (_, v) => `Minions have +${v}% to all Elemental Resistances`,
  },
  {
    zhPattern: /^召唤生物技能的保留效能(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `Minion Skills have ${v}% increased Reservation Efficiency`,
  },
  {
    zhPattern: /^技能的精魂保留效能(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Spirit Reservation Efficiency of Skills`,
  },
  {
    zhPattern: /^在场的友军造成的伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `Allies in your Presence deal ${v}% increased Damage`,
  },
  {
    zhPattern: /^在场的友军的暴击(?:率|几率)(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `Allies in your Presence have ${v}% increased Critical Hit Chance`,
  },
  {
    zhPattern: /^在场的友军附加\s*(\d+)\s*(?:-|–|~|到|至)\s*(\d+)\s*点?攻击(物理|火焰|冰霜|冰冷|闪电|混沌)伤害$/,
    toEn: (_, min, max, el) =>
      `Allies in your Presence deal ${min} to ${max} additional Attack ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Damage`,
  },
  {
    zhPattern: /^在场的友军每秒再生\s*(\d+(?:\.\d+)?)\s*点?生命$/,
    toEn: (_, v) => `Allies in your Presence Regenerate ${v} Life per second`,
  },
  {
    zhPattern: /^在场的友军每秒再生(?:生命上限|最大生命)\s*(\d+(?:\.\d+)?)%\s*的生命$/,
    toEn: (_, v) => `Allies in your Presence Regenerate ${v}% of maximum Life per second`,
  },
  {
    zhPattern: /^在场范围(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Presence Area of Effect`,
  },
  {
    zhPattern: /^物理攻击伤害的\s*(\d+(?:\.\d+)?)%\s*转化为(生命|魔力|能量护盾)偷取$/,
    toEn: (_, v, pool) => {
      const map: Record<string, string> = { 生命: 'Life', 魔力: 'Mana', 能量护盾: 'Energy Shield' };
      return `${v}% of Physical Attack Damage Leeched as ${map[pool] ?? pool}`;
    },
  },
  {
    zhPattern: /^格挡(?:几率|率)(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Block chance`,
  },
  {
    zhPattern: /^物品稀有度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Rarity of Items found`,
  },
  {
    zhPattern: /^持续时间(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Duration`,
  },
  {
    zhPattern: /^此药剂无法使用[，,]\s*但效果持续生效$/,
    toEn: () => 'This Flask cannot be used, but its Effect is always active',
  },
  {
    zhPattern: /^装备的戒指加成效果(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased bonuses gained from Equipped Rings`,
  },
  {
    zhPattern: /^击败敌人时有\s*(\d+)%\s*的几率获得一个能量球$/,
    toEn: (_, v) => `${v}% chance to gain a Charge on Kill`,
  },
  {
    zhPattern: /^(生命|魔力|能量护盾)在击败敌人时恢复\s*(\d+(?:\.\d+)?)%$/,
    toEn: (_, pool, v) => {
      const map: Record<string, string> = { 生命: 'Life', 魔力: 'Mana', 能量护盾: 'Energy Shield' };
      return `Recover ${v}% of ${map[pool] ?? pool} on Kill`;
    },
  },
  {
    zhPattern: /^你身上的执政官增益效果(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Effect of Archon Buffs on you`,
  },
  {
    zhPattern: /^(?:你施加的)?诅咒强度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Curse Magnitudes`,
  },
  {
    zhPattern: /^变形时伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Damage while Shapeshifted`,
  },
  { zhPattern: /^效果期间获得猛攻$/, toEn: () => 'Gain Onslaught during Effect' },
  {
    zhPattern: /^未保留的生命全满时不移除效果$/,
    toEn: () => 'Effects are not removed when Unreserved Life is Filled',
  },
  {
    zhPattern: /^法术的魔力消耗效能(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Mana Cost Efficiency of Spells`,
  },
  {
    zhPattern: /^生命回复总降\s*(\d+)%$/,
    toEn: (_, v) => `${v}% less Life Recovery`,
  },
  // Wave 6I: Rare/Unique enemy conditional damage (caught on poe2-wegame-254w8rfct6)
  {
    zhPattern: /^对稀有或传奇敌人的(攻击|法术)?伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, scope, v) => {
      const scopeEn = scope === '攻击' ? 'Attack ' : scope === '法术' ? 'Spell ' : '';
      return `${v}% increased ${scopeEn}Damage against Rare or Unique Enemies`;
    },
  },
  {
    zhPattern: /^对传奇敌人的(攻击|法术)?伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, scope, v) => {
      const scopeEn = scope === '攻击' ? 'Attack ' : scope === '法术' ? 'Spell ' : '';
      return `${v}% increased ${scopeEn}Damage against Unique Enemies`;
    },
  },
  // Wave 6M: Remaining top poe2-wegame-cn Bonded, Flask, Charm & Affix lines
  {
    zhPattern: /^使用时开始能量护盾充能$/,
    toEn: () => 'Energy Shield Recharge starts on use',
  },
  {
    zhPattern: /^效果期间将所受伤害的\s*(\d+(?:\.\d+)?)%\s*吸纳为(生命|魔力|能量护盾)$/,
    toEn: (_, v, pool) => {
      const map: Record<string, string> = { 生命: 'Life', 魔力: 'Mana', 能量护盾: 'Energy Shield' };
      return `${v}% of Damage Taken Recouped as ${map[pool] ?? pool} during Effect`;
    },
  },
  {
    zhPattern: /^效果期间被敌人击中时获得\s*(\d+)\s*点?怒火$/,
    toEn: (_, v) => `Gain ${v} Rage when Hit by an Enemy during Effect`,
  },
  {
    zhPattern: /^效果期间不具有固有的怒火损失$/,
    toEn: () => 'No inherent loss of Rage during Effect',
  },
  {
    zhPattern: /^执政官间隔期的消减速度加快\s*(\d+)%$/,
    toEn: (_, v) => `Archon recovery period expires ${v}% faster`,
  },
  {
    zhPattern: /^获得一个能量球时[，,]\s*有\s*(\d+)%\s*的几率随机获得一个额外的能量球$/,
    toEn: (_, v) => `${v}% chance to gain an additional random Charge when you gain a Charge`,
  },
  {
    zhPattern: /^你受到的异常状态的减速强度(?:降低|减少)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% reduced Slowing Potency of Debuffs on you`,
  },
  {
    zhPattern: /^你使用的(?:咒|护)符有\s*(\d+)%\s*的几率不消耗充能$/,
    toEn: (_, v) => `${v}% chance for Charms you use to not consume Charges`,
  },
  {
    zhPattern: /^充能次数(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Charges`,
  },
  {
    zhPattern: /^获得的充能(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Charges gained`,
  },
  {
    zhPattern: /^每次使用消耗的充能次数(?:降低|减少)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% reduced Charges per use`,
  },
  {
    zhPattern: /^回复量(提高|增加|降低|减少)\s*(\d+)%$/,
    toEn: (_, dir, v) =>
      `${v}% ${dir === '提高' || dir === '增加' ? 'increased' : 'reduced'} Amount Recovered`,
  },
  {
    zhPattern: /^允许的(前缀|后缀)\s*([+-]?\d+)$/,
    toEn: (_, kind, v) => `${v} ${kind === '前缀' ? 'Prefix' : 'Suffix'} Modifier allowed`,
  },
  {
    zhPattern: /^生命回复(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Life Recovery`,
  },
  // Wave 7A poe2-wegame-cn near-5% combat, weapon, ailment, defence & flask/charm blitz
  {
    zhPattern: /^(?:节杖|细杖)的伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Damage with Quarterstaves`,
  },
  {
    zhPattern: /^战矛的伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Damage with Spears`,
  },
  {
    zhPattern: /^战矛的暴击伤害加成(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Critical Damage Bonus with Spears`,
  },
  {
    zhPattern: /^战弩的攻击速度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Attack Speed with Crossbows`,
  },
  {
    zhPattern: /^弓类技能伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Damage with Bow Skills`,
  },
  {
    zhPattern: /^弓类伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Damage with Bows`,
  },
  {
    zhPattern: /^弓类攻击的攻击速度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Attack Speed with Bows`,
  },
  {
    zhPattern: /^箭矢速度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Arrow Speed`,
  },
  {
    zhPattern: /^技能效果持续时间(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Skill Effect Duration`,
  },
  {
    zhPattern: /^战吼速度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Warcry Speed`,
  },
  {
    zhPattern: /^法术技能的效果区域(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Area of Effect of Spell Skills`,
  },
  {
    zhPattern: /^获得相当于(?:伤害|总伤害)\s*(\d+)%\s*的额外(物理|火焰|冰霜|冰冷|闪电|混沌)伤害$/,
    toEn: (_, v, el) => `Gain ${v}% of Damage as Extra ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Damage`,
  },
  {
    zhPattern: /^获得相当于元素伤害\s*(\d+)%\s*的额外(物理|火焰|冰霜|冰冷|闪电|混沌)伤害$/,
    toEn: (_, v, el) => `Gain ${v}% of Elemental Damage as Extra ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Damage`,
  },
  {
    zhPattern: /^获得等同\s*(\d+)%\s*伤害的\s*1\s*个随机元素伤害$/,
    toEn: (_, v) => `Gain ${v}% of Damage as Extra Damage of a random Element`,
  },
  {
    zhPattern: /^(物理|火焰|冰霜|冰冷|闪电|元素)伤害的\s*(\d+)%\s*转化为(物理|火焰|冰霜|冰冷|闪电|混沌)伤害$/,
    toEn: (_, from, v, to) =>
      `${v}% of ${ZH_DAMAGE_TYPE_TO_EN[from] ?? from} Damage Converted to ${ZH_DAMAGE_TYPE_TO_EN[to] ?? to} Damage`,
  },
  {
    zhPattern: /^你造成的(异常状态|伤害性异常状态|伤害型异常状态|中毒|流血|点燃|感电|冰缓|冰冻)强度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, kind, v) => {
      const map: Record<string, string> = {
        异常状态: 'Ailments',
        伤害性异常状态: 'Damaging Ailments',
        伤害型异常状态: 'Damaging Ailments',
        中毒: 'Poison',
        流血: 'Bleeding',
        点燃: 'Ignite',
        感电: 'Shock',
        冰缓: 'Chill',
        冰冻: 'Freeze',
      };
      return `${v}% increased Magnitude of ${map[kind] ?? kind} you inflict`;
    },
  },
  {
    zhPattern: /^伤害(?:型|性)异常状态生效速度加快\s*(\d+)%$/,
    toEn: (_, v) => `Damaging Ailments deal damage ${v}% faster`,
  },
  {
    zhPattern: /^敌人受到伤害(?:性|型)异常状态的持续时间(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Duration of Damaging Ailments on Enemies`,
  },
  {
    zhPattern: /^中毒持续时间(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Poison Duration`,
  },
  {
    zhPattern: /^元素异常状态阈值(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Elemental Ailment Threshold`,
  },
  {
    zhPattern: /^能量护盾充能率(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Energy Shield Recharge Rate`,
  },
  {
    zhPattern: /^能量护盾充能时间提前\s*(\d+)%$/,
    toEn: (_, v) => `${v}% faster start of Energy Shield Recharge`,
  },
  {
    zhPattern: /^装备身体护甲的(护甲|闪避值|能量护盾)(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, def, v) => {
      const map: Record<string, string> = {
        护甲: 'Armour',
        闪避值: 'Evasion Rating',
        能量护盾: 'Energy Shield',
      };
      return `${v}% increased ${map[def] ?? def} from Equipped Body Armour`;
    },
  },
  {
    zhPattern: /^装备箭袋获得的加成(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased bonuses gained from Equipped Quiver`,
  },
  {
    zhPattern: /^\+?(\d+)%\s*的护甲同样作用于(火焰|冰霜|冰冷|闪电|混沌|元素)伤害$/,
    toEn: (_, v, el) => `${v}% of Armour also applies to ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Damage`,
  },
  {
    zhPattern: /^不会受到暴击所造成的额外暴击伤害$/,
    toEn: () => 'You take no Extra Damage from Critical Hits',
  },
  {
    zhPattern: /^魔力回复速度总降\s*(\d+)%$/,
    toEn: (_, v) => `${v}% less Mana Recovery Rate`,
  },
  {
    zhPattern: /^在场的友军的施法速度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `Allies in your Presence have ${v}% increased Cast Speed`,
  },
  {
    zhPattern: /^消耗效能(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Cost Efficiency`,
  },
  {
    zhPattern: /^非凡技能的保留效能(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Reservation Efficiency of Meta Skills`,
  },
  {
    zhPattern: /^召唤生物的命令技能的冷却回复速度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `Minion Command Skills have ${v}% increased Cooldown Recovery Rate`,
  },
  {
    zhPattern: /^伙伴的伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `Companions deal ${v}% increased Damage`,
  },
  {
    zhPattern: /^伙伴对你的印记目标造成的伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `Companions deal ${v}% increased Damage to Marked Enemies`,
  },
  {
    zhPattern: /^\+(\d+)\s*怒火上限$/,
    toEn: (_, v) => `+${v} to Maximum Rage`,
  },
  {
    zhPattern: /^击中稀有和传奇敌人的伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Damage with Hits against Rare and Unique Enemies`,
  },
  {
    zhPattern: /^投射物每穿透一次[，,]?\s*造成的击中伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `Projectiles deal ${v}% increased Damage with Hits for each enemy Pierced`,
  },
  {
    zhPattern: /^投射物每穿透一次[，,]?\s*暴击几率(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `Projectiles have ${v}% increased Critical Hit Chance for each enemy Pierced`,
  },
  {
    zhPattern: /^消耗生命的法术获得\s*(\d+)%\s*的额外(物理|火焰|冰霜|冰冷|闪电|混沌)伤害$/,
    toEn: (_, v, el) => `Spells that Cost Life Gain ${v}% of Damage as Extra ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Damage`,
  },
  {
    zhPattern: /^所有被腐化法术技能宝石等级(?:提高\s*)?\+(\d+)$/,
    toEn: (_, v) => `+${v} to Level of all Corrupted Spell Skill Gems`,
  },
  {
    zhPattern: /^攻击点燃目标时附加\s*(\d+)\s*[-–~]\s*(\d+)\s*基础(物理|火焰|冰霜|冰冷|闪电|混沌)伤害$/,
    toEn: (_, min, max, el) =>
      `Adds ${min} to ${max} ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Damage to Attacks against Ignited Enemies`,
  },
  {
    zhPattern: /^对被感电敌人附加\s*(\d+)\s*[-–~]\s*(\d+)\s*基础(物理|火焰|冰霜|冰冷|闪电|混沌)伤害$/,
    toEn: (_, min, max, el) =>
      `Adds ${min} to ${max} ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Damage against Shocked Enemies`,
  },
  {
    zhPattern: /^(\d+)%\s*的药剂回复量立即生效$/,
    toEn: (_, v) => `${v}% of Flask Recovery applied Instantly`,
  },
  {
    zhPattern: /^立即回复\s*(\d+)%\s*回复量$/,
    toEn: (_, v) => `${v}% of Recovery applied Instantly`,
  },
  {
    zhPattern: /^技能有\s*(\d+)%\s*的几率不移除能量球[，,]?\s*但仍视作消耗了它们$/,
    toEn: (_, v) => `Skills have a ${v}% chance to not remove Charges when consuming them`,
  },
  {
    zhPattern: /^每次使用消耗的充能次数(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Charges per use`,
  },
  {
    zhPattern: /^药剂每秒获得\s*(\d+(?:\.\d+)?)\s*次充能$/,
    toEn: (_, v) => `Flasks gain ${v} Charges per second`,
  },
  {
    zhPattern: /^药剂生命回复速度(提高|增加|降低|减少)\s*(\d+)%$/,
    toEn: (_, dir, v) =>
      `${v}% ${dir === '提高' || dir === '增加' ? 'increased' : 'reduced'} Life Recovery rate from Flasks`,
  },
  {
    zhPattern: /^获得的药剂充能(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Flask Charges gained`,
  },
  {
    zhPattern: /^榴弹技能发射\s*(\d+)\s*个额外投射物$/,
    toEn: (_, n) =>
      `Grenade Skills fire ${n === '1' ? 'an additional Projectile' : `${n} additional Projectiles`}`,
  },
  {
    zhPattern: /^移动时偏转值(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Deflection Rating while moving`,
  },
  {
    zhPattern: /^受到流血的持续时间(?:降低|减少)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% reduced Bleed Duration on you`,
  },
  {
    zhPattern: /^使用的咒符充能(?:降低|减少)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% reduced Charm Charges used`,
  },
  {
    zhPattern: /^奉献的生命上限(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `Offerings have ${v}% increased Maximum Life`,
  },
  // Wave 7G live WeGame Bonded / Idol / Defence / Companion CN rules
  {
    zhPattern: /^每级\s*\+(\d+)\s*(?:最大生命|生命上限)$/,
    toEn: (_, v) => `+${v} to maximum Life per Level`,
  },
  {
    zhPattern: /^获得额外(物理|火焰|冰霜|冰冷|闪电|混沌)伤害[，,]?\s*其数值等同于(物理|火焰|冰霜|冰冷|闪电|元素)伤害的\s*(\d+)%$/,
    toEn: (_, toEl, fromEl, v) =>
      `Gain ${v}% of ${ZH_DAMAGE_TYPE_TO_EN[fromEl] ?? fromEl} Damage as Extra ${ZH_DAMAGE_TYPE_TO_EN[toEl] ?? toEl} Damage`,
  },
  {
    zhPattern: /^耐力球[，,]?\s*狂怒球[，,]?\s*以及暴击球的持续时间(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Endurance, Frenzy and Power Charge Duration`,
  },
  {
    zhPattern: /^变形时[，,]?\s*技能速度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Skill Speed while Shapeshifted`,
  },
  {
    zhPattern: /^你在场范围内的伙伴的所有元素抗性\s*([+-]?\d+)%$/,
    toEn: (_, v) => `Companions in your Presence have ${v}% to all Elemental Resistances`,
  },
  {
    zhPattern: /^你在场范围内的伙伴的混沌抗性\s*([+-]?\d+)%$/,
    toEn: (_, v) => `Companions in your Presence have ${v}% to Chaos Resistance`,
  },
  {
    zhPattern: /^粉碎的护甲(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Armour Break`,
  },
  {
    zhPattern: /^每\s*(\d+)\s*点(?:最大生命|生命上限)使增益技能的精魂保留效能(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, div, v) => `${v}% increased Spirit Reservation Efficiency of Buff Skills per ${div} maximum Life`,
  },
  {
    zhPattern: /^所受伤害吸纳为生命时还会吸纳为能量护盾$/,
    toEn: () => 'Damage Taken Recouped as Life is also Recouped as Energy Shield',
  },
  {
    zhPattern: /^受到伤害的\s*(\d+)%\s*穿透能量护盾$/,
    toEn: (_, v) => `${v}% of Damage taken bypasses Energy Shield`,
  },
  // Wave 7H remaining live WeGame combat, defence, ailment, ward & minion CN rules
  {
    zhPattern: /^敌人每受到一种元素异常状态影响[，,]?\s*伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Damage for each type of Elemental Ailment on the Enemy`,
  },
  {
    zhPattern: /^(物理|火焰|冰霜|冰冷|闪电|混沌)伤害的\s*(\d+(?:\.\d+)?)%\s*转化为(生命|魔力)偷取$/,
    toEn: (_, el, v, res) =>
      `${v}% of ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Damage Leeched as ${res === '生命' ? 'Life' : 'Mana'}`,
  },
  {
    zhPattern: /^在场每有一种不同的伙伴[，,]?\s*伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Damage per different Companion in your Presence`,
  },
  {
    zhPattern: /^(?:节杖|细杖)的攻击速度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Attack Speed with Quarterstaves`,
  },
  {
    zhPattern: /^奔跑时闪避值(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Evasion Rating while Sprinting`,
  },
  {
    zhPattern: /^奔跑时移动速度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Movement Speed while Sprinting`,
  },
  {
    zhPattern: /^获得相当于(?:最大生命|生命上限)\s*(\d+)%\s*的额外符文结界上限$/,
    toEn: (_, v) => `Gain ${v}% of Maximum Life as Extra Maximum Ward`,
  },
  {
    zhPattern: /^每击败一名敌人获得\s*(\d+)\s*点?(生命|魔力)$/,
    toEn: (_, v, res) => `Gain ${v} ${res === '生命' ? 'Life' : 'Mana'} per Enemy Killed`,
  },
  {
    zhPattern: /^攻击技能的效果区域(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Area of Effect of Attack Skills`,
  },
  {
    zhPattern: /^你造成的非伤害性异常状态强度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Magnitude of Non-Damaging Ailments you inflict`,
  },
  {
    zhPattern: /^伙伴技能的保留效能(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `Companion Skills have ${v}% increased Reservation Efficiency`,
  },
  {
    zhPattern: /^药剂的生命回复(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Life Recovery from Flasks`,
  },
  {
    zhPattern: /^获得的(?:咒|护)符充能(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Charm Charges gained`,
  },
  {
    zhPattern: /^召唤生物的效果区域(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `Minions have ${v}% increased Area of Effect`,
  },
  {
    zhPattern: /^获得额外异常状态阈值[，,]?\s*相当于(?:最大能量护盾|能量护盾上限)的\s*(\d+)%$/,
    toEn: (_, v) => `Gain Ailment Threshold equal to ${v}% of Maximum Energy Shield`,
  },
];

const EN_TO_ZH_RULES: EnToZhRule[] = [
  { enPattern: /^\+(\d+) to maximum Life$/i, toZh: (_, v) => `最大生命 +${v}` },
  { enPattern: /^\+(\d+) to maximum Mana$/i, toZh: (_, v) => `最大魔力 +${v}` },
  { enPattern: /^\+(\d+) to maximum Energy Shield$/i, toZh: (_, v) => `最大能量护盾 +${v}` },
  { enPattern: /^\+(\d+) to Spirit$/i, toZh: (_, v) => `最大精魂 +${v}` },
  { enPattern: /^(\d+)% increased maximum Life$/i, toZh: (_, v) => `最大生命提高 ${v}%` },
  { enPattern: /^(\d+)% increased maximum Energy Shield$/i, toZh: (_, v) => `最大能量护盾提高 ${v}%` },
  { enPattern: /^(\d+)% increased Energy Shield$/i, toZh: (_, v) => `能量护盾提高 ${v}%` },
  { enPattern: /^(\d+)% increased maximum Mana$/i, toZh: (_, v) => `最大魔力提高 ${v}%` },
  { enPattern: /^(\d+)% increased Armour$/i, toZh: (_, v) => `护甲提高 ${v}%` },
  { enPattern: /^(\d+)% increased Evasion Rating$/i, toZh: (_, v) => `闪避值提高 ${v}%` },
  { enPattern: /^\+(\d+) to Armour$/i, toZh: (_, v) => `护甲 +${v}` },
  { enPattern: /^\+(\d+) to Evasion Rating$/i, toZh: (_, v) => `闪避值 +${v}` },
  {
    enPattern: /^\+(\d+) to (Strength|Dexterity|Intelligence|all Attributes)$/i,
    toZh: (_, v, attr) => `${EN_ATTR_TO_ZH[attr] ?? attr} +${v}`,
  },
  {
    enPattern: /^([+-]?\d+)% to all Elemental Resistances$/i,
    toZh: (_, v) => `全元素抗性 ${v}%`,
  },
  {
    enPattern: /^\+(\d+)% to maximum (Fire|Cold|Lightning|Chaos) Resistance$/i,
    toZh: (_, v, el) => `${EN_DAMAGE_TYPE_TO_ZH[el] ?? el}抗性上限 +${v}%`,
  },
  {
    enPattern: /^([+-]?\d+)% to (Fire|Cold|Lightning|Chaos) Resistance$/i,
    toZh: (_, v, el) => `${EN_DAMAGE_TYPE_TO_ZH[el] ?? el}抗性 ${v}%`,
  },
  {
    enPattern: /^Adds (\d+) to (\d+) (Physical|Fire|Cold|Lightning|Chaos) Damage to Spells$/i,
    toZh: (_, min, max, el) => `法术附加 ${min} - ${max} 点${EN_DAMAGE_TYPE_TO_ZH[el] ?? el}伤害`,
  },
  {
    enPattern: /^Adds (\d+) to (\d+) (Physical|Fire|Cold|Lightning|Chaos) Damage to Attacks$/i,
    toZh: (_, min, max, el) => `攻击附加 ${min} - ${max} 点${EN_DAMAGE_TYPE_TO_ZH[el] ?? el}伤害`,
  },
  {
    enPattern: /^Adds (\d+) to (\d+) (Physical|Fire|Cold|Lightning|Chaos) Damage$/i,
    toZh: (_, min, max, el) => `附加 ${min} - ${max} 点${EN_DAMAGE_TYPE_TO_ZH[el] ?? el}伤害`,
  },
  {
    enPattern: /^(\d+)% increased (Physical|Fire|Cold|Lightning|Chaos|Elemental) Damage with Attack Skills$/i,
    toZh: (_, v, el) => `攻击${EN_DAMAGE_TYPE_TO_ZH[el] ?? el}伤害提高 ${v}%`,
  },
  {
    enPattern: /^(\d+)% increased (Physical|Fire|Cold|Lightning|Chaos|Elemental) Damage$/i,
    toZh: (_, v, el) => `${EN_DAMAGE_TYPE_TO_ZH[el] ?? el}伤害提高 ${v}%`,
  },
  {
    enPattern: /^(\d+)% more (Physical|Fire|Cold|Lightning|Chaos|Elemental) Damage$/i,
    toZh: (_, v, el) => `${EN_DAMAGE_TYPE_TO_ZH[el] ?? el}伤害总增 ${v}%`,
  },
  { enPattern: /^(\d+)% increased Spell Damage$/i, toZh: (_, v) => `法术伤害提高 ${v}%` },
  { enPattern: /^(\d+)% more Spell Damage$/i, toZh: (_, v) => `法术伤害总增 ${v}%` },
  { enPattern: /^(\d+)% increased Attack Damage$/i, toZh: (_, v) => `攻击伤害提高 ${v}%` },
  { enPattern: /^(\d+)% more Attack Damage$/i, toZh: (_, v) => `攻击伤害总增 ${v}%` },
  { enPattern: /^(\d+)% increased Projectile Damage$/i, toZh: (_, v) => `投射物伤害提高 ${v}%` },
  { enPattern: /^(\d+)% more Projectile Damage$/i, toZh: (_, v) => `投射物伤害总增 ${v}%` },
  { enPattern: /^(\d+)% increased Melee Damage$/i, toZh: (_, v) => `近战伤害提高 ${v}%` },
  { enPattern: /^(\d+)% more Melee Damage$/i, toZh: (_, v) => `近战伤害总增 ${v}%` },
  { enPattern: /^(\d+)% increased Area Damage$/i, toZh: (_, v) => `范围伤害提高 ${v}%` },
  { enPattern: /^(\d+)% more Area Damage$/i, toZh: (_, v) => `范围伤害总增 ${v}%` },
  { enPattern: /^(\d+)% increased Damage$/i, toZh: (_, v) => `伤害提高 ${v}%` },
  { enPattern: /^(\d+)% more Damage$/i, toZh: (_, v) => `伤害总增 ${v}%` },
  { enPattern: /^(\d+)% less Damage$/i, toZh: (_, v) => `伤害总降 ${v}%` },
  { enPattern: /^(\d+)% increased Attack and Cast Speed$/i, toZh: (_, v) => `攻击和施法速度提高 ${v}%` },
  { enPattern: /^(\d+)% increased Attack Speed$/i, toZh: (_, v) => `攻击速度提高 ${v}%` },
  { enPattern: /^(\d+)% more Attack Speed$/i, toZh: (_, v) => `攻击速度总增 ${v}%` },
  { enPattern: /^(\d+)% increased Cast Speed$/i, toZh: (_, v) => `施法速度提高 ${v}%` },
  { enPattern: /^(\d+)% more Cast Speed$/i, toZh: (_, v) => `施法速度总增 ${v}%` },
  { enPattern: /^(\d+)% increased Movement Speed$/i, toZh: (_, v) => `移动速度提高 ${v}%` },
  { enPattern: /^(\d+)% increased Critical Strike Chance for Spells$/i, toZh: (_, v) => `法术暴击率提高 ${v}%` },
  { enPattern: /^(\d+)% increased Critical Strike Chance$/i, toZh: (_, v) => `暴击率提高 ${v}%` },
  { enPattern: /^\+(\d+)% to Global Critical Strike Multiplier$/i, toZh: (_, v) => `全局暴击伤害加成 +${v}%` },
  { enPattern: /^\+(\d+)% to Critical Strike Multiplier$/i, toZh: (_, v) => `暴击伤害加成 +${v}%` },
  {
    enPattern: /^(?:Hits have )?\+(\d+(?:\.\d+)?)% to Critical Strike Chance$/i,
    toZh: (_, v) => `击中基础暴击率 +${v}%`,
  },
  {
    enPattern: /^Armour from Equipped Body Armour is doubled$/i,
    toZh: () => `装备的胸甲提供的护甲翻倍`,
  },
  {
    enPattern: /^(\d+)% of Armour applies to Fire, Cold and Lightning Damage taken from Hits$/i,
    toZh: (_, v) => `护甲值的 ${v}% 同样作用于承受的火焰、冰霜和闪电击中伤害`,
  },
  {
    enPattern: /^\+(\d+) to Maximum (Power|Frenzy|Endurance) Charges?$/i,
    toZh: (_, v, charge) => {
      const map: Record<string, string> = { Power: '暴击', Frenzy: '狂怒', Endurance: '耐力' };
      return `最大${map[charge] ?? charge}球数量 +${v}`;
    },
  },
  {
    enPattern: /^(\d+)% increased effect of Non-Curse Auras from your Skills$/i,
    toZh: (_, v) => `非诅咒光环效果提高 ${v}%`,
  },
  {
    enPattern: /^(\d+)% increased Aura Effect$/i,
    toZh: (_, v) => `非诅咒光环效果提高 ${v}%`,
  },
  {
    enPattern: /^(\d+)% increased Effect of (?:your )?Curses$/i,
    toZh: (_, v) => `诅咒效果提高 ${v}%`,
  },
  {
    enPattern: /^(\d+)% of Lightning Damage Converted to Cold Damage$/i,
    toZh: (_, v) => `${v}% 闪电伤害转化为冰霜伤害`,
  },
  {
    enPattern: /^(\d+)% of Cold Damage Converted to Fire Damage$/i,
    toZh: (_, v) => `${v}% 冰霜伤害转化为火焰伤害`,
  },
  {
    enPattern: /^(\d+)% of Fire Damage Converted to Chaos Damage$/i,
    toZh: (_, v) => `${v}% 火焰伤害转化为混沌伤害`,
  },
  {
    enPattern: /^\+(\d+)% additional Physical Damage Reduction$/i,
    toZh: (_, v) => `额外物理伤害减免 +${v}%`,
  },
  {
    enPattern: /^(\d+)% increased (Spell )?Damage per (Power|Frenzy|Endurance) Charge$/i,
    toZh: (_, v, spell, charge) => {
      const map: Record<string, string> = { Power: '暴击', Frenzy: '狂怒', Endurance: '耐力' };
      return `每个${map[charge] ?? charge}球使${spell ? '法术' : ''}伤害提高 ${v}%`;
    },
  },
  {
    enPattern: /^\+(\d+)% to Critical Strike Multiplier per Power Charge$/i,
    toZh: (_, v) => `每个暴击球提供 +${v}% 暴击伤害加成`,
  },
  {
    enPattern: /^(\d+)% increased (Spell |Attack |)?Damage per (\d+) (Strength|Dexterity|Intelligence)$/i,
    toZh: (_, v, scope, n, attr) => {
      const scopeZh = scope?.trim() === 'Spell' ? '法术' : scope?.trim() === 'Attack' ? '攻击' : '';
      return `每 ${n} 点${EN_ATTR_TO_ZH[attr] ?? attr}使${scopeZh}伤害提高 ${v}%`;
    },
  },
  {
    enPattern: /^(\d+(?:\.\d+)?)% of Damage Leeched as (Life|Energy Shield|Mana)$/i,
    toZh: (_, v, pool) => {
      const map: Record<string, string> = { Life: '生命', 'Energy Shield': '能量护盾', Mana: '魔力' };
      return `伤害的 ${v}% 偷取为${map[pool] ?? pool}`;
    },
  },
  {
    enPattern: /^Gain (\d+)% of Maximum Mana as Extra Maximum Energy Shield$/i,
    toZh: (_, v) => `获得等同于最大魔力 ${v}% 的额外最大能量护盾`,
  },
  {
    enPattern: /^Nearby Enemies have ([+-]?\d+)% to (Fire|Cold|Lightning|Chaos) Resistance$/i,
    toZh: (_, v, el) => `周围敌人的${EN_DAMAGE_TYPE_TO_ZH[el] ?? el}抗性 ${v}%`,
  },
  {
    enPattern: /^Enemies Taunted by you take (\d+)% increased Damage$/i,
    toZh: (_, v) => `被你嘲讽的敌人承受的伤害提高 ${v}%`,
  },
  {
    enPattern: /^(\d+)% increased Evasion Rating and Armour$/i,
    toZh: (_, v) => `闪避值和护甲提高 ${v}%`,
  },
  {
    enPattern: /^\+(\d+) to Minimum (Power|Frenzy|Endurance) Charges?$/i,
    toZh: (_, v, charge) => {
      const map: Record<string, string> = { Power: '暴击', Frenzy: '狂怒', Endurance: '耐力' };
      return `最小${map[charge] ?? charge}球数量 +${v}`;
    },
  },
  { enPattern: /^\+(\d+) to Accuracy Rating$/i, toZh: (_, v) => `命中值 +${v}` },
  { enPattern: /^\+(\d+)% chance to Suppress Spell Damage$/i, toZh: (_, v) => `法术伤害压制率 +${v}%` },
  { enPattern: /^\+(\d+)% Chance to Block Attack Damage$/i, toZh: (_, v) => `攻击格挡率 +${v}%` },
  { enPattern: /^\+(\d+)% Chance to Block Spell Damage$/i, toZh: (_, v) => `法术格挡率 +${v}%` },
  { enPattern: /^Regenerate (\d+(?:\.\d+)?) Life per second$/i, toZh: (_, v) => `每秒再生 ${v} 生命` },
  { enPattern: /^Regenerate (\d+(?:\.\d+)?)% of Life per second$/i, toZh: (_, v) => `每秒再生 ${v}% 生命` },
  {
    enPattern: /^Damage Penetrates (\d+)% (Fire|Cold|Lightning|Chaos|Elemental) Resistance$/i,
    toZh: (_, v, el) => `伤害穿透 ${v}% ${EN_DAMAGE_TYPE_TO_ZH[el] ?? el}抗性`,
  },
  {
    enPattern: /^(\d+)% of Physical Damage Converted to (Fire|Cold|Lightning|Chaos) Damage$/i,
    toZh: (_, v, el) => `${v}% 物理伤害转化为${EN_DAMAGE_TYPE_TO_ZH[el] ?? el}伤害`,
  },
  {
    enPattern: /^Gain (\d+)% of Physical Damage as Extra (Fire|Cold|Lightning|Chaos) Damage$/i,
    toZh: (_, v, el) => `获得相当于物理伤害 ${v}% 的额外${EN_DAMAGE_TYPE_TO_ZH[el] ?? el}伤害`,
  },
  {
    enPattern: /^Gain (\d+)% of Elemental Damage as Extra Chaos Damage$/i,
    toZh: (_, v) => `获得相当于元素伤害 ${v}% 的额外混沌伤害`,
  },
  {
    enPattern: /^Your Hits can't be Evaded$/i,
    toZh: () => `你的击中无法被闪避`,
  },
  {
    enPattern: /^Never deal Critical Strikes$/i,
    toZh: () => `永远不会造成暴击`,
  },
  {
    enPattern: /^Maximum Life becomes 1, Immune to Chaos Damage$/i,
    toZh: () => `最大生命变为 1，免疫混沌伤害`,
  },
  {
    enPattern: /^30% of Damage is taken from Mana before Life$/i,
    toZh: () => `承受伤害的 30% 优先从魔力扣除`,
  },
  {
    enPattern: /^\+(\d+) to Level of all Skill Gems$/i,
    toZh: (_, v) => `所有技能宝石等级 +${v}`,
  },
  {
    enPattern: /^\+(\d+) to Level of all Skills$/i,
    toZh: (_, v) => `所有技能等级 +${v}`,
  },
  {
    enPattern: /^\+(\d+)% to Quality of all Skill Gems$/i,
    toZh: (_, v) => `所有技能宝石品质 +${v}%`,
  },
  {
    enPattern: /^\+(\d+) to Level of all (Fire|Cold|Lightning|Physical|Chaos|Elemental) Spell (?:Skill Gems|Skills)$/i,
    toZh: (_, v, el) => {
      const map: Record<string, string> = {
        Fire: '火焰',
        Cold: '冰霜',
        Lightning: '闪电',
        Physical: '物理',
        Chaos: '混沌',
        Elemental: '元素',
      };
      return `所有${map[el] ?? el}法术技能等级 +${v}`;
    },
  },
  {
    enPattern: /^\+(\d+) to Level of all (Spell|Attack|Melee|Projectile|Bow|Minion|Aura|Curse|Fire|Cold|Lightning|Physical|Chaos|Elemental) (?:Skill Gems|Skills)$/i,
    toZh: (_, v, tag) => {
      const map: Record<string, string> = {
        Spell: '法术',
        Attack: '攻击',
        Melee: '近战',
        Projectile: '投射物',
        Bow: '弓',
        Minion: '召唤生物',
        Aura: '光环',
        Curse: '诅咒',
        Fire: '火焰',
        Cold: '冰霜',
        Lightning: '闪电',
        Physical: '物理',
        Chaos: '混沌',
        Elemental: '元素',
      };
      return `所有${map[tag] ?? tag}技能等级 +${v}`;
    },
  },
  {
    enPattern: /^\+(\d+) to Level of Socketed Gems$/i,
    toZh: (_, v) => `此物品上插槽中宝石等级 +${v}`,
  },
  {
    enPattern: /^\+(\d+)% to all maximum Elemental Resistances$/i,
    toZh: (_, v) => `所有元素抗性上限 +${v}%`,
  },
  // PoE 2 Crossbow / Archon / Culling / Spirit / Exposure / Curse & Ailment Magnitudes / Ward
  { enPattern: /^\+(\d+) to Ward$/i, toZh: (_, v) => `结界 +${v}` },
  { enPattern: /^(\d+)% increased Ward$/i, toZh: (_, v) => `结界提高 ${v}%` },
  { enPattern: /^(\d+)% faster Restoration of Ward$/i, toZh: (_, v) => `结界恢复速度加快 ${v}%` },
  { enPattern: /^(\d+)% increased Spirit$/i, toZh: (_, v) => `精魂提高 ${v}%` },
  {
    enPattern: /^(\d+)% increased Spirit Reservation Efficiency$/i,
    toZh: (_, v) => `精魂保留效能提高 ${v}%`,
  },
  {
    enPattern: /^(\d+)% increased Mana Reservation Efficiency of Skills$/i,
    toZh: (_, v) => `技能的魔力保留效能提高 ${v}%`,
  },
  {
    enPattern: /^(\d+)% increased Crossbow Reload Speed$/i,
    toZh: (_, v) => `弩装填速度提高 ${v}%`,
  },
  {
    enPattern: /^Crossbows load an additional Bolt$/i,
    toZh: () => `弩可额外装填 1 发弩箭`,
  },
  {
    enPattern: /^Loads an additional Bolt$/i,
    toZh: () => `可额外装填 1 发弩箭`,
  },
  {
    enPattern: /^(\d+)% chance to not consume a Bolt$/i,
    toZh: (_, v) => `有 ${v}% 几率不消耗弩箭`,
  },
  {
    enPattern: /^(\d+)% increased Critical Spell Damage Bonus$/i,
    toZh: (_, v) => `法术暴击伤害加成提高 ${v}%`,
  },
  {
    enPattern: /^(\d+)% increased Critical Damage Bonus$/i,
    toZh: (_, v) => `暴击伤害加成提高 ${v}%`,
  },
  {
    enPattern: /^(\d+)% increased Effect of Archon Buffs on you$/i,
    toZh: (_, v) => `执政官增益效果提高 ${v}%`,
  },
  {
    enPattern: /^(\d+)% increased Culling Strike Threshold$/i,
    toZh: (_, v) => `扑杀阈值提高 ${v}%`,
  },
  { enPattern: /^Culling Strike$/i, toZh: () => `扑杀` },
  {
    enPattern: /^(\d+)% increased (?:Curse Magnitudes?|Magnitude of Curses you inflict)$/i,
    toZh: (_, v) => `诅咒幅度提高 ${v}%`,
  },
  {
    enPattern: /^Aura Skills have (\d+)% increased Magnitudes?$/i,
    toZh: (_, v) => `光环技能幅度提高 ${v}%`,
  },
  {
    enPattern: /^You can apply an additional Curse$/i,
    toZh: () => `你可以额外施加 1 个诅咒`,
  },
  {
    enPattern: /^Exposure you inflict lowers the affected Resistance by an additional (\d+)%$/i,
    toZh: (_, v) => `你施加的曝露使对应抗性额外降低 ${v}%`,
  },
  {
    enPattern: /^(Fire|Cold|Lightning) Exposure you inflict lowers Total \1 Resistance by an extra (\d+)%$/i,
    toZh: (_, el, v) => {
      const zhEl = EN_DAMAGE_TYPE_TO_ZH[el] ?? el;
      return `你施加的${zhEl}曝露使总${zhEl}抗性额外降低 ${v}%`;
    },
  },
  {
    enPattern: /^(\d+)% increased (?:Withered Magnitudes?|Effect of Withered)$/i,
    toZh: (_, v) => `凋零幅度提高 ${v}%`,
  },
  {
    enPattern: /^(\d+)% increased (?:Magnitude of Shock you inflict|Shock Magnitudes?)$/i,
    toZh: (_, v) => `感电幅度提高 ${v}%`,
  },
  // PoE 1 Impale / Overleech / Suppression / DoT Multiplier
  {
    enPattern: /^(\d+)% chance to Impale Enemies on Hit with Attacks$/i,
    toZh: (_, v) => `攻击击中时有 ${v}% 几率穿刺敌人`,
  },
  {
    enPattern: /^(\d+)% increased Impale Effect$/i,
    toZh: (_, v) => `穿刺效果提高 ${v}%`,
  },
  {
    enPattern: /^Life Leech effects are not removed when Unreserved Life is Filled$/i,
    toZh: () => `未保留生命回满时不会移除生命偷取效果`,
  },
  {
    enPattern: /^Prevent \+(\d+)% of Suppressed Spell Damage$/i,
    toZh: (_, v) => `压制法术伤害时额外防止 +${v}% 伤害`,
  },
  {
    enPattern: /^\+(\d+)% to (?:(Physical|Fire|Cold|Lightning|Chaos) )?Damage over Time Multiplier$/i,
    toZh: (_, v, el) =>
      el
        ? `${EN_DAMAGE_TYPE_TO_ZH[el] ?? el}持续伤害加成 +${v}%`
        : `持续伤害加成 +${v}%`,
  },
  // Keystones (PoE 1 3.30 / Timeless / Bloodline & PoE 2)
  { enPattern: /^Transfiguration of Soul$/i, toZh: () => `灵魂升华` },
  { enPattern: /^Transfiguration of Mind$/i, toZh: () => `心灵升华` },
  { enPattern: /^Transfiguration of Body$/i, toZh: () => `躯体升华` },
  { enPattern: /^Corrupted Soul$/i, toZh: () => `腐化之魂` },
  { enPattern: /^Divine Flesh$/i, toZh: () => `神圣血肉` },
  { enPattern: /^Eternal Youth$/i, toZh: () => `永恒青春` },
  { enPattern: /^Pain Attunement$/i, toZh: () => `苦痛灵曲` },
  { enPattern: /^Iron Will$/i, toZh: () => `钢铁意志` },
  { enPattern: /^Point Blank$/i, toZh: () => `零点射击` },
  { enPattern: /^Giant's Blood$/i, toZh: () => `巨人之血` },
  // PoE 2 WeGame CN high-frequency item & passive lines (Wave 6G Addendum)
  {
    enPattern: /^\+(\d+(?:\.\d+)?)% to Critical Hit Chance$/i,
    toZh: (_, v) => `暴击几率 +${v}%`,
  },
  {
    enPattern: /^Minions deal (\d+)% increased Damage$/i,
    toZh: (_, v) => `召唤生物的伤害提高 ${v}%`,
  },
  {
    enPattern: /^(\d+)% increased Projectile Speed$/i,
    toZh: (_, v) => `投射物速度提高 ${v}%`,
  },
  {
    enPattern: /^Gain Deflection Rating equal to (\d+)% of Evasion Rating$/i,
    toZh: (_, v) => `获得相当于闪避值 ${v}% 的偏转值`,
  },
  {
    enPattern: /^(\d+(?:\.\d+)?)% of Damage Taken Recouped as (Life|Mana|Energy Shield)$/i,
    toZh: (_, v, pool) => {
      const map: Record<string, string> = { Life: '生命', Mana: '魔力', 'Energy Shield': '能量护盾' };
      return `将所受伤害的${v}%吸纳为${map[pool] ?? pool}`;
    },
  },
  {
    enPattern: /^Allies in your Presence Gain (\d+)% of Damage as Extra (Physical|Fire|Cold|Lightning|Chaos) Damage$/i,
    toZh: (_, v, el) => `在场的友军获得相当于伤害 ${v}% 的额外${EN_DAMAGE_TYPE_TO_ZH[el] ?? el}伤害`,
  },
  {
    enPattern: /^Enemies in your Presence resist Elemental Damage based on their Lowest Resistance$/i,
    toZh: () => `在场的敌人根据最低的抗性抵抗元素伤害`,
  },
  {
    enPattern: /^(\d+)% reduced Attribute Requirements$/i,
    toZh: (_, v) => `属性需求降低 ${v}%`,
  },
  {
    enPattern: /^(\d+)% (increased|reduced) Effect of Curses on you$/i,
    toZh: (_, v, dir) =>
      `你受到的诅咒效果${dir.toLowerCase() === 'increased' ? '提高' : '降低'} ${v}%`,
  },
  {
    enPattern: /^(\d+)% increased Stun Threshold$/i,
    toZh: (_, v) => `晕眩阈值提高 ${v}%`,
  },
  {
    enPattern: /^\+(\d+) to Stun Threshold$/i,
    toZh: (_, v) => `+${v} 晕眩阈值`,
  },
  {
    enPattern: /^(\d+)% increased (Attack |Spell )?Damage against Rare or Unique Enemies$/i,
    toZh: (_, v, scope) => {
      const scopeZh = scope?.trim().toLowerCase() === 'attack' ? '攻击' : scope?.trim().toLowerCase() === 'spell' ? '法术' : '';
      return `对稀有或传奇敌人的${scopeZh}伤害提高 ${v}%`;
    },
  },
];

/**
 * Resolves Path of Building item range syntax such as
 * `{range:0.5}+(27-37)% to Chaos Resistance` -> `{range:0.5}+32% to Chaos Resistance`.
 */
export function interpolatePobRanges(rawLine: string): string {
  if (!rawLine.includes('(')) return rawLine;
  const rangeTag = rawLine.match(/\{range:([0-9.]+)\}/i);
  const ratio = rangeTag ? Math.min(1, Math.max(0, Number(rangeTag[1]))) : 0.5;
  const effectiveRatio = Number.isFinite(ratio) ? ratio : 0.5;

  return rawLine.replace(/\((-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)\)/g, (_all, minStr: string, maxStr: string) => {
    const mn = Number(minStr);
    const mx = Number(maxStr);
    if (!Number.isFinite(mn) || !Number.isFinite(mx)) return _all;
    const isFloat = minStr.includes('.') || maxStr.includes('.');
    const val = mn + (mx - mn) * effectiveRatio;
    return isFloat ? String(Math.round(val * 10) / 10) : String(Math.round(val));
  });
}

/**
 * Normalizes a Chinese (or already English) modifier line into canonical English
 * so `@webpob/calc`'s ModParser produces identical results regardless of input language.
 */
const POE2_CN_FIXED_STATS: Record<string, string> = {
  '可以重置神射手词缀': 'Can roll Deadeye Modifiers',
  '可以重置塑时术师词缀': 'Can roll Chronomancer Modifiers',
  '可以选取毁灭词缀': 'Can roll Destruction Modifiers',
  '可以重置腐蚀词缀': 'Can roll Corruption Modifiers',
  '可以重置灵魂词缀': 'Can roll Soul Modifiers',
  '效果期间来自药剂的魔力回复可溢出最大魔力': 'Mana Recovery from Flasks can Overflow maximum Mana during Effect',
  '击中时施加深渊损耗': 'Inflict Abyssal Decay on Hit',
  '你施加的深渊耗散同样使目标有 10% 的几率在死亡时爆炸，造成相当于生命值十分之一的物理伤害': 'Abyssal Decay you inflict also grants a 10% chance to Explode on Death, dealing a tenth of their Life as Physical Damage',
  '你可以拥有任意数量的不同类型的伙伴': 'You can have any number of Companions of different types',
  '在场的友军与你共享能量球': 'Allies in your Presence share Charges with you',
  '召唤生物伤害提高或降低，将同样作用于自身': 'Increases and Reductions to Minion Damage also affect you',
  '你能获得召唤生物攻击速度的增强与减弱效果': 'Increases and Reductions to Minion Attack Speed also affect you',
  '在场的敌人没有元素抗性': 'Enemies in your Presence have no Elemental Resistances',
  '你的暴击率不能被重置': 'Your Critical Hit Chance cannot be Rerolled',
  '攻击消耗一个耐力球以造成暴击': 'Attacks consume an Endurance Charge to Critically Hit',
  '你造成的诅咒强度为 0': 'Magnitudes of Curses you inflict are zero',
  '你施加的诅咒无视诅咒上限': 'Curses you inflict ignore Curse limit',
  '魔力回复同样作用于符文结界': 'Mana Recovery also applies to Runic Ward',
  '药剂的生命回复效果也作用于能量护盾': 'Life Recovery from Flasks also applies to Energy Shield',
  '生命偷取回复量由你的闪电伤害和物理伤害决定': 'Life Leech recovers based on your Lightning damage as well as Physical damage',
  '击中造成的混沌伤害也会作用于感电几率': 'Chaos Damage from Hits also Contributes to Shock Chance',
  '击中造成的物理伤害作用于冰缓强度和冻结积蓄': 'Physical damage from Hits Contributes to Chill Magnitude and Freeze Buildup',
  '当前能量护盾也会提供元素伤害减免': 'Current Energy Shield also grants Elemental Damage reduction',
  '在场范围翻倍': 'Presence Radius is doubled',
  '该物品仅能镶嵌符文': 'Only Runes can be Socketed in this item',
  '你只能在该物品中镶嵌蓝玉珠宝': 'Only Sapphire Jewels can be Socketed in this item',
  '摧毁该物品上的所有增幅器插槽，以生成一个珠宝插槽': 'Destroys all Augment Sockets on this item to create a Jewel Socket',
  '你施加的点燃造成混沌伤害而非火焰伤害': 'Ignite you inflict deals Chaos Damage instead of Fire Damage',
  '你施加的死亡凋零还会使承受的火焰伤害提高': 'Withered you inflict also increases Fire Damage taken',
  '被你点燃的敌人身上的死亡凋零不会消减': 'Withered does not expire on Enemies Ignited by you',
  '防卫上限改为由能量护盾计算': 'Maximum amount of Guard is based on maximum Energy Shield instead',
  '偏转击中无法造成轻度晕眩': 'Cannot be Light Stunned by Deflected Hits',
  '在场的敌人被致盲': 'Enemies in your Presence are Blinded',
  '博达赫萦绕于你的在场范围内': 'The Bodach haunts your Presence',
  '暴击的偷取立即生效': 'Leech from Critical Hits is Instant',
  '格挡伤害的几率特别幸运': 'Chance to Block Damage is Very Lucky',
  '穿戴对人物属性无需求': 'Items have no Attribute Requirements',
  '装备对属性无需求': 'Equipment has no Attribute Requirements',
  '不能手动使用': 'Cannot be Used manually',
  '在你于完美时机释放技能时使用': 'Used when you release a skill with Perfect Timing',
  '使用时产生奉献地面': 'Creates Consecrated Ground on Use',
  '立即回复': 'Instant Recovery',
  '使用时获得达到上限的怒火': 'Gain Maximum Rage on use',
  '当你击败稀有或传奇敌人时使用': 'Used when you Kill a Rare or Unique Enemy',
  '陷入冻结时自动使用': 'Used when you become Frozen',
  '被点燃时自动使用': 'Used when you become Ignited',
  '当你被晕眩时使用': 'Used when you become Stunned',
  '陷入中毒时自动使用': 'Used when you become Poisoned',
  '你开始流血时自动使用': 'Used when you start Bleeding',
  '当你受到减速影响时使用': 'Used when you are affected by a Slow',
  '当你受到击中混沌伤害时使用': 'Used when you take Chaos Damage from a Hit',
  '当你受到击中火焰伤害时使用': 'Used when you take Fire Damage from a Hit',
  '弓类攻击发射一支额外箭矢': 'Bow Attacks fire an additional Arrow',
  '当你在场时，敌人受到曝露效果': 'Enemies in your Presence are Exposed',
  '当你在场时，敌人受到阻滞效果': 'Enemies in your Presence are Hindered',
  '使用命令技能时移除一个伤害性异常状态': 'Remove a Damaging Ailment when you use a Command Skill',
  '在你的在场范围内，每 4 秒创造一个神圣碎片': 'Create a Fragment of Divinity in your Presence every 4 seconds',
  '获得梦想隐忍神龛的效果': 'Grants effect of Dreaming Gloom Shrine',
  '神圣斗魄': 'Divine Flight',
  '渡鸦触碰': 'Raven-Touched',
  '壁垒': 'Bulwark',
  '史实': 'Historic',
  '可被元素地面效果加持的风系技能可被多种元素地面效果加持': 'Wind Skills which can be boosted by Elemental Ground Surfaces can be boosted by multiple Elemental Ground Surfaces',
  '可被元素地面效果加持的风系技能视作 被点燃地面，感电地面和冰缓地面加持': 'Wind Skills which can be boosted by Elemental Ground Surfaces count as being boosted by Ignited, Shocked, and Chilled Ground',
  '无法使用生命药剂 非传奇生命药剂的效果持续生效 生命药剂的回复效果无法瞬间完成 你的生命药剂回复效果仅对你自己生效': 'Cannot use Life Flasks\nNon-Unique Life Flasks apply their Effects constantly\nRecovery from Life Flasks cannot be Instant\nRecovery from your Life Flasks cannot be applied to anything other than you',
};

/** PoE 2 Desktop PoB uses different critical-stat wording from PoE 1. */
export function normalizeStatLineToPoe2En(rawLine: string, options?: { target?: 'import' | 'export'; item?: boolean }): string {
  if (/[\r\n]/.test(rawLine)) {
    return rawLine.split(/\r?\n/).map(line => normalizeStatLineToPoe2En(line, options)).join('\n');
  }
  if (/^\s*(?:#|\/\/)/.test(rawLine) || !rawLine.trim()) return rawLine;
  const tags = rawLine.match(/^(?:\{[^}]+\})+/)?.[0] ?? '';
  return normalizeStatLineToEn(rawLine.slice(tags.length)).split(/\r?\n/).map(line => {
    const critical = line
    .replace(/Critical Strike Chance/gi, 'Critical Hit Chance')
    .replace(/([+-]?\d+(?:\.\d+)?)% to (?:Global )?Critical Strike Multiplier/gi, (_, value: string) =>
      `${Math.abs(Number(value))}% ${Number(value) < 0 ? 'reduced' : 'increased'} Critical Damage Bonus`);
    // Existing importer consumers retain their accepted non-critical aliases.
    // Desktop export also needs the exact wording recognized by upstream Lua.
    if (options?.target === 'import') return tags + critical;
    const allElements = critical.match(/^Gain ([\d.]+)% of Damage as Extra (?:Elemental Damage|Damage of all Elements)$/i);
    if (allElements) {
      return ['Fire', 'Cold', 'Lightning'].map(type => `${tags}Gain ${allElements[1]}% of Damage as Extra ${type} Damage`).join('\n');
    }
    const localDefence = options?.item && critical.match(/^(?:Has )?\+([\d.]+) to (Evasion Rating|(?:maximum )?Energy Shield|Armour|Runic Ward) per (?:player )?Level$/i);
    if (localDefence) {
      const defence = /energy shield/i.test(localDefence[2]!) ? 'maximum Energy Shield' : localDefence[2];
      return `${/\{unscalable\}/i.test(tags) ? tags : '{unscalable}' + tags}Has +${localDefence[1]} to ${defence} per player level`;
    }
    return tags + critical
    .replace(/increased effect of (Prefix|Suffix) Modifiers/gi, (_, kind: string) => `increased Effect of ${kind.toLowerCase() === 'prefix' ? 'Prefixes' : 'Suffixes'}`)
    .replace(/increased effect of Socketed Items/gi, 'increased effect of Socketed Augment Items')
    .replace(/^(Minion|Companion) Skills have (\d+)% increased Reservation Efficiency$/i, '$2% increased Reservation Efficiency of $1 Skills')
    .replace(/^Minion Command Skills have (\d+)% increased Cooldown Recovery Rate$/i, 'Minions have $1% increased Cooldown Recovery Rate for Command Skills')
    .replace(/^(Companions deal \d+% increased Damage) to Marked Enemies$/i, '$1 to your Marked targets')
    .replace(/^Gain (Ailment|Stun) Threshold equal to/i, 'Gain additional $1 Threshold equal to')
    .replace(/^(\d+)% increased Recoup Effect Speed$/i, '$1% increased speed of Recoup Effects')
    .replace(/^(\d+)% increased Damage for each type of Elemental Ailment on the Enemy$/i, '$1% increased Damage for each type of Elemental Ailment on Enemy')
    .replace(/^Enemies in your Presence are Exposed$/i, 'Enemies in your Presence have Exposure')
    .replace(/^(\d+)% increased Spell Damage with Triggered Spells$/i, 'Triggered Spells deal $1% increased Spell Damage')
    .replace(/^(\d+)% increased Magnitude of Aura Skills$/i, '$1% increased Aura Magnitudes')
    .replace(/^(\d+)% increased Reservation Efficiency of Meta Skills$/i, 'Meta Skills have $1% increased Reservation Efficiency')
    .replace(/^(\d+)% increased Energy gained by Meta Skills$/i, 'Meta Skills gain $1% increased Energy')
    .replace(/^(\d+)% increased Area of Effect of (Attack|Spell) Skills$/i, '$1% increased Area of Effect for $2s')
    .replace(/^Offering Skills have (\d+)% increased Effect$/i, 'Offering Skills have $1% increased Buff effect')
    .replace(/^Small Passive Skills in Radius have (\d+)% increased Effect$/i, '$1% increased effect of Small Passive Skills in Radius')
    .replace(/^Jewel Socket Passive Skills containing Corrupted Magic Jewels have (\d+)% increased Effect$/i, '$1% increased Effect of Jewel Socket Passive Skills containing Corrupted Magic Jewels')
    .replace(/^(\d+)% chance to fire an additional (Projectile|Arrow)$/i, '+$1% Surpassing chance to fire an additional $2')
    .replace(/^Spell Skills have (\d+)% chance to fire 2 additional Projectiles$/i, '$1% chance for Spell Skills to fire 2 additional Projectiles')
    .replace(/^You take no Extra Damage from Critical Hits$/i, 'Take no Extra Damage from Critical Hits')
    .replace(/^(\d+)% (reduced|increased) Extra Damage taken from Critical Hits$/i, 'You take $1% $2 Extra Damage from Critical Hits')
    .replace(/^Spells that Cost Life Gain (\d+)% of Damage as Extra (Physical|Fire|Cold|Lightning|Chaos) Damage$/i, 'Gain $1% of Damage as Extra $2 Damage with Spells that Cost Life');
  }).join('\n');
}

export function normalizeStatLineToEn(rawLine: string): string {
  // Preserve English keys embedded in PoE 2 / WeGame inline markup before stripping brackets:
  // e.g. "配置 [DeliriumAnoint_Paragon|典范]" -> "Allocates Paragon"
  // e.g. "[LegacyOfBismuth|灰岩] 继承" -> "Legacy of Bismuth"
  const rawTrimmed = interpolatePobRanges(rawLine).trim();
  const legacyMarkup = rawTrimmed.match(/^\[LegacyOf([A-Za-z]+)\|[^\]]+\]\s*继承$/i);
  if (legacyMarkup) {
    return `Legacy of ${legacyMarkup[1]}`;
  }
  const anointMarkup = rawTrimmed.match(/^配置\s*\[DeliriumAnoint_([A-Za-z0-9_]+)\|[^\]]+\]$/i);
  if (anointMarkup) {
    const spaced = anointMarkup[1]!
      .replace(/_/g, ' ')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/\s+/g, ' ')
      .trim();
    return `Allocates ${spaced}`;
  }

  const preCleaned = rawTrimmed
    .replace(/\[(?:[^|\]]+\|)?([^\]]+)\]/g, '$1')
    .replace(/^\{[^}]+\}\s*/g, '')
    .replace(/\{[^}]+\}/g, '')
    .replace(/（[^）]*）/g, '')
    .replace(
      /\((?:implicit|crafted|enchant|fractured|rune|desecrated|scourge|mutated|augmented|unmet|crucible|veiled|synthetic)\)/gi,
      '',
    )
    .replace(/\s+/g, ' ')
    .trim();

  if (!preCleaned) return '';

  // Preserve PoE 2 Shaman-only Bonded prefix ("Bonded:" / "羁绊：" / "羈絆：") so the calc engine
  // activates Bonded modifiers ONLY for Shaman ascendancy characters.
  const bondedMatch = preCleaned.match(/^(?:Bonded|羁绊|羈絆)\s*[：:]\s*(.+)$/i);
  const isBonded = Boolean(bondedMatch);
  const cleaned = bondedMatch ? bondedMatch[1]!.trim() : preCleaned;
  if (!cleaned) return '';

  const wrapBonded = (en: string) => (isBonded ? `Bonded: ${en}` : en);

  // Fast path if purely ASCII
  if (/^[\x00-\x7F]+$/.test(cleaned)) {
    return wrapBonded(cleaned);
  }

  // Normalize Traditional Chinese (International TW) modifiers to Simplified Chinese
  // so both CN and TW client lines reuse the full rule table seamlessly.
  const normalized = toSimplifiedZh(cleaned);
  if (POE2_CN_FIXED_STATS[normalized]) return wrapBonded(POE2_CN_FIXED_STATS[normalized]!);

  // PoE 2 Time-Lost / Against the Darkness / Controlled Metamorphosis radius jewel modifiers
  // Also handle pre-normalized mixed-language lines like "Notable Passive Skills in Radius also grant <ZH>"
  const mEnNotableGrant = normalized.match(/^Notable Passive Skills in Radius also grant\s+(.+)$/i);
  if (mEnNotableGrant) {
    return wrapBonded(`Notable Passive Skills in Radius also grant ${normalizeStatLineToEn(mEnNotableGrant[1]!)}`);
  }
  const mEnSmallGrant = normalized.match(/^Small Passive Skills in Radius also grant\s+(.+)$/i);
  if (mEnSmallGrant) {
    return wrapBonded(`Small Passive Skills in Radius also grant ${normalizeStatLineToEn(mEnSmallGrant[1]!)}`);
  }
  const mNotableGrant = normalized.match(/^范围内的?(?:核心|显赫)天赋同时提供\s*(.+)$/);
  if (mNotableGrant) {
    return wrapBonded(`Notable Passive Skills in Radius also grant ${normalizeStatLineToEn(mNotableGrant[1]!)}`);
  }
  const mSmallGrant = normalized.match(/^范围内的?小型?天赋同时提供\s*(.+)$/);
  if (mSmallGrant) {
    return wrapBonded(`Small Passive Skills in Radius also grant ${normalizeStatLineToEn(mSmallGrant[1]!)}`);
  }
  const mNotableEff = normalized.match(/^范围内的核心天赋效果(?:提高|增加)\s*(\d+)%$/);
  if (mNotableEff) {
    return wrapBonded(`Notable Passive Skills in Radius have ${mNotableEff[1]}% increased Effect`);
  }
  const mSmallEff = normalized.match(/^范围内的小型?天赋效果(?:提高|增加)\s*(\d+)%$/);
  if (mSmallEff) {
    return wrapBonded(`Small Passive Skills in Radius have ${mSmallEff[1]}% increased Effect`);
  }
  const mUpgradeRadius = normalized.match(/^将范围升级为(中型|大型|极大型)$/);
  if (mUpgradeRadius) {
    const rMap: Record<string, string> = { 中型: 'Medium', 大型: 'Large', 极大型: 'Very Large' };
    return wrapBonded(`Upgrades radius to ${rMap[mUpgradeRadius[1]!] ?? mUpgradeRadius[1]}`);
  }
  const mRingRadius = normalized.match(/^只影响(小型|中型|大型|非常大型|巨大)环形范围内的天赋$/);
  if (mRingRadius) {
    const rMap: Record<string, string> = {
      小型: 'Small',
      中型: 'Medium',
      大型: 'Large',
      非常大型: 'Very Large',
      巨大: 'Massive',
    };
    return wrapBonded(`Only affects Passives in ${rMap[mRingRadius[1]!] ?? mRingRadius[1]} Ring`);
  }
  if (/^未连结至天赋树的技能[，,]?\s*仍然可以在范围内配置$/.test(normalized)) {
    return wrapBonded('Passives in Radius can be Allocated without being connected to your tree');
  }
  const mSplitStart = normalized.match(
    /^可以从(暗影|武僧|魔巫|女巫|游侠|女猎手|战士|野蛮人|佣兵|决斗者|圣堂武僧|德鲁伊)的起点配置天赋技能$/,
  );
  if (mSplitStart) {
    const cMap: Record<string, string> = {
      暗影: 'Shadow',
      武僧: 'Shadow',
      魔巫: 'Sorceress',
      女巫: 'Sorceress',
      游侠: 'Ranger',
      女猎手: 'Ranger',
      战士: 'Warrior',
      野蛮人: 'Warrior',
      佣兵: 'Mercenary',
      决斗者: 'Mercenary',
      圣堂武僧: 'Templar',
      德鲁伊: 'Templar',
    };
    return wrapBonded(`Can Allocate Passive Skills from the ${cMap[mSplitStart[1]!] ?? mSplitStart[1]}'s starting point`);
  }
  const mSinister = normalized.match(/^配置\s*(\d+)\s*个恶劣之珠宝插槽$/);
  if (mSinister) {
    return wrapBonded(`Allocates ${mSinister[1]} Sinister Jewel sockets`);
  }
  // Strip local-item prefixes like "该装备的护甲提高 85%" / "该武器附加 12 - 24 点物理伤害"
  const withoutLocalPrefix = normalized.replace(/^(?:该|此)(?:装备|物品|武器)的?\s*/, '').trim();
  const baseCandidates =
    withoutLocalPrefix && withoutLocalPrefix !== normalized
      ? [normalized, withoutLocalPrefix]
      : [normalized];

  const candidates: string[] = [];
  for (const base of baseCandidates) {
    candidates.push(base);
    // Handle TW prefix-style "提高/增加 X% Y伤害" (e.g. "增加 24% 法術傷害" -> "法术伤害提高 24%")
    const twPrefixInc = base.match(/^(?:提高|增加)\s*(\d+)%\s*(.+)$/);
    if (twPrefixInc) {
      candidates.push(`${twPrefixInc[2]!.trim()}提高 ${twPrefixInc[1]}%`);
    }
  }

  for (const cand of candidates) {
    for (const rule of ZH_TO_EN_RULES) {
      const match = cand.match(rule.zhPattern);
      if (match) {
        return wrapBonded(rule.toEn(...match));
      }
    }
  }

  return wrapBonded(cleaned);
}

/**
 * Formats a canonical English stat line into the active UI locale.
 */
export function localizeStatLine(enLine: string, locale: Locale): string {
  if (locale === 'en') return enLine;
  const trimmed = enLine.trim();
  const bondedMatch = trimmed.match(/^Bonded:\s*(.+)$/i);
  const body = bondedMatch ? bondedMatch[1]!.trim() : trimmed;
  const prefix = bondedMatch ? (locale === 'zh-TW' ? '羈絆：' : '羁绊：') : '';
  for (const rule of EN_TO_ZH_RULES) {
    const match = body.match(rule.enPattern);
    if (match) {
      const zh = rule.toZh(...match);
      return `${prefix}${locale === 'zh-TW' ? toTraditionalZh(zh) : zh}`;
    }
  }
  return `${prefix}${locale === 'zh-TW' ? toTraditionalZh(body) : body}`;
}
