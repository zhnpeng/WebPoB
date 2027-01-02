import type {
  ArmourBaseStats,
  EquipmentSlotId,
  GameId,
  Item,
  ItemGrantedSkillRef,
  ItemModBucket,
  ItemModLine,
  ItemRarity,
  WeaponBaseStats,
} from '@webpob/core';
import { getBaseItemStats, resolvePoe2RuneNameToEn } from '@webpob/data';
import { normalizeStatLineToEn, normalizeStatLineToPoe2En, toSimplifiedZh, UNSCALABLE_VALUE_SUFFIX } from '@webpob/i18n';
import { identifyItemGrant, itemGrantKey } from './poe2/itemSkillEffects.js';
import { canonicalizePoe2Catalyst, convertsPoe2AugmentSockets, inferPoe2AugmentSockets, parseItemText, poe2BaseHeader } from './itemParser.js';
import { parseModLineRangeTag } from './pobXmlHelpers.js';

export interface CanonicalItemSpec {
  game: GameId;
  id: string;
  rarity: ItemRarity;
  name: string;
  nameZh?: string;
  nameZhTw?: string;
  baseName: string;
  baseTypeId?: string;
  baseNameZh?: string;
  baseNameZhTw?: string;
  slotType: EquipmentSlotId | 'Any';
  quality: number;
  catalyst?: string;
  catalystQuality?: number;
  itemLevel?: number;
  levelReq?: number;
  sockets?: string;
  socketCount?: number;
  jewelSocketCount?: number;
  filledSocketCount?: number;
  runes?: string[];
  corrupted?: boolean;
  doubleCorrupted?: boolean;
  sanctified?: boolean;
  mirrored?: boolean;
  spiritBase?: number;
  charmSlots?: number;
  grantedSkills?: ItemGrantedSkillRef[];
  radius?: string;
  buffMods?: readonly string[];
  enchantMods?: readonly string[];
  runeMods?: readonly string[];
  classRequirementMods?: readonly string[];
  implicitMods?: readonly string[];
  fracturedMods?: readonly string[];
  desecratedMods?: readonly string[];
  mutatedMods?: readonly string[];
  bloodforgedMods?: readonly string[];
  veiledMods?: readonly string[];
  explicitMods?: readonly string[];
  craftedMods?: readonly string[];
  weaponStats?: WeaponBaseStats;
  armourStats?: ArmourBaseStats;
  localStatsPrecomputed?: boolean;
}

const BARE_CORRUPTED_RE = /^(?:Corrupted|已腐化|已污染|已汙染)$/i;
const BARE_DOUBLE_CORRUPTED_RE = /^(?:Twice Corrupted|双重腐化|雙重腐化)$/i;
const BARE_SANCTIFIED_RE = /^(?:Sanctified|已圣化|已聖化)$/i;
const BARE_MIRRORED_RE = /^(?:Mirrored|已复制|已複製)$/i;
const RADIUS_LINE_RE = /^Radius\s*[:：]\s*(.+)$/i;
const GRANTS_LEVEL_SKILL_RE = /^Grants\s+Skill\s*[:：]\s*(?:Level\s+(\d+)\s+)?(.+)$/i;
const DANGLING_WRAP_RE =
  /\b(?:for|per|between|while|among|with|from|into|of|to|an|or|and|is|are|as|than|their|your|if|when|until|without|containing)$/i;

interface PreparedBucketLine {
  modLine: ItemModLine;
  rawTaggedLine: string;
}

interface PreparedItemData {
  implicits: PreparedBucketLine[];
  explicits: PreparedBucketLine[];
  grantedSkills: ItemGrantedSkillRef[];
  radius?: string;
  corrupted: boolean;
  doubleCorrupted: boolean;
  sanctified: boolean;
  mirrored: boolean;
  sockets?: string;
  socketCount?: number;
  jewelSocketCount?: number;
  filledSocketCount?: number;
  runes?: string[];
  spiritBase?: number;
  charmSlots?: number;
}

