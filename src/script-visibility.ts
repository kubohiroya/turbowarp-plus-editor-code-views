import {layoutAction, layoutReport} from './layout-action.ts';
import {type FlightOrigin} from './relation-flight.ts';
import {attachPlacementGuide, isHatBlock} from './script-placement-guide.ts';
import {scriptRelationMenu} from './script-relation-menu.ts';
import {markWholeScriptDrag} from './script-selection.ts';
import {isFoldedDefinition, isLockedScript, setFoldedDefinition, setLockedScript} from './procedure-edits.ts';
import {getDockedScriptLayout} from './script-layout-view.ts';
import {type ScriptEndpoint} from './script-relations.ts';
import {fitScriptInWorkspace} from './script-fit.ts';

const svgNamespace = 'http://www.w3.org/2000/svg';
const foldMarkAttribute = 'data-tw-plus-folded-mark';
const lockMarkAttribute = 'data-tw-plus-locked-mark';

type StackBlock = {
    id: string;
    workspace?: unknown;
    isInFlyout?: boolean;
    previousConnection?: unknown;
    outputConnection?: unknown;
    nextConnection?: {setHidden(hidden: boolean): void; offsetInBlock_?: {x: number; y: number}} | null;
    height?: number;
    width?: number;
    comment?: {bubble_?: {bubbleGroup_?: SVGElement}} | null;
    getSvgRoot(): SVGGElement | null;
    getParent(): StackBlock | null;
    getRootBlock(): StackBlock;
    getNextBlock(): StackBlock | null;
    getDescendants(ordered: boolean): StackBlock[];
    setConnectionsHidden(hidden: boolean): void;
    getColour?(): string;
    getColourTertiary?(): string;
    editable_?: boolean;
    deletable_?: boolean;
    movable_?: boolean;
    setEditable?(editable: boolean): void;
    setDeletable?(deletable: boolean): void;
    setMovable?(movable: boolean): void;
};

/** Marks the workspace methods the one-script mode puts in place, so a later attachment can take them away. */
const focusOverride = Symbol('tw-plus-focus-override');

/** Hide an element of the workspace in a way ScratchBlocks does not undo (see script-layout.css). */
const setElementHidden = (element: Element | null | undefined, hidden: boolean) => element?.toggleAttribute('data-tw-plus-hidden', hidden);
const isElementHidden = (element: Element | null | undefined) => Boolean(element?.hasAttribute('data-tw-plus-hidden'));

function setCommentsHidden(block: StackBlock, hidden: boolean) {
    for (const item of block.getDescendants(false)) {
        setElementHidden(item.comment?.bubble_?.bubbleGroup_, hidden);
    }
}

/**
 * Show a hat without the rest of its script, with a “Folded” mark below it, or show the whole script again.
 * The body stays in the workspace, so editing a function still updates its calls there; it is only hidden
 * and cannot be snapped to. `onUnfold` makes the mark a button.
 */
function paintFold(hat: StackBlock, folded: boolean, label: string, onUnfold?: () => void) {
    const root = hat.getSvgRoot();
    const body = hat.getNextBlock();
    const mark = root?.querySelector(`:scope > [${foldMarkAttribute}]`);
    if (!folded || !body || !root) {
        mark?.remove();
        if (isElementHidden(body?.getSvgRoot())) {
            setElementHidden(body.getSvgRoot(), false);
            body.setConnectionsHidden(false);
            setCommentsHidden(body, false);
            hat.nextConnection?.setHidden(false);
        }
        return;
    }
    setElementHidden(body.getSvgRoot(), true);
    body.setConnectionsHidden(true);
    setCommentsHidden(body, true);
    hat.nextConnection?.setHidden(true);
    if (mark) mark.remove();
    const document = root.ownerDocument;
    const group = document.createElementNS(svgNamespace, 'g');
    group.setAttribute(foldMarkAttribute, '');
    group.setAttribute('transform', `translate(0, ${hat.height ?? 48})`);
    const width = Math.max(120, Math.min(hat.width ?? 120, 220));
    const back = document.createElementNS(svgNamespace, 'rect');
    for (const [name, value] of Object.entries({width, height: 28, rx: 4, fill: hat.getColour?.() ?? '#888',
        stroke: hat.getColourTertiary?.() ?? '#666', 'fill-opacity': 0.6, 'stroke-dasharray': '4 3'})) {
        back.setAttribute(name, String(value));
    }
    const text = document.createElementNS(svgNamespace, 'text');
    text.setAttribute('class', 'blocklyText');
    text.setAttribute('x', '12');
    text.setAttribute('y', '18');
    text.textContent = `▸ ${label}`;
    group.append(back, text);
    if (onUnfold) {
        group.setAttribute('role', 'button');
        group.style.cursor = 'pointer';
        // The mark sits in the hat's group; pressing it must not start dragging the hat.
        for (const type of ['mousedown', 'pointerdown', 'touchstart']) group.addEventListener(type, event => event.stopPropagation());
        group.addEventListener('click', event => {
            event.stopPropagation();
            onUnfold();
        });
    }
    root.appendChild(group);
}

