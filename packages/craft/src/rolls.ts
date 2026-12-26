import type { CompactItemModEntry } from '@webpob/data';
import { localizeStatLine, toTraditionalZh } from '@webpob/i18n';
import type { CraftedAffixInstance, CraftRng } from './types.js';

const RANGE_TOKEN_RE = /([+-]?)\((-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)\)/g;
const POE2_MARKUP_RE = /\[([^\]|]+)\|([^\]]+)\]|\[([^\]]+)\]/g;

export function stripPoe2Markup(text: string): string {
  return text.replace(POE2_MARKUP_RE, (_m, _k, disp, bare) => String(disp ?? bare ?? ''));
}

function decimalsOf(numStr: string): number {
  const dot = numStr.indexOf('.');
  return dot === -1 ? 0 : numStr.length - dot - 1;
}

function rollSingleRange(minStr: string, maxStr: string, rng: CraftRng): number {
  const min = Number(minStr);
  const max = Number(maxStr);
  if (!Number.isFinite(min) || !Number.isFinite(max)) return 0;
  if (min === max) return min;
  const dec = Math.max(decimalsOf(minStr), decimalsOf(maxStr));
  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  if (dec === 0) {
    return lo + Math.floor(rng() * (hi - lo + 1));
  }
  const factor = Math.pow(10, dec);
  const loSteps = Math.round(lo * factor);
  const hiSteps = Math.round(hi * factor);
  const picked = loSteps + Math.floor(rng() * (hiSteps - loSteps + 1));
  return picked / factor;
}

function formatRolledNumber(val: number, decimals: number): string {
  if (decimals <= 0) return String(Math.round(val));
  return val.toFixed(decimals).replace(/\.?0+$/, '');
}

/**
 * Applies a concrete array of rolled values to a template line array (`s`, `sz`, or `stw`).
 */
export function applyRollsToTemplateLines(
  templates: readonly string[],
  rolls: readonly number[],
): string[] {
  let idx = 0;
  return templates.map((tmpl) => {
    const cleaned = stripPoe2Markup(tmpl);
    return cleaned.replace(RANGE_TOKEN_RE, (_full, sign: string, minStr: string, maxStr: string) => {
      const dec = Math.max(decimalsOf(minStr), decimalsOf(maxStr));
      const rawVal = rolls[idx] ?? (Number(minStr) + Number(maxStr)) / 2;
      idx += 1;
      const formatted = formatRolledNumber(rawVal, dec);
      if (sign === '+') return rawVal >= 0 ? `+${formatted}` : formatted;
      if (sign === '-') return rawVal >= 0 ? `-${formatted}` : formatted;
      return formatted;
    });
  });
}

let nextUidCounter = 1;
export function makeAffixUid(prefix = 'affix'): string {
  nextUidCounter += 1;
  return `${prefix}_${nextUidCounter}`;
}

/**
 * Rolls all `(min-max)` ranges of a `CompactItemModEntry` and builds a trilingual `CraftedAffixInstance`.
 */
export function instantiateRolledMod(
  mod: CompactItemModEntry,
  side: 'P' | 'S',
  rng: CraftRng,
  opts?: {
    tierRank?: number;
    isFractured?: boolean;
    isDesecrated?: boolean;
    isCrafted?: boolean;
    isEssence?: boolean;
    explicitRolls?: number[];
  },
): CraftedAffixInstance {
  const rolls: number[] = [];
  if (opts?.explicitRolls) {
    rolls.push(...opts.explicitRolls);
  } else {
    for (const line of mod.s) {
      let m: RegExpExecArray | null;
      const re = new RegExp(RANGE_TOKEN_RE.source, 'g');
      while ((m = re.exec(line)) !== null) {
        rolls.push(rollSingleRange(m[2] ?? '0', m[3] ?? '0', rng));
      }
    }
  }

  const enLines = applyRollsToTemplateLines(mod.s, rolls);

  const hasValidZh =
    Array.isArray(mod.sz) &&
    mod.sz.length === mod.s.length &&
    mod.sz.every((l, idx) => l !== mod.s[idx] || !/[a-zA-Z]{3,}/.test(l));
  const zhLines = hasValidZh && mod.sz
    ? applyRollsToTemplateLines(mod.sz, rolls)
    : enLines.map((line) => stripPoe2Markup(localizeStatLine(line, 'zh-CN', 'poe2')));

  const hasValidTw =
    Array.isArray(mod.stw) &&
    mod.stw.length === mod.s.length &&
    mod.stw.every((l, idx) => l !== mod.s[idx] || !/[a-zA-Z]{3,}/.test(l));
  const zhTwLines = hasValidTw && mod.stw
    ? applyRollsToTemplateLines(mod.stw, rolls)
    : zhLines.map((zh, idx) => {
        const viaLoc = stripPoe2Markup(localizeStatLine(enLines[idx] ?? zh, 'zh-TW', 'poe2'));
        return /[a-zA-Z]{4,}/.test(viaLoc) && !/[a-zA-Z]{4,}/.test(zh) ? toTraditionalZh(zh) : viaLoc;
      });

  return {
    uid: makeAffixUid(mod.id),
    modId: mod.id,
    pool: mod.p,
    side,
    group: mod.g,
    level: mod.lv,
    ...(opts?.tierRank !== undefined ? { tierRank: opts.tierRank } : {}),
    ...(mod.a ? { affixName: mod.a } : {}),
    rolls,
    enLines,
    zhLines,
    zhTwLines,
    ...(opts?.isFractured ? { isFractured: true } : {}),
    ...(opts?.isDesecrated ? { isDesecrated: true } : {}),
    ...(opts?.isCrafted ? { isCrafted: true } : {}),
    ...(opts?.isEssence ? { isEssence: true } : {}),
    ...(mod.p === 'bloodforged' ? { isBloodforged: true } : {}),
    ...(mod.g === 'MarkOfTheAbyssalLord' || /^EssenceAbyss(Prefix|Suffix)$/.test(mod.id) ? { isMarkOfAbyssalLord: true } : {}),
    ...(mod.at && mod.at.length > 0 ? { addsTags: [...mod.at] } : {}),
    ...(mod.tags && mod.tags.length > 0 ? { modTags: [...mod.tags] } : {}),
  };
}

