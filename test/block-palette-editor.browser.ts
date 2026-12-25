// The block palette editor in the minimal editor runtime: opened over the palette from its ▼ menu, groups dragged
// from the source onto palette tabs, folders, separators and display modes, and the palette drawn from the chosen tab. The
// last tests are of the editor as a dialog, with its preview.
import assert from 'node:assert/strict';
import {after, before, test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {chromium, expect, type Browser, type Locator, type Page} from '@playwright/test';
import {serveEditorRuntime} from '@kubohiroya/turbowarp-plus-editor-test-runtime';

const toolbox = `<xml>
<category name="Motion" id="motion" colour="#4C97FF" secondaryColour="#3373CC"><block type="motion_movesteps"/><block type="motion_turnright"/></category>
<category name="Looks" id="looks" colour="#9966FF" secondaryColour="#774DCB"><block type="looks_show"/></category>
<category name="Media" id="media" colour="#CF63CF" secondaryColour="#BD42BD">
  <category name="Sound" id="sound" colour="#CF63CF" secondaryColour="#BD42BD"><block type="sound_stopallsounds"/></category>
  <category name="Events" id="events" colour="#FFBF00" secondaryColour="#CC9900"><block type="event_whenflagclicked"/></category>
</category>
<category name="Control" id="control" colour="#FFAB19" secondaryColour="#CF8B17"><block type="control_wait"/></category>
<category name="Operators" id="operators" colour="#59C059" secondaryColour="#389438"><block type="operator_add"/></category>
</xml>`;
const shots = process.env.BPE_SHOTS;

let server: Awaited<ReturnType<typeof serveEditorRuntime>>;
let browser: Browser;
before(async () => {
    server = await serveEditorRuntime({script: fileURLToPath(new URL('./browser/block-palette-editor.page.ts', import.meta.url))});
    browser = await chromium.launch(process.env.TWPE_CHROME_EXECUTABLE ? {executablePath: process.env.TWPE_CHROME_EXECUTABLE} : {});
});
after(async () => {
    await browser?.close();
    await server?.close();
});

const open = async (horizontal = true, locale = 'en') => {
    const page = await browser.newPage({viewport: {width: 1200, height: 860}});
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(server.url);
    await page.evaluate(({horizontal, toolbox, locale}) => (globalThis as any).setup(horizontal, toolbox, locale),
        {horizontal, toolbox, locale});
    return {page, errors};
};
const shot = async (page: Page, name: string) => {
    if (shots) await page.screenshot({path: `${shots}/${name}.png`});
};
/** Presses long enough to pick the tile up, then drags it onto the target. */
const longDrag = async (page: Page, from: Locator, to: Locator, where: 'center' | 'left' | 'right' = 'center') => {
    for (const item of [from, to]) await item.scrollIntoViewIfNeeded();
    const a = (await from.boundingBox())!;
    const b = (await to.boundingBox())!;
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(400);
    const x = where === 'left' ? b.x + 4 : where === 'right' ? b.x + b.width - 4 : b.x + b.width / 2;
    await page.mouse.move(x, b.y + b.height / 2, {steps: 8});
    await page.mouse.up();
};
/** Opens the editor over the palette from its ▼ menu. Every change takes effect at once, until Done closes it. */
const openInPlace = async (page: Page) => {
    await page.getByRole('button', {name: 'Palette menu'}).click();
    await page.getByRole('menuitem', {name: 'Edit', exact: true}).click();
    const editor = page.getByRole('region', {name: 'Edit the block palette'});
    await expect(editor).toBeVisible();
    return editor;
};
const finish = async (editor: Locator) => {
    await editor.getByRole('button', {name: 'Done'}).click();
    await expect(editor).toHaveCount(0);
};
/** Opens the editor as a dialog, which draws a preview and saves at its end. */
const openDialog = async (page: Page, horizontal = true) => {
    await page.evaluate(horizontal => { (globalThis as any).palette.openDialog(horizontal); }, horizontal);
    const editor = page.locator('dialog.tw-block-palette-editor-dialog');
    await expect(editor).toBeVisible();
    return editor;
};
/** Drags the bottom-right corner of a block list in the editor's palette. */
const resizeList = async (page: Page, list: Locator, by: {x: number; y: number}) => {
    const box = (await list.boundingBox())!;
    const corner = {x: box.x + box.width - 8, y: box.y + box.height - 8};
    await page.mouse.move(corner.x, corner.y);
    await page.mouse.down();
    await page.mouse.move(corner.x + by.x, corner.y + by.y, {steps: 5});
    await page.mouse.up();
};
const rowsOf = (page: Page) => page.evaluate(() => (globalThis as any).palette.rows() as string[]);
const titles = (items: Locator) => items.evaluateAll(all => all.map(item => item.getAttribute('title')));
const sourceTile = (editor: Locator, id: string) => editor.locator(`.tw-bpe-source-tile[data-group-id="${id}"]`);
const tiles = (editor: Locator) => editor.locator('.tw-bpe-tab-content:visible .tw-bpe-layout > .tw-bpe-grid > .tw-bpe-tile');
const area = (editor: Locator) => editor.locator('.tw-bpe-tab-content:visible .tw-bpe-layout');

test('the ▼ menu opens the editor over the palette; groups dragged onto a tab become the palette at once', async () => {
    const {page, errors} = await open();
    let editor = await openInPlace(page);
    assert.deepEqual(await editor.locator('.tw-bpe-source-tile').evaluateAll(items => items.map(item => (item as HTMLElement).dataset.groupId)),
        ['motion', 'looks', 'media', 'sound', 'events', 'control', 'operators']);
    await shot(page, '1-opened');

    // A click on a source group shows what is in it.
    await sourceTile(editor, 'motion').click();
    await expect(page.locator('.tw-bpe-popover')).toContainText('move');
    await page.keyboard.press('Escape');
    await expect(page.locator('.tw-bpe-popover')).toHaveCount(0);
    await expect(editor).toBeVisible();

    await editor.getByRole('button', {name: 'Add a palette'}).click();
    await expect(editor.locator('.dv-tab')).toHaveCount(2);
    await longDrag(page, sourceTile(editor, 'looks'), area(editor));
    await longDrag(page, sourceTile(editor, 'motion'), tiles(editor).first(), 'left');
    await longDrag(page, sourceTile(editor, 'media'), area(editor));
    assert.deepEqual(await titles(tiles(editor)), ['Motion', 'Looks', 'Media']);
    await expect(sourceTile(editor, 'motion').locator('.tw-bpe-badge')).toHaveText('1');
    await longDrag(page, sourceTile(editor, 'motion'), area(editor));
    await expect(sourceTile(editor, 'motion').locator('.tw-bpe-badge')).toHaveText('2');
    // Both references are drawn in the palette of the editor, and in the one under it.
    const mirror = editor.locator('.tw-palette-mirror__menu');
    await expect(mirror.locator('.scratchCategoryMenuItemLabel', {hasText: 'Motion'})).toHaveCount(2);
    await expect.poll(() => rowsOf(page)).toEqual(['motion', 'looks', 'media', 'motion~2']);

    // Remove the second Motion from its menu.
    await tiles(editor).nth(3).click({button: 'right'});
    await page.getByRole('menuitem', {name: 'Remove'}).click();
    await expect(sourceTile(editor, 'motion').locator('.tw-bpe-badge')).toHaveText('1');

    // Media opens in place.
    await tiles(editor).nth(2).click({button: 'right'});
    await page.getByRole('menuitem', {name: 'Display'}).hover();
    await page.getByRole('menuitemradio', {name: 'Always open'}).click();
    await expect(tiles(editor).nth(2)).toHaveAttribute('data-mode', 'open');

    // Label Looks.
    await tiles(editor).nth(1).click({button: 'right'});
    await page.getByRole('menuitem', {name: 'Edit label…'}).click();
    await page.getByRole('textbox', {name: 'Label'}).fill('Costumes');
    await page.keyboard.press('Enter');
    await expect(tiles(editor).nth(1)).toHaveAttribute('title', 'Costumes');

    // A separator and a folder from the speed dial; operators and control go into the folder.
    await editor.getByRole('button', {name: 'Add', exact: true}).click();
    await page.getByRole('menuitem', {name: 'Separator'}).click();
    await editor.getByRole('button', {name: 'Add', exact: true}).click();
    await page.getByRole('menuitem', {name: 'Auto-opening folder'}).click();
    const folder = tiles(editor).nth(4);
    await expect(folder).toHaveAttribute('data-kind', 'folder');
    const openFolder = editor.locator('.tw-bpe-tab-content:visible .tw-bpe-folder-open');
    await longDrag(page, sourceTile(editor, 'operators'), openFolder);
    await longDrag(page, sourceTile(editor, 'control'), folder);
    await expect(openFolder.locator('.tw-bpe-tile')).toHaveCount(2);
    // Reorder Looks before Motion by a long press.
    await longDrag(page, tiles(editor).nth(1), tiles(editor).nth(0), 'left');
    assert.deepEqual(await titles(tiles(editor)),
        ['Costumes', 'Motion', 'Media', 'Separator', 'Folder']);
    await expect(mirror.locator('.tw-palette-layout-separator')).toHaveCount(1);
    await expect(mirror.locator('[class*="scratchCategoryId-tw-layout-folder-"]')).toHaveCount(1);
    await shot(page, '2-arranged');

    await finish(editor);
    const paletteRows = () => page.evaluate(() => (globalThis as any).palette.rows());
    await expect.poll(async () => (await paletteRows()).includes('|')).toBe(true);
    const rows = await paletteRows();
    assert.deepEqual(rows.filter((id: string) => !id.startsWith('tw-layout-folder-')),
        ['looks', 'motion', 'media', 'sound', 'events', '|']);
    assert.ok(rows.at(-1).startsWith('tw-layout-folder-'), 'the folder ends the palette');
    assert.ok((await page.evaluate(() => (globalThis as any).palette.names())).includes('Costumes'));
    await shot(page, '3-palette');

    // The editor opens with the layouts kept.
    editor = await openInPlace(page);
    await expect(tiles(editor)).toHaveCount(5);
    // A second tab, renamed from its menu.
    await editor.getByRole('button', {name: 'Add a palette'}).click();
    await expect(editor.locator('.dv-tab')).toHaveCount(3);
    await editor.locator('.dv-tab').nth(2).click({button: 'right'});
    await page.getByRole('menuitem', {name: 'Edit label'}).click();
    await page.getByRole('textbox', {name: 'Label'}).fill('Story');
    await page.keyboard.press('Enter');
    await expect(editor.locator('.dv-tab').nth(2)).toContainText('Story');
    await expect(tiles(editor)).toHaveCount(0);
    await expect(sourceTile(editor, 'motion').locator('.tw-bpe-badge')).toHaveCount(0);
    // The new palette is the one in use, and an empty one shows every group.
    await expect.poll(() => rowsOf(page)).toEqual(['motion', 'looks', 'media', 'control', 'operators']);
    await shot(page, '4-second-tab');
    await finish(editor);
    // The ▼ menu switches back to the first one.
    await page.getByRole('button', {name: 'Palette menu'}).click();
    await page.getByRole('menuitem', {name: 'Switch the block palette'}).click();
    await expect(page.getByRole('menuitemradio', {name: 'Story'})).toHaveAttribute('aria-checked', 'true');
    await page.getByRole('menuitemradio', {name: 'Palette 2'}).click();
    await expect.poll(() => rowsOf(page)).toEqual(rows);
    assert.deepEqual(errors, []);
});

test('over a vertical palette the parts of the editor are stacked, and an empty palette keeps every group', async () => {
    const {page, errors} = await open(false);
    const editor = await openInPlace(page);
    const box = async (name: string) => (await editor.locator(name).boundingBox())!;
    const [source, layouts] = [await box('.tw-bpe-source'), await box('.tw-bpe-layouts')];
    assert.ok(layouts.y > source.y + source.height - 2, 'one part is under the other');
    // The splitter moves the boundary.
    const splitter = await box('.tw-bpe-splitter >> nth=0');
    await page.mouse.move(splitter.x + splitter.width / 2, splitter.y + splitter.height / 2);
    await page.mouse.down();
    await page.mouse.move(splitter.x + splitter.width / 2, splitter.y + 60, {steps: 4});
    await page.mouse.up();
    assert.ok((await box('.tw-bpe-source')).height > source.height + 40);
    // The palette is a column as well.
    const menu = await box('.tw-palette-mirror__menu');
    assert.ok(menu.height > menu.width * 2);
    await editor.getByRole('button', {name: 'Add a palette'}).click();
    await expect(editor.locator('.dv-tab')).toHaveCount(2);
    await expect.poll(() => rowsOf(page)).toEqual(['motion', 'looks', 'media', 'control', 'operators']);
    await shot(page, '5-vertical');
    // The layout chosen in the editor is that of the palette, which the ▼ menu shows and changes too.
    const horizontal = page.locator('[data-horizontal-block-palette]');
    await expect(horizontal).toHaveCount(0);
    await editor.getByRole('button', {name: 'Horizontal layout'}).click();
    await expect(horizontal).toHaveCount(1);
    await finish(editor);
    await page.getByRole('button', {name: 'Palette menu'}).click();
    await page.getByRole('menuitem', {name: 'Layout', exact: true}).click();
    await expect(page.getByRole('menuitemradio', {name: 'Horizontal layout'})).toHaveAttribute('aria-checked', 'true');
    await page.getByRole('menuitemradio', {name: 'Vertical layout'}).click();
    await expect(horizontal).toHaveCount(0);
    assert.deepEqual(errors, []);
});

test('each group kept open gets its own block list under its icon, spaced so no two lists overlap', async () => {
    const {page, errors} = await open();
    let editor = await openInPlace(page);
    await editor.getByRole('button', {name: 'Add a palette'}).click();
    for (const id of ['motion', 'control', 'looks']) await longDrag(page, sourceTile(editor, id), area(editor));
    for (const index of [0, 1]) {
        await tiles(editor).nth(index).click({button: 'right'});
        await page.getByRole('menuitem', {name: 'Display'}).hover();
        await page.getByRole('menuitemradio', {name: 'Always open'}).click();
    }
    // The palette of the editor has the same lists.
    await expect(editor.locator('svg[data-kept-open-flyout]')).toHaveCount(2);
    await expect(editor.locator('svg[data-kept-open-flyout="motion"]')).toContainText('move');
    await shot(page, '6-kept-open-editor');
    await finish(editor);
    const list = (id: string) => page.locator(`svg[data-kept-open-flyout="${id}"]`);
    await expect(list('motion')).toBeVisible();
    await expect(list('control')).toBeVisible();
    await expect(list('motion')).toContainText('move');
    await expect(list('control')).toContainText('wait');
    await expect(list('looks')).toHaveCount(0);
    const box = async (locator) => (await locator.boundingBox())!;
    const [motionList, controlList] = [await box(list('motion')), await box(list('control'))];
    const [motionIcon, controlIcon, looksIcon] = [await box(page.locator('.scratchCategoryId-motion')),
        await box(page.locator('.scratchCategoryId-control')), await box(page.locator('.scratchCategoryId-looks'))];
    assert.ok(Math.abs(motionList.x - motionIcon.x) < 2 && Math.abs(controlList.x - controlIcon.x) < 2, 'each list is under its icon');
    assert.ok(controlIcon.x >= motionList.x + motionList.width, 'the next icon starts after the list');
    assert.ok(looksIcon.x >= controlList.x + controlList.width, 'the lists never overlap the icons after them');
    await shot(page, '7-kept-open-palette');
    // Another group opens in the palette's own list, over them, and the kept lists stay.
    await page.locator('.scratchCategoryId-looks').click();
    await expect.poll(() => page.evaluate(() => (globalThis as any).palette.flyoutBlocks())).toEqual(['looks_show']);
    await page.keyboard.press('Escape');
    await expect(list('motion')).toBeVisible();
    // Blocks drag out of a kept list into the workspace.
    const block = list('control').locator('.blocklyDraggable').first();
    const from = await box(block);
    await page.mouse.move(from.x + 8, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(700, 500, {steps: 12});
    await page.mouse.up();
    await expect.poll(() => page.evaluate(() => (globalThis as any).palette.host.workspace.getTopBlocks()
        .map((item: any) => item.type))).toContain('control_wait');
    // Back to opening automatically, the lists go away and the icons close up.
    editor = await openInPlace(page);
    for (const index of [0, 1]) {
        await tiles(editor).nth(index).click({button: 'right'});
        await page.getByRole('menuitem', {name: 'Display'}).hover();
        await page.getByRole('menuitemradio', {name: 'Opens and closes automatically'}).click();
    }
    await finish(editor);
    await expect(page.locator('svg[data-kept-open-flyout]')).toHaveCount(0);
    assert.ok((await box(page.locator('.scratchCategoryId-control'))).x < motionList.x + motionList.width);
    assert.deepEqual(errors, []);
});

test('a group placed twice appears twice in the palette, and each opens its blocks', async () => {
    const {page, errors} = await open();
    const editor = await openInPlace(page);
    await editor.getByRole('button', {name: 'Add a palette'}).click();
    for (const id of ['motion', 'looks', 'motion']) await longDrag(page, sourceTile(editor, id), area(editor));
    await tiles(editor).nth(2).click({button: 'right'});
    await page.getByRole('menuitem', {name: 'Edit label…'}).click();
    await page.getByRole('textbox', {name: 'Label'}).fill('Motion again');
    await page.keyboard.press('Enter');
    await finish(editor);
    const rows = () => page.evaluate(() => (globalThis as any).palette.rows());
    await expect.poll(rows).toEqual(['motion', 'looks', 'motion~2']);
    assert.deepEqual(await page.evaluate(() => (globalThis as any).palette.names()), ['Motion', 'Looks', 'Motion again']);
    const blocks = () => page.evaluate(() => (globalThis as any).palette.flyoutBlocks());
    await page.locator('[class~="scratchCategoryId-motion~2"]').click();
    await expect.poll(blocks).toEqual(['motion_movesteps', 'motion_turnright']);
    await shot(page, '8-twice');
    assert.deepEqual(errors, []);
});

test('the default tab holds every source group in order, cannot be removed, and is changed through a duplicate', async () => {
    const {page, errors} = await open();
    let editor = await openInPlace(page);
    const tabs = editor.locator('.dv-tab');
    await expect(tabs).toHaveCount(1);
    await expect(tabs.first()).toContainText('Standard');
    await expect(tabs.first().locator('.dv-default-tab-action')).toBeHidden();
    const order = () => editor.locator('.tw-bpe-tab-content:visible .tw-bpe-tile').evaluateAll(items =>
        items.map(item => item.getAttribute('title')));
    assert.deepEqual(await order(), ['Motion', 'Looks', 'Media', 'Sound', 'Events', 'Control', 'Operators']);
    await expect(sourceTile(editor, 'looks').locator('.tw-bpe-badge')).toHaveText('1');
    // It follows the first panel's order.
    await longDrag(page, sourceTile(editor, 'operators'), sourceTile(editor, 'motion'), 'left');
    assert.deepEqual((await order())[0], 'Operators');
    // Its menu offers no removal, and a duplicate is an ordinary palette.
    await tabs.first().click({button: 'right'});
    await expect(page.getByRole('menuitem', {name: 'Remove'})).toHaveCount(0);
    await page.getByRole('menuitem', {name: 'Duplicate'}).click();
    await expect(tabs).toHaveCount(2);
    await expect(tabs.nth(1)).toContainText('Standard copy');
    assert.deepEqual(await titles(tiles(editor)),
        ['Operators', 'Motion', 'Looks', 'Media', 'Sound', 'Events', 'Control']);
    await tiles(editor).nth(0).click({button: 'right'});
    await page.getByRole('menuitem', {name: 'Remove'}).click();
    await expect(tiles(editor)).toHaveCount(6);
    await tabs.nth(1).click({button: 'right'});
    await expect(page.getByRole('menuitem', {name: 'Remove'})).toHaveCount(1);
    await page.keyboard.press('Escape');
    // The extension set is managed from the heading of the first part.
    await editor.locator('.tw-bpe-source .tw-bpe-panel-title').getByRole('button', {name: 'Manage extension set'}).click();
    assert.equal(await page.evaluate(() => (globalThis as any).palette.libraryOpened()), 1);
    await shot(page, '9-default-tab');
    // The default tab chosen, the palette shows every group in the first panel's order.
    await tabs.first().click();
    await finish(editor);
    await expect.poll(() => page.evaluate(() => (globalThis as any).palette.rows()))
        .toEqual(['operators', 'motion', 'looks', 'media', 'sound', 'events', 'control']);
    // Opened again, the default tab is still first and chosen, and the copy kept its change.
    editor = await openInPlace(page);
    await expect(tabs).toHaveCount(2);
    await tabs.nth(1).click();
    await expect(tiles(editor)).toHaveCount(6);
    assert.deepEqual(errors, []);
});

test('a group kept open in a folder opens its block list, at its saved size, when the folder opens in the palette', async () => {
    const {page, errors} = await open();
    const editor = await openInPlace(page);
    await editor.getByRole('button', {name: 'Add a palette'}).click();
    await longDrag(page, sourceTile(editor, 'control'), area(editor));
    await editor.getByRole('button', {name: 'Add', exact: true}).click();
    await page.getByRole('menuitem', {name: 'Auto-opening folder'}).click();
    const openFolder = editor.locator('.tw-bpe-tab-content:visible .tw-bpe-folder-open');
    for (const id of ['motion', 'looks']) await longDrag(page, sourceTile(editor, id), openFolder);
    await openFolder.locator('.tw-bpe-tile').nth(1).click({button: 'right'});
    await page.getByRole('menuitem', {name: 'Display'}).hover();
    await page.getByRole('menuitemradio', {name: 'Always open'}).click();
    // Sized in the palette of the editor, where the folder opens the same way.
    const mirror = editor.locator('.tw-palette-mirror');
    const mirrored = mirror.locator('svg[data-kept-open-flyout="looks"]');
    const openMirrored = () => mirror.locator('.tw-palette-mirror__menu [class*="scratchCategoryId-tw-layout-folder-"]').click();
    await openMirrored();
    await expect(mirrored).toContainText('show');
    const before = (await mirrored.boundingBox())!;
    await resizeList(page, mirrored, {x: 60, y: -40});
    // The palette is drawn again with the size, which closes the folder.
    await expect(mirrored).toHaveCount(0);
    await openMirrored();
    await expect(mirrored).toBeVisible();
    const size = (await mirrored.boundingBox())!;
    assert.ok(Math.abs(size.width - before.width - 60) < 4, `resized from ${before.width} to ${size.width}`);
    await finish(editor);

    const list = page.locator('svg[data-kept-open-flyout="looks"]');
    await expect(list).toHaveCount(0);
    // Opening the folder opens Looks's list under its entry, at its size; Motion stays closed.
    await page.locator('[class*="scratchCategoryId-tw-layout-folder-"]').first().click();
    const entry = page.locator('[data-palette-group-item="looks"]');
    await expect(entry).toBeVisible();
    await expect(list).toBeVisible();
    await expect(list).toContainText('show');
    await expect(page.locator('svg[data-kept-open-flyout="motion"]')).toHaveCount(0);
    const [box, at, popup, motion] = await Promise.all([list.boundingBox(), entry.boundingBox(),
        page.locator('[data-palette-group-popup]').boundingBox(), page.locator('[data-palette-group-item="motion"]').boundingBox()]);
    assert.ok(Math.abs(box!.x - at!.x) < 2, 'the list is under its entry');
    assert.ok(box!.y >= popup!.y + popup!.height - 1, 'the list starts under the child palette');
    assert.ok(Math.abs(box!.width - Math.round(size.width)) < 3, `width ${box!.width} for ${size.width}`);
    assert.ok(motion!.x + motion!.width <= box!.x + 1 || motion!.x >= box!.x + box!.width, 'no other entry is under the list');
    await shot(page, '12-folder-kept-open');
    // Its list is shorter than its blocks, so it scrolls, with its scrollbar at its own right edge.
    const bar = (await page.evaluate(() => [...document.querySelectorAll('.blocklyFlyoutScrollbar')]
        .map(item => item.getBoundingClientRect()).filter(rect => rect.width).map(rect => rect.right)));
    assert.ok(bar.some(right => Math.abs(right - (box!.x + box!.width)) < 4), `scrollbar ends at ${bar}, list at ${box!.x + box!.width}`);
    // A block drags out of it, and the folder stays open.
    const block = list.locator('.blocklyDraggable').first();
    const from = (await block.boundingBox())!;
    await page.mouse.move(from.x + 8, from.y + 8);
    await page.mouse.down();
    await page.mouse.move(700, 500, {steps: 12});
    await page.mouse.up();
    await expect.poll(() => page.evaluate(() => (globalThis as any).palette.host.workspace.getTopBlocks()
        .map((item: any) => item.type))).toContain('looks_show');
    await expect(entry).toBeVisible();
    // Closing the folder closes the list.
    await page.keyboard.press('Escape');
    await expect(list).toHaveCount(0);
    assert.deepEqual(errors, []);
});

test('a folder goes into a folder, opens inside it in the grid, and in the palettes opens from it', async () => {
    const {page, errors} = await open();
    // Both folders and the open folder's panel must fit in the palettes pane at once.
    await page.setViewportSize({width: 1200, height: 1000});
    const editor = await openInPlace(page);
    await editor.getByRole('button', {name: 'Add a palette'}).click();
    for (const _ of [0, 1]) {
        await editor.getByRole('button', {name: 'Add', exact: true}).click();
        await page.getByRole('menuitem', {name: 'Auto-opening folder'}).click();
    }
    await expect(tiles(editor)).toHaveCount(2);
    const [outerKey, innerKey] = await tiles(editor).evaluateAll(items => items.map(item => (item as HTMLElement).dataset.key!));
    const panel = (key: string) => editor.locator(`.tw-bpe-tab-content:visible .tw-bpe-folder-open[data-folder-key="${key}"]`);
    // The second folder goes into the first, and its panel opens inside the first's.
    await longDrag(page, tiles(editor).nth(1), tiles(editor).nth(0));
    await expect(tiles(editor)).toHaveCount(1);
    await expect(panel(outerKey).locator(`.tw-bpe-tile[data-key="${innerKey}"]`)).toBeVisible();
    await expect(panel(outerKey).locator(`.tw-bpe-folder-open[data-folder-key="${innerKey}"]`)).toBeVisible();
    await longDrag(page, sourceTile(editor, 'motion'), panel(outerKey).locator(':scope > .tw-bpe-grid > .tw-bpe-tile').first(), 'left');
    await longDrag(page, sourceTile(editor, 'looks'), panel(innerKey));
    await longDrag(page, sourceTile(editor, 'control'), tiles(editor).nth(0), 'right');
    assert.deepEqual(await panel(outerKey).locator(':scope > .tw-bpe-grid > .tw-bpe-tile').evaluateAll(items =>
        items.map(item => item.getAttribute('title'))), ['Motion', 'Folder']);
    assert.deepEqual(await panel(innerKey).locator('.tw-bpe-tile').evaluateAll(items => items.map(item => item.getAttribute('title'))),
        ['Looks']);
    // The outer folder cannot go into the inner one.
    await longDrag(page, tiles(editor).nth(0), panel(innerKey).locator('.tw-bpe-tile').first());
    await expect(panel(outerKey).locator(`.tw-bpe-tile[data-key="${innerKey}"]`)).toBeVisible();
    await expect(tiles(editor)).toHaveCount(2);

    await expect(tiles(editor).nth(0).locator('.tw-bpe-folder-icon > .tw-bpe-folder-icon')).toHaveCount(1);

    // The outer folder opens a child palette with Motion and the inner folder, which opens Looks: in the palette of the
    // editor, and in the one of the code.
    const openNested = async (menu: Locator) => {
        await menu.locator(`[class~="scratchCategoryId-tw-layout-folder-${outerKey}"]`).click();
        const outerPopup = page.locator(`[data-palette-group-popup="tw-layout-folder-${outerKey}"]`);
        await expect(outerPopup).toBeVisible();
        assert.deepEqual(await outerPopup.locator(':scope > [data-palette-group-item]').evaluateAll(items =>
            items.map(item => item.getAttribute('data-palette-group-item'))), ['motion', `tw-layout-folder-${innerKey}`]);
        await outerPopup.locator(`[data-palette-group-item="tw-layout-folder-${innerKey}"]`).click();
        const innerPopup = page.locator(`[data-palette-group-popup="tw-layout-folder-${innerKey}"]`);
        await expect(innerPopup).toBeVisible();
        await innerPopup.locator('[data-palette-group-item="looks"]').click();
    };
    await openNested(editor.locator('.tw-palette-mirror__menu'));
    await expect(editor.locator('.tw-palette-mirror__list')).toContainText('show');
    await shot(page, '13-nested-folders');
    await finish(editor);
    await openNested(page.locator('.blocklyToolboxDiv'));
    await expect.poll(() => page.evaluate(() => (globalThis as any).palette.flyoutBlocks())).toEqual(['looks_show']);
    await shot(page, '14-nested-folders-palette');
    assert.deepEqual(errors, []);
});

test('a narrow horizontal palette stays where it is scrolled, and a folder opened at its end stays in its reach', async () => {
    const {page, errors} = await open();
    const editor = await openInPlace(page);
    await editor.getByRole('button', {name: 'Add a palette'}).click();
    for (const id of ['motion', 'control', 'looks', 'operators']) await longDrag(page, sourceTile(editor, id), area(editor));
    await editor.getByRole('button', {name: 'Add', exact: true}).click();
    await page.getByRole('menuitem', {name: 'Auto-opening folder'}).click();
    const openFolder = editor.locator('.tw-bpe-tab-content:visible .tw-bpe-folder-open');
    await longDrag(page, sourceTile(editor, 'sound'), openFolder);
    await openFolder.locator('.tw-bpe-tile').first().click({button: 'right'});
    await page.getByRole('menuitem', {name: 'Display'}).hover();
    await page.getByRole('menuitemradio', {name: 'Always open'}).click();
    await tiles(editor).first().click({button: 'right'});
    await page.getByRole('menuitem', {name: 'Display'}).hover();
    await page.getByRole('menuitemradio', {name: 'Always open'}).click();
    await finish(editor);
    await page.setViewportSize({width: 380, height: 860});
    // The palette is drawn again for its new width; wait for that before scrolling it and opening the folder.
    await expect.poll(() => page.evaluate(() => document.querySelector<HTMLElement>('.injectionDiv')!.offsetWidth)).toBeLessThanOrEqual(380);
    await page.waitForTimeout(500);
    await expect(page.locator('svg[data-kept-open-flyout="motion"]')).toBeVisible();

    // Scrolled to its end, the palette stays there: laying out the kept-open list under Motion does not narrow it.
    const end = await page.evaluate(() => {
        const toolbox = document.querySelector<HTMLElement>('.blocklyToolboxDiv')!;
        toolbox.scrollLeft = toolbox.scrollWidth;
        return toolbox.scrollLeft;
    });
    assert.ok(end > 0, `the palette is wider than its place: ${await page.evaluate(() => {
        const toolbox = document.querySelector<HTMLElement>('.blocklyToolboxDiv')!;
        return [toolbox.scrollWidth, toolbox.clientWidth, innerWidth].join(' ');
    })}`);
    await page.waitForTimeout(500);
    assert.equal(await page.evaluate(() => document.querySelector<HTMLElement>('.blocklyToolboxDiv')!.scrollLeft), end);

    // The folder at its end opens a child palette widened by Sound's list, and both stay within the palette.
    await page.locator('[class*="scratchCategoryId-tw-layout-folder-"]').first().click();
    await expect(page.locator('[data-palette-group-popup]'), 'the folder opens its child palette').toBeVisible();
    const list = page.locator('svg[data-kept-open-flyout="sound"]');
    await expect(list).toBeVisible();
    const [toolbox, popup, box] = await Promise.all([page.locator('.blocklyToolboxDiv').boundingBox(),
        page.locator('[data-palette-group-popup]').boundingBox(), list.boundingBox()]);
    const right = toolbox!.x + toolbox!.width;
    assert.ok(popup!.x + popup!.width <= right + 1, `child palette ends at ${popup!.x + popup!.width}, palette at ${right}`);
    assert.ok(box!.x + box!.width <= right + 1, `Sound's list ends at ${box!.x + box!.width}, palette at ${right}`);
    assert.ok(Math.abs(box!.x - (await page.locator('[data-palette-group-item="sound"]').boundingBox())!.x) < 2,
        'the list is still under its entry');
    await shot(page, '15-narrow-horizontal');
    assert.deepEqual(errors, []);
});

test('in a narrow vertical layout, a folder at the palette\'s bottom stays in reach', async () => {
    const {page, errors} = await open(false);
    await page.setViewportSize({width: 820, height: 860});
    const editor = await openInPlace(page);
    await editor.getByRole('button', {name: 'Add a palette'}).click();
    for (const id of ['motion', 'control']) await longDrag(page, sourceTile(editor, id), area(editor));
    await editor.getByRole('button', {name: 'Add', exact: true}).click();
    await page.getByRole('menuitem', {name: 'Auto-opening folder'}).click();
    const openFolder = editor.locator('.tw-bpe-tab-content:visible .tw-bpe-folder-open');
    for (const id of ['looks', 'operators', 'sound']) await longDrag(page, sourceTile(editor, id), openFolder);
    await finish(editor);

    // As a host's extension button does, cover the container below the palette, just under the folder.
    const folder = page.locator('[class*="scratchCategoryId-tw-layout-folder-"]').first();
    const bottom = await folder.evaluate(element => {
        const toolbox = document.querySelector<HTMLElement>('.blocklyToolboxDiv')!;
        // Room for the child palette above the folder, not below it.
        const height = element.getBoundingClientRect().bottom + 40 - toolbox.getBoundingClientRect().top;
        toolbox.style.height = `${height}px`;
        return toolbox.getBoundingClientRect().bottom;
    });
    await folder.click();
    const popup = page.locator('[data-palette-group-popup]');
    await expect(popup).toBeVisible();
    const opened = (await popup.boundingBox())!;
    assert.ok(opened.y + opened.height <= bottom + 1, `child palette ends at ${opened.y + opened.height}, palette at ${bottom}`);
    await shot(page, '17-vertical-folder-bottom');
    assert.deepEqual(errors, []);
});

test('in the dialog, the preview\'s 📌 is the item\'s display, and a window\'s size is kept per tab and group', async () => {
    const {page, errors} = await open();
    let editor = await openDialog(page);
    await editor.getByRole('button', {name: 'Add a palette'}).click();
    for (const id of ['motion', 'looks', 'control']) await longDrag(page, sourceTile(editor, id), area(editor));
    const preview = editor.locator('.tw-bpe-preview-palette');
    const keys = await preview.locator('.tw-bpe-preview-auto').evaluateAll(items => items.map(item => (item as HTMLElement).dataset.key!));
    assert.equal(keys.length, 3);
    const dropdown = (key: string) => preview.locator(`.tw-bpe-preview-auto[data-key="${key}"] .tw-bpe-preview-window`);
    const kept = (key: string) => preview.locator(`.tw-bpe-preview-kept[data-key="${key}"] .tw-bpe-preview-window`);
    // A click opens a group's window with its blocks; opening another closes it.
    await preview.locator(`.tw-bpe-preview-auto[data-key="${keys[0]}"] .tw-bpe-preview-button`).click();
    await expect(dropdown(keys[0])).toContainText('move');
    await preview.locator(`.tw-bpe-preview-auto[data-key="${keys[1]}"] .tw-bpe-preview-button`).click();
    await expect(dropdown(keys[0])).toHaveCount(0);
    // Its 📌 makes the group always open, as the grid's Display menu shows.
    await dropdown(keys[1]).getByRole('button', {name: 'Keep this window open'}).click();
    await expect(tiles(editor).nth(1)).toHaveAttribute('data-mode', 'open');
    await expect(kept(keys[1])).toHaveAttribute('data-pinned', 'true');
    await expect(kept(keys[1])).toContainText('show');
    // And the grid's Display menu sets the 📌.
    await tiles(editor).nth(0).click({button: 'right'});
    await page.getByRole('menuitem', {name: 'Display'}).hover();
    await page.getByRole('menuitemradio', {name: 'Always open'}).click();
    await expect(kept(keys[0]).getByRole('button', {name: 'Let this window close'})).toHaveAttribute('aria-pressed', 'true');
    await kept(keys[1]).getByRole('button', {name: 'Let this window close'}).click();
    await expect(tiles(editor).nth(1)).toHaveAttribute('data-mode', 'auto');
    await expect(kept(keys[1])).toHaveCount(0);
    // A window's bottom-right corner resizes it.
    const before = (await kept(keys[0]).boundingBox())!;
    const handle = (await kept(keys[0]).locator('.tw-bpe-window-resize').boundingBox())!;
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle.x + 90, handle.y + 60, {steps: 6});
    await page.mouse.up();
    const after = (await kept(keys[0]).boundingBox())!;
    assert.ok(Math.abs(after.width - (before.width + 90 - handle.width / 2)) < 4, `width ${before.width} → ${after.width}`);
    assert.ok(after.height > before.height + 40);
    await shot(page, '10-preview-windows');
    // The default tab offers no 📌, since its display cannot be changed.
    await editor.locator('.dv-tab').first().click();
    await preview.locator('.tw-bpe-preview-auto .tw-bpe-preview-button').first().click();
    await expect(preview.locator('.tw-bpe-preview-window')).toHaveCount(1);
    await expect(preview.locator('.tw-bpe-window-pin')).toHaveCount(0);

    await editor.locator('.dv-tab').nth(1).click();
    await editor.getByRole('button', {name: 'Save and close'}).click();
    // Opened again, the tab's window is still pinned and sized.
    editor = await openDialog(page);
    await expect(kept(keys[0])).toHaveAttribute('data-pinned', 'true');
    assert.ok(Math.abs((await kept(keys[0]).boundingBox())!.width - after.width) < 3);
    assert.deepEqual(errors, []);
});

test('in the preview of the dialog, a folder and each group in it open, pin and resize, and saving keeps them', async () => {
    const {page, errors} = await open();
    let editor = await openDialog(page);
    await editor.getByRole('button', {name: 'Add a palette'}).click();
    await editor.getByRole('button', {name: 'Add', exact: true}).click();
    await page.getByRole('menuitem', {name: 'Auto-opening folder'}).click();
    const openFolder = editor.locator('.tw-bpe-tab-content:visible .tw-bpe-folder-open');
    await longDrag(page, sourceTile(editor, 'motion'), openFolder);
    await longDrag(page, sourceTile(editor, 'looks'), openFolder);
    const members = openFolder.locator('.tw-bpe-tile');
    await expect(members).toHaveCount(2);
    const preview = editor.locator('.tw-bpe-preview-palette');
    const folderKey = await preview.locator('.tw-bpe-preview-auto').first().getAttribute('data-key');
    const folderWindow = preview.locator(`[data-key="${folderKey}"] > .tw-bpe-preview-window`);
    const member = (name: string) => folderWindow.locator('.tw-bpe-preview-auto, .tw-bpe-preview-kept')
        .filter({has: page.locator(`.tw-bpe-preview-item[title="${name}"]`)});
    // The folder opens its window; a group in it opens its own, and the folder stays open.
    await preview.locator(`[data-key="${folderKey}"] > .tw-bpe-preview-button`).click();
    await expect(folderWindow).toBeVisible();
    await member('Motion').locator('.tw-bpe-preview-button').click();
    await expect(member('Motion').locator('.tw-bpe-preview-window')).toContainText('move');
    await expect(folderWindow).toBeVisible();
    // Opening the other group closes the first, still inside the open folder.
    await member('Looks').locator('.tw-bpe-preview-button').click();
    await expect(member('Motion').locator('.tw-bpe-preview-window')).toHaveCount(0);
    await expect(member('Looks').locator('.tw-bpe-preview-window')).toContainText('show');
    // The group's 📌 is its display in the folder, as the grid shows.
    await member('Looks').locator('.tw-bpe-preview-window').getByRole('button', {name: 'Keep this window open'}).click();
    await expect(members.nth(1)).toHaveAttribute('data-mode', 'open');
    await expect(member('Looks').locator('.tw-bpe-preview-window')).toHaveAttribute('data-pinned', 'true');
    // Resized.
    const looksWindow = member('Looks').locator('.tw-bpe-preview-window');
    const handle = (await looksWindow.locator('.tw-bpe-window-resize').boundingBox())!;
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle.x + 70, handle.y + 30, {steps: 5});
    await page.mouse.up();
    const width = (await looksWindow.boundingBox())!.width;
    // The folder's 📌 keeps it open too.
    await folderWindow.getByRole('button', {name: 'Keep this window open'}).click();
    await expect(editor.locator('.tw-bpe-tab-content:visible .tw-bpe-layout > .tw-bpe-grid > .tw-bpe-tile').first())
        .toHaveAttribute('data-mode', 'open');
    await shot(page, '11-folder-windows');

    await editor.getByRole('button', {name: 'Save and close'}).click();
    await expect(editor).toHaveCount(0);
    // Opened again, the folder is open with its group pinned at its size.
    editor = await openDialog(page);
    const openInPlace = preview.locator(`.tw-bpe-preview-open[data-key="${folderKey}"]`);
    await expect(openInPlace).toHaveAttribute('data-pinned', 'true');
    const kept = openInPlace.locator('.tw-bpe-preview-kept .tw-bpe-preview-window');
    await expect(kept).toHaveAttribute('data-pinned', 'true');
    assert.ok(Math.abs((await kept.boundingBox())!.width - width) < 3);
    // Folded again from its 📌, the folder opens by itself and its group stays pinned inside.
    await openInPlace.locator(':scope > .tw-bpe-window-pin').click();
    await preview.locator(`[data-key="${folderKey}"] > .tw-bpe-preview-button`).click();
    await expect(member('Looks').locator('.tw-bpe-preview-window')).toHaveAttribute('data-pinned', 'true');
    assert.deepEqual(errors, []);
});

