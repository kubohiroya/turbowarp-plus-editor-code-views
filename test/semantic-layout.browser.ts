import assert from 'node:assert/strict';
import {after, before, test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {chromium, expect} from '@playwright/test';
import {serveEditorRuntime} from '@kubohiroya/turbowarp-plus-editor-test-runtime';

let server, browser;
before(async () => {
    server = await serveEditorRuntime({script: fileURLToPath(new URL('./browser/semantic-layout.page.ts', import.meta.url))});
    browser = await chromium.launch({headless: true});
});
after(async () => {await browser?.close(); await server?.close();});
const en = 'Arrange scripts by calls and messages', ja = '呼び出しやメッセージに沿って並べる';
async function open(locale = 'en') {
    const page = await browser.newPage({viewport: {width: 1280, height: 800}});
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(server.url);
    await page.evaluate(locale => (globalThis as any).setupSemantic(locale), locale);
    return {page, errors};
}
async function show(page, label = en) {
    await page.evaluate(() => (globalThis as any).semanticFixture.relation());
    const dialog = page.getByRole('dialog', {name: label, exact: true});
    await expect(dialog.locator('[data-layout-metrics]')).toHaveCount(1);
    return dialog;
}
const saved = page => page.evaluate(() => (globalThis as any).semanticFixture.saved());
const positions = project => project.targets.map(t => ({name: t.name, blocks: Object.fromEntries(Object.entries(t.blocks)
    .filter(([, b]: any) => b.topLevel).map(([id, b]: any) => [id, [b.x, b.y]])), comments: t.comments}));
const program = project => project.targets.map(t => ({...t, blocks: Object.fromEntries(Object.entries(t.blocks)
    .map(([id, b]: any) => {const {x, y, ...rest} = b; return [id, rest];})),
    comments: Object.fromEntries(Object.entries(t.comments).map(([id, c]: any) => {const {x, y, ...rest} = c; return [id, rest];}))}));

test('background action previews native scripts, message styles and external connections without mutating the project', async () => {
    const {page, errors} = await open('ja');
    try {
        const before = await saved(page);
        const dialog = await show(page, ja);
        await expect(dialog.locator('[data-script-view-block]')).toHaveCount(4);
        await expect(dialog.locator('[data-semantic-relation="function"]')).toHaveCount(3);
        await expect(dialog.locator('[data-semantic-relation="message"][data-external]')).toHaveCount(2);
        assert.equal(await dialog.locator('[data-semantic-relation="message"][data-wait="true"] path').first()
            .getAttribute('stroke-dasharray'), '7 5');
        assert.deepEqual(await saved(page), before);
        await dialog.getByRole('button', {name: 'キャンセル', exact: true}).click();
        assert.deepEqual(await saved(page), before);
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});

test('native apply preserves programs and comment offsets, supports one undo/redo and saves the coordinates', async () => {
    const {page, errors} = await open();
    try {
        const before = await saved(page);
        const geometry = await page.evaluate(() => (globalThis as any).semanticFixture.geometry());
        const dialog = await show(page);
        await dialog.getByRole('button', {name: 'Rearrange', exact: true}).click();
        await expect(dialog).toHaveCount(0);
        const after = await saved(page);
        assert.notDeepEqual(positions(after), positions(before));
        assert.deepEqual(program(after), program(before));
        assert.deepEqual(after.targets.find(t => t.name === 'Secondary'), before.targets.find(t => t.name === 'Secondary'));
        const moved = await page.evaluate(() => (globalThis as any).semanticFixture.geometry());
        const original = geometry.scripts.find(s => s.id === 'start'), current = moved.scripts.find(s => s.id === 'start');
        const note = geometry.comments.find(c => c.id === 'attached-note'), movedNote = moved.comments.find(c => c.id === 'attached-note');
        assert.ok(Math.abs(movedNote.x - note.x - (current.origin.x - original.origin.x)) < .01);
        assert.ok(Math.abs(movedNote.y - note.y - (current.origin.y - original.origin.y)) < .01);
        assert.deepEqual(moved.comments.find(c => c.id === 'loose-note'), geometry.comments.find(c => c.id === 'loose-note'));
        await page.evaluate(() => (globalThis as any).semanticFixture.undo());
        assert.deepEqual(positions(await saved(page)), positions(before));
        await page.evaluate(() => (globalThis as any).semanticFixture.undo(true));
        assert.deepEqual(positions(await saved(page)), positions(after));
        await page.evaluate(() => (globalThis as any).semanticFixture.reloadSaved());
        assert.deepEqual(positions(await saved(page)), positions(after));
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});

test('program edits with unchanged geometry invalidate the preview; recalculation can recover', async () => {
    const {page, errors} = await open();
    try {
        const dialog = await show(page);
        const before = positions(await saved(page));
        await page.evaluate(() => (globalThis as any).semanticFixture.changeCode());
        await expect(dialog.getByRole('button', {name: 'Rearrange', exact: true})).toBeDisabled();
        await expect(dialog.getByRole('status')).toContainText('code changed');
        assert.deepEqual(positions(await saved(page)), before);
        await dialog.getByRole('button', {name: 'Recalculate', exact: true}).click();
        await expect(dialog.getByRole('button', {name: 'Rearrange', exact: true})).toBeEnabled();
        await expect(dialog.getByRole('status')).toContainText('1 unresolved');
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});

test('target switches and read-only state reject stale previews; serial views have no semantic action', async () => {
    const {page, errors} = await open();
    try {
        const before = positions(await saved(page));
        const dialog = await show(page);
        await page.evaluate(() => (globalThis as any).semanticFixture.switchToSecondary());
        await expect(dialog.getByRole('button', {name: 'Rearrange', exact: true})).toBeDisabled();
        assert.deepEqual(positions(await saved(page)), before);
        await dialog.getByRole('button', {name: 'Cancel', exact: true}).click();
        await page.evaluate(() => (globalThis as any).semanticFixture.switchToPrimary());
        for (const view of ['z', 'n']) {
            await page.evaluate(view => (globalThis as any).semanticFixture.view(view), view);
            assert.equal(await page.evaluate(() => (globalThis as any).semanticFixture.canRelate()), false);
            await page.locator('.tw-script-view-surface').click({button: 'right', position: {x: 15, y: 15}});
            await expect(page.getByRole('menuitem', {name: en + '…', exact: true})).toHaveCount(0);
            await page.keyboard.press('Escape');
        }
        await page.evaluate(() => {(globalThis as any).semanticFixture.view('free'); (globalThis as any).semanticFixture.allow(false);});
        assert.equal(await page.evaluate(() => (globalThis as any).semanticFixture.canRelate()), false);
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});

test('the docked background menu leaves undo, redo, clean-up and the relationship layout to the menu bar, and deletes last', async () => {
    const {page, errors} = await open();
    try {
        await page.evaluate(() => (globalThis as any).semanticFixture.background());
        const items = await page.getByRole('menuitem').allTextContents();
        for (const label of ['Undo', 'Redo', 'Clean up Blocks', 'Align scripts in columns', en + '…']) assert.ok(!items.includes(label), `${label} in ${items}`);
        assert.deepEqual(items.slice(-3), ['Code layout', 'Show arrows', 'Delete']);
        await page.getByRole('menuitem', {name: 'Delete', exact: true}).hover();
        const removal = page.getByRole('menu', {name: 'Delete', exact: true}).getByRole('menuitem');
        await expect(removal).toHaveText([/^Delete \d+ blocks? not under a hat$/, /^Delete all blocks \(\d+\)…?$/]);
        await page.keyboard.press('Escape');
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});

test('a failing native move restores all positions and creates no undo entry', async () => {
    const {page, errors} = await open();
    try {
        const before = positions(await saved(page));
        const dialog = await show(page);
        await page.evaluate(() => (globalThis as any).semanticFixture.failNextMove());
        await dialog.getByRole('button', {name: 'Rearrange', exact: true}).click();
        await expect(dialog.getByRole('status')).toContainText('Original positions were restored');
        assert.deepEqual(positions(await saved(page)), before);
        assert.equal(await page.evaluate(() => (globalThis as any).semanticFixture.workspace.undoStack_.length), 0);
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});

test('closing and disposing during calculation leaves the program untouched and removes the dialog', async () => {
    const {page, errors} = await open();
    try {
        const before = await saved(page);
        await page.evaluate(() => (globalThis as any).semanticFixture.relation());
        await page.getByRole('dialog').getByRole('button', {name: 'Cancel', exact: true}).click();
        assert.deepEqual(await saved(page), before);
        await page.evaluate(() => (globalThis as any).semanticFixture.relation());
        await page.evaluate(() => (globalThis as any).semanticFixture.disposeLayout());
        await expect(page.getByRole('dialog')).toHaveCount(0);
        assert.deepEqual(await saved(page), before);
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});

test('folded scripts reserve their expanded bounds and a second run does not drift', async () => {
    const {page, errors} = await open();
    try {
        const before = await page.evaluate(() => (globalThis as any).semanticFixture.geometry());
        await page.evaluate(() => (globalThis as any).semanticFixture.fold('start', true));
        const folded = await page.evaluate(() => (globalThis as any).semanticFixture.geometry());
        assert.equal(folded.scripts.find(s => s.id === 'start').height, before.scripts.find(s => s.id === 'start').height);
        const dialog = await show(page);
        await dialog.getByRole('button', {name: 'Rearrange', exact: true}).click();
        const after = positions(await saved(page));
        const again = await show(page);
        await expect(again.getByRole('button', {name: 'Rearrange', exact: true})).toBeDisabled();
        await again.getByRole('button', {name: 'Cancel', exact: true}).click();
        assert.deepEqual(positions(await saved(page)), after);
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});

test('an editable popout previews its parent graph and commits one shared undo step', async () => {
    const {page, errors} = await open();
    try {
        const before = positions(await saved(page));
        const [child] = await Promise.all([page.waitForEvent('popup'),
            page.evaluate(() => (globalThis as any).semanticFixture.openPopout())]);
        child.on('pageerror', error => errors.push(error.message));
        await child.bringToFront();
        await expect(child.locator('#status')).toHaveText('Editing');
        const background = child.locator('.blocklyMainBackground');
        await background.click({button: 'right', position: {x: 650, y: 400}});
        await child.getByRole('menuitem', {name: en + '…', exact: true}).click();
        const dialog = child.getByRole('dialog', {name: en, exact: true});
        await expect(dialog.locator('[data-layout-metrics]')).toHaveCount(1);
        assert.deepEqual(positions(await saved(page)), before);
        await dialog.getByRole('button', {name: 'Rearrange', exact: true}).click();
        await expect.poll(async () => JSON.stringify(positions(await saved(page)))).not.toBe(JSON.stringify(before));
        const after = positions(await saved(page));
        await expect(child.locator('#undo')).toBeEnabled();
        await child.locator('#undo').click();
        await expect.poll(async () => positions(await saved(page))).toEqual(before);
        await expect(child.locator('#redo')).toBeEnabled();
        await child.locator('#redo').click();
        await expect.poll(async () => positions(await saved(page))).toEqual(after);
        await child.close();
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});

test('aligning skips addon cleanup entirely and restores scripts and comments in one undo', async () => {
    const {page, errors} = await open();
    try {
        const before = await saved(page);
        await page.evaluate(() => {
            const fixture = (globalThis as any).semanticFixture;
            fixture.workspace.cleanUp = () => {throw new Error('native cleanup could prompt to delete data');};
            const confirm = window.confirm;
            fixture.align();
            if (window.confirm !== confirm) throw new Error('unexpected global override');
        });
        const after = await saved(page);
        assert.notDeepEqual(positions(after), positions(before));
        assert.deepEqual(program(after), program(before));
        await page.evaluate(() => (globalThis as any).semanticFixture.undo());
        assert.deepEqual(positions(await saved(page)), positions(before));
        await page.evaluate(() => (globalThis as any).semanticFixture.undo(true));
        assert.deepEqual(positions(await saved(page)), positions(after));
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});

test('the reading order and the new row or column are separate choices', async () => {
    const {page, errors} = await open('ja');
    try {
        const before = await saved(page);
        await page.evaluate(() => (globalThis as any).semanticFixture.line());
        const dialog = page.getByRole('dialog', {name: 'スクリプトを一列に並べる', exact: true});
        await expect(dialog).toContainText('作品内の位置が変わります');
        for (const order of ['行順・左から右（Z）', '列順・上から下（N）']) {
            await dialog.getByLabel('今の配置を読む順序').selectOption({label: order});
            for (const direction of ['縦一列', '横一列']) {
                await dialog.getByLabel('並べる方向').selectOption({label: direction});
                const coords = await dialog.locator('[data-script-view-block]').evaluateAll(blocks =>
                    blocks.map(b => b.getAttribute('transform').match(/-?[\d.]+/g).map(Number)));
                assert.equal(coords.length, 4);
                assert.equal(new Set(coords.map(([x, y]) => direction === '縦一列' ? x : y)).size, 1);
            }
        }
        await dialog.getByRole('button', {name: 'キャンセル'}).click();
        assert.deepEqual(await saved(page), before);
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});

test('interactive layout inherits the selection, drags during motion, pins and commits only the selection', async () => {
    const {page, errors} = await open('ja');
    try {
        const before = await saved(page);
        const readGeometry = () => page.evaluate(() => (globalThis as any).semanticFixture.geometry());
        const geometry = await readGeometry();
        await page.evaluate(() => (globalThis as any).semanticFixture.interactive(['start', 'definition']));
        const dialog = page.getByRole('region', {name: 'スクリプトを動かしながら配置する'});
        const button = name => dialog.getByRole('button', {name, exact: true});
        const preview = dialog.locator('.tw-live-preview');
        const node = dialog.locator('[data-live-script="definition"]');
        const contourColor = (target = node) => target.locator(':scope > [data-script-view-block]').evaluate(script => {
            const url = getComputedStyle(script).filter;
            const id = url.match(/#([\w-]+)/)?.[1];
            const ink = id && script.ownerDocument.getElementById(id)?.querySelector('feFlood');
            return ink ? getComputedStyle(ink).floodColor : url;
        });
        await expect(node.locator(':scope > rect')).toHaveCSS('stroke', 'none');
        const selected = dialog.locator('[data-live-script][aria-pressed="true"]');
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await expect(selected).toHaveCount(2);
        await button('全体表示').click();
        await button('つながる相手を追加').click();
        await expect(selected).toHaveCount(3);
        await button('選択を解除').click();
        await expect.poll(contourColor).toBe('none');
        await expect(button('自動配置を開始')).toBeDisabled();
        await dialog.locator('[data-live-script="start"]').click({position: {x: 20, y: 20}});
        await node.click({position: {x: 20, y: 20}});
        await expect(selected).toHaveCount(2);
        const initial = await node.getAttribute('transform');
        await button('自動配置を開始').click();
        await expect(preview).toHaveAttribute('data-running', 'true');
        await expect(node).not.toHaveAttribute('transform', initial);
        const point = await node.boundingBox();
        await page.mouse.move(point.x + point.width / 2, point.y + point.height / 2);
        await page.mouse.down();
        const fixed = await dialog.locator('[data-live-script="receive"]').boundingBox();
        const x = fixed.x + fixed.width / 2, y = fixed.y + fixed.height / 2;
        await page.mouse.move(x, y, {steps: 6});
        await page.mouse.up();
        await expect(node).toHaveAttribute('data-pinned', '');
        await expect(node).toHaveAttribute('data-overlap', '');
        await expect.poll(contourColor).toBe('rgb(219, 64, 64)');
        await expect(button('再配置する')).toBeDisabled();
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + fixed.width + 32, y, {steps: 5});
        await page.mouse.up();
        await expect(node).not.toHaveAttribute('data-overlap', '');
        await expect.poll(contourColor).toBe('rgb(2, 133, 109)');
        const pinned = await node.getAttribute('transform');
        await button('一時停止').click();
        await expect(preview).toHaveAttribute('data-running', 'false');
        await button('再開').click();
        await button('一時停止').click();
        assert.equal(await node.getAttribute('transform'), pinned);
        assert.deepEqual(await saved(page), before);
        await expect(button('再配置する')).toBeEnabled();
        await expect.poll(() => contourColor(dialog.locator('[data-live-script="start"]'))).toBe('rgb(18, 107, 255)');
        await button('再配置する').click();
        const after = await saved(page);
        const moved = await readGeometry();
        const find = (g, id) => g.scripts.find(s => s.id === id);
        assert.notDeepEqual(find(moved, 'definition').origin, find(geometry, 'definition').origin);
        for (const id of ['receive', 'unrelated']) assert.deepEqual(find(moved, id), find(geometry, id));
        assert.deepEqual(moved.comments.find(c => c.id === 'loose-note'), geometry.comments.find(c => c.id === 'loose-note'));
        assert.deepEqual(after.targets.find(t => t.name === 'Secondary'), before.targets.find(t => t.name === 'Secondary'));
        assert.deepEqual(program(after), program(before));
        await page.evaluate(() => (globalThis as any).semanticFixture.undo());
        assert.deepEqual(positions(await saved(page)), positions(before));
        await page.evaluate(() => (globalThis as any).semanticFixture.undo(true));
        assert.deepEqual(positions(await saved(page)), positions(after));
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});

test('interactive preview cancels motion on stale code, supports recalculation and leaves no edits on cancel', async () => {
    const {page, errors} = await open();
    try {
        const before = positions(await saved(page));
        await page.evaluate(() => (globalThis as any).semanticFixture.interactive());
        const dialog = page.getByRole('region', {name: 'Arrange scripts interactively'});
        const button = name => dialog.getByRole('button', {name, exact: true});
        await button('Start layout').click();
        await expect(button('Pause')).toBeVisible();
        await page.evaluate(() => (globalThis as any).semanticFixture.changeCode());
        await expect(button('Rearrange')).toBeDisabled();
        await expect(dialog.getByRole('status')).toContainText('code changed');
        await button('Recalculate').click();
        await expect(button('Start layout')).toBeEnabled();
        await dialog.locator('[data-live-script="unrelated"]').press('ArrowRight');
        await expect(button('Unpin all')).toBeEnabled();
        await button('Unpin all').click();
        await expect(button('Unpin all')).toBeDisabled();
        await button('Start layout').click();
        await button('Cancel').click();
        assert.deepEqual(positions(await saved(page)), before);
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});

test('inline layout exits on Escape or a view change and restores the native workspace', async () => {
    const {page, errors} = await open();
    try {
        const before = positions(await saved(page));
        const panel = page.locator('.injectionDiv > .tw-live-layout');
        const start = () => page.evaluate(() => (globalThis as any).semanticFixture.interactive());
        await start();
        await expect(panel).toHaveCount(1);
        await expect(page.locator('dialog[open]')).toHaveCount(0);
        await panel.getByRole('button', {name: 'Start layout'}).click();
        await page.keyboard.press('Escape');
        await expect(panel).toHaveCount(0);
        await expect(page.locator('[data-arranging-scripts]')).toHaveCount(0);
        await start();
        await page.evaluate(() => (globalThis as any).semanticFixture.view('z'));
        await expect(panel).toHaveCount(0);
        assert.deepEqual(positions(await saved(page)), before);
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});

test('Shift drag uses the starting point for selection or whole-script placement in the code area', async () => {
    const {page, errors} = await open();
    try {
        const before = await saved(page);
        await page.evaluate(() => (globalThis as any).semanticFixture.interactive());
        const panel = page.locator('.tw-live-layout');
        await panel.getByRole('button', {name: 'Fit', exact: true}).click();
        await panel.getByRole('button', {name: 'Clear selection'}).click();
        const script = panel.locator('[data-live-script="definition"]');
        const canvas = panel.locator('.tw-live-canvas > svg');
        const camera = await canvas.getAttribute('viewBox');
        const bounds = await script.locator(':scope > rect').boundingBox();
        const x = bounds.x + bounds.width / 2;
        const marquee = async (remove: boolean) => {
            if (remove) await page.keyboard.down('Alt');
            await page.keyboard.down('Shift');
            await page.mouse.move(x, bounds.y - 14);
            await page.mouse.down();
            await page.keyboard.up('Shift');
            if (remove) await page.keyboard.up('Alt');
            await page.mouse.move(x + 22, bounds.y + 18, {steps: 4});
            await expect(panel.locator('.tw-plus-script-marquee')).toBeVisible();
            await page.mouse.up();
            await expect(panel.locator('.tw-plus-script-marquee')).toHaveCount(0);
            assert.equal(await canvas.getAttribute('viewBox'), camera);
        };
        await marquee(false);
        await expect(script).toHaveAttribute('aria-pressed', 'true');
        await marquee(true);
        await expect(script).toHaveAttribute('aria-pressed', 'false');
        const first = await script.getAttribute('transform');
        await page.keyboard.down('Shift');
        await page.mouse.move(x, bounds.y + bounds.height - 15);
        await page.mouse.down();
        await page.keyboard.up('Shift');
        await page.mouse.move(x + 92, bounds.y + bounds.height + 45, {steps: 5});
        await expect(panel.locator('.tw-plus-script-marquee')).toHaveCount(0);
        await page.mouse.up();
        await expect(script).toHaveAttribute('data-pinned', '');
        await expect(script).toHaveAttribute('aria-pressed', 'true');
        await expect(script).not.toHaveAttribute('transform', first);
        assert.equal(await canvas.getAttribute('viewBox'), camera);
        await page.keyboard.press('Escape');
        assert.deepEqual(await saved(page), before);
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});

test('Shift hover in the placement surface enlarges only one hat at 75% and follows a drag', async () => {
    const {page, errors} = await open();
    try {
        const before = positions(await saved(page));
        await page.evaluate(() => {
            const f = (globalThis as any).semanticFixture;
            f.workspace.setScale(0.75);
            f.workspace.translate(340, 100);
            f.interactive();
        });
        const panel = page.locator('.tw-live-layout');
        const shape = (id: string) => panel.locator(`[data-id="${id}"] > .blocklyPath`).first();
        const width = (id: string) => shape(id).evaluate(p => p.getBoundingClientRect().width);
        await page.evaluate(() => (globalThis as any).semanticFixture.settle());
        const body = await shape('call-1').boundingBox();
        const bodyWidth = await width('call-1');
        const scaled = await width('start');
        const other = await width('definition');
        const full = await shape('start').evaluate((p: SVGGraphicsElement) => p.getBBox().width);
        assert.ok(Math.abs(scaled - full * 0.75) < 0.1);
        const x = body.x + 10, y = body.y + body.height / 2;
        await page.keyboard.down('Shift');
        await page.mouse.move(x, y);
        await expect.poll(async () => Math.abs(await width('start') - full)).toBeLessThan(0.1);
        assert.equal(await width('call-1'), bodyWidth);
        assert.equal(await width('definition'), other);
        await page.mouse.down();
        await page.mouse.move(x + 44, y + 53, {steps: 5});
        assert.ok(Math.abs(await width('start') - full) < 0.1);
        assert.equal(await width('call-1'), bodyWidth);
        await page.mouse.up();
        await page.keyboard.up('Shift');
        await expect.poll(() => width('start')).toBeCloseTo(scaled, 1);
        await panel.getByRole('button', {name: 'Zoom in'}).click();
        const large = await width('start');
        assert.ok(large > scaled);
        const current = await shape('call-1').boundingBox();
        await page.mouse.move(current.x + 10, current.y + current.height / 2);
        await page.keyboard.down('Shift');
        assert.equal(await width('start'), large);
        await page.keyboard.up('Shift');
        await page.keyboard.press('Escape');
        assert.deepEqual(positions(await saved(page)), before);
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});

test('Shift drag pins the grabbed script and the entire selection with a shared offset', async () => {
    const {page, errors} = await open();
    try {
        const original = await saved(page);
        await page.evaluate(() => (globalThis as any).semanticFixture.interactive(['start', 'definition']));
        const panel = page.locator('.tw-live-layout');
        await panel.getByRole('button', {name: 'Fit', exact: true}).click();
        const scripts = panel.locator('[data-live-script]');
        const read = () => scripts.evaluateAll(elements => Object.fromEntries(elements.map(element => {
            const {e, f} = (element as SVGGElement).transform.baseVal.getItem(0).matrix;
            return [element.getAttribute('data-live-script'), [e, f]];
        })));
        const before = await read();
        const target = panel.locator('[data-live-script="receive"]');
        await expect(target).toHaveAttribute('aria-pressed', 'false');
        const box = await target.locator(':scope > rect').boundingBox();
        const x = box.x + 20, y = box.y + box.height - 18;
        await page.keyboard.down('Shift');
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.keyboard.up('Shift');
        await page.mouse.move(x + 55, y + 35, {steps: 6});
        const during = await read();
        await page.mouse.up();
        await expect(panel.locator('[data-live-script][data-pinned]')).toHaveCount(3);
        assert.deepEqual(await read(), during);
        const offset = (id: string) => during[id].map((p: number, i: number) => p - before[id][i]);
        assert.ok(offset('receive').every((v: number) => v > 0));
        assert.deepEqual(offset('start'), offset('receive'));
        assert.deepEqual(offset('definition'), offset('receive'));
        assert.deepEqual(offset('unrelated'), [0, 0]);
        await page.keyboard.press('Escape');
        assert.deepEqual(await saved(page), original);
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});
