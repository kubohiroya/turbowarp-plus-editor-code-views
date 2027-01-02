import {exportScript, importScriptWithReceipt, type BlockImportReceipt, type TargetPort, type VMPort}
    from '@kubohiroya/turbowarp-plus-editor-script-transfer';
import {uncull} from './culled-scripts.ts';

type Destination = {element: HTMLElement; workspace; target: TargetPort};
type TabDestination = {element: HTMLElement; target: TargetPort};
type Point = {x: number; y: number};
type StartDrag = (dragger) => void;
const sources = new WeakMap<object, StartDrag>();
const installed = new WeakSet<object>();
const onDragDisposed = new WeakMap<object, () => void>();

function installDragStart(blocks) {
    const prototype = blocks.BlockDragger.prototype;
    if (installed.has(prototype)) return;
    installed.add(prototype);
    const {startBlockDrag, dispose} = prototype;
    prototype.startBlockDrag = function (...args) {
        sources.get(this.workspace_)?.(this);
        return startBlockDrag.apply(this, args);
    };
    prototype.dispose = function (...args) {
        onDragDisposed.get(this)?.();
        return dispose.apply(this, args);
    };
}

function finishAtSource(blocks, workspace, gesture, group: string) {
    const {x, y} = gesture.mouseDownXY_;
    const block = gesture.blockDragger_.draggingBlock_;
    const connections = gesture.blockDragger_.draggedConnectionManager_;
    const {isDeleteArea, isInsideBlocksArea} = workspace;
    const {wouldConnectBlock} = connections;
    const {scheduleSnapAndBump} = block;
    const redo = workspace.redoStack_.slice();
    // Finish the native gesture at its origin. A detached stack is reconnected by undoing
    // just the drag's event group, before releasing the workspace to another tab. The undo may
    // finish later, when an undo provider runs it.
    workspace.isDeleteArea = () => blocks.DELETE_AREA_NONE;
    workspace.isInsideBlocksArea = () => true;
    connections.wouldConnectBlock = () => false;
    block.scheduleSnapAndBump = () => {};
    try {
        const Mouse = workspace.getInjectionDiv().ownerDocument.defaultView.MouseEvent;
        gesture.handleUp(new Mouse('mouseup', {clientX: x, clientY: y}));
        blocks.Events.fireNow_();
        if (group && workspace.undoStack_.at(-1)?.group === group) {
            workspace.undo(false);
            blocks.Events.fireNow_();
            workspace.redoStack_ = redo;
        }
    } finally {
        workspace.isDeleteArea = isDeleteArea;
        workspace.isInsideBlocksArea = isInsideBlocksArea;
        connections.wouldConnectBlock = wouldConnectBlock;
        block.scheduleSnapAndBump = scheduleSnapAndBump;
    }
}

function positionIn(destination: Destination, {x, y}: Point) {
    const svg = destination.workspace.getParentSvg();
    const matrix = destination.workspace.getCanvas().getScreenCTM();
    if (!matrix) return;
    const point = svg.createSVGPoint();
    point.x = x;
    point.y = y;
    const position = point.matrixTransform(matrix.inverse());
    if (Number.isFinite(position.x) && Number.isFinite(position.y)) {
        return {x: Math.round(destination.workspace.RTL ? -position.x : position.x), y: Math.round(position.y)};
    }
}

/**
 * A translucent picture of the script that a drop would copy, drawn in the view under the
 * pointer. The dragged block itself is clipped by the pane or window that it started in.
 */
function createGhost(root: SVGElement) {
    const picture = root.cloneNode(true) as SVGElement;
    uncull(picture);
    // The copy must not be found as a block, and filters belong to the source document.
    for (const element of [picture, ...picture.querySelectorAll('*')]) {
        for (const name of ['id', 'data-id', 'filter', 'tabindex']) element.removeAttribute(name);
    }
    picture.removeAttribute('transform');
    picture.classList.remove('blocklySelected', 'blocklyDragging');
    picture.dataset.blockDragGhost = '';
    picture.setAttribute('aria-hidden', 'true');
    picture.style.opacity = '0.8';
    picture.style.pointerEvents = 'none';
    let shown = picture;
    return {
        show({workspace}: Destination, {x, y}: Point) {
            const canvas = workspace.getCanvas() as SVGElement;
            const layer = canvas.parentNode!;
            if (shown.parentNode !== layer) {
                shown.remove();
                shown = canvas.ownerDocument.importNode(picture, true);
                // Outside the canvas, whose bounds decide how far the view scrolls.
                layer.insertBefore(shown, canvas.nextSibling);
            }
            shown.setAttribute('transform',
                `${canvas.getAttribute('transform') ?? ''} translate(${workspace.RTL ? -x : x},${y})`);
        },
        hide() { shown.remove(); }
    };
}

