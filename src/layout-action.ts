// SPDX-License-Identifier: MPL-2.0
/** Results stay local to the Blockly pane. Only a pending exercise needs them. */
export type LayoutAction = 'toggle' | 'marquee' | 'exclude' | 'clear' | 'hover' | 'move' |
    'jump' | 'back' | 'add' | 'addAll' | 'neighbors' | 'start' | 'pin' | 'unpin' |
    'pause' | 'resume' | 'apply' | 'cancel' | 'escape' | 'copy' | 'jumpAcross' | 'unpinAll' |
    'arrowsOff' | 'arrowsOn' | 'delete' | 'lock' | 'unlock' | 'deleteBlocked';

/** Capture the operation before a menu, animation or VM call can outlive its request. */
export function layoutReport(pane: HTMLElement, ...actions: LayoutAction[]) {
    const token = pane?.getAttribute?.('data-tw-layout-practice');
    if (token == null) return;
    const requestId = pane.getAttribute('data-tw-layout-request');
    // Earlier guides used an action name with an optional generation suffix.
    const requested = pane.getAttribute('data-tw-layout-action') ?? token.split('-')[0];
    if (actions.length && !actions.some(action => action === requested)) return;
    return (action: LayoutAction, ids: readonly string[]) => {
        if (pane.getAttribute('data-tw-layout-practice') !== token ||
            pane.getAttribute('data-tw-layout-request') !== requestId) return;
        const view = pane.ownerDocument.defaultView;
        const detail = requestId === null ? {action, ids} : {action, ids, requestId};
        if (view) pane.dispatchEvent(new view.CustomEvent('tw-plus-layout-action', {detail}));
    };
}

export function layoutAction(pane: HTMLElement, action: LayoutAction, ids: readonly string[]) {
    layoutReport(pane)?.(action, ids);
}
