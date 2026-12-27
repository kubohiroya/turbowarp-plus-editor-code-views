// Scrolling the code area with Space+drag and middle-button drag, with the real VM and Blockly.
// Input is synthesized inside the headless page.
import assert from 'node:assert/strict';
import {after, before, test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {chromium, type Browser, type Page} from '@playwright/test';
import {serveEditorRuntime} from '@kubohiroya/turbowarp-plus-editor-test-runtime';

let server: Awaited<ReturnType<typeof serveEditorRuntime>>;
let browser: Browser;
before(async () => {
    server = await serveEditorRuntime({script: fileURLToPath(new URL('./browser/script-selection.page.ts', import.meta.url))});
    browser = await chromium.launch({headless: true,
        ...(process.env.TWPE_CHROME_EXECUTABLE ? {executablePath: process.env.TWPE_CHROME_EXECUTABLE} : {})});
});
after(async () => {await browser?.close(); await server?.close();});

const open = async () => {
    const page = await browser.newPage({viewport: {width: 1400, height: 800}});
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(server.url);
    await page.evaluate(() => (globalThis as any).setup());
    // The GUI hands the keys that reach the document to the project; record them the same way.
    await page.evaluate(() => {
        const keys: string[] = [];
        (globalThis as any).projectKeys = keys;
        document.addEventListener('keydown', event => keys.push(event.key));
    });
    return {page, errors};
};
const settle = (page: Page) => page.evaluate(() => (globalThis as any).fixture.settle());
const scroll = (page: Page) => page.evaluate(() => {
    const {workspace} = (globalThis as any).fixture;
    // `+ 0` turns -0 into 0.
    return {x: Math.round(workspace.scrollX) + 0, y: Math.round(workspace.scrollY) + 0};
});
const position = (page: Page, id: string) => page.evaluate(id => {
    const record = (globalThis as any).fixture.vm.editingTarget.blocks._blocks[id];
    return {x: Math.round(record.x), y: Math.round(record.y)};
}, id);
const projectKeys = (page: Page) => page.evaluate(() => (globalThis as any).projectKeys as string[]);
const panState = (page: Page) => page.locator('.injectionDiv').first().getAttribute('data-tw-plus-pan');
/** A point on the hat of a script, away from its fields. */
const hat = (page: Page, id: string) => page.locator(`.blocklyBlockCanvas [data-id="${id}"] > .blocklyPath`).evaluate(path => {
    const box = path.getBoundingClientRect();
    return {x: box.x + 12, y: box.y + box.height / 2};
});
const drag = async (page: Page, from: {x: number; y: number}, delta: {x: number; y: number}, button: 'left' | 'middle' = 'left') => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down({button});
    await page.mouse.move(from.x + delta.x, from.y + delta.y, {steps: 6});
    await page.mouse.up({button});
    await settle(page);
};

test('Space+drag on a block scrolls the code area, leaves the block in place and hides Space from the project', async () => {
    const {page, errors} = await open();
    try {
        const point = await hat(page, 'a');
        const block = await position(page, 'a');
        const start = await scroll(page);
        await page.mouse.move(point.x, point.y);
        await page.keyboard.down('Space');
        assert.equal(await panState(page), 'ready', 'the cursor shows the hand while Space is held');
        await drag(page, point, {x: 120, y: 80});
        await page.keyboard.up('Space');
        await settle(page);
        const end = await scroll(page);
        assert.deepEqual({x: end.x - start.x, y: end.y - start.y}, {x: 120, y: 80});
        assert.deepEqual(await position(page, 'a'), block, 'the block did not move');
        assert.deepEqual(await projectKeys(page), [], 'the project did not see Space');
        assert.equal(await panState(page), null);
        assert.equal(await page.evaluate(() => (globalThis as any).fixture.vm.runtime.threads.length), 0);
        assert.deepEqual(errors, []);
    } finally {
        await page.close();
    }
});

test('a middle-button drag on a block scrolls the code area without modifiers', async () => {
    const {page, errors} = await open();
    try {
        const point = await hat(page, 'b');
        const block = await position(page, 'b');
        const start = await scroll(page);
        await drag(page, point, {x: -60, y: 90}, 'middle');
        const end = await scroll(page);
        assert.deepEqual({x: end.x - start.x, y: end.y - start.y}, {x: -60, y: 90});
        assert.deepEqual(await position(page, 'b'), block);
        assert.deepEqual(errors, []);
    } finally {
        await page.close();
    }
});

test('without Space a drag still moves the block, and Space away from the code area reaches the project', async () => {
    const {page, errors} = await open();
    try {
        // A spot over the page but not over the code area.
        await page.evaluate(() => {
            const outside = document.createElement('div');
            outside.id = 'outside';
            Object.assign(outside.style, {position: 'fixed', left: '0', top: '0', width: '20px', height: '20px', zIndex: '99'});
            document.body.append(outside);
        });
        await page.mouse.move(10, 10);
        await page.keyboard.press('Space');
        assert.deepEqual(await projectKeys(page), [' ']);

        const point = await hat(page, 'c');
        const block = await position(page, 'c');
        const start = await scroll(page);
        await drag(page, point, {x: 50, y: 40});
        assert.deepEqual(await scroll(page), start);
        assert.deepEqual(await position(page, 'c'), {x: block.x + 50, y: block.y + 40});
        assert.deepEqual(errors, []);
    } finally {
        await page.close();
    }
});

test('Space reaches the project after the code area was moved from under the pointer', async () => {
    const {page, errors} = await open();
    try {
        const point = await hat(page, 'a');
        await page.mouse.move(point.x, point.y);
        // Docking a panel takes the code area out of the page and puts it back smaller, and the browser
        // sends no mouseleave for that.
        await page.evaluate(() => {
            const own = document.getElementById('workspace')!, parent = own.parentNode!;
            own.remove();
            own.style.left = '700px';
            parent.append(own);
        });
        await page.mouse.move(100, 400);
        await page.keyboard.press('Space');
        assert.deepEqual(await projectKeys(page), [' ']);
        assert.equal(await panState(page), null);

        // Over the code area Space is still the hand.
        await page.mouse.move(1000, 400);
        await page.keyboard.down('Space');
        assert.equal(await panState(page), 'ready');
        await page.keyboard.up('Space');
        assert.deepEqual(await projectKeys(page), [' ']);
        assert.deepEqual(errors, []);
    } finally {
        await page.close();
    }
});
