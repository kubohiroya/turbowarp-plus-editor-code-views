import {isMacPlatform} from '@kubohiroya/turbowarp-plus-editor-windows/platform';
export {isMacPlatform};

// SPDX-License-Identifier: MPL-2.0
import {layoutAction, layoutReport} from './layout-action.ts';
import {importedIds} from './palette-imports.js';
/**
 * Select several scripts in the free layout and move or delete them together.
 *
 * - Ctrl+click (⌘+click on macOS, where Ctrl+click is the context menu) adds or removes the clicked script.
 * - Shift+drag on the background draws a rectangle; scripts it touches are added. Shift+Alt+drag removes them.
 * - Dragging a selected script moves the others by the same distance; dropping it on the palette deletes them all.
 * - Dropping a selected script on a sprite or the stage in the sprite list copies every selected script there.
 * - Delete or Backspace, or the block context menu, deletes every selected script as one undoable edit.
 * - Escape, a plain click on the background or a plain press on an unselected script clears the selection.
 *
 * The selection is screen state only; it is never saved with the project.
 */
import {createPlusDialog, dialogAction} from '@kubohiroya/turbowarp-plus-editor-windows';
import {scriptContour} from './script-contour.ts';

type Point = {x: number; y: number};
type Rect = {left: number; top: number; right: number; bottom: number};

interface SelectableBlock {
    id: string;
    type: string;
    workspace: object;
    getParent(): SelectableBlock | null;
    getRootBlock(): SelectableBlock;
    getSvgRoot(): SVGGElement | null;
    getRelativeToSurfaceXY(): Point;
    translate(x: number, y: number): void;
    moveBy(dx: number, dy: number): void;
    isDeletable(): boolean;
    isMovable?(): boolean;
    dispose(healStack?: boolean, animate?: boolean): void;
    getDescendants(ordered: boolean): SelectableBlock[];
    getProcCode?(): string;
}

const selectedClass = 'tw-plus-script-selected';
const marqueeClass = 'tw-plus-script-marquee';
const installed = new WeakSet<object>();
// Remember the modifier at press time. A click that never becomes a drag leaves no pending state.
const wholeScriptDrags = new WeakSet<object>();
export const markWholeScriptDrag = (gesture: object) => {wholeScriptDrags.add(gesture);};
/** The attachment that receives drags and context menus of a workspace's blocks. */
const owners = new WeakMap<object, ReturnType<typeof createSelection> & {release(): void}>();
export const selectedScriptIds = (workspace: object) => owners.get(workspace)?.ids ?? [];

/** The workspace whose selection the keyboard acts on: the one last pressed in. */
let activeWorkspace: object | null = null;

/** Whether a press toggles a script: ⌘ on macOS, Ctrl elsewhere. */
export const isToggleClick = (event: {ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean; button: number},
    mac: boolean) => event.button === 0 && !event.shiftKey && !event.altKey && (mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey);

/** Normalise two corners into a rectangle. */
export const rectFromCorners = (a: Point, b: Point): Rect => ({
    left: Math.min(a.x, b.x), top: Math.min(a.y, b.y), right: Math.max(a.x, b.x), bottom: Math.max(a.y, b.y)
});

/** Whether two rectangles overlap, touching edges included. */
export const intersects = (a: Rect, b: Rect) => a.left <= b.right && b.left <= a.right && a.top <= b.bottom && b.top <= a.bottom;

/** Both the native workspace and the layout preview hit-test in client coordinates. */
export function createScriptMarquee(host: HTMLElement, event: MouseEvent) {
    const start = {x: event.clientX, y: event.clientY};
    const element = host.ownerDocument.createElement('div');
    element.className = marqueeClass;
    element.setAttribute('aria-hidden', 'true');
    host.append(element);
    const place = (current: MouseEvent) => {
        const rect = rectFromCorners(start, {x: current.clientX, y: current.clientY});
        const origin = host.getBoundingClientRect();
        Object.assign(element.style, {left: `${rect.left - origin.left}px`, top: `${rect.top - origin.top}px`,
            width: `${rect.right - rect.left}px`, height: `${rect.bottom - rect.top}px`});
        return rect;
    };
    place(event);
    return {element, place, remove: event.altKey};
}

