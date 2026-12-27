// SPDX-License-Identifier: MPL-2.0
/**
 * Block lists of their own for the groups a palette layout keeps open, in a horizontal palette. Each group set to be
 * always open gets a Scratch Blocks flyout of its own, right under its icon, whose blocks drag into the workspace as
 * the palette's do. Space is added after its icon up to the width of its list, so the icons after it move along and no
 * two lists overlap. Groups that open and close by themselves keep using the palette's own flyout, drawn over
 * these lists. A group kept open inside a folder's child palette gets its list under its entry there, while the child
 * palette is open.
 */

/** The part of a Scratch Blocks toolbox category the lists use. */
export interface KeptOpenCategory {
    id_: string;
    item_: HTMLElement;
    getContents(): unknown;
}

/** Where a list is shown: under `anchor` (the category's own icon by default), from the bottom of `below`. */
export interface KeptOpenPlace {
    category: KeptOpenCategory;
    /** The icon the list hangs under and makes room after; the category's own by default. */
    anchor?: HTMLElement;
    /** What the list starts under; the menu by default. */
    below?: HTMLElement;
}

export interface KeptOpenFlyoutsOptions {
    blocks: any;
    workspace: any;
    /** The palette's own flyout, which stays drawn over the lists. */
    panel: Element;
    menu: HTMLElement;
    /**
     * The categories to keep open now, in the menu's order, or none while the palette is not horizontal; each may say
     * where its list goes.
     */
    categories(): (KeptOpenCategory | KeptOpenPlace)[];
    /** What a list shows for a category: its heading and its blocks. */
    contents(category: KeptOpenCategory): unknown[];
    isDragTowardWorkspace(delta: {x: number; y: number}): boolean;
    /** The size set for a category's list in the block palette editor, which replaces the measured one. */
    size?(category: KeptOpenCategory): {width?: number; height?: number} | undefined;
    /**
     * Called once the space after each icon is made and before the lists are put under their icons: the space widens
     * a child palette a list is in, which can then be placed again to stay in reach.
     */
    arrange?(): void;
    /** Called with each list made, before it shows its blocks, and before it is removed. */
    prepare?(flyout: any): void;
    release?(flyout: any): void;
    /** Where a list was put in its container, or null once it is removed. */
    placed?(id: string, rect: {left: number; top: number; width: number; height: number} | null): void;
    /** How much larger the lists' blocks are than usual, which widens a measured list as well. */
    zoom?(): number;
    /** Whether the icons are in a column. Each list is then beside its icon, with the space made below the icon. */
    vertical?: boolean;
    /** The narrowest and widest a list may be when it is measured. */
    minWidth?: number;
    maxWidth?: number;
}

interface Entry {
    category: KeptOpenCategory;
    anchor: HTMLElement;
    below?: HTMLElement;
    flyout: any;
    svg: SVGSVGElement;
    width: number;
    height: number;
}

const gap = 8;
/** The tallest a list beside its icon is when it is measured. */
const maxHeight = 360;

let clips = 0;
/**
 * Scratch Blocks gives the clip path of every flyout the same ID, so a list would be cut to the shape of the first one
 * in the page, and disappear while that one is hidden. Gives a list a clip path of its own.
 */
export function ownClipPath(svg: SVGSVGElement) {
    const clip = svg.querySelector('clipPath');
    if (!clip?.id) return;
    const clipped = svg.querySelector(`[clip-path="url(#${clip.id})"]`);
    clip.id = `${clip.id}-${++clips}`;
    clipped?.setAttribute('clip-path', `url(#${clip.id})`);
}

