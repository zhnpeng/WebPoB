import type { GameId, Mod } from '@webpob/core';
import {
  getPassiveMods,
  getStatMatcher,
  type CompactStatMatcherPayload,
  type CompiledStatRule,
  type StatMatcherScope,
} from '@webpob/data';
import { interpolatePobRanges, toSimplifiedZh } from '@webpob/i18n';

interface RuntimeRule {
  rule: CompiledStatRule;
  regex: RegExp;
  argOrder: number[];
}

interface CompiledIndex {
  payloadRef: CompactStatMatcherPayload;
  enByFirstWord: Map<string, RuntimeRule[]>;
  enWildcard: RuntimeRule[];
  zhByAnchor: Map<string, RuntimeRule[]>;
  zhWildcard: RuntimeRule[];
}

const indexCache: Partial<Record<GameId, CompiledIndex>> = {};

function compileRule(rule: CompiledStatRule): RuntimeRule | null {
  const argOrder: number[] = [];
  let reStr = '^';
  let lastIdx = 0;
  const placeholderRe = /\{(\d+)\}/g;
  let m: RegExpExecArray | null;

  while ((m = placeholderRe.exec(rule.p)) !== null) {
    const lit = rule.p.slice(lastIdx, m.index);
    const esc = lit.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    reStr += rule.l === 'zh' ? esc.replace(/ /g, '\\s*') : esc;
    argOrder.push(Number(m[1]));
    reStr += '([+-]?\\d+(?:\\.\\d+)?)';
    lastIdx = m.index + m[0].length;
  }

  const tail = rule.p.slice(lastIdx);
  const escTail = tail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  reStr += (rule.l === 'zh' ? escTail.replace(/ /g, '\\s*') : escTail) + '$';

  try {
    return { rule, regex: new RegExp(reStr, 'i'), argOrder };
  } catch {
    return null;
  }
}

function getOrBuildIndex(game: GameId): CompiledIndex | null {
  const payload = getStatMatcher(game);
  if (!payload) return null;
  const cached = indexCache[game];
  if (cached && cached.payloadRef === payload) return cached;

  const enByFirstWord = new Map<string, RuntimeRule[]>();
  const enWildcard: RuntimeRule[] = [];
  const zhByAnchor = new Map<string, RuntimeRule[]>();
  const zhWildcard: RuntimeRule[] = [];

  for (const rule of payload.rules) {
    const compiled = compileRule(rule);
    if (!compiled) continue;

    if (rule.l === 'en') {
      const m = rule.p.match(/^([a-zA-Z]+)/);
      if (m) {
        const key = m[1]!.toLowerCase();
        let list = enByFirstWord.get(key);
        if (!list) {
          list = [];
          enByFirstWord.set(key, list);
        }
        list.push(compiled);
      } else {
        enWildcard.push(compiled);
      }
    } else {
      const stripped = rule.p.replace(/\s+/g, '');
      const m = stripped.match(/^([\u3400-\u9fff]{2})/);
      if (m) {
        const key = m[1]!;
        let list = zhByAnchor.get(key);
        if (!list) {
          list = [];
          zhByAnchor.set(key, list);
        }
        list.push(compiled);
      } else {
        zhWildcard.push(compiled);
      }
    }
  }

  const built: CompiledIndex = {
    payloadRef: payload,
    enByFirstWord,
    enWildcard,
    zhByAnchor,
    zhWildcard,
  };
  indexCache[game] = built;
  return built;
}

function scopeMatches(ruleScope: StatMatcherScope, context: 'global' | 'armour' | 'weapon'): boolean {
  if (context === 'armour') return ruleScope === 'a';
  if (context === 'weapon') return ruleScope === 'w';
  return ruleScope === 'g' || ruleScope === 'e';
}

function cleanLineForMatcher(rawLine: string): { text: string; isBonded: boolean } {
  const preCleaned = interpolatePobRanges(rawLine)
    .trim()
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

  if (!preCleaned) return { text: '', isBonded: false };
  const bondedMatch = preCleaned.match(/^(?:Bonded|羁绊|羈絆)\s*[：:]\s*(.+)$/i);
  if (bondedMatch) {
    return { text: bondedMatch[1]!.trim(), isBonded: true };
  }
  return { text: preCleaned, isBonded: false };
}

const STAT_NAME_ALIASES: Record<string, string> = {
  DeflectionFromEvasion: 'DeflectionPerEvasionPct',
};

function canonicalizeCompiledEmit(emit: {
  n: string;
  f?: number;
  k?: number;
}): { name: string; flags: number; keywordFlags: number } {
  const flags = emit.f ?? 0;
  const keywordFlags = emit.k ?? 0;
  // KeywordFlag.Minion (512) on generic Damage must emit MinionDamage (keywordFlags=0)
  // so item/tree modifiers route exclusively to minions instead of boosting player skills carrying the Minion gem tag.
  if (emit.n === 'Damage' && flags === 0 && keywordFlags === 512) {
    return { name: 'MinionDamage', flags: 0, keywordFlags: 0 };
  }
  return { name: STAT_NAME_ALIASES[emit.n] ?? emit.n, flags, keywordFlags };
}

