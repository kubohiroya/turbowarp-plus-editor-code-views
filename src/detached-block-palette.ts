import React from 'react';
import ReactDOM from 'react-dom';
import Palette from './detached-block-palette-view.tsx';
import PaletteEditorPanel from './palette-editor-panel.tsx';
import type {PaletteExtensionCategory} from './palette-source-tree.ts';
import type {PaletteSourceGroup} from './block-palette-editor.tsx';
import type {SavedPaletteLayouts} from './palette-layout.ts';
import type {PaletteMirrorPort} from './palette-mirror.ts';
import type {PaletteGroups, PaletteGroupsOrder} from './palette-category-groups.ts';

type Point = {x: number; y: number};
type PaletteCategory = {id: string; label: string; color?: string; image?: string};
export type PaletteItem = {
    label: string;
    preview?: SVGSVGElement;
    disabled?: boolean;
    insert?(point?: Point): void;
    /**
     * Add the block under the pointer and hand it to the code's own drag, which snaps it and takes it back when it
     * is dropped outside. `down` is the press, `move` the move that starts the drag, `grab` the pressed point within the preview.
     */
    drag?(down: MouseEvent | TouchEvent, move: MouseEvent | TouchEvent, grab: Point): void;
};

/** The groups of the editor's palette, which the detached one shows the same way, and the order and pins they share. */
export type PaletteGrouping = {groups: PaletteGroups; order: PaletteGroupsOrder};

export type PaletteEditorPort = {
    /** Every block group that the project has, those of its extensions included. */
    groups(): PaletteSourceGroup[];
    /** The palettes of the project, with the one that this code shows as the active one. */
    layouts(): SavedPaletteLayouts | undefined;
    change(saved: SavedPaletteLayouts): void;
    manageExtensions?(): void;
    describeExtension?(id: string): Promise<string | undefined>;
    extensionCategories?(): Promise<readonly PaletteExtensionCategory[]>;
};

export type PaletteSource = {
    surface: SVGSVGElement;
    categories(): PaletteCategory[];
    grouping?(): PaletteGrouping | undefined;
    read(id: string): PaletteItem[];
    subscribe(refresh: () => void): () => void;
    setDetached(detached: boolean): void;
    /** The palette's parts, to show it once more in the same window. */
    mirror?: PaletteMirrorPort;
    /** What the block palette editor needs to arrange the palettes of this code. */
    editor?: PaletteEditorPort;
    /** While set, a block of the code dropped on this element is deleted, as on the palette in the code. */
    setDropArea?(area: HTMLElement | undefined): void;
};

type PaletteWindowOptions = {
    locale: string;
    categoryIcons: Readonly<Record<string, string>>;
    decorate(document: Document): () => void;
};

const sources = new Map<object, PaletteSource>();
const opened = new WeakMap<PaletteSource, {popup: Window; close(): void}>();
const dragType = 'application/x-tw-plus-palette-block';

