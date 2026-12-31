// The script-selection fixture with another sprite's code shown beside it or in a window.
import './script-selection.page.ts';

import {createHorizontalBlockPalette} from '../../dist/horizontal-block-palette.js';
import horizontalStyles from '../../src/horizontal-block-palette.css';
import dockviewStyles from 'dockview/dist/styles/dockview.css';
declare const Blockly: any;

const {setup} = globalThis as any;
(globalThis as any).setup = async () => {
    await setup();
    const {fixture} = globalThis as any;
    const {vm, bridge, settle} = fixture;
    const own = document.getElementById('workspace')!;
    own.style.right = '500px';
    // The editor's panes clip a dragged block at their edge.
    own.style.overflow = 'hidden';
    fixture.show = async (host: Document, style: string) => {
        const pane = host.createElement('div'), chrome = host.createElement('div'), element = host.createElement('div');
        pane.id = 'beside';
        pane.style.cssText = style;
        element.style.cssText = 'position:absolute;inset:0';
        pane.append(element, chrome);
        host.body.append(pane);
        const preview = bridge.preview(element, chrome, {dropElement: element, locale: 'en',
            target: vm.runtime.targets.find((entry: any) => entry.getName() === 'Other')});
        preview.update();
        preview.resize?.();
        await settle();
        fixture.beside = preview.workspace;
    };
};

(globalThis as any).setupPalette = async () => {
    const style = document.createElement('style');
    style.textContent = dockviewStyles + horizontalStyles.replace(/:global\(([^)]+)\)/g, '$1');
    document.head.append(style);
    const palette = createHorizontalBlockPalette({getScratchBlocks: () => Blockly, openExtensionLibrary() {},
        styles: {horizontal: 'horizontal', panel: 'panel', scrollbar: 'scrollbar'}});
    palette.installHorizontalBlockPalette(Blockly);
    palette.setHorizontalBlockPalette(true);
    await (globalThis as any).setup();
    const {workspace} = (globalThis as any).fixture;
    workspace.updateToolbox('<xml><category name="Looks" id="looks" colour="#9966FF" secondaryColour="#774DCB"><block type="looks_show"/></category></xml>');
};
