import { useState } from 'react';
import { BookOpen, ClipboardPaste, Compass, Copy, FolderOpen, Hammer, Redo2, Save, Sparkles, Undo2 } from 'lucide-react';
import type { Locale } from '@webpob/core';
import { POE2_CRAFT_FORMULA_RECIPES } from '@webpob/craft';
import { t, uiText } from '@webpob/i18n';

interface Props {
  locale: Locale;
  dpsDeltaPct?: number;
  canUndo: boolean;
  canRedo: boolean;
  saveOpen: boolean;
  savedCount: number;
  onUndo(): void;
  onRedo(): void;
  onRoute(): void;
  onBook(): void;
  onSave(): void;
  onPlans(): void;
  onGuide(): void;
  onPaste(): void;
  onCopy(): void;
  onImport(code: string): void;
}

export function CraftWorkbenchHeader({
  locale, dpsDeltaPct, canUndo, canRedo, saveOpen, savedCount, onUndo, onRedo,
  onRoute, onBook, onSave, onPlans, onGuide, onPaste, onCopy, onImport,
}: Props) {
  const [more, setMore] = useState(false);
  const [code, setCode] = useState('');
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap items-center gap-2 min-w-0">
        <Hammer className="w-4 h-4 text-amber-400 shrink-0" />
        <h2 className="text-sm font-bold text-amber-200 truncate">
          {uiText(locale, '流放之路 2 模拟做装台', 'PoE 2 Crafting Simulator', '流亡黯道 2 模擬做裝台')}
        </h2>
        <span
          data-testid="craft-experimental-badge"
          className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-500/20 border border-amber-400/50 text-amber-200 shrink-0"
        >
          {t(locale, 'craft.experimentalBadge')}
        </span>
        <span className="inline-block px-1.5 py-0.5 rounded text-[10px] bg-amber-500/15 border border-amber-500/35 text-amber-300">
          {uiText(locale, '实时 DPS', 'Live DPS', '即時 DPS')} {dpsDeltaPct == null ? '—' : `${dpsDeltaPct > 0 ? '+' : ''}${dpsDeltaPct.toFixed(1)}%`}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-1">
        <button
          type="button"
          aria-label={uiText(locale, '上一步', 'Undo', '上一步')}
          onClick={onUndo}
          disabled={!canUndo}
          className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs bg-[#151a28] hover:bg-[#1c2336] disabled:opacity-40 border border-[#2a3147] text-zinc-200 cursor-pointer disabled:cursor-not-allowed"
          title={uiText(locale, '撤销做装步骤', 'Undo crafting step', '復原做裝步驟') + ' (Ctrl+Z / ⌘Z)'}
        >
          <Undo2 className="w-3.5 h-3.5" />
          <span className="hidden 2xl:inline">{uiText(locale, '上一步', 'Undo', '上一步')}</span>
        </button>
        <button
          type="button"
          aria-label={uiText(locale, '下一步', 'Redo', '下一步')}
          onClick={onRedo}
          disabled={!canRedo}
          className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs bg-[#151a28] hover:bg-[#1c2336] disabled:opacity-40 border border-[#2a3147] text-zinc-200 cursor-pointer disabled:cursor-not-allowed"
          title={uiText(locale, '重做做装步骤', 'Redo crafting step', '重做做裝步驟') + ' (Ctrl+Y / ⇧⌘Z)'}
        >
          <Redo2 className="w-3.5 h-3.5" />
          <span className="hidden 2xl:inline">{uiText(locale, '下一步', 'Redo', '下一步')}</span>
        </button>
        <button
          type="button"
          data-testid="craft-paste-open-btn"
          onClick={onPaste} title="Ctrl+V / ⌘V"
          className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/40 text-sky-200 cursor-pointer"
        >
          <ClipboardPaste className="w-3.5 h-3.5" />
          <span>{uiText(locale, '粘贴导入', 'Paste Item', '貼上匯入')}</span>
        </button>
        <button
          type="button"
          data-testid="craft-route-open-btn"
          onClick={onRoute}
          className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-bold bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/55 text-emerald-200 cursor-pointer"
          title={uiText(locale, '勾选目标词缀或粘贴市集成品，自动推导最优做装路线与期望造价', 'Select target affixes or paste an item to solve the optimal crafting route & cost', '勾選目標詞綴或貼上市集成品，自動推導最優做裝路線與期望造價')}
        >
          <Compass className="w-3.5 h-3.5" />
          <span>{uiText(locale, '智能做装路线', 'Optimal Route', '智慧做裝路線')}</span>
        </button>
        <button
          type="button"
          data-testid="craft-formula-book-btn"
          onClick={onBook}
          className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-bold bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/55 text-amber-200 cursor-pointer"
          title={uiText(locale, `按部位、职业流派与预算筛选 ${POE2_CRAFT_FORMULA_RECIPES.length} 套 1.0 实战公式化做装宝典，一键载入底材或导入智能路线`, `Browse ${POE2_CRAFT_FORMULA_RECIPES.length} PoE 2 1.0 formula guides by slot, build archetype & budget`, `依部位、職業流派與預算篩選 ${POE2_CRAFT_FORMULA_RECIPES.length} 套 1.0 實戰公式化做裝寶典，一鍵載入基底或匯入智慧路線`)}
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>{uiText(locale, '做装宝典', 'Formula Book', '做裝寶典')}</span>
        </button>
        <button type="button" data-testid="craft-save-plan-btn" aria-expanded={saveOpen}
          onClick={onSave}
          className="inline-flex items-center gap-1 rounded border border-sky-400/50 bg-sky-500/15 px-2 py-1 text-xs font-semibold text-sky-200 hover:bg-sky-500/25">
          <Save size={14} />{uiText(locale, '保存做装方案', 'Save Plan', '儲存做裝方案')}
        </button>
        <div className="flex items-center gap-1.5 border-l border-white/15 pl-1.5">
          <button
            type="button"
            data-testid="craft-guide-open-btn"
            onClick={onGuide}
            className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-semibold bg-purple-500/15 hover:bg-purple-500/25 border border-purple-400/45 text-purple-200 cursor-pointer"
            title={uiText(locale, '打开全部通货与预兆效果速查百科', 'Open full Currencies & Omens reference guide', '開啟全部通貨與預兆效果速查百科')}
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>{uiText(locale, '百科', 'Guide', '百科')}</span>
          </button>
          <button type="button" aria-expanded={more} onClick={() => setMore(!more)}
            className="rounded border border-white/15 px-2 py-1 text-xs text-zinc-200 hover:bg-white/10">
            {uiText(locale, '更多', 'More', '更多')} {more ? '▴' : '▾'}
          </button>
        </div>
      </div>
      {more && <div className="flex w-full min-w-0 flex-wrap items-center gap-1.5 border-t border-white/10 pt-2">
        <button type="button" data-testid="craft-my-plans-btn"
          onClick={onPlans}
          className="inline-flex items-center gap-1 rounded border border-sky-400/40 bg-sky-500/10 px-2 py-1 text-xs font-semibold text-sky-200 hover:bg-sky-500/20">
          <FolderOpen size={14} />{uiText(locale, '我的方案', 'My Plans', '我的方案')}
          {savedCount > 0 && <span data-testid="craft-my-plans-count" className="rounded-full bg-sky-400/20 px-1.5 tabular-nums">{savedCount}</span>}
        </button>
        <button
          type="button"
          onClick={onCopy}
          className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs bg-[#151a28] hover:bg-[#1c2336] border border-[#2a3147] text-zinc-200 cursor-pointer"
        >
          <Copy className="w-3.5 h-3.5" />
          <span>{uiText(locale, '复制文本', 'Copy Text', '複製文字')}</span>
        </button>
        <form className="flex min-w-0 max-w-full flex-1 basis-64 gap-1" onSubmit={event => {
          event.preventDefault();
          onImport(code.trim());
        }}>
          <input className="pob-input min-w-0 flex-1 rounded px-2 text-xs" value={code}
            onChange={event => setCode(event.target.value)}
            placeholder={uiText(locale, '方案分享码', 'Plan share code', '方案分享碼')} />
          <button disabled={!code.trim()} className="rounded border border-sky-400/40 px-2 py-1 text-xs text-sky-200 disabled:opacity-50">
            {uiText(locale, '导入分享码', 'Import Share Code', '匯入分享碼')}
          </button>
        </form>
      </div>}
    </div>
  );
}