const labels = (locale: string, count: number) => /^ja(?:-|$)/i.test(locale) ?
    {remove: `選択した${count}本を削除`, inUse: '削除を取り消しました', ok: 'OK', close: '閉じる'} :
    {remove: count === 1 ? 'Delete 1 selected script' : `Delete ${count} selected scripts`,
        inUse: 'The deletion was undone', ok: 'OK', close: 'Close'};

/** A block as the VM stores it. */
interface VMBlock {
    id: string;
    opcode?: string;
    next?: string | null;
    topLevel?: boolean;
    x?: number;
    y?: number;
    inputs?: Record<string, {block?: string | null; shadow?: string | null}>;
    comment?: string;
}
interface CopyTarget {
    id: string;
    getName?(): string;
    blocks: {_blocks: Record<string, VMBlock>};
}
interface SelectionVM {
    runtime?: {getTargetById(id: string): CopyTarget | undefined};
    on(name: string, listener: () => void): void;
    removeListener(name: string, listener: () => void): void;
    editingTarget?: CopyTarget | null;
    shareBlocksToTarget?(blocks: unknown, targetId: string, fromTargetId?: string): Promise<unknown>;
}

type Share = NonNullable<SelectionVM['shareBlocksToTarget']>;
type ObserveShare = (...args: Parameters<Share>) => ((result: ReturnType<Share>) => void) | undefined;
const shares = new WeakMap<SelectionVM, {callbacks: Set<ObserveShare>; restore(): void}>();

/** One VM can serve multiple workspaces, which can close in either order. */
function observeShares(vm: SelectionVM, observe: ObserveShare) {
    const original = vm.shareBlocksToTarget;
    if (!original) return;
    let entry = shares.get(vm);
    if (!entry) {
        const callbacks = new Set<ObserveShare>();
        const before = Object.getOwnPropertyDescriptor(vm, 'shareBlocksToTarget');
        const wrapper: Share = function (this: SelectionVM, ...args) {
            const pending = Array.from(callbacks, listener => listener(...args));
            const result = original.apply(this, args);
            for (const notify of pending) notify?.(result);
            return result;
        };
        vm.shareBlocksToTarget = wrapper;
        entry = {callbacks, restore() {
            if (vm.shareBlocksToTarget !== wrapper) return;
            if (before) Object.defineProperty(vm, 'shareBlocksToTarget', before);
            else delete vm.shareBlocksToTarget;
        }};
        shares.set(vm, entry);
    }
    entry.callbacks.add(observe);
    return () => {
        if (!entry.callbacks.delete(observe) || entry.callbacks.size) return;
        shares.delete(vm);
        entry.restore();
    };
}

/** Copies of a script's blocks, its top block first. Comments stay behind, as in a single-script drop. */
export function copyScript(blocks: Record<string, VMBlock>, topId: string): VMBlock[] {
    const copies: VMBlock[] = [];
    const seen = new Set<string>();
    const pending: Array<string | null | undefined> = [topId];
    while (pending.length) {
        const id = pending.shift();
        if (!id || seen.has(id) || !blocks[id]) continue;
        seen.add(id);
        const copy = JSON.parse(JSON.stringify(blocks[id])) as VMBlock;
        delete copy.comment;
        copies.push(copy);
        pending.push(copy.next);
        for (const input of Object.values(copy.inputs ?? {})) pending.push(input.block, input.shadow);
    }
    return copies;
}

/** A group drop outside the blocks area: the dragged script and copies of the others. */
export interface OutsideDrop {
    /** The target the scripts came from. */
    source: string;
    /** The dragged script's top opcode and number of blocks, which its copy keeps under new ids. */
    opcode: string;
    size: number;
    origin: Point;
    scripts: VMBlock[][];
}

/**
 * Add the other selected scripts to the blocks the GUI copies to a sprite, keeping their places
 * relative to the dragged script, which the GUI moves into the receiving sprite's view.
 * @returns Whether the payload is the dragged script's and the scripts were added.
 */
