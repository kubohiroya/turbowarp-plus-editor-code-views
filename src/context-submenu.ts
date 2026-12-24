// SPDX-License-Identifier: MPL-2.0

export interface SubmenuOption {
    text: string | Node[];
    enabled: boolean;
    callback(): void;
    /** Checked choices default to radio items. Independent switches use checkboxes. */
    checked?: boolean;
    checkbox?: boolean;
    children?: SubmenuOption[];
    separator?: boolean;
}

interface MenuItem {
    getElement(): HTMLElement;
    setCheckable(checkable: boolean): void;
    setChecked(checked: boolean): void;
    performActionInternal(): boolean;
    handleContextMenu(): void;
}

interface Menu {
    getElement(): HTMLElement;
    getChildAt(index: number): MenuItem;
    setHighlightedIndex(index: number): void;
    dispose(): void;
}

export interface SubmenuBlocks {
    ContextMenu: {
        populate_(options: SubmenuOption[], rtl: boolean): Menu;
        createWidget_(menu: Menu): void;
    };
    WidgetDiv: {
        dispose_: (() => void) | null;
        hideIfOwner(owner: object): void;
    };
}

/** The arrow after the label of an item that opens a submenu. */
export function createSubmenuArrow(document: Document) {
    const arrow = document.createElement('span');
    arrow.className = 'tw-script-view-menu-arrow';
    arrow.setAttribute('aria-hidden', 'true');
    return arrow;
}

/**
 * Open `choices` beside the item at `index` of a Blockly context menu: on hover, on the arrow key
 * that points away from the menu, and on Enter. Choosing one closes both menus and runs it.
 * `owner` is the WidgetDiv owner of the menu, closed with it. Returns a function that closes them.
 */
export function attachSubmenu(
    {ContextMenu, WidgetDiv}: SubmenuBlocks,
    menu: Menu,
    index: number,
    {label, choices}: {label: string; choices: SubmenuOption[]},
    rtl: boolean,
    owner: object,
    onDispose?: () => void,
    parentCleanups?: (() => void)[]
) {
    const root = menu.getElement();
    const document = root.ownerDocument;
    const item = menu.getChildAt(index);
    const trigger = item.getElement();
    trigger.setAttribute('aria-haspopup', 'menu');
    trigger.setAttribute('aria-expanded', 'false');
    const nextKey = rtl ? 'ArrowLeft' : 'ArrowRight';
    const backKey = rtl ? 'ArrowRight' : 'ArrowLeft';
    let submenu: Menu | undefined;
    const cleanups: (() => void)[] = [];
    const close = () => WidgetDiv.hideIfOwner(owner);

    function closeSubmenu(restoreFocus = false) {
        if (!submenu) return;
        const hadFocus = submenu.getElement().contains(document.activeElement);
        for (const cleanup of cleanups.splice(0)) cleanup();
        submenu.dispose();
        submenu = undefined;
        trigger.setAttribute('aria-expanded', 'false');
        if (restoreFocus && hadFocus) root.focus();
    }

    function openSubmenu(focus: boolean) {
        if (!submenu) {
            submenu = ContextMenu.populate_(choices.map(choice => ({
                ...choice,
                text: choice.children?.length ?
                    [document.createTextNode(String(choice.text)), createSubmenuArrow(document)] : choice.text,
                callback() {
                    close();
                    choice.callback();
                }
            })), rtl);
            ContextMenu.createWidget_(submenu);
            choices.forEach(({checked, checkbox}, choiceIndex) => {
                if (typeof checked !== 'boolean') return;
                const option = submenu!.getChildAt(choiceIndex);
                option.setCheckable(true);
                option.setChecked(checked);
                const element = option.getElement();
                element.setAttribute('role', checkbox ? 'menuitemcheckbox' : 'menuitemradio');
                element.setAttribute('aria-checked', String(checked));
            });
            const popup = submenu.getElement();
            popup.classList.add('tw-script-view-submenu');
            popup.setAttribute('aria-label', label);
            const {clientWidth, clientHeight} = document.documentElement;
            const {left, right} = root.getBoundingClientRect();
            const {top} = trigger.getBoundingClientRect();
            // Reserve room for the action list so opening it does not cover the root menu.
            const cascade = choices.some(choice => choice.children?.length);
            if (cascade || parentCleanups) {
                const side = root.dataset.submenuSide ?? (left > clientWidth - right ? 'left' : 'right');
                const space = side === 'left' ? left : clientWidth - right;
                popup.dataset.submenuSide = side;
                popup.style.maxInlineSize = `min(100vw, ${Math.max(160, space / (cascade ? 2 : 1))}px)`;
            }
            const {width, height} = popup.getBoundingClientRect();
            const placeLeft = popup.dataset.submenuSide ? popup.dataset.submenuSide === 'left' :
                rtl ? left >= width : right + width > clientWidth && left >= width;
            const x = placeLeft ? left - width + 1 : right - 1;
            popup.style.left = `${Math.max(0, Math.min(x, clientWidth - width))}px`;
            popup.style.top = `${Math.max(0, Math.min(top, clientHeight - height))}px`;
            popup.addEventListener('keydown', event => {
                if (event.key !== backKey && event.key !== 'Escape') return;
                event.preventDefault();
                event.stopPropagation();
                closeSubmenu(true);
                menu.setHighlightedIndex(index);
            }, true);
            choices.forEach(({text, children}, childIndex) => {
                if (children?.length) attachSubmenu({ContextMenu, WidgetDiv}, submenu, childIndex,
                    {label: String(text), choices: children}, rtl, owner, undefined, cleanups);
            });
            trigger.setAttribute('aria-expanded', 'true');
        }
        if (focus) {
            submenu.getElement().focus();
            const checked = choices.findIndex(choice => choice.enabled && choice.checked);
            submenu.setHighlightedIndex(checked >= 0 ? checked : choices.findIndex(choice => choice.enabled));
        }
    }

    trigger.addEventListener('pointerenter', () => openSubmenu(false));
    root.addEventListener('pointerover', event => {
        if (!trigger.contains(event.target as Node)) closeSubmenu(true);
    });
    root.addEventListener('keydown', event => {
        if (event.defaultPrevented) return;
        if (event.key === nextKey && trigger.contains(document.getElementById(root.getAttribute('aria-activedescendant')!))) {
            event.preventDefault();
            event.stopPropagation();
            openSubmenu(true);
        } else if (['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
            closeSubmenu();
        } else if (event.key === 'Escape' || event.key === 'Tab') {
            close();
        }
    }, true);
    item.performActionInternal = () => {
        openSubmenu(true);
        return true;
    };
    item.handleContextMenu = () => {};

    // Child menus live only as long as their parent popup, even if the root stays open.
    if (parentCleanups) {
        parentCleanups.push(closeSubmenu);
        return close;
    }
    const dispose = WidgetDiv.dispose_;
    WidgetDiv.dispose_ = () => {
        closeSubmenu();
        onDispose?.();
        dispose?.();
    };
    return close;
}
