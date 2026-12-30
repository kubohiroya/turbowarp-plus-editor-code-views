// SPDX-License-Identifier: MPL-2.0
import {loadedOutsideView} from './visible-blocks.ts';

const installed = new WeakSet<object>();

/**
 * Scratch Blocks hides a script outside the view, but only after the workspace has loaded. Until then the browser
 * styles and lays out every block of it, which takes seconds for a script of a thousand blocks. This marks each
 * script as outside the view while it loads; the intersection check then shows the ones in view, before a paint.
 */
export function installOffscreenLoad(blocks) {
    const {Xml} = blocks;
    if (!Xml?.domToWorkspace || !Xml.domToBlock || installed.has(Xml)) return;
    installed.add(Xml);
    const {domToWorkspace, domToBlock} = Xml;
    let loading;
    Xml.domToWorkspace = function (...args) {
        const outer = loading;
        // Older callers pass the workspace first.
        const workspace = args.find(value => value?.intersectionObserver && value.rendered && !value.isFlyout);
        loading = workspace;
        try {
            return domToWorkspace.apply(this, args);
        } finally {
            loading = outer;
            workspace?.intersectionObserver?.queueIntersectionCheck();
        }
    };
    Xml.domToBlock = function (...args) {
        const block = domToBlock.apply(this, args);
        if (loading && block?.workspace === loading && !block.getParent() && !loadedOutsideView(block)) {
            block.setIntersects?.(false);
        }
        return block;
    };
}
