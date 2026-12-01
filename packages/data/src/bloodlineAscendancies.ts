import type { LocalizedText, PassiveTreeData } from '@webpob/core';

export interface BloodlineAscendancyDef {
  /** Internal tree `ascendancyId` key in GGG / PoB1 tree JSON (e.g. `bloodline_aul`). */
  id: string;
  /** Official PathOfBuilding 1 `<Spec secondaryAscendClassId="N">` numeric ID (1–16). */
  pobId: number;
  /** Canonical English name matching upstream PoB1 / tree start node. */
  pobName: string;
  /** Exact start node ID in PoE 1 3.27+ / 3.30 passive tree. */
  startNodeId: number;
  /** Active PoE 1 Bloodline (IDs 4–16) vs legacy Wildwood Affliction (IDs 1–3). */
  group: 'bloodline' | 'wildwood';
  name: LocalizedText;
  nameZhTw: string;
}

/**
 * Official Path of Exile 1 Bloodline & Wildwood Secondary Ascendancies.
 * Numeric `pobId` matches upstream PathOfBuilding `<Spec secondaryAscendClassId="...">`.
 */
export const POE1_BLOODLINE_ASCENDANCIES: readonly BloodlineAscendancyDef[] = [
  // Active PoE 1 Bloodlines (IDs 4–16)
  {
    id: 'bloodline_aul',
    pobId: 8,
    pobName: 'Aul Bloodline',
    startNodeId: 542,
    group: 'bloodline',
    name: { en: 'Aul Bloodline', zh: '奥尔血脉' },
    nameZhTw: '奧爾血脈',
  },
  {
    id: 'bloodline_lycia',
    pobId: 9,
    pobName: 'Lycia Bloodline',
    startNodeId: 31958,
    group: 'bloodline',
    name: { en: 'Lycia Bloodline', zh: '莉西娅血脉' },
    nameZhTw: '莉西婭血脈',
  },
  {
    id: 'bloodline_farrul',
    pobId: 11,
    pobName: 'Farrul Bloodline',
    startNodeId: 10861,
    group: 'bloodline',
    name: { en: 'Farrul Bloodline', zh: '法瑞尔血脉' },
    nameZhTw: '法瑞爾血脈',
  },
  {
    id: 'bloodline_oshabi',
    pobId: 5,
    pobName: 'Oshabi Bloodline',
    startNodeId: 41389,
    group: 'bloodline',
    name: { en: 'Oshabi Bloodline', zh: '欧莱娜血脉' },
    nameZhTw: '歐莎比血脈',
  },
  {
    id: 'bloodline_kinginthemists',
    pobId: 6,
    pobName: 'Nameless Bloodline',
    startNodeId: 9920,
    group: 'bloodline',
    name: { en: 'Nameless Bloodline', zh: '无名血脉' },
    nameZhTw: '無名血脈',
  },
  {
    id: 'bloodline_catarina',
    pobId: 7,
    pobName: 'Catarina Bloodline',
    startNodeId: 9086,
    group: 'bloodline',
    name: { en: 'Catarina Bloodline', zh: '卡塔莉娜血脉' },
    nameZhTw: '卡塔莉娜血脈',
  },
  {
    id: 'bloodline_olroth',
    pobId: 10,
    pobName: 'Olroth Bloodline',
    startNodeId: 37815,
    group: 'bloodline',
    name: { en: 'Olroth Bloodline', zh: '欧罗什血脉' },
    nameZhTw: '歐羅什血脈',
  },
  {
    id: 'bloodline_trialmaster',
    pobId: 4,
    pobName: 'Chaos Bloodline',
    startNodeId: 17297,
    group: 'bloodline',
    name: { en: 'Chaos Bloodline', zh: '混沌血脉' },
    nameZhTw: '混沌血脈',
  },
  {
    id: 'bloodline_delirious',
    pobId: 12,
    pobName: 'Delirious',
    startNodeId: 9939,
    group: 'bloodline',
    name: { en: 'Delirious Bloodline', zh: '亢奋血脉' },
    nameZhTw: '譫妄血脈',
  },
  {
    id: 'bloodline_breachlord',
    pobId: 13,
    pobName: 'Breachlord',
    startNodeId: 63630,
    group: 'bloodline',
    name: { en: 'Breachlord Bloodline', zh: '裂隙领主血脉' },
    nameZhTw: '裂痕領主血脈',
  },
  {
    id: 'bloodline_necromantic',
    pobId: 14,
    pobName: 'Necromantic',
    startNodeId: 8133,
    group: 'bloodline',
    name: { en: 'Necromantic Bloodline', zh: '死灵血脉' },
    nameZhTw: '死靈血脈',
  },
  {
    id: 'bloodline_brinerot',
    pobId: 15,
    pobName: 'Velka Bloodline',
    startNodeId: 7600,
    group: 'bloodline',
    name: { en: 'Velka Bloodline', zh: '维尔卡血脉' },
    nameZhTw: '維爾卡血脈',
  },
  {
    id: 'bloodline_abyssal',
    pobId: 16,
    pobName: 'Abyssal Bloodline',
    startNodeId: 35214,
    group: 'bloodline',
    name: { en: 'Abyssal Bloodline', zh: '深渊血脉' },
    nameZhTw: '深淵血脈',
  },
  // Legacy Wildwood Secondary Ascendancies (IDs 1–3)
  {
    id: 'bloodline_warden',
    pobId: 1,
    pobName: 'Warden of the Maji',
    startNodeId: 9414,
    group: 'wildwood',
    name: { en: 'Warden of the Maji', zh: '众神守望者' },
    nameZhTw: '眾神守望者',
  },
  {
    id: 'bloodline_warlock',
    pobId: 2,
    pobName: 'Warlock of the Mists',
    startNodeId: 42328,
    group: 'wildwood',
    name: { en: 'Warlock of the Mists', zh: '迷雾术士' },
    nameZhTw: '迷霧術士',
  },
  {
    id: 'bloodline_primalist',
    pobId: 3,
    pobName: 'Wildwood Primalist',
    startNodeId: 10622,
    group: 'wildwood',
    name: { en: 'Wildwood Primalist', zh: '荒林原初者' },
    nameZhTw: '荒林原初者',
  },
];