export function addCompanions(payload: unknown, drop: OutsideDrop) {
    const list = Array.isArray(payload) ? payload as VMBlock[] :
        Array.isArray((payload as {blocks?: unknown})?.blocks) ? (payload as {blocks: VMBlock[]}).blocks : null;
    const top = list?.find(block => block.topLevel);
    if (!top || top.opcode !== drop.opcode || list.length !== drop.size) return false;
    const dx = (top.x ?? drop.origin.x) - drop.origin.x;
    const dy = (top.y ?? drop.origin.y) - drop.origin.y;
    for (const script of drop.scripts) {
        const [head] = script;
        list.push({...head, x: (head.x ?? 0) + dx, y: (head.y ?? 0) + dy}, ...script.slice(1));
    }
    return true;
}

// VM sharing assigns fresh block IDs. Compare new roots only, after the share
// promise resolves, and keep the original script IDs for the lesson.
export function observeGroupCopy(vm: SelectionVM, targetId: string, ids: string[]) {
    const source = vm.editingTarget;
    const target = vm.runtime?.getTargetById(targetId);
    if (!source || !target || target === source || !target.getName || ids.length < 2) return;
    const roots = (t: CopyTarget) => Object.values(t.blocks._blocks).filter(b => b.topLevel);
    const original = roots(source).map(b => b.id);
    const previous = new Set(roots(target).map(b => b.id));
    const signature = (t: CopyTarget, id: string) =>
        JSON.stringify(copyScript(t.blocks._blocks, id).map(block => block.opcode));
    if (ids.some(id => !original.includes(id))) return;
    const expected = ids.map(id => signature(source, id)).sort();
    return (result?: unknown) => {
        if (vm.editingTarget !== source || vm.runtime?.getTargetById(targetId) !== target ||
            original.some(id => !source.blocks._blocks[id]?.topLevel)) return;
        const created = importedIds(result, () => roots(target).map(block => block.id));
        const added = created.filter(id => !previous.has(id) && target.blocks._blocks[id]?.topLevel)
            .map(id => signature(target, id)).sort();
        if (added.length === ids.length && added.every((value, i) => value === expected[i])) {
            return [target.getName!(), ...ids];
        }
    };
}

/** Procedure codes called by a block but defined nowhere: the calls a deletion would leave behind. */
function orphanCalls(workspace): Set<string> {
    const defined = new Set<string>();
    const called = new Set<string>();
    for (const block of workspace.getAllBlocks(false) as SelectableBlock[]) {
        if (block.type === 'procedures_prototype') defined.add(block.getProcCode?.() ?? '');
        else if (block.type === 'procedures_call') called.add(block.getProcCode?.() ?? '');
    }
    return new Set([...called].filter(code => !defined.has(code)));
}

function installHooks(blocks) {
    const dragger = blocks.BlockDragger?.prototype;
    if (dragger && !installed.has(dragger)) {
        installed.add(dragger);
        const {startBlockDrag, dragBlock, endBlockDrag} = dragger;
        dragger.startBlockDrag = function (...args) {
            const result = startBlockDrag.apply(this, args);
            try {
                owners.get(this.workspace_)?.dragStarted(this);
            } catch (error) {
                owners.get(this.workspace_)?.onError(error);
            }
            return result;
        };
        dragger.dragBlock = function (event, delta) {
            const result = dragBlock.call(this, event, delta);
            owners.get(this.workspace_)?.dragMoved(this, delta);
            return result;
        };
        dragger.endBlockDrag = function (event, delta) {
            const owner = owners.get(this.workspace_);
            let afterDrop: (() => void) | undefined;
            // Move or delete the other scripts in the drag's event group, which the original call closes.
            try {
                afterDrop = owner?.dragEnding(this, event, delta);
            } catch (error) {
                owner?.onError(error);
            }
            const result = endBlockDrag.call(this, event, delta);
            afterDrop?.();
            return result;
        };
    }
    const block = blocks.BlockSvg?.prototype;
    if (block?.showContextMenu_ && !installed.has(block)) {
        installed.add(block);
        const {showContextMenu_} = block;
        block.showContextMenu_ = function (event) {
            const extra = owners.get(this.workspace)?.blockMenuOption(this);
            if (!extra) return showContextMenu_.call(this, event);
            const {show} = blocks.ContextMenu;
            blocks.ContextMenu.show = (menuEvent, options, rtl) => show.call(blocks.ContextMenu, menuEvent, [...options, extra], rtl);
            try {
                return showContextMenu_.call(this, event);
            } finally {
                blocks.ContextMenu.show = show;
            }
        };
    }
}

