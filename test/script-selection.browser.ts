// Selecting several scripts with the real VM and Blockly. Input is synthesized inside the headless page.
import assert from 'node:assert/strict';
import {after, before, test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {chromium, expect, type Browser, type Page} from '@playwright/test';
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
    page.on('dialog', dialog => {errors.push(`dialog: ${dialog.message()}`); dialog.dismiss();});
    await page.goto(server.url);
    await page.evaluate(() => (globalThis as any).setup());
    return {page, errors};
};
const fixture = <T>(page: Page, body: string, arg?: unknown) =>
    page.evaluate(([source, value]) => new Function('fixture', 'value', `return (${source})`)((globalThis as any).fixture, value),
        [body, arg] as const) as Promise<T>;
const settle = (page: Page) => page.evaluate(() => (globalThis as any).fixture.settle());
const selected = (page: Page) => fixture<string[]>(page, 'fixture.selected()');
const position = (page: Page, id: string) => fixture<{x: number; y: number} | null>(page, 'fixture.position(value)', id);
/** A point on a block, away from its fields. */
const blockPoint = (page: Page, id: string) => page.locator(`.blocklyBlockCanvas [data-id="${id}"] > .blocklyPath`).evaluate(path => {
    const box = path.getBoundingClientRect();
    return {x: box.x + 12, y: box.y + box.height / 2};
});
const toggle = async (page: Page, id: string) => {
    const point = await blockPoint(page, id);
    await page.keyboard.down('ControlOrMeta');
    await page.mouse.click(point.x, point.y);
    await page.keyboard.up('ControlOrMeta');
    await settle(page);
};
const background = {x: 1300, y: 760};
const drag = async (page: Page, from: {x: number; y: number}, to: {x: number; y: number}, modifiers: string[]) => {
    for (const key of modifiers) await page.keyboard.down(key);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, {steps: 5});
    await page.mouse.up();
    for (const key of modifiers.toReversed()) await page.keyboard.up(key);
    await settle(page);
};
/** The screen rectangle around two scripts' hats. */
const around = async (page: Page, ids: string[]) => {
    const boxes = await Promise.all(ids.map(id => page.locator(`.blocklyBlockCanvas [data-id="${id}"]`).evaluate(node => {
        const {left, top, right, bottom} = node.getBoundingClientRect();
        return {left, top, right, bottom};
    })));
    return {from: {x: Math.min(...boxes.map(box => box.left)) - 15, y: Math.min(...boxes.map(box => box.top)) - 15},
        to: {x: Math.max(...boxes.map(box => box.right)) + 15, y: Math.max(...boxes.map(box => box.bottom)) + 15}};
};