test('in the preview of the dialog, a folder in a folder opens from it, and its icon shows what is in it', async () => {
    const {page, errors} = await open();
    // Both folders and the open folder's panel must fit in the palettes pane at once, under the dialog frame's header.
    await page.setViewportSize({width: 1200, height: 1000});
    const editor = await openDialog(page);
    await editor.getByRole('button', {name: 'Maximize'}).click();
    await expect(editor).toHaveAttribute('data-size', 'full');
    await expect(editor.getByRole('button', {name: 'Restore'})).toHaveAttribute('aria-pressed', 'true');
    await editor.getByRole('button', {name: 'Add a palette'}).click();
    for (const _ of [0, 1]) {
        await editor.getByRole('button', {name: 'Add', exact: true}).click();
        await page.getByRole('menuitem', {name: 'Auto-opening folder'}).click();
    }
    await expect(tiles(editor)).toHaveCount(2);
    const [outerKey, innerKey] = await tiles(editor).evaluateAll(items => items.map(item => (item as HTMLElement).dataset.key!));
    const panel = (key: string) => editor.locator(`.tw-bpe-tab-content:visible .tw-bpe-folder-open[data-folder-key="${key}"]`);
    // The second folder goes into the first, and its panel opens inside the first's.
    await longDrag(page, tiles(editor).nth(1), tiles(editor).nth(0));
    await expect(tiles(editor)).toHaveCount(1);
    await expect(panel(outerKey).locator(`.tw-bpe-tile[data-key="${innerKey}"]`)).toBeVisible();
    await expect(panel(outerKey).locator(`.tw-bpe-folder-open[data-folder-key="${innerKey}"]`)).toBeVisible();
    await longDrag(page, sourceTile(editor, 'motion'), panel(outerKey).locator(':scope > .tw-bpe-grid > .tw-bpe-tile').first(), 'left');
    await longDrag(page, sourceTile(editor, 'looks'), panel(innerKey));
    await longDrag(page, sourceTile(editor, 'control'), tiles(editor).nth(0), 'right');

    // The preview opens the inner folder's window from the outer's, and Looks's from that.
    const preview = editor.locator('.tw-bpe-preview-palette');
    const button = (key: string) => preview.locator(`.tw-bpe-preview-auto[data-key="${key}"] > .tw-bpe-preview-button`);
    // The folders' icons show what is in them: Motion, then the inner folder's own icon with Looks in it.
    const icon = button(outerKey).locator(':scope .tw-bpe-folder-icon').first();
    await expect(icon.locator(':scope > .tw-bpe-folder-cell')).toHaveCount(1);
    expect(await icon.locator(':scope > .tw-bpe-folder-cell').evaluate(cell => getComputedStyle(cell).backgroundColor))
        .toBe('rgb(76, 151, 255)');
    await expect(icon.locator(':scope > .tw-bpe-folder-icon[data-depth="1"] > .tw-bpe-folder-cell')).toHaveCount(1);
    await expect(tiles(editor).nth(0).locator('.tw-bpe-folder-icon > .tw-bpe-folder-icon')).toHaveCount(1);
    await button(outerKey).click();
    await button(innerKey).click();
    const innerWindow = preview.locator(`.tw-bpe-preview-auto[data-key="${innerKey}"] > .tw-bpe-preview-window`);
    await expect(innerWindow).toBeVisible();
    await innerWindow.locator('.tw-bpe-preview-button').click();
    await expect(innerWindow.locator('.tw-bpe-preview-window')).toContainText('show');
    await expect(preview.locator(`.tw-bpe-preview-auto[data-key="${outerKey}"] > .tw-bpe-preview-window`)).toBeVisible();
    await shot(page, '13-nested-folders-dialog');
    // Cancel applies nothing.
    await editor.getByRole('button', {name: 'Cancel'}).click();
    await expect(editor).toHaveCount(0);
    assert.equal(await page.evaluate(() => (globalThis as any).palette.applied), undefined);
    assert.deepEqual(errors, []);
});

