import './multiview-sync.page.ts';
import {attachDockedScriptLayout} from '../../dist/script-layout-view.js';

declare const Blockly: any;

(globalThis as any).setupPurity = async () => {
    await (globalThis as any).setupMultiview();
    const fixture = (globalThis as any).syncFixture;
    const layout = attachDockedScriptLayout({vm: fixture.vm, workspace: fixture.workspace, ScratchBlocks: Blockly,
        locale: 'en', canUse: () => true});
    (globalThis as any).purityFixture = {
        ...fixture,
        async detachRecursive() {
            fixture.workspace.getBlockById('definition').nextConnection.disconnect();
            await fixture.flush();
        },
        setLayout: (view: 'free' | 'z') => layout.view.setView(view),
        switchTarget: () => fixture.vm.setEditingTarget(fixture.other.id)
    };
    await fixture.flush();
};
