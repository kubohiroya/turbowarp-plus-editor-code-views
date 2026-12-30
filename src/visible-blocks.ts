// SPDX-License-Identifier: MPL-2.0
import {offscreenAttribute, unlaidScripts} from './culled-scripts.ts';

/** How far outside the view a block is still drawn, in CSS pixels. */
const margin = 300;

/** Scripts with at least this many statement blocks are laid out in parts, and then stay laid out. */
const longScript = 100;

/** How many statement blocks are laid out at a time while the editor is idle. */
const layoutStep = 40;

/** How long the view rests before work that nobody sees starts, in ms. */
const rest = 200;

/** `''` is laid out but not painted. `'unlaid'` has no size either. */
type Hidden = '' | 'unlaid';

/** What a workspace remembers between checks. */
interface Drawing {
    /** Statement blocks whose own shapes are not drawn. */
    hidden: Map<any, Hidden>;
    /** Reporters that were rendered or connected since the last check. */
    changed: Set<any>;
    /** Top blocks of long scripts. Taking one out of the page and back again would stop the editor. */
    kept: WeakSet<object>;
    /** Those of them outside the view, with every block hidden. */
    away: WeakSet<object>;
    /** Statement blocks that are not laid out yet, by the top block of their script. */
    unlaid: Map<any, Set<any>>;
    /** Top blocks that moved out of the view and are not hidden yet. */
    leaving: Set<any>;
    /** Whether the view is being checked. */
    checking: boolean;
}
const drawings = new WeakMap<object, Drawing>();
const installed = new WeakSet<object>();

/** Runs a check of the view before the next paint whenever blocks move without the view moving. */
function installUpdates(blocks) {
    const prototype = blocks.BlockSvg?.prototype;
    if (!prototype || installed.has(prototype)) return;
    installed.add(prototype);
    const {updateIntersectionObserver, translate, moveDuringDrag, setIntersects, setParent} = prototype;
    // Rendering a block and connecting or disconnecting it both end here.
    prototype.updateIntersectionObserver = function () {
        const drawing = drawings.get(this.workspace);
        if (drawing) {
            if (this.outputConnection) drawing.changed.add(this);
            this.workspace.queueIntersectionCheck();
        }
        return updateIntersectionObserver.call(this);
    };
    // An edit can move blocks to another script. Those not laid out yet are only known by the script they loaded in.
    prototype.setParent = function (...args) {
        const drawing = drawings.get(this.workspace);
        if (drawing?.unlaid.size) {
            for (const block of [this, args[0]]) if (block) layOut(drawing, block.getRootBlock());
        }
        return setParent.apply(this, args);
    };
    prototype.translate = function (...args) {
        if (drawings.has(this.workspace)) this.workspace.queueIntersectionCheck();
        return translate.apply(this, args);
    };
    prototype.setIntersects = function (intersects) {
        const drawing = drawings.get(this.workspace);
        // Hiding a script makes the browser restyle all of it, so that waits until the view rests.
        if (intersects && drawing?.leaving.delete(this)) return;
        // The check hides each block of a long script instead.
        if (!intersects && drawing?.kept.has(this)) this.intersects_ = false;
        else if (!intersects && drawing?.checking && this.intersects_) drawing.leaving.add(this);
        else setIntersects.call(this, intersects);
    };
    prototype.moveDuringDrag = function (...args) {
        if (drawings.has(this.workspace)) this.workspace.queueIntersectionCheck();
        return moveDuringDrag.apply(this, args);
    };
}

/**
 * Hides or shows the shapes of a statement block and of the reporters in it, not the statements below or inside it.
 * Each shape is marked by itself: marking a group that holds the rest of the script makes the browser restyle
 * every block in it.
 */
