import { useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Columns2,
  Eye,
  Highlighter,
  ListChecks,
  Pencil,
  ScrollText,
  Sparkles,
} from 'lucide-react';
import type { Build, GameId, Locale } from '@webpob/core';
import { getClassesForGame } from '@webpob/data';
import { localizeText, t, uiText } from '@webpob/i18n';
import { useWebPobStore } from '../store/useWebPobStore';
import { formatDefaultBuildName } from '../utils/buildDisplayLabels';

export function notesClassLabel(build: Pick<Build, 'game' | 'classId' | 'ascendancyId'>, locale: Locale): string {
  const base = getClassesForGame(build.game).find(c => c.id === build.classId);
  if (!base) return uiText(locale, '未知职业', 'Unknown Class', '未知職業');
  const asc = base.ascendancies.find(a => a.id === build.ascendancyId && !/^none$/i.test(a.id));
  const name = localizeText(base.name, locale);
  return asc ? `${name} / ${localizeText(asc.name, locale)}` : name;
}

export function levelingTemplate(game: GameId, locale: Locale): string {
  const line = (cn: string, en: string, tw: string) => uiText(locale, cn, en, tw);
  const routes = game === 'poe2' ? [
    line('奥格姆村 → 奥格姆庄园', 'Ogham Village → Ogham Manor', '奧格姆村 → 奧格姆莊園'),
    line('阿杜拉车队 → 无畏号', 'Ardura Caravan → The Dreadnought', '阿杜拉商隊 → 無畏號'),
    line('丛林遗迹 → 乌扎尔 → 黑室', 'Jungle Ruins → Utzaal → The Black Chambers', '叢林遺跡 → 烏札爾 → 黑室'),
    line('国王港 → 探索卡鲁群岛', 'Kingsmarch → Explore the Karui islands', '王者之都 → 探索卡魯群島'),
  ] : [
    line('暮光海滩 → 海岸 → 炙热盐沼', 'The Twilight Strand → The Coast → The Mud Flats', '暮光海灘 → 海岸 → 炙熱鹽沼'),
    line('森林营地 → 瓦尔废墟 → 古金字塔', 'The Forest Encampment → The Vaal Ruins → The Ancient Pyramid', '森林營地 → 瓦爾廢墟 → 古金字塔'),
    line('萨恩营地 → 月影神殿 → 神权之塔', 'The Sarn Encampment → The Lunaris Temple → The Sceptre of God', '薩恩營地 → 月影神殿 → 神權之塔'),
    line('统治者之殿 → 矿坑 → 水晶矿脉', 'Highgate → The Mines → The Crystal Veins', '統治者之殿 → 礦坑 → 水晶礦脈'),
    line('奴役监牢 → 奥瑞亚广场 → 大教堂屋顶', 'The Slave Pens → Oriath Square → The Cathedral Rooftop', '奴役監牢 → 奧瑞亞廣場 → 大教堂屋頂'),
    line('海岸 → 卡鲁堡垒 → 灯塔', 'The Coast → The Karui Fortress → The Beacon', '海岸 → 卡魯堡壘 → 燈塔'),
    line('十字路口 → 瓦尔城 → 腐朽寺庙', 'The Crossroads → The Vaal City → The Temple of Decay', '十字路口 → 瓦爾城 → 腐朽寺廟'),
    line('萨恩营地 → 日耀与月影神殿 → 海港大桥', 'The Sarn Encampment → Solaris and Lunaris Temples → The Harbour Bridge', '薩恩營地 → 日耀與月影神殿 → 海港大橋'),
    line('赤红通道 → 采石场 → 兽腹', 'The Blood Aqueduct → The Quarry → The Belly of the Beast', '赤紅通道 → 採石場 → 獸腹'),
    line('奥瑞亚码头 → 广场 → 饲槽', 'The Oriath Docks → The Ravaged Square → The Feeding Trough', '奧瑞亞碼頭 → 廣場 → 飼槽'),
  ];
  const lines = [line('## 开荒路线模板', '## Leveling Checklist', '## 開荒路線範本')];
  routes.forEach((route, index) => {
    const chapter = `第${'一二三四五六七八九十'[index]}章`;
    lines.push(`- ^3${line(chapter, `Act ${index + 1}`, chapter)}^7 · ${route}`);
    if (game === 'poe1' && (index === 4 || index === 9)) {
      lines.push(line('  - 本章结束后所有抗性 -30%，检查装备。', '  - Check gear after the -30% penalty to all resistances at the end of this act.', '  - 本章結束後所有抗性 -30%，檢查裝備。'));
    }
  });
  if (game === 'poe2') {
    lines.push(
      line('- ^3间章^7 · 完成各段任务', '- ^3Interlude^7 · Complete each quest chain', '- ^3幕間章節^7 · 完成各段任務'),
      line('- 升华试炼 · 丝克玛试炼 / 混沌试炼', '- Ascendancy · Trials of the Sekhemas / Trials of Chaos', '- 昇華試煉 · 絲克瑪試煉 / 混沌試煉'),
      line('- 终局元素抗性惩罚为 -60%，计入每种元素 +10% 的任务奖励后为 -50%。', '- Endgame elemental resistance penalty is -60%, or -50% with the +10% quest reward for each element.', '- 終局元素抗性懲罰為 -60%，計入每種元素 +10% 的任務獎勵後為 -50%。'),
      line('## 终局异界图鉴 · 使用地图石探索', '## Endgame Atlas · Explore with Waystones', '## 終局輿圖 · 使用換界石探索'),
    );
  } else {
    lines.push(
      line('- 四大升华迷宫 · 普通 / 残酷 / 无情 / 永恒', '- Four Labyrinths · Normal / Cruel / Merciless / Eternal', '- 四大昇華迷宮 · 普通 / 殘酷 / 無情 / 永恆'),
      line('## 终局异界图鉴 · 白图 → 黄图 → 红图', '## Endgame Atlas · White → Yellow → Red maps', '## 終局輿圖 · 白圖 → 黃圖 → 紅圖'),
    );
  }
  return lines.join('\n');
}

