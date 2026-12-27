// SPDX-License-Identifier: MPL-2.0
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHorizontalBlockPalette} from '../dist/horizontal-block-palette.js';
import {paletteScreenStateKey} from '../dist/palette-category-visibility.js';
import {getPalettePaneChoice} from '../dist/palette-pane-choice.js';

function fixture() {
    const runtimeListeners = new Map();
    const vmListeners = new Map();
    const stage = {id: 'stage', isStage: true, isOriginal: true, getName: () => 'Stage', blocks: {_blocks: {}}};
    const sprite = {id: 'sprite', isStage: false, isOriginal: true, getName: () => 'Sprite', blocks: {_blocks: {}}};
    const changed = {count: 0};
    let next = 0;
    const addBlocks = (blocks, id) => {
        const target = id === stage.id ? stage : sprite;
        return blocks.map(block => {
            const blockId = String(++next);
            target.blocks._blocks[blockId] = block;
            return blockId;
        });
    };
    const vm = {
        editingTarget: stage,
        runtime: {targets: [stage, sprite], _blockInfo: [{id: 'pen', name: 'Pen', blocks: [{json: {type: 'pen_clear'}}]}],
            getTargetForStage: () => stage, emitProjectChanged() {changed.count++;},
            on: (event, listener) => runtimeListeners.set(event, listener),
            off: event => runtimeListeners.delete(event)},
        on: (event, listener) => vmListeners.set(event, listener),
        off: event => vmListeners.delete(event),
        duplicateSprite: async () => undefined,
        addSprite: async () => undefined,
        shareBlocksToTarget: async (payload, id) => {
            addBlocks(Array.isArray(payload) ? payload : payload.blocks, id);
            return 'legacy result';
        },
        shareBlocksToTargetWithReceipt: async (blocks, id, hooks?) => hooks?.prepare?.(blocks) === false ?
            null : {blockIds: addBlocks(blocks, id)}
    };
    let registrations = 0;
    const api = createHorizontalBlockPalette({getScratchBlocks: () => undefined, openExtensionLibrary() {}, styles: {}});
    const original = {duplicate: vm.duplicateSprite, add: vm.addSprite, share: vm.shareBlocksToTarget,
        shareWithReceipt: vm.shareBlocksToTargetWithReceipt};
    let slice;
    const saved: {read: Promise<unknown>} = {read: Promise.resolve(undefined)};
    const stop = api.connectPaletteVisibility(vm, () => ({register(_key, registered) {
        slice = registered;
        registrations++;
        return () => {registrations--;};
    }, whenLoaded: () => saved.read as Promise<undefined>}));
    return {vm, original, stop, runtimeListeners, vmListeners, stage, sprite, changed, slice, api, saved,
        registrations: () => registrations};
}

test('disposing one host restores its VM and leaves another editor host attached', () => {
    const first = fixture();
    const second = fixture();
    const secondShare = second.vm.shareBlocksToTarget;
    assert.notEqual(first.vm.shareBlocksToTarget, first.original.share);
    first.stop();
    assert.equal(first.vm.duplicateSprite, first.original.duplicate);
    assert.equal(first.vm.addSprite, first.original.add);
    assert.equal(first.vm.shareBlocksToTarget, first.original.share);
    assert.equal(first.vm.shareBlocksToTargetWithReceipt, first.original.shareWithReceipt);
    assert.equal(first.registrations(), 0);
    assert.equal(first.runtimeListeners.size + first.vmListeners.size, 0);
    assert.equal(second.vm.shareBlocksToTarget, secondShare);
    assert.equal(second.registrations(), 1);
    assert.equal(second.runtimeListeners.has('PROJECT_LOADED'), true);
    second.stop();
    assert.equal(second.registrations(), 0);
});

const seedLayout = ({slice}) => slice.applyFolderUpdate({version: 1, layouts: {active: 'story', layouts: [
    {id: 'story', name: 'Story', items: [{kind: 'group', key: 'a', ref: 'events', mode: 'auto'}]},
    {id: 'other', name: 'Other', items: [{kind: 'group', key: 'b', ref: 'looks', mode: 'open'}]}
]}});
const refs = (app, id = 'story') => app.slice.capture().layouts.layouts.find(layout => layout.id === id).items
    .map(item => item.ref);

test('an imported stack adds the groups of transferred blocks to the shown palette layout', async t => {
    const app = fixture();
    t.after(app.stop);
    seedLayout(app);
    app.sprite.blocks._blocks.old = {opcode: 'looks_show'};
    const result = await app.vm.shareBlocksToTarget({
        blocks: [{opcode: 'pen_clear'}, {opcode: 'sound_stopallsounds', shadow: true}, {opcode: 'event_whenflagclicked'}],
        extensionURLs: {}
    }, app.sprite.id);
    assert.equal(result, 'legacy result');
    assert.deepEqual(refs(app), ['events', 'pen']);
    assert.deepEqual(refs(app, 'other'), ['looks']);
    assert.equal(app.changed.count, 1);
});

test('a transfer receipt adds only the committed groups and a cancelled transfer keeps the layout', async t => {
    const app = fixture();
    t.after(app.stop);
    seedLayout(app);
    const blocks = [{opcode: 'pen_clear'}];
    assert.equal(await app.vm.shareBlocksToTargetWithReceipt(blocks, app.sprite.id, {prepare: () => false}), null);
    assert.deepEqual(refs(app), ['events']);
    assert.equal(app.changed.count, 0);
    const receipt = await app.vm.shareBlocksToTargetWithReceipt(blocks, app.sprite.id);
    assert.deepEqual(receipt?.blockIds, ['1']);
    assert.deepEqual(refs(app), ['events', 'pen']);
    assert.equal(app.changed.count, 1);
});

