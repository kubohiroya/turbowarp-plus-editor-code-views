// The test page for block-palette-editor.browser.ts: the horizontal block palette with its ▼ menu, which opens the block
// palette editor over the palette, in the minimal editor runtime.
import styles from '../../src/styles.css';
import windowStyles from '@kubohiroya/turbowarp-plus-editor-windows/styles.css';
import horizontalStyles from '../../src/horizontal-block-palette.css';
import dockviewStyles from 'dockview/dist/styles/dockview.css';
import {createHorizontalBlockPalette} from '../../dist/horizontal-block-palette.js';
import {mountBlockPalette} from '../../dist/detached-block-palette.js';

declare const EditorRuntime: any;
declare const Blockly: any;

(globalThis as any).setup = async (horizontal: boolean, toolboxXml: string, locale = 'en') => {
    const style = document.createElement('style');
    style.textContent = dockviewStyles + windowStyles + styles + horizontalStyles.replace(/:global\(([^)]+)\)/g, '$1');
    document.head.append(style);
    let libraryOpened = 0;
    const palette = createHorizontalBlockPalette({
        getScratchBlocks: () => Blockly,
        openExtensionLibrary() { libraryOpened++; },
        styles: {horizontal: 'horizontal', panel: 'panel', scrollbar: 'scrollbar'}
    });
    palette.installHorizontalBlockPalette(Blockly);
    palette.setHorizontalBlockPalette(horizontal);
    const host = await EditorRuntime.start(document.getElementById('workspace'), {locale});
    host.workspace.updateToolbox(toolboxXml);
    const toolbox = host.workspace.getToolbox();
    (globalThis as any).palette = {
        host,
        libraryOpened: () => libraryOpened,
        /** Puts the palette in a panel of the given height, in this window or in another. */
        mount(height: number, view: Window = window, width = 500) {
            const doc = view.document;
            if (view !== window) doc.head.append(doc.importNode(style, true));
            const panel = doc.createElement('div');
            panel.id = 'palette-panel';
            panel.style.cssText = `position:fixed;inset:auto 0 0 auto;width:${width}px;height:${height}px;z-index:200;background:white`;
            doc.body.append(panel);
            mountBlockPalette(panel, {locale, categoryIcons: {}, getWorkspace: () => host.workspace});
        },
        ids: () => toolbox.categoryMenu_.categories_.map((category: any) => category.id_),
        rows: () => Array.from(toolbox.categoryMenu_.table.children as HTMLCollectionOf<HTMLElement>).map(row =>
            row.hasAttribute('data-palette-layout-separator') ? '|' :
                row.querySelector('[class*="scratchCategoryId-"]')?.className.match(/scratchCategoryId-(\S+)/)?.[1] ?? '?')
            .filter(id => id === '|' || !row(id)),
        names: () => toolbox.categoryMenu_.categories_.map((category: any) => category.name_),
        flyoutBlocks: () => toolbox.flyout_.isVisible() ? toolbox.flyout_.workspace_.getTopBlocks(true).map((block: any) => block.type) : []
    };
    // A member of a folded group stays in the table but is hidden.
    function row(id: string) {
        const item = toolbox.categoryMenu_.categories_.find((category: any) => category.id_ === id)?.item_;
        return item && getComputedStyle(item.parentElement).display === 'none';
    }
};