function matchAgainstBucket(
  text: string,
  candidates: RuntimeRule[],
  context: 'global' | 'armour' | 'weapon',
  source: string,
): Mod[] | null {
  for (const entry of candidates) {
    if (!scopeMatches(entry.rule.s, context)) continue;
    const m = text.match(entry.regex);
    if (!m) continue;

    const valuesByArg = new Map<number, number>();
    for (let i = 0; i < entry.argOrder.length; i++) {
      const val = Number(m[i + 1]);
      if (!Number.isFinite(val)) return null;
      valuesByArg.set(entry.argOrder[i]!, val);
    }

    const mods: Mod[] = [];
    for (const emit of entry.rule.o) {
      const argIdx = emit.a ?? 0;
      const mult = emit.m ?? 1;
      const value: number | boolean =
        emit.t === 'FLAG' || argIdx < 0
          ? true
          : (valuesByArg.get(argIdx) ?? 0) * mult;
      const canonical = canonicalizeCompiledEmit(emit);
      mods.push({
        name: canonical.name,
        type: emit.t,
        value,
        flags: canonical.flags,
        keywordFlags: canonical.keywordFlags,
        source,
      });
    }
    return mods;
  }
  return null;
}

/**
 * Matches a single stat line (English, Simplified Chinese, or Traditional Chinese)
 * against the compiled `.csd` + WeGame CN panel stat matcher for `game`.
 */
export function matchCompiledStatLine(
  rawLine: string,
  game: GameId,
  context: 'global' | 'armour' | 'weapon',
  source: string,
  opts?: { allowBonded?: boolean; canonical?: string },
): Mod[] {
  const index = getOrBuildIndex(game);
  if (!index) return [];

  const { text, isBonded } = cleanLineForMatcher(rawLine);
  if (!text) return [];
  if (isBonded && !opts?.allowBonded) return [];

  // A fully translated line should select the same compiled rule as an English
  // import. Retain native-only idioms when the English index has no entry.
  if (opts?.canonical && opts.canonical !== rawLine && /^[\x00-\x7F]+$/.test(opts.canonical)) {
    const english = matchCompiledStatLine(opts.canonical, game, context, source, { allowBonded: opts.allowBonded });
    if (english.length) return english;
  }

  const isAscii = /^[\x00-\x7F]+$/.test(text);
  if (isAscii) {
    const firstWord = text.match(/^([a-zA-Z]+)/)?.[1]?.toLowerCase();
    const bucket = firstWord ? index.enByFirstWord.get(firstWord) : undefined;
    if (bucket) {
      const hit = matchAgainstBucket(text, bucket, context, source);
      if (hit) return hit;
    }
    return matchAgainstBucket(text, index.enWildcard, context, source) ?? [];
  }

  // Try raw CJK first (matches official Traditional Chinese `.csd` rules directly),
  // then Simplified Chinese normalization (matches WeGame / Tencent / International zh-CN).
  const simplified = toSimplifiedZh(text);
  const candidates = simplified !== text ? [text, simplified] : [text];

  for (const cand of candidates) {
    const stripped = cand.replace(/\s+/g, '');
    const anchor = stripped.match(/^([\u3400-\u9fff]{2})/)?.[1];
    if (anchor) {
      const bucket = index.zhByAnchor.get(anchor);
      if (bucket) {
        const hit = matchAgainstBucket(cand, bucket, context, source);
        if (hit) return hit;
      }
    }
    const wildHit = matchAgainstBucket(cand, index.zhWildcard, context, source);
    if (wildHit) return wildHit;
  }

  return [];
}

/**
 * Returns zero-regex structured mods directly from `PassiveSkills.datc64` + `Stats.datc64`
 * when available for `(game, nodeId)`.
 */
export function getStructuredPassiveMods(
  game: GameId,
  nodeId: number,
  source: string,
  treeVersion?: string,
): { mods: Mod[]; statCount: number } | null {
  const table = getPassiveMods(game, treeVersion);
  if (!table) return null;
  const entries = table.nodes[String(nodeId)];
  if (!entries || entries.length === 0) return null;

  const mods: Mod[] = [];
  for (const tuple of entries) {
    const defIdx = tuple[0];
    const emits = table.defs[defIdx];
    if (!emits) continue;
    for (const emit of emits) {
      const argIdx = emit.a ?? 0;
      const rawVal = argIdx >= 0 ? (tuple[argIdx + 1] ?? 0) : 0;
      const mult = emit.m ?? 1;
      const canonical = canonicalizeCompiledEmit(emit);
      mods.push({
        name: canonical.name,
        type: emit.t,
        value: emit.t === 'FLAG' || argIdx < 0 ? true : rawVal * mult,
        flags: canonical.flags,
        keywordFlags: canonical.keywordFlags,
        source,
      });
    }
  }
  return { mods, statCount: entries.length };
}