function normalizeLineForGame(line: string, game: GameId): string {
  const cleaned = line
    .replace(/<<[^>]+>>/g, '')
    .replace(/<[a-z_]+>\{([^}]+)\}/gi, '$1')
    .trim();
  if (!cleaned) return '';
  if (game === 'poe2') {
    // The localization normalizer interpolates at 50% without the tags.
    // Let parseItemText normalize after applying the selected range instead.
    if (/\(-?\d+(?:\.\d+)?--?\d+(?:\.\d+)?\)/.test(cleaned)) return cleaned;
    const normalized = normalizeStatLineToPoe2En(cleaned, { target: 'import', item: true });
    return normalized.replace(/\[(?:[^|\]]+\|)?([^\]]+)\]/g, '$1').trim();
  }
  const stripped = cleaned.replace(/\[(?:[^|\]]+\|)?([^\]]+)\]/g, '$1').trim();
  return normalizeStatLineToEn(stripped, 'poe1').trim();
}

function splitAndJoinWrappedLines(text: string): string[] {
  const rawParts = text
    .split(/\r?\n/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (rawParts.length <= 1) return rawParts;
  const merged: string[] = [];
  for (const part of rawParts) {
    if (merged.length > 0) {
      const prev = merged[merged.length - 1]!;
      const prevBody = prev.replace(/\{[^}]+\}/g, '').trim();
      const curBody = part.replace(/\{[^}]+\}/g, '').trim();
      if (curBody && (/^[a-z]/.test(curBody) || DANGLING_WRAP_RE.test(prevBody))) {
        merged[merged.length - 1] = `${prev} ${curBody}`;
        continue;
      }
    }
    merged.push(part);
  }
  return merged;
}

function parseInlineTags(raw: string): {
  body: string;
  crafted: boolean;
  fractured: boolean;
  desecrated: boolean;
  mutated: boolean;
  bloodforged: boolean;
  veiled: boolean;
  bonded: boolean;
  unscalable: boolean;
  modTags?: string[];
  corruptedRange?: number;
} {
  let crafted = /\{crafted\}|[（(](?:crafted|工艺|工藝)[）)]/i.test(raw);
  let fractured = /\{fractured\}|[（(](?:fractured|分裂|破溃|破潰|已锁定|已鎖定|锁定|鎖定)[）)]/i.test(raw);
  let desecrated = /\{desecrated\}|[（(](?:desecrated|渎灵|瀆靈|亵渎|褻瀆|深渊|深淵)[）)]/i.test(raw);
  let mutated = /\{mutated\}|[（(](?:mutated|变异|變異)[）)]/i.test(raw);
  let bloodforged = /\{bloodforged\}|[（(](?:bloodforged|血锻|血鍛|血铸|血鑄)[）)]/i.test(raw);
  let veiled = /\{veiled\}|[（(](?:veiled|加密|隐匿|隱匿)[）)]/i.test(raw);
  let bonded = /\{bonded\}/i.test(raw);
  let unscalable =
    /\{unscalable\}|\bunscalable value\b/i.test(raw) ||
    UNSCALABLE_VALUE_SUFFIX.test(raw);

  const allTagTokens = [...raw.matchAll(/\{tags:([^}]*)\}/gi)]
    .flatMap((m) => (m[1] ?? '').split(','))
    .map((t) => t.trim())
    .filter(Boolean);
  const modTags = allTagTokens.length > 0 ? [...new Set(allTagTokens)] : undefined;
  const corrRangeMatch = raw.match(/\{corruptedRange:([+-]?\d+(?:\.\d+)?)\}/i);
  const corruptedRange = corrRangeMatch ? Number(corrRangeMatch[1]) : undefined;

  const body = raw
    .replace(/\{[^}]+\}/g, '')
    .replace(UNSCALABLE_VALUE_SUFFIX, '')
    .replace(
      /\s*[（(](?:fractured|分裂|破溃|破潰|已锁定|已鎖定|锁定|鎖定|crafted|工艺|工藝|desecrated|渎灵|瀆靈|亵渎|褻瀆|深渊|深淵|mutated|变异|變異|bloodforged|血锻|血鍛|血铸|血鑄|veiled|加密|隐匿|隱匿|implicit|enchant|rune|基底|固有|固定|附魔|符文)[）)]/gi,
      '',
    )
    .trim();

  if (/^Bonded\s*:/i.test(body)) {
    bonded = true;
  }

  return {
    body,
    crafted,
    fractured,
    desecrated,
    mutated,
    bloodforged,
    veiled,
    bonded,
    unscalable,
    ...(modTags && modTags.length > 0 ? { modTags } : {}),
    ...(corruptedRange !== undefined && Number.isFinite(corruptedRange) ? { corruptedRange } : {}),
  };
}

