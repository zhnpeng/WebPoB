// Upstream PoB2 1.0 Affinity modifier-tag resolution delta tables (19-bit masks).
// Bit index corresponds to POE2_AFFINITY_TAG_NAMES below; mask 0 denotes an explicit empty tag set.

export const POE2_AFFINITY_TAG_NAMES = ["energy_shield","mana","life","evasion","armour","resistance","speed","caster","attack","critical","minion","aura","curse","ailment","fire","cold","lightning","physical","chaos"] as const;

export const POE2_COMMON_SHAPE_MASKS: Readonly<Record<string, number>> = {
  "# maximum stacks of puppet master": 1024,
  "# metres to melee strike range with daggers": 256,
  "# seconds to base energy shield recharge delay": 0,
  "# to # fire thorns damage per # maximum life": 16384,
  "# to level of all mark skills": 0,
  "# to level of all melee skills": 256,
  "# to limit for cold skills": 0,
  "# to limit for fire skills": 0,
  "# to limit for lightning skills": 0,
  "# to maximum number of summoned totems which use melee attacks": 0,
  "#% chance for attack hits to apply incision": 139264,
  "#% chance on shocking enemies to created shocked ground": 65536,
  "#% chance to aggravate bleeding on targets you hit with attacks": 139264,
  "#% chance to gain archon of undeath when you create an offering": 1024,
  "#% chance to inflict bleeding on hit": 139520,
  "#% chance to poison on hit with this weapon": 270592,
  "#% faster curse activation": 4224,
  "#% increased area of effect of curses": 4224,
  "#% increased attack damage while on low life": 256,
  "#% increased cast speed during any mana flask effect": 192,
  "#% increased cast speed for each different non-instant spell you've cast recently": 0,
  "#% increased cast speed when on full life": 192,
  "#% increased cast speed when on low life": 192,
  "#% increased chance to poison": 0,
  "#% increased cooldown recovery rate": 0,
  "#% increased cooldown recovery rate for grenade skills": 0,
  "#% increased cooldown recovery rate for throwing traps": 0,
  "#% increased critical hit chance against marked enemies": 512,
  "#% increased curse duration": 4224,
  "#% increased curse magnitudes": 4224,
  "#% increased damage against enemies with fully broken armour": 0,
  "#% increased damage for each type of elemental ailment on enemy": 114688,
  "#% increased damage if you have used a skill from ready stance recently": 256,
  "#% increased damage while at least # buried blades are in your presence": 0,
  "#% increased damage while your companion is in your presence": 1024,
  "#% increased effect of arcane surge on you": 130,
  "#% increased effect of arcane surge on you per ten percent missing mana": 0,
  "#% increased effect of fully broken armour": 131072,
  "#% increased effect of your mark skills": 0,
  "#% increased elemental damage": 114688,
  "#% increased energy shield from equipped body armour": 1,
  "#% increased evasion rating from equipped body armour": 8,
  "#% increased exposure effect": 114688,
  "#% increased freeze buildup if you've consumed an power charge recently": 8192,
  "#% increased freeze duration on enemies": 0,
  "#% increased global armour, evasion and energy shield": 0,
  "#% increased hazard immobilisation buildup": 8192,
  "#% increased immobilisation buildup with ambushing skills": 8192,
  "#% increased impale magnitude": 131072,
  "#% increased life recovery rate per #% missing unreserved life": 0,
  "#% increased life regeneration rate during effect of any life flask": 0,
  "#% increased magnitude of bleeding you inflict": 139520,
  "#% increased magnitude of critical weakness inflicted": 0,
  "#% increased magnitude of elemental ailments you inflict with spells": 114816,
  "#% increased magnitude of ignite if you've consumed an endurance charge recently": 8192,
  "#% increased magnitude of impales inflicted with spells": 131200,
  "#% increased magnitude of poison you inflict": 8192,
  "#% increased magnitude of shock if you've consumed a frenzy charge recently": 8192,
  "#% increased magnitude of unholy might buffs you grant per # maximum mana": 0,
  "#% increased mana cost efficiency of skills used by totems": 0,
  "#% increased melee damage if you've dealt a projectile attack hit in the past eight seconds": 0,
  "#% increased reload speed": 320,
  "#% increased reservation efficiency of companion skills": 0,
  "#% increased reservation efficiency of minion skills": 0,
  "#% increased skill speed while in storm skills you use yourself": 0,
  "#% increased spell damage while on full energy shield": 128,
  "#% increased spell damage with spells that cost life": 0,
  "#% increased warcry cooldown recovery rate": 0,
  "#% increased weapon swap speed": 320,
  "#% increased withered magnitude": 262144,
  "#% more armour from equipped body armour": 0,
  "#% more energy shield recharge rate while on low energy shield": 0,
  "#% more ignite duration": 0,
  "#% more spell damage": 0,
  "#% more spell damage while wielding a melee weapon": 0,
  "#% more spell damage with spells that cost life": 0,
  "#% of armour also applies to chaos damage": 0,
  "#% of blood loss on enemies leeched as life on killing blow": 0,
  "#% of damage from hits is taken from your nearest totem's life before you": 0,
  "#% of damage from hits is taken from your spectres' life before you": 1024,
  "#% of damage taken bypasses energy shield": 0,
  "#% of elemental damage is taken from mana before life": 0,
  "#% of elemental damage taken recouped as energy shield": 0,
  "#% of elemental damage taken recouped as life": 0,
  "#% of evasion rating also grants elemental damage reduction": 0,
  "#% of life loss from hits is prevented, then that much life is lost over # seconds instead": 0,
  "#% of life recovery from flasks also applies to mana": 0,
  "#% of mana recovery from flasks also applies to life": 0,
  "#% of physical damage taken as chaos damage": 0,
  "#% of skill mana costs converted to life costs": 4,
  "#% of spell damage leeched as life": 0,
  "#% of spell mana cost converted to life cost": 132,
  "#% reduced duration of ailments on you": 516096,
  "#% reduced effect of curses on you": 4224,
  "#% surpassing chance for mace slam skills you use yourself to cause an aftershock": 256,
  "#% surpassing chance to extract an additional impale": 131072,
  "#% surpassing chance to gain a puppet master stack whenever you use a command skill": 1024,
  "#% to maximum cold resistance per # blue support gems socketed": 0,
  "#% to maximum fire resistance per # red support gems socketed": 0,
  "#% to maximum lightning resistance per # green support gems socketed": 0,
  "allies in your presence have #% increased cast speed": 2176,
  "allies in your presence have #% to all elemental resistances": 2080,
  "ancestrally boosted attacks deal #% increased damage": 0,
  "apply # critical weakness to enemies when consuming a mark on them": 0,
  "attacks chain an additional time": 0,
  "aura skills have #% increased magnitudes": 0,
  "break armour on critical hit with spells equal to #% of physical damage dealt": 640,
  "cascadable spells have #% chance to echo": 0,
  "companions deal #% increased damage per idol in your equipment": 0,
  "companions gain added attack damage equal to #% of your main hand weapon's damage": 0,
  "corrupted blood cannot be inflicted on you": 139264,
  "critical hits ignore non-negative enemy monster elemental resistances": 0,
  "critical strikes have culling strike": 0,
  "curse skills have #% increased skill effect duration": 4224,
  "curse skills have (##)% reduced skill effect duration": 4224,
  "cursed enemies killed by you, or by allies in your presence, have a #% chance to explode, dealing a quarter of their maximum life as chaos damage": 0,
  "damage penetrates #% cold resistance": 32768,
  "damage penetrates #% elemental resistances": 0,
  "damage penetrates #% fire resistance": 16384,
  "damage penetrates #% lightning resistance": 65536,
  "damaging ailments deal damage #% faster": 0,
  "enemies hindered by you take #% increased chaos damage": 0,
  "enemies hindered by you take #% increased physical damage": 0,
  "enemies in your presence are slowed by #%": 0,
  "enemies in your storms have #% to all elemental resistances": 0,
  "enemies take #% increased cold damage for each time you have consumed freeze from them in the past # seconds": 0,
  "enemies you mark take #% increased damage": 0,
  "enemy critical hit chance against you is unlucky": 0,
  "gain # darkness on hit with chaos skills": 0,
  "gain # rage on melee hit": 256,
  "gain #% increased critical hit chance each second, up to #%. this critical hit chance is lost whenever you critically hit": 0,
  "gain #% of damage as extra cold damage with spells": 32768,
  "gain #% of damage as extra fire damage with spells": 16384,
  "gain #% of damage as extra lightning damage with spells": 65536,
  "gain #% of evasion rating as extra ailment threshold": 0,
  "gain #% of maximum life as extra maximum energy shield": 1,
  "gain #% of physical damage as extra damage of a random element": 0,
  "gain additional maximum life equal to #% of the item energy shield on equipped body armour": 0,
  "gain deflection rating equal to #% of armour": 16,
  "hits have #% chance to ignore enemy monster physical damage reduction": 0,
  "hits with empowered attacks impale": 0,
  "increases and reductions to projectile speed also apply to damage with bows": 0,
  "inflict # critical weakness on enemies within # metres of shades you create": 0,
  "inflict anaemia on hit, increasing additional life loss from corrupted blood by #%": 131072,
  "intimidate enemies in your presence on kill": 0,
  "invocated spells deal #% more damage": 0,
  "life flasks gain # charges per second": 0,
  "mana flasks gain # charges per second": 0,
  "mark skills have #% increased skill effect duration": 0,
  "mark skills have #% increased use speed": 0,
  "minions cause #% increased stun buildup": 0,
  "minions have #% increased cooldown recovery rate": 1024,
  "minions have #% increased magnitude of damaging ailments": 1024,
  "minions' strikes have melee splash": 0,
  "offering skills have #% increased duration": 1024,
  "opening blows leech #% of physical attack damage as life": 0,
  "physical damage from hits also contributes to chill magnitude": 40960,
  "physical damage from hits also contributes to shock chance": 73728,
  "physical damage with hits is lucky": 0,
  "projectile attacks have a #% chance to fire two additional projectiles while moving": 0,
  "projectiles have #% increased critical damage bonus against enemies within #m": 0,
  "projectiles have #% increased critical hit chance against enemies further than #m": 0,
  "recover #% of maximum life when you use a warcry": 0,
  "regenerate mana equal to #% of maximum life per second": 0,
  "repeatable attacks have #% chance to repeat an additional time": 0,
  "skills have #% chance to not remove elemental infusions but still count as consuming them if you've lost an archon buff in the past # seconds": 114688,
  "skills have #% increased critical hit chance per connected blue support gem": 0,
  "skills have #% increased skill speed per connected green support gem": 0,
  "skills which create fissures have a #% chance to create an additional fissure": 256,
  "spells gain #% of damage as extra chaos damage": 0,
  "spells have #% increased cooldown recovery rate": 128,
  "spells which do not already consume power charges consume a power charge if able to deal #% more damage": 0,
  "strikes deal splash damage": 256,
  "sword skills used from ready stance have #% chance to be echoed": 256,
  "targets cursed by you have #% reduced life regeneration rate": 0,
  "trigger blood nova when you use a life flask": 0,
  "warcries explode corpses dealing #% of their life as physical damage": 0,
  "you can apply # maximum impales on targets": 131072
};

