// Dragging a script to another sprite's view with the real VM and Blockly. Input is synthesized inside the headless page.
import assert from 'node:assert/strict';
import {after, before, test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {chromium, type Browser, type Page} from '@playwright/test';
import {serveEditorRuntime} from '@kubohiroya/turbowarp-plus-editor-test-runtime';

let server: Awaited<ReturnType<typeof serveEditorRuntime>>;
let browser: Browser;
before(async () => {
    server = await serveEditorRuntime({script: fileURLToPath(new URL('./browser/block-drag.page.ts', import.meta.url))});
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
    return {page, errors};
};
const beside = (page: Page) => page.evaluate(() =>
    (globalThis as any).fixture.show(document, 'position:fixed;top:0;right:0;width:480px;height:800px;background:#fff'));
const scripts = (page: Page, name: string) => page.evaluate(sprite => (globalThis as any).fixture.scriptsOf(sprite), name) as
    Promise<{opcode: string; x: number; y: number; below: string[]}[]>;
const settle = (page: Page) => page.evaluate(() => (globalThis as any).fixture.settle());
const grab = async (page: Page, id: string) => {
    const point = await page.locator(`#workspace .blocklyBlockCanvas [data-id="${id}"] > .blocklyPath`).evaluate(path => {
        const box = path.getBoundingClientRect();
        return {x: box.x + 12, y: box.y + box.height / 2};
    });
    await page.mouse.move(point.x, point.y);
    await page.mouse.down();
    await page.mouse.move(point.x + 30, point.y + 30, {steps: 4});
};
const ghosts = (page: Page) => page.locator('[data-block-drag-ghost]');

test('the script that a drop would copy follows the pointer in the other view, and lands where it was drawn', async () => {
    const {page, errors} = await open();
    try {
        await beside(page);
        const mine = await scripts(page, 'Sprite'), theirs = await scripts(page, 'Other');
        // The body is grabbed, but a drop copies the whole script.
        await grab(page, 'a-body');
        assert.equal(await ghosts(page).count(), 0, 'nothing is drawn over the script\'s own view');
        await page.mouse.move(1100, 500, {steps: 4});
        await page.mouse.move(1150, 520, {steps: 4});
        assert.equal(await ghosts(page).count(), 1);
        const drawn = await ghosts(page).evaluate(ghost => {
            const path = ghost.querySelector(':scope > .blocklyPath') as SVGGraphicsElement, matrix = path.getScreenCTM()!;
            const {x, y, width} = path.getBoundingClientRect();
            return {origin: [Math.round(matrix.e), Math.round(matrix.f)], box: [x, y, width], opacity: getComputedStyle(ghost).opacity,
                fill: getComputedStyle(path).fill, paths: ghost.querySelectorAll('.blocklyPath').length,
                owner: ghost.closest('#beside') !== null, ids: ghost.querySelectorAll('[data-id],[id]').length + Number(ghost.hasAttribute('data-id'))};
        });
        assert.deepEqual(drawn.origin, [1150, 520]);
        assert.ok(Number(drawn.opacity) > 0 && Number(drawn.opacity) < 1);
        assert.ok(drawn.paths >= 2 && drawn.owner);
        assert.equal(drawn.ids, 0, 'the picture is never taken for a block');
        await page.mouse.up();
        await settle(page);
        await page.waitForFunction(() => (globalThis as any).fixture.scriptsOf('Other').length === 2);
        assert.equal(await ghosts(page).count(), 0);
        assert.deepEqual(await scripts(page, 'Sprite'), mine);
        const copy = (await scripts(page, 'Other')).find(({x, y}) => !theirs.some(old => old.x === x && old.y === y))!;
        assert.deepEqual([copy.opcode, copy.below], ['event_whenkeypressed', ['looks_show']]);
        const landed = await page.evaluate(({x, y}) => {
            const {beside} = (globalThis as any).fixture, matrix = beside.getCanvas().getScreenCTM();
            return [Math.round(matrix.e + x * matrix.a), Math.round(matrix.f + y * matrix.d)];
        }, copy);
        for (const axis of [0, 1]) assert.ok(Math.abs(landed[axis] - drawn.origin[axis]) <= 1, `${landed} near ${drawn.origin}`);
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});

test('the picture goes away when the pointer returns or Escape cancels the drag', async () => {
    const {page, errors} = await open();
    try {
        await beside(page);
        const mine = await scripts(page, 'Sprite'), theirs = await scripts(page, 'Other');
        await grab(page, 'a');
        await page.mouse.move(1150, 520, {steps: 4});
        assert.equal(await ghosts(page).count(), 1);
        await page.mouse.move(700, 600, {steps: 4});
        assert.equal(await ghosts(page).count(), 0);
        await page.mouse.move(1150, 520, {steps: 4});
        assert.equal(await ghosts(page).count(), 1);
        await page.keyboard.press('Escape');
        assert.equal(await ghosts(page).count(), 0);
        await page.mouse.up();
        await settle(page);
        assert.deepEqual([await scripts(page, 'Sprite'), await scripts(page, 'Other')], [mine, theirs]);
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});

test('a view in its own window draws the picture too', async () => {
    const {page, errors} = await open();
    try {
        const [popup] = await Promise.all([page.waitForEvent('popup'), page.evaluate(() => {
            (globalThis as any).popup = window.open('about:blank', '', 'width=500,height=500');
        })]);
        await page.evaluate(() => (globalThis as any).fixture.show((globalThis as any).popup.document, 'position:fixed;inset:0'));
        await grab(page, 'a');
        await page.evaluate(() => {
            const {document: other, MouseEvent: Mouse} = (globalThis as any).popup;
            other.dispatchEvent(new Mouse('mousemove', {clientX: 200, clientY: 150, buttons: 1}));
        });
        assert.deepEqual(await ghosts(popup).evaluate(ghost => {
            const {e, f} = (ghost as SVGGraphicsElement).getScreenCTM()!;
            return [Math.round(e), Math.round(f), ghost.ownerDocument === document];
        }), [200, 150, true]);
        await page.mouse.up();
        assert.equal(await ghosts(popup).count(), 0);
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});

test('a drop copies the whole script even when undo puts the grabbed part back only later', async () => {
    const {page, errors} = await open();
    try {
        await beside(page);
        const mine = await scripts(page, 'Sprite'), theirs = await scripts(page, 'Other');
        // While a project is shared between tabs, Workspace Hub answers an undo after a round trip.
        await page.evaluate(() => {
            const {workspace} = (globalThis as any).fixture, undo = workspace.undo;
            workspace.undo = (redo: boolean) => new Promise(resolve => setTimeout(() => {
                undo.call(workspace, redo);
                resolve(true);
            }, 200));
        });
        await grab(page, 'a-body');
        await page.mouse.move(1100, 500, {steps: 4});
        await page.mouse.move(1150, 520, {steps: 4});
        await page.mouse.up();
        await page.waitForFunction(() => (globalThis as any).fixture.scriptsOf('Other').length === 2);
        const copy = (await scripts(page, 'Other')).find(({x, y}) => !theirs.some(old => old.x === x && old.y === y))!;
        assert.deepEqual([copy.opcode, copy.below], ['event_whenkeypressed', ['looks_show']]);
        await page.waitForFunction(count => (globalThis as any).fixture.scriptsOf('Sprite').length === count, mine.length);
        assert.deepEqual(await scripts(page, 'Sprite'), mine, 'the source is whole again');
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});

const grabPaletteBlock = async (page: Page, mirror: boolean) => {
    await page.locator(mirror ? '.tw-palette-mirror__menu .scratchCategoryId-looks' : '.scratchCategoryId-looks').click();
    const path = page.locator(mirror ? '.tw-palette-mirror__list .blocklyDraggable > .blocklyPath' :
        '#workspace .blocklyFlyout .blocklyDraggable > .blocklyPath').first();
    const box = (await path.boundingBox())!;
    await page.mouse.move(box.x + 12, box.y + box.height / 2);
    await page.mouse.down();
};

for (const mirror of [false, true]) test(`drag from the ${mirror ? 'editor third panel' : 'code palette'} to another tab`, async () => {
    const page = await browser.newPage({viewport: {width: 1400, height: 800}});
    page.setDefaultTimeout(4000);
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    try {
        await page.goto(server.url);
        await page.evaluate(() => (globalThis as any).setupPalette());
        await beside(page);
        const mine = await scripts(page, 'Sprite');
        if (mirror) {
            await page.getByRole('button', {name: 'Palette menu'}).click();
            await page.getByRole('menuitem', {name: 'Edit', exact: true}).click();
        }
        await grabPaletteBlock(page, mirror);
        await page.mouse.move(1150, 520, {steps: 16});
        assert.equal(await ghosts(page).count(), 1);
        await page.mouse.up();
        await settle(page);
        await page.waitForFunction(() => (globalThis as any).fixture.scriptsOf('Other').length === 2);
        assert.deepEqual(await scripts(page, 'Sprite'), mine);
        assert.equal((await scripts(page, 'Other')).filter(s => s.opcode === 'looks_show').length, 1);
        assert.equal(await ghosts(page).count(), 0);
        assert.deepEqual(await page.evaluate(() => (globalThis as any).fixture.errors), []);
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});

for (const cancel of [false, true]) test(`${cancel ? 'cancel a drop' : 'drop'} on a background tab without a visible second workspace`, async () => {
    const page = await browser.newPage({viewport: {width: 1400, height: 800}});
    page.setDefaultTimeout(4000);
    try {
        await page.goto(server.url);
        await page.evaluate(async () => {
            await (globalThis as any).setupPalette();
            const {vm} = (globalThis as any).fixture;
            const tab = document.createElement('button');
            tab.dataset.paletteDropTarget = vm.runtime.targets.find(target => target.getName() === 'Other').id;
            tab.style.cssText = 'position:fixed;right:10px;top:5px;width:200px;height:40px';
            document.body.append(tab);
        });
        const mine = await scripts(page, 'Sprite');
        const theirs = await scripts(page, 'Other');
        await grabPaletteBlock(page, false);
        await page.mouse.move(1200, 320, {steps: 8});
        await page.mouse.move(1280, 20, {steps: 4});
        assert.equal(await page.locator('[data-palette-drop-hover]').count(), 1);
        if (cancel) await page.keyboard.press('Escape');
        await page.mouse.up();
        await settle(page);
        if (cancel) {
            assert.deepEqual(await scripts(page, 'Other'), theirs);
        } else {
            await page.waitForFunction(() => (globalThis as any).fixture.scriptsOf('Other').length === 2);
            const added = (await scripts(page, 'Other')).find(script => script.opcode === 'looks_show');
            assert.ok(added && added.x > theirs[0].x);
        }
        assert.deepEqual(await scripts(page, 'Sprite'), mine);
        assert.equal(await page.locator('[data-palette-drop-hover]').count(), 0);
    } finally {await page.close();}
});
