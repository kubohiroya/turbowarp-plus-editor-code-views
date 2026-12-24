import {createPlusDialog, dialogAction} from '@kubohiroya/turbowarp-plus-editor-windows';
import {arrangeScripts, type LayoutDirection, type ScriptOrder} from './script-layout.ts';
import {moveScripts, paintScripts, readScripts, type LayoutEvents, type LayoutWorkspace} from './script-layout-workspace.ts';

export interface RearrangementContext {
    workspace: LayoutWorkspace;
    events: LayoutEvents;
    canArrange(): boolean;
    target(): unknown;
}

export function openRearrangement({workspace, events, canArrange, target}: RearrangementContext, locale: string) {
    const document = workspace.getInjectionDiv().ownerDocument;
    const ja = /^ja(?:-|$)/i.test(locale);
    const translate = (en: string, japanese: string) => ja ? japanese : en;
    events.fireNow_();
    const originalTarget = target();
    const scripts = readScripts(workspace);
    const frame = createPlusDialog(document, {
        title: translate('Arrange scripts in one row or column', 'スクリプトを一列に並べる'), closeLabel: translate('Close', '閉じる'),
        className: 'tw-script-layout-dialog', onRequestClose: () => close()
    });
    const {dialog} = frame;
    const explanation = document.createElement('p');
    explanation.className = 'tw-script-layout-explanation';
    explanation.textContent = translate('Rearranging moves scripts in the project. To change only the view, use the Code menu.',
        '「再配置する」を押すと作品内の位置が変わります。表示だけを変えるには「コード」メニューで表示方法を選びます。');
    const controls = document.createElement('div');
    controls.className = 'tw-script-layout-options';
    const preview = document.createElement('div');
    preview.className = 'tw-script-layout-preview';
    preview.tabIndex = 0;
    preview.setAttribute('aria-label', translate('Layout preview', '再配置のプレビュー'));
    const status = document.createElement('p');
    status.className = 'tw-script-layout-status';
    status.setAttribute('role', 'status');
    const cancel = dialogAction(document.createElement('button'), 'cancel');
    cancel.type = 'button';
    cancel.textContent = translate('Cancel', 'キャンセル');
    const apply = dialogAction(document.createElement('button'), 'confirm');
    apply.type = 'button';
    apply.textContent = translate('Rearrange', '再配置する');
    const order = select(translate('Read current positions', '今の配置を読む順序'), [
        ['z', translate('By row, left to right (Z)', '行順・左から右（Z）')],
        ['n', translate('By column, top to bottom (N)', '列順・上から下（N）')]
    ]);
    const direction = select(translate('New layout', '並べる方向'), [
        ['vertical', translate('One column', '縦一列')], ['horizontal', translate('One row', '横一列')]
    ]);
    let placements: ReturnType<typeof arrangeScripts<(typeof scripts)[number]>>;

    function select(label: string, choices: [string, string][]) {
        const field = document.createElement('label');
        field.textContent = label;
        const input = document.createElement('select');
        for (const [value, text] of choices) {
            const option = document.createElement('option');
            option.value = value;
            option.textContent = text;
            input.append(option);
        }
        input.addEventListener('change', update);
        field.append(input);
        controls.append(field);
        return input;
    }

    function update() {
        placements = arrangeScripts(scripts, order.value as ScriptOrder, direction.value as LayoutDirection);
        paintScripts(preview, placements, 0.8);
        preview.scrollTo(0, 0);
        apply.disabled = scripts.length === 0;
        status.textContent = scripts.length ? '' : translate('There are no scripts to rearrange.', '再配置するスクリプトがありません。');
    }

    let closed = false;
    function close() {
        if (closed) return;
        closed = true;
        frame.close();
        dialog.remove();
    }

    cancel.addEventListener('click', close);
    dialog.addEventListener('close', close, {once: true});
    dialog.addEventListener('keydown', event => event.stopPropagation());
    apply.addEventListener('click', () => {
        events.fireNow_();
        const current = readScripts(workspace);
        if (!canArrange() || target() !== originalTarget || current.length !== scripts.length ||
                current.some(({block, x, y, width, height}, i) => {
                    const original = scripts[i];
                    return block !== original.block || x !== original.x || y !== original.y ||
                        width !== original.width || height !== original.height;
                })) {
            status.textContent = translate('The code changed. Reopen this dialog to preview it again.',
                'コードが変わりました。ダイアログを開き直して再度プレビューしてください。');
            apply.disabled = true;
            return;
        }
        moveScripts(workspace, events, placements);
        close();
        if (placements.length) workspace.centerOnBlock(placements[0].script.id);
    });
    frame.body.append(explanation, controls, preview, status);
    frame.actions(cancel, apply);
    update();
    frame.showModal();
    order.focus();
    return {close};
}
