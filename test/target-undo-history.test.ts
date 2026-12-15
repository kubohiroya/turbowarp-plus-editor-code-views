import assert from 'node:assert/strict';
import test from 'node:test';
import {registerCodeWorkspace} from '../dist/code-workspace-registry.js';
import {attachTargetUndoHistory, installTargetUndoHistory} from '../dist/target-undo-history.js';

function setup() {
    // The parts of Blockly.Workspace that keep the undo history.
    class Workspace {
        undoStack_ = [];
        redoStack_ = [];
        listeners_ = [];
        clearUndo() {
            this.undoStack_.length = 0;
            this.redoStack_.length = 0;
        }
    }
    const nativeClearUndo = Workspace.prototype.clearUndo;
    const target = (id: string, xml = `<block id="${id}"/>`) => {
        const made = {id, isStage: false, xml, comments: {}, variables: {}, blocks: {toXML: () => made.xml}};
        return made;
    };
    const stage = target('stage', '');
    stage.isStage = true;
    const a = target('a');
    const b = target('b');
    const targets = [stage, a, b];
    const vm = {
        editingTarget: a,
        blockListener() {},
        runtime: {
            getTargetById: (id: string) => targets.find(candidate => candidate.id === id),
            getTargetForStage: () => stage
        }
    };
    const workspace = new Workspace();
    workspace.listeners_.push(vm.blockListener);
    // What the GUI does on each workspace update: reload, then clear the undo history.
    const show = (next: typeof a) => {
        vm.editingTarget = next;
        workspace.clearUndo();
    };
    const installed = installTargetUndoHistory(vm, {Workspace});
    show(a);
    return {Workspace, nativeClearUndo, vm, workspace, show, a, b, stage, targets, installed};
}

test('switching to another target and back gives the code area its undo and redo history back', () => {
    const {workspace, show, a, b} = setup();
    workspace.undoStack_.push({group: 'move'}, {group: 'create'});
    workspace.redoStack_.push({group: 'delete'});
    show(b);
    assert.deepEqual(workspace.undoStack_, []);
    assert.deepEqual(workspace.redoStack_, []);
    workspace.undoStack_.push({group: 'b-edit'});
    show(a);
    assert.deepEqual(workspace.undoStack_, [{group: 'move'}, {group: 'create'}]);
    assert.deepEqual(workspace.redoStack_, [{group: 'delete'}]);
    show(b);
    assert.deepEqual(workspace.undoStack_, [{group: 'b-edit'}]);
});

test('a history is dropped when the target code changed while another target was shown', () => {
    const {workspace, show, a, b} = setup();
    workspace.undoStack_.push({group: 'move'});
    show(b);
    a.xml = '<block id="a"/><block id="dropped"/>';
    show(a);
    assert.deepEqual(workspace.undoStack_, []);
});

test('a history is dropped when a variable it names changed', () => {
    const {workspace, show, a, b, stage} = setup();
    let name = 'score';
    stage.variables = {v: {type: '', toXML: () => `<variable id="v">${name}</variable>`}};
    workspace.undoStack_.push({group: 'set'});
    show(b);
    name = 'points';
    show(a);
    assert.deepEqual(workspace.undoStack_, []);
});

test('unused broadcast messages removed by the VM do not drop the history', () => {
    const {workspace, show, a, b, stage} = setup();
    stage.variables = {m: {type: 'broadcast_msg', toXML: () => '<variable type="broadcast_msg" id="m">go</variable>'}};
    workspace.undoStack_.push({group: 'move'});
    show(b);
    stage.variables = {};
    show(a);
    assert.deepEqual(workspace.undoStack_, [{group: 'move'}]);
});

test('reloading the same target clears the history, as the GUI always did', () => {
    const {workspace, show, a} = setup();
    workspace.undoStack_.push({group: 'move'});
    show(a);
    assert.deepEqual(workspace.undoStack_, []);
});

test('a history is not given back to a target that replaced a deleted one', () => {
    const {workspace, show, a, b, targets} = setup();
    workspace.undoStack_.push({group: 'move'});
    show(b);
    const restored = {...a};
    targets[1] = restored;
    show(restored);
    assert.deepEqual(workspace.undoStack_, []);
});

test('other workspaces, such as the palette or a code window, keep the native behaviour', () => {
    const {Workspace, show, b} = setup();
    const other = new Workspace();
    other.undoStack_.push({group: 'move'});
    other.clearUndo();
    show(b);
    assert.deepEqual(other.undoStack_, []);
});