export function openDetachedBlockPalette(workspace: object, {locale, categoryIcons, decorate}: PaletteWindowOptions) {
    const source = sources.get(workspace);
    const owner = source?.surface.ownerDocument.defaultView;
    if (!owner) return;
    const existing = opened.get(source);
    if (existing && !existing.popup.closed) {
        existing.popup.focus();
        return;
    }
    const popup = owner.open('about:blank', '', 'popup,width=720,height=440');
    if (!popup) return;
    const doc = popup.document;
    doc.title = /^ja(?:-|$)/i.test(locale) ? 'ブロックパレット' : 'Block palette';
    const undecorate = decorate(doc);
    const mount = doc.createElement('div');
    doc.body.append(mount);
    const events = new AbortController();
    let drag: PaletteItem | undefined;

    const close = () => {
        if (events.signal.aborted) return;
        events.abort();
        drag = undefined;
        opened.delete(source);
        ReactDOM.unmountComponentAtNode(mount);
        source.setDetached(false);
        undecorate();
        if (!popup.closed) popup.close();
    };
    opened.set(source, {popup, close});
    popup.addEventListener('pagehide', close, {signal: events.signal});
    owner.addEventListener('pagehide', close, {signal: events.signal});
    source.surface.addEventListener('dragover', event => {
        if (!drag || !event.dataTransfer?.types.includes(dragType)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
    }, {signal: events.signal});
    source.surface.addEventListener('drop', event => {
        if (!drag || !event.dataTransfer?.getData(dragType)) return;
        event.preventDefault();
        drag.insert({x: event.clientX, y: event.clientY});
        drag = undefined;
    }, {signal: events.signal});
    try {
        source.setDetached(true);
        ReactDOM.render(React.createElement(Palette, {
            source, locale, categoryIcons, close,
            startDrag(item, data) {
                drag = item;
                data.effectAllowed = 'copy';
                data.setData(dragType, 'block');
            },
            endDrag() { drag = undefined; }
        }), mount);
    } catch (error) {
        close();
        throw error;
    }
}

type MountedPalette = {mount: HTMLElement; sourcesChanged(): void};
let mounted: MountedPalette | undefined;

export type BlockPaletteOptions = Pick<PaletteWindowOptions, 'locale' | 'categoryIcons'> & {
    /** The code in use, whose blocks are listed. */
    getWorkspace(): object | undefined;
    /** Whether the palettes can be arranged at first, or only used, and what is told when that changes. */
    editing?: boolean;
    onEditing?(editing: boolean): void;
};

/**
 * Show the block palette editor inside `mount`: every block group of the project, the palettes made of them, and the
 * chosen palette with blocks that can be dragged into the code in use. The palettes in the code areas stay. The page has
 * one: a second call takes the place of the first.
 */
export function mountBlockPalette(mount: HTMLElement, {locale, categoryIcons, getWorkspace, editing = true, onEditing}: BlockPaletteOptions) {
    const doc = mount.ownerDocument;
    let shown: PaletteSource | undefined;
    let latest: PaletteSource | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let drag: PaletteItem | undefined;
    const events = new Map<PaletteSource, AbortController>();
    const visible = (source: PaletteSource | undefined) => Boolean(source?.surface.isConnected &&
        source.surface.getClientRects().length);
    const pick = () => {
        const active = sources.get(getWorkspace());
        if (visible(active)) return active;
        return visible(latest) ? latest : [...sources.values()].find(visible);
    };
    const draw = () => {
        shown = pick();
        latest = shown ?? latest;
        ReactDOM.render(React.createElement(PaletteEditorPanel, {
            source: shown, locale, categoryIcons, editing,
            onEditing(next) {
                editing = next;
                onEditing?.(next);
                draw();
            },
            startDrag(item, data) {
                drag = item;
                data.effectAllowed = 'copy';
                data.setData(dragType, 'block');
            },
            endDrag() { drag = undefined; }
        }), mount);
    };
    // The code in use changes with a press or a key in any window of the editor. Look once the press is handled.
    const check = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
            sourcesChanged();
            if (pick() !== shown) draw();
        }, 60);
    };
    const documents = new Map<Document, AbortController>();
    const watch = (target: Document) => {
        if (documents.has(target)) return;
        const controller = new AbortController();
        documents.set(target, controller);
        for (const type of ['pointerup', 'click', 'keyup']) {
            target.addEventListener(type, check, {capture: true, signal: controller.signal});
        }
    };
    function sourcesChanged() {
        for (const [source, controller] of events) {
            if ([...sources.values()].includes(source)) continue;
            controller.abort();
            events.delete(source);
        }
        for (const source of sources.values()) {
            watch(source.surface.ownerDocument);
            if (events.has(source)) continue;
            const controller = new AbortController();
            events.set(source, controller);
            opened.get(source)?.close();
            source.setDropArea?.(mount);
            // A palette in another window than the code uses the browser's own drag between windows.
            source.surface.addEventListener('dragover', event => {
                if (!drag || !event.dataTransfer?.types.includes(dragType)) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = 'copy';
            }, {signal: controller.signal});
            source.surface.addEventListener('drop', event => {
                if (!drag || !event.dataTransfer?.getData(dragType)) return;
                event.preventDefault();
                drag.insert?.({x: event.clientX, y: event.clientY});
                drag = undefined;
            }, {signal: controller.signal});
        }
    }
    const previous = mounted;
    const mine: MountedPalette = mounted = {mount, sourcesChanged: check};
    if (previous) ReactDOM.unmountComponentAtNode(previous.mount);
    watch(doc);
    sourcesChanged();
    draw();
    return {edit(next: boolean) {
        editing = next;
        draw();
    }, dispose() {
        clearTimeout(timer);
        for (const controller of [...events.values(), ...documents.values()]) controller.abort();
        ReactDOM.unmountComponentAtNode(mount);
        if (mounted !== mine) return;
        mounted = undefined;
        for (const source of sources.values()) source.setDropArea?.(undefined);
    }};
}

/**
 * Shows the block palette editor for one code in `mount`, beside a panel that {@link mountBlockPalette} may show.
 * Returns the function that removes it.
 */
export function editBlockPalette(workspace: object, mount: HTMLElement, options: Omit<BlockPaletteOptions, 'getWorkspace' | 'editing'> &
    {horizontal: boolean; onHorizontal(horizontal: boolean): void}): () => void {
    const source = sources.get(workspace);
    if (!source) return () => {};
    source.setDropArea?.(mount);
    ReactDOM.render(React.createElement(PaletteEditorPanel, {
        ...options, source, editing: true, onEditing: editing => options.onEditing?.(editing),
        // In the window of the code its blocks are dragged by Scratch Blocks itself.
        startDrag() {}, endDrag() {}
    }), mount);
    return () => {
        ReactDOM.unmountComponentAtNode(mount);
        source.setDropArea?.(mounted?.mount);
    };
}

