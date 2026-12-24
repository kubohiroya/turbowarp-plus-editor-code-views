import {attachSubmenu, createSubmenuArrow, type SubmenuBlocks, type SubmenuOption as MenuOption} from './context-submenu.ts';

interface Menu {
    getElement(): HTMLElement;
    dispose(): void;
}

export interface ScriptViewMenuBlocks extends SubmenuBlocks {
    /** Blockly's strings, to know its own workspace items by their labels. */
    Msg?: Record<string, string>;
    ContextMenu: SubmenuBlocks['ContextMenu'] & {
        position_(menu: Menu, event: MouseEvent, rtl: boolean): void;
    };
    WidgetDiv: SubmenuBlocks['WidgetDiv'] & {
        DIV: HTMLElement;
        show(owner: object, rtl: boolean, dispose: () => void): void;
    };
}

export interface ScriptViewMenuWorkspace {
    RTL: boolean;
    showContextMenu_(event: MouseEvent): void;
}

export interface ScriptViewSubmenu {
    label: string;
    icon?: string;
    choices: MenuOption[];
}

interface MenuConfig {
    submenus: ScriptViewSubmenu[];
    deleteLabel: string;
    deleteAllLabel(count: number): string;
    options?: MenuOption[];
    /** Items that delete, put last beside Blockly's own "Delete N blocks". */
    deletions?: WorkspaceMenuItem[];
}

/** A Blockly menu item, with the marks other packages give it. */
export interface WorkspaceMenuItem extends MenuOption {
    separator?: boolean;
    twPlusMenuIcon?: string;
    _twPlusTransfer?: boolean;
}

const matches = (text: unknown, message: string | undefined) => {
    if (typeof text !== 'string' || typeof message !== 'string') return false;
    if (text === message) return true;
    const [prefix, suffix] = message.split('%1');
    return suffix !== undefined && text.length > prefix.length + suffix.length && text.startsWith(prefix) && text.endsWith(suffix);
};

/**
 * Put the code area's background menu in order: what to put here (paste, load from a file), a comment, the
 * items this package does not know, how the code is shown, then deletion. Undo and redo are in the Edit menu
 * and the clean-up is in the Code menu, so they are left out. Returns the items and the indices that start a
 * group, where a divider goes.
 */
export function arrangeWorkspaceMenu(options: readonly WorkspaceMenuItem[], messages: Record<string, string> = {},
    view: readonly WorkspaceMenuItem[] = [], deletions: readonly WorkspaceMenuItem[] = [],
    deleteAllLabel?: (count: number) => string) {
    const is = (option: WorkspaceMenuItem, ...ids: string[]) => ids.some(id => matches(option.text, messages[id]));
    const paste: WorkspaceMenuItem[] = [];
    const load: WorkspaceMenuItem[] = [];
    const comment: WorkspaceMenuItem[] = [];
    const others: WorkspaceMenuItem[] = [];
    const removal: WorkspaceMenuItem[] = [...deletions];
    for (const option of options) {
        if (is(option, 'UNDO', 'REDO', 'CLEAN_UP')) continue;
        if (option._twPlusTransfer || option.twPlusMenuIcon === 'paste') paste.push(option);
        else if (option.twPlusMenuIcon === 'import') load.push(option);
        else if (is(option, 'ADD_COMMENT')) comment.push(option);
        else if (is(option, 'DELETE_BLOCK', 'DELETE_X_BLOCKS', 'DELETE_ALL_BLOCKS')) {
            // Keep Blockly's deletable count and confirmation, even when some blocks are locked.
            const count = is(option, 'DELETE_BLOCK') ? 1 : Number(String(option.text).match(/\d+/)?.[0]);
            removal.push(deleteAllLabel && Number.isInteger(count) ?
                {...option, text: deleteAllLabel(count), twPlusMenuIcon: 'delete'} : option);
        } else others.push(option);
    }
    const items: WorkspaceMenuItem[] = [];
    const dividers: number[] = [];
    for (const group of [[...paste, ...load, ...comment], others, view]) {
        if (!group.length) continue;
        if (items.length) dividers.push(items.length);
        items.push(...group);
    }
    return {items, dividers, removal};
}

/** Draw a divider above each item at `indices`, the way the GUI draws the dividers addons ask for. */
function drawDividers(menu: {getChildAt(index: number): {getElement(): HTMLElement} | null}, indices: readonly number[]) {
    for (const index of indices) {
        const element = menu.getChildAt(index)?.getElement();
        if (!element) continue;
        element.classList.add('sa-blockly-menu-item-border');
        element.style.paddingTop = '2px';
        element.style.borderTop = '1px solid var(--ui-black-transparent)';
    }
}