test('a code area attached by attachCodeWorkspace keeps its history, though it sends events through its own listener', () => {
    const {Workspace, vm, a, b, installed} = setup();
    // attachCodeWorkspace adds a listener that wraps vm.blockListener, and records the workspace.
    const workspace = new Workspace();
    workspace.listeners_.push(event => vm.blockListener(event));
    const unregister = registerCodeWorkspace(workspace);
    vm.editingTarget = a;
    workspace.clearUndo();
    workspace.undoStack_.push({group: 'move'});
    vm.editingTarget = b;
    workspace.clearUndo();
    vm.editingTarget = a;
    workspace.clearUndo();
    assert.deepEqual(workspace.undoStack_, [{group: 'move'}]);
    unregister();
    installed.dispose();
});

test('disposing puts the native clearUndo back', () => {
    const {Workspace, nativeClearUndo, installed} = setup();
    assert.notEqual(Workspace.prototype.clearUndo, nativeClearUndo);
    installed.dispose();
    assert.equal(Workspace.prototype.clearUndo, nativeClearUndo);
});

test('attachTargetUndoHistory installs once ScratchBlocks has loaded, and not after it is disposed', async () => {
    class Workspace {clearUndo() {}}
    const nativeClearUndo = Workspace.prototype.clearUndo;
    const vm = {editingTarget: null, blockListener() {}, runtime: {getTargetById() {}, getTargetForStage() {}}};
    const attached = attachTargetUndoHistory({vm, getBlockly: async () => ({Workspace})});
    await attached.ready;
    assert.notEqual(Workspace.prototype.clearUndo, nativeClearUndo);
    attached.dispose();
    assert.equal(Workspace.prototype.clearUndo, nativeClearUndo);

    const early = attachTargetUndoHistory({vm, getBlockly: async () => ({Workspace})});
    early.dispose();
    await early.ready;
    assert.equal(Workspace.prototype.clearUndo, nativeClearUndo);
});

test('attachTargetUndoHistory reports an install that throws instead of rejecting', async () => {
    const errors: unknown[] = [];
    const attached = attachTargetUndoHistory({
        vm: {editingTarget: null} as never,
        getBlockly: async () => ({}) as never,
        onError: error => errors.push(error)
    });
    await attached.ready;
    assert.equal(errors.length, 1);
    attached.dispose();
});

function providerSetup(owns = true) {
    // Blockly's own undo, which the provider must not reach while it owns the target.
    class Workspace {
        undoStack_ = [];
        redoStack_ = [];
        listeners_ = [];
        native = [];
        clearUndo() {
            this.undoStack_.length = 0;
            this.redoStack_.length = 0;
        }
        undo(redo) {
            this.native.push(redo);
            (redo ? this.redoStack_ : this.undoStack_).pop();
        }
        hasUndoStack() {return this.undoStack_.length > 0;}
        hasRedoStack() {return this.redoStack_.length > 0;}
    }
    const native = {...Object.fromEntries(['clearUndo', 'undo', 'hasUndoStack', 'hasRedoStack']
        .map(name => [name, Workspace.prototype[name]]))};
    const target = {id: 'a', isStage: false, comments: {}, variables: {}, blocks: {toXML: () => ''}};
    const vm = {
        editingTarget: target,
        blockListener() {},
        runtime: {getTargetById: () => target, getTargetForStage: () => undefined}
    };
    const calls = [];
    const fired = [];
    const provider = {
        owns,
        answers: {undo: true, redo: false},
        undo: async (vm, targetId, redo) => {
            calls.push({vm, targetId, redo});
            return true;
        },
        canUndo: (vm, targetId, redo) => provider.owns && provider.answers[redo ? 'redo' : 'undo']
    };
    const workspace = new Workspace();
    workspace.listeners_.push(vm.blockListener);
    workspace.undoStack_.push({group: 'move'});
    workspace.redoStack_.push({group: 'delete'});
    return {Workspace, native, vm, target, calls, fired, provider, workspace,
        blocks: {Workspace, Events: {fireNow_: () => fired.push(true)}}};
}