function registerDetachedBlockPalette(workspace: object, source: PaletteSource) {
    sources.set(workspace, source);
    mounted?.sourcesChanged();
    return () => {
        opened.get(source)?.close();
        sources.delete(workspace);
        mounted?.sourcesChanged();
    };
}

export function connectDetachedBlockPalette({blocks, workspace, flyout, menu, categories, grouping, show, setDetached, editor, mirror, borrow}: {
    blocks: any;
    workspace: any;
    flyout: any;
    menu: HTMLElement;
    /** Every category, members of groups included, in the palette's order. */
    categories(): PaletteCategory[];
    /** The palette's groups, so the detached palette opens them in child palettes too. */
    grouping?(): PaletteGrouping | undefined;
    show(id: string): void;
    setDetached(detached: boolean): void;
    editor?: PaletteEditorPort;
    mirror?: PaletteMirrorPort;
    /** Lets `read` use the flyout of the code's own palette, then puts back what it showed. */
    borrow?<T>(read: () => T): T;
}) {
    const surface: SVGSVGElement = workspace.getParentSvg();
    const ns = 'http://www.w3.org/2000/svg';
    const win = surface.ownerDocument.defaultView;
    const placement = (point?: Point) => {
        const bounds = surface.getBoundingClientRect();
        const matrix = workspace.getCanvas().getScreenCTM();
        if (!matrix || !bounds.width || !bounds.height) return;
        const position = surface.createSVGPoint();
        position.x = point?.x ?? bounds.left + bounds.width / 2;
        position.y = point?.y ?? bounds.top + bounds.height / 2;
        return position.matrixTransform(matrix.inverse());
    };
    const lastRead = new Map<string, PaletteItem[]>();
    let refreshed: (() => void) | undefined;
    let area: HTMLElement | undefined;
    let fromPalette = false;
    const {isDeleteArea} = workspace;
    const within = (element: HTMLElement, {clientX, clientY}: MouseEvent) => {
        const {left, top, right, bottom} = element.getBoundingClientRect();
        return clientX >= left && clientX <= right && clientY >= top && clientY <= bottom;
    };
    const unmark = () => area?.removeAttribute('data-palette-deleting');
    const disconnect = registerDetachedBlockPalette(workspace, {
        surface, categories, grouping, setDetached, editor, mirror,
        setDropArea(element) {
            unmark();
            area = element;
            if (!element) {
                if (workspace.isDeleteArea === onPalette) workspace.isDeleteArea = isDeleteArea;
                return;
            }
            workspace.isDeleteArea = onPalette;
        },
        read(id) {
            // The flyout holds the block that is being dragged out of it. Read again once it is dropped.
            if (workspace.isDragging()) {
                win.setTimeout(() => refreshed?.(), 200);
                return lastRead.get(id) ?? [];
            }
            const items = borrow ? borrow(() => readItems(id)) : readItems(id);
            lastRead.set(id, items);
            return items;
        },
        subscribe(refresh) {
            refreshed = refresh;
            const observer = new win.MutationObserver(refresh);
            observer.observe(menu, {childList: true, subtree: true, characterData: true});
            const onChange = event => {
                if (event.type?.startsWith('var_')) refresh();
            };
            workspace.addChangeListener(onChange);
            return () => {
                if (refreshed === refresh) refreshed = undefined;
                observer.disconnect();
                workspace.removeChangeListener(onChange);
            };
        }
    });
    function readItems(id: string) {
        show(id);
        const items: PaletteItem[] = [];
        for (const button of flyout.buttons_) {
            if (button.getIsCategoryLabel()) continue;
            const callback = button.callback_;
            items.push({label: blocks.utils.replaceMessageReferences(button.getText()), ...(callback && {insert() {
                if (!placement()) return;
                surface.ownerDocument.defaultView.focus();
                callback(button);
            }})});
        }
        for (const block of flyout.workspace_.getTopBlocks(true)) {
            const original: SVGGElement = block.getSvgRoot();
            // The code does not draw the blocks beyond the edge of its list, which this list shows as well.
            const {display} = original.style;
            original.style.display = '';
            const {x, y, width, height} = original.getBBox();
            const graphic = original.cloneNode(true) as SVGGElement;
            original.style.display = display;
            if (!width || !height) continue;
            const preview = original.ownerDocument.createElementNS(ns, 'svg');
            preview.setAttribute('viewBox', [x, y, width, height].join(' '));
            preview.setAttribute('width', String(width));
            preview.setAttribute('height', String(height));
            graphic.removeAttribute('transform');
            preview.append(graphic);
            const xml = blocks.Xml.blockToDom(block, true);
            const label = block.toString();
            items.push({label, preview, disabled: Boolean(block.disabled), drag(down, move, grab) {
                // The code does not draw a block that is made out of its view, as one under the pointer would be. So
                // the block is made in the middle, as if pressed there, and the first move takes it to the pointer.
                const bounds = surface.getBoundingClientRect();
                const clientX = bounds.left + bounds.width / 2;
                const clientY = bounds.top + bounds.height / 2;
                const position = placement({x: clientX, y: clientY});
                if (!position) return;
                const press = {
                    type: down.type, target: down.target, clientX, clientY, button: 0, buttons: 1,
                    ...('changedTouches' in down && {touches: down.touches, changedTouches: down.changedTouches}),
                    preventDefault() {}, stopPropagation() {}
                };
                workspace.cancelCurrentGesture();
                // The end of the drag closes the group, so one undo takes the block away again.
                blocks.Events.setGroup(true);
                try {
                    const inserted = blocks.Xml.domToBlock(xml.cloneNode(true), workspace);
                    inserted.moveBy(position.x - x - grab.x, position.y - y - grab.y);
                    fromPalette = true;
                    workspace.startDragWithFakeEvent(press, inserted);
                    // Before the next move, so that the block does not flash in the middle.
                    // Blockly reads the place of a touch from the event itself.
                    blocks.Touch.setClientFromTouch(move);
                    workspace.currentGesture_?.handleMove(move);
                    blocks.longStop_();
                } catch (error) {
                    fromPalette = false;
                    blocks.Events.setGroup(false);
                    throw error;
                }
            }, insert(point) {
                const position = placement(point);
                if (!position) return;
                const previous = blocks.Events.getGroup();
                blocks.Events.setGroup(true);
                try {
                    const inserted = blocks.Xml.domToBlock(xml.cloneNode(true), workspace);
                    inserted.moveBy(position.x, position.y);
                } finally {
                    blocks.Events.setGroup(previous);
                }
            }});
        }
        return items;
    }
    function onPalette(this: unknown, event: MouseEvent) {
        const over = area?.ownerDocument === surface.ownerDocument && within(area, event);
        if (!over) fromPalette = false;
        if (area && over && !fromPalette && !area.hasAttribute('data-palette-deleting')) {
            area.setAttribute('data-palette-deleting', '');
            for (const type of ['pointerup', 'pointercancel', 'touchend', 'touchcancel']) {
                area.ownerDocument.addEventListener(type, () => setTimeout(unmark), {capture: true, once: true});
            }
        } else if (!over) unmark();
        return over ? blocks.DELETE_AREA_TOOLBOX : isDeleteArea.call(workspace, event);
    }
    return () => {
        disconnect();
        unmark();
        if (workspace.isDeleteArea === onPalette) workspace.isDeleteArea = isDeleteArea;
    };
}