function buildTagPrefix(modLine: ItemModLine): string {
  let prefix = '';
  if (modLine.bucket === 'enchant') prefix += '{enchant}';
  if (modLine.bucket === 'rune') prefix += '{rune}';
  if (modLine.fractured) prefix += '{fractured}';
  if (modLine.desecrated) prefix += '{desecrated}';
  if (modLine.mutated) prefix += '{mutated}';
  if (modLine.bloodforged) prefix += '{bloodforged}';
  if (modLine.veiled) prefix += '{veiled}';
  if (modLine.crafted) prefix += '{crafted}';
  if (modLine.unscalable) prefix += '{unscalable}';
  if (modLine.modTags && modLine.modTags.length > 0) prefix += `{tags:${modLine.modTags.join(',')}}`;
  if (modLine.corruptedRange !== undefined) prefix += `{corruptedRange:${modLine.corruptedRange}}`;
  return prefix;
}

function parseGrantedSkillFromLine(line: string): ItemGrantedSkillRef | undefined {
  const m = line.trim().match(GRANTS_LEVEL_SKILL_RE);
  if (!m?.[2]) return undefined;
  const name = m[2].trim();
  if (!name) return undefined;
  const level = m[1] ? Math.max(1, Math.min(40, Math.trunc(Number(m[1])))) : 20;
  return { name, level };
}