test('an extension added from the library joins the shown layout, and nothing changes without one', t => {
    const app = fixture();
    t.after(app.stop);
    app.runtimeListeners.get('EXTENSION_ADDED')({id: 'pen'});
    assert.equal(app.slice.capture(), undefined);
    seedLayout(app);
    app.runtimeListeners.get('EXTENSION_ADDED')({id: 'pen'});
    app.runtimeListeners.get('EXTENSION_ADDED')({id: 'pen'});
    assert.deepEqual(refs(app), ['events', 'pen']);
});

test('an extension added by opening the project again joins the saved layout once the project is open', async t => {
    const app = fixture();
    t.after(app.stop);
    seedLayout(app);
    const targets = app.vm.runtime.targets;
    const slices = {[paletteScreenStateKey]: structuredClone(app.slice.capture())};
    // The project is cleared, and its extensions load before its targets are back.
    app.vm.runtime.targets = [];
    app.runtimeListeners.get('EXTENSION_ADDED')({id: 'pen'});
    assert.equal(app.changed.count, 0, 'opening a project does not report a change to it');
    app.vm.runtime.targets = targets;
    let finishReading;
    app.saved.read = new Promise(resolve => {finishReading = () => resolve({slices});});
    app.runtimeListeners.get('PROJECT_LOADED')();
    app.api.suggestPaletteReplacements(app.vm, ['pen']);
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(app.changed.count, 0, 'the saved settings are waited for');
    finishReading();
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.deepEqual(refs(app), ['events', 'pen']);
    assert.deepEqual(refs(app, 'other'), ['looks']);
    assert.equal(app.changed.count, 1);
});

test('an extension added by opening the project again joins the layout its code tab shows, not the choice of the project',
    async t => {
        const app = fixture();
        t.after(app.stop);
        seedLayout(app);
        const choice = getPalettePaneChoice(app.vm);
        choice.setCurrent('code');
        choice.set('code', 'other');
        const slices = {[paletteScreenStateKey]: structuredClone(app.slice.capture())};
        const targets = app.vm.runtime.targets;
        app.vm.runtime.targets = [];
        app.runtimeListeners.get('EXTENSION_ADDED')({id: 'pen'});
        app.vm.runtime.targets = targets;
        app.saved.read = Promise.resolve({slices});
        // The tab forgets its choice while the project opens, and takes it back only later.
        choice.set('code', undefined);
        app.runtimeListeners.get('PROJECT_LOADED')();
        app.api.suggestPaletteReplacements(app.vm, ['pen']);
        await new Promise(resolve => setTimeout(resolve, 5));
        assert.deepEqual(refs(app), ['events']);
        assert.deepEqual(refs(app, 'other'), ['looks', 'pen']);
    });

test('an extension added while a code tab shows the standard palette joins no other palette', async t => {
    const app = fixture();
    t.after(app.stop);
    app.slice.applyFolderUpdate({version: 1, layouts: {active: 'story', layouts: [
        {id: 'default', name: 'Standard', items: [], builtin: true},
        {id: 'story', name: 'Story', items: [{kind: 'group', key: 'a', ref: 'events', mode: 'auto'}]}
    ]}});
    const choice = getPalettePaneChoice(app.vm);
    choice.setCurrent('code');
    choice.set('code', 'default');
    const slices = {[paletteScreenStateKey]: structuredClone(app.slice.capture())};
    const targets = app.vm.runtime.targets;
    app.vm.runtime.targets = [];
    app.runtimeListeners.get('EXTENSION_ADDED')({id: 'pen'});
    app.vm.runtime.targets = targets;
    app.saved.read = Promise.resolve({slices});
    choice.set('code', undefined);
    app.runtimeListeners.get('PROJECT_LOADED')();
    app.api.suggestPaletteReplacements(app.vm, ['pen']);
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.deepEqual(refs(app), ['events']);
    assert.equal(app.changed.count, 0);
});

test('an extension added before another project is opened leaves the layout of that project alone', async t => {
    const app = fixture();
    t.after(app.stop);
    seedLayout(app);
    const slices = {[paletteScreenStateKey]: structuredClone(app.slice.capture())};
    let finishReading;
    app.saved.read = new Promise(resolve => {finishReading = () => resolve({slices});});
    app.runtimeListeners.get('PROJECT_LOADED')();
    app.api.suggestPaletteReplacements(app.vm, ['pen']);
    await new Promise(resolve => setTimeout(resolve, 5));
    app.saved.read = Promise.resolve({slices});
    app.runtimeListeners.get('PROJECT_LOADED')();
    finishReading();
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.deepEqual(refs(app), ['events']);
    assert.equal(app.changed.count, 0);
});

test('the drop-down windows resized in the editor are saved with the project, per palette and group', t => {
    const app = fixture();
    t.after(app.stop);
    app.slice.applyFolderUpdate({version: 1, layouts: {active: 'story', layouts: [
        {id: 'default', name: 'Standard', items: [], builtin: true, windows: {'default:looks': {width: 200}}},
        {id: 'story', name: 'Story', items: [{kind: 'group', key: 'a', ref: 'events', mode: 'open'}],
            windows: {a: {width: 180, height: 120}}}
    ]}});
    const saved = app.slice.capture().layouts.layouts;
    assert.deepEqual(saved.find(layout => layout.id === 'story').windows, {a: {width: 180, height: 120}});
    assert.deepEqual(saved.find(layout => layout.id === 'default').windows, {'default:looks': {width: 200}});
});
