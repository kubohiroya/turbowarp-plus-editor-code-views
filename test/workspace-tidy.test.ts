import assert from 'node:assert/strict';
import {test} from 'node:test';
import {countBlocks, deleteUnattachedBlocks, deleteUnusedLocalVariables, readElsewhere, unattachedLabel,
    unattachedStacks, unusedLocalVariables} from '../dist/workspace-tidy.js';
import {arrangeWorkspaceMenu} from '../dist/script-view-menu.js';
import {installCleanUpComments} from '../dist/clean-up-comments.js';

class Block {
    disposed = false;
    id: string;
    kind: 'hat' | 'command' | 'reporter' | 'shadow';
    children: Block[];
    constructor (id: string, kind: Block['kind'], children: Block[] = []) {
        this.id = id;
        this.kind = kind;
        this.children = children;
    }
    isShadow () { return this.kind === 'shadow'; }
    get previousConnection () { return this.kind === 'command' ? {} : null; }
    get outputConnection () { return this.kind === 'reporter' || this.kind === 'shadow' ? {} : null; }
    getDescendants (): Block[] { return [this, ...this.children.flatMap(child => child.getDescendants())]; }
    dispose () { this.disposed = true; }
}

const workspaceOf = (blocks: Block[], variables: {id: string; name: string; type: string; isLocal: boolean; uses: number}[] = []) => {
    const deleted: string[] = [];
    return {deleted, blocks,
        getTopBlocks: () => blocks.filter(block => !block.disposed),
        getVariablesOfType: (type: string) => variables.filter(variable => variable.type === type && !deleted.includes(variable.id))
            .map(variable => ({...variable, getId: () => variable.id})),
        getVariableUsesById: (id: string) => new Array(variables.find(variable => variable.id === id)!.uses).fill({}),
        deleteVariableById: (id: string) => { deleted.push(id); }
    };
};
const recorder = () => {
    const groups: (string | boolean)[] = [];
    return {groups, setGroup: (group: string | boolean) => { groups.push(group); }};
};

test('stacks that start with a command or a reporter are the ones no hat runs; hats and definitions stay', () => {
    const hat = new Block('hat', 'hat', [new Block('move', 'command')]);
    const loose = new Block('loose', 'command', [new Block('say', 'command', [new Block('n', 'shadow')])]);
    const reporter = new Block('x', 'reporter');
    const workspace = workspaceOf([hat, loose, reporter]);
    assert.deepEqual(unattachedStacks(workspace).map(block => block.id), ['loose', 'x']);
    // The shadow number inside "say" is not counted.
    assert.equal(countBlocks(unattachedStacks(workspace)), 3);
});

test('deleting the stacks no hat runs is one undoable group and leaves the hats', () => {
    const hat = new Block('hat', 'hat');
    const loose = new Block('loose', 'command', [new Block('next', 'command')]);
    const events = recorder();
    assert.equal(deleteUnattachedBlocks(workspaceOf([hat, loose]), events), 2);
    assert.equal(loose.disposed, true);
    assert.equal(hat.disposed, false);
    assert.deepEqual(events.groups, [true, false]);
    assert.equal(deleteUnattachedBlocks(workspaceOf([hat]), events), 0);
    assert.deepEqual(events.groups, [true, false]);
});

