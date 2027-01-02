import assert from 'node:assert/strict';
import {after, before, describe, test as serial} from 'node:test';
import {fileURLToPath} from 'node:url';
import {chromium, type Browser} from '@playwright/test';
import {serveEditorRuntime} from '@kubohiroya/turbowarp-plus-editor-test-runtime';

let server: Awaited<ReturnType<typeof serveEditorRuntime>>;
let browser: Browser;
before(async () => {
    server = await serveEditorRuntime({script: fileURLToPath(new URL('./browser/named-call-alignment.page.ts', import.meta.url))});
    browser = await chromium.launch({headless: true});
});
after(async () => {
    await browser?.close();
    await server?.close();
});

// Each test has its own page.
const tests: [string, () => Promise<void>][] = [];
const test = (name: string, body: () => Promise<void>) => {tests.push([name, body]);};

type Fixture = {
    state(): {say: string; beside: string[]; note: boolean; broken: string[]}[];
    shownMatches(): boolean;
    [name: string]: any;
};

/** Run `steps` in the page; each gives the state after it. */
async function run<T>(steps: (fixture: Fixture) => Promise<T>, noted = false, starts = false) {
    const page = await browser.newPage();
    const pageErrors: string[] = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    try {
        await page.goto(server.url);
        await page.evaluate(options => (globalThis as any).setup(...options), [noted, starts]);
        const result = await page.evaluate(`(${steps})(globalThis.fixture)`) as T;
        const end = await page.evaluate(() => {
            const f = (globalThis as any).fixture;
            return {errors: f.errors, broken: f.state().flatMap((sprite: any) => sprite.broken), matches: f.shownMatches()};
        });
        assert.deepEqual({...end, pageErrors}, {errors: [], broken: [], matches: true, pageErrors: []});
        return result;
    } finally {
        await page.close();
    }
}

/** Both sprites; the call of the hidden one has a comment. */
const both = (say: string, beside: string[] = []) => [false, true].map(note => ({say, beside, note, broken: []}));
const original = both('call(a: score, b: call(a: "1", b: motion_xposition))');

test('a new argument reaches every sprite, and one undo and redo take the definition and the calls along', async () => {
    const seen = await run(async f => {
        const states = [f.state()];
        await f.define({a: 'number', b: 'number', c: 'number'});
        states.push(f.state());
        await f.undo();
        states.push(f.state());
        await f.undo(true);
        states.push(f.state());
        await f.undo();
        states.push(f.state());
        return {states, undoLeft: f.workspace.hasUndoStack()};
    });
    const added = both('call(a: score, b: call(a: "1", b: motion_xposition, c: "0"), c: "0")');
    assert.deepEqual(seen.states, [original, added, original, added, original]);
    assert.equal(seen.undoLeft, false, 'the definition and the calls were one step');
});

test('blocks that start the function without waiting follow in the same step', async () => {
    const seen = await run(async f => {
        const states = [[f.state(), f.started()]];
        await f.define({b: 'number', c: 'string'});
        states.push([f.state(), f.started()]);
        await f.undo();
        states.push([f.state(), f.started()]);
        await f.undo(true);
        states.push([f.state(), f.started()]);
        await f.undo();
        return {states, last: [f.state(), f.started()], undoLeft: f.workspace.hasUndoStack()};
    }, false, true);
    const before = [original, Array(2).fill('start(a: "5", b: motion_yposition)')];
    const after = Array(2).fill('start(b: motion_yposition, c: "")');
    assert.deepEqual(seen.states[0], before);
    assert.deepEqual(seen.states[1][1], after);
    assert.deepEqual(seen.states[1][0].map((sprite: any) => sprite.say), Array(2).fill('call(b: call(b: motion_xposition, c: ""), c: "")'));
    assert.deepEqual(seen.states[2], before);
    assert.deepEqual(seen.states[3][1], after);
    assert.deepEqual(seen.last, before);
    assert.equal(seen.undoLeft, false, 'the definition, the calls and the starts were one step');
});

test('a call of a function with a unique id does not follow one of the same name without an id', async () => {
    const seen = await run(async f => {
        f.identify('0123456789abcdef0123456789abcdef');
        await f.define({x: 'number'});
        return f.state();
    });
    assert.deepEqual(seen, original);
});

test('a removed argument leaves its blocks beside the call, and undo puts them back', async () => {
    const seen = await run(async f => {
        await f.define({a: 'number'});
        const removed = f.state();
        await f.undo();
        const undone = f.state();
        await f.undo(true);
        return {removed, undone, redone: f.state()};
    });
    const removed = both('call(a: score)', ['motion_xposition', 'call(a: "1")']);
    const sorted = (states: typeof removed) => states.map(sprite => ({...sprite, beside: [...sprite.beside].sort()}));
    assert.deepEqual(sorted(seen.removed), sorted(removed));
    assert.deepEqual(seen.undone, original);
    assert.deepEqual(sorted(seen.redone), sorted(removed));
});

