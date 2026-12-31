// SPDX-License-Identifier: MPL-2.0
/**
 * A second block palette for the same code, in an element of the host's choice. It is made of the parts of the palette in
 * the code: the row of categories, child palettes for groups, and Scratch Blocks flyouts for the blocks. So fields, check
 * boxes, buttons, the search, a press that runs a block and a drag into the code all work as they do there.
 */
import {attachKeptOpenFlyouts, ownClipPath} from './kept-open-flyouts.ts';
import {attachPaletteCategoryGroups} from './palette-category-groups.ts';
import type {PaletteCategory, PaletteGroups, PaletteGroupsOrder} from './palette-category-groups.ts';
import {attachPaletteCategorySearch, paletteSearchHeight} from './palette-category-search.ts';
import {attachPaletteDropdownResize, defaultDropdownSize} from './palette-dropdown-resize.ts';

type Size = {width: number; height: number};
type ToolboxCategory = PaletteCategory & {getContents(): unknown};

/** What the palette in the code shares with its mirror. */
export interface PaletteMirrorPort {
    blocks: any;
    workspace: any;
    /** The categories of the palette, in its order, members of groups included. */
    categories(): ToolboxCategory[];
    groups(): PaletteGroups;
    order(): PaletteGroupsOrder;
    /** How the shown layout is applied: what is always open, the folders, the set sizes and the separators. */
    applied(): {pinned: ReadonlySet<string>; folders: ReadonlySet<string>; sizes: ReadonlyMap<string, Partial<Size>>;
        /** The layout's item each category stands for. */
        placed?: ReadonlyMap<string, string>; separatorsBefore: Iterable<string | null>} | undefined;
    contents(category: ToolboxCategory): unknown[];
    /** Lays out only what matches the search. */
    layoutMatches(flyout: any, contents: any[], gaps: number[], query: string, emptyLabel: string, layout: Function): void;
    locale(): string;
    /** Lets the project know of what is done in a flyout. Returns what ends that. */
    listen(flyout: any): () => void;
    /** Calls back while a block is dragged out of the flyout. */
    onDragExit(flyout: any, moved: (event: {clientX: number; clientY: number}) => void): void;
    /** Told after the palette is drawn again. */
    subscribe(drawn: () => void): () => void;
}

export interface PaletteMirrorOptions {
    /** Keeps the size of the window of a layout's item that is always open, dragged by its corner. */
    onSize?(key: string, size: Size): void;
    /** Keeps the window of a layout's item open, or lets it close. Without it, as for the locked palette, there is no 📌. */
    onPin?(key: string, pinned: boolean): void;
    /** How much larger the blocks are than in the code's palette. */
    zoom?: number;
    /** Puts the categories in a column whose windows open beside them, rather than in a row whose windows drop down. */
    vertical?: boolean;
}

