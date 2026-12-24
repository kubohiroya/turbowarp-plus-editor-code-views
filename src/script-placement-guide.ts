// SPDX-License-Identifier: MPL-2.0
interface HatBlock {
    id: string;
    previousConnection?: unknown;
    outputConnection?: unknown;
    nextConnection?: {offsetInBlock_?: {x: number; y: number}} | null;
    height?: number;
    isInFlyout?: boolean;
}

export const isHatBlock = (block: HatBlock) => !block.previousConnection && !block.outputConnection;

interface GuideOptions {
    surface: SVGSVGElement;
    onEnlarge?(id: string): void;
    canvas: SVGElement;
    selector: string;
    getScale(): number;
    isDragging(): boolean;
    resolve(root: SVGGElement): {top: HatBlock; hat: SVGElement; body?: SVGElement | null} | undefined;
}

/** Keep hats readable during manual placement without changing Blockly's scale or block coordinates. */
export function attachPlacementGuide({surface, canvas, selector, getScale, isDragging, resolve, onEnlarge}: GuideOptions) {
    const document = surface.ownerDocument;
    const view = document.defaultView!;
    let held = false;
    let pointer: {x: number; y: number} | undefined;
    let active: {root: SVGGElement; hat: SVGElement; body?: SVGElement | null; next: ChildNode | null} | undefined;

    function clear() {
        if (!active) return;
        const {root, hat, body, next} = active;
        active = undefined;
        hat.removeAttribute('data-tw-plus-placement');
        hat.style.removeProperty('--tw-plus-hat-scale');
        hat.style.removeProperty('--tw-plus-hat-origin');
        body?.removeAttribute('data-tw-plus-placement');
        // Restore paint order unless Blockly has moved the script to its drag surface.
        if (next && root.parentNode === canvas && next.parentNode === canvas) canvas.insertBefore(root, next);
    }

    function refresh() {
        if (!held) return;
        const scale = getScale();
        if (!(scale > 0 && scale <= 0.75) || surface.hasAttribute('data-script-serial') ||
            surface.hasAttribute('data-arranging-scripts')) return clear();
        // Blockly moves the dragged script out of the canvas until the drop.
        if (isDragging()) return;
        // Moving the hat to the front can temporarily clear :hover. Hit-test the last pointer position.
        const root = pointer ?
            document.elementFromPoint(pointer.x, pointer.y)?.closest<SVGGElement>(selector) :
            canvas.querySelector<SVGGElement>(`${selector}:hover`);
        const target = root?.parentNode === canvas && resolve(root);
        if (!target || !isHatBlock(target.top) || target.top.isInFlyout) return clear();
        const {top, hat, body} = target;
        if (active?.root !== root || active.hat !== hat || active.body !== body) {
            clear();
            active = {root, hat, body, next: root.nextSibling};
            hat.dataset.twPlusPlacement = 'hat';
            onEnlarge?.(top.id);
            if (body) body.dataset.twPlusPlacement = 'body';
            // Keep the enlarged label in front of neighbouring scripts.
            if (active.next) canvas.appendChild(root);
        }
        const notch = top.nextConnection?.offsetInBlock_;
        hat.style.setProperty('--tw-plus-hat-scale', String(1 / scale));
        hat.style.setProperty('--tw-plus-hat-origin', `${notch?.x ?? 0}px ${notch?.y ?? top.height ?? 0}px`);
    }

    const observer = new view.MutationObserver(refresh);
    const release = () => {
        held = false;
        observer.disconnect();
        clear();
    };
    const abort = new view.AbortController();
    const options = {capture: true, signal: abort.signal};
    view.addEventListener('keydown', event => {
        if (event.key !== 'Shift' || held || event.repeat || event.isComposing ||
            (event.target as Element)?.closest?.('input, textarea, select, [contenteditable="true"], [contenteditable=""]')) return;
        held = true;
        if (canvas !== surface) observer.observe(canvas, {attributeFilter: ['transform']});
        observer.observe(surface, {attributeFilter: ['data-script-serial', 'data-arranging-scripts', 'viewBox']});
        refresh();
    }, options);
    function track(event: MouseEvent) {
        pointer = {x: event.clientX, y: event.clientY};
    }
    surface.addEventListener('mousemove', track, options);
    surface.addEventListener('mouseover', event => {
        track(event);
        refresh();
    }, options);
    surface.addEventListener('mouseleave', () => {
        pointer = undefined;
        if (!isDragging()) clear();
    }, {signal: abort.signal});
    view.addEventListener('mouseup', track, options);
    view.addEventListener('keyup', event => {
        if (event.key === 'Shift' && !event.shiftKey) release();
    }, options);
    view.addEventListener('blur', release, {signal: abort.signal});
    return {
        refresh,
        dispose() {
            abort.abort();
            release();
        }
    };
}
