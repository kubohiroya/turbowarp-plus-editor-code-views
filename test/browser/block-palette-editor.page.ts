// The test page for block-palette-editor.browser.ts: the horizontal block palette with its ▼ menu, which opens the block
// palette editor over the palette, and the editor's dialog, in the minimal editor runtime.
import styles from '../../src/styles.css';
import windowStyles from '@kubohiroya/turbowarp-plus-editor-windows/styles.css';
import horizontalStyles from '../../src/horizontal-block-palette.css';
import dockviewStyles from 'dockview/dist/styles/dockview.css';
import {openBlockPaletteEditor} from '../../dist/block-palette-editor.js';
import {createHorizontalBlockPalette} from '../../dist/horizontal-block-palette.js';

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
    const dialogGroups = Array.from(new DOMParser().parseFromString(toolboxXml, 'text/xml').querySelectorAll('category')).map(category => ({
        id: category.id, name: category.getAttribute('name')!, color: category.getAttribute('colour')!,
        parent: category.parentElement!.id || undefined,
        blocks: Array.from(category.children).filter(child => child.tagName === 'block').map(child => child.getAttribute('type')!)
    }));
    (globalThis as any).palette = {
        host,
        /** The editor as a dialog of its own, which draws a preview. What it saves is where it starts the next time. */
        openDialog: (horizontal: boolean) => openBlockPaletteEditor(document, {
            locale, horizontal, groups: dialogGroups, initial: (globalThis as any).palette.applied,
            onApply: (saved: unknown) => { (globalThis as any).palette.applied = saved; }
        }),
        libraryOpened: () => libraryOpened,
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
