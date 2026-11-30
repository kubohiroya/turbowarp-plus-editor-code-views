import {attachSubmenu, createSubmenuArrow, type SubmenuBlocks, type SubmenuOption as MenuOption} from './context-submenu.ts';

interface Menu {
    getElement(): HTMLElement;
    dispose(): void;
}

export interface ScriptViewMenuBlocks extends SubmenuBlocks {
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

interface MenuConfig {
    label: string;
    options?: MenuOption[];
    choices: (MenuOption & {checked: boolean})[];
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

    function addSubmenu(menu: Parameters<typeof attachSubmenu>[1], index: number, config: MenuConfig, rtl: boolean, owner: object) {
        const close: () => void = attachSubmenu(blocks, menu, index, config, rtl, owner, () => {
            if (closeMenu === close) closeMenu = undefined;
        });
        closeMenu = close;
    }

    function triggerOption(label: string): MenuOption {
        return {text: [document.createTextNode(label), createSubmenuArrow(document)], enabled: true, callback() {}};
    }

    const showContextMenu = workspace.showContextMenu_;
    workspace.showContextMenu_ = function (event) {
        const populate = ContextMenu.populate_;
        // Only extend the options collected for this workspace, after the existing add-ons.
        ContextMenu.populate_ = (options, rtl) => {
            const config = getMenu();
            const menu = populate.call(ContextMenu, [...options, triggerOption(config.label), ...(config.options ?? [])], rtl);
            addSubmenu(menu, options.length, config, rtl, ContextMenu);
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
        const menu = ContextMenu.populate_([triggerOption(config.label), ...(config.options ?? []).map(option => ({...option,
            callback() {WidgetDiv.hideIfOwner(surface); option.callback();}
        }))], rtl);
        const outside = new document.defaultView.AbortController();
        WidgetDiv.show(surface, rtl, () => {
            outside.abort();
            menu.dispose();
        });
        addSubmenu(menu, 0, config, rtl, surface);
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