export const POE2_WEAPON_SHAPE_MASKS: Readonly<Record<string, number>> = {
  "#% chance to maim on hit": 256,
  "#% increased critical hit chance for spells": 640,
  "#% increased critical hit chance with ambushing skills": 512,
  "#% increased decay inflicted": 0,
  "#% increased elemental damage with attacks": 114688,
  "#% increased flammability magnitude": 24576,
  "#% increased melee strike range with this weapon": 256,
  "allies in your presence deal # to # added attack cold damage": 33024,
  "allies in your presence deal # to # added attack fire damage": 16640,
  "allies in your presence deal # to # added attack lightning damage": 65792,
  "allies in your presence deal # to # added attack physical damage": 131328,
  "allies in your presence deal #% increased damage": 0,
  "allies in your presence have #% increased attack speed": 320,
  "allies in your presence have #% increased cast speed": 192,
  "allies in your presence have #% increased critical damage bonus": 512,
  "allies in your presence have #% increased critical hit chance": 512,
  "allies in your presence have #% to all elemental resistances": 114720,
  "allies in your presence regenerate # life per second": 4,
  "bow attacks fire an additional arrow": 256,
  "freeze you inflict can be consumed # times before being removed": 0,
  "grants # life per enemy hit": 260,
  "inflicts corrupted blood equal to #% of physical hit damage": 0,
  "loads # additional bolts": 256,
  "loads an additional bolt": 256,
  "physical spell hits inflict bleeding": 0,
  "the final bolt of crossbow attacks inflicts bleeding on hit": 0,
  "trigger elemental discharge when you consume ignite": 0,
  "trigger engulf in darkness on hit with chaos skills": 0,
  "trigger ice fragments when you hit a frozen enemy": 0,
  "trigger toxic pustule when you poison an enemy": 0,
  "you can apply # maximum impales on targets": 0
};