export function attachBlockDrag({vm, workspace, ScratchBlocks: blocks, onError, prepareImport}: {
    vm: VMPort; workspace; ScratchBlocks; onError(error: unknown): void;
    prepareImport(target: TargetPort): (receipt: BlockImportReceipt) => void;
}) {
    const destinations = new Set<Destination>();
    const windowOffsets = new WeakMap<Window, Point>();
    let disposed = false;
    let clearDrag: (() => void) | undefined;

    function windowPoint(event: MouseEvent, source: Document, destination: Document): Point | undefined {
        if (source === destination) return {x: event.clientX, y: event.clientY};
        const host = source.defaultView;
        const child = destination.defaultView;
        if (!host || !child || (event.clientX >= 0 && event.clientX < host.innerWidth &&
                event.clientY >= 0 && event.clientY < host.innerHeight)) return;
        // A browser may continue to deliver mouse input to the pressed window. Prefer a
        // measured viewport offset, accounting for browser chrome around a popup.
        const measured = windowOffsets.get(child);
        const border = (child.outerWidth - child.innerWidth) / 2;
        const x = measured?.x ?? border;
        const y = measured?.y ?? child.outerHeight - child.innerHeight - border;
        return {x: event.screenX - child.screenX - x, y: event.screenY - child.screenY - y};
    }

    const current = (destination: Destination | TabDestination) => !disposed &&
        ('workspace' in destination ? destinations.has(destination) : destination.element.dataset.paletteDropTarget === destination.target.id) &&
        destination.element.isConnected && vm.runtime.getTargetById(destination.target.id) === destination.target;

    function tabAt(event: MouseEvent, document: Document): TabDestination | undefined {
        const hit = document.elementFromPoint(event.clientX, event.clientY);
        const tab = hit?.closest<HTMLElement>('[data-palette-drop-target]');
        const id = tab?.dataset.paletteDropTarget;
        if (!id || hit.closest('.dv-default-tab-action')) return;
        const target = vm.runtime.getTargetById(id);
        if (target && target !== vm.editingTarget) return {element: tab, target};
    }

    // A background tab has no canvas. Find a free column once, when the pointer is released.
    function positionOnTab(target: TargetPort): Point {
        const x = Object.values(target.blocks._blocks).reduce((left, block) =>
            block.topLevel && Number.isFinite(block.x) ? Math.max(left, block.x + 240) : left, 32);
        return {x, y: 32};
    }

    /** The view under the pointer, and where a script dropped there goes. */
    function dropAt(event: MouseEvent, document: Document) {
        for (const destination of destinations) {
            const element = destination.element;
            const point = windowPoint(event, document, element.ownerDocument);
            if (!point || !current(destination) ||
                !element.contains(element.ownerDocument.elementFromPoint(point.x, point.y))) continue;
            const position = positionIn(destination, point);
            if (position) return {destination, position};
        }
    }

    installDragStart(blocks);
    sources.set(workspace, dragger => {
        clearDrag?.();
        const gesture = workspace.currentGesture_;
        const down = gesture?.mostRecentEvent_;
        const block = dragger.draggingBlock_;
        const target = vm.editingTarget;
        if ((!destinations.size && !gesture?.flyout_) || !down?.type.startsWith('mouse') || !(down.buttons & 1) ||
            block.isShadow() || !target) return;
        // A flyout (including the palette editor mirror) just created this block.
        // Flush its CREATE before reading the VM and snapshot it before undo removes it.
        const fromPalette = Boolean(gesture.flyout_);
        blocks.Events.fireNow_();
        if (!target.blocks.getBlock(block.id)) return;
        const source = workspace.getInjectionDiv().ownerDocument as Document;
        const stage = vm.runtime.getTargetForStage();
        const rootBlock = block.getRootBlock();
        const root = rootBlock.id;
        // A drop copies the whole script, so draw it before this drag takes a part out.
        const ghost = createGhost(rootBlock.getSvgRoot());
        // Read the script now too: an undo that a provider runs puts the part back only after the drop.
        const readScript = () => {
            try {
                const script = exportScript(vm, target, root);
                return () => script;
            } catch (error) {
                return () => { throw error; };
            }
        };
        const whole = !fromPalette && block === rootBlock ? undefined : readScript();

        let highlighted: HTMLElement | undefined;
        const highlight = (tab?: HTMLElement) => {
            if (tab === highlighted) return;
            highlighted?.removeAttribute('data-palette-drop-hover');
            highlighted = tab;
            tab?.setAttribute('data-palette-drop-hover', '');
        };
        const listeners = new AbortController();
        clearDrag = () => {
            highlight();
            listeners.abort();
            ghost.hide();
            onDragDisposed.delete(dragger);
            clearDrag = undefined;
        };
        onDragDisposed.set(dragger, clearDrag);
        const capture = {capture: true, signal: listeners.signal};
        const documents = new Set([source, ...Array.from(destinations, item => item.element.ownerDocument)]);
        for (const document of documents) {
            document.addEventListener('mousemove', event => {
                const host = document.defaultView;
                const {clientX, clientY, screenX, screenY} = event;
                if (host && clientX >= 0 && clientY >= 0 && clientX < host.innerWidth && clientY < host.innerHeight) {
                    windowOffsets.set(host, {x: screenX - clientX - host.screenX, y: screenY - clientY - host.screenY});
                }
                const tab = fromPalette ? tabAt(event, document) : undefined;
                highlight(tab?.element);
                const drop = tab ? undefined : dropAt(event, document);
                if (drop) ghost.show(drop.destination, drop.position);
                else ghost.hide();
            }, capture);
            document.addEventListener('keydown', event => {
                if (event.key !== 'Escape') return;
                clearDrag?.();
                if (workspace.currentGesture_ !== gesture || gesture.blockDragger_ !== dragger) return;
                event.preventDefault();
                finishAtSource(blocks, workspace, gesture, blocks.Events.getGroup());
            }, capture);
            document.addEventListener('mouseup', event => {
                if (event.button !== 0) return;
                clearDrag?.();
                if (workspace.currentGesture_ !== gesture || gesture.blockDragger_ !== dragger ||
                        vm.editingTarget !== target || vm.runtime.getTargetById(target.id) !== target ||
                        vm.runtime.getTargetForStage() !== stage) return;

                const tab = fromPalette ? tabAt(event, document) : undefined;
                const drop = tab ? {destination: tab, position: positionOnTab(tab.target)} : dropAt(event, document);
                if (drop) {
                    const {destination, position} = drop;
                    event.preventDefault();
                    event.stopImmediatePropagation();
                    finishAtSource(blocks, workspace, gesture, blocks.Events.getGroup());
                    try {
                        const script = whole ? whole() : exportScript(vm, target, root);
                        let record: ReturnType<typeof prepareImport>;
                        void importScriptWithReceipt(vm, destination.target, script, {
                            position,
                            canCommit: () => current(destination) && vm.runtime.getTargetForStage() === stage,
                            beforeCommit: () => { record = prepareImport(destination.target); },
                            onCommitted: receipt => record(receipt)
                        }).catch(error => {
                            if (!disposed && error?.name === 'BlockImportError' && typeof error.recovery === 'function') {
                                source.defaultView?.alert(error.recovery(blocks.ScratchMsgs?.currentLocale_));
                            }
                            onError(error);
                        });
                    } catch (error) {
                        onError(error);
                    }
                    return;
                }

                const host = source.defaultView;
                if (document !== source || (host && (event.clientX < 0 || event.clientX >= host.innerWidth ||
                        event.clientY < 0 || event.clientY >= host.innerHeight))) {
                    event.preventDefault();
                    event.stopImmediatePropagation();
                    finishAtSource(blocks, workspace, gesture, blocks.Events.getGroup());
                }
            }, capture);
        }
    });

    return {
        register(destination: Destination) {
            destinations.add(destination);
            return () => destinations.delete(destination);
        },
        dispose() {
            disposed = true;
            clearDrag?.();
            sources.delete(workspace);
            destinations.clear();
        }
    };
}