test('unused variables are this sprite\'s own, used by no block here or by another sprite\'s "of" block', () => {
    const workspace = workspaceOf([], [
        {id: 'a', name: 'unused', type: '', isLocal: true, uses: 0},
        {id: 'b', name: 'used', type: '', isLocal: true, uses: 2},
        {id: 'c', name: 'global', type: '', isLocal: false, uses: 0},
        {id: 'd', name: 'items', type: 'list', isLocal: true, uses: 0},
        {id: 'e', name: 'read by stage', type: '', isLocal: true, uses: 0}
    ]);
    const target = {sprite: {name: 'Cat'}};
    const stage = {isStage: true, blocks: {_blocks: {
        of: {opcode: 'sensing_of', fields: {PROPERTY: {value: 'read by stage'}}, inputs: {OBJECT: {block: 'menu', shadow: 'menu'}}},
        menu: {opcode: 'sensing_of_object_menu', fields: {OBJECT: {value: 'Cat'}}}
    }}};
    const elsewhere = readElsewhere({runtime: {targets: [stage, target]}}, target);
    assert.deepEqual([...elsewhere], ['read by stage']);
    assert.deepEqual(unusedLocalVariables(workspace, elsewhere).map(variable => variable.name), ['unused', 'items']);
    const events = recorder();
    assert.equal(deleteUnusedLocalVariables(workspace, events, elsewhere), 2);
    assert.deepEqual(workspace.deleted, ['a', 'd']);
    assert.deepEqual(events.groups, [true, false]);
});

test('the delete item names how many blocks go', () => {
    assert.equal(unattachedLabel(3, 'ja'), 'ハットに未接続のブロック（3個）');
    assert.equal(unattachedLabel(1, 'en'), 'Delete 1 block not under a hat');
    assert.equal(unattachedLabel(0, 'en'), 'Delete 0 blocks not under a hat');
});

test('the background menu puts paste first and deletion last, leaves out undo, redo and clean-up, and divides the groups', () => {
    const item = (text: string, extra = {}) => ({text, enabled: true, callback () {}, ...extra});
    const messages = {UNDO: '取り消し', REDO: 'やり直し', CLEAN_UP: 'きれいにする+', ADD_COMMENT: 'コメントを追加',
        DELETE_X_BLOCKS: '%1 個のブロックを削除', DELETE_BLOCK: 'ブロックを削除'};
    const options = [item('取り消し'), item('やり直し'), item('きれいにする+'), item('コメントを追加'),
        item('5 個のブロックを削除'), item('ファイルから読み込み…', {twPlusMenuIcon: 'import'}),
        item('貼り付け：1つのスクリプト（3個のブロック）', {_twPlusTransfer: true}), item('PNG で書き出す')];
    const view = [item('コードの表示方法')];
    const deletions = [item('ハットに未接続のブロック（2個）')];
    const {items, dividers, removal} = arrangeWorkspaceMenu(options, messages, view, deletions,
        count => `すべてのブロック（${count}個）を削除…`);
    assert.deepEqual(items.map(option => option.text), [
        '貼り付け：1つのスクリプト（3個のブロック）', 'ファイルから読み込み…',
        'コメントを追加',
        'PNG で書き出す',
        'コードの表示方法'
    ]);
    assert.deepEqual(dividers, [3, 4]);
    assert.deepEqual(removal.map(option => option.text), [
        'ハットに未接続のブロック（2個）', 'すべてのブロック（5個）を削除…'
    ]);
    assert.equal(removal[1].callback, options[4].callback);
});

test('a clean-up only lays out: the questions an addon asks while cleaning up are answered no', async () => {
    let asked = 0;
    const window = {confirm: () => { asked++; return true; }, setTimeout: (run: () => void) => { setTimeout(run, 0); }};
    const original = window.confirm;
    class WorkspaceSvg {
        RTL = false;
        getTopBlocks () { return []; }
        getParentSvg () { return {ownerDocument: {defaultView: window}}; }
    }
    const answers: boolean[] = [];
    (WorkspaceSvg.prototype as any).cleanUp = function () {
        answers.push(window.confirm());
        // editor-devtools asks about unused variables in a task it queues.
        setTimeout(() => answers.push(window.confirm()));
    };
    installCleanUpComments({WorkspaceSvg, Events: {getGroup: () => '', setGroup () {}}});
    (new WorkspaceSvg() as any).cleanUp();
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.deepEqual(answers, [false, false]);
    assert.equal(asked, 0);
    assert.equal(window.confirm, original);
});