test('contents follow the name of their argument, not its place', async () => {
    const seen = await run(async f => {
        await f.define({b: 'number', a: 'number'});
        return f.state();
    });
    assert.deepEqual(seen, both('call(b: call(b: motion_xposition, a: "1"), a: score)'));
});

test('contents stay with an argument that only changed its name, also when its old name is taken over', async () => {
    const seen = await run(async f => {
        const states = [];
        const shadows = () => Object.values<any>(f.vm.editingTarget.blocks._blocks['one-inner'].inputs).map(input => input.shadow);
        const ids = [];
        await f.define({x: 'number', b: 'number'}, [['a', 'x']]);
        states.push(f.state());
        await f.define({x: 'number', b: 'number', a: 'number'});
        await f.define({a: 'number', b: 'number', x: 'string'}, [['a', 'x'], ['x', 'a']]);
        states.push(f.state());
        ids.push(shadows());
        await f.define({y: 'number', b: 'number', x: 'string', a: 'number'}, [['a', 'y']]);
        ids.push(shadows());
        states.push(f.state());
        for (let step = 0; step < 4; step++) await f.undo();
        states.push(f.state());
        return {states, ids};
    });
    assert.deepEqual(seen.states, [
        both('call(x: score, b: call(x: "1", b: motion_xposition))'),
        both('call(a: score, b: call(a: "1", b: motion_xposition, x: "0"), x: "0")'),
        both('call(y: score, b: call(y: "1", b: motion_xposition, x: "0", a: "0"), x: "0", a: "0")'),
        original
    ]);
    for (const ids of seen.ids) assert.equal(new Set(ids).size, ids.length, 'every shadow has its own ID');
});

test('a changed type keeps what fits: typed text is converted, and only a Boolean block stays in a Boolean input', async () => {
    const seen = await run(async f => {
        await f.define({a: 'string', b: 'boolean'});
        const states = [f.state()];
        await f.undo();
        states.push(f.state());
        return states;
    });
    const [shown, hidden] = seen[0];
    for (const sprite of [shown, hidden]) {
        // An extension's reporter has no output type, so ScratchBlocks lets a call into a Boolean input.
        assert.equal(sprite.say, 'call(a: score, b: call(a: "1", b: -))');
        assert.deepEqual(sprite.beside, ['motion_xposition']);
    }
    assert.deepEqual(seen[1], original);
});

test('undo keeps what was edited in another sprite since', async () => {
    const seen = await run(async f => {
        await f.define({a: 'number'});
        const {blocks} = f.vm.runtime.targets[2];
        const typed = blocks._blocks['two-inner'].inputs.ARG1.shadow;
        blocks.blocklyListen({type: 'change', blockId: typed, element: 'field', name: 'NUM', oldValue: '1', newValue: '5'});
        await f.undo();
        return f.state();
    });
    assert.deepEqual(seen[0], original[0]);
    assert.equal(seen[1].say, 'call(a: score, b: "0")');
    assert.deepEqual([...seen[1].beside].sort(), ['call(a: "5", b: "0")', 'motion_xposition']);
});

test('a definition changed out of the code area updates the shown sprite too', async () => {
    const seen = await run(async f => {
        await f.show(2);
        const {blocks} = f.vm.runtime.targets[1];
        blocks.blocklyListen({type: 'change', blockId: blocks._blocks.define.inputs.ARGS.shadow, element: 'field', name: 'TEXT',
            newValue: '{"a":"number","b":"number","c":"string"}'});
        await f.settle();
        return f.state();
    });
    assert.deepEqual(seen, both('call(a: score, b: call(a: "1", b: motion_xposition, c: ""), c: "")'));
});

test('a definition that is broken for a moment, or typed bit by bit, does not touch the calls until it is done', async () => {
    const seen = await run(async f => {
        await f.define('broken');
        const broken = f.state();
        f.type({a: 'number'});
        await f.settle();
        const typing = f.state();
        f.type({a: 'number', b: 'number', c: 'number'});
        f.closeEditor();
        await f.settle();
        return {broken, typing, done: f.state()};
    });
    assert.deepEqual(seen.broken, original);
    assert.deepEqual(seen.typing, original);
    assert.deepEqual(seen.done, both('call(a: score, b: call(a: "1", b: motion_xposition, c: "0"), c: "0")'));
});

test('a call keeps its comment, through one undo and redo', async () => {
    const seen = await run(async f => {
        f.clearUndo();
        await f.define({a: 'number'});
        const changed = f.state()[0];
        await f.undo();
        const undone = f.state()[0];
        await f.undo(true);
        return {changed, undone, redone: f.state()[0], undoLeft: f.workspace.undoStack_.length > 0 && (f.workspace.undo(), f.workspace.hasUndoStack())};
    }, true);
    assert.equal(seen.changed.say, 'call(a: score)');
    assert.equal(seen.changed.note, true);
    assert.deepEqual(seen.undone, {...original[0], note: true});
    assert.deepEqual(seen.redone, seen.changed);
    assert.equal(seen.undoLeft, false);
});

describe('call blocks follow their definition', {concurrency: 4}, () => {
    for (const [name, body] of tests) serial(name, body);
});