export function attachPaletteMirror(container: HTMLElement, port: PaletteMirrorPort, {onSize, onPin, zoom = 1, vertical = false}: PaletteMirrorOptions = {}) {
    const {blocks, workspace} = port;
    const doc = container.ownerDocument;
    const win = doc.defaultView!;
    const events = new AbortController();
    const {signal} = events;
    const listeners = new Map<any, () => void>();
    const menu = doc.createElement('div');
    menu.className = 'tw-palette-mirror__menu';
    const table = doc.createElement('div');
    table.className = 'scratchCategoryMenu';
    menu.append(table);
    container.append(menu);
    container.toggleAttribute('data-vertical', vertical);

    let categories: (ToolboxCategory & {source: ToolboxCategory})[] = [];
    let openId: string | null = null;
    let placed: (Size & {left: number; top: number}) | null = null;
    let scrollBeforeSearch = 0;
    const scrolls = new Map<string, number>();
    const categoryById = (id: string | null) => categories.find(category => category.id_ === id);

    const usualScale: number = workspace.getFlyout()?.getWorkspace().scale ?? workspace.scale;
    /** The code is outside the flyout's own frame, so a dragged block is handed over in client coordinates. */
    const prepare = (flyout: any) => {
        flyout.placeNewBlock_ = (original: any) => {
            const xml = blocks.Xml.blockToDom(original);
            // As in Scratch Blocks, the code does not grow until the drag ends.
            workspace.setResizesEnabled(false);
            const block = blocks.Xml.domToBlock(xml, workspace);
            // The code does not draw a block made out of its view. Make it in the middle, and let the drag, which is
            // measured from the press, take it to where the block was in this list.
            const surface = workspace.getParentSvg().getBoundingClientRect();
            const start = block.getSvgRoot().getBoundingClientRect();
            block.moveBy((surface.left + surface.width / 2 - start.left) / workspace.scale,
                (surface.top + surface.height / 2 - start.top) / workspace.scale);
            const from = original.getSvgRoot().getBoundingClientRect();
            const to = block.getSvgRoot().getBoundingClientRect();
            const gesture = workspace.currentGesture_;
            if (gesture) {
                // The pointer stays on the same part of a block that is larger or smaller in the code.
                const change = 1 - workspace.scale / flyout.workspace_.scale;
                const x = from.left - to.left + (gesture.mouseDownXY_.x - from.left) * change;
                const y = from.top - to.top + (gesture.mouseDownXY_.y - from.top) * change;
                gesture.mouseDownXY_.x -= x;
                gesture.mouseDownXY_.y -= y;
                gesture.currentDragDeltaXY_.x += x;
                gesture.currentDragDeltaXY_.y += y;
            }
            return block;
        };
        flyout.workspace_.scale = usualScale * zoom;
        // Scratch Blocks looks for the element around the code, which this list is not in.
        flyout.workspace_.getInjectionDiv = () => container;
        listeners.set(flyout, port.listen(flyout));
    };
    // Leave vertical swipes to scroll the list, as in the code.
    const isDragTowardWorkspace = (delta: {x: number; y: number}) => {
        const touch = workspace.currentGesture_?.mostRecentEvent_?.type.startsWith('touch');
        return !touch || Math.abs(delta.x) > Math.abs(delta.y) / 2;
    };

    const flyout = new blocks.VerticalFlyout({
        parentWorkspace: workspace, RTL: workspace.RTL, horizontalLayout: false,
        toolboxPosition: workspace.options.toolboxPosition, pathToMedia: workspace.options.pathToMedia
    });
    const panel: SVGSVGElement = flyout.createDom('svg');
    panel.classList.add('tw-palette-mirror__list');
    ownClipPath(panel);
    container.append(panel);
    const measuredWidth = flyout.getWidth.bind(flyout);
    const resizer = attachPaletteDropdownResize(panel, () => flyout.position());
    const width = () => {
        const requested = resizer.size?.width ?? Math.max(defaultDropdownSize.width, measuredWidth()) * Math.max(1, zoom);
        return Math.max(1, Math.min(requested, container.clientWidth - (vertical ? menu.offsetWidth : 0) - 8));
    };
    flyout.getWidth = () => openId === null ? measuredWidth() : width();
    flyout.isDragTowardWorkspace = isDragTowardWorkspace;
    flyout.position = () => {
        const category = categoryById(openId);
        if (!category || !flyout.isVisible()) return;
        const bounds = container.getBoundingClientRect();
        const anchor = groups.anchorOf(category).getBoundingClientRect();
        const listWidth = width();
        let top = menu.offsetHeight;
        const requestedHeight = resizer.size?.height ?? defaultDropdownSize.height;
        let height = Math.max(0, Math.min(requestedHeight, container.clientHeight - top - 4));
        if (vertical) {
            // Beside its icon, moved up as far as it needs to fit. Its corner stays under the pointer while it is resized.
            const held = resizer.left === undefined ? undefined : placed?.top;
            height = Math.max(0, Math.min(requestedHeight, container.clientHeight - (held ?? 0) - 4));
            top = held ?? Math.max(0, Math.min(anchor.top - bounds.top, container.clientHeight - height - 4));
        }
        const preferred = resizer.left ?? (workspace.RTL ? anchor.right - listWidth : anchor.left) - bounds.left;
        const left = vertical ? workspace.RTL ? container.clientWidth - menu.offsetWidth - listWidth : menu.offsetWidth : Math.min(Math.max(0, preferred), Math.max(0, container.clientWidth - listWidth));
        const visible = listWidth > flyout.SCROLLBAR_PADDING && height > paletteSearchHeight + 2 * flyout.SCROLLBAR_PADDING;
        const scrollbar: SVGElement = flyout.scrollbar_.outerSvg_;
        panel.style.visibility = scrollbar.style.visibility = visible ? '' : 'hidden';
        placed = visible ? {left, top, width: listWidth, height} : null;
        resizer.place(placed);
        const pinned = placed && openId !== null && canPin(openId);
        search.place(placed && pinned ? {...placed, width: listWidth - pinRoom} : placed);
        placePin(openId ?? '', pinned ? placed : null, false);
        if (!visible) return;
        flyout.width_ = listWidth;
        flyout.height_ = height - paletteSearchHeight;
        flyout.setBackgroundPath_(listWidth, height);
        panel.setAttribute('width', String(listWidth));
        panel.setAttribute('height', String(height));
        panel.style.transform = `translate(${left}px, ${top}px)`;
        panel.style.opacity = '1';
        flyout.scrollbar_.setOrigin(left, top + paletteSearchHeight);
        flyout.scrollbar_.resize();
    };
    const layout = flyout.layout_;
    flyout.layout_ = (contents: any[], gaps: number[]) => {
        if (openId !== null && search.query) {
            port.layoutMatches(flyout, contents, gaps, search.query, search.emptyLabel, layout);
        } else layout.call(flyout, contents, gaps);
    };
    const search = attachPaletteCategorySearch(panel, port.locale, (query, previous) => {
        const category = categoryById(openId);
        if (!category) return;
        if (!previous) scrollBeforeSearch = flyout.getScrollPos();
        flyout.scrollTarget = null;
        if (query) show(categories.flatMap(item => port.contents(item.source)), 0);
        else show(port.contents(category.source), scrollBeforeSearch);
    });
    function show(contents: unknown[], scroll: number) {
        flyout.show(contents);
        flyout.setScrollPos(scroll);
    }

    // The 📌 at the corner of each window: whether the window stays open is kept with the layout.
    const pinRoom = 22;
    const pins = new Map<boolean, Map<string, HTMLElement>>([[false, new Map()], [true, new Map()]]);
    const keyOf = (id: string) => port.applied()?.placed?.get(id);
    const canPin = (id: string) => Boolean(onPin) && keyOf(id) !== undefined;
    const placePin = (id: string, rect: (Size & {left: number; top: number}) | null, pinned: boolean) => {
        const shown = pins.get(pinned)!;
        // Only one window opens by itself.
        for (const [other, button] of shown) if (other === id ? !rect : !pinned) {
            button.remove();
            shown.delete(other);
        }
        if (!rect || !canPin(id)) return;
        let button = shown.get(id);
        if (!button) {
            const japanese = /^ja(?:-|$)/i.test(port.locale());
            const label = pinned ? japanese ? 'この小窓を閉じられるようにする' : 'Let this window close' :
                japanese ? 'この小窓を開いたままにする' : 'Keep this window open';
            button = doc.createElement('button');
            button.setAttribute('type', 'button');
            button.className = 'tw-palette-window-pin';
            button.setAttribute('aria-pressed', String(pinned));
            button.setAttribute('aria-label', label);
            button.title = label;
            button.addEventListener('click', () => {
                const key = keyOf(id);
                if (key !== undefined) onPin!(key, !pinned);
            }, {signal});
            container.append(button);
            shown.set(id, button);
        }
        const x = rect.left + (workspace.RTL ? 14 : rect.width - 14 - pinRoom);
        button.style.transform = `translate(${x}px, ${rect.top + 5}px)`;
    };
    const isPin = (node: Node) => [...pins.values()].some(shown => [...shown.values()].some(button => button.contains(node)));

    const mark = () => {
        for (const {id_, item_} of categories) {
            if (groups.isGroup(id_)) continue;
            const always = kept.has(id_);
            item_.toggleAttribute('data-palette-always-open', always);
            item_.classList.toggle('categorySelected', openId === id_);
            item_.setAttribute('aria-expanded', String(always || openId === id_));
        }
        groups.syncButtons(openId);
    };
    const close = () => {
        if (openId === null) return;
        scrolls.set(openId, search.query ? scrollBeforeSearch : flyout.getScrollPos());
        resizer.close();
        search.close();
        openId = null;
        placed = null;
        placePin('', null, false);
        flyout.hide();
        mark();
    };
    const open = (category: PaletteCategory) => {
        // Its window is open already, and stays so.
        if (kept.has(category.id_)) {
            close();
            return;
        }
        if (openId === category.id_) {
            flyout.position();
            return;
        }
        close();
        openId = category.id_;
        resizer.open(openId);
        mark();
        show(port.contents((category as typeof categories[number]).source), scrolls.get(openId) ?? 0);
    };

    const groups = attachPaletteCategoryGroups(menu, {
        categories: () => categories,
        horizontal: () => !vertical,
        rtl: workspace.RTL,
        choose: open,
        order: port.order,
        locale: port.locale,
        onChange: () => {
            mark();
            kept.sync();
        },
        inside: node => !!(node as Element | null)?.closest?.('.tw-kept-open-flyout, .tw-palette-dropdown-resize-handle')
    });

    // The corners that resize the lists that are always open.
    const corners = new Map<string, HTMLElement>();
    const live = new Map<string, Size>();
    const corner = (id: string) => {
        const handle = doc.createElement('div');
        handle.className = 'tw-palette-dropdown-resize-handle';
        handle.setAttribute('aria-hidden', 'true');
        handle.style.width = handle.style.height = '18px';
        handle.addEventListener('pointerdown', event => {
            const list = container.querySelector(`[data-kept-open-flyout="${win.CSS.escape(id)}"]`);
            if (event.button !== 0 || !list) return;
            event.preventDefault();
            event.stopPropagation();
            const start = list.getBoundingClientRect();
            const drag = new AbortController();
            const options = {signal: drag.signal};
            handle.setPointerCapture(event.pointerId);
            handle.addEventListener('pointermove', move => {
                live.set(id, {width: Math.max(80, Math.round(start.width + move.clientX - event.clientX)),
                    height: Math.max(64, Math.round(start.height + move.clientY - event.clientY))});
                kept.layout();
            }, options);
            const end = (up: PointerEvent) => {
                drag.abort();
                const size = live.get(id);
                if (up.type === 'pointerup' && size && keyOf(id) !== undefined) onSize?.(keyOf(id)!, size);
                live.delete(id);
                kept.layout();
            };
            for (const type of ['pointerup', 'pointercancel'] as const) handle.addEventListener(type, end, options);
        }, {signal});
        container.append(handle);
        corners.set(id, handle);
        return handle;
    };
    const kept = attachKeptOpenFlyouts({
        blocks, workspace, panel, menu, vertical,
        categories: () => {
            const applied = port.applied();
            if (!applied || !container.getClientRects().length) return [];
            const keep = (category?: typeof categories[number]) => category && applied.pinned.has(category.id_) &&
                !applied.folders.has(category.id_) && !groups.isGroup(category.id_);
            return [...categories.filter(category => keep(category) && groups.shownAs(category.id_) === category.id_),
                ...groups.entries().map(({id, entry, popup}) => ({category: categoryById(id)!, anchor: entry, below: popup}))
                    .filter(place => keep(place.category))];
        },
        contents: category => port.contents((category as typeof categories[number]).source),
        zoom: () => zoom,
        size: category => live.get(category.id_) ?? port.applied()?.sizes.get(category.id_),
        arrange: () => groups.reposition(),
        prepare,
        release: list => {
            listeners.get(list)?.();
            listeners.delete(list);
        },
        placed(id, rect) {
            placePin(id, rect, true);
            if (!rect) {
                corners.get(id)?.remove();
                corners.delete(id);
                return;
            }
            if (!onSize) return;
            (corners.get(id) ?? corner(id)).style.transform =
                `translate(${rect.left + rect.width - 18}px, ${rect.top + rect.height - 18}px)`;
        },
        isDragTowardWorkspace
    });
    prepare(flyout);
    // A press on the track of a list's scrollbar compares the press with the handle, both within the list's frame.
    const {utils} = blocks;
    const {getInjectionDivXY_} = utils;
    const within = (element: Element) => {
        if (!container.contains(element)) return getInjectionDivXY_.call(utils, element);
        const frame = (element.closest('svg')?.previousElementSibling ?? container).getBoundingClientRect();
        const {left, top} = element.getBoundingClientRect();
        return {x: left - frame.left, y: top - frame.top};
    };
    utils.getInjectionDivXY_ = within;
    flyout.init(workspace);
    flyout.scrollbar_.outerSvg_.classList.add('tw-palette-mirror__scrollbar');
    port.onDragExit(flyout, ({clientX, clientY}) => {
        const {left, right, top, bottom} = panel.getBoundingClientRect();
        if (clientX < left || clientX > right || clientY < top || clientY > bottom) close();
    });

    const draw = () => {
        const reopen = search.query ? null : openId;
        groups.close();
        close();
        categories = port.categories().map(source => {
            const row = doc.createElement('div');
            row.className = 'scratchCategoryMenuRow';
            const item = doc.createElement('div');
            item.className = `scratchCategoryMenuItem scratchCategoryId-${source.id_}`;
            item.tabIndex = 0;
            item.setAttribute('role', 'button');
            for (const part of source.item_.querySelectorAll(
                '.scratchCategoryItemBubble, .scratchCategoryItemIcon, .scratchCategoryMenuItemLabel')) {
                if (part.parentElement === source.item_) item.append(part.cloneNode(true));
            }
            row.append(item);
            return {id_: source.id_, name_: source.name_, item_: item, source, getContents: () => source.getContents(),
                setSelected: (selected: boolean) => { item.classList.toggle('categorySelected', selected); }};
        });
        table.replaceChildren(...categories.map(category => category.item_.parentElement!));
        for (const id of port.applied()?.separatorsBefore ?? []) {
            const separator = doc.createElement('div');
            separator.className = 'tw-palette-layout-separator';
            separator.setAttribute('role', 'separator');
            table.insertBefore(separator, categoryById(id)?.item_.parentElement ?? null);
        }
        groups.update(port.groups());
        kept.sync();
        mark();
        const category = categoryById(reopen);
        if (category && groups.shownAs(category.id_) === category.id_) open(category);
    };

    const choose = (target: EventTarget | null) => {
        const category = categories.find(({item_}) => item_.contains(target as Node));
        return category && !groups.isGroup(category.id_) ? category : undefined;
    };
    menu.addEventListener('click', event => {
        const category = choose(event.target);
        if (category) open(category);
    }, {signal});
    menu.addEventListener('keydown', event => {
        if (!['Enter', ' '].includes(event.key)) return;
        const item = categories.find(({item_}) => item_ === event.target);
        if (!item) return;
        event.preventDefault();
        if (groups.isGroup(item.id_)) groups.toggle(item, true);
        else if (openId === item.id_) close();
        else open(item);
    }, {signal});
    menu.addEventListener('scroll', () => {
        kept.layout();
        resizer.followAnchor();
        flyout.position();
    }, {signal});
    menu.addEventListener('wheel', event => {
        if (vertical || event.ctrlKey || event.deltaX || !event.deltaY || menu.scrollWidth <= menu.clientWidth) return;
        event.preventDefault();
        menu.scrollLeft += event.deltaY * (event.deltaMode === 1 ? 16 : 1);
    }, {signal, passive: false});
    doc.addEventListener('pointerdown', event => {
        const target = event.target as Node;
        const {DropDownDiv, WidgetDiv} = blocks;
        if (openId === null || groups.contains(target) || isPin(target) || resizer.contains(target) || search.contains(target) ||
            [menu, panel, flyout.scrollbar_.outerSvg_, DropDownDiv.DIV_ ?? DropDownDiv.DIV, WidgetDiv.DIV]
                .some(element => element?.contains(target))) return;
        close();
    }, {signal, capture: true});
    doc.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || event.isComposing || groups.isOpen() || !container.contains(event.target as Node)) return;
        close();
    }, {signal, capture: true});
    const observer = new win.ResizeObserver(() => {
        kept.sync();
        if (openId !== null) flyout.position();
    });
    observer.observe(container);
    const unsubscribe = port.subscribe(draw);
    draw();

    return {
        /** Draws the palette again after the layout changed. */
        draw,
        zoom(next: number) {
            zoom = next;
            for (const list of [flyout, ...kept.flyouts().values()]) {
                if (!list.isVisible()) {
                    list.workspace_.scale = usualScale * zoom;
                    continue;
                }
                const position = list.getScrollPos();
                list.scrollTarget = null;
                list.workspace_.scale = usualScale * zoom;
                list.workspace_.translate(list.workspace_.scrollX, list.workspace_.scrollY);
                list.position();
                list.setScrollPos(position);
            }
            kept.layout();
        },
        dispose() {
            if (utils.getInjectionDivXY_ === within) utils.getInjectionDivXY_ = getInjectionDivXY_;
            events.abort();
            observer.disconnect();
            container.removeAttribute('data-vertical');
            unsubscribe();
            close();
            groups.dispose();
            kept.dispose();
            for (const stop of listeners.values()) stop();
            for (const handle of corners.values()) handle.remove();
            for (const shown of pins.values()) for (const button of shown.values()) button.remove();
            search.dispose();
            resizer.dispose();
            flyout.dispose();
            panel.remove();
            menu.remove();
        }
    };
}
