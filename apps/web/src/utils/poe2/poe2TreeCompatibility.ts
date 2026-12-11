import type { Build, CharacterClassDef, Locale, PassiveTreeData } from '@webpob/core';
import { getAscendancyStartNodeId, getDataManifest } from '@webpob/data';
import { uiText } from '@webpob/i18n';

/** An unloaded latest tree must not let the last historical import become the new-build default. */
export function withPoe2DefaultTree(build: Build): Build {
  return build.game === 'poe2' ? { ...build, tree: { ...build.tree,
    treeVersion: getDataManifest()?.games?.poe2?.latestTreeVersion ?? '1_0',
  } } : build;
}

export function isPoe2CharacterCompatible(tree: PassiveTreeData, classId: string, ascendancyId?: string): boolean {
  return tree.classStartNodeIds[classId] !== undefined &&
    (!ascendancyId || getAscendancyStartNodeId(tree, ascendancyId) !== undefined);
}

/** Both responsive selectors and class-change defaults use the selected tree's real starts. */
export function getPoe2ClassesForTree(classes: CharacterClassDef[], tree: PassiveTreeData): CharacterClassDef[] {
  return classes.filter(c => tree.classStartNodeIds[c.id] !== undefined).map(c => ({
    ...c,
    ascendancies: c.ascendancies.filter(a => getAscendancyStartNodeId(tree, a.id) !== undefined),
  }));
}

export function poe2TreeCompatibilityError(locale: Locale): string {
  return uiText(locale,
    '此天赋树版本不支持当前职业或升华。请先选择兼容的职业和升华；当前构筑未更改。',
    'This passive tree version does not support the current class or ascendancy. Choose a compatible class and ascendancy first; your build has not changed.',
    '此天賦樹版本不支援目前職業或昇華。請先選擇相容的職業和昇華；目前構築未變更。');
}