function prepareCanonicalItem(spec: CanonicalItemSpec): PreparedItemData {
  const implicits: PreparedBucketLine[] = [];
  const explicits: PreparedBucketLine[] = [];
  let radius = spec.radius?.trim() || undefined;
  let doubleCorrupted = Boolean(spec.doubleCorrupted);
  let corrupted = Boolean(spec.corrupted || doubleCorrupted);
  let sanctified = Boolean(spec.sanctified);
  let mirrored = Boolean(spec.mirrored);
  const spiritBase =
    typeof spec.spiritBase === 'number' && Number.isFinite(spec.spiritBase) && spec.spiritBase > 0
      ? Math.round(spec.spiritBase)
      : undefined;
  const charmSlots =
    typeof spec.charmSlots === 'number' && Number.isFinite(spec.charmSlots) && spec.charmSlots > 0
      ? Math.round(spec.charmSlots)
      : undefined;

  const spiritImplicitText = spiritBase !== undefined ? `+${spiritBase} to Spirit` : undefined;

  const pushBucket = (
    rawList: readonly string[] | undefined,
    bucket: ItemModBucket,
    section: 'implicit' | 'explicit',
    defaultFlags: { crafted?: boolean; fractured?: boolean; desecrated?: boolean; mutated?: boolean; bloodforged?: boolean; veiled?: boolean } = {},
  ) => {
    if (!Array.isArray(rawList)) return;
    for (const rawEntry of rawList) {
      if (typeof rawEntry !== 'string' || !rawEntry.trim()) continue;
      const parsed = parseInlineTags(rawEntry);
      if (!parsed.body) continue;

      const normalizedBlock = normalizeLineForGame(parsed.body, spec.game);
      if (!normalizedBlock) continue;

      for (const singleLine of splitAndJoinWrappedLines(normalizedBlock)) {
        const trimmed = singleLine.trim();
        if (!trimmed) continue;
        const simplified = toSimplifiedZh(trimmed);
        if (BARE_DOUBLE_CORRUPTED_RE.test(simplified)) {
          doubleCorrupted = true;
          corrupted = true;
          continue;
        }
        if (BARE_CORRUPTED_RE.test(simplified)) {
          corrupted = true;
          continue;
        }
        if (BARE_SANCTIFIED_RE.test(simplified)) {
          sanctified = true;
          continue;
        }
        if (BARE_MIRRORED_RE.test(simplified)) {
          mirrored = true;
          continue;
        }
        const mRadius = trimmed.match(RADIUS_LINE_RE);
        if (mRadius?.[1]) {
          radius ??= mRadius[1].trim();
          continue;
        }
        // Avoid duplicating `Spirit: N` header when `spiritBase` is already emitted in header.
        if (
          section === 'implicit' &&
          spiritImplicitText &&
          trimmed.toLowerCase() === spiritImplicitText.toLowerCase()
        ) {
          continue;
        }

        const modLine: ItemModLine = {
          line: trimmed,
          bucket,
          ...(defaultFlags.crafted || parsed.crafted ? { crafted: true } : {}),
          ...(defaultFlags.fractured || parsed.fractured ? { fractured: true } : {}),
          ...(defaultFlags.desecrated || parsed.desecrated ? { desecrated: true } : {}),
          ...(defaultFlags.mutated || parsed.mutated ? { mutated: true } : {}),
          ...(defaultFlags.bloodforged || parsed.bloodforged ? { bloodforged: true } : {}),
          ...(defaultFlags.veiled || parsed.veiled ? { veiled: true } : {}),
          ...(parsed.bonded || /^Bonded\s*:/i.test(trimmed) ? { bonded: true } : {}),
          ...(parsed.unscalable ? { unscalable: true } : {}),
          ...(parsed.modTags ? { modTags: parsed.modTags } : {}),
          ...(parsed.corruptedRange !== undefined ? { corruptedRange: parsed.corruptedRange } : {}),
        };
        // A template needs its original roll fraction before corruption is
        // applied. Flattened exports use {unscalable} to freeze the final roll.
        const range = spec.game === 'poe2' ? parseModLineRangeTag(rawEntry) : null;
        const rawTaggedLine = buildTagPrefix(modLine) + (range ? `{range:${range.join(',')}}` : '') + modLine.line;
        if (section === 'implicit') {
          implicits.push({ modLine, rawTaggedLine });
        } else {
          explicits.push({ modLine, rawTaggedLine });
        }
      }
    }
  };

  // PoB2 Item.lua canonical bucket ordering:
  // Implicit section: buff -> enchant -> rune -> classRequirement -> implicit
  pushBucket(spec.buffMods, 'buff', 'implicit');
  pushBucket(spec.enchantMods, 'enchant', 'implicit');
  pushBucket(spec.runeMods, 'rune', 'implicit');
  pushBucket(spec.classRequirementMods, 'classRequirement', 'implicit');
  pushBucket(spec.implicitMods, 'implicit', 'implicit');

  // Explicit section: fractured -> desecrated -> mutated -> bloodforged -> veiled -> explicit -> crafted
  pushBucket(spec.fracturedMods, 'explicit', 'explicit', { fractured: true });
  pushBucket(spec.desecratedMods, 'explicit', 'explicit', { desecrated: true });
  pushBucket(spec.mutatedMods, 'explicit', 'explicit', { mutated: true });
  pushBucket(spec.bloodforgedMods, 'explicit', 'explicit', { bloodforged: true });
  pushBucket(spec.veiledMods, 'explicit', 'explicit', { veiled: true });
  pushBucket(spec.explicitMods, 'explicit', 'explicit');
  pushBucket(spec.craftedMods, 'explicit', 'explicit', { crafted: true });

  // Collect grantedSkills from explicit `spec.grantedSkills` + any `Grants Skill:` mod lines.
  const grantedSkills: ItemGrantedSkillRef[] = [];
  const seenGrantKeys = new Set<string>();
  const grantKey = (gs: ItemGrantedSkillRef) => spec.game === 'poe2'
    ? itemGrantKey(gs.name, gs.level) : gs.name.trim().toLowerCase();
  const registerGrant = (raw: ItemGrantedSkillRef) => {
    const gs = spec.game === 'poe2' ? identifyItemGrant(raw) : raw;
    const key = grantKey(gs);
    if (!gs.name.trim() || seenGrantKeys.has(key)) return;
    seenGrantKeys.add(key);
    grantedSkills.push({
      name: gs.name.trim(),
      level: Math.max(1, Math.min(40, Math.trunc(gs.level) || 20)),
      ...(gs.skillId ? { skillId: gs.skillId } : {}),
      ...(gs.noReservation !== undefined ? { noReservation: gs.noReservation } : {}),
      ...(gs.noSupports !== undefined ? { noSupports: gs.noSupports } : {}),
    });
  };
  for (const entry of [...implicits, ...explicits]) {
    const parsedGrant = parseGrantedSkillFromLine(entry.modLine.line);
    if (parsedGrant) registerGrant(parsedGrant);
  }
  for (const gs of spec.grantedSkills ?? []) {
    const cleanName = gs.name.trim();
    if (!cleanName) continue;
    const key = grantKey(gs);
    if (!seenGrantKeys.has(key)) {
      const level = Math.max(1, Math.min(40, Math.trunc(gs.level) || 20));
      const grantLine = `Grants Skill: Level ${level} ${cleanName}`;
      implicits.push({
        modLine: { line: grantLine, bucket: 'implicit' },
        rawTaggedLine: grantLine,
      });
    }
    // Structured character grants can disambiguate an otherwise identical implicit line.
    if (spec.game === 'poe2' && gs.skillId && seenGrantKeys.has(key)) {
      const existing = grantedSkills.find(grant => grantKey(grant) === key);
      if (existing) existing.skillId = gs.skillId;
    } else {
      registerGrant(gs);
    }
  }

  // Canonicalize runes & sockets
  const runes =
    spec.runes !== undefined
      ? spec.runes
          .filter((r): r is string => typeof r === 'string' && r.trim().length > 0)
          .map((r) => (spec.game === 'poe2' ? resolvePoe2RuneNameToEn(r.trim()) : r.trim()))
      : undefined;

  let sockets = spec.sockets?.trim() || undefined;
  let jewelSocketCount =
    spec.jewelSocketCount !== undefined && spec.jewelSocketCount > 0
      ? Math.trunc(spec.jewelSocketCount)
      : undefined;

  const converted = spec.game === 'poe2' && convertsPoe2AugmentSockets({
    implicits: implicits.map(entry => entry.modLine.line),
    explicits: explicits.map(entry => entry.modLine.line),
    runes,
  });
  if (converted) {
    jewelSocketCount = Math.max(1, jewelSocketCount ?? 0, sockets?.match(/J/gi)?.length ?? 0);
    sockets = Array<string>(jewelSocketCount).fill('J').join(' ');
  } else if (spec.game === 'poe2' && sockets && jewelSocketCount) {
    const tokens = sockets.split(/[\s-]+/);
    const existingJ = tokens.filter(t => /^j$/i.test(t)).length;
    if (tokens.length === existingJ && spec.socketCount) tokens.unshift(...Array<string>(spec.socketCount).fill('S'));
    tokens.push(...Array<string>(Math.max(0, jewelSocketCount - existingJ)).fill('J'));
    sockets = tokens.join(' ');
  }
  if (!sockets && spec.game === 'poe2') {
    // An inferred S token for a socketed rune must not hide a base's jewel socket.
    let augmentCount = spec.socketCount;
    if (augmentCount === undefined && jewelSocketCount === undefined) {
      const lines = implicits.map(entry => entry.modLine.line);
      const base = getBaseItemStats(spec.baseName, 0, 'poe2', { baseTypeId: spec.baseTypeId, implicits: lines });
      if (base?.jewelSocketLimit) {
        const override = inferPoe2AugmentSockets({ implicits: lines, explicits: explicits.map(entry => entry.modLine.line) });
        if (override === undefined) {
          augmentCount = base.socketLimit;
          jewelSocketCount = base.jewelSocketLimit;
        }
      }
    }
    const jCount = jewelSocketCount ?? 0;
    const sCount = Math.max(augmentCount ?? 0, runes?.length ?? 0);
    if (sCount > 0 || jCount > 0) {
      sockets = [...Array<string>(sCount).fill('S'), ...Array<string>(jCount).fill('J')].join(' ');
    }
  }

  const socketTokens = sockets
    ? sockets
        .split(/[\s-]+/)
        .map((t) => t.trim())
        .filter(Boolean)
    : [];
  const nonJewelTokens =
    spec.game === 'poe2'
      ? socketTokens.filter((t) => !/^j$/i.test(t))
      : socketTokens;
  const socketCount = converted ? 0 :
    spec.socketCount !== undefined
      ? Math.max(0, Math.trunc(spec.socketCount))
      : nonJewelTokens.length > 0
        ? nonJewelTokens.length
        : undefined;
  if (jewelSocketCount === undefined && spec.game === 'poe2' && socketTokens.length > 0) {
    const parsedJ = socketTokens.filter((t) => /^j$/i.test(t)).length;
    if (parsedJ > 0) jewelSocketCount = parsedJ;
  }

  const nonEmptyRunesCount = runes?.length ?? 0;
  const filledSocketCount = converted ? 0 :
    spec.filledSocketCount !== undefined
      ? Math.max(0, Math.trunc(spec.filledSocketCount))
      : nonEmptyRunesCount > 0
        ? socketCount !== undefined
          ? Math.min(socketCount, nonEmptyRunesCount)
          : nonEmptyRunesCount
        : undefined;

  return {
    implicits,
    explicits,
    grantedSkills,
    radius,
    corrupted,
    doubleCorrupted,
    sanctified,
    mirrored,
    sockets,
    socketCount,
    jewelSocketCount,
    filledSocketCount,
    runes,
    spiritBase,
    charmSlots,
  };
}

