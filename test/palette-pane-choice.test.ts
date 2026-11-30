import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {test} from 'node:test';
import {getPalettePaneChoice} from '../dist/palette-pane-choice.js';
import {createCodePaneAdapter, readSavedCodePane} from '../dist/code-pane.js';
import {getCodeSession} from '../dist/workspace.js';

const layouts = (active?: string) => ({
    layouts: [
        {id: 'default', name: 'Standard', items: [], builtin: true},
        {id: 'a', name: 'A', items: []},
        {id: 'b', name: 'B', items: []}
    ],
    ...(active && {active})
});

test('a palette saved in one code tab is not shown in the others', () => {
    const choice = getPalettePaneChoice({});
    let redraws = 0;
    choice.subscribe(() => redraws++);
    choice.setCurrent('tab-1');
    const kept = choice.keep(layouts('a'), layouts('b'));
    assert.equal(kept.active, 'b', 'the project choice stays as it was');
    assert.equal(choice.shown(kept)?.active, 'a');
    assert.equal(redraws, 1);
    choice.setCurrent('tab-2');
    assert.equal(choice.shown(kept)?.active, 'b', 'a tab without its own choice shows the project choice');
    assert.equal(redraws, 2);
    choice.setCurrent('tab-1');
    assert.equal(choice.shown(kept)?.active, 'a');
});

test('a removed layout falls back to the project choice', () => {
    const choice = getPalettePaneChoice({});
    choice.setCurrent('tab-1');
    choice.set('tab-1', 'gone');
    assert.equal(choice.shown(layouts('b'))?.active, 'b');
});

test('without a code tab, saving changes the project choice', () => {
    const choice = getPalettePaneChoice({});
    assert.equal(choice.keep(layouts('a'), layouts('b')).active, 'a');
});

test('a code tab saves and restores its own palette', () => {
    const vm = Object.assign(new EventEmitter(), {runtime: {getTargetById: () => undefined}});
    getCodeSession(vm).bridge = {
        capturePane: () => ({scale: 1, x: 0, y: 0, visible: true, chrome: {mount() {}, dispose() {}}}),
        focusScript() {}
    } as never;
    const adapter = createCodePaneAdapter(vm, 'en');
    const pane = {id: 'view-1', targetId: 'hero', section: 0};
    adapter.restore(pane);
    getPalettePaneChoice(vm).keep(layouts('a'), undefined);
    const saved = adapter.serialize(pane);
    assert.equal(saved.paletteLayout, 'a');

    const other = Object.assign(new EventEmitter(), {runtime: {getTargetById: () => undefined}});
    createCodePaneAdapter(other, 'en').deserialize(pane, saved);
    assert.equal(getPalettePaneChoice(other).get(pane.id), 'a');
    assert.equal(readSavedCodePane({scale: 1, x: 0, y: 0, paletteLayout: 3}).paletteLayout, undefined);

    adapter.forgetPane(pane.id);
    assert.equal(getPalettePaneChoice(vm).get(pane.id), undefined);
    assert.equal(getPalettePaneChoice(vm).current, undefined);
});