export function installGestureOwnerDocument(blocks) {
    const prototype = blocks.Gesture.prototype;
    const bind = prototype.bindMouseEvents;
    prototype.bindMouseEvents = function (event) {
        const inputDocument = event.target?.ownerDocument;
        bind.call(this, event);
        if (!inputDocument || inputDocument === document) return;
        // Move the registered handlers so Blockly's gesture cleanup still owns them.
        for (const binding of [...this.onMoveWrapper_, ...this.onUpWrapper_]) {
            const [node, type, handler] = binding;
            node.removeEventListener(type, handler, false);
            inputDocument.addEventListener(type, handler, {passive: false});
            binding[0] = inputDocument;
        }
    };
    const dragger = blocks.BlockDragger.prototype;
    const start = dragger.startBlockDrag;
    const dispose = dragger.dispose;
    const inlineDrags = new WeakSet();
    dragger.startBlockDrag = function (...args) {
        const block = this.draggingBlock_;
        if (block.useDragSurface_ && block.getSvgRoot().ownerDocument !== document) {
            // The optimized drag surface looks up its injection container in the opener.
            block.useDragSurface_ = false;
            inlineDrags.add(this);
        }
        return start.apply(this, args);
    };
    dragger.dispose = function () {
        if (inlineDrags.delete(this)) this.draggingBlock_.useDragSurface_ = true;
        return dispose.call(this);
    };
}

export function moveBlockWidgets(blocks, target: Document) {
    const widgets = [blocks.WidgetDiv.DIV, blocks.DropDownDiv.DIV, blocks.Tooltip.DIV]
        .filter(widget => widget && widget.ownerDocument !== target);
    if (!widgets.length) return;
    blocks.hideChaff();
    target.body.append(...widgets);
}
