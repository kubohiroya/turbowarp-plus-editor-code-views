import assert from 'node:assert/strict';
import {test} from 'node:test';
import {JSDOM} from 'jsdom';
import {attachPaletteZoom, paletteZoom} from '../src/palette-zoom.ts';

test('the wheel zooms with Ctrl, or where it scrolls nothing, and a pinch zooms by the distance of the fingers', t => {
    const {window} = new JSDOM('<div id="pane"><p id="list"></p></div>');
    const {document} = window;
    // JSDOM takes only a signal of its own.
    const {AbortController} = globalThis;
    globalThis.AbortController = window.AbortController;
    t.after(() => { globalThis.AbortController = AbortController; });
    const pane = document.querySelector<HTMLElement>('#pane')!;
    const list = document.querySelector('#list')!;
    let zoom = 1;
    const stop = attachPaletteZoom(pane, {zoom: () => zoom, change: next => { zoom = next; }, scrolls: target => target === list});
    const wheel = (target: Element, init: WheelEventInit) =>
        target.dispatchEvent(new window.WheelEvent('wheel', {bubbles: true, cancelable: true, ...init}));

    assert.ok(wheel(list, {deltaY: -100}), 'the list scrolls');
    assert.equal(zoom, 1);
    assert.equal(wheel(list, {deltaY: -100, ctrlKey: true}), false);
    assert.ok(zoom > 1.05 && zoom < 1.2);
    wheel(pane, {deltaY: 100});
    assert.ok(Math.abs(zoom - 1) < 1e-9, 'one notch back');

    const touch = (type: string, ...points: [number, number][]) => {
        const event = new window.Event(type, {bubbles: true, cancelable: true});
        Object.assign(event, {touches: points.map(([clientX, clientY]) => ({clientX, clientY}))});
        list.dispatchEvent(event);
    };
    touch('touchstart', [0, 0], [100, 0]);
    touch('touchmove', [0, 0], [150, 0]);
    assert.equal(zoom, 1.5);
    touch('touchmove', [0, 0], [900, 0]);
    assert.equal(zoom, paletteZoom.max);
    touch('touchend');
    stop();
    wheel(pane, {deltaY: 100});
    assert.equal(zoom, paletteZoom.max);
    window.close();
});