function drawShapes(block, hidden: Hidden | undefined) {
    const root = block.getSvgRoot() as SVGElement | null;
    if (!root) return;
    const children = block.getChildren(false);
    const roots = new Set(children.map(child => child.getSvgRoot()));
    for (const node of root.children) {
        if (roots.has(node)) continue;
        if (hidden === undefined) node.removeAttribute(offscreenAttribute);
        else node.setAttribute(offscreenAttribute, hidden);
    }
    for (const child of children) if (child.outputConnection) drawShapes(child, hidden);
}

/** Lays out blocks of a script that were left out so far: `count` of them, or all. */
function layOut({hidden, unlaid}: Drawing, top, count = Infinity) {
    const waiting = unlaid.get(top);
    if (!waiting) return;
    for (const block of waiting) {
        if (count-- <= 0) return;
        waiting.delete(block);
        if (!block.workspace || hidden.get(block) !== 'unlaid') continue;
        hidden.set(block, '');
        drawShapes(block, '');
    }
    unlaid.delete(top);
    const root = top.getSvgRoot();
    if (root) unlaidScripts.delete(root);
}

/** A statement block and all statements below and inside it. */
function* statements(blocks, first) {
    const waiting = [first];
    while (waiting.length) {
        for (let block = waiting.pop(); block; block = block.getNextBlock()) {
            yield block;
            for (const input of block.inputList) {
                const inner = input.type === blocks.NEXT_STATEMENT && input.connection?.targetBlock();
                if (inner) waiting.push(inner);
            }
        }
    }
}

const libraries = new WeakMap<object, any>();

/**
 * Leaves out every block of a long script that was just loaded, until it is near the view. Returns whether it did;
 * a short script is left to Scratch Blocks.
 */
export function loadedOutsideView(top): boolean {
    const drawing = drawings.get(top.workspace);
    if (!drawing || top.outputConnection) return false;
    const rows = new Set(statements(libraries.get(top.workspace), top));
    if (rows.size < longScript) return false;
    const {hidden, kept, away, unlaid} = drawing;
    for (const block of rows) {
        hidden.set(block, 'unlaid');
        drawShapes(block, 'unlaid');
    }
    kept.add(top);
    away.add(top);
    unlaid.set(top, rows);
    unlaidScripts.add(top.getSvgRoot());
    top.setIntersects(false);
    return true;
}

/**
 * Scratch Blocks leaves out only scripts that are wholly outside the view, so one long script draws every block it
 * has whenever any part of it shows. This also leaves out the single blocks of a script that are above or below the
 * view. Once a long script was in the view, its other blocks are laid out while the editor is idle; from then on
 * they keep their place in the page, so their size and position can be read.
 */