type NotesMode = 'edit' | 'preview' | 'split';

const POB_COLOR_SHORTCUTS: Record<string, string> = {
  '0': '#000000',
  '1': '#e63946',
  '2': '#4ade80',
  '3': '#60a5fa',
  '4': '#fbbf24',
  '5': '#22d3ee',
  '6': '#e879f9',
  '7': '#f4f4f5',
  '8': '#9ca3af',
  '9': '#a78bfa',
};

const GOLD_COLOR_SNIPPET = '^xF59E0B';

interface Segment {
  text: string;
  color?: string;
  bold?: boolean;
}

/**
 * Parses one line of PoB-flavoured notes into styled segments.
 * Supports `^xRRGGBB`, `^0`..`^9` shortcuts and a trailing `^7` reset.
 * Everything is emitted as plain React text — no raw HTML — so it is XSS-safe.
 */
function parsePobSegments(line: string, defaultColor?: string): Segment[] {
  const segments: Segment[] = [];
  let color = defaultColor;
  let bold = false;
  let buffer = '';
  const flush = () => {
    if (buffer.length > 0) {
      segments.push({ text: buffer, color, bold });
      buffer = '';
    }
  };

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (ch !== '^') {
      buffer += ch;
      continue;
    }
    const hexMatch = /^x([0-9a-fA-F]{6})/.exec(line.slice(i + 1));
    if (hexMatch) {
      flush();
      color = `#${hexMatch[1]!.toUpperCase()}`;
      i += 1 + 6;
      continue;
    }
    if (line[i + 1] === 'x') {
      flush();
      color = defaultColor;
      i += 1;
      continue;
    }
    const digit = line[i + 1];
    if (digit && POB_COLOR_SHORTCUTS[digit]) {
      flush();
      color = POB_COLOR_SHORTCUTS[digit];
      i += 1;
      continue;
    }
    if (line[i + 1] === '^') {
      flush();
      bold = !bold;
      i += 1;
      continue;
    }
    buffer += ch;
  }
  flush();
  return segments.length > 0 ? segments : [{ text: '', color, bold }];
}

function RenderLine({ line, keyPrefix }: { line: string; keyPrefix: string }) {
  const headingMatch = /^(#{1,3})\s+(.*)$/.exec(line);
  if (headingMatch) {
    const level = headingMatch[1]!.length;
    const text = headingMatch[2]!;
    const sizeClass =
      level === 1 ? 'text-lg' : level === 2 ? 'text-base' : 'text-sm';
    return (
      <div
        style={{ fontFamily: 'var(--font-display)' }}
        className={`${sizeClass} font-semibold text-[var(--lit)] mt-2.5 mb-1`}
      >
        {parsePobSegments(text).map((seg, i) => (
          <span key={`${keyPrefix}-h-${i}`} style={seg.color ? { color: seg.color } : undefined}>
            {seg.text}
          </span>
        ))}
      </div>
    );
  }

  const bulletMatch = /^\s*-\s+(.*)$/.exec(line);
  if (bulletMatch) {
    return (
      <div className="flex gap-2 items-start text-sm text-zinc-200 leading-relaxed">
        <span className="text-[var(--pob-gold)] select-none">•</span>
        <span className="flex-1">
          {parsePobSegments(bulletMatch[1]!).map((seg, i) => (
            <span
              key={`${keyPrefix}-b-${i}`}
              style={seg.color ? { color: seg.color } : undefined}
              className={seg.bold ? 'font-semibold' : undefined}
            >
              {seg.text}
            </span>
          ))}
        </span>
      </div>
    );
  }

  return (
    <div className="text-sm leading-relaxed text-zinc-200 min-h-[1.1rem]">
      {parsePobSegments(line).map((seg, i) => (
        <span
          key={`${keyPrefix}-p-${i}`}
          style={seg.color ? { color: seg.color } : undefined}
          className={seg.bold ? 'font-semibold' : undefined}
        >
          {seg.text}
        </span>
      ))}
    </div>
  );
}

function NotesPreview({ text }: { text: string }) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  return (
    <div className="space-y-0.5">
      {lines.map((line, idx) => (
        <RenderLine key={`line-${idx}`} line={line} keyPrefix={`l${idx}`} />
      ))}
    </div>
  );
}

