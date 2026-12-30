// SPDX-License-Identifier: MPL-2.0
import {offscreenAttribute} from './culled-scripts.ts';

/** How far outside the view a block is still drawn, in CSS pixels. */
const margin = 300;

/** Scripts with at least this many statement blocks stay laid out once they were in the view. */
const longScript = 100;

/** What a workspace remembers between checks. */
interface Drawing {
    /** Statement blocks whose own shapes are not drawn. */
    hidden: Set<any>;
    /** Reporters that were rendered or connected since the last check. */
    changed: Set<any>;
    /** Long scripts that were in the view. Taking one out of the page and back again would stop the editor. */
    kept: WeakSet<object>;
}
const drawings = new WeakMap<object, Drawing>();
const installed = new WeakSet<object>();

/** Runs a check of the view before the next paint whenever blocks move without the view moving. */
function installUpdates(blocks) {
    const prototype = blocks.BlockSvg?.prototype;
    if (!prototype || installed.has(prototype)) return;
    installed.add(prototype);
    const {updateIntersectionObserver, translate, moveDuringDrag, setIntersects} = prototype;
    // Rendering a block and connecting or disconnecting it both end here.
    prototype.updateIntersectionObserver = function () {
        const drawing = drawings.get(this.workspace);
        if (drawing) {
            if (this.outputConnection) drawing.changed.add(this);
            this.workspace.queueIntersectionCheck();
        }
        return updateIntersectionObserver.call(this);
    };
    prototype.translate = function (...args) {
        if (drawings.has(this.workspace)) this.workspace.queueIntersectionCheck();
        return translate.apply(this, args);
    };
    prototype.setIntersects = function (intersects) {
        // The check hides each block of a long script instead.
        if (!intersects && drawings.get(this.workspace)?.kept.has(this)) this.intersects_ = false;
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
function drawShapes(block, hidden: boolean) {
    const root = block.getSvgRoot() as SVGElement | null;
    if (!root) return;
    const children = block.getChildren(false);
    const roots = new Set(children.map(child => child.getSvgRoot()));
    for (const node of root.children) if (!roots.has(node)) node.toggleAttribute(offscreenAttribute, hidden);
    for (const child of children) if (child.outputConnection) drawShapes(child, hidden);
}

/**
 * Scratch Blocks leaves out only scripts that are wholly outside the view, so one long script draws every block it
 * has whenever any part of it shows. This also leaves out the single blocks of a script that are above or below the
 * view. They keep their place in the page, so their size and position can still be read.
 */
export function drawVisibleBlocks(blocks, workspace) {
    const observer = workspace.intersectionObserver;
    if (!observer?.checkForIntersections || !blocks.BlockSvg?.prototype.updateIntersectionObserver ||
        drawings.has(workspace)) return;
    installUpdates(blocks);
    const drawing: Drawing = {hidden: new Set(), changed: new Set(), kept: new WeakSet()};
    drawings.set(workspace, drawing);
    const {hidden, changed, kept} = drawing;

    function show(block, value: boolean) {
        if (hidden.has(block) !== value) return;
        if (value) hidden.delete(block); else hidden.add(block);
        drawShapes(block, !value);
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
        checkForIntersections();
        if (!observer.workspace) return;
        for (const block of hidden) if (!block.workspace) hidden.delete(block);
        // A reporter follows the statement block that it is in now, or is drawn when it is by itself.
        for (const block of changed) {
            if (!block.workspace) continue;
            let owner = block;
            while (owner.outputConnection && owner.getParent()) owner = owner.getParent();
            const wanted = hidden.has(owner);
            const path = block.getSvgRoot()?.querySelector(':scope > .blocklyPath');
            if (path && path.hasAttribute(offscreenAttribute) !== wanted) drawShapes(block, wanted);
        }
        changed.clear();
        const {scale} = workspace;
        const moved = workspace.isDragSurfaceActive_ ? workspace.workspaceDragSurface_.SVG_ : workspace.getCanvas();
        const {y} = blocks.utils.getRelativeXY(moved);
        const top = (-y - margin) / scale;
        const bottom = (workspace.getParentSvg().height.baseVal.value - y + margin) / scale;
        for (const block of workspace.getTopBlocks(false)) {
            if (!block.rendered || !(block.intersects_ || kept.has(block)) || block.outputConnection ||
                block.isInsertionMarker?.()) continue;
            const count = check(block, block.getRelativeToSurfaceXY().y, top, bottom);
            if (count >= longScript) kept.add(block); else kept.delete(block);
        }
    };
    observer.queueIntersectionCheck();
}
