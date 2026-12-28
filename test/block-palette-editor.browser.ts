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

test('the button that adds a palette has the color of the tabs beside it, not of the editor', async () => {
    const {page, errors} = await open();
    await page.evaluate(() => { document.body.style.setProperty('--text-primary', '#eee'); });
    const editor = await openInPlace(page);
    const colorOf = (item: Locator) => item.evaluate(element => getComputedStyle(element).color);
    assert.equal(await colorOf(editor.locator('.tw-bpe-panel-title').first()), 'rgb(238, 238, 238)');
    assert.equal(await colorOf(editor.getByRole('button', {name: 'Add a palette'})), await colorOf(editor.locator('.dv-active-tab')));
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

for (const horizontal of [true, false]) {
    test(`each group opens in a window of its own in a ${horizontal ? 'horizontal' : 'vertical'} palette, which its pin keeps open`, async () => {
        const {page, errors} = await open(horizontal);
        const editor = await openInPlace(page);
        const mirror = editor.locator('.tw-palette-mirror');
        const icon = (id: string) => mirror.locator(`.tw-palette-mirror__menu .scratchCategoryId-${id}`);
        const window = mirror.locator('.tw-palette-mirror__list');
        const kept = (id: string) => mirror.locator(`svg[data-kept-open-flyout="${id}"]`);
        const pin = mirror.getByRole('button', {name: 'Keep this window open'});
        const unpin = mirror.getByRole('button', {name: 'Let this window close'});
        const box = async (locator: Locator) => (await locator.boundingBox())!;
        // No window is open until its group is pressed. The locked palette has no pin.
        await expect(icon('motion')).toBeVisible();
        await expect(window).toBeHidden();
        await icon('motion').click();
        await expect(window).toContainText('move');
        await expect(pin).toHaveCount(0);
        await editor.locator('.tw-bpe-preview .tw-bpe-panel-title').click({position: {x: 4, y: 4}});
        await expect(window).toBeHidden();

        await editor.getByRole('button', {name: 'Add a palette'}).click();
        for (const id of ['looks', 'control', 'operators']) await longDrag(page, sourceTile(editor, id), area(editor));
        await icon('looks').click();
        await expect(window).toContainText('show');
        const [anchor, opened, all] = [await box(icon('looks')), await box(window), await box(mirror)];
        if (horizontal) assert.ok(opened.y >= anchor.y + anchor.height - 2, 'under its icon');
        else assert.ok(opened.x >= anchor.x + anchor.width - 2, 'beside its icon');
        assert.ok(opened.width < all.width * 0.8, 'a window, not the whole panel');

        // Two are kept open, without overlapping, while a third opens and closes.
        await pin.click();
        await expect(kept('looks')).toContainText('show');
        await expect(tiles(editor).first()).toHaveAttribute('data-mode', 'open');
        await icon('control').click();
        await pin.click();
        await expect(kept('control')).toBeVisible();
        await expect(unpin).toHaveCount(2);
        const [first, second] = [await box(kept('looks')), await box(kept('control'))];
        if (horizontal) assert.ok(second.x >= first.x + first.width, 'one after the other');
        else assert.ok(second.y >= first.y + first.height, 'one under the other');
        await shot(page, `18-windows-${horizontal ? 'horizontal' : 'vertical'}`);
        await icon('operators').click();
        await expect(window).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(window).toBeHidden();
        await expect(kept('looks')).toBeVisible();

        // Its corner resizes it.
        await resizeList(page, kept('looks'), {x: 30, y: 20});
        // The window is drawn again at its new size, so for a moment there may be none to measure.
        await expect.poll(async () => {
            const resized = await kept('looks').boundingBox();
            return resized && [resized.width - first.width, resized.height - first.height].map(Math.round);
        }).toEqual([30, 20]);

        // Taking the pin out folds it, which one undo takes back.
        await unpin.first().click();
        await expect(kept('looks')).toHaveCount(0);
        await editor.getByRole('button', {name: 'Undo the last change'}).click();
        await expect(kept('looks')).toBeVisible();
        assert.deepEqual(errors, []);
        await page.close();
    });
}

test('a low panel has the groups\' windows as well', async () => {
    const {page, errors} = await open(false);
    await page.evaluate(() => (globalThis as any).palette.mount(260));
    const mirror = page.locator('#palette-panel .tw-palette-mirror');
    const window = mirror.locator('.tw-palette-mirror__list');
    // The parts for editing leave no room for a window here, so it is used with them put away.
    await page.locator('#palette-panel').getByRole('switch', {name: 'Edit'}).click();
    await expect(window).toBeHidden();
    await mirror.locator('.scratchCategoryId-looks').click();
    await expect(window).toBeVisible();
    await expect(window).toContainText('show');
    assert.ok((await window.boundingBox())!.height > 100, 'tall enough for blocks');
    await shot(page, '19-low-panel');
    assert.deepEqual(errors, []);
    await page.close();
});

test('in another browser window each group has a window of its own, which its pin keeps open', async () => {
    const {page, errors} = await open(false);
    const editor = await openInPlace(page);
    await editor.getByRole('button', {name: 'Add a palette'}).click();
    for (const id of ['looks', 'control', 'operators']) await longDrag(page, sourceTile(editor, id), area(editor));
    await finish(editor);
    const [other] = await Promise.all([page.waitForEvent('popup'),
        page.evaluate(() => (globalThis as any).palette.mount(700, window.open('', '', 'width=640,height=760')))]);
    other.on('pageerror', error => errors.push(error.message));
    const palette = other.locator('.tw-detached-palette');
    const icon = (id: string) => palette.locator(`button[data-category-id="${id}"]`);
    const windows = palette.locator('[data-category-window]');
    await expect(icon('looks')).toBeVisible();
    await expect(windows).toHaveCount(0);
    await icon('looks').click();
    await expect(windows).toHaveCount(1);
    await expect(windows.first().getByText('Looks', {exact: true})).toHaveCount(1);
    await windows.first().getByRole('button', {name: 'Keep this window open'}).click();
    await expect(windows.first().getByRole('button', {name: 'Let this window close'})).toBeVisible();
    await icon('control').click();
    await expect(windows).toHaveCount(2);
    await icon('operators').click();
    assert.deepEqual(await windows.evaluateAll(all => all.map(item => item.getAttribute('data-category-window'))), ['looks', 'operators']);
    await shot(other, '20-another-window');
    // A press on a block puts it in the code.
    await windows.first().locator('button[data-item]').first().click();
    await expect.poll(() => page.evaluate(() => (globalThis as any).palette.host.workspace.getTopBlocks()
        .map((item: any) => item.type))).toEqual(['looks_show']);
    // Its corner resizes it, and the size is kept.
    const before = (await windows.first().boundingBox())!;
    await other.mouse.move(before.x + before.width - 4, before.y + before.height - 4);
    await other.mouse.down();
    await other.mouse.move(before.x + before.width + 36, before.y + before.height + 26, {steps: 4});
    await other.mouse.up();
    await icon('operators').click();
    await expect(windows).toHaveCount(1);
    await expect.poll(async () => Math.round((await windows.first().boundingBox())!.width - before.width)).toBe(40);
    await windows.first().getByRole('button', {name: 'Let this window close'}).click();
    await expect(windows).toHaveCount(0);
    assert.deepEqual(errors, []);
    await page.close();
});

test('the layout buttons turn the whole editor, in a narrow panel as well', async () => {
    for (const width of [700, 360]) {
        const {page, errors} = await open(false);
        await page.evaluate(width => (globalThis as any).palette.mount(700, undefined, width), width);
        const panel = page.locator('#palette-panel');
        // All at once: the panel scrolls a frame after a layout button, which must not come between two of them.
        const parts = () => panel.evaluate(panel => ['source', 'layouts', 'preview'].map(name => {
            const {x, y, width, height} = panel.querySelector(`.tw-bpe-${name}`)!.getBoundingClientRect();
            return {x, y, width, height};
        }));
        const menu = async () => (await panel.locator('.tw-palette-mirror__menu').boundingBox())!;
        const stacked = async () => {
            const [source, layouts, preview] = await parts();
            assert.ok(layouts.y >= source.y + source.height - 1 && preview.y >= layouts.y + layouts.height - 1, 'one under the other');
            const {width, height} = await menu();
            assert.ok(height > width, 'the palette is a column');
        };
        await stacked();
        await panel.getByRole('button', {name: 'Horizontal layout'}).click();
        const [source, layouts, preview] = await parts();
        assert.ok(layouts.x >= source.x + source.width - 1 && preview.x >= layouts.x + layouts.width - 1, 'side by side');
        assert.ok([source, layouts, preview].every(part => part.width >= 200), 'each part is wide enough to use');
        // The part with the buttons stays in view.
        const frame = (await panel.boundingBox())!;
        await expect.poll(async () => (await parts())[2].x + (await parts())[2].width).toBeLessThanOrEqual(frame.x + frame.width + 1);
        const row = await menu();
        assert.ok(row.width > row.height, 'the palette is a row');
        await shot(page, `21-side-by-side-${width}`);
        // The button stays in reach, scrolled to if needed, and turns all of it back.
        await panel.getByRole('button', {name: 'Vertical layout'}).click();
        await stacked();
        assert.deepEqual(errors, []);
        await page.close();
    }
});