export function NotesTab() {
  const { locale, build, calc, setBuildMeta } = useWebPobStore();
  const [mode, setMode] = useState<NotesMode>('split');
  const [insertedToast, setInsertedToast] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const appendNotes = (block: string) => {
    const current = build.notes;
    const trimmed = current.replace(/\s+$/, '');
    const next = trimmed.length > 0 ? `${trimmed}\n\n${block}` : block;
    setBuildMeta({ notes: next });
    const toast = uiText(locale, '已插入到笔记末尾', 'Appended to notes', '已插入到筆記末尾');
    setInsertedToast(toast);
    setTimeout(() => setInsertedToast(null), 1600);
  };

  const buildSummaryBlock = useMemo(() => {
    const dps = Math.round(calc.offence.fullDps ?? calc.offence.totalDps);
    const ehp = calc.defence.effectiveHitPool;
    const res = `${calc.defence.fireResist}/${calc.defence.coldResist}/${calc.defence.lightningResist}/${calc.defence.chaosResist}`;
    const displayClassName = notesClassLabel(build, locale);
    const displayBuildName = formatDefaultBuildName(build.name, displayClassName, build.game, locale);
    const title = uiText(locale, '## 当前 BD 概要', '## Current Build Summary', '## 目前 BD 概要');
    const lines = [
      title,
      `^4${displayBuildName}^7 · ${displayClassName} · Lv.${build.level}`,
      `- ^2${uiText(locale, '总 DPS', 'Total DPS', '總 DPS')}^7: ${dps.toLocaleString()}`,
      `- ^1${uiText(locale, '生命', 'Life', '生命')}^7: ${calc.defence.life.toLocaleString()}`,
      `- ^3${uiText(locale, '能量护盾', 'Energy Shield', '能量護盾')}^7: ${calc.defence.energyShield.toLocaleString()}`,
      `- ^5${uiText(locale, '有效生命池', 'Effective Hit Pool (EHP)', '有效生命池')}^7: ${ehp.toLocaleString()}`,
      `- ^6${uiText(locale, '抗性 (火/冰/电/混)', 'Resistances (F/C/L/Chaos)', '抗性 (火/冰/電/混)')}^7: ${res}%`,
      `- ^8${uiText(locale, '生成时间', 'Generated', '生成時間')}^7: ${new Date().toLocaleString(locale)}`,
    ];
    return lines.join('\n');
  }, [build.game, build.name, build.classId, build.ascendancyId, build.level, calc, locale]);

  const insertBuildSummary = () => appendNotes(buildSummaryBlock);
  const insertLevelingTemplate = () => appendNotes(levelingTemplate(build.game, locale));
  const insertGoldSnippet = () => {
    const block = uiText(
      locale,
      `${GOLD_COLOR_SNIPPET}高亮提示^7: ${GOLD_COLOR_SNIPPET}在此写入重点^7`,
      `${GOLD_COLOR_SNIPPET}Highlight^7: ${GOLD_COLOR_SNIPPET}write your key takeaway here^7`,
      `${GOLD_COLOR_SNIPPET}重點提示^7: ${GOLD_COLOR_SNIPPET}在此寫入重點^7`,
    );
    appendNotes(block);
    const el = textareaRef.current;
    if (el) {
      el.focus();
    }
  };

  const modeButtons: Array<{ id: NotesMode; labelZh: string; labelEn: string; labelZhTw: string; icon: typeof Pencil }> = [
    { id: 'edit', labelZh: '编辑', labelEn: 'Edit', labelZhTw: '編輯', icon: Pencil },
    { id: 'preview', labelZh: '预览', labelEn: 'Preview', labelZhTw: '預覽', icon: Eye },
    { id: 'split', labelZh: '分屏', labelEn: 'Split', labelZhTw: '分割', icon: Columns2 },
  ];

  const editor = (
    <textarea
      ref={textareaRef}
      value={build.notes}
      onChange={(e) => setBuildMeta({ notes: e.target.value })}
      placeholder={t(locale, 'notes.placeholder')}
      spellCheck={false}
      className="pob-input pob-notes-editor flex-1 w-full rounded-xl resize-none min-h-[260px]"
    />
  );

  const preview = (
    <div className="pob-notes-preview flex-1 w-full p-4 overflow-y-auto min-h-[260px]">
      {build.notes.trim().length > 0 ? (
        <NotesPreview text={build.notes} />
      ) : (
        <div className="text-sm text-zinc-500 italic">
          {uiText(
            locale,
            '预览为空，先在左侧输入内容或插入模板。',
            'Preview is empty. Type on the left or insert a template.',
            '預覽為空，先在左側輸入內容或插入範本。',
          )}
        </div>
      )}
    </div>
  );

  return (
    <div className="h-full flex flex-col p-5 gap-3 max-w-6xl">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <h2 style={{ fontFamily: 'var(--font-display)' }} className="text-lg font-semibold text-[var(--lit)]">
          {t(locale, 'notes.title')}
        </h2>
        <div className="pob-games flex items-center gap-0.5 p-0.5">
          {modeButtons.map(({ id, labelZh, labelEn, labelZhTw, icon: Icon }) => (
            <button
              key={id}
              type="button"
              aria-pressed={mode === id}
              onClick={() => setMode(id)}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold cursor-pointer transition ${
                mode === id
                  ? 'text-[var(--lit)]'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {uiText(locale, labelZh, labelEn, labelZhTw)}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={insertBuildSummary}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-semibold bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200 border border-emerald-500/40 cursor-pointer"
        >
          <Sparkles className="w-3.5 h-3.5" />
          {uiText(locale, '插入当前 BD 概要', 'Insert Build Summary', '插入目前 BD 概要')}
        </button>
        <button
          type="button"
          onClick={insertLevelingTemplate}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-semibold bg-sky-500/15 hover:bg-sky-500/25 text-sky-200 border border-sky-500/40 cursor-pointer"
        >
          <ListChecks className="w-3.5 h-3.5" />
          {uiText(locale, '插入开荒路线模板', 'Insert Leveling Template', '插入開荒路線範本')}
        </button>
        <button
          type="button"
          onClick={insertGoldSnippet}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-semibold bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 border border-amber-500/40 cursor-pointer"
        >
          <Highlighter className="w-3.5 h-3.5" />
          {uiText(
            locale,
            `插入高亮色标 (${GOLD_COLOR_SNIPPET})`,
            `Insert Highlight (${GOLD_COLOR_SNIPPET})`,
            `插入重點色碼 (${GOLD_COLOR_SNIPPET})`,
          )}
        </button>
        {insertedToast && (
          <span className="text-[11px] text-emerald-400 flex items-center gap-1">
            <BookOpen className="w-3.5 h-3.5" />
            {insertedToast}
          </span>
        )}
      </div>

      <div className="flex-1 flex gap-3 min-h-0">
        {mode === 'edit' && (
          <div className="flex-1 flex flex-col min-h-0">{editor}</div>
        )}
        {mode === 'preview' && (
          <div className="flex-1 flex flex-col min-h-0">{preview}</div>
        )}
        {mode === 'split' && (
          <>
            <div className="flex-1 flex flex-col min-h-0">{editor}</div>
            <div className="flex-1 flex flex-col min-h-0">{preview}</div>
          </>
        )}
      </div>

      <div className="text-[10px] text-zinc-500 flex items-center gap-1.5 flex-wrap">
        <ScrollText className="w-3 h-3" />
        {uiText(
          locale,
          '支持 PoB 颜色代码：^xRRGGBB 十六进制，^0 黑 ^1 红 ^2 绿 ^3 蓝 ^4 黄 ^5 青 ^6 品红 ^7 白/重置 ^8 灰 ^9 紫；另支持 # 标题与 - 列表，全部安全渲染为纯文本。',
          'PoB colour codes supported: ^xRRGGBB hex, ^0 black ^1 red ^2 green ^3 blue ^4 yellow ^5 cyan ^6 magenta ^7 white/reset ^8 gray ^9 violet; # headings and - bullets render as safe plain text.',
          '支援 PoB 顏色代碼：^xRRGGBB 十六進位，^0 黑 ^1 紅 ^2 綠 ^3 藍 ^4 黃 ^5 青 ^6 品紅 ^7 白/重置 ^8 灰 ^9 紫；另支援 # 標題與 - 清單，全部安全渲染為純文字。',
        )}
      </div>
    </div>
  );
}
