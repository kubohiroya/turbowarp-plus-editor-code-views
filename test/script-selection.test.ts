import assert from 'node:assert/strict';
import {test} from 'node:test';
import {EventEmitter} from 'node:events';
import {attachScriptSelection, addCompanions, copyScript, observeGroupCopy} from '../dist/script-selection.js';

const records = {
    a: {id: 'a', opcode: 'event_whenflagclicked', topLevel: true, x: 10, y: 20, next: 'a2', inputs: {}, comment: 'note'},
    a2: {id: 'a2', opcode: 'motion_movesteps', topLevel: false, next: null,
        inputs: {STEPS: {name: 'STEPS', block: 'n', shadow: 'n'}}},
    n: {id: 'n', opcode: 'math_number', topLevel: false, next: null, inputs: {}},
    other: {id: 'other', opcode: 'looks_show', topLevel: true, x: 0, y: 0, next: null, inputs: {}}
};

test('copyScript copies a script with its inputs, top block first, leaving comments and other scripts', () => {
    const copies = copyScript(records, 'a');
    assert.deepEqual(copies.map(block => block.id), ['a', 'a2', 'n']);
    assert.equal(copies[0].comment, undefined);
    assert.equal(records.a.comment, 'note', 'the source is untouched');
    copies[1].inputs.STEPS.block = 'changed';
    assert.equal(records.a2.inputs.STEPS.block, 'n');
});

/** A drop of the script `other`, with `a` selected too. */
const drop = () => ({source: 'sprite', opcode: 'looks_show', size: 1, origin: {x: 0, y: 0}, scripts: [copyScript(records, 'a')]});

test('addCompanions keeps each script where it was relative to the dragged one', () => {
    // The GUI's copy of the dragged script carries new ids.
    const payload = [{id: 'new', opcode: 'looks_show', topLevel: true, x: 30, y: 30}];
    assert.equal(addCompanions(payload, drop()), true);
    assert.deepEqual(payload.map(block => block.id), ['new', 'a', 'a2', 'n']);
    assert.deepEqual([payload[1].x, payload[1].y], [40, 50]);
    assert.deepEqual([records.a.x, records.a.y], [10, 20]);
    const wrapped = {blocks: [{id: 'new', opcode: 'looks_show', topLevel: true, x: 0, y: 0}], extensionURLs: {}};
    assert.equal(addCompanions(wrapped, drop()), true);
    assert.equal(wrapped.blocks.length, 4);
});

test('addCompanions leaves a copy of another script alone, told apart by its top opcode and size', () => {
    const payload = [{id: 'x', opcode: 'event_whenflagclicked', topLevel: true, x: 0, y: 0}];
    assert.equal(addCompanions(payload, drop()), false);
    assert.equal(payload.length, 1);
    const longer = [{id: 'x', opcode: 'looks_show', topLevel: true, x: 0, y: 0}, {id: 'y', opcode: 'looks_hide'}];
    assert.equal(addCompanions(longer, drop()), false);
    assert.equal(longer.length, 2);
});

test('group copy requires both new stacks and their retained originals on the same targets', () => {
    const source = {id: 'src', blocks: {_blocks: structuredClone(records)}};
    const added: Record<string, {id: string; opcode: string; topLevel: boolean}> = {};
    const dest = {id: 'dst', getName: () => '練習相手', blocks: {_blocks: added}};
    let current = dest;
    const vm = {editingTarget: source, runtime: {getTargetById: () => current}, on() {}, removeListener() {}};
    assert.equal(observeGroupCopy(vm, 'dst', ['a']), undefined);
    const check = observeGroupCopy(vm, 'dst', ['a', 'other'])!;
    assert.equal(check(), undefined);
    added.one = {id: 'one', opcode: 'looks_show', topLevel: true};
    assert.equal(check(), undefined);
    added.two = {id: 'two', opcode: 'event_whenflagclicked', topLevel: true};
    assert.equal(check(), undefined, 'the copied stack is incomplete');
    Object.assign(added, {two: {...added.two, next: 'child'}, child: {...records.a2, id: 'child'}, n: records.n});
    assert.deepEqual(check(), ['練習相手', 'a', 'other']);
    current = {...dest};
    assert.equal(check(), undefined, 'replacement target');
    current = dest;
    source.blocks._blocks.other.topLevel = false;
    assert.equal(check(), undefined, 'original missing');
});

test('selection replacement releases VM subscriptions and does not retain retired panes', async () => {
    const view = Object.assign(new EventTarget(), {navigator: {}, AbortController, MutationObserver: class {disconnect() {}}});
    const ownerDocument = Object.assign(new EventTarget(), {defaultView: view});
    const pane = {ownerDocument, getAttribute: () => null, toggleAttribute() {}, removeAttribute() {}, style: {removeProperty() {}}};
    const svg = Object.assign(new EventTarget(), {querySelectorAll: () => []});
    let reads = 0;
    const workspace = {getParentSvg: () => svg, getInjectionDiv() {reads++; return pane;},
        addChangeListener: (f: unknown) => f, removeChangeListener() {}};
    const original = async () => 42;
    const vm = Object.assign(new EventEmitter(), {shareBlocksToTarget: original});
    const attach = (w = workspace) => attachScriptSelection({workspace: w, vm, ScratchBlocks: {}});
    const first = attach(), next = attach();
    assert.equal(vm.listenerCount('workspaceUpdate'), 1);
    first.dispose();
    const other = attach({...workspace});
    next.dispose();
    reads = 0;
    assert.equal(await vm.shareBlocksToTarget(), 42);
    assert.equal(reads, 1);
    other.dispose();
    assert.equal(vm.shareBlocksToTarget, original);
    assert.equal(vm.listenerCount('workspaceUpdate'), 0);
    const last = attach();
    const wrapped = vm.shareBlocksToTarget;
    const later = () => wrapped.call(vm);
    vm.shareBlocksToTarget = later;
    last.dispose();
    reads = 0;
    assert.equal(await vm.shareBlocksToTarget(), 42);
    assert.equal(reads, 0);
    assert.equal(vm.shareBlocksToTarget, later);
});