/** Rerolls an existing affix's numeric values within its tier (Divine Orb). */
export function rerollAffixValues(
  affix: CraftedAffixInstance,
  mod: CompactItemModEntry | undefined,
  rng: CraftRng,
): CraftedAffixInstance {
  if (!mod || affix.isFractured) return affix;
  const fresh = instantiateRolledMod(mod, affix.side, rng, {
    tierRank: affix.tierRank,
    isFractured: affix.isFractured,
    isDesecrated: affix.isDesecrated,
    isCrafted: affix.isCrafted,
    isEssence: affix.isEssence,
  });
  return { ...affix, rolls: fresh.rolls, enLines: fresh.enLines, zhLines: fresh.zhLines, zhTwLines: fresh.zhTwLines };
}

export function rollMultiplier(rng: CraftRng): number {
  return (78 + Math.floor(rng() * 45)) / 100;
}

// As for unique modifiers, distinguish magnitudes from the conditions on those magnitudes.
function isStructuralNumber(line: string, offset: number, token: string): boolean {
  const before = line.slice(0, offset);
  const after = line.slice(offset + token.length);
  if (/^(?:Has \d+ (?:Augment |Jewel )?Sockets?|Grants Skill:|Requires |Limited to:|Maximum Quality\b)/i.test(line) ||
      /\b(?:per|every|for each|up to(?: a maximum of)?|for|within|over|last|past|at least|at most|maximum of)\s+$/i.test(before) ||
      /^\s*(?:seconds?|metres?|meters?|m|stacks?|times?|enemies|allies)\b/i.test(after) ||
      /(?:每(?:有|隔|具有)?|最多|至多|至少有?|上限[为為]|高[于於]|低[于於]|少[于於]|超过|超過|接下[来來])\s*$/.test(before) ||
      /^\s*(?:秒|公尺|米|%\s*以[上下])/.test(after)) return true;
  return !/^[+-]/.test(token) && (/\b(?:level|above|below|under)\s+$/i.test(before) ||
    /等[级級]\s*$/.test(before) || /^\s*[级級]/.test(after));
}

/** Sanctification scales each explicit with one independent multiplier, including fixed stats. */
export function sanctifyAffix(affix: CraftedAffixInstance, rng: CraftRng, mod?: CompactItemModEntry): CraftedAffixInstance {
  const multiplier = rollMultiplier(rng);
  const { rolls, enLines, zhLines, zhTwLines } = affix;
  const scale = (value: number) => {
    const unit = Number.isInteger(value) ? 1 : 100;
    return Math.sign(value) * Math.round(Math.abs(value) * multiplier * unit + 1e-9) / unit;
  };
  const lines = (input: string[]) => input.map(line => line.replace(/[+-]?\d+(?:\.\d+)?/g,
    (token, offset: number) => isStructuralNumber(line, offset, token)
      ? token : (token.startsWith('+') ? '+' : '') + scale(Number(token))));
  // Only ranges own roll slots. A fixed duration can have exactly the same value as a roll.
  const protectedRolls: boolean[] = [];
  for (const raw of mod?.s ?? enLines) {
    const line = stripPoe2Markup(raw);
    for (const match of line.matchAll(mod ? RANGE_TOKEN_RE : /[+-]?\d+(?:\.\d+)?/g)) {
      if (!mod && Math.abs(Number(match[0])) !== Math.abs(rolls[protectedRolls.length]!)) continue;
      protectedRolls.push(isStructuralNumber(line, match.index!, match[0]));
    }
  }
  return { ...affix, beforeSanctification: { rolls, enLines, zhLines, zhTwLines },
    sanctifiedMultiplier: multiplier, rolls: rolls.map((v, i) => protectedRolls[i] ? v : scale(v)),
    enLines: lines(affix.enLines), zhLines: lines(affix.zhLines), zhTwLines: lines(affix.zhTwLines) };
}

/** Match a rolled implicit to its own stat shape; never replace an unrelated line. */
export function rerollImplicitValues(lines: readonly string[], templates: readonly string[], rng: CraftRng): string[] {
  const shape = (line: string) => stripPoe2Markup(line).replace(RANGE_TOKEN_RE, '#').replace(/[+-]?\d+(?:\.\d+)?/g, '#');
  return lines.map((line) => {
    const template = templates.find((candidate) => shape(candidate) === shape(line)) ?? line;
    const rolls = [...template.matchAll(new RegExp(RANGE_TOKEN_RE.source, 'g'))]
      .map((match) => rollSingleRange(match[2]!, match[3]!, rng));
    return applyRollsToTemplateLines([template], rolls)[0] ?? line;
  });
}
