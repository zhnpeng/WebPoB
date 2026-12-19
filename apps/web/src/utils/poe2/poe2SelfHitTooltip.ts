import type { Locale } from '@webpob/core';

const DAMAGE_TYPE_LABELS: Record<string, { zh: string; zhTw: string }> = {
  Fire: { zh: '火焰', zhTw: '火焰' },
  Cold: { zh: '冰霜', zhTw: '冰冷' },
  Lightning: { zh: '闪电', zhTw: '閃電' },
  Chaos: { zh: '混沌', zhTw: '混沌' },
  Physical: { zh: '物理', zhTw: '物理' },
};

/** Localize PoE 2 self-hit breakdown lines for tooltips without leaking English labels in zh-CN / zh-TW. */
export function formatPoe2SelfHitTooltip(lines: readonly string[] | undefined, locale: Locale): string | undefined {
  if (!lines || lines.length === 0) return undefined;
  if (locale === 'en') return lines.join('\n');
  const isTw = locale === 'zh-TW';
  return lines
    .map((line) => {
      const header = line.match(/^([\d.]+)\s+Fire\s+×\s+([\d.]+)\s+Sacrificial Flames\s+=\s+([\d.]+)\s+Fire$/);
      if (header) {
        return isTw
          ? `${header[1]} 火焰 × ${header[2]} 層獻祭之焰 = ${header[3]} 火焰傷害`
          : `${header[1]} 火焰 × ${header[2]} 层献祭之焰 = ${header[3]} 火焰伤害`;
      }
      const step = line.match(
        /^([\d.]+)\s+(Physical|Lightning|Cold|Fire|Chaos)\s+×\s+\(1\s+−\s+(-?[\d.]+)%\)\s+×\s+\(1\s+−\s+(-?[\d.]+)%\)\s+×\s+([\d.]+)\s+=\s+([\d.]+)$/,
      );
      if (step) {
        const dt = DAMAGE_TYPE_LABELS[step[2]!]!;
        const typeLabel = isTw ? dt.zhTw : dt.zh;
        return `${step[1]} ${typeLabel} × (1 − ${step[3]}%) × (1 − ${step[4]}%) × ${step[5]} = ${step[6]}`;
      }
      const total = line.match(/^Total Sacrificial Flame damage taken per use\s+=\s+([\d.]+)$/);
      if (total) {
        return isTw
          ? `每次施放承受獻祭之焰自傷總計 = ${total[1]}`
          : `每次施放承受献祭之焰自伤总计 = ${total[1]}`;
      }
      return line;
    })
    .join('\n');
}
