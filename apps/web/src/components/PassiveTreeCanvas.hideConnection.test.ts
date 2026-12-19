import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { hydrateCompactTree } from '@webpob/data';
import { isPassiveTreeConnectionVisible } from './PassiveTreeCanvas';

const tree = hydrateCompactTree(JSON.parse(readFileSync(
  new URL('../../public/data/poe2-tree-1_0.json', import.meta.url), 'utf8',
)));

describe('passive tree connector visibility', () => {
  it('suppresses either endpoint, including reversed and double-hidden connections', () => {
    const hidden = { isHideConnection: true };
    expect(isPassiveTreeConnectionVisible(hidden, {})).toBe(false);
    expect(isPassiveTreeConnectionVisible({}, hidden)).toBe(false);
    expect(isPassiveTreeConnectionVisible(hidden, hidden)).toBe(false);
    expect(isPassiveTreeConnectionVisible({}, { isHideConnection: false })).toBe(true);
  });

  it('hides only the seven mastery connectors while preserving their adjacency and ordinary hub edges', () => {
    const visible = (id: number) => {
      const node = tree.nodes[id]!;
      return node.adjacent.filter(other => isPassiveTreeConnectionVisible(node, tree.nodes[other]!));
    };
    expect(tree.nodes[50042]!.adjacent).toHaveLength(8);
    expect(visible(50042)).toEqual([34463]);
    expect(visible(8478)).toEqual([]);
    expect(visible(62386)).toEqual(tree.nodes[62386]!.adjacent);
    expect(visible(36365)).toContain(58574);
    expect(visible(635)).toContain(2349);
    expect(visible(635)).toContain(65349);
  });
});
