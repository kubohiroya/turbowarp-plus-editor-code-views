// SPDX-License-Identifier: MPL-2.0
const installed = new WeakSet<object>();

/**
 * Places a script from its top block down. A block inside another starts where the connection that holds it is,
 * so each block and connection is moved once.
 */
function place(top, original: (this: unknown) => void, rendered: Set<any>) {
    const {x, y} = top.getRelativeToSurfaceXY();
    const waiting = [{block: top, x, y}];
    while (waiting.length) {
        const at = waiting.pop();
        const {block} = at;
        rendered.delete(block);
        for (const connection of block.getConnections_(true)) {
            connection.moveToOffset(at);
            if (!connection.isSuperior() || !connection.isConnected()) continue;
            const held = connection.targetConnection;
            const dx = connection.offsetInBlock_.x - held.offsetInBlock_.x;
            const dy = connection.offsetInBlock_.y - held.offsetInBlock_.y;
            const child = held.getSourceBlock();
            const root = child.getSvgRoot();
            // Scratch Blocks leaves out the transform of a block that is where its parent starts.
            if (dx || dy || root.hasAttribute('transform')) root.setAttribute('transform', `translate(${dx},${dy})`);
            waiting.push({block: child, x: at.x + dx, y: at.y + dy});
        }
        for (const icon of block.getIcons()) icon.computeIconLocation();
    }
    // Any other block that was drawn meanwhile keeps the way of Scratch Blocks.
    for (const block of rendered) if (block.workspace) original.call(block);
}

/**
 * Scratch Blocks draws a new script from its last block up. Each block looks up its place through all blocks above
 * it, then moves all blocks below it, so the time grows with the square of the length. This draws the blocks in the
 * same order and places them once at the end, with the same result.
 */
export function installQuickPlacement(blocks) {
    const {Xml} = blocks;
    const prototype = blocks.BlockSvg?.prototype;
    if (!Xml?.domToBlock || !prototype?.renderMoveConnections_ || installed.has(Xml)) return;
    installed.add(Xml);
    const {domToBlock} = Xml;
    const {renderMoveConnections_: original} = prototype;
    let rendered: Set<any> | undefined;
    prototype.renderMoveConnections_ = function () {
        if (rendered) rendered.add(this);
        else original.call(this);
    };
    Xml.domToBlock = function (...args) {
        const outer = rendered;
        // Older callers pass the workspace first.
        const workspace = args.find(value => value?.newBlock);
        const drawn = new Set<any>();
        rendered = workspace?.rendered && !workspace.isFlyout ? drawn : undefined;
        let top;
        try {
            top = domToBlock.apply(this, args);
            return top;
        } finally {
            rendered = outer;
            if (top?.rendered && drawn.size) place(top, original, drawn);
            else for (const block of drawn) if (block.workspace) original.call(block);
        }
    };
    // Blocks go one by one, each out of the document. Taking whole scripts out first leaves the document alone.
    const {WorkspaceSvg} = blocks;
    const clear = WorkspaceSvg?.prototype.clear;
    if (clear) WorkspaceSvg.prototype.clear = function (...args) {
        for (const block of this.getTopBlocks(false)) block.getSvgRoot?.()?.remove();
        return clear.apply(this, args);
    };
}