export const POE2_UNIQUE_SHAPE_MASKS: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  "bonemeld": {
    "#% chance to block per undead minion": 0,
    "# to armour per undead minion": 16
  },
  "dreadroar": {
    "lose all rage when you use a warcry to empower # additional attack per # rage lost": 0
  },
  "fellflight": {
    "#% increased flammability magnitude": 24576
  },
  "hinekora's will": {
    "#% chance for recouped life or mana to have #% increased recoup speed": 0
  },
  "nighthowl": {
    "hits that freeze targets always inflict bleeding": 8192
  },
  "reins of the lord": {
    "losing life causes you to gain that much corrupted blood": 139268,
    "when corrupted blood reaches half your maximum life, remove it to gain petrified blood": 0
  },
  "beacon of azis": {
    "critical hits ignore enemy monster elemental resistances": 0
  },
  "choir of the storm": {
    "critical hits ignore enemy monster lightning resistance": 66048,
    "trigger lightning bolt skill on critical hit": 0
  },
  "the everlasting gaze": {
    "gain #% of maximum mana as extra maximum energy shield": 1,
    "zealot's oath": 5
  },
  "eventide petals": {
    "ice crystals have (##)% reduced maximum life per #% cold resistance you have": 0
  },
  "fireflower": {
    "take # fire damage when you ignite an enemy": 16384
  },
  "fixation of yix": {
    "allies in your presence have #% increased critical hit chance": 512,
    "allies in your presence have #% increased critical damage bonus": 512,
    "allies in your presence have #% increased attack speed": 320,
    "allies in your presence have #% increased cast speed": 192
  },
  "hinekora's sight": {
    "inevitable attack critical hits": 0
  },
  "igniferis": {
    "life recovery from regeneration is not applied": 0,
    "every # seconds, recover # life for every # life recovery per second from regeneration": 0
  },
  "ligurium talisman": {
    "life regeneration is applied to energy shield instead": 0
  },
  "the pandemonius": {
    "hits treat frozen enemy monster elemental resistance values as inverted": 0,
    "blind chilled enemies on hit": 0
  },
  "stone of lazhwar": {
    "#% to block chance per #% of maximum mana you have": 0
  },
  "surefooted sigil": {
    "#% increased evasion rating if you've dodge rolled recently": 0
  },
  "vile communion": {
    "when you cast a spell, set a mana flask with greater than #% of maximum charges remaining to #%": 262144,
    "that spell deals #% more chaos damage over time per flask charge removed this way": 262144,
    "consume all power charges every # seconds to cause mana flasks to gain # flask charges per power charge consumed": 0
  },
  "xoph's blood": {
    "#% of non-fire damage is taken as fire damage": 0,
    "enemies in your presence have #% to fire resistance": 0
  },
  "yoke of suffering": {
    "enemies take #% increased damage for each elemental ailment type among": 0,
    "your ailments on them": 0
  },
  "belmund's bandolier": {
    "ammunition skills load #% increased number of bolts": 256,
    "#% increased crossbow reload speed": 320
  },
  "birthright buckle": {
    "life flasks used while on low life apply recovery instantly": 0,
    "mana flasks used while on low mana apply recovery instantly": 0
  },
  "byrnabas": {
    "#% to cold resistance": 0,
    "#% to lightning resistance": 0,
    "cannot be chilled": 0,
    "cannot be shocked": 0
  },
  "cat o' nine tails": {
    "gain physical thorns damage equal to #% - #% of maximum life": 131072
  },
  "coward's legacy": {
    "you count as on low life": 0
  },
  "darkness enthroned": {
    "this item gains bonuses from socketed items as though it was a body armour": 0
  },
  "solerai's radiance": {
    "targets blinded by you cannot inflict damaging ailments": 0
  },
  "the gnashing sash": {
    "lose #% of maximum life per second": 0,
    "life recovery from flasks can overflow maximum life": 0
  },
  "goregirdle": {
    "defend with #% of armour": 0
  },
  "molten tenet": {
    "#% of armour also applies to fire damage": 16384,
    "enemies in your presence gain #% of their physical damage as extra fire damage": 16384
  },
  "meginord's girdle": {
    "gain # rage when any life flask effect ends if you have at least # strength": 0,
    "second if you have used a life flask recently": 0
  },
  "midnight braid": {
    "gain arcane surge when you use a mana flask": 0
  },
  "shavronne's satchel": {
    "life recovery from flasks also applies to energy shield": 0
  },
  "soul tether": {
    "you lose #% of maximum energy shield per second": 0,
    "excess life recovery from leech is applied to energy shield": 0
  },
  "umbilicus immortalis": {
    "your life flask also applies to your minions": 0,
    "undead minions cannot be killed": 0,
    "undead minions deal #% less damage per #% of maximum life they have missing": 0
  },
  "waistgate": {
    "life and mana flasks can be equipped in either slot": 0
  },
  "zerphi's genesis": {
    "#% of charges consumed by used charms are granted to your life flasks": 0,
    "#% of charges consumed by used life flasks are granted to your charms": 0
  },
  "atziri's splendour": {
    "skills from corrupted gems have #% of mana costs converted to life costs": 4
  },
  "bramblejack": {
    "cannot evade enemy attacks": 8
  },
  "the brass dome": {
    "grants #% of this item's armour to allies in your presence": 0
  },
  "geofri's sanctuary": {
    "immune to curses": 0,
    "zealot's oath": 5
  },
  "the road warrior": {
    "moving while bleeding doesn't cause you to take extra damage": 139520
  },
  "the biting gale": {
    "#% to amount of damage prevented by deflection": 0
  },
  "ashrend": {
    "cannot be ignited": 0
  },
  "the auspex": {
    "ignore all movement penalties from armour": 64,
    "chance to deflect is lucky while on low life": 0,
    "enemies in your presence gain # gruelling madness each second": 0
  },
  "briskwrap": {
    "consume a corpse in your presence every # seconds": 0,
    "gain # life flask charges when you consume a corpse": 0,
    "gain # mana flask charges when you consume a corpse": 0
  },
  "bristleboar": {
    "every rage also grants # life regeneration per second": 0
  },
  "dustbloom": {
    "#% increased speed of recoup effects": 0
  },
  "foxshade": {
    "#% increased movement speed when on full life": 64,
    "#% increased evasion rating when on full life": 8
  },
  "hyrri's ire": {
    "you are immune to bleeding": 0,
    "#% increased freeze duration on enemies": 40960,
    "evasion rating is doubled if you have not been hit recently": 0
  },
  "queen of the forest": {
    "increases movement speed by #%, plus #% per # evasion rating, up to a maximum of #%": 0,
    "other modifiers to movement speed except for sprinting do not apply": 0
  },
  "the wanderer": {
    "# to ailment threshold": 0,
    "ignore all movement penalties from armour": 64
  },
  "yriel's fostering": {
    "you can have two companions of different types": 0
  },
  "bitterbloom": {
    "energy shield recharge starts when you use a mana flask": 0
  },
  "the black doubt": {
    "damage over time bypasses your energy shield": 0,
    "while not on full life, sacrifice #% of maximum mana per second to recover that much life": 0
  },
  "cloak of flame": {
    "#% of physical damage taken as fire damage": 0
  },
  "the covenant": {
    "skills gain #% of mana cost as extra life cost": 0
  },
  "gloamgown": {
    "your base energy shield recharge delay is # seconds": 0
  },
  "necromantle": {
    "minions gain #% of their maximum life as extra maximum energy shield": 1025
  },
  "prayers for rain": {
    "energy shield recharge is not interrupted by damage if recharge began recently": 0
  },
  "silks of veneration": {
    "current energy shield also grants elemental damage reduction": 0
  },
  "tetzlapokal's desire": {
    "life recharges": 0
  },
  "daresso's defiance": {
    "#% of armour also applies to elemental damage per #% chance to deflect that hit": 0
  },
  "the barrow dweller": {
    "damage of enemies hitting you is unlucky while you are on low life": 0
  },
  "belly of the beast": {
    "life recovery from flasks can overflow maximum life": 0,
    "life recovery from flasks is instant": 0
  },
  "coat of red": {
    "#% chance to be inflicted with bleeding when hit": 139520
  },
  "the coming calamity": {
    "banner skills have #% increased aura magnitudes": 0,
    "enemies in your presence have no elemental resistances": 2080
  },
  "doryani's prototype": {
    "enemies in your presence have lightning resistance equal to yours": 65536
  },
  "the fallen formation": {
    "allies in your presence gain #% of the total armour on your equipped armour items": 2048,
    "allies in your presence gain #% of the total evasion on your equipped armour items": 2048,
    "allies in your presence regenerate life equal to #% of your maximum life per second": 2054,
    "allies in your presence regenerate mana equal to #% of your maximum mana per second": 2054,
    "to #% of your main hand weapon's damage": 2304
  },
  "irongrasp": {
    "knight armour": 0,
    "iron grip": 256,
    "iron will": 128
  },
  "widow's reign": {
    "# to ailment threshold": 0,
    "life that would be lost by taking damage is instead reserved": 0,
    "until you take no damage to life for # seconds": 0
  },
  "couture of crimson": {
    "life leech can overflow maximum life": 0
  },
  "decree of loyalty": {
    "convert #% of maximum life to twice as much armour per #% chaos resistance above #%": 16,
    "defend with #% of armour while you have energy shield": 16
  },
  "enfolding dawn": {
    "gain no inherent bonus from intelligence": 2
  },
  "reverie": {
    "cannot use life flasks": 0,
    "non-unique life flasks apply their effects constantly": 0,
    "recovery from life flasks cannot be instant": 0,
    "recovery from your life flasks cannot be applied to anything other than you": 0,
    "#% less life flask recovery": 0
  },
  "the mutable star": {
    "defend against hits as though you had #% more armour per #% current energy shield": 0
  },
  "sacrosanctum": {
    "damage taken recouped as life is also recouped as energy shield": 4
  },
  "soul mantle": {
    "inflicts a random curse on you when your totems die, ignoring curse limit": 4224
  },
  "the unleashed": {
    "immune to curses": 0,
    "#% of damage taken from hits bypasses energy shield if energy shield is below half": 0,
    "gain # runic binding on hit with spells, no more than once every # seconds": 0
  },
  "waveshaper": {
    "apply to energy shield recharge rate": 2,
    "gain #% of maximum mana as armour": 2
  },
  "apron of emiran": {
    "bleeding you inflict is aggravated": 0
  },
  "cospri's will": {
    "curses you inflict have infinite duration": 4224,
    "curses you inflict can affect hexproof enemies": 0,
    "withered you inflict has infinite duration": 0
  },
  "forgotten warden": {
    "# to deflection rating per # missing energy shield": 8,
    "#% of damage from deflected hits is taken from damageable companion's life before you": 0
  },
  "gloomform": {
    "evasion rating is doubled while sprinting": 0,
    "enemies in your presence are blinded": 8192
  },
  "sierran inheritance": {
    "all damage taken from hits contributes to magnitude of chill inflicted on you": 0
  },
  "zerphi's serape": {
    "lose #% of maximum life per second while you have a soul": 0,
    "life regeneration can overflow maximum life": 0,
    "#% less life regeneration rate": 0,
    "#% increased life regeneration rate per soul": 0
  },
  "morior invictus": {
    "#% to chaos resistance per socket filled": 0,
    "# life regeneration per second per socket filled": 0,
    "# to maximum life per socket filled": 0,
    "# to maximum mana per socket filled": 0,
    "hits against you have #% reduced critical damage bonus per socket filled": 0,
    "#% increased global armour, evasion and energy shield per socket filled": 0,
    "#% increased maximum life per socket filled": 0,
    "#% increased maximum mana per socket filled": 0
  },
  "skin of the loyal": {
    "elemental ailment threshold is increased by uncapped chaos resistance": 0,
    "armour is increased by uncapped fire resistance": 16,
    "energy shield is increased by uncapped cold resistance": 1,
    "evasion rating is increased by uncapped lightning resistance": 8
  },
  "atziri's step": {
    "#% to amount of damage prevented by deflection": 0
  },
  "birth of fury": {
    "#% of armour also applies to fire damage": 16384,
    "flammability cannot be inflicted on you": 16384
  },
  "kaom's roots": {
    "your speed is unaffected by slows": 0
  },
  "torchoak step": {
    "totems gain fire thorns damage equal to #% of their maximum life": 16384,
    "your totems ignite enemies within a radius of # metres as though dealing base fire damage equal to #% of their maximum life": 16384
  },
  "gamblesprint": {
    "gain #% to #% increased movement speed at random when hit, until hit again": 0
  },
  "bones of ullr": {
    "#% reduced reservation efficiency of skills which create undead minions": 0,
    "#% increased reservation efficiency of skills which create undead minions": 0
  },
  "wanderlust": {
    "your speed is unaffected by slows": 0
  },
  "windscream": {
    "curses have no activation delay": 0,
    "whispers of doom": 4096
  },
  "wondertrap": {
    "#% increased rarity of items found when on low life": 0
  },
  "duskblight": {
    "#% of evasion rating also grants chaos damage reduction": 0
  },
  "the knight-errant": {
    "#% increased armour": 0,
    "#% increased evasion rating": 0,
    "# to stun and ailment threshold": 0
  },
  "decree of flight": {
    "gain guard equal to #% of missing energy shield for # seconds when you dodge roll": 0,
    "maximum amount of guard is based on maximum energy shield instead": 0
  },
  "beetlebite": {
    "aggravate bleeding on enemies when they enter your presence": 0,
    "#% chance to knock back bleeding enemies with hits": 0
  },
  "nightwalker": {
    "# to evasion rating": 9,
    "# to maximum energy shield": 9
  },
  "ab aeterno": {
    "your speed is unaffected by slows while sprinting": 0
  },
  "death's harp": {
    "bow attacks fire # additional arrows": 256
  },
  "fairgraves' curse": {
    "bow rain skills fire #% increased number of projectiles": 0,
    "attack hits inflict spectral fire for # seconds": 0
  },
  "ironbound": {
    "projectile attacks have #% chance to chain": 0,
    "#% increased block chance per # total item armour on equipped armour items": 0,
    "hits with this weapon have # to # added physical damage per #% block chance": 0,
    "arrows return if they have pierced a target which had fully broken armour": 0
  },
  "periphery": {
    "elemental damage from hits contributes to flammability, ignite, and chill magnitudes, freeze buildup, and shock chance": 0
  },
  "lioneye's glare": {
    "mark skills have # to limit": 0,
    "repeatable attacks with this bow repeat # times if no enemies are in your presence": 0
  },
  "quill rain": {
    "#% increased arrow speed": 320,
    "#% less attack damage": 0
  },
  "slivertongue": {
    "arrows fork": 256,
    "arrows pierce all targets after forking": 256
  },
  "the flame of hope": {
    "targets can be affected by # of your poisons at the same time": 0,
    "enemies that stay within # metres for # seconds": 24576,
    "modifiers which make ignite deal damage faster also affect how quickly it spreads": 0
  },
  "windripper": {
    "hits with this weapon penetrate infinite lightning resistance of shocked monsters": 65536,
    "hits with this weapon penetrate infinite cold resistance of chilled monsters": 32768
  },
  "double vision": {
    "when you reload, triggers gemini surge to alternately": 49152
  },
  "the last lament": {
    "#% reduced reload speed": 320,
    "sacrifice # life to not consume the last bolt when firing": 0
  },
  "mist whisper": {
    "attacks chain # additional times": 0
  },
  "penance": {
    "enemies killed with this weapon explode, dealing #% of their maximum life as physical damage per impale on them to targets within # metres": 0
  },
  "rampart raptor": {
    "#% increased bolt speed": 0,
    "#% reduced reload speed": 320,
    "bolts fired by crossbow attacks have #% chance to not": 0
  },
  "redemption": {
    "cannot load or fire ammunition": 0,
    "hits with this weapon have no critical damage bonus": 512,
    "#% reduced cooldown recovery rate": 0
  },
  "belmund's bane": {
    "projectile attacks chain an additional time": 0,
    "hits with this weapon impale # times": 131328,
    "targets you have extracted impale from cannot ever recover life": 131328
  },
  "seske's spoon": {
    "hits daze enemies that are on full life": 131072
  },
  "viper's pledge": {
    "projectiles from dagger skills can chain from any number of bleeding targets": 256
  },
  "winter's bite": {
    "no physical damage": 131328,
    "hits with this weapon impale frozen enemies # times": 40960
  },
  "apep's supremacy": {
    "#% chance to poison on hit with spell damage": 262272
  },
  "the eternal spark": {
    "#% more mana recovery from flasks": 0
  },
  "rathpith globe": {
    "non-channelling spells cost an additional #% of your maximum life": 644,
    "non-channelling skills deal #% increased spell damage per # maximum life": 644
  },
  "serpent's lesson": {
    "you count as on low life while at #% of maximum mana or below": 0,
    "you count as on low mana while at #% of maximum life or below": 0
  },
  "threaded light": {
    "#% increased spell damage per # spirit": 0
  },
  "atziri's acuity": {
    "#% of physical damage dealt by your hits causes blood loss": 0,
    "vaal pact": 4
  },
  "dreadfist": {
    "critical hits impale": 131328
  },
  "facebreaker": {
    "has # to # physical damage, # to # per boss's face broken": 131328,
    "#% more unarmed damage per # strength": 131328,
    "# metres to melee strike range while unarmed": 256,
    "# to armour per strength": 0,
    "can attack as though using a one handed mace while both of your hand slots are empty": 0,
    "unarmed attacks that would use an equipped one hand mace's damage use this item's damage": 0
  },
  "lochtonial caress": {
    "share charges with allies in your presence": 0
  },
  "empire's grasp": {
    "inflict sundered armour on knocking back enemies with": 0,
    "fully broken armour": 0
  },
  "the celestial brace": {
    "your armour cannot be broken": 0
  },
  "idle hands": {
    "you count as on full mana while at #% of maximum mana or above": 0
  },
  "northpaw": {
    "base critical hit chance for attacks with weapons is #%": 0
  },
  "snakebite": {
    "#% chance to poison on hit": 8192,
    "targets can be affected by # of your poisons at the same time": 0
  },
  "demon stitcher": {
    "sacrifice #% of maximum life to gain that much energy shield when you cast a spell": 5
  },
  "doedre's tenure": {
    "spells have # seconds to total cast time": 0
  },
  "kitoko's current": {
    "lightning damage from hits contributes to electrocution buildup": 0
  },
  "leopold's applause": {
    "your hits can penetrate elemental resistances down to a minimum of #%": 0
  },
  "painter's servant": {
    "#% of elemental damage converted to fire damage": 0,
    "#% of elemental damage converted to lightning damage": 0,
    "#% of elemental damage converted to cold damage": 0
  },
  "pledge of absolution": {
    "gain deflection rating equal to #% of missing armour": 0,
    "break your armour equal to #% of physical damage you deal with hits": 0,
    "you have divine strikes while your armour is fully broken": 0,
    "hits against you break armour equal to #% of physical damage": 0
  },
  "death articulated": {
    "lose #% of maximum life per second": 0
  },
  "valako's vice": {
    "#% of fire damage converted to lightning damage": 0
  },
  "blueflame bracers": {
    "#% of fire damage converted to cold damage": 0,
    "cold damage from hits also contributes to flammability and ignite magnitudes": 24576
  },
  "gravebind": {
    "enemies in your presence killed by anyone count as being killed by you instead": 0
  },
  "the master's reach": {
    "#% of damage taken from enemies with an open weakness recouped as life": 0
  },
  "shackles of the wretched": {
    "curses you inflict are reflected back to you": 0
  },
  "blessed bonds": {
    "# to evasion rating": 9,
    "# to maximum energy shield": 9,
    "inflict cold exposure on igniting an enemy": 0,
    "inflict fire exposure on shocking an enemy": 0,
    "inflict lightning exposure on critical hit": 0
  },
  "dreamer's benediction": {
    "# to evasion rating": 9,
    "# to maximum energy shield": 9
  },
  "killjoy": {
    "flasks do not recover life": 0
  },
  "plaguefinger": {
    "all damage from hits contributes to poison magnitude": 0,
    "#% chance to poison on hit": 8192
  },
  "thunderfist": {
    "adds # to # lightning damage to unarmed melee hits": 65792,
    "#% to unarmed melee attack critical hit chance": 512
  },
  "abyssus": {
    "every rage also grants # to # added physical damage to melee attacks": 131072
  },
  "blood price": {
    "attacks gain added physical damage equal to #% of their life cost": 4,
    "enemies in your presence have at least #% of life reserved": 0,
    "blood magic": 6
  },
  "corona of the red sun": {
    "leech #% of physical attack damage as life against ignited enemies": 4,
    "life leech recovers based on your fire damage as well as physical damage": 16384,
    "leeching life from your hits causes allies in your presence to": 0,
    "also leech the same amount of life": 0
  },
  "horns of brynden": {
    "every rage also grants #% increased armour": 0
  },
  "alpha's howl": {
    "presence radius is doubled": 0
  },
  "the black insignia": {
    "gain tailwind on critical hit, no more than once per second": 0
  },
  "heatshiver": {
    "gain #% of cold damage as extra fire damage per #% chill magnitude on enemy": 0
  },
  "radiant grief": {
    "apply to ignite magnitude": 0
  },
  "starkonja's head": {
    "#% increased global evasion rating when on low life": 8,
    "#% of damage from hits is taken from your damageable companion's life before you": 0
  },
  "crown of eyes": {
    "increases and reductions to spell damage also apply to attacks": 256
  },
  "crown of thorns": {
    "lose # life when you use a skill": 0,
    "pain attunement": 128
  },
  "the devouring diadem": {
    "every # seconds, consume a nearby corpse to recover #% of maximum life": 0
  },
  "indigon": {
    "#% increased spell damage for each # total mana you have spent recently": 128,
    "mana recovery other than regeneration cannot recover mana": 0
  },
  "mask of the stitched demon": {
    "regenerate # life per second per maximum energy shield": 0
  },
  "sandstorm visage": {
    "enemies in your presence are blinded": 0,
    "every second, inflicts critical weakness on enemies in your presence for # second": 0,
    "every second, inflicts critical weakness on enemies in your presence for # seconds": 0
  },
  "scold's bridle": {
    "take #% of mana costs you pay for skills as physical damage": 131072
  },
  "visage of ayah": {
    "eldritch battery": 1
  },
  "the bringer of rain": {
    "can't use body armour": 0,
    "this item gains bonuses from socketed items as though it was a body armour": 0
  },
  "ironride": {
    "you have no accuracy penalty at distance": 0
  },
  "the honoured dead": {
    "targets you fully armour break count as on full life": 256,
    "critical hits break # armour": 256
  },
  "the smiling knight": {
    "aggravate bleeding on targets you critically hit with attacks": 0
  },
  "the vile knight": {
    "deal #% increased damage with hits to rare or unique enemies for each second they've ever been in your presence, up to a maximum of #%": 0
  },
  "the deepest tower": {
    "enemies in your presence count as being on low life": 2048
  },
  "the hallowed monarch": {
    "on killing a rare monster, a random linked minion gains its modifiers for # seconds": 0
  },
  "vestige of darkness": {
    "physical damage from hits contributes to chill magnitude and freeze buildup": 163840,
    "enemies in your presence are blinded": 8192,
    "the bodach haunts your presence": 0
  },
  "veil of the night": {
    "you have no elemental resistances": 32
  },
  "fidelio": {
    "surprise enemies in your presence when you break stealth": 0,
    "trigger curtain call when your marks activate": 0
  },
  "the hollow mask": {
    "remnants you create affect allies in your presence as well as you when collected": 0
  },
  "leer cast": {
    "allies in your presence deal #% increased damage": 0
  },
  "mask of the sanguimancer": {
    "# to evasion rating": 9,
    "# to maximum energy shield": 9,
    "blood magic": 6
  },
  "mind of the council": {
    "attacks have added maximum lightning damage equal to #% of maximum mana": 65792
  },
  "brutus' lead sprinkler": {
    "#% chance to sunder fully broken armour on hit": 0,
    "hits with this weapon have #% chance to trigger molten shower per # strength": 0,
    "# to # added attack fire damage per # strength": 0
  },
  "frostbreath": {
    "all damage from hits with this weapon contributes to freeze buildup": 0,
    "culling strike against frozen enemies": 0
  },
  "marohi erqi": {
    "crushes enemies on hit": 131072
  },
  "nebuloch": {
    "damaging attacks which do not already consume endurance charges consume an endurance charges if able to gain #% of damage as chaos damage": 0
  },
  "olrovasara": {
    "on hitting an enemy, gains maximum added lightning damage equal to": 0
  },
  "sadist's mercy": {
    "hits with this weapon inflict # gruelling madness": 0,
    "enemies in your presence have additional power equal to their gruelling madness": 0
  },
  "sculpted suffering": {
    "breaks armour equal to #% of damage from hits with this weapon": 256,
    "fully armour broken enemies you kill with hits shatter": 0
  },
  "trenchtimbre": {
    "increases and reductions to minion attack speed also affect you": 320
  },
  "wylund's stake": {
    "breaks # armour on hit": 0
  },
  "chober chaber": {
    "increases and reductions to minion damage also affect you": 0
  },
  "hoghunt": {
    "maim on critical hit": 0
  },
  "quecholli": {
    "causes enemies to explode on critical kill, for #% of their life as physical damage": 0,
    "hits with this weapon have no critical damage bonus": 512,
    "this weapon's critical hit chance is #%": 0
  },
  "serle's grit": {
    "skills which empower an attack have #% chance to not count that attack": 0
  },
  "tidebreaker": {
    "all damage from hits with this weapon contributes to chill magnitude": 0
  },
  "twisted empyrean": {
    "attacks with this weapon have added cold damage equal to #% to #% of maximum mana": 0
  },
  "trephina": {
    "crushes enemies on hit": 131072,
    "always deals critical hits against heavy stunned enemies": 0
  },
  "shyaba": {
    "always hits": 256
  },
  "asphyxia's wrath": {
    "enemies chilled by your hits increase damage taken by chill magnitude": 0
  },
  "beyond reach": {
    "chaos damage from hits also contributes to electrocute buildup": 335872
  },
  "blackgleam": {
    "#% increased flammability magnitude": 24576,
    "projectiles pierce all ignited enemies": 0
  },
  "cadiro's gambit": {
    "each arrow fired is a crescendo, splinter, reversing, diamond, covetous, or blunt arrow": 256
  },
  "spinehail": {
    "bow attacks sacrifice a random reviving minion to fire # additional arrows": 0,
    "bow attacks that sacrifice a minion are pinning": 0,
    "bow attacks that sacrifice a minion gain #% of damage as extra physical damage": 0
  },
  "the lethal draw": {
    "bow attacks consume #% of your maximum life flask charges if possible to deal added physical damage equal to #% of flask's life recovery amount": 256
  },
  "murkshaft": {
    "blind targets when you poison them": 0
  },
  "the thaumic draw": {
    "#% increased arrow speed": 320,
    "benefits granted by archmage also apply to attacks": 0,
    "mana leech recovers based on lightning damage as well as physical damage": 65538,
    "benefits granted by mana tempest also apply to attacks": 0
  },
  "berek's grip": {
    "hits against you have #% reduced critical hit chance while you are chilled": 512,
    "wind skills which can be boosted by elemental ground surfaces count": 65536,
    "as being boosted by shocked ground": 65536
  },
  "berek's pass": {
    "regenerate #% of maximum life per second while ignited": 4,
    "wind skills which can be boosted by elemental ground surfaces count": 32768,
    "as being boosted by chilled ground": 32768
  },
  "berek's respite": {
    "#% increased critical damage bonus while shocked": 512,
    "wind skills which can be boosted by elemental ground surfaces count": 16384,
    "as being boosted by ignited ground": 16384
  },
  "blackflame": {
    "ignite you inflict deals chaos damage instead of fire damage": 24576,
    "withered you inflict also increases fire hit damage taken": 278528,
    "withered does not expire on enemies ignited by you": 24576
  },
  "blistering bond": {
    "you take fire damage instead of physical damage from bleeding": 16384,
    "fire damage also contributes to bleeding magnitude": 24576,
    "bleeding you inflict deals fire damage instead of physical damage": 24576
  },
  "bursting decay": {
    "lose #% of maximum life per second": 0,
    "attacks have added physical damage equal to #% of maximum life": 131072
  },
  "call of the brotherhood": {
    "#% of lightning damage converted to cold damage": 0
  },
  "cracklecreep": {
    "ignites you inflict spread to other enemies that": 0
  },
  "doedre's damning": {
    "you can apply an additional curse": 4224
  },
  "dream fragments": {
    "you cannot be chilled or frozen": 0
  },
  "eshtera's path": {
    "#% to fire and cold resistances per equipped item with a lightning resistance modifier": 32,
    "cold resistance is unaffected by area penalties": 0
  },
  "evergrasping ring": {
    "allies in your presence gain #% of damage as extra chaos damage": 262144,
    "enemies in your presence gain #% of damage as extra chaos damage": 262144
  },
  "glowswarm": {
    "using a mana flask grants guard equal to #% of flask's recovery amount for # seconds": 0
  },
  "heartbound loop": {
    "# physical damage taken on minion death": 131072
  },
  "icefang orbit": {
    "all damage taken from hits while poisoned contributes to magnitude of chill on you": 40960,
    "all damage from hits against poisoned targets contributes to chill magnitude": 40960
  },
  "ming's heart": {
    "#% reduced global armour, evasion and energy shield": 0
  },
  "original sin": {
    "chaos resistance of enemies in your presence is #": 264192
  },
  "polcirkeln": {
    "enemies chilled by your hits can be shattered as though frozen": 0
  },
  "prized pain": {
    "skills gain #% of mana cost as extra life cost": 0,
    "deal your thorns damage to enemies you stun with melee attacks": 0,
    "#% chance to deal your thorns damage to enemies you hit with melee attacks": 0
  },
  "safrin's resolve": {
    "#% to cold and lightning resistances per equipped item with a fire resistance modifier": 32,
    "fire resistance is unaffected by area penalties": 0
  },
  "snakepit": {
    "left ring slot: projectiles from spells cannot chain": 0,
    "left ring slot: projectiles from spells fork": 0,
    "right ring slot: projectiles from spells chain # times": 0,
    "right ring slot: projectiles from spells cannot fork": 0,
    "projectiles from spells cannot pierce": 0
  },
  "the taming": {
    "#% chance to count as being boosted by ignited ground,": 0,
    "#% chance to count as being boosted by shocked ground,": 0,
    "#% chance to count as being boosted by chilled ground": 0
  },
  "thief's torment": {
    "#% reduced duration of curses on you": 4224
  },
  "veilpiercer": {
    "curses you inflict can affect hexproof enemies": 0,
    "curses you inflict spread to enemies within # metres when cursed enemy dies": 4224,
    "gain # dark whisper every second there is a cursed enemy in your presence": 0,
    "#% increased damage with hits against targets in your presence": 0
  },
  "venopuncture": {
    "all damage taken from hits while bleeding contributes to magnitude of chill on you": 40960,
    "all damage from hits against bleeding targets contributes to chill magnitude": 40960,
    "bleeding enemies you kill with hits shatter": 0
  },
  "vigilant view": {
    "enemies have an accuracy penalty against you based on distance": 0
  },
  "whisper of the brotherhood": {
    "#% of cold damage converted to lightning damage": 0
  },
  "zaida's longevity": {
    "#% to fire and lightning resistances per equipped item with a cold resistance modifier": 32,
    "lightning resistance is unaffected by area penalties": 0
  },
  "death's hand": {
    "all damage dealt by minions contributes to freeze buildup": 9216
  },
  "hand of weeping black": {
    "raise zombie does not consume a corpse or power charge": 1024,
    "take physical damage equal to #% of your maximum life plus maximum energy shield when you raise a zombie": 131072,
    "raised zombies are always empowered": 1024,
    "raised zombies have infinite duration": 1024
  },
  "the dark defiler": {
    "gain #% of damage as chaos damage per undead minion": 0
  },
  "font of power": {
    "when a party member in your presence casts a spell, you": 0,
    "sacrifice #% of mana and they leech that mana": 0
  },
  "guiding palm": {
    "#% of your base life regeneration is granted to allies in your presence": 0
  },
  "guiding palm of the eye": {
    "#% of your base life regeneration is granted to allies in your presence": 0,
    "grants effect of guided freezing shrine": 0
  },
  "guiding palm of the heart": {
    "#% of your base life regeneration is granted to allies in your presence": 0
  },
  "guiding palm of the mind": {
    "#% of your base life regeneration is granted to allies in your presence": 0
  },
  "palm of the dreamer": {
    "allies in your presence deal # to # added attack chaos damage": 262400
  },
  "sacred flame": {
    "enemies in your presence resist elemental damage based on their lowest resistance": 2048
  },
  "sylvan's effigy": {
    "companions deal #% increased damage to your marked targets": 0,
    "you can have any number of companions of different types": 0
  },
  "the sands of time": {
    "#% increased mana regeneration rate per # reserved spirit": 0,
    "#% increased spell damage per # unreserved spirit": 0,
    "trigger suspend in time on casting a spell": 0
  },
  "chernobog's pillar": {
    "gain #% of damage as fire damage per #% chance to block": 0
  },
  "lycosidae": {
    "blocking damage poisons the enemy as though dealing # base chaos damage": 0
  },
  "nightfall": {
    "#% of fire damage taken as cold damage": 0,
    "#% of lightning damage taken as cold damage": 0
  },
  "bloodbarrier": {
    "inflict corrupted blood equal to #% of your maximum life when you block": 131072,
    "deal physical damage equal to #% of target's corrupted blood when inflicting parried": 0
  },
  "kaltenhalt": {
    "#% of parry physical damage converted to cold damage": 32768
  },
  "nocturne": {
    "parried enemies take more spell damage instead of more attack damage": 128
  },
  "silverthorne": {
    "parrying applies # stacks of critical weakness": 4096
  },
  "sunsplinter": {
    "# to level of all fire skills": 114688,
    "# to level of all cold skills": 114688,
    "# to level of all lightning skills": 114688,
    "#% to maximum fire resistance": 114720,
    "#% to maximum cold resistance": 114720,
    "#% to maximum lightning resistance": 114720
  },
  "feathered fortress": {
    "no movement speed penalty from blocking skills": 0
  },
  "merit of service": {
    "allies in your presence have block chance equal to yours": 0
  },
  "aegis aurora": {
    "recover energy shield equal to #% of armour over # seconds when you block": 1
  },
  "alkem eira": {
    "damage blocked is recouped as mana": 0
  },
  "mahuxotl's machination": {
    "everlasting sacrifice": 32
  },
  "prism guardian": {
    "#% increased spirit reservation efficiency of buff skills per # maximum life": 0
  },
  "rise of the phoenix": {
    "#% to fire resistance while on low life": 16416
  },
  "saffell's frame": {
    "modifiers to maximum block chance instead apply to maximum resistances": 0
  },
  "chainsting": {
    "#% increased projectile speed with this weapon": 0
  },
  "daevata's wind": {
    "#% increased projectile speed with this weapon": 0,
    "#% increased melee damage if you've dealt a projectile attack hit in the past eight seconds": 256,
    "#% increased projectile damage if you've dealt a melee hit in the past eight seconds": 256
  },
  "riptide": {
    "#% increased freeze buildup inflicted on parried targets": 8192
  },
  "the ordained": {
    "life leech recovers based on your lightning damage as well as physical damage": 65536,
    "create a fragment of divinity in your presence every # seconds": 0
  },
  "saitha's spear": {
    "bleeding you inflict deals damage #% faster": 139520,
    "aggravating any bleeding with this weapon also aggravates all ignites on the target": 8192,
    "#% chance to aggravate bleeding on hit": 139520
  },
  "splinter of lorrata": {
    "poison inflicted with this weapon is necrotic": 0,
    "always poison on hit with this weapon": 270592
  },
  "skysliver": {
    "no physical damage": 131328
  },
  "spire of ire": {
    "when you consume a charge trigger chaotic surge to gain # chaos surges": 0,
    "life leech recovers based on your chaos damage instead of physical damage": 4
  },
  "tyranny's grip": {
    "knocks back enemies on hit": 256,
    "cannot use projectile attacks": 0
  },
  "atziri's rule": {
    "# to level of all corrupted spell skill gems": 0,
    "spells which cost life gain #% of damage as extra physical damage": 131200
  },
  "ervig's cane": {
    "#% more spell physical damage": 0,
    "enemies you heavy stun are permanently crushed": 131072
  },
  "screamcatcher": {
    "enemies pinned by you are pacified": 131072
  },
  "the burden of shadows": {
    "skills gain #% of damage as chaos damage per # life cost": 0,
    "skill mana costs converted to life costs": 4
  },
  "dusk vigil": {
    "trigger ember fusillade skill on casting a spell": 0
  },
  "earthbound": {
    "trigger spark skill on killing a shocked enemy": 0
  },
  "the raven's flock": {
    "minions have #% chance to inflict gruelling madness on hit": 0
  },
  "the searing touch": {
    "#% more spell fire damage": 0,
    "ignites you inflict spread to other enemies that": 0
  },
  "sire of shards": {
    "spells fire projectiles in a circle": 128
  },
  "taryn's shiver": {
    "enemies frozen by you take #% increased damage": 0
  },
  "the watcher in the dark": {
    "allies in your presence have #% increased critical hit chance": 2560,
    "allies in your presence have #% increased cast speed": 2176,
    "allies in your presence have #% to all elemental resistances": 2080,
    "allies in your presence regenerate # life per second": 2052,
    "#% increased area of effect of curses": 4096,
    "#% increased curse magnitudes": 4096,
    "minions explode on death, dealing #% of their maximum": 132096,
    "life as physical damage to enemies within # metres": 132096
  },
  "the whispering ice": {
    "inflict elemental exposure on hit, lowering total elemental resistances by #%": 0
  },
  "ako's answer": {
    "hits with this weapon do not count towards the number of hits bells take to destroy": 0
  },
  "the blood thorn": {
    "inflicts bleeding on hit": 139520
  },
  "collapsing horizon": {
    "you can apply an additional curse": 4224
  },
  "pillar of the caged god": {
    "#% increased area of effect for attacks per # intelligence": 131328
  },
  "the sentry": {
    "no physical damage": 131328,
    "ignites you inflict deal damage #% faster per ignite you": 24832,
    "have inflicted recently, up to a maximum of #%": 24832
  },
  "the unborn lich": {
    "#% increased spell physical damage": 131072,
    "#% increased duration of elemental ailments on enemies": 0,
    "#% increased elemental damage": 0,
    "enemies you kill have a #% chance to explode, dealing a quarter of their maximum life as chaos damage": 262144,
    "enemies you curse have #% to chaos resistance": 262144,
    "#% increased pin buildup": 131072
  },
  "benevolence": {
    "chaos incarnate": 0
  },
  "elysium": {
    "breaks # armour on hit": 0
  },
  "redbeak": {
    "you count as on low life if you reached low life in the past # seconds": 0,
    "#% increased damage while on low life": 0
  },
  "agnar": {
    "life leech recovers based on your cold damage as well as physical damage": 32768
  },
  "hiltless": {
    "attacks that consume blood-soaked deal # to # added physical": 131072,
    "damage per # blood loss on you": 131072,
    "take physical damage equal to #% of your maximum life when you use an attack": 131072
  },
  "makoto": {
    "take # chaos damage per second per entropic wasting while not on low life": 262144,
    "sword skills convert #% of physical damage to chaos damage": 262144
  },
  "oro's sacrifice": {
    "no physical damage": 131328,
    "hits with this weapon always ignite targets that are on full life": 24576
  },
  "sable edge": {
    "bleeding you inflict deals damage #% faster": 139520
  },
  "amor mandragora": {
    "enemies in your presence are hindered": 0
  },
  "the flesh poppet": {
    "copy a random modifier from each enemy in your presence when": 0
  },
  "fury of the king": {
    "bear skills convert #% of physical damage to fire damage": 16384,
    "enemies in your presence have exposure": 18432
  },
  "surge of the tide": {
    "every second slam skill you use while shapeshifted is ancestrally boosted": 256,
    "every second strike skill you use while shapeshifted is ancestrally boosted": 256
  },
  "adonia's ego": {
    "#% to all elemental resistances per power charge": 32
  },
  "ashcaller": {
    "#% more spell fire damage": 0,
    "the next # fire spells you cast after gaining a fire infusion are ancestrally boosted": 16384
  },
  "cursecarver": {
    "# to level of despair skills": 4096,
    "# to level of elemental weakness skills": 4096,
    "# to level of enfeeble skills": 4096,
    "# to level of temporal chains skills": 4096,
    "# to level of vulnerability skills": 4096
  },
  "grasp of undeath": {
    "spells you cast remove #% of your maximum life from a nearby": 1152,
    "minion to deal #% more damage": 1152,
    "trigger raise husk if a minion is killed this way": 1152
  },
  "lifesprig": {
    "regenerate # life per second if you have cast a spell recently": 0,
    "after spending # mana your next plant skill will be overgrown": 0
  },
  "liminal coil": {
    "spell hits gain #% of damage as extra chaos damage per curse on target": 262272,
    "spell hits gain #% of damage as extra physical damage per curse on target": 131200,
    "magnitudes of curses you inflict are zero": 4224
  },
  "sanguine diviner": {
    "#% chance to inflict bleeding": 0
  },
  "shattered moon": {
    "trigger blood moon crystals on hitting a bleeding and frozen target": 0,
    "#% more spell cold damage": 0,
    "#% chance to inflict bleeding on critical hit with spells": 139392
  },
  "the wicked quill": {
    "spells have a #% chance to inflict withered for # seconds on hit": 128
  }
};
