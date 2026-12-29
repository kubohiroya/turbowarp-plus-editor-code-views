// SPDX-License-Identifier: MPL-2.0
import React from 'react';
import {attachSubmenu, createSubmenuArrow} from './context-submenu.ts';

/** Subdivide the host's script section after addons have finished ordering it. */
function scriptSection(option) {
    const role = option._twPlusMenuRole;
    if (role === 'space' || option.twPlusMenuIcon === 'space' || role === 'fold' || role === 'lock') return 'layout';
    if (role === 'scriptRelations' && option.twPlusMenuIcon === 'locate') return 'jump';
    if (role === 'scriptRelations' && option.twPlusSubmenu?.length) return 'links';
    if (role === 'scriptEditor' || role === 'scriptRelations') return 'views';
}

export function createContextMenuIcons({enabled, addonMessages, styles, renderSectionIcon, createSectionIcon}: {
    enabled: boolean; addonMessages: Record<string, string>; styles: Record<string, string>;
    renderSectionIcon?(section: 'functions' | 'calls', className: string): React.ReactNode;
    createSectionIcon?(document: Document, section: 'functions' | 'calls', className: string): SVGSVGElement;
}) {
    const paths = {
        below: 'M4 5h10M4 12h8M4 19h8M18 5v14m-3-3 3 3 3-3',
        script: 'M4 3h16v6H4zM4 9v6h16V9M4 15v6h12v-6',
        arrows: 'M3 6h6a3 3 0 0 1 3 3v6a3 3 0 0 0 3 3h6m-3-3 3 3-3 3M12 11V9a3 3 0 0 1 3-3h6m-3-3 3 3-3 3',
        open: 'M13 4h7v7m0-7-9 9m-1-8H4v15h15v-6',
        duplicate: 'M8 8V4h12v12h-4M4 8h12v12H4z',
        copy: 'M8 4h12v12M4 8h12v12H4zM7 12h6m-6 4h4',
        cut: 'M8 8 20 20M8 16 20 4M8 8a3 3 0 1 0-6 0 3 3 0 0 0 6 0Zm0 8a3 3 0 1 0-6 0 3 3 0 0 0 6 0Z',
        paste: 'M9 5H5v16h14V5h-4M9 3h6v5H9zM8 12h8m-8 4h8',
        export: 'M12 3v12m-4-4 4 4 4-4M4 16v5h16v-5',
        import: 'M12 15V3m-4 4 4-4 4 4M4 16v5h16v-5',
        edit: 'm4 16-1 5 5-1L21 7l-4-4L4 16Zm10-10 4 4',
        delete: 'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
        addComment: 'M5 4h14v13h-8l-5 4v-4H5zM9 10h6m-3-3v6',
        removeComment: 'M5 4h14v13h-8l-5 4v-4H5zM9 10h6',
        undo: 'm9 4-5 5 5 5M4 9h10a5 5 0 0 1 0 10h-3',
        redo: 'm15 4 5 5-5 5m5-5H10a5 5 0 0 0 0 10h3',
        restoreDeletion: 'M4 7h16M9 7V4h6v3M6 10l1 10h10l1-10m-7 3-2 2 2 2m-2-2h5',
        findAndReplace: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15 15l5 5',
        cleanup: 'M4 4v16M8 5h12M8 12h8m-8 7h10',
        space: 'M4 4h16M4 20h16M12 7v10m-3-7 3-3 3 3m-6 4 3 3 3-3',
        moveTop: 'M4 3h16m-8 18V7m-5 5 5-5 5 5',
        moveBottom: 'M4 21h16M12 3v14m-5-5 5 5 5-5',
        folderAdd: 'M3 5h7l2 2h9v13H3zM8 13h8m-4-4v8',
        folderRemove: 'M3 5h7l2 2h9v13H3zM8 13h8',
        folderMove: 'M3 5h7l2 2h9v13H3zM7 13h10m-3-3 3 3-3 3',
        collapse: 'm6 3 6 6 6-6M6 21l6-6 6 6',
        expand: 'm6 9 6-6 6 6M6 15l6 6 6-6',
        lock: 'M6 11h12v10H6zM8 11V7a4 4 0 0 1 8 0v4',
        unlock: 'M6 11h12v10H6zM8 11V7a4 4 0 0 1 7.5-2',
        paletteHorizontal: 'M3 4h18v16H3zM3 9h18M7 6.5h.01m4 0h.01m4 0h.01',
        paletteVertical: 'M3 4h18v16H3zM9 4v16M6 8h.01m0 4h.01m0 4h.01',
        // A block with its arguments in it, one with them plugged into its right edge, and one marked A for automatic.
        argumentInline: 'M2 6h20v12H2zM5 10h5v4H5zM14 10h5v4h-5z',
        argumentExternal: 'M2 4h8v16H2zM10 6h12v4H10M10 14h12v4H10',
        argumentAuto: 'M2 4h20v16H2zM8 16.5l4-9 4 9M9.4 13.5h5.2',
        switch: 'M3 8h17m-4-4 4 4-4 4M21 16H4m4-4-4 4 4 4',
        locate: 'M12 2v4m0 12v4M2 12h4m12 0h4M12 6a6 6 0 1 0 0 12 6 6 0 0 0 0-12z',
        help: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM9 9a3 3 0 1 1 4.5 2.6c-1 .6-1.5 1.2-1.5 2.4m0 3h.01',
        // A ladybug, the mark of debugging in the editor (breakpoints, the debugger).
        debug: 'M5.5 14a6.5 6.5 0 1 0 13 0 6.5 6.5 0 1 0-13 0M9 8.2a3 3 0 0 1 6 0M12 7.5v13M10.3 5.8 8.8 3.6m4.9 2.2 1.5-2.2M9 12h.01M15 12h.01M9 16.5h.01M15 16.5h.01'
    };

    const messageActions = {
        DUPLICATE: 'duplicate',
        ADD_COMMENT: 'addComment',
        REMOVE_COMMENT: 'removeComment',
        DELETE: 'delete',
        DELETE_BLOCK: 'delete',
        DELETE_X_BLOCKS: 'delete',
        DELETE_VARIABLE: 'delete',
        DELETE_LIST: 'delete',
        UNDO: 'undo',
        REDO: 'redo',
        CLEAN_UP: 'cleanup',
        COLLAPSE_ALL: 'collapse',
        EXPAND_ALL: 'expand',
        EDIT_PROCEDURE: 'edit',
        RENAME_VARIABLE: 'edit',
        RENAME_LIST: 'edit',
        SHOW_PROCEDURE_DEFINITION: 'locate',
        PROCEDURES_TO_REPORTER: 'switch',
        PROCEDURES_TO_STATEMENT: 'switch',
        HELP: 'help'
    };

    const blockAddonActions = {
        'editor-devtools/paste': 'paste',
        'editor-devtools/make-space': 'space',
        'editor-devtools/copy-all': 'copy',
        'editor-devtools/copy-block': 'copy',
        'editor-devtools/cut-block': 'cut',
        'editor-devtools/swap': 'switch',
        'blocks2image/export_all_to_SVG': 'export',
        'blocks2image/export_all_to_PNG': 'export',
        'blocks2image/export_selected_to_SVG': 'export',
        'blocks2image/export_selected_to_PNG': 'export',
        'swap-local-global/edit-variable-option': 'edit',
        'swap-local-global/edit-list-option': 'edit',
        'swap-local-global/to-local': 'switch',
        'swap-local-global/to-global': 'switch'
    };

    const assetActions = {
        'gui.spriteSelectorItem.contextMenuDuplicate': 'duplicate',
        'gui.spriteSelectorItem.contextMenuExport': 'export',
        'tw.spriteSelectorItem.rename': 'edit',
        'gui.spriteSelectorItem.contextMenuDelete': 'delete'
    };

    const defaultAssetActions = new Map([
        ['duplicate', 'duplicate'], ['export', 'export'], ['rename', 'edit'], ['delete', 'delete'],
        ['Open', 'open'], ['開く', 'open']
    ]);

    const assetAddonActions = {
        'move-to-top-bottom/top': 'moveTop',
        'move-to-top-bottom/bottom': 'moveBottom'
    };

    const folderActions = {
        'sa-folders-create-folder': 'folderAdd',
        'sa-folders-rename-folder': 'edit',
        'sa-folders-remove-folder': 'folderRemove',
        'sa-folders-remove-from-folder': 'folderRemove',
        'sa-folders-add-to-folder': 'folderMove'
    };

    // The GUI loads addon translations into this same catalog before registering their menus.

    const matchesMessage = (text, message, placeholder) => {
        if (typeof message !== 'string') return false;
        if (text === message) return true;
        const [prefix, suffix] = message.split(placeholder);
        return suffix !== undefined && text.length > prefix.length + suffix.length &&
            text.startsWith(prefix) && text.endsWith(suffix);
    };

    const localizedAction = (text: string, messages: Record<string, string>, actions: Record<string, string>, placeholder?: string) => {
        const id = Object.keys(actions).find(key => matchesMessage(text, messages[key], placeholder));
        return actions[id];
    };

    const renderMenuIcon = action => (action === 'functions' || action === 'calls') && renderSectionIcon ?
        renderSectionIcon(action, styles.icon) : paths[action] ? React.createElement('svg', {
        className: styles.icon, 'aria-hidden': 'true', focusable: 'false', viewBox: '0 0 24 24'
    }, React.createElement('path', {d: paths[action]})) : null;

    const renderContextMenuIcon = action => enabled ? renderMenuIcon(action) : null;

    const svgNamespace = 'http://www.w3.org/2000/svg';
    const installed = new WeakSet();

    function createContextMenuIcon (document, action) {
        if ((action === 'functions' || action === 'calls') && createSectionIcon) {
            return createSectionIcon(document, action, styles.icon);
        }
        if (!Object.hasOwn(paths, action)) return null;
        const icon = document.createElementNS(svgNamespace, 'svg');
        icon.setAttribute('class', styles.icon);
        icon.setAttribute('aria-hidden', 'true');
        icon.setAttribute('focusable', 'false');
        icon.setAttribute('viewBox', '0 0 24 24');
        const path = document.createElementNS(svgNamespace, 'path');
        path.setAttribute('d', paths[action]);
        icon.appendChild(path);
        return icon;
    }

    function attachAssetContextMenuIcons (document, getMessages) {
        if (!enabled || !getMessages) return null;
        const window = document.defaultView;
        if (!window) return null;
        const onShow = ({detail}) => {
            const target = detail?.target;
            if (!target?.matches('[class*="sprite-selector-item_sprite-selector-item_"]')) return;
            const menu = target.querySelector('nav.react-contextmenu');
            if (!menu) return;
            const messages = getMessages() || {};
            for (const item of menu.children) {
                if (!item.classList.contains('react-contextmenu-item')) continue;
                if (item.hasAttribute('data-tw-plus-menu-icon')) continue;
                const text = item.textContent;
                const folderClass = Object.keys(folderActions).find(name => item.classList.contains(name));
                const action = item.classList.contains('sa-ctx-menu') ?
                    folderActions[folderClass] || localizedAction(text, addonMessages, assetAddonActions) :
                    localizedAction(text, messages, assetActions) || defaultAssetActions.get(text);
                item.querySelector(`.${styles.icon}`)?.remove();
                const icon = createContextMenuIcon(item.ownerDocument, action);
                if (icon) item.prepend(icon);
            }
        };
        window.addEventListener('REACT_CONTEXTMENU_SHOW', onShow);
        return {dispose: () => window.removeEventListener('REACT_CONTEXTMENU_SHOW', onShow)};
    }

    /**
     * Draw the icons of Blockly's context menus, when they are enabled, and the submenus that
     * menu items carry in `twPlusSubmenu`, such as the other blocks a block can switch to.
     */
    function installBlockContextMenuIcons (ScratchBlocks, showIcons = enabled) {
        if (installed.has(ScratchBlocks)) return;
        const {ContextMenu, WidgetDiv} = ScratchBlocks;
        const populate = ContextMenu.populate_;
        const variableChoices = new WeakSet();

        if (showIcons) {
            const data = ScratchBlocks.Constants.Data;
            const variableOptionCallback = data.VARIABLE_OPTION_CALLBACK_FACTORY;
            // Blockly uses the project's variable or list name as the label for these choices.
            data.VARIABLE_OPTION_CALLBACK_FACTORY = function (...args) {
                const callback = variableOptionCallback.apply(this, args);
                variableChoices.add(callback);
                return callback;
            };
        }

        const decorate = (document, option, isArgument) => {
            const {text} = option;
            if (!showIcons) return option;
            if (Array.isArray(text) && option.twPlusMenuIcon) {
                const icon = createContextMenuIcon(document, option.twPlusMenuIcon);
                return icon ? {...option, text: [icon, ...text]} : option;
            }
            if (typeof text !== 'string') return option;
            const action = option.twPlusMenuIcon || (variableChoices.has(option.callback) && 'switch') ||
                localizedAction(text, ScratchBlocks.Msg, messageActions, '%1') ||
                localizedAction(text, addonMessages, blockAddonActions, '{var}') ||
                ((isArgument || Object.keys(addonMessages).some(key => key.startsWith('block-switching/') &&
                    addonMessages[key] === text)) && 'switch');
            const icon = createContextMenuIcon(document, action);
            return icon ? {...option, text: [icon, document.createTextNode(text)]} : option;
        };

        // Decorate the final labels before Blockly measures the menu, after addons have read the strings.
        ContextMenu.populate_ = function (options, rtl) {
            const document = WidgetDiv.DIV.ownerDocument;
            const block = ScratchBlocks.mainWorkspace?.currentGesture_?.targetBlock_;
            const isArgument = block?.type === 'argument_reporter_string_number' ||
                block?.type === 'argument_reporter_boolean';
            const submenus = [];
            const decorated = options.map((option, index) => {
                const shown = decorate(document, option, isArgument);
                if (!Array.isArray(option.twPlusSubmenu) || !option.twPlusSubmenu.length) return shown;
                submenus.push({index, label: option.text, choices: option.twPlusSubmenu});
                const text = typeof shown.text === 'string' ? [document.createTextNode(shown.text)] : shown.text;
                return {...shown, text: [...text, createSubmenuArrow(document)]};
            });
            const menu = populate.call(this, decorated, rtl);
            // A border keeps Blockly menu indices and keyboard navigation intact at every level.
            for (let index = 1; index < options.length; index++) {
                const option = options[index];
                const section = scriptSection(option);
                if (option.separator || (section && section !== scriptSection(options[index - 1]))) {
                    menu.getChildAt(index).getElement().classList.add('tw-menu-divider');
                }
            }
            for (const {index, label, choices} of submenus) {
                attachSubmenu({ContextMenu, WidgetDiv}, menu, index, {label: String(label), choices}, rtl, ContextMenu);
            }
            return menu;
        };
        installed.add(ScratchBlocks);
    }

    return {renderMenuIcon, renderContextMenuIcon, attachAssetContextMenuIcons, installBlockContextMenuIcons};
}