export function drawVisibleBlocks(blocks, workspace) {
    const observer = workspace.intersectionObserver;
    if (!observer?.checkForIntersections || !blocks.BlockSvg?.prototype.updateIntersectionObserver ||
        drawings.has(workspace)) return;
    installUpdates(blocks);
    const drawing: Drawing = {hidden: new Map(), changed: new Set(), kept: new WeakSet(), away: new WeakSet(), unlaid: new Map(),
        leaving: new Set(), checking: false};
    drawings.set(workspace, drawing);
    libraries.set(workspace, blocks);
    const {hidden, changed, kept, away, unlaid, leaving} = drawing;
    const view: Window = workspace.getParentSvg().ownerDocument.defaultView;
    /** Top blocks of the scripts that were in the view. */
    const shown = new WeakSet<object>();
    let resting = false;
    let hiding = false;
    let place = '';
    let movedAt = 0;

    /** Runs a step of unseen work while the editor is idle and the view rests. */
    function whenIdle(step: () => void) {
        const left = movedAt + rest - view.performance.now();
        // The view may have moved again by the time the editor is idle.
        const start = () => {if (view.performance.now() < movedAt + rest) whenIdle(step); else step();};
        if (left > 0) view.setTimeout(() => whenIdle(step), left);
        else if (view.requestIdleCallback) view.requestIdleCallback(start, {timeout: 1000});
        else view.setTimeout(start, 30);
    }

    /** Hides the scripts that moved out of the view, one at a time. */
    function hideLater() {
        if (hiding || !leaving.size) return;
        hiding = true;
        whenIdle(() => {
            hiding = false;
            if (!observer.workspace) return;
            for (const block of leaving) {
                leaving.delete(block);
                if (!block.workspace || block.getParent()) continue;
                block.setIntersects(false);
                break;
            }
            hideLater();
        });
    }

    /** Lays out the rest of the scripts that were in the view, a few blocks at a time. */
    function layOutLater() {
        if (resting || ![...unlaid.keys()].some(top => shown.has(top))) return;
        resting = true;
        const step = () => {
            resting = false;
            if (!observer.workspace) return;
            for (const top of unlaid.keys()) {
                if (!shown.has(top)) continue;
                layOut(drawing, top, layoutStep);
                break;
            }
            layOutLater();
        };
        // One step a frame: the browser lays it out before the next one.
        view.requestAnimationFrame(() => whenIdle(step));
    }

    function show(block, value: boolean) {
        const state = hidden.get(block);
        if ((state === undefined) === value) return;
        if (value) hidden.delete(block); else hidden.set(block, '');
        drawShapes(block, value ? undefined : '');
    }

    /**
     * Checks a statement block and all below and inside it, and returns how many there are. `y` is where the block
     * starts, in workspace units.
     */
    function check(first, y: number, top: number, bottom: number): number {
        let count = 0;
        for (let block = first; block;) {
            count++;
            show(block, y <= bottom && y + block.height >= top);
            for (const input of block.inputList) {
                const inner = input.type === blocks.NEXT_STATEMENT && input.connection?.targetBlock();
                if (inner) count += check(inner, y + blocks.utils.getRelativeXY(inner.getSvgRoot()).y, top, bottom);
            }
            const next = block.getNextBlock();
            if (next) y += blocks.utils.getRelativeXY(next.getSvgRoot()).y;
            block = next;
        }
        return count;
    }

    const {checkForIntersections} = observer;
    observer.checkForIntersections = () => {
        drawing.checking = true;
        try {
            checkForIntersections();
        } finally {drawing.checking = false;}
        if (!observer.workspace) return;
        for (const block of hidden.keys()) if (!block.workspace) hidden.delete(block);
        for (const top of unlaid.keys()) if (!top.workspace) unlaid.delete(top);
        // A reporter follows the statement block that it is in now, or is drawn when it is by itself.
        for (const block of changed) {
            if (!block.workspace) continue;
            let owner = block;
            while (owner.outputConnection && owner.getParent()) owner = owner.getParent();
            const wanted = hidden.get(owner);
            const path = block.getSvgRoot()?.querySelector(':scope > .blocklyPath');
            if (path && path.getAttribute(offscreenAttribute) !== (wanted ?? null)) drawShapes(block, wanted);
        }
        changed.clear();
        const {scale} = workspace;
        const moved = workspace.isDragSurfaceActive_ ? workspace.workspaceDragSurface_.SVG_ : workspace.getCanvas();
        const {x, y} = blocks.utils.getRelativeXY(moved);
        if (place !== (place = `${x} ${y} ${scale}`)) movedAt = view.performance.now();
        const top = (-y - margin) / scale;
        const bottom = (workspace.getParentSvg().height.baseVal.value - y + margin) / scale;
        for (const block of workspace.getTopBlocks(false)) {
            if (!block.rendered || !(block.intersects_ || kept.has(block)) || block.outputConnection ||
                block.isInsertionMarker?.() || !block.intersects_ && away.has(block) || leaving.has(block)) continue;
            const count = check(block, block.getRelativeToSurfaceXY().y, top, bottom);
            if (count >= longScript) kept.add(block); else kept.delete(block);
            if (block.intersects_) {
                shown.add(block);
                away.delete(block);
            } else away.add(block);
        }
        layOutLater();
        hideLater();
    };
    observer.queueIntersectionCheck();
}