/**
 * Emits canonical PoB item text (with `{enchant}`, `{rune}`, `{fractured}`, `{desecrated}`,
 * `{mutated}`, `{crafted}`, `Implicits: N`, `Rune:`, `Sockets:`, `ItemLevel:`, `Catalyst:`,
 * `Spirit:`, `Charm Slots:`, `Grants Skill:`, and corruption/sanctified/mirrored markers).
 */
export function buildCanonicalItemText(spec: CanonicalItemSpec): string {
  return buildCanonicalItemTextFromPrepared(spec, prepareCanonicalItem(spec));
}

function buildCanonicalItemTextFromPrepared(spec: CanonicalItemSpec, prepared: PreparedItemData): string {
  const lines: string[] = [];
  const safeBase = spec.baseName.trim() || 'Unknown Base';
  const safeName = spec.name.trim() || safeBase;

  lines.push(`Rarity: ${spec.rarity}`);
  if (spec.rarity !== 'NORMAL' && spec.rarity !== 'MAGIC') lines.push(safeName);
  const header = spec.game === 'poe2' ? poe2BaseHeader(safeBase, spec.baseTypeId) : undefined;
  lines.push(header?.displayName ?? safeBase);
  if (header?.id) lines.push('Base Type Id: ' + header.id);

  if (spec.quality > 0) {
    lines.push(`Quality: ${Math.round(spec.quality)}`);
  }
  if (spec.catalyst) {
    const canonicalCatalyst = spec.game === 'poe2' ? canonicalizePoe2Catalyst(spec.catalyst) : spec.catalyst;
    lines.push(`Catalyst: ${canonicalCatalyst}`);
  }
  if (spec.catalystQuality !== undefined && spec.catalystQuality > 0) {
    lines.push(`CatalystQuality: ${Math.round(spec.catalystQuality)}`);
  }
  if (prepared.sockets) {
    lines.push(`Sockets: ${prepared.sockets}`);
  }
  if (prepared.runes && prepared.runes.length > 0) {
    for (const rune of prepared.runes) {
      lines.push(`Rune: ${rune}`);
    }
  }
  if (spec.levelReq !== undefined && Number.isFinite(spec.levelReq) && spec.levelReq > 0) {
    lines.push(`LevelReq: ${Math.trunc(spec.levelReq)}`);
  }
  if (spec.itemLevel !== undefined && Number.isFinite(spec.itemLevel) && spec.itemLevel > 0) {
    lines.push(`ItemLevel: ${Math.trunc(spec.itemLevel)}`);
  }
  if (prepared.radius) {
    lines.push(`Radius: ${prepared.radius}`);
  }
  if (prepared.charmSlots !== undefined) {
    lines.push(`Charm Slots: ${prepared.charmSlots}`);
  }
  if (prepared.spiritBase !== undefined) {
    lines.push(`Spirit: ${prepared.spiritBase}`);
  }

  if (spec.localStatsPrecomputed === true) {
    if (spec.armourStats?.armour) {
      lines.push(`Armour: ${spec.armourStats.armour}`);
    }
    if (spec.armourStats?.evasion) {
      lines.push(`Evasion: ${spec.armourStats.evasion}`);
    }
    if (spec.armourStats?.energyShield) {
      lines.push(`Energy Shield: ${spec.armourStats.energyShield}`);
    }
    if (spec.armourStats?.ward) {
      lines.push(`Ward: ${spec.armourStats.ward}`);
    }
    if (spec.armourStats?.blockChance) {
      lines.push(`Chance to Block: ${spec.armourStats.blockChance}%`);
    }
    if (spec.weaponStats) {
      lines.push(`Physical Damage: ${spec.weaponStats.physicalMin}-${spec.weaponStats.physicalMax}`);
      if (spec.weaponStats.elementalDamage) {
        for (const dt of ['Fire', 'Cold', 'Lightning', 'Chaos'] as const) {
          const range = spec.weaponStats.elementalDamage[dt];
          if (range && (range[0] > 0 || range[1] > 0)) {
            lines.push(`${dt} Damage: ${range[0]}-${range[1]}`);
          }
        }
      }
      lines.push(`Critical Strike Chance: ${spec.weaponStats.critChance}%`);
      lines.push(`Attacks per Second: ${spec.weaponStats.attacksPerSecond}`);
      if (spec.weaponStats.reloadTime !== undefined && Number.isFinite(spec.weaponStats.reloadTime)) {
        lines.push(`Reload Time: ${spec.weaponStats.reloadTime}`);
      }
    }
  }

  // Per upstream PoB2 `Item.lua:1377-1383`, `Requires Class ...` lines do not consume `Implicits: N` slots.
  const implicitHeaderCount = prepared.implicits.filter(
    (entry) => entry.modLine.bucket !== 'classRequirement',
  ).length;
  lines.push(`Implicits: ${implicitHeaderCount}`);
  for (const entry of prepared.implicits) {
    lines.push(entry.rawTaggedLine);
  }
  for (const entry of prepared.explicits) {
    lines.push(entry.rawTaggedLine);
  }

  if (prepared.doubleCorrupted) {
    lines.push('Twice Corrupted');
  } else if (prepared.corrupted) {
    lines.push('Corrupted');
  }
  if (prepared.sanctified) {
    lines.push('Sanctified');
  }
  if (prepared.mirrored) {
    lines.push('Mirrored');
  }

  return lines.join('\n');
}

