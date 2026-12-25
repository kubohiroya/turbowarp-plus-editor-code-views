// SPDX-License-Identifier: MPL-2.0
/** Zooming the blocks of a palette with the wheel or a pinch. */

export const paletteZoom = {min: 0.5, max: 2.5};

const clamp = (zoom: number) => Math.min(paletteZoom.max, Math.max(paletteZoom.min, zoom));

export interface PaletteZoomOptions {
    zoom(): number;
    change(zoom: number): void;
    /** Whether the wheel scrolls something there. It zooms only with Ctrl or ⌘ then, and by itself elsewhere. */
    scrolls(target: Element): boolean;
    /** Two fingers are down, so what the first one started ends. */
    pinching?(): void;
}

export function attachPaletteZoom(element: HTMLElement, {zoom, change, scrolls, pinching}: PaletteZoomOptions) {
    const events = new AbortController();
    const options = {signal: events.signal, capture: true, passive: false};
    const take = (event: Event) => {
        event.preventDefault();
        event.stopPropagation();
    };
    const set = (next: number) => {
        const value = clamp(next);
        if (value !== zoom()) change(value);
    };
    // A trackpad reports a pinch as a wheel with Ctrl.
    element.addEventListener('wheel', event => {
        if (!event.deltaY || !(event.ctrlKey || event.metaKey) && scrolls(event.target as Element)) return;
        take(event);
        const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : 1);
        // One notch of a mouse wheel is about a tenth, whatever number of pixels the browser gives it.
        set(zoom() * Math.exp(-Math.max(-60, Math.min(60, pixels)) * (Math.abs(pixels) < 30 ? 0.01 : 0.0017)));
    }, options);

    let pinch: {distance: number; zoom: number} | undefined;
    const distance = ({touches}: TouchEvent) =>
        Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY);
    element.addEventListener('touchstart', event => {
        if (event.touches.length !== 2) return;
        take(event);
        pinching?.();
        pinch = {distance: Math.max(1, distance(event)), zoom: zoom()};
    }, options);
    element.addEventListener('touchmove', event => {
        if (!pinch) return;
        take(event);
        if (event.touches.length === 2) set(pinch.zoom * distance(event) / pinch.distance);
    }, options);
    for (const type of ['touchend', 'touchcancel'] as const) {
        element.addEventListener(type, event => {
            if (pinch && !event.touches.length) pinch = undefined;
        }, options);
    }

    // Safari reports a trackpad pinch with events of its own.
    let start = 1;
    element.addEventListener('gesturestart', event => {
        take(event);
        start = zoom();
    }, options);
    element.addEventListener('gesturechange', event => {
        take(event);
        if (!pinch) set(start * ((event as Event & {scale?: number}).scale ?? 1));
    }, options);
    return () => events.abort();
}
