import assert from 'node:assert/strict';
import {after, before, test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {chromium, type Browser, type Page} from '@playwright/test';
import {serveEditorRuntime} from '@kubohiroya/turbowarp-plus-editor-test-runtime';

let server: Awaited<ReturnType<typeof serveEditorRuntime>>;
let browser: Browser;
before(async () => {
    server = await serveEditorRuntime({script: fileURLToPath(new URL('./browser/argument-layout.page.ts', import.meta.url))});
    browser = await chromium.launch({headless: true,
        ...(process.env.TWPE_CHROME_EXECUTABLE ? {executablePath: process.env.TWPE_CHROME_EXECUTABLE} : {})});
});
after(async () => {await browser?.close(); await server?.close();});

async function open(saved?: object, late = false) {
    const page = await browser.newPage({viewport: {width: 1100, height: 760}});
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(server.url);
    // The submenus are placed by the stylesheet.
    await page.addStyleTag({path: fileURLToPath(new URL('../src/styles.css', import.meta.url))});
    await page.evaluate(([project, installLate]) => (globalThis as any).setup(project ?? undefined, installLate), [saved ?? null, late] as const);
    await page.waitForTimeout(100);
    const call = (name: string, ...args: unknown[]) =>
        page.evaluate(([method, values]) => (globalThis as any).fixture[method as string](...values as unknown[]), [name, args] as const);
    return {page, errors, call};
}
type Call = Awaited<ReturnType<typeof open>>['call'];

async function choose(page: Page, call: Call, id: string, label: string, scope: RegExp = /このブロックだけ/) {
    const {x, y} = await call('words', id);
    await page.mouse.click(x, y, {button: 'right'});
    await page.getByText('引数の表示').hover();
    await page.getByText(label, {exact: true}).hover();
    await page.getByText(scope).click();
    await call('settle');
}
const shot = async (page: Page, name: string) => {
    if (process.env.SHOTS) await page.screenshot({path: `${process.env.SHOTS}/${name}.png`});
};

test('the menu of a block offers three layouts, which are saved, undone and copied', async () => {
    const {page, errors, call} = await open();
    const start = await call('paths');
    await shot(page, '1-default');
    const {x, y} = await call('grip', 'say');
    await page.mouse.click(x, y, {button: 'right'});
    await page.getByText('引数の表示').hover();
    assert.deepEqual(await page.locator('.tw-script-view-submenu [role=menuitemradio]').evaluateAll(items =>
        items.map(item => [item.textContent, item.getAttribute('aria-checked')])),
    [['Scratch式（ブロックの中）', 'false'], ['右につなぐ', 'false'], ['自動', 'true']]);
    const icons = await page.locator('.tw-script-view-submenu [role=menuitemradio] path').evaluateAll(paths => paths.map(path => path.getAttribute('d')));
    assert.equal(new Set(icons).size, 3, 'each layout has an icon of its own');
    await page.getByText('右につなぐ', {exact: true}).hover();
    await shot(page, '2-menu');
    await page.keyboard.press('Escape');

    await choose(page, call, 'say', '右につなぐ');
    assert.equal(await call('layout', 'say'), 'external');
    assert.equal(await call('layout', 'join'), 'auto', 'only the chosen block changes');
    assert.equal((await call('saved', 'say'))['tw-plus-argument-layout'], 'external');
    const [parent, child] = [await call('grip', 'say'), await call('grip', 'join')];
    assert.ok(child.left < parent.right && child.right > parent.right, 'the argument sticks out of the right edge');

    await call('undo', false);
    assert.equal(await call('paths'), start);
    assert.equal(await call('saved', 'say'), null, 'nothing is left in the project');

    await choose(page, call, 'say', 'Scratch式（ブロックの中）');
    assert.notEqual(await call('paths'), start);
    assert.ok((await call('grip', 'join')).right < (await call('grip', 'say')).right, 'the argument is inside');
    await call('undo', false);
    assert.equal(await call('paths'), start);
    await call('undo', true);
    assert.equal(await call('layout', 'say'), 'inline');

    const copy = await call('copy', 'say');
    assert.equal(await call('layout', copy), 'inline');
    assert.equal((await call('saved', copy))['tw-plus-argument-layout'], 'inline');
    const again = await open(await call('json'));
    assert.equal(await again.call('layout', 'say'), 'inline', 'Scratch style is kept in the project');
    await again.page.close();

    await choose(page, call, 'say', '自動');
    assert.equal(await call('saved', 'say'), null);
    assert.deepEqual(errors, []);
    await page.close();
});

test('arguments stay plugged in, for reporters, Booleans, branches and empty inputs', async () => {
    const {page, errors, call} = await open();
    for (const id of ['say', 'join', 'add', 'until', 'and', 'put']) await choose(page, call, id, '右につなぐ');
    for (const id of ['join', 'add', 'mul', 'and', 'gt']) {
        for (const distance of await call('gap', id)) assert.ok(Math.abs(distance) < 0.01, `${id}: ${distance}`);
    }
    await shot(page, '3-external');
    const saved = await call('json');
    const paths = await call('paths');
    for (const late of [false, true]) {
        const again = await open(saved, late);
        assert.equal(await again.call('layout', 'until'), 'external', `late: ${late}`);
        assert.deepEqual((await again.call('paths')).split('\n').sort(), paths.split('\n').sort());
        assert.deepEqual(again.errors, []);
        await again.page.close();
    }

    // Drag the inner reporter out and back in by the mouse.
    const drag = async (from: {x: number; y: number}, to: {x: number; y: number}) => {
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        await page.mouse.move(from.x + 15, from.y + 15, {steps: 4});
        await page.mouse.move(to.x, to.y, {steps: 12});
        await page.mouse.up();
        await call('settle');
    };
    const home = await call('grip', 'mul');
    await drag(home, {x: 800, y: 600});
    assert.equal(await call('parent', 'mul'), null);
    await drag(await call('grip', 'mul'), home);
    assert.equal(await call('parent', 'mul'), 'add');
    assert.deepEqual(errors, []);
    await page.close();
});

test('without a choice, nested arguments go to the right, and disposing restores the drawing', async () => {
    const {page, errors, call} = await open();
    await shot(page, '4-auto');
    const sticksOut = async (outer: string, inner: string) =>
        (await call('grip', inner)).right > (await call('grip', outer)).right;
    assert.deepEqual(await Promise.all([['say', 'join'], ['join', 'add'], ['until', 'and']].map(([a, b]) => sticksOut(a, b))),
        [true, true, true], 'an argument that holds a block with arguments');
    assert.deepEqual(await Promise.all([['add', 'mul'], ['and', 'gt']].map(([a, b]) => sticksOut(a, b))),
        [false, false], 'one block in an argument stays inside');
    for (const id of ['say', 'join', 'until', 'put']) assert.equal(await call('saved', id), null, 'the project is not changed');
    for (const id of ['join', 'add', 'mul', 'and', 'gt']) {
        for (const distance of await call('gap', id)) assert.ok(Math.abs(distance) < 0.01, `${id}: ${distance}`);
    }

    // The same drawing when the project was drawn before this was installed.
    const paths = await call('paths');
    const late = await open(undefined, true);
    assert.equal(await late.call('paths'), paths);
    assert.deepEqual(late.errors, []);
    await late.page.close();

    // Taking the inner block out puts the rest back inside.
    const home = await call('grip', 'mul');
    await page.mouse.move(home.x, home.y);
    await page.mouse.down();
    await page.mouse.move(800, 600, {steps: 12});
    await page.mouse.up();
    await call('settle');
    assert.equal(await call('parent', 'mul'), null);
    assert.equal(await sticksOut('join', 'add'), false);
    await call('undo', false);
    assert.deepEqual((await call('paths')).split('\n').sort(), paths.split('\n').sort());

    await call('dispose');
    assert.deepEqual(await Promise.all([['say', 'join'], ['until', 'and']].map(([a, b]) => sticksOut(a, b))), [false, false]);
    assert.deepEqual(errors, []);
    await page.close();
});

test('an external block fits inside an inline one, and words after an argument stay beside it', async () => {
    const {page, errors, call} = await open();
    await choose(page, call, 'mul', '右につなぐ');
    await choose(page, call, 'gt', '右につなぐ');
    for (const [outer, inner] of [['add', 'mul'], ['and', 'gt']]) {
        assert.equal(await call('layout', outer), 'auto');
        const [around, inside] = [await call('grip', outer), await call('grip', inner)];
        assert.ok(inside.left > around.left && inside.top > around.top && inside.bottom < around.bottom);
    }
    await choose(page, call, 'tell', '右につなぐ');
    const rows: Record<string, number> = Object.fromEntries(await call('rows', 'tell'));
    assert.ok(Math.abs(rows['を'] - rows.A) <= 2 && Math.abs(rows['秒言う'] - rows.B) <= 2, JSON.stringify(rows));
    assert.ok(rows.B > rows.A + 20);
    await shot(page, '5-mixed');
    assert.deepEqual(errors, []);
    await page.close();
});

test('words that name the next argument are drawn on its line, in the order of the sentence', async () => {
    const number = (value: string) => [1, [4, value]];
    const {page, errors, call} = await open({targets: [
        {isStage: true, name: 'Stage', variables: {}, lists: {}, broadcasts: {}, comments: {}, blocks: {}, currentCostume: 0,
            costumes: [], sounds: [], volume: 100, tempo: 60},
        {isStage: false, name: 'Cat', variables: {}, lists: {}, broadcasts: {}, comments: {}, currentCostume: 0, costumes: [], sounds: [],
            volume: 100, layerOrder: 1, visible: true, x: 0, y: 0, size: 100, direction: 90, draggable: false, rotationStyle: 'all around',
            blocks: {glide: {opcode: 'testdata_glide', next: null, parent: null, topLevel: true, shadow: false, x: 40, y: 40,
                fields: {}, inputs: {A: number('1'), B: number('100'), C: number('-50')}}}}
    ], monitors: [], extensions: ['testdata'], meta: {semver: '3.0.0', vm: '0.2.0', agent: 'test'}});
    await page.evaluate(() => {
        const {vm} = (globalThis as any).fixture;
        vm.setEditingTarget(vm.runtime.targets.find((target: any) => !target.isStage).id);
    });
    await call('settle');
    await choose(page, call, 'glide', '右につなぐ');
    const rows: Record<string, number> = Object.fromEntries(await call('rows', 'glide'));
    await shot(page, '6-names');
    const at = JSON.stringify(rows);
    assert.ok(Math.abs(rows['秒でx座標を'] - rows.B) <= 2 && Math.abs(rows['に、y座標を'] - rows.C) <= 2, at);
    assert.ok(rows.A + 20 < rows.B && rows.B + 20 < rows.C && rows.C + 20 < rows['に変える'], at);
    assert.deepEqual(errors, []);
    await page.close();
});

test('the palette applies a layout to every existing block of the kind, or to those placed later', async () => {
    const {page, errors, call} = await open();
    await call('openPalette');
    const pick = async (layout: string, scope: RegExp) => {
        const {x, y} = await call('paletteWords');
        await page.mouse.click(x, y, {button: 'right'});
        await page.getByText('引数の表示').hover();
        await page.getByText(layout, {exact: true}).hover();
        await shot(page, '6-palette-menu');
        await page.getByText(scope).click();
        await call('settle');
    };
    const place = async () => {
        const before: string[] = await call('ids', 'testdata_tell');
        const {x, y} = await call('paletteWords');
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + 60, y + 60, {steps: 5});
        await page.mouse.move(800, 600, {steps: 10});
        await page.mouse.up();
        await call('settle');
        const [made] = (await call('ids', 'testdata_tell')).filter((id: string) => !before.includes(id));
        assert.ok(made);
        return made as string;
    };

    // Existing blocks, in both sprites, and only of this kind; one undo takes all back.
    await pick('右につなぐ', /既存のブロックすべてに適用（2個）/);
    for (const id of ['tell', 'far']) assert.equal((await call('anywhere', id))['tw-plus-argument-layout'], 'external');
    assert.equal(await call('layout', 'tell'), 'external');
    assert.equal(await call('saved', 'put'), null);
    const usual = await place();
    assert.equal(await call('layout', usual), 'auto', 'new blocks are another choice');
    await call('undo', false);
    await call('undo', false);
    for (const id of ['tell', 'far']) assert.equal(await call('anywhere', id), null);
    await call('undo', true);
    for (const id of ['tell', 'far']) assert.equal((await call('anywhere', id))['tw-plus-argument-layout'], 'external');
    await call('undo', false);

    // New blocks: nothing placed changes, and the choice outlives the page.
    await pick('右につなぐ', /これから置くブロックに適用/);
    assert.equal(await call('anywhere', 'tell'), null);
    const made = await place();
    assert.equal(await call('layout', made), 'external');
    assert.equal((await call('saved', made))['tw-plus-argument-layout'], 'external');
    assert.deepEqual(JSON.parse(await page.evaluate(() => localStorage.getItem('tw-plus-argument-layout-defaults')!)), {testdata_tell: 'external'});
    await pick('Scratch式（ブロックの中）', /これから置くブロックに適用/);
    assert.equal(await call('layout', await place()), 'inline');
    await pick('自動', /これから置くブロックに適用/);
    assert.equal(await page.evaluate(() => localStorage.getItem('tw-plus-argument-layout-defaults')), '{}');
    assert.deepEqual(errors, []);
    await page.close();
});

test('a layout can go to every block inside the chosen one, as one undo step', async () => {
    const {page, errors, call} = await open();
    const start = await call('paths');
    const layouts = async (ids: string[]) => Promise.all(ids.map(id => call('layout', id)));
    await choose(page, call, 'say', '右につなぐ', /中のすべて（4個）/);
    assert.deepEqual(await layouts(['say', 'join', 'add', 'mul']), Array(4).fill('external'));
    assert.deepEqual(await layouts(['until', 'put', 'tell']), Array(3).fill('auto'), 'the blocks that follow are not inside');
    await call('undo', false);
    assert.equal(await call('paths'), start);

    // A branch is inside too.
    await choose(page, call, 'until', '右につなぐ', /中のすべて（4個）/);
    assert.deepEqual(await layouts(['until', 'and', 'gt', 'wait']), Array(4).fill('external'));
    assert.deepEqual(await layouts(['say', 'put']), ['auto', 'auto']);
    assert.deepEqual(errors, []);
    await page.close();
});