/**
 * Returns the structured 6-bucket `ItemModLine[]` for a `CanonicalItemSpec`.
 */
export function buildCanonicalModLines(spec: CanonicalItemSpec): ItemModLine[] {
  const prepared = prepareCanonicalItem(spec);
  return [...prepared.implicits, ...prepared.explicits].map((entry) => entry.modLine);
}

/**
 * Unified canonical external-item pipeline (`ImportItem -> BuildRaw -> ParseRaw`):
 * builds canonical PoB item text, parses it via `parseItemText`, and attaches structured
 * `modLines`, `rawText`, `grantedSkills`, corruption/sanctified/mirrored flags, localized
 * names, socket/rune metadata, and verified stats consistently across all external importers.
 */
export function buildItemViaCanonicalPipeline(spec: CanonicalItemSpec): Item {
  const prepared = prepareCanonicalItem(spec);
  const rawText = buildCanonicalItemTextFromPrepared(spec, prepared);
  const parsed = parseItemText(rawText, spec.id, spec.game);

  const safeBase = spec.baseName.trim() || parsed?.baseName || 'Unknown Base';
  const safeName = spec.name.trim() || parsed?.name || safeBase;
  const modLines =
    parsed?.modLines && parsed.modLines.length > 0
      ? parsed.modLines
      : [...prepared.implicits, ...prepared.explicits].map((entry) => entry.modLine);

  const fallbackImplicits = [
    ...(prepared.spiritBase !== undefined ? [`+${prepared.spiritBase} to Spirit`] : []),
    ...prepared.implicits.map((entry) => entry.modLine.line),
  ];
  const fallbackExplicits = prepared.explicits.map((entry) => entry.modLine.line);

  const weaponStats = spec.weaponStats !== undefined ? spec.weaponStats : parsed?.weaponStats;
  const armourStats = spec.armourStats !== undefined ? spec.armourStats : parsed?.armourStats;
  const localStatsPrecomputed =
    spec.localStatsPrecomputed !== undefined
      ? spec.localStatsPrecomputed
      : parsed?.localStatsPrecomputed ?? false;

  const baseTypeId = spec.baseTypeId ?? parsed?.baseTypeId;
  const jewelSocketCount = prepared.jewelSocketCount ?? parsed?.jewelSocketCount;
  const socketCount = prepared.socketCount ?? parsed?.socketCount;
  const item: Item = {
    id: spec.id,
    name: safeName,
    ...(spec.nameZh ? { nameZh: spec.nameZh } : {}),
    ...(spec.nameZhTw ? { nameZhTw: spec.nameZhTw } : {}),
    baseName: safeBase,
    ...(baseTypeId ? { baseTypeId } : {}),
    ...(spec.baseNameZh ? { baseNameZh: spec.baseNameZh } : {}),
    ...(spec.baseNameZhTw ? { baseNameZhTw: spec.baseNameZhTw } : {}),
    rarity: spec.rarity,
    slotType: spec.slotType,
    quality: Math.round(spec.quality || 0),
    ...(prepared.sockets ? { sockets: prepared.sockets } : {}),
    ...(socketCount !== undefined ? { socketCount } : {}),
    ...(jewelSocketCount ? { jewelSocketCount } : {}),
    ...(prepared.filledSocketCount !== undefined ? { filledSocketCount: prepared.filledSocketCount } : {}),
    ...(prepared.runes !== undefined ? { runes: prepared.runes } : {}),
    ...(parsed?.catalyst || spec.catalyst ? { catalyst: parsed?.catalyst ?? spec.catalyst } : {}),
    ...(spec.catalystQuality !== undefined && spec.catalystQuality > 0
      ? { catalystQuality: Math.round(spec.catalystQuality) }
      : parsed?.catalystQuality !== undefined && parsed.catalystQuality > 0
        ? { catalystQuality: parsed.catalystQuality }
        : {}),
    ...(spec.levelReq !== undefined && Number.isFinite(spec.levelReq) && spec.levelReq > 0
      ? { levelReq: Math.trunc(spec.levelReq) }
      : {}),
    ...(spec.itemLevel !== undefined && Number.isFinite(spec.itemLevel) && spec.itemLevel > 0
      ? { itemLevel: Math.trunc(spec.itemLevel) }
      : {}),
    ...(prepared.spiritBase !== undefined ? { spiritBase: prepared.spiritBase } : {}),
    ...(prepared.charmSlots !== undefined ? { charmSlots: prepared.charmSlots } : {}),
    ...(weaponStats ? { weaponStats } : {}),
    ...(armourStats ? { armourStats } : {}),
    implicits: parsed?.implicits ?? fallbackImplicits,
    explicits: parsed?.explicits ?? fallbackExplicits,
    modLines,
    ...(prepared.grantedSkills.length > 0 ? { grantedSkills: prepared.grantedSkills } : {}),
    rawText,
    ...(prepared.corrupted ? { corrupted: true } : {}),
    ...(prepared.doubleCorrupted ? { doubleCorrupted: true } : {}),
    ...(prepared.sanctified ? { sanctified: true } : {}),
    ...(prepared.mirrored ? { mirrored: true } : {}),
    localStatsPrecomputed,
  };

  return item;
}
