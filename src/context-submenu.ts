// SPDX-License-Identifier: MPL-2.0

export interface SubmenuOption {
    text: string | Node[];
    enabled: boolean;
    callback(): void;
    /** A choice with this is drawn as a radio item, checked or not. */
    checked?: boolean;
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
    onDispose?: () => void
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
    const close = () => WidgetDiv.hideIfOwner(owner);

    function closeSubmenu(restoreFocus = false) {
        if (!submenu) return;
        const hadFocus = submenu.getElement().contains(document.activeElement);
        submenu.dispose();
        submenu = undefined;
        trigger.setAttribute('aria-expanded', 'false');
        if (restoreFocus && hadFocus) root.focus();
    }

    function openSubmenu(focus: boolean) {
        if (!submenu) {
            submenu = ContextMenu.populate_(choices.map(choice => ({
                ...choice,
                callback() {
                    close();
                    choice.callback();
                }
            })), rtl);
            ContextMenu.createWidget_(submenu);
            choices.forEach(({checked}, choiceIndex) => {
                if (typeof checked !== 'boolean') return;
                const option = submenu!.getChildAt(choiceIndex);
                option.setCheckable(true);
                option.setChecked(checked);
                const element = option.getElement();
                element.setAttribute('role', 'menuitemradio');
                element.setAttribute('aria-checked', String(checked));
            });
            const popup = submenu.getElement();
            popup.classList.add('tw-script-view-submenu');
            popup.setAttribute('aria-label', label);
            const {clientWidth, clientHeight} = document.documentElement;
            const {width, height} = popup.getBoundingClientRect();
            const {left, right} = root.getBoundingClientRect();
            const {top} = trigger.getBoundingClientRect();
            const placeLeft = rtl ? left >= width : right + width > clientWidth && left >= width;
            const x = placeLeft ? left - width + 1 : right - 1;
            popup.style.left = `${Math.max(0, Math.min(x, clientWidth - width))}px`;
            popup.style.top = `${Math.max(0, Math.min(top, clientHeight - height))}px`;
            popup.addEventListener('keydown', event => {
                if (event.key !== backKey && event.key !== 'Escape') return;
                event.preventDefault();
                event.stopPropagation();
                closeSubmenu(true);
            }, true);
            trigger.setAttribute('aria-expanded', 'true');
        }
        if (focus) {
            submenu.getElement().focus();
            submenu.setHighlightedIndex(Math.max(0, choices.findIndex(choice => choice.checked)));
        }
    }

    trigger.addEventListener('pointerenter', () => openSubmenu(false));
    root.addEventListener('pointerover', event => {
        if (!trigger.contains(event.target as Node)) closeSubmenu(true);
    });
    root.addEventListener('keydown', event => {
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

    const dispose = WidgetDiv.dispose_;
    WidgetDiv.dispose_ = () => {
        closeSubmenu();
        onDispose?.();
        dispose?.();
    };
    return close;
}
