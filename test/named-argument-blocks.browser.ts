import assert from 'node:assert/strict';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {chromium} from '@playwright/test';
import {serveEditorRuntime} from '@kubohiroya/turbowarp-plus-editor-test-runtime';

test('an argument dragged out of a definition is a copy, and nothing replaces the one in the hat', async t => {
    const server = await serveEditorRuntime({script: fileURLToPath(new URL('./browser/named-argument-blocks.page.ts', import.meta.url))});
    const browser = await chromium.launch({headless: true});
    t.after(async () => {await browser.close(); await server.close();});
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(server.url);
    await page.evaluate(() => (globalThis as any).setup());
    const state = () => page.evaluate(() => (globalThis as any).fixture.state());
    const drag = async (from: [string, string?], to: [string, string?]) => {
        const [start, end] = await page.evaluate(places => places.map(([id, input]) => (globalThis as any).fixture.at(id, input)), [from, to]);
        await page.mouse.move(start.x, start.y);
        await page.mouse.down();
        await page.mouse.move(start.x + 20, start.y + 20, {steps: 3});
        await page.mouse.move(end.x, end.y, {steps: 8});
        await page.mouse.up();
        // The events of a drag reach the VM on a timer.
        await page.waitForTimeout(100);
    };
    const start = {hat: 'testfunctions_argument*', own: 'argument', say: 'text*', next: 'say', count: 5, drawn: 5};
    assert.deepEqual(await state(), start);

    await drag(['hat', 'ARG1'], ['say', 'MESSAGE']);
    const used = {...start, say: 'testfunctions_argument', count: 6, drawn: 5};
    const afterDrag = await state();
    assert.deepEqual({...afterDrag, drawn: 0}, {...used, drawn: 0});

    // One undo takes the copy away again, and a redo brings it back.
    const undo = (redo: boolean) => page.evaluate(async again => {
        (globalThis as any).fixture.workspace.undo(again);
        await new Promise(resolve => setTimeout(resolve, 100));
    }, redo);
    await undo(false);
    assert.deepEqual(await state(), start);
    await undo(true);
    assert.deepEqual(await state(), afterDrag);

    // Another reporter dropped on the hat's argument does not go in. Without this module it does.
    await drag(['other'], ['hat', 'ARG1']);
    assert.equal((await state()).own, 'argument');
    assert.equal(await page.evaluate(() => (globalThis as any).fixture.detach()), true);
    await drag(['other'], ['hat', 'ARG1']);
    assert.equal((await state()).own, 'other');
    assert.deepEqual([errors, await page.evaluate(() => (globalThis as any).fixture.errors)], [[], []]);
});
