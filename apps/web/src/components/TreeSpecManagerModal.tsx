import { useEffect, useRef, useState } from 'react';
import type { TreeSpec } from '@webpob/core';
import { uiText } from '@webpob/i18n';
import { useWebPobStore } from '../store/useWebPobStore';
import { formatTreeSpecTitle } from '../utils/buildDisplayLabels';

export function TreeSpecManagerModal({
  onClose,
  onCompare,
  beforeStructureChange,
}: {
  onClose: () => void;
  onCompare: (index: number) => void;
  beforeStructureChange: () => void;
}) {
  const {
    build,
    locale,
    switchTreeSpec,
    addTreeSpec,
    renameTreeSpec,
    reorderTreeSpecs,
    deleteTreeSpec,
  } = useWebPobStore();
  const specs: TreeSpec[] = build.treeSpecs?.length ? build.treeSpecs : [build.tree];
  const active = build.activeTreeSpecIndex ?? 0;
  const [editing, setEditing] = useState<number | null>(null);
  const [title, setTitle] = useState('');
  const dialog = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialog.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
      if (e.key === 'Tab') {
        const controls = dialog.current?.querySelectorAll<HTMLElement>(
          'button:not(:disabled), input, [tabindex="0"]',
        );
        if (!controls?.length) return;
        const first = controls[0],
          last = controls[controls.length - 1];
        if (
          e.shiftKey &&
          (document.activeElement === first || document.activeElement === dialog.current)
        ) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('keydown', key, true);
      previous?.focus();
    };
  }, [onClose]);
  const text = (zh: string, en: string, tw: string) => uiText(locale, zh, en, tw);
  const nextTitle = text(`方案 ${specs.length + 1}`, `Spec ${specs.length + 1}`, `方案 ${specs.length + 1}`);
  const button =
    'rounded border border-zinc-700 px-2 py-1 text-xs hover:bg-zinc-800 disabled:opacity-30';
  const save = () => {
    if (editing !== null) renameTreeSpec(editing, title);
    setEditing(null);
  };
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3"
      onClick={onClose}
    >
      <div
        ref={dialog}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tree-spec-manager-title"
        data-testid="tree-spec-manager-modal"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg max-h-[85dvh] overflow-y-auto rounded-xl border border-zinc-700 bg-[#0e121c] p-4 text-zinc-200 shadow-2xl"
      >
        <div className="flex items-center justify-between gap-2 mb-4">
          <h2 id="tree-spec-manager-title" className="font-semibold">
            {text('管理天赋方案', 'Manage Tree Specs', '管理天賦方案')}
          </h2>
          <button className={button} onClick={onClose} aria-label={text('关闭', 'Close', '關閉')}>
            ×
          </button>
        </div>
        <div className="flex flex-wrap gap-2 mb-4">
          <button
            data-testid="tree-spec-clone-btn"
            className={button}
            onClick={() => {
              beforeStructureChange();
              addTreeSpec(nextTitle, true);
            }}
          >
            {text('复制当前方案', 'Clone Current', '複製目前方案')}
          </button>
          <button
            data-testid="tree-spec-new-blank-btn"
            className={button}
            onClick={() => {
              beforeStructureChange();
              addTreeSpec(nextTitle, false);
            }}
          >
            {text('新建空白盘', 'New Blank Tree', '新建空白盤')}
          </button>
        </div>
        <div className="space-y-2">
          {specs.map((spec, index) => (
            <div key={index} className="min-w-0 rounded border border-zinc-800 p-2">
              <div className="flex min-w-0 items-center gap-2 mb-2">
                {editing === index ? (
                  <form
                    className="flex min-w-0 flex-1 gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      save();
                    }}
                  >
                    <input
                      autoFocus
                      data-testid="tree-spec-rename-input"
                      aria-label={text('方案名称', 'Spec title', '方案名稱')}
                      maxLength={40}
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      className="pob-input min-w-0 w-full rounded px-2"
                    />
                    <button className={button} type="submit">
                      {text('保存', 'Save', '儲存')}
                    </button>
                  </form>
                ) : (
                  <button
                    className="min-w-0 flex-1 text-left truncate text-sm"
                    title={formatTreeSpecTitle(spec.title, locale)}
                    onClick={() => switchTreeSpec(index)}
                  >
                    {index === active ? '● ' : ''}
                    {formatTreeSpecTitle(spec.title, locale)}
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  className={button}
                  disabled={active === index}
                  onClick={() => switchTreeSpec(index)}
                >
                  {text('切换', 'Switch', '切換')}
                </button>
                <button
                  data-testid="tree-spec-rename-btn"
                  className={button}
                  onClick={() => {
                    setEditing(index);
                    setTitle(typeof spec.title === 'string' ? spec.title : '');
                  }}
                >
                  {text('重命名', 'Rename', '重新命名')}
                </button>
                <button
                  className={button}
                  disabled={index === 0}
                  aria-label={text('上移', 'Move Up', '上移')}
                  onClick={() => {
                    beforeStructureChange();
                    setEditing(null);
                    reorderTreeSpecs(index, index - 1);
                  }}
                >
                  ↑
                </button>
                <button
                  className={button}
                  disabled={index === specs.length - 1}
                  aria-label={text('下移', 'Move Down', '下移')}
                  onClick={() => {
                    beforeStructureChange();
                    setEditing(null);
                    reorderTreeSpecs(index, index + 1);
                  }}
                >
                  ↓
                </button>
                <button
                  data-testid="tree-spec-set-compare-btn"
                  className={button}
                  disabled={active === index}
                  onClick={() => {
                    onCompare(index);
                    onClose();
                  }}
                >
                  {text('设为对比基准', 'Set Compare Baseline', '設為對比基準')}
                </button>
                <button
                  data-testid="tree-spec-delete-btn"
                  className={button}
                  disabled={specs.length === 1}
                  onClick={() => {
                    beforeStructureChange();
                    setEditing(null);
                    deleteTreeSpec(index);
                  }}
                >
                  {text('删除', 'Delete', '刪除')}
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
