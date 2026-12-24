import type { GameId, Locale, PassiveNode } from '@webpob/core';
import { uiText } from '@webpob/i18n';

export function Poe2QuestFlagWarning({ game, node, locale }: {
  game: GameId;
  node: PassiveNode;
  locale: Locale;
}) {
  if (game !== 'poe2' || !node.isQuestFlagNode) return null;
  return (
    <div data-testid="poe2-quest-flag-warning"
      className="mb-1.5 min-w-0 max-w-full rounded border border-amber-400/40 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-200 [overflow-wrap:anywhere]">
      {uiText(locale,
        '此节点为任务标记天赋，在游戏内可能具有特殊配置条件。',
        'This node is a quest flag node and may have special allocation requirements in game.',
        '此節點為任務標記天賦，在遊戲內可能具有特殊配置條件。',
      )}
    </div>
  );
}