function createSelection({workspace, blocks, onError, getLocale, vm}: {workspace; blocks; onError; getLocale; vm?: SelectionVM}) {
    const svg: SVGSVGElement = workspace.getParentSvg();
    const injection: HTMLElement = workspace.getInjectionDiv();
    const document = injection.ownerDocument;
    const window = document.defaultView;
    const mac = isMacPlatform(window.navigator);
    const selected = new Set<string>();
    let wholeScript = false;
    let companions: {block: SelectableBlock; start: Point}[] = [];
    /** The last group drop outside the blocks area, which the GUI may copy to a sprite. */
    let outsideDrop: (OutsideDrop & {dragged: string}) | undefined;
    let marquee: {element: HTMLDivElement; remove: boolean; abort: AbortController} | undefined;
    let pendingClear: {start: Point} | undefined;

    const readOnly = () => Boolean(workspace.options?.readOnly);
    const blockAt = (target: EventTarget | null): SelectableBlock | undefined => {
        const node = (target as Element | null)?.closest?.('[data-id]');
        const id = node?.getAttribute('data-id');
        const block = id ? workspace.getBlockById(id) as SelectableBlock | null : null;
        return block && !block.getSvgRoot()?.closest('[data-tw-plus-hidden]') ? block.getRootBlock() : undefined;
    };
    const isBackground = (target: EventTarget | null) => {
        const element = target as Element | null;
        return element === svg || Boolean(element?.classList?.contains('blocklyMainBackground'));
    };
    const visibleTops = () => (workspace.getTopBlocks(false) as SelectableBlock[]).filter(block => {
        const root = block.getSvgRoot();
        return root && root.getClientRects().length && !root.closest('[data-tw-plus-hidden]');
    });

    let ring: ReturnType<typeof scriptContour> | undefined;
    const sizeRing = () => ring?.resize(workspace.scale || 1);
    const zoomObserver = new window.MutationObserver(sizeRing);

    function paint() {
        for (const element of svg.querySelectorAll(`.${selectedClass}`)) {
            const id = element.getAttribute('data-id');
            if (!id || !selected.has(id)) element.classList.remove(selectedClass);
        }
        for (const id of selected) workspace.getBlockById(id)?.getSvgRoot()?.classList.add(selectedClass);
        if (selected.size && !ring) {
            ring = scriptContour(svg);
            injection.style.setProperty('--tw-selection-contour', ring.url);
            const glow = workspace.options?.stackGlowFilterId || 'blocklyStackGlowFilter';
            injection.style.setProperty('--tw-selection-glow', `url(#${glow})`);
            sizeRing();
            zoomObserver.observe(workspace.getCanvas(), {attributeFilter: ['transform']});
        } else if (!selected.size && ring) {
            zoomObserver.disconnect();
            injection.style.removeProperty('--tw-selection-contour');
            injection.style.removeProperty('--tw-selection-glow');
            ring.remove();
            ring = undefined;
        }
        injection.toggleAttribute('data-tw-plus-script-selection', selected.size > 0);
    }

    /** Keep only scripts that are still on the workspace and still start a stack. */
    function prune() {
        let changed = false;
        for (const id of [...selected]) {
            const block = workspace.getBlockById(id) as SelectableBlock | null;
            if (!block || block.getParent()) {
                selected.delete(id);
                changed = true;
            }
        }
        if (changed) paint();
    }

    function set(ids: Iterable<string>) {
        selected.clear();
        for (const id of ids) selected.add(id);
        paint();
    }

    function rememberOutsideDrop(dragged: string, ids: string[]) {
        // Read the VM before it hears of these moves, so the copies keep the places they had.
        const source = vm?.editingTarget;
        const records = source?.blocks?._blocks;
        const head = records?.[dragged];
        if (!head) return;
        outsideDrop = {dragged, source: source.id, opcode: head.opcode, size: copyScript(records, dragged).length,
            origin: {x: head.x ?? 0, y: head.y ?? 0},
            scripts: ids.map(id => copyScript(records, id)).filter(script => script.length)};
    }

    function toggle(block: SelectableBlock) {
        if (selected.has(block.id)) selected.delete(block.id);
        else selected.add(block.id);
        paint();
        layoutAction(injection, 'toggle', [...selected]);
    }

    const clear = () => {
        if (selected.size) set([]);
    };

    function deletable(): SelectableBlock[] {
        prune();
        return [...selected].map(id => workspace.getBlockById(id) as SelectableBlock | null)
            .filter((block): block is SelectableBlock => Boolean(block?.isDeletable()));
    }

    /** Undo an edit that left calls to a function without its definition, as Scratch does for one script. */
    function rollBackOrphans(before: Set<string>, result?: (action: 'delete' | 'deleteBlocked') => void) {
        window.setTimeout(() => {
            const after = orphanCalls(workspace);
            if (![...after].some(code => !before.has(code))) return result?.('delete');
            workspace.undo(false);
            const text = labels(getLocale(), 0);
            const frame = createPlusDialog(document, {title: text.inUse, closeLabel: text.close, size: 'small',
                className: 'tw-script-selection-notice'});
            const message = document.createElement('p');
            message.className = 'tw-plus-dialog__message';
            message.textContent = blocks.Msg?.PROCEDURE_USED ?? 'This function is in use.';
            const ok = dialogAction(document.createElement('button'), 'confirm');
            ok.type = 'button';
            ok.textContent = text.ok;
            ok.addEventListener('click', () => frame.close());
            frame.body.append(message);
            frame.actions(ok);
            frame.dialog.addEventListener('close', () => {
                frame.dialog.remove();
                // A rejected deletion only counts after rollback and dismissal of the warning.
                result?.('deleteBlocked');
            }, {once: true});
            frame.showModal();
            ok.focus();
        });
    }

    function deleteSelected() {
        const targets = deletable();
        if (!targets.length || readOnly()) return;
        const before = orphanCalls(workspace);
        const report = layoutReport(injection, 'delete', 'deleteBlocked');
        const ids = report ?
            targets.map(block => block.id) : null;
        blocks.hideChaff?.();
        blocks.Events.setGroup(true);
        try {
            for (const block of targets) block.dispose(false, true);
        } finally {
            blocks.Events.setGroup(false);
        }
        set([]);
        rollBackOrphans(before, action => {
            if (ids && !abort.signal.aborted) report?.(action, ids);
        });
    }

    function startMarquee(event: MouseEvent) {
        const abort = new window.AbortController();
        const box = createScriptMarquee(injection, event);
        marquee = {element: box.element, remove: box.remove, abort};
        const options = {capture: true, signal: abort.signal};
        document.addEventListener('mousemove', move => {
            move.preventDefault();
            box.place(move);
        }, options);
        document.addEventListener('mouseup', up => {
            up.preventDefault();
            up.stopPropagation();
            finishMarquee(box.place(up));
        }, options);
        window.addEventListener('blur', () => finishMarquee(undefined), options);
    }

    function finishMarquee(rect: Rect | undefined) {
        if (!marquee) return;
        const {element, remove, abort} = marquee;
        marquee = undefined;
        abort.abort();
        element.remove();
        if (!rect || (rect.right - rect.left < 3 && rect.bottom - rect.top < 3)) return;
        const hits = visibleTops().filter(block => intersects(rect, block.getSvgRoot().getBoundingClientRect())).map(block => block.id);
        const previous = selected.size;
        if (remove) for (const id of hits) selected.delete(id);
        else for (const id of hits) selected.add(id);
        paint();
        if (selected.size !== previous) layoutAction(injection, remove ? 'exclude' : 'marquee', [...selected]);
    }

    function onMouseDown(event: MouseEvent) {
        if (readOnly() || event.button !== 0) return;
        activeWorkspace = workspace;
        prune();
        if (isToggleClick(event, mac)) {
            const block = blockAt(event.target);
            if (!block) return;
            // Keep Blockly from starting a gesture, which would run the script on click.
            event.preventDefault();
            event.stopPropagation();
            blocks.hideChaff?.();
            toggle(block);
            return;
        }
        if (event.shiftKey && isBackground(event.target)) {
            event.preventDefault();
            event.stopPropagation();
            blocks.hideChaff?.();
            startMarquee(event);
            return;
        }
        if (event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
        const block = blockAt(event.target);
        if (block) {
            if (!selected.has(block.id)) clear();
        } else if (isBackground(event.target)) {
            // Dragging the background scrolls; only a click clears.
            pendingClear = {start: {x: event.clientX, y: event.clientY}};
        }
    }

    function onMouseUp(event: MouseEvent) {
        if (!pendingClear) return;
        const {start} = pendingClear;
        pendingClear = undefined;
        if (selected.size && Math.hypot(event.clientX - start.x, event.clientY - start.y) < 4) {
            clear();
            layoutAction(injection, 'clear', []);
        }
    }

    function onKeyDown(event: KeyboardEvent) {
        if (injection.querySelector(':scope > .tw-live-layout') || activeWorkspace !== workspace || !selected.size || !svg.isConnected || !svg.getClientRects().length) return;
        const target = event.target as HTMLElement | null;
        if (target?.closest?.('.blocklyContextMenu, dialog, input, textarea, select, [contenteditable=""], [contenteditable="true"]')) return;
        if (event.key === 'Escape') {
            const report = layoutReport(injection, 'escape');
            const ids = report ? [...selected] : null;
            if (ids) {
                // An explicit selection exercise owns this key, after flight return.
                event.preventDefault();
                event.stopImmediatePropagation();
            }
            clear();
            if (ids) report?.('escape', ids);
            return;
        }
        if ((event.key !== 'Delete' && event.key !== 'Backspace') || event.ctrlKey || event.metaKey || event.altKey) return;
        if (readOnly() || workspace.isDragging?.() || !deletable().length) return;
        // Blockly's own handler would delete only its selected block.
        event.preventDefault();
        event.stopImmediatePropagation();
        deleteSelected();
    }

    const abort = new window.AbortController();
    svg.addEventListener('mousedown', onMouseDown, {capture: true, signal: abort.signal});
    document.addEventListener('mouseup', onMouseUp, {capture: true, signal: abort.signal});
    window.addEventListener('keydown', onKeyDown, {capture: true, signal: abort.signal});
    const listener = workspace.addChangeListener(() => prune());

    return {
        onError,
        get ids() {
            prune();
            return [...selected];
        },
        set,
        clear,
        deleteSelected,
        dragStarted(dragger) {
            companions = [];
            outsideDrop = undefined;
            const dragged = dragger.draggingBlock_ as SelectableBlock;
            wholeScript = wholeScriptDrags.has(workspace.currentGesture_);
            if ((!wholeScript && !selected.has(dragged.id)) || dragged.getParent()) {
                // A plain drag on an unselected script or a detached block moves only that block stack.
                if (!selected.has(dragged.id)) clear();
                return;
            }
            prune();
            companions = [...selected].filter(id => id !== dragged.id)
                .map(id => workspace.getBlockById(id) as SelectableBlock | null)
                .filter((block): block is SelectableBlock => Boolean(block && block.isMovable?.() !== false))
                .map(block => ({block, start: block.getRelativeToSurfaceXY()}));
        },
        dragMoved(dragger, delta: Point) {
            if (!companions.length) return;
            const offset = dragger.pixelsToWorkspaceUnits_(delta);
            for (const {block, start} of companions) block.translate(start.x + offset.x, start.y + offset.y);
        },
        dragEnding(dragger, event, delta: Point) {
            const moving = companions;
            companions = [];
            if (!moving.length) return;
            // The original call refreshes this state first; do the same so the decision matches.
            dragger.dragBlock(event, delta);
            const offset = dragger.pixelsToWorkspaceUnits_(delta);
            for (const {block, start} of moving) block.translate(start.x, start.y);
            if (dragger.wouldDeleteBlock_) {
                const before = orphanCalls(workspace);
                for (const {block} of moving) if (block.isDeletable()) block.dispose(false, true);
                set([]);
                rollBackOrphans(before);
            } else {
                // A drop outside the blocks area is undone as one group by Blockly, these moves included.
                if (dragger.wasOutside_) rememberOutsideDrop(dragger.draggingBlock_.id, moving.map(({block}) => block.id));
                for (const {block} of moving) block.moveBy(offset.x, offset.y);
                if (wholeScript && !dragger.wasOutside_ && (offset.x || offset.y)) {
                    const ids = [dragger.draggingBlock_.id, ...moving.map(({block}) => block.id)];
                    const report = layoutReport(injection, 'move');
                    return () => report?.('move', ids);
                }
            }
        },
        /** The group drop the GUI is copying to a sprite, once. */
        takeOutsideDrop() {
            const drop = outsideDrop;
            outsideDrop = undefined;
            return drop;
        },
        blockMenuOption(block: SelectableBlock) {
            if (readOnly() || !selected.has(block.getRootBlock().id)) return undefined;
            const count = deletable().length;
            if (!count) return undefined;
            return {text: labels(getLocale(), count).remove, enabled: true, _twPlusMenuRole: 'deleteSelection',
                twPlusMenuIcon: 'delete', callback: deleteSelected};
        },
        dispose() {
            finishMarquee(undefined);
            abort.abort();
            workspace.removeChangeListener(listener);
            set([]);
            injection.removeAttribute('data-tw-plus-script-selection');
            if (activeWorkspace === workspace) activeWorkspace = null;
        }
    };
}

/** Lets scripts in a free-layout workspace be selected, moved and deleted together. */
export function attachScriptSelection({workspace, ScratchBlocks: blocks, vm, onError = (error: unknown) => console.error(error),
    getLocale = () => blocks.ScratchMsgs?.currentLocale_ ?? ''}: {
    workspace; ScratchBlocks; onError?: (error: unknown) => void; getLocale?: () => string;
    /** Clears the selection when the workspace loads another sprite or the stage. */
    vm?: SelectionVM;
}) {
    installHooks(blocks);
    owners.get(workspace)?.release();
    const selection = createSelection({workspace, blocks, onError, getLocale, vm});
    const clearOnLoad = () => selection.clear();
    vm?.on('workspaceUpdate', clearOnLoad);
    // The GUI copies a script dropped on the sprite list with the source target as the third
    // argument; add the rest of the selection to that copy.
    const stopObserving = vm && observeShares(vm, (payload, targetId, fromTargetId) => {
        const pane: HTMLElement = workspace.getInjectionDiv();
        const report = layoutReport(pane, 'copy');
        let copied: ReturnType<typeof observeGroupCopy>;
        if (fromTargetId && fromTargetId !== targetId) {
            const drop = selection.takeOutsideDrop();
            try {
                if (drop?.source === fromTargetId && addCompanions(payload, drop) &&
                    report && vm.editingTarget?.id === fromTargetId) {
                    copied = observeGroupCopy(vm, targetId, [drop.dragged, ...drop.scripts.map(script => script[0].id)]);
                }
            } catch (error) {
                onError(error);
            }
        }
        if (!copied) return;
        const verify = copied;
        return result => {
            result.then(receipt => {
                if (owners.get(workspace) !== selection) return;
                const ids = verify(receipt);
                if (ids) report?.('copy', ids);
            }).catch(onError);
        };
    });
    const dispose = () => {
        if (owners.get(workspace) !== selection) return;
        owners.delete(workspace);
        vm?.removeListener('workspaceUpdate', clearOnLoad);
        stopObserving?.();
        selection.dispose();
    };
    owners.set(workspace, Object.assign(selection, {release: dispose}));
    return {
        /** The ids of the selected scripts' top blocks. */
        get selected() {
            return selection.ids;
        },
        select(ids: Iterable<string>) {
            // A context menu can create the first selection without any left-button press.
            activeWorkspace = workspace;
            selection.set(ids);
        },
        clear: selection.clear,
        deleteSelected: selection.deleteSelected,
        dispose
    };
}
