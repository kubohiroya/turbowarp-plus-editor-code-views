// Scrolling a code area by dragging, whatever is under the pointer: Space+drag, as with the hand tool in
// Adobe's apps and Figma, or a middle-button drag. Shift+drag stays the marquee of script-selection.ts.

type Metrics = {viewWidth: number; viewHeight: number; contentLeft: number; contentTop: number;
    contentWidth: number; contentHeight: number};
type PanWorkspace = {
    getInjectionDiv(): HTMLElement;
    getMetrics(): Metrics | null;
    scrollX: number;
    scrollY: number;
    scrollbar?: {set(x: number, y: number): void} | null;
    isDragging?(): boolean;
};
type ScratchBlocks = {hideChaff?(): void};

const MIDDLE = 1;
/** Text the user types into, where Space must stay a space. */
const editable = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';

export const isSpace = (event: {code?: string; key?: string}) => event.code === 'Space' || event.key === ' ';

/**
 * The scroll position a drag of `delta` screen pixels reaches from `start`, kept inside the content as the
 * background drag of Scratch Blocks does, and the values its scrollbar pair takes for it.
 */
export function panScroll(metrics: Metrics, start: {x: number; y: number}, delta: {x: number; y: number}) {
    let x = Math.min(start.x + delta.x, -metrics.contentLeft);
    let y = Math.min(start.y + delta.y, -metrics.contentTop);
    x = Math.max(x, metrics.viewWidth - metrics.contentLeft - metrics.contentWidth);
    y = Math.max(y, metrics.viewHeight - metrics.contentTop - metrics.contentHeight);
    return {x: -x - metrics.contentLeft, y: -y - metrics.contentTop};
}

/**
 * Lets Space+drag and middle-button drag scroll the workspace even when the drag starts on a block.
 * Space is taken only while the pointer is over the workspace and no text field has focus, so the project
 * does not see that press; elsewhere it reaches the project as before.
 */
export function attachViewportPan({workspace, ScratchBlocks: blocks}: {workspace: PanWorkspace; ScratchBlocks: ScratchBlocks}) {
    const injection = workspace.getInjectionDiv();
    const document = injection.ownerDocument;
    const view = document.defaultView!;
    let spaceHeld = false;
    let pan: {abort: AbortController} | undefined;

    const paint = () => {
        if (pan) injection.setAttribute('data-tw-plus-pan', 'active');
        else if (spaceHeld) injection.setAttribute('data-tw-plus-pan', 'ready');
        else injection.removeAttribute('data-tw-plus-pan');
    };
    const shown = () => injection.isConnected && injection.getClientRects().length > 0;
    // Asked at each press: moving the code area to another pane from under the pointer sends no mouseleave,
    // so a remembered hover would keep taking Space from the project.
    const hovered = () => injection.matches(':hover');

    function startPan(event: MouseEvent, metrics: Metrics) {
        const abort = new view.AbortController();
        const origin = {x: event.clientX, y: event.clientY};
        const start = {x: workspace.scrollX, y: workspace.scrollY};
        const button = event.button;
        pan = {abort};
        paint();
        const options = {capture: true, signal: abort.signal};
        const scrollTo = (point: {clientX: number; clientY: number}) => {
            const {x, y} = panScroll(metrics, start, {x: point.clientX - origin.x, y: point.clientY - origin.y});
            workspace.scrollbar?.set(x, y);
        };
        document.addEventListener('mousemove', move => {
            move.preventDefault();
            move.stopPropagation();
            // A button released outside the window sends no mouseup here.
            if (!(move.buttons & (button === MIDDLE ? 4 : 1))) {
                endPan();
                return;
            }
            scrollTo(move);
        }, options);
        document.addEventListener('mouseup', up => {
            if (up.button !== button) return;
            up.preventDefault();
            up.stopPropagation();
            scrollTo(up);
            endPan();
        }, options);
        // Linux pastes on a middle click.
        document.addEventListener('auxclick', click => {
            if (click.button === MIDDLE) click.preventDefault();
        }, {...options, once: true});
    }

    function endPan() {
        if (!pan) return;
        pan.abort.abort();
        pan = undefined;
        paint();
    }

    function onMouseDown(event: MouseEvent) {
        const middle = event.button === MIDDLE;
        if (pan || !(middle || (event.button === 0 && spaceHeld))) return;
        if (workspace.isDragging?.() || !workspace.scrollbar) return;
        const metrics = workspace.getMetrics();
        if (!metrics) return;
        // Keep Blockly from starting a block drag or a marquee, and the browser from autoscrolling.
        event.preventDefault();
        event.stopPropagation();
        blocks.hideChaff?.();
        startPan(event, metrics);
    }

    function onKeyDown(event: KeyboardEvent) {
        if (!isSpace(event)) return;
        if (spaceHeld) {
            // Hide the key repeat from the project too.
            event.preventDefault();
            event.stopImmediatePropagation();
            return;
        }
        if (!hovered() || !shown() || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
        if ((event.target as Element | null)?.closest?.(editable) || workspace.isDragging?.()) return;
        // The GUI sends keys that reach the document to the project, and the page would scroll.
        event.preventDefault();
        event.stopImmediatePropagation();
        spaceHeld = true;
        paint();
    }

    function onKeyUp(event: KeyboardEvent) {
        if (!spaceHeld || !isSpace(event)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        spaceHeld = false;
        paint();
    }

    const release = () => {
        spaceHeld = false;
        endPan();
    };
    // Capture also hears each element losing focus; only the window losing it drops a held key.
    const onBlur = (event: Event) => {
        if (event.target === view) release();
    };

    const abort = new view.AbortController();
    const options = {capture: true, signal: abort.signal};
    // Capture on the injection div runs before the listeners Blockly and script-selection.ts put on its SVG.
    injection.addEventListener('mousedown', onMouseDown, options);
    view.addEventListener('keydown', onKeyDown, options);
    view.addEventListener('keyup', onKeyUp, options);
    view.addEventListener('blur', onBlur, options);

    return {
        /** Whether a drag is scrolling the workspace now. */
        get panning() {
            return Boolean(pan);
        },
        dispose() {
            release();
            abort.abort();
            injection.removeAttribute('data-tw-plus-pan');
        }
    };
}
