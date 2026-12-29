import './multiview-sync.page.ts';
import {attachDockedScriptLayout} from '../../dist/script-layout-view.js';

declare const Blockly: any;

(globalThis as any).setupPurity = async () => {
    await (globalThis as any).setupMultiview();
    const fixture = (globalThis as any).syncFixture;
    // As turbowarp-compute offers it, for a function that the project no longer converts later on.
    const notes = [{blockId: 'call-1', message: 'cannot be converted'}, {blockId: 'gone', message: 'missing'}];
    fixture.vm.runtime[Symbol.for('@kubohiroya/turbowarp-compute/conversion-notes/v1')] = {
        notes: (targetId: string, locale: string) => targetId === fixture.target.id ? notes.map(note =>
            ({...note, message: `${locale}: ${note.message}`})) : []
    };
    const layout = attachDockedScriptLayout({vm: fixture.vm, workspace: fixture.workspace, ScratchBlocks: Blockly,
        locale: 'en', canUse: () => true});
    (globalThis as any).purityFixture = {
        ...fixture,
        async detachRecursive() {
            fixture.workspace.getBlockById('definition').nextConnection.disconnect();
            await fixture.flush();
        },
        clearNotes: () => {notes.length = 0;},
        /** As the workbench offers them, without a change of the project. */
        setEnvironmentNotes(given: unknown[]) {
            fixture.vm.runtime[Symbol.for('@kubohiroya/turbowarp-plus-editor/environment-notes/v1')] = {
                notes: (targetId: string) => targetId === fixture.target.id ? given : []
            };
            fixture.vm.runtime.emit('TW_PLUS_BLOCK_NOTES_CHANGED');
        },
        setLayout: (view: 'free' | 'z') => layout.view.setView(view),
        switchTarget: () => fixture.vm.setEditingTarget(fixture.other.id)
    };
    await fixture.flush();
};