export function attachKeptOpenFlyouts({blocks, workspace, panel, menu, categories, contents, isDragTowardWorkspace, size,
    arrange, prepare, release, placed, zoom, vertical = false, minWidth = 140, maxWidth = 360}: KeptOpenFlyoutsOptions) {
    const entries = new Map<string, Entry>();
    let laying = false;

    const contentHeight = (flyout: any) => {
        try {
            const box = flyout.workspace_.getBlocksBoundingBox();
            return (box.y + box.height) * (flyout.workspace_.scale ?? 1) + flyout.MARGIN * 2;
        } catch {
            return 200;
        }
    };
    /** The width of the drawn blocks and headings, with room for the scrollbar; nothing while they are not drawn. */
    const contentWidth = (flyout: any) => {
        try {
            const box = flyout.workspace_.getCanvas().getBBox();
            return Math.ceil((box.x + box.width) * flyout.workspace_.scale + (flyout.MARGIN ?? 12) + 8);
        } catch {
            return 0;
        }
    };
    const place = (entry: Entry) => {
        const {flyout, svg, category, anchor} = entry;
        const container = svg.parentElement;
        if (!container || !anchor.isConnected) return;
        const bounds = container.getBoundingClientRect();
        const item = anchor.getBoundingClientRect();
        const menuRect = (entry.below ?? menu).getBoundingClientRect();
        const left = vertical ? (workspace.RTL ? menuRect.left - entry.width : menuRect.right) - bounds.left :
            item.left - bounds.left;
        const top = (vertical ? item.top : menuRect.bottom) - bounds.top;
        const height = vertical ? entry.height : Math.max(40, Math.min(size?.(category)?.height ?? contentHeight(flyout),
            bounds.bottom - menuRect.bottom - gap));
        flyout.width_ = entry.width;
        flyout.height_ = height;
        flyout.setBackgroundPath_(entry.width, height);
        svg.setAttribute('width', String(entry.width));
        svg.setAttribute('height', String(height));
        svg.style.transform = `translate(${left}px, ${top}px)`;
        svg.style.display = '';
        flyout.scrollbar_?.setOrigin(left, top);
        flyout.scrollbar_?.resize();
        placed?.(category.id_, {left, top, width: entry.width, height});
    };
    /** Widens each kept-open icon's place to its list, then puts every list under its icon. */
    const layout = () => {
        if (laying) return;
        laying = true;
        try {
            for (const entry of entries.values()) {
                const set = size?.(entry.category)?.width;
                const times = zoom?.() ?? 1;
                entry.width = set ?? Math.min(maxWidth * times, Math.max(minWidth, contentWidth(entry.flyout)));
                // The icon keeps its own width and leads its list; the space after it makes room for the list.
                // offsetWidth leaves the margin out, so the margin is not taken away to measure: the menu would narrow
                // for a moment, and the browser would pull a menu scrolled to its end back by that much.
                const item = entry.anchor;
                if (vertical) {
                    const bounds = entry.svg.parentElement?.getBoundingClientRect();
                    const menuRect = (entry.below ?? menu).getBoundingClientRect();
                    const room = bounds ? workspace.RTL ? menuRect.left - bounds.left : bounds.right - menuRect.right : 0;
                    entry.width = Math.max(80, Math.min(entry.width, room - gap));
                    entry.height = Math.max(40, size?.(entry.category)?.height ??
                        Math.min(maxHeight * times, contentHeight(entry.flyout)));
                    const space = `${Math.max(0, entry.height + gap - item.offsetHeight)}px`;
                    if (item.style.marginBlockEnd !== space) item.style.marginBlockEnd = space;
                    continue;
                }
                const margin = `${Math.max(0, entry.width + gap - item.offsetWidth)}px`;
                if (item.style.marginInlineEnd !== margin) item.style.marginInlineEnd = margin;
            }
            if (entries.size) arrange?.();
            for (const entry of entries.values()) place(entry);
        } finally {
            laying = false;
        }
    };
    const show = (entry: Entry) => {
        entry.flyout.show(contents(entry.category));
        entry.flyout.scrollToStart?.();
    };
    const clearSpace = (anchor: HTMLElement) => anchor.style.removeProperty(vertical ? 'margin-block-end' : 'margin-inline-end');
    const remove = (id: string) => {
        const entry = entries.get(id);
        if (!entry) return;
        entries.delete(id);
        clearSpace(entry.anchor);
        release?.(entry.flyout);
        placed?.(id, null);
        entry.flyout.dispose();
        entry.svg.remove();
    };
    const create = ({category, anchor, below}: Required<Pick<KeptOpenPlace, 'anchor'>> & KeptOpenPlace) => {
        const flyout = new blocks.VerticalFlyout({
            parentWorkspace: workspace, RTL: workspace.RTL, horizontalLayout: false,
            toolboxPosition: workspace.options.toolboxPosition, pathToMedia: workspace.options.pathToMedia
        });
        const svg: SVGSVGElement = flyout.createDom('svg');
        svg.classList.add('tw-kept-open-flyout');
        ownClipPath(svg);
        svg.setAttribute('data-kept-open-flyout', category.id_);
        panel.parentNode!.insertBefore(svg, panel);
        flyout.init(workspace);
        prepare?.(flyout);
        flyout.isDragTowardWorkspace = isDragTowardWorkspace;
        const entry: Entry = {category, anchor, below, flyout, svg, width: minWidth, height: 200};
        // Its scrollbar goes at the edge of its own width, not of the palette's flyout.
        flyout.getWidth = () => entry.width;
        // The flyout lays itself out when it is shown or its blocks change; place it under its icon instead.
        flyout.position = () => {
            if (!laying) layout();
        };
        entries.set(category.id_, entry);
        show(entry);
        return entry;
    };
    // Variables and lists are made while the lists are open; show them as the palette's own flyout does.
    const onChange = (event: {type?: string}) => {
        if (!event.type?.startsWith('var_')) return;
        for (const entry of entries.values()) show(entry);
        layout();
    };
    workspace.addChangeListener(onChange);

    return {
        /** Makes the lists follow the categories to keep open, after the palette is drawn or changes mode. */
        sync() {
            const wanted = (workspace.isVisible?.() === false ? [] : categories()).map(place => 'category' in place ?
                {...place, anchor: place.anchor ?? place.category.item_} : {category: place, anchor: place.item_});
            const byId = new Map(wanted.map(place => [place.category.id_, place]));
            for (const [id, entry] of [...entries]) {
                const place = byId.get(id);
                if (!place || place.category !== entry.category) remove(id);
                else if (place.anchor !== entry.anchor) {
                    clearSpace(entry.anchor);
                    entry.anchor = place.anchor;
                }
                if (place && entries.has(id)) entry.below = place.below;
            }
            for (const place of wanted) if (!entries.has(place.category.id_)) create(place);
            layout();
        },
        /** Puts the lists under their icons again, after the menu scrolls or resizes. */
        layout,
        has: (id: string) => entries.has(id),
        /** The lists, by category ID. */
        flyouts: () => new Map([...entries].map(([id, entry]) => [id, entry.flyout])),
        dispose() {
            workspace.removeChangeListener(onChange);
            for (const id of [...entries.keys()]) remove(id);
        }
    };
}