export function attachScriptViewMenu(
    blocks: ScriptViewMenuBlocks,
    workspace: ScriptViewMenuWorkspace,
    host: HTMLElement,
    surface: HTMLElement,
    isBackground: (target: Element) => boolean,
    getMenu: () => MenuConfig
) {
    const {ContextMenu, WidgetDiv} = blocks;
    const document = host.ownerDocument;
    let closeMenu: (() => void) | undefined;

    function addSubmenu(menu: Parameters<typeof attachSubmenu>[1], index: number, config: ScriptViewSubmenu, rtl: boolean, owner: object) {
        const close: () => void = attachSubmenu(blocks, menu, index, config, rtl, owner, () => {
            if (closeMenu === close) closeMenu = undefined;
        });
        closeMenu = close;
    }

    function triggerOption({label, icon}: ScriptViewSubmenu): WorkspaceMenuItem {
        return {text: [document.createTextNode(label), createSubmenuArrow(document)],
            twPlusMenuIcon: icon, enabled: true, callback() {}};
    }

    const showContextMenu = workspace.showContextMenu_;
    workspace.showContextMenu_ = function (event) {
        const populate = ContextMenu.populate_;
        // Order the options collected for this workspace, after the existing add-ons, and draw the dividers here:
        // the GUI would draw an addon's divider by its place in the list before this order.
        ContextMenu.populate_ = (options, rtl) => {
            const config = getMenu();
            const triggers = config.submenus.map(triggerOption);
            for (const option of options as WorkspaceMenuItem[]) option.separator = false;
            const {items, dividers, removal} = arrangeWorkspaceMenu(options, blocks.Msg, [...triggers, ...(config.options ?? [])],
                config.deletions, config.deleteAllLabel);
            const submenus = [...config.submenus];
            if (removal.length) {
                if (items.length) dividers.push(items.length);
                const entry = {label: config.deleteLabel, icon: 'delete', choices: removal};
                const trigger = triggerOption(entry);
                triggers.push(trigger);
                items.push(trigger);
                submenus.push(entry);
            }
            const menu = populate.call(ContextMenu, items, rtl);
            drawDividers(menu, dividers);
            submenus.forEach((entry, i) => addSubmenu(menu, items.indexOf(triggers[i]), entry, rtl, ContextMenu));
            return menu;
        };
        try {
            showContextMenu.call(this, event);
        } finally {
            ContextMenu.populate_ = populate;
        }
    };

    function showStandaloneMenu(event: MouseEvent) {
        if (!isBackground(event.target as Element)) return;
        event.preventDefault();
        event.stopPropagation();
        const config = getMenu();
        const rtl = workspace.RTL;
        const triggers = config.submenus.map(triggerOption);
        const menu = ContextMenu.populate_([...triggers, ...(config.options ?? []).map(option => ({...option,
            callback() {WidgetDiv.hideIfOwner(surface); option.callback();}
        }))], rtl);
        const outside = new document.defaultView.AbortController();
        WidgetDiv.show(surface, rtl, () => {
            outside.abort();
            menu.dispose();
        });
        config.submenus.forEach((entry, index) => addSubmenu(menu, index, entry, rtl, surface));
        ContextMenu.position_(menu, event, rtl);
        document.addEventListener('pointerdown', event => {
            if (!WidgetDiv.DIV.contains(event.target as Node)) WidgetDiv.hideIfOwner(surface);
        }, {capture: true, signal: outside.signal});
    }

    function keepPreviewInactive(event: PointerEvent) {
        // Focusing a background pane on pointerdown would replace its preview before contextmenu.
        if ((event.button === 2 || (event.button === 0 && event.ctrlKey)) && isBackground(event.target as Element)) {
            event.preventDefault();
        }
    }

    host.addEventListener('pointerdown', keepPreviewInactive);
    host.addEventListener('contextmenu', showStandaloneMenu);
    return {
        close() {
            closeMenu?.();
        },
        dispose() {
            closeMenu?.();
            workspace.showContextMenu_ = showContextMenu;
            host.removeEventListener('pointerdown', keepPreviewInactive);
            host.removeEventListener('contextmenu', showStandaloneMenu);
        }
    };
}