/** What a block allowed before its script was locked, so unlocking gives back exactly that. */
const unlockedFlags = new WeakMap<StackBlock, {editable?: boolean; deletable?: boolean; movable?: boolean}>();

/**
 * Lock a script against edits, or let it be edited again. A locked script keeps its blocks and fields as they
 * are: nothing in it can be edited, deleted or pulled out. Nothing can be snapped into it either; the code area
 * refuses those connections (see `attachScriptVisibility`), as hiding them would not last: Scratch Blocks shows
 * the connections of every script again a moment after loading it. Its hat can still
 * be dragged, which moves the whole script, and the script can still be folded and run. A lock mark beside the
 * hat says so.
 */
function paintLock(hat: StackBlock, locked: boolean, label: string) {
    const root = hat.getSvgRoot();
    for (const block of hat.getDescendants(false)) {
        const saved = unlockedFlags.get(block);
        if (locked) {
            if (!saved) unlockedFlags.set(block, {editable: block.editable_, deletable: block.deletable_, movable: block.movable_});
            if (block.editable_ !== false) block.setEditable?.(false);
            if (block.deletable_ !== false) block.setDeletable?.(false);
            if (block !== hat && block.movable_ !== false) block.setMovable?.(false);
        } else if (saved) {
            unlockedFlags.delete(block);
            if (saved.editable !== undefined && block.editable_ !== saved.editable) block.setEditable?.(saved.editable);
            if (saved.deletable !== undefined) block.setDeletable?.(saved.deletable);
            if (saved.movable !== undefined && block.movable_ !== saved.movable) block.setMovable?.(saved.movable);
        }
    }
    const mark = root?.querySelector(`:scope > [${lockMarkAttribute}]`);
    if (!locked || !root) {
        mark?.remove();
        return;
    }
    if (mark) mark.remove();
    const document = root.ownerDocument;
    const group = document.createElementNS(svgNamespace, 'g');
    group.setAttribute(lockMarkAttribute, '');
    group.setAttribute('transform', `translate(${(hat.width ?? 120) + 6}, 4)`);
    group.setAttribute('pointer-events', 'none');
    const title = document.createElementNS(svgNamespace, 'title');
    title.textContent = label;
    const icon = document.createElementNS(svgNamespace, 'path');
    for (const [name, value] of Object.entries({d: lockIconPath, fill: 'none', stroke: hat.getColourTertiary?.() ?? '#666',
        'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round'})) {
        icon.setAttribute(name, String(value));
    }
    group.append(title, icon);
    root.appendChild(group);
}

const lockIconPath = 'M6 11h12v10H6zM8 11V7a4 4 0 0 1 8 0v4';

/**
 * Folding, locking and the one-script mode of the code area.
 *
 * A hat whose script is folded (`tw-plus-folded` in its mutation, as the script editors save it) shows only the
 * hat and a mark that unfolds it. In the one-script mode the code area shows a single hat or function and what is
 * made or pulled out there; the other scripts and the workspace comments stay in the workspace, hidden, with no
 * connections to snap to and outside the scroll area. Both are painted again after every reload of the workspace.
 */
const visibilities = new WeakMap<object, {dispose(): void}>();

