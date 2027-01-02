// SPDX-License-Identifier: MPL-2.0
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {JSDOM} from 'jsdom';
import {layoutAction, layoutReport} from '../dist/layout-action.js';

test('practice results stay within the pane that is waiting for an action', t => {
    const {window} = new JSDOM('<div></div><div></div>');
    t.after(() => window.close());
    const [pane, other] = window.document.querySelectorAll('div');
    const results: unknown[] = [];
    const receive = (e: Event) => results.push((e as CustomEvent).detail);
    pane.addEventListener('tw-plus-layout-action', receive);
    other.addEventListener('tw-plus-layout-action', receive);
    window.document.addEventListener('tw-plus-layout-action', receive);
    layoutAction(pane, 'toggle', ['key']);
    pane.setAttribute('data-tw-layout-practice', '');
    layoutAction(other, 'clear', []);
    layoutAction(pane, 'jump', ['call', 'def']);
    pane.removeAttribute('data-tw-layout-practice');
    layoutAction(pane, 'back', ['call', 'def']);
    assert.deepEqual(results, [{action: 'jump', ids: ['call', 'def']}]);
});

test('new providers use operation requests and ignore stale results without interpreting lesson names', t => {
    const {window} = new JSDOM('<div></div>');
    t.after(() => window.close());
    const pane = window.document.querySelector('div')!;
    assert.equal(layoutReport(pane, 'copy'), undefined);
    pane.dataset.twLayoutPractice = 'opaque-lesson';
    pane.dataset.twLayoutAction = 'copy';
    pane.dataset.twLayoutRequest = '1';
    const actions: unknown[] = [];
    pane.addEventListener('tw-plus-layout-action', e => actions.push((e as CustomEvent).detail));
    const first = layoutReport(pane, 'copy')!;
    assert.equal(layoutReport(pane, 'escape'), undefined);
    pane.dataset.twLayoutRequest = '2';
    first('copy', ['x']);
    layoutReport(pane, 'copy')!('copy', ['x']);
    assert.deepEqual(actions, [{requestId: '2', action: 'copy', ids: ['x']}]);
});