test('CV-01: undo and redo in the code area go to the provider, not to Blockly\'s history', async () => {
    const {blocks, vm, target, calls, fired, provider, workspace} = providerSetup();
    const attached = attachTargetUndoHistory({vm, getBlockly: async () => blocks, undoProvider: provider});
    await attached.ready;
    assert.equal(await workspace.undo(false), true);
    workspace.undo(true);
    assert.deepEqual(calls, [{vm, targetId: target.id, redo: false}, {vm, targetId: target.id, redo: true}]);
    assert.deepEqual(workspace.native, []);
    assert.deepEqual(workspace.undoStack_, [{group: 'move'}]);
    assert.deepEqual(workspace.redoStack_, [{group: 'delete'}]);
    assert.equal(fired.length, 2);
    attached.dispose();
});

test('CV-01: other workspaces, such as the palette or a code window, keep Blockly\'s undo', async () => {
    const {Workspace, blocks, vm, calls, provider} = providerSetup();
    const attached = attachTargetUndoHistory({vm, getBlockly: async () => blocks, undoProvider: provider});
    await attached.ready;
    const other = new Workspace();
    other.undoStack_.push({group: 'move'});
    other.undo(false);
    assert.deepEqual(other.native, [false]);
    assert.equal(other.hasRedoStack(), false);
    assert.deepEqual(calls, []);
    attached.dispose();
});

test('CV-01: the code area attached by attachCodeWorkspace sends undo to the provider too', async () => {
    const {Workspace, blocks, vm, target, calls, provider} = providerSetup();
    const attached = attachTargetUndoHistory({vm, getBlockly: async () => blocks, undoProvider: provider});
    await attached.ready;
    const workspace = new Workspace();
    workspace.listeners_.push(event => vm.blockListener(event));
    workspace.undoStack_.push({group: 'move'});
    const unregister = registerCodeWorkspace(workspace);
    assert.equal(await workspace.undo(false), true);
    assert.deepEqual(calls, [{vm, targetId: target.id, redo: false}]);
    assert.deepEqual(workspace.native, []);
    assert.equal(workspace.hasRedoStack(), false);
    unregister();
    workspace.undo(false);
    assert.deepEqual(workspace.native, [false]);
    attached.dispose();
});

test('CV-02: hasUndoStack and hasRedoStack give the provider\'s answer, asked at each call', async () => {
    const {blocks, vm, target, provider, workspace} = providerSetup();
    const asked = [];
    const canUndo = provider.canUndo;
    provider.canUndo = (vm, targetId, redo) => {
        asked.push({targetId, redo});
        return canUndo(vm, targetId, redo);
    };
    const attached = attachTargetUndoHistory({vm, getBlockly: async () => blocks, undoProvider: provider});
    await attached.ready;
    // Blockly has both stacks; the provider has only something to undo.
    assert.equal(workspace.hasUndoStack(), true);
    assert.equal(workspace.hasRedoStack(), false);
    assert.ok(asked.some(question => question.targetId === target.id && question.redo === true));
    provider.answers = {undo: false, redo: true};
    assert.equal(workspace.hasUndoStack(), false);
    assert.equal(workspace.hasRedoStack(), true);
    // Sharing stops: the code area's own stacks answer again.
    provider.owns = false;
    assert.equal(workspace.hasUndoStack(), true);
    assert.equal(workspace.hasRedoStack(), true);
    attached.dispose();
});

test('CV-03: without a provider, or while it answers false, undo is unchanged', async () => {
    for (const withProvider of [false, true]) {
        const {Workspace, native, blocks, vm, calls, provider, workspace} = providerSetup(false);
        const attached = attachTargetUndoHistory({vm, getBlockly: async () => blocks,
            undoProvider: withProvider ? provider : undefined});
        await attached.ready;
        if (!withProvider) {
            assert.equal(Workspace.prototype.undo, native.undo);
            assert.equal(Workspace.prototype.hasUndoStack, native.hasUndoStack);
        }
        assert.equal(workspace.hasUndoStack(), true);
        workspace.undo(false);
        assert.deepEqual(workspace.native, [false]);
        assert.deepEqual(workspace.undoStack_, []);
        assert.equal(workspace.hasUndoStack(), false);
        assert.deepEqual(calls, []);
        attached.dispose();
        for (const [name, original] of Object.entries(native)) assert.equal(Workspace.prototype[name], original);
    }
});

test('a provider that rejects is reported to onError', async () => {
    const {blocks, vm, provider, workspace} = providerSetup();
    const errors = [];
    provider.undo = async () => {throw new Error('hub gone');};
    const attached = attachTargetUndoHistory({vm, getBlockly: async () => blocks, undoProvider: provider,
        onError: error => errors.push(error)});
    await attached.ready;
    assert.equal(await workspace.undo(false), false);
    assert.equal(errors.length, 1);
    attached.dispose();
});
