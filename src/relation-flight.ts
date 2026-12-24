// SPDX-License-Identifier: MPL-2.0

type Point = {x: number; y: number};

export type FlightOrigin = {blockId: string; reverse?: boolean};

interface FlightWorkspace {
    scale: number;
    getCanvas(): SVGGraphicsElement;
    getMetrics(): {contentLeft: number; contentTop: number; viewLeft: number; viewTop: number;
        viewWidth: number; viewHeight: number};
    scrollbar?: {set(x: number, y: number): void};
}

/** Follow a rendered, local relation in the free workspace. Never move any blocks. */
export function relationFlight(workspace: FlightWorkspace) {
    const canvas = workspace.getCanvas();
    const view = canvas.ownerDocument.defaultView!;
    const listeners = new view.AbortController();
    const options = {capture: true, signal: listeners.signal};
    let pending: number | undefined;
    let back: (() => boolean) | undefined;
    let stop: (() => void) | undefined;
    let retryAfter = 0;
    let guidedSwitch = false;
    function cancel() {
        back = undefined;
        guidedSwitch = false;
        if (pending !== undefined) view.cancelAnimationFrame(pending);
        pending = undefined;
        stop?.();
    }

    // The host restores a sprite's saved viewport when switching targets.
    function afterSwitch(callback: () => void) {
        pending = view.requestAnimationFrame(() => {
            pending = undefined;
            callback();
        });
    }

    function start(restore: () => boolean, begin: () => void, switchingForLesson = false) {
        cancel();
        guidedSwitch = switchingForLesson;
        back = restore;
        afterSwitch(begin);
    }

    // Only the first action after a jump can use its return position.
    view.addEventListener('keydown', event => {
        if (!back) return;
        const restore = back;
        cancel();
        if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing ||
            event.ctrlKey || event.metaKey || event.altKey || event.shiftKey ||
            (event.target as Element)?.closest?.('.blocklyContextMenu, dialog, [role="dialog"], input, textarea, select, [contenteditable=""], [contenteditable="true"]') ||
            !canvas.getClientRects().length || !restore()) return;
        event.preventDefault();
        event.stopImmediatePropagation();
    }, options);
    // Finishing a lesson prompt reflows the stage and emits a synthetic resize.
    // It is not a user action and must not consume Escape on the destination tab.
    view.addEventListener('resize', event => {
        if (!guidedSwitch || event.isTrusted) cancel();
    }, options);
    for (const type of ['pointerdown', 'wheel']) {
        view.addEventListener(type, cancel, {...options, passive: true});
    }
    view.addEventListener('blur', cancel, {signal: listeners.signal});

    function go(origin: FlightOrigin | undefined, targetId: string, target: Point,
        valid: () => boolean, arrived: () => void) {
        const m = workspace.getMetrics();
        const bar = workspace.scrollbar;
        if (!m || !bar) return;
        const scale = workspace.scale;
        const center = {x: m.viewLeft + m.viewWidth / 2, y: m.viewTop + m.viewHeight / 2};
        const end = {x: target.x * scale, y: target.y * scale};
        const move = (x: number, y: number) => bar.set(x - m.contentLeft - m.viewWidth / 2,
            y - m.contentTop - m.viewHeight / 2);
        const finish = () => {
            stop?.();
            move(end.x, end.y);
            arrived();
        };
        const distance = Math.hypot(end.x - center.x, end.y - center.y);
        if (!origin || distance < 48 || view.performance.now() < retryAfter ||
            view.matchMedia('(prefers-reduced-motion: reduce)').matches) return finish();

        // Arrow paths use canvas coordinates. Do not follow the stub that points off a sprite.
        const source = origin.reverse ? targetId : origin.blockId;
        const destination = origin.reverse ? origin.blockId : targetId;
        const selector = `:scope > [data-script-relation-layer] > [data-source-call="${CSS.escape(source)}"]` +
            `[data-destination-block="${CSS.escape(destination)}"]:not([data-script-external]) > .tw-script-relation-line`;
        const path = canvas.parentElement?.querySelector<SVGPathElement>(selector);
        const length = path?.getTotalLength();
        if (!length || !path.getClientRects().length) return finish();

        const pointAt = (t: number) => path.getPointAtLength(length * (origin.reverse ? 1 - t : t));
        const first = pointAt(0), last = pointAt(1);
        const duration = Math.min(760, 320 + distance * .18);
        const line = path.parentElement!;
        line.setAttribute('data-flying', '');
        let frame: number;
        stop = () => {
            view.cancelAnimationFrame(frame);
            line.removeAttribute('data-flying');
            stop = undefined;
        };
        const start = view.performance.now();
        let previous = 0, slow = 0;
        function tick(now: number) {
            if (!valid() || !canvas.isConnected || workspace.scale !== scale) return cancel();
            const elapsed = Math.max(0, now - start);
            const interval = previous ? now - previous : 0;
            previous = now;
            slow = interval > 34 ? slow + 1 : 0;
            if (interval > 80 || slow >= 2) {
                retryAfter = now + 5000;
                return finish();
            }
            if (elapsed >= duration || !path.isConnected) return finish();
            // Arc length gives smooth speed even for backward links. Blend the camera offsets
            // so that neither the first frame nor the final centering introduces a jump.
            const t = (1 - Math.cos(Math.PI * elapsed / duration)) / 2;
            const point = pointAt(t);
            move(point.x * scale + (center.x - first.x * scale) * (1 - t) + (end.x - last.x * scale) * t,
                point.y * scale + (center.y - first.y * scale) * (1 - t) + (end.y - last.y * scale) * t);
            frame = view.requestAnimationFrame(tick);
        }
        frame = view.requestAnimationFrame(tick);
    }
    return {start, go, afterSwitch, dispose() {
        cancel();
        listeners.abort();
    }};
}