export function attachScriptVisibility({vm, blocks, workspace, homeDocument, onError, scriptSelection, flight}) {
    // The GUI can attach the code area again without letting go of the earlier attachment; only the latest paints.
    visibilities.get(workspace)?.dispose();
    const japanese = () => /^ja(?:-|$)/i.test(blocks.ScratchMsgs?.currentLocale_ ?? homeDocument.documentElement.lang ?? '');
    const labels = () => japanese() ?
        {fold: 'このスクリプトを折りたたむ', unfold: 'このスクリプトの折りたたみを解除', folded: '折りたたみ中',
            lock: 'このスクリプトの変更をロックする', unlock: 'このスクリプトの変更のロックを解除', locked: '変更をロック中'} :
        {fold: 'Fold This Script', unfold: 'Unfold This Script', folded: 'Folded',
            lock: 'Lock Changes to This Script', unlock: 'Unlock Changes to This Script', locked: 'Changes locked'};
    const vmBlock = (id: string) => vm.editingTarget?.blocks._blocks[id];
    const isFolded = (block: StackBlock) => isFoldedDefinition(vmBlock(block.id));
    const isLocked = (block: StackBlock) => isLockedScript(vmBlock(block.id));

    let focus: {id: string; extras: Set<string>; onLost?: () => void} | undefined;
    // The GUI can attach the code area again; what an earlier attachment left on the workspace is not its own.
    const own = (name: string) => Object.prototype.hasOwnProperty.call(workspace, name) && !workspace[name][focusOverride] ?
        workspace[name] : undefined;
    const ownBoundingBox = own('getBlocksBoundingBox');
    const ownCleanUp = own('cleanUp');
    if (workspace.getBlocksBoundingBox?.[focusOverride] || workspace.cleanUp?.[focusOverride]) restoreWorkspaceMethods();
    const placement = attachPlacementGuide({
        onEnlarge: id => layoutAction(workspace.getInjectionDiv(), 'hover', [id]),
        surface: workspace.getParentSvg(), canvas: workspace.getCanvas(), selector: '.blocklyBlockCanvas > [data-id]',
        getScale: () => focus || workspace.options.readOnly ? 0 : workspace.scale,
        isDragging: () => workspace.isDragging(),
        resolve(root) {
            if (isElementHidden(root)) return;
            const top: StackBlock | undefined = workspace.getBlockById(root.dataset.id);
            if (top) return {top, hat: root, body: top.getNextBlock()?.getSvgRoot()};
        }
    });
    const shown = (block: StackBlock) => !focus || block.id === focus.id || focus.extras.has(block.id);

    function restoreWorkspaceMethods() {
        if (ownBoundingBox) workspace.getBlocksBoundingBox = ownBoundingBox;
        else delete workspace.getBlocksBoundingBox;
        if (ownCleanUp) workspace.cleanUp = ownCleanUp;
        else delete workspace.cleanUp;
    }

    function paint() {
        if (focus && !vmBlock(focus.id)) {
            const {onLost} = focus;
            setFocus(undefined);
            onLost?.();
            return;
        }
        for (const top of workspace.getTopBlocks(false) as StackBlock[]) {
            const visible = shown(top);
            setElementHidden(top.getSvgRoot(), !visible);
            top.setConnectionsHidden(!visible);
            setCommentsHidden(top, !visible);
            if (visible) paintFold(top, isFolded(top), labels().folded, () => fold(top.id, false));
            if (isHatBlock(top)) paintLock(top, isLocked(top), labels().locked);
        }
        for (const comment of workspace.getTopComments?.(false) ?? []) {
            setElementHidden(comment.getSvgRoot?.(), Boolean(focus));
        }
        placement.refresh();
    }

    function safePaint() {
        try {
            paint();
        } catch (error) {
            onError(error);
        }
    }

    // The GUI redraws the workspace on several paths; paint again whenever scripts are added to the canvas.
    // A block dragged in from the palette is painted once the drag ends, when it has been counted.
    const view = homeDocument.defaultView;
    let disposed = false;
    let frame: number | undefined;
    function schedulePaint() {
        if (disposed || frame !== undefined) return;
        frame = view.requestAnimationFrame(() => {
            frame = undefined;
            if (workspace.isDragging?.()) return;
            safePaint();
            reveal();
        });
    }
    const canvasObserver = new view.MutationObserver(schedulePaint);
    // The VM takes in an edit after the workspace shows it, such as the deletion of the shown script.
    vm.runtime.on('PROJECT_CHANGED', schedulePaint);
    const observeCanvas = () => {
        const canvas = workspace.getCanvas?.();
        if (canvas) canvasObserver.observe(canvas, {childList: true});
    };
    observeCanvas();

    function fold(id: string, value: boolean) {
        const hat = vmBlock(id);
        if (disposed || !hat || isFoldedDefinition(hat) === value || workspace.options.readOnly) return;
        setFoldedDefinition(hat, value);
        vm.runtime.emitProjectChanged();
        safePaint();
    }

    function lock(id: string, value: boolean) {
        const hat = vmBlock(id);
        if (disposed || !hat || isLockedScript(hat) === value || workspace.options.readOnly) return;
        setLockedScript(hat, value);
        vm.runtime.emitProjectChanged();
        safePaint();
        if (freeLayout() && isLockedScript(vmBlock(id)) === value) {
            layoutAction(workspace.getInjectionDiv(), value ? 'lock' : 'unlock', [id]);
        }
    }

    /**
     * Fit the shown script once the code area has its size: its destination view may only be laid out
     * after the script was picked. Later edits and manual zooms keep their viewport.
     */
    let revealPending = false;
    function reveal() {
        if (!revealPending) return;
        if (focus && fitScriptInWorkspace(workspace, focus.id, blocks)) revealPending = false;
    }

    function setFocus(next?: {id: string; onLost?: () => void}, refit = false) {
        const changedScript = next?.id !== focus?.id;
        const wasFocused = Boolean(focus);
        focus = next && {id: next.id, onLost: next.onLost, extras: changedScript ? new Set() : focus?.extras ?? new Set()};
        if (focus) {
            workspace.getBlocksBoundingBox = Object.assign(function () {
                let box: {left: number; top: number; right: number; bottom: number} | undefined;
                for (const top of this.getTopBlocks(false) as (StackBlock & {getBoundingRectangle()})[]) {
                    if (!shown(top)) continue;
                    const {topLeft, bottomRight} = top.getBoundingRectangle();
                    box = box ? {left: Math.min(box.left, topLeft.x), top: Math.min(box.top, topLeft.y),
                        right: Math.max(box.right, bottomRight.x), bottom: Math.max(box.bottom, bottomRight.y)} :
                        {left: topLeft.x, top: topLeft.y, right: bottomRight.x, bottom: bottomRight.y};
                }
                return box ? {x: box.left, y: box.top, width: box.right - box.left, height: box.bottom - box.top} :
                    {x: 0, y: 0, width: 0, height: 0};
            }, {[focusOverride]: true});
            // Cleaning up would also move the scripts that are not shown.
            workspace.cleanUp = Object.assign(() => undefined, {[focusOverride]: true});
        } else restoreWorkspaceMethods();
        safePaint();
        // Without a shown script before or after, the canvas is unchanged. Resizing it would lay out the previous
        // sprite's blocks once more on each switch, just before they are replaced.
        if ((focus || wasFocused) && workspace.rendered && workspace.isVisible?.() !== false) workspace.resize?.();
        if (focus && (changedScript || refit)) {
            revealPending = true;
            // The pane can still be moving from its previous size during this activation.
            schedulePaint();
        } else if (!focus) revealPending = false;
    }

    // Blocks dragged in from the palette, or pulled out of the shown script, stay in view. Only the end of a
    // drag counts: a reload of the workspace also sends a create event for every block, after the load.
    const listener = event => {
        if (event.type !== 'endDrag') return;
        const block = focus && !event.isOutside ? workspace.getBlockById(event.blockId) as StackBlock | null : null;
        if (block && !block.getParent() && block.id !== focus.id) focus.extras.add(block.id);
        schedulePaint();
    };
    workspace.addChangeListener(listener);

    const freeLayout = () => !focus && (getDockedScriptLayout(vm)?.view.view ?? 'free') === 'free';
    function showEndpoint(endpoint: ScriptEndpoint, origin?: FlightOrigin) {
        const {targetId, blockId, scriptId} = endpoint;
        const source = vm.editingTarget;
        const destination = vm.runtime.getTargetById(targetId);
        const metrics = workspace.getMetrics();
        if (disposed || !source || !destination?.blocks._blocks[blockId] || !metrics || !workspace.scrollbar) return;
        const {viewLeft, viewTop} = metrics;
        const scale = workspace.scale;
        const local = source === destination;
        const restore = () => {
            if (disposed || !freeLayout() || vm.editingTarget !== destination ||
                vm.runtime.getTargetById(source.id) !== source) return false;
            const apply = () => {
                if (disposed || !freeLayout() || vm.editingTarget !== source) return;
                if (workspace.scale !== scale) workspace.setScale(scale);
                const current = workspace.getMetrics();
                if (current) {
                    workspace.scrollbar.set(viewLeft - current.contentLeft, viewTop - current.contentTop);
                    if (local && origin) layoutAction(workspace.getInjectionDiv(), 'back', [origin.blockId, blockId]);
                }
            };
            if (local) apply();
            else {
                vm.setEditingTarget(source.id);
                flight.afterSwitch(apply);
            }
            return true;
        };
        const action = local ? 'jump' : 'jumpAcross';
        const report = layoutReport(workspace.getInjectionDiv(), action, ...(local ? ['back' as const] : []));
        const guidedSwitch = !local && Boolean(report);
        if (!local) vm.setEditingTarget(targetId);
        flight.start(restore, () => {
            if (disposed || vm.editingTarget?.id !== targetId) return;
            const block = workspace.getBlockById(blockId);
            if (!block || block.getRootBlock().id !== scriptId) return;
            if (block.getSvgRoot()?.closest('[data-tw-plus-hidden]') && isFolded(block.getRootBlock())) {
                fold(scriptId, false);
            }
            // Blockly's centerOnBlock includes every following block in the measured height.
            const {x, y} = block.getRelativeToSurfaceXY();
            const center = {x: x + (workspace.RTL ? -1 : 1) * block.width / 2, y: y + block.height / 2};
            const valid = () => !disposed && freeLayout() && vm.editingTarget === destination &&
                workspace.getBlockById(blockId) === block;
            if (valid()) flight.go(local ? origin : undefined, blockId, center, valid, () => {
                if (origin) report?.(action,
                    [origin.blockId, blockId]);
                block.getSvgRoot()?.querySelector(':scope > .blocklyPath')?.animate?.(
                    [{filter: 'brightness(1.6)'}, {filter: 'none'}], {duration: 700});
            });
        }, guidedSwitch);
    }

    const prototype = blocks.BlockSvg.prototype;
    const showContextMenu = prototype.showContextMenu_;
    const patched = function (this: StackBlock & {customContextMenu?(options: unknown[]): void}, event) {
        if (this.workspace !== workspace || this.isInFlyout || workspace.options.readOnly) {
            return showContextMenu.call(this, event);
        }
        const root = this.getRootBlock();
        const target = vm.editingTarget;
        const links = freeLayout() && vmBlock(root.id) ? scriptRelationMenu({
            targets: vm.runtime.targets, targetId: target.id, scriptId: root.id, blockId: this.id, japanese: japanese(),
            order: root.getDescendants(true).map(block => block.id),
            scriptTitle: id => workspace.getBlockById(id)?.toString(48),
            show(endpoint, origin) {
                if (vm.editingTarget === target) showEndpoint(endpoint, origin);
            },
            add(ids, all) {
                if (disposed || vm.editingTarget !== target || focus) return;
                const current = ids.filter(id => vmBlock(id) && workspace.getBlockById(id)?.getRootBlock().id === id);
                const before = scriptSelection.selected;
                scriptSelection.select([...before, ...current]);
                if (current.some(id => !before.includes(id))) {
                    layoutAction(workspace.getInjectionDiv(), all ? 'addAll' : 'add', [root.id, ...scriptSelection.selected]);
                }
            }
        }) : [];
        const hatMenu = this === root && isHatBlock(this) && (this.getNextBlock() || isFolded(this) || isLocked(this));
        if (!hatMenu && !links.length) return showContextMenu.call(this, event);
        const owned = Object.prototype.hasOwnProperty.call(this, 'customContextMenu');
        const custom = this.customContextMenu;
        const folded = isFolded(this);
        const locked = isLocked(this);
        const id = this.id;
        this.customContextMenu = function (options: {text: string; enabled: boolean; callback(): void}[]) {
            custom?.call(this, options);
            options.push(...links);
            if (!hatMenu) return;
            options.push({text: folded ? labels().unfold : labels().fold, enabled: true, _twPlusMenuRole: 'fold',
                twPlusMenuIcon: folded ? 'expand' : 'collapse', callback: () => fold(id, !folded)} as typeof options[number]);
            options.push({text: locked ? labels().unlock : labels().lock, enabled: true, _twPlusMenuRole: 'lock',
                twPlusMenuIcon: locked ? 'unlock' : 'lock', callback: () => lock(id, !locked)} as typeof options[number]);
        };
        try {
            return showContextMenu.call(this, event);
        } finally {
            if (owned) this.customContextMenu = custom;
            else delete this.customContextMenu;
        }
    };
    prototype.showContextMenu_ = patched;

    /** The hat of the locked script a block of this code area belongs to. */
    const lockedHat = (block: StackBlock | null | undefined) => {
        if (!block || block.workspace !== workspace) return undefined;
        const hat = block.getRootBlock();
        return isHatBlock(hat) && isLocked(hat) ? hat : undefined;
    };
    // Choose the drag target at mouse-down, before Blockly can unplug the pressed block.
    // Leave startBlock_ alone so clicks and field edits still refer to the original block.
    const gesture = blocks.Gesture?.prototype;
    const setTargetBlock = gesture?.setTargetBlock_;
    const scriptTarget = function (this: {shouldDuplicateOnDrag_?: boolean; mostRecentEvent_?: MouseEvent}, block: StackBlock) {
        if (this.shouldDuplicateOnDrag_ || workspace.options.readOnly || block.workspace !== workspace || block.isInFlyout) {
            return setTargetBlock.call(this, block);
        }
        const event = this.mostRecentEvent_;
        const shiftDrag = event?.button === 0 && event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey &&
            !focus && (getDockedScriptLayout(vm)?.view.view ?? 'free') === 'free';
        if (shiftDrag) markWholeScriptDrag(this);
        return setTargetBlock.call(this, shiftDrag ? block.getRootBlock() : lockedHat(block) ?? block);
    };
    if (setTargetBlock) gesture.setTargetBlock_ = scriptTarget;

    // Nothing snaps into a locked script or below it, and a locked script snaps to nothing.
    const connection = blocks.Connection?.prototype;
    const isConnectionAllowed = connection?.isConnectionAllowed;
    const lockedConnection = function (this: {sourceBlock_?: StackBlock}, candidate: {sourceBlock_?: StackBlock}, ...rest) {
        if (lockedHat(this.sourceBlock_) || lockedHat(candidate?.sourceBlock_)) return false;
        return isConnectionAllowed.call(this, candidate, ...rest);
    };
    if (isConnectionAllowed) connection.isConnectionAllowed = lockedConnection;

    const visibility = {
        paint: () => {
            if (!disposed) safePaint();
        },
        /** The code area has a size again, such as after moving to another view. */
        resized: () => {
            if (!disposed) reveal();
        },
        focus: (id?: string, onLost?: () => void, refit = false) => {
            if (!disposed) setFocus(id ? {id, onLost} : undefined, refit);
        },
        get focusedScript() { return focus?.id; },
        dispose() {
            if (disposed) return;
            disposed = true;
            if (visibilities.get(workspace) === visibility) visibilities.delete(workspace);
            workspace.removeChangeListener(listener);
            canvasObserver.disconnect();
            placement.dispose();
            flight.dispose();
            vm.runtime.removeListener('PROJECT_CHANGED', schedulePaint);
            if (frame !== undefined) view.cancelAnimationFrame(frame);
            if (prototype.showContextMenu_ === patched) prototype.showContextMenu_ = showContextMenu;
            if (gesture && gesture.setTargetBlock_ === scriptTarget) gesture.setTargetBlock_ = setTargetBlock;
            if (connection && connection.isConnectionAllowed === lockedConnection) connection.isConnectionAllowed = isConnectionAllowed;
            if (focus) {
                focus = undefined;
                restoreWorkspaceMethods();
            }
        }
    };
    visibilities.set(workspace, visibility);
    return visibility;
}

/** Paint the folded scripts of a read-only workspace, such as the preview of a code view. */
export function paintPreviewFolds(blocks, preview, target, label: string) {
    for (const top of preview.getTopBlocks(false) as StackBlock[]) {
        paintFold(top, isFoldedDefinition(target.blocks._blocks[top.id]), label);
    }
}