test('in a narrow dialog for a vertical palette, a window of the preview stays in reach', async () => {
    const {page, errors} = await open(false);
    await page.setViewportSize({width: 820, height: 860});
    const editor = await openDialog(page, false);
    await editor.getByRole('button', {name: 'Add a palette'}).click();
    for (const id of ['motion', 'control']) await longDrag(page, sourceTile(editor, id), area(editor));
    await editor.getByRole('button', {name: 'Add', exact: true}).click();
    await page.getByRole('menuitem', {name: 'Auto-opening folder'}).click();
    const openFolder = editor.locator('.tw-bpe-tab-content:visible .tw-bpe-folder-open');
    for (const id of ['looks', 'operators', 'sound']) await longDrag(page, sourceTile(editor, id), openFolder);

    // Motion's window opens beside its icon; past the preview's right edge it moves left, with its 📌 in reach.
    const preview = editor.locator('.tw-bpe-preview-palette');
    const canvas = editor.locator('.tw-bpe-preview-canvas');
    await preview.locator('.tw-bpe-preview-auto[data-key] > .tw-bpe-preview-button').first().click();
    const window = preview.locator('.tw-bpe-preview-auto .tw-bpe-preview-window').first();
    await expect(window).toContainText('move');
    const visibleRight = await canvas.evaluate(element => element.getBoundingClientRect().left + element.clientLeft + element.clientWidth);
    const box = (await window.boundingBox())!;
    assert.ok(box.x + box.width <= visibleRight + 1, `window ends at ${box.x + box.width}, preview at ${visibleRight}`);
    assert.ok(await canvas.evaluate(element => element.scrollWidth <= element.clientWidth), 'the preview does not scroll sideways');
    const pin = (await window.getByRole('button', {name: 'Keep this window open'}).boundingBox())!;
    assert.ok(pin.x + pin.width <= visibleRight + 1, 'its 📌 is in view');
    await shot(page, '16-narrow-vertical-preview');
    assert.deepEqual(errors, []);
});
