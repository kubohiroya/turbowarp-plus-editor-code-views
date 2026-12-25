// SPDX-License-Identifier: MPL-2.0
/** Results stay local to the Blockly pane. Only a pending exercise needs them. */
export type LayoutAction = 'toggle' | 'marquee' | 'exclude' | 'clear' | 'hover' | 'move' |
    'jump' | 'back' | 'add' | 'addAll' | 'neighbors' | 'start' | 'pin' | 'unpin' |
    'pause' | 'resume' | 'apply' | 'cancel' | 'escape' | 'copy' | 'jumpAcross' | 'unpinAll' |
    'arrowsOff' | 'arrowsOn' | 'delete' | 'lock' | 'unlock' | 'deleteBlocked';

export function layoutAction(pane: HTMLElement, action: LayoutAction, ids: readonly string[]) {
    if (!pane?.hasAttribute?.('data-tw-layout-practice')) return;
    const view = pane.ownerDocument.defaultView;
    if (view) pane.dispatchEvent(new view.CustomEvent('tw-plus-layout-action', {detail: {action, ids}}));
}
