import {createPlusDialog} from '@kubohiroya/turbowarp-plus-editor-windows';
import {getCodeSession} from './workspace.ts';

/** Reuse the script editor: its root stays at its original project coordinates. */
export function openSerialScriptEditor(vm: object, target, id: string, document: Document, locale: string) {
    const bridge = getCodeSession(vm).bridge;
    if (!bridge || !target?.blocks._blocks[id]) return;
    const ja = /^ja(?:-|$)/i.test(locale);
    let closed = false;
    let editor: ReturnType<typeof bridge.editProcedure> | undefined;
    const dispose = () => {
        if (closed) return;
        closed = true;
        editor?.flush();
        editor?.dispose();
        frame.close();
        frame.dialog.remove();
    };
    const frame = createPlusDialog(document, {
        title: ja ? 'スクリプトを編集' : 'Edit script', closeLabel: ja ? '閉じる' : 'Close',
        size: 'full', className: 'tw-serial-script-editor', onRequestClose: dispose
    });
    const area = document.createElement('div');
    area.dataset.serialScriptEditor = id;
    frame.body.append(area);
    frame.showModal();
    try {
        editor = bridge.editProcedure(area, {target, definitionId: id, editable: true, locale});
    } catch (error) {
        closed = true;
        frame.close();
        frame.dialog.remove();
        throw error;
    }
    return {dispose};
}
