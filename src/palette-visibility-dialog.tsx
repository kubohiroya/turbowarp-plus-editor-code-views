import {createPlusDialog, dialogAction} from '@kubohiroya/turbowarp-plus-editor-windows';
import type {ReplaceablePaletteGroup} from './palette-category-visibility.ts';

const standardNames = {
    en: {motion: 'Motion', looks: 'Looks', sound: 'Sound', events: 'Events', control: 'Control', sensing: 'Sensing',
        operators: 'Operators', variables: 'Variables', lists: 'Lists', myBlocks: 'My Blocks'},
    ja: {motion: '動き', looks: '見た目', sound: '音', events: 'イベント', control: '制御', sensing: '調べる',
        operators: '演算', variables: '変数', lists: 'リスト', myBlocks: 'ブロック定義'}
};
const isJapanese = (locale?: string) => /^ja(?:-|$)/i.test(locale ?? '');

/** Asks whether to hide the standard groups an enabled extension offers to replace. */
export function openPaletteReplacementDialog(document: Document, {locale, layoutName, extensions, groups, onHide, onClose}: {
    locale?: string;
    /** The palette layout the groups are removed from. */
    layoutName: string;
    extensions: readonly string[];
    groups: readonly ReplaceablePaletteGroup[];
    onHide(): void;
    onClose(): void;
}): () => void {
    const ja = isJapanese(locale);
    const language = ja ? 'ja' : 'en';
    const names = standardNames[language];
    const groupNames = groups.map(group => names[group]).join(ja ? '・' : ' and ');
    const extensionNames = extensions.join(ja ? '、' : ', ');
    const title = ja ? `標準の${groupNames}を隠しますか？` : `Hide standard blocks for ${groupNames}?`;
    const detail = ja ? `${extensionNames} が代替を提供します。表示中のパレット「${layoutName}」から外します。` :
        `${extensionNames} offers an alternative. They are removed from the shown palette “${layoutName}”.`;
    let open = true;
    const close = () => {
        if (!open) return;
        open = false;
        frame.close();
        frame.dialog.remove();
        onClose();
    };
    const frame = createPlusDialog(document, {
        title, closeLabel: ja ? '閉じる' : 'Close', size: 'small',
        className: 'tw-palette-replacement-dialog', onRequestClose: close
    });
    const message = document.createElement('p');
    message.className = 'tw-plus-dialog__message';
    message.textContent = detail;
    const keep = dialogAction(document.createElement('button'), 'cancel');
    keep.type = 'button';
    keep.textContent = ja ? '表示したまま' : 'Keep visible';
    keep.addEventListener('click', close);
    const hide = dialogAction(document.createElement('button'), 'confirm');
    hide.type = 'button';
    hide.className = 'tw-palette-visibility-apply';
    hide.textContent = ja ? '隠す' : 'Hide';
    hide.addEventListener('click', () => {
        close();
        onHide();
    });
    frame.body.append(message);
    frame.actions(keep, hide);
    frame.showModal();
    keep.focus();
    return close;
}