const BLOODLINE_BY_ID = new Map<string, BloodlineAscendancyDef>();
const BLOODLINE_BY_POB_ID = new Map<number, BloodlineAscendancyDef>();
const BLOODLINE_ALIAS_LOOKUP = new Map<string, BloodlineAscendancyDef>();

for (const def of POE1_BLOODLINE_ASCENDANCIES) {
  BLOODLINE_BY_ID.set(def.id.toLowerCase(), def);
  BLOODLINE_BY_POB_ID.set(def.pobId, def);
  const aliases = [
    def.id,
    def.id.replace(/^bloodline_/, ''),
    def.pobName,
    def.name.en,
    def.name.zh,
    def.nameZhTw,
  ];
  for (const alias of aliases) {
    BLOODLINE_ALIAS_LOOKUP.set(alias.toLowerCase().trim(), def);
  }
}

export function isBloodlineAscendancyId(id?: string): boolean {
  if (!id) return false;
  const key = id.toLowerCase().trim();
  return key.startsWith('bloodline_') || BLOODLINE_BY_ID.has(key);
}

export function getBloodlineById(id?: string): BloodlineAscendancyDef | undefined {
  if (!id) return undefined;
  return BLOODLINE_BY_ID.get(id.toLowerCase().trim());
}

export function getBloodlineByPobId(pobId?: number): BloodlineAscendancyDef | undefined {
  if (pobId === undefined || !Number.isFinite(pobId) || pobId <= 0) return undefined;
  return BLOODLINE_BY_POB_ID.get(Math.trunc(pobId));
}

export function resolveBloodlineAscendancyId(raw?: string | number | null): string {
  if (raw === undefined || raw === null) return '';
  if (typeof raw === 'number') {
    return getBloodlineByPobId(raw)?.id ?? '';
  }
  const trimmed = raw.trim();
  if (!trimmed || /^0|none|nil$/i.test(trimmed)) return '';
  if (/^\d+$/.test(trimmed)) {
    return getBloodlineByPobId(Number(trimmed))?.id ?? '';
  }
  return BLOODLINE_ALIAS_LOOKUP.get(trimmed.toLowerCase())?.id ?? '';
}

/**
 * Returns Bloodline / Secondary Ascendancies whose passive nodes actually exist
 * in the currently loaded passive tree (empty for PoE 2 or pre-Bloodline PoE 1 trees).
 */
export function getAvailableBloodlinesForTree(tree: PassiveTreeData): BloodlineAscendancyDef[] {
  if (tree.game !== 'poe1') return [];
  const presentKeys = new Set<string>();
  for (const node of Object.values(tree.nodes)) {
    if (node.ascendancyId && node.ascendancyId.toLowerCase().startsWith('bloodline_')) {
      presentKeys.add(node.ascendancyId.toLowerCase());
    }
  }
  if (presentKeys.size === 0) return [];
  return POE1_BLOODLINE_ASCENDANCIES.filter((def) => presentKeys.has(def.id));
}