test('Ctrl+click (⌘+click on macOS) toggles whole scripts without running them, and a background click clears', async () => {
    const {page, errors} = await open();
    try {
        await toggle(page, 'a');
        await toggle(page, 'b-body');
        assert.deepEqual(await selected(page), ['a', 'b']);
        assert.equal(await fixture(page, 'fixture.vm.runtime.threads.length'), 0, 'a toggle never starts the script');
        await toggle(page, 'a');
        assert.deepEqual(await selected(page), ['b']);
        await page.keyboard.press('Escape');
        await settle(page);
        assert.deepEqual(await selected(page), []);
        await toggle(page, 'c');
        await page.mouse.click(background.x, background.y);
        await settle(page);
        assert.deepEqual(await selected(page), []);
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});

test('Shift+drag on the background adds touched scripts, Shift+Alt+drag removes them, and nothing moves', async () => {
    const {page, errors} = await open();
    try {
        const before = await Promise.all(['a', 'b', 'c', 'd'].map(id => position(page, id)));
        const top = await around(page, ['a', 'b']);
        await drag(page, top.from, top.to, ['Shift']);
        assert.deepEqual(await selected(page), ['a', 'b']);
        assert.equal(await page.locator('.tw-plus-script-marquee').count(), 0);
        const left = await around(page, ['a', 'c']);
        await drag(page, left.from, left.to, ['Shift']);
        assert.deepEqual(await selected(page), ['a', 'b', 'c']);
        await drag(page, left.from, left.to, ['Shift', 'Alt']);
        assert.deepEqual(await selected(page), ['b']);
        assert.deepEqual(await Promise.all(['a', 'b', 'c', 'd'].map(id => position(page, id))), before);
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});

const zoom = async (page: Page, scale: number) => {
    await fixture(page, '(fixture.workspace.setScale(value), fixture.workspace.translate(310, 100))', scale);
    await settle(page);
};
const appearance = (page: Page, id: string) => page.evaluate(id => {
    const root = (globalThis as any).fixture.workspace.getBlockById(id).getSvgRoot();
    const {x, y, width, height} = root.querySelector(':scope > .blocklyPath').getBoundingClientRect();
    const text = root.querySelector(':scope > .blocklyText')?.getBoundingClientRect().width;
    return {x, y, width, height, text, filter: getComputedStyle(root).filter};
}, id);

const hoverBlock = async (page: Page, id: string) => {
    const point = await blockPoint(page, id);
    await page.mouse.move(point.x, point.y);
    await settle(page);
    return point;
};

test('Shift enlarges only the hovered script hat and keeps all colours and body sizes', async () => {
    const {page, errors} = await open();
    try {
        const full = await appearance(page, 'a');
        const definition = await appearance(page, 'definition');
        await zoom(page, 0.5);
        const a = await appearance(page, 'a');
        const b = await appearance(page, 'b');
        const body = await appearance(page, 'a-body');
        const loop = await appearance(page, 'loop');
        await page.mouse.move(background.x, background.y);
        await page.keyboard.down('Shift');
        assert.deepEqual(await appearance(page, 'a'), a);
        await hoverBlock(page, 'a-body');
        const hat = await appearance(page, 'a');
        assert.equal(hat.width, full.width);
        assert.ok(Math.abs(hat.text - full.text) < 0.1);
        assert.deepEqual(await appearance(page, 'b'), b);
        assert.deepEqual(await appearance(page, 'a-body'), body);
        assert.deepEqual(await appearance(page, 'loop'), loop);
        await hoverBlock(page, 'b-body');
        assert.deepEqual(await appearance(page, 'a'), a);
        assert.equal((await appearance(page, 'b')).width, full.width);
        await hoverBlock(page, 'nested');
        assert.deepEqual(await appearance(page, 'b'), b);
        assert.deepEqual(await appearance(page, 'loop'), loop);
        await hoverBlock(page, 'prototype');
        assert.equal((await appearance(page, 'definition')).height, definition.height);
        await page.mouse.move(background.x, background.y);
        await settle(page);
        assert.equal((await appearance(page, 'definition')).height, definition.height / 2);
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});

test('Shift respects the zoom threshold, focus and drawing order when the pointer is already over a hat', async () => {
    const {page, errors} = await open();
    try {
        const full = await appearance(page, 'a');
        const order = () => fixture(page, 'Array.from(fixture.workspace.getCanvas().children, e => e.dataset.id)');
        const original = await order();
        await zoom(page, 0.8);
        const normal = await appearance(page, 'a');
        await hoverBlock(page, 'a');
        await page.keyboard.down('Shift');
        assert.deepEqual(await appearance(page, 'a'), normal);
        await zoom(page, 0.75);
        assert.ok(Math.abs((await appearance(page, 'a')).width - full.width) < 0.1);
        await zoom(page, 0.8);
        assert.deepEqual(await appearance(page, 'a'), normal);
        await zoom(page, 0.5);
        await hoverBlock(page, 'a-body');
        const b = await appearance(page, 'b');
        const front = await page.evaluate(({x, y}) =>
            document.elementFromPoint(x + 15, y + 20)?.closest('[data-id]')?.getAttribute('data-id'), b);
        assert.equal(front, 'a');
        await page.evaluate(() => window.dispatchEvent(new Event('blur')));
        assert.deepEqual(await order(), original);
        assert.equal((await appearance(page, 'a')).width, full.width / 2);
        await page.keyboard.up('Shift');
        await fixture(page, 'fixture.bridge.focusScript("a")');
        await settle(page);
        await zoom(page, 0.5);
        await hoverBlock(page, 'a-body');
        await page.keyboard.down('Shift');
        assert.equal((await appearance(page, 'a')).width, full.width / 2);
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});

test('the enlarged hat follows a Shift drag without resizing or detaching its body', async () => {
    const {page, errors} = await open();
    try {
        const full = await appearance(page, 'c');
        await zoom(page, 0.5);
        const small = await appearance(page, 'c');
        const body = await appearance(page, 'c-body');
        const before = await position(page, 'c');
        const start = await hoverBlock(page, 'c-body');
        assert.deepEqual(await appearance(page, 'c'), small);
        await page.keyboard.down('Shift');
        const hat = await appearance(page, 'c');
        assert.equal(hat.width, full.width);
        assert.deepEqual(await appearance(page, 'c-body'), body);
        assert.deepEqual(await position(page, 'c'), before);
        await page.mouse.down();
        await page.mouse.move(start.x + 45, start.y + 80, {steps: 6});
        const moving = await appearance(page, 'c');
        assert.equal(moving.width, full.width);
        assert.ok(Math.abs(moving.x - hat.x - 45) <= 1 && Math.abs(moving.y - hat.y - 80) <= 1);
        assert.equal((await appearance(page, 'c-body')).filter, body.filter);
        await page.mouse.up();
        await settle(page);
        // Blockly may scroll the workspace after dropping. Hover the body at its new position.
        await hoverBlock(page, 'c-body');
        assert.equal((await appearance(page, 'c')).width, full.width);
        await page.keyboard.up('Shift');
        assert.equal((await appearance(page, 'c')).width, small.width);
        assert.equal((await appearance(page, 'c-body')).filter, body.filter);
        assert.deepEqual(await position(page, 'c'), {x: before.x + 90, y: before.y + 160});
        assert.equal(await fixture(page, 'fixture.vm.editingTarget.blocks._blocks.c.next'), 'c-body');
        assert.equal(await fixture(page, 'fixture.workspace.scale'), 0.5);
        await fixture(page, 'fixture.undo()');
        assert.deepEqual(await position(page, 'c'), before);
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});

test('Shift+drag inside a loop moves the whole stack, while a plain drag detaches the body', async () => {
    const {page, errors} = await open();
    try {
        const before = await position(page, 'loop');
        const start = await blockPoint(page, 'nested');
        const end = {x: start.x + 100, y: start.y + 80};
        const parent = () => fixture(page, 'fixture.vm.editingTarget.blocks._blocks.nested.parent');
        await drag(page, start, end, ['Shift']);
        const after = await position(page, 'loop');
        assert.ok(Math.abs(after.x - before.x - 100) <= 2 && Math.abs(after.y - before.y - 80) <= 2);
        assert.equal(await parent(), 'loop');
        await fixture(page, 'fixture.undo()');
        assert.deepEqual(await position(page, 'loop'), before);
        assert.equal(await parent(), 'loop');

        await drag(page, start, end, []);
        assert.deepEqual(await position(page, 'loop'), before);
        assert.equal(await parent(), null);
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});

test('Shift+drag on a body moves the selected scripts from their hats', async () => {
    const {page, errors} = await open();
    try {
        await toggle(page, 'a');
        await toggle(page, 'd');
        const start = await blockPoint(page, 'a-body');
        const a = await position(page, 'a');
        const d = await position(page, 'd');
        await drag(page, start, {x: start.x + 60, y: start.y + 100}, ['Shift']);
        const moved = await position(page, 'a');
        assert.notDeepEqual(moved, a);
        assert.deepEqual(await position(page, 'd'), {x: d.x + moved.x - a.x, y: d.y + moved.y - a.y});
        assert.equal(await fixture(page, 'fixture.vm.editingTarget.blocks._blocks.a.next'), 'a-body');
        assert.deepEqual(await selected(page), ['a', 'd']);
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});

test('the code area is resized for a shown script, not when no script was or is shown', async () => {
    const {page, errors} = await open();
    try {
        // Counted within the call: fitting the script to the pane resizes it again later.
        const resizes = (id?: string) => page.evaluate(id => {
            const {bridge, workspace} = (globalThis as any).fixture;
            const {resize} = workspace;
            let count = 0;
            workspace.resize = function (...args: unknown[]) { count++; return resize.apply(this, args); };
            bridge.focusScript(id);
            workspace.resize = resize;
            return count;
        }, id);
        assert.equal(await resizes(), 0);
        assert.equal(await resizes('a'), 1);
        assert.equal(await resizes(), 1);
        assert.equal(await resizes(), 0);
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});

test('Shift+drag still detaches a body when editing one script in isolation', async () => {
    const {page, errors} = await open();
    try {
        await fixture(page, 'fixture.bridge.focusScript("a")');
        await settle(page);
        const start = await blockPoint(page, 'a-body');
        await drag(page, start, {x: start.x + 140, y: start.y + 100}, ['Shift']);
        assert.equal(await fixture(page, 'fixture.vm.editingTarget.blocks._blocks.a.next'), null);
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});

test('dragging a selected script moves the others by the same distance, undone as one edit', async () => {
    const {page, errors} = await open();
    try {
        await toggle(page, 'a');
        await toggle(page, 'd');
        const before = {a: await position(page, 'a'), d: await position(page, 'd'), b: await position(page, 'b')};
        const start = await blockPoint(page, 'a');
        await page.mouse.move(start.x, start.y);
        await page.mouse.down();
        await page.mouse.move(start.x + 60, start.y + 200, {steps: 8});
        await page.mouse.up();
        await settle(page);
        const after = {a: await position(page, 'a'), d: await position(page, 'd'), b: await position(page, 'b')};
        assert.deepEqual(after.b, before.b, 'an unselected script stays');
        const moved = {x: after.a.x - before.a.x, y: after.a.y - before.a.y};
        assert.ok(Math.abs(moved.x - 60) <= 2 && Math.abs(moved.y - 200) <= 2, JSON.stringify(moved));
        assert.deepEqual({x: after.d.x - before.d.x, y: after.d.y - before.d.y}, moved);
        assert.deepEqual(await selected(page), ['a', 'd'], 'the selection survives the move');
        await fixture(page, 'fixture.undo()');
        assert.deepEqual(await position(page, 'a'), before.a);
        assert.deepEqual(await position(page, 'd'), before.d);
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});

test('pressing an unselected script clears the selection and drags only that script', async () => {
    const {page, errors} = await open();
    try {
        await toggle(page, 'a');
        const before = await position(page, 'a');
        const start = await blockPoint(page, 'b');
        await page.mouse.move(start.x, start.y);
        await page.mouse.down();
        await page.mouse.move(start.x + 40, start.y + 150, {steps: 6});
        await page.mouse.up();
        await settle(page);
        assert.deepEqual(await selected(page), []);
        assert.deepEqual(await position(page, 'a'), before);
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});

test('Delete removes every selected script as one undoable edit', async () => {
    const {page, errors} = await open();
    try {
        await toggle(page, 'a');
        await toggle(page, 'c');
        await page.keyboard.press('Delete');
        await settle(page);
        assert.equal(await fixture(page, 'fixture.exists("a") || fixture.exists("a-body") || fixture.exists("c")'), false);
        assert.equal(await fixture(page, 'fixture.exists("b")'), true);
        assert.deepEqual(await selected(page), []);
        await fixture(page, 'fixture.undo()');
        assert.equal(await fixture(page, 'fixture.exists("a") && fixture.exists("a-body") && fixture.exists("c")'), true);
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});

test('the block context menu offers deleting the selection', async () => {
    const {page, errors} = await open();
    try {
        await toggle(page, 'b');
        await toggle(page, 'd');
        const point = await blockPoint(page, 'b');
        await page.mouse.click(point.x, point.y, {button: 'right'});
        const item = page.locator('.blocklyContextMenu .goog-menuitem', {hasText: 'Delete 2 selected scripts'});
        await item.waitFor();
        await item.click();
        await settle(page);
        assert.equal(await fixture(page, 'fixture.exists("b") || fixture.exists("d")'), false);
        assert.equal(await fixture(page, 'fixture.exists("a")'), true);
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});

test('deleting a used function definition with other scripts is rolled back as a whole', async () => {
    const {page, errors} = await open();
    try {
        await toggle(page, 'a');
        await toggle(page, 'definition');
        await page.evaluate(() => {
            const f = (globalThis as any).fixture;
            const pane = f.workspace.getInjectionDiv();
            pane.setAttribute('data-tw-layout-practice', 'deleteBlocked-1');
            f.actions = [];
            pane.addEventListener('tw-plus-layout-action', (event: CustomEvent) => f.actions.push(event.detail));
        });
        await page.keyboard.press('Delete');
        await settle(page);
        await page.waitForFunction(() => (globalThis as any).fixture.exists('definition'));
        await settle(page);
        assert.equal(await fixture(page, 'fixture.exists("a") && fixture.exists("definition")'), true);
        // The notice is the common dialog frame, not the browser's alert.
        const notice = page.getByRole('dialog', {name: 'The deletion was undone'});
        await expect(notice).toBeVisible();
        assert.deepEqual(await fixture(page, 'fixture.actions'), []);
        await notice.getByRole('button', {name: 'OK', exact: true}).click();
        await expect(notice).toHaveCount(0);
        // The dialog leaves the accessibility tree before the browser dispatches close.
        await expect.poll(() => fixture(page, 'fixture.actions')).toEqual([
            {action: 'deleteBlocked', ids: ['a', 'definition']}
        ]);
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});

test('switching to another sprite clears the selection', async () => {
    const {page, errors} = await open();
    try {
        await toggle(page, 'a');
        await fixture(page, 'fixture.switchTo("Other")');
        await fixture(page, 'fixture.switchTo("Sprite")');
        assert.deepEqual(await selected(page), []);
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});

test('dropping a selected script on the palette deletes the whole selection in one edit', async () => {
    const {page, errors} = await open();
    try {
        await toggle(page, 'a');
        await toggle(page, 'd');
        const start = await blockPoint(page, 'a');
        const palette = await page.evaluate(() => {
            const box = (globalThis as any).fixture.workspace.getFlyout().svgBackground_.getBoundingClientRect();
            return {x: box.x + box.width / 2, y: box.y + box.height / 2};
        });
        await page.mouse.move(start.x, start.y);
        await page.mouse.down();
        await page.mouse.move(palette.x, palette.y, {steps: 10});
        await page.mouse.up();
        await settle(page);
        assert.equal(await fixture(page, 'fixture.exists("a") || fixture.exists("d")'), false);
        assert.equal(await fixture(page, 'fixture.exists("b") && fixture.exists("c")'), true);
        await fixture(page, 'fixture.undo()');
        assert.equal(await fixture(page, 'fixture.exists("a") && fixture.exists("d")'), true);
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});

test('dropping a selected script on a sprite copies every selected script there, keeping their places', async () => {
    const {page, errors} = await open();
    try {
        await fixture(page, 'fixture.spriteList("Other")');
        await toggle(page, 'a');
        await toggle(page, 'd');
        const before = {a: await position(page, 'a'), d: await position(page, 'd')};
        const start = await blockPoint(page, 'a');
        await page.mouse.move(start.x, start.y);
        await page.mouse.down();
        await page.mouse.move(1250, start.y + 100, {steps: 10});
        await page.mouse.up();
        await settle(page);
        await fixture(page, 'fixture.shared');
        await settle(page);
        const copy = {opcode: 'event_whenkeypressed', below: ['looks_show']};
        assert.deepEqual(await fixture(page, 'fixture.scriptsOf("Other")'), [
            {opcode: 'event_whenkeypressed', x: 30, y: 30, below: ['looks_show']},
            {opcode: 'event_whenkeypressed', x: 40, y: 40, below: ['looks_show']},
            {...copy, x: 30 + before.d.x - before.a.x, y: 30 + before.d.y - before.a.y}
        ].sort((a, b) => a.x - b.x || a.y - b.y));
        assert.deepEqual(await position(page, 'a'), before.a, 'the dropped script returns');
        assert.deepEqual(await position(page, 'd'), before.d, 'so do the others');
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});

test('Shift drag of an unselected body moves it with the existing selection in one undo group', async () => {
    const {page, errors} = await open();
    try {
        await toggle(page, 'a');
        await toggle(page, 'd');
        const ids = ['a', 'b', 'c', 'd'];
        const positions = () => Promise.all(ids.map(id => position(page, id)));
        const before = await positions();
        const point = await blockPoint(page, 'b-body');
        await page.keyboard.down('Shift');
        await page.mouse.move(point.x, point.y);
        await page.mouse.down();
        await page.keyboard.up('Shift');
        await page.mouse.move(point.x + 55, point.y + 80, {steps: 8});
        await page.mouse.up();
        await settle(page);
        const after = await positions();
        const dx = after[1].x - before[1].x, dy = after[1].y - before[1].y;
        assert.ok(Math.abs(dx - 55) <= 2 && Math.abs(dy - 80) <= 2);
        for (const i of [0, 3]) assert.deepEqual(after[i], {x: before[i].x + dx, y: before[i].y + dy});
        assert.deepEqual(after[2], before[2]);
        assert.deepEqual(await selected(page), ['a', 'd']);
        assert.equal(await fixture(page, 'fixture.vm.editingTarget.blocks._blocks.b.next'), 'b-body');
        await fixture(page, 'fixture.undo()');
        assert.deepEqual(await positions(), before);
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});

// Sample the rendered pixels, not just the SVG attributes. This also catches missing filter references.
async function bluePixels(page: Page, x: number, y: number, width: number, height = 1) {
    const clip = {x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height)};
    const png = await page.screenshot({clip});
    return page.evaluate(async data => {
        const image = await createImageBitmap(new Blob([Uint8Array.from(atob(data), c => c.charCodeAt(0))]));
        const context = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
        context.drawImage(image, 0, 0);
        const {data: rgba} = context.getImageData(0, 0, image.width, image.height);
        const hits: number[] = [];
        for (let i = 0; i < rgba.length; i += 4) {
            if (rgba[i] < 48 && Math.abs(rgba[i + 1] - 107) < 25 && rgba[i + 2] > 220) hits.push(i / 4);
        }
        return hits;
    }, png.toString('base64'));
}

test('one contour follows a wide hat and narrow body without drawing across their joint', async () => {
    const {page, errors} = await open();
    try {
        await toggle(page, 'a');
        const hat = await appearance(page, 'a'), body = await appearance(page, 'a-body');
        assert.ok(hat.width > body.width + 16);
        for (const block of [hat, body]) {
            const hits = await bluePixels(page, block.x + block.width, block.y + block.height / 2, 14);
            assert.ok(hits.length >= 3 && hits.length <= 5, JSON.stringify(hits));
        }
        assert.deepEqual(await bluePixels(page, hat.x + hat.width, body.y + body.height / 2, 14), []);
        assert.deepEqual(await bluePixels(page, body.x + 10, body.y - 10, body.width - 20, 24), []);
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});

test('the selection contour keeps its width and gap at reduced zoom and disappears on clear', async () => {
    const {page, errors} = await open();
    try {
        await toggle(page, 'a');
        const sample = async () => {
            const body = await appearance(page, 'a-body');
            return bluePixels(page, body.x - 14, body.y + body.height / 2, 14);
        };
        for (const scale of [1, 0.5, 0.25]) {
            await zoom(page, scale);
            const hits = await sample();
            assert.ok(Math.abs(hits.length - 4) <= 1 && Math.abs(hits[0] - 6) <= 1, JSON.stringify({scale, hits}));
        }
        await page.keyboard.press('Escape');
        assert.deepEqual(await sample(), []);
        await expect(page.locator('filter[id^="tw-script-contour-"]')).toHaveCount(0);
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});

test('a nested command shares the surrounding loop contour', async () => {
    const {page, errors} = await open();
    try {
        await toggle(page, 'nested');
        const loop = await appearance(page, 'loop'), inner = await appearance(page, 'nested');
        const y = inner.y + inner.height / 2;
        assert.deepEqual(await selected(page), ['loop']);
        assert.deepEqual(await bluePixels(page, loop.x, y, inner.x - loop.x), []);
        assert.ok((await bluePixels(page, loop.x - 14, y, 14)).length >= 3);
        assert.ok((await bluePixels(page, inner.x + inner.width, y, 14)).length >= 3);
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});
