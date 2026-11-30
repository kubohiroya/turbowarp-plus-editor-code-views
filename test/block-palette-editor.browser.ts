// The block palette editor in the minimal editor runtime: opened from the palette's ▼ button, groups dragged from the
// source onto palette tabs, folders, separators and display modes, and the palette drawn from the chosen tab.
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
    const a = (await from.boundingBox())!;
    const b = (await to.boundingBox())!;
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(400);
    const x = where === 'left' ? b.x + 4 : where === 'right' ? b.x + b.width - 4 : b.x + b.width / 2;
    await page.mouse.move(x, b.y + b.height / 2, {steps: 8});
    await page.mouse.up();
};
const editorOf = (page: Page) => page.locator('dialog.tw-block-palette-editor-dialog');
const sourceTile = (page: Page, id: string) => editorOf(page).locator(`.tw-bpe-source-tile[data-group-id="${id}"]`);
const tiles = (page: Page) => editorOf(page).locator('.tw-bpe-tab-content:visible .tw-bpe-layout > .tw-bpe-grid > .tw-bpe-tile');
const area = (page: Page) => editorOf(page).locator('.tw-bpe-tab-content:visible .tw-bpe-layout');

test('the ▼ button opens the editor; groups dragged onto a tab become the palette', async () => {
    const {page, errors} = await open();
    await page.getByRole('button', {name: 'Open the block palette editor'}).click();
    const editor = editorOf(page);
    await expect(editor).toBeVisible();
    assert.deepEqual(await editor.locator('.tw-bpe-source-tile').evaluateAll(items => items.map(item => (item as HTMLElement).dataset.groupId)),
        ['motion', 'looks', 'media', 'sound', 'events', 'control', 'operators']);
    await shot(page, '1-opened');

    // A click on a source group shows what is in it.
    await sourceTile(page, 'motion').click();
    await expect(editor.locator('.tw-bpe-popover')).toContainText('move');
    await page.keyboard.press('Escape');
    await expect(editor.locator('.tw-bpe-popover')).toHaveCount(0);
    await expect(editor).toBeVisible();

    await editor.getByRole('button', {name: 'Add a palette'}).click();
    await expect(editor.locator('.dv-tab')).toHaveCount(2);
    await longDrag(page, sourceTile(page, 'looks'), area(page));
    await longDrag(page, sourceTile(page, 'motion'), tiles(page).first(), 'left');
    await longDrag(page, sourceTile(page, 'media'), area(page));
    assert.deepEqual(await tiles(page).evaluateAll(items => items.map(item => item.getAttribute('title'))), ['Motion', 'Looks', 'Media']);
    await expect(sourceTile(page, 'motion').locator('.tw-bpe-badge')).toHaveText('1');
    await longDrag(page, sourceTile(page, 'motion'), area(page));
    await expect(sourceTile(page, 'motion').locator('.tw-bpe-badge')).toHaveText('2');
    // Both references are drawn: the preview shows two Motion icons and fades neither.
    await expect(editor.locator('.tw-bpe-preview-palette .tw-bpe-preview-item[title="Motion"]')).toHaveCount(2);
    await expect(editor.locator('.tw-bpe-preview-palette [data-omitted]')).toHaveCount(0);

    // Remove the second Motion from its menu.
    await tiles(page).nth(3).click({button: 'right'});
    await editor.getByRole('menuitem', {name: 'Remove'}).click();
    await expect(sourceTile(page, 'motion').locator('.tw-bpe-badge')).toHaveText('1');

    // Media opens in place.
    await tiles(page).nth(2).click({button: 'right'});
    await editor.getByRole('menuitem', {name: 'Display'}).hover();
    await editor.getByRole('menuitemradio', {name: 'Always open'}).click();
    await expect(tiles(page).nth(2)).toHaveAttribute('data-mode', 'open');

    // Label Looks.
    await tiles(page).nth(1).click({button: 'right'});
    await editor.getByRole('menuitem', {name: 'Edit label…'}).click();
    await editor.getByRole('textbox', {name: 'Label'}).fill('Costumes');
    await page.keyboard.press('Enter');
    await expect(tiles(page).nth(1)).toHaveAttribute('title', 'Costumes');

    // A separator and a folder from the speed dial; operators and control go into the folder.
    await editor.getByRole('button', {name: 'Add', exact: true}).click();
    await editor.getByRole('menuitem', {name: 'Separator'}).click();
    await editor.getByRole('button', {name: 'Add', exact: true}).click();
    await editor.getByRole('menuitem', {name: 'Auto-opening folder'}).click();
    const folder = tiles(page).nth(4);
    await expect(folder).toHaveAttribute('data-kind', 'folder');
    const openFolder = editor.locator('.tw-bpe-tab-content:visible .tw-bpe-folder-open');
    await longDrag(page, sourceTile(page, 'operators'), openFolder);
    await longDrag(page, sourceTile(page, 'control'), folder);
    await expect(openFolder.locator('.tw-bpe-tile')).toHaveCount(2);
    // Reorder Looks before Motion by a long press.
    await longDrag(page, tiles(page).nth(1), tiles(page).nth(0), 'left');
    assert.deepEqual(await tiles(page).evaluateAll(items => items.map(item => item.getAttribute('title'))),
        ['Costumes', 'Motion', 'Media', 'Separator', 'Folder']);
    await expect(editor.locator('.tw-bpe-preview-palette .tw-bpe-preview-separator')).toHaveCount(1);
    await expect(editor.locator('.tw-bpe-preview-palette .tw-bpe-preview-open')).toHaveCount(1);
    await shot(page, '2-arranged');

    await editor.getByRole('button', {name: 'Save and close'}).click();
    await expect(editor).toHaveCount(0);
    const paletteRows = () => page.evaluate(() => (globalThis as any).palette.rows());
    await expect.poll(async () => (await paletteRows()).includes('|')).toBe(true);
    const rows = await paletteRows();
    assert.deepEqual(rows.filter((id: string) => !id.startsWith('tw-layout-folder-')),
        ['looks', 'motion', 'media', 'sound', 'events', '|']);
    assert.ok(rows.at(-1).startsWith('tw-layout-folder-'), 'the folder ends the palette');
    assert.ok((await page.evaluate(() => (globalThis as any).palette.names())).includes('Costumes'));
    await shot(page, '3-palette');

    // The editor opens with the layouts kept.
    await page.getByRole('button', {name: 'Open the block palette editor'}).click();
    await expect(tiles(page)).toHaveCount(5);
    // A second tab, renamed from its menu.
    await editor.getByRole('button', {name: 'Add a palette'}).click();
    await expect(editor.locator('.dv-tab')).toHaveCount(3);
    await editor.locator('.dv-tab').nth(2).click({button: 'right'});
    await editor.getByRole('menuitem', {name: 'Edit label'}).click();
    await editor.getByRole('textbox', {name: 'Label'}).fill('Story');
    await page.keyboard.press('Enter');
    await expect(editor.locator('.dv-tab').nth(2)).toContainText('Story');
    await expect(tiles(page)).toHaveCount(0);
    await expect(sourceTile(page, 'motion').locator('.tw-bpe-badge')).toHaveCount(0);
    // Maximize.
    await editor.getByRole('button', {name: 'Maximize'}).click();
    await expect(editor).toHaveAttribute('data-size', 'full');
    await expect(editor.getByRole('button', {name: 'Restore'})).toHaveAttribute('aria-pressed', 'true');
    await shot(page, '4-second-tab');
    // Cancel keeps the palette as it was.
    await editor.getByRole('button', {name: 'Cancel'}).click();
    await page.waitForTimeout(100);
    assert.deepEqual(await page.evaluate(() => (globalThis as any).palette.rows()), rows);
    assert.deepEqual(errors, []);
});

test('a vertical palette lays the editor out in columns, and an empty palette keeps every group', async () => {
    const {page, errors} = await open(false);
    await page.getByRole('button', {name: 'Open the block palette editor'}).click();
    const editor = editorOf(page);
    await expect(editor.locator('.tw-bpe')).toHaveAttribute('data-orientation', 'vertical');
    const [source, layouts] = await Promise.all([editor.locator('.tw-bpe-source').boundingBox(), editor.locator('.tw-bpe-layouts').boundingBox()]);
    assert.ok(layouts!.x > source!.x + source!.width - 2, 'the panels sit side by side');
    // The splitter moves the boundary.
    const splitter = editor.locator('.tw-bpe-splitter').first();
    const box = (await splitter.boundingBox())!;
    await page.mouse.move(box.x + 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 120, box.y + box.height / 2, {steps: 4});
    await page.mouse.up();
    assert.ok((await editor.locator('.tw-bpe-source').boundingBox())!.width > source!.width + 80);
    await editor.getByRole('button', {name: 'Add a palette'}).click();
    await expect(editor.locator('.tw-bpe-preview')).toContainText('every block group');
    await shot(page, '5-vertical');
    await editor.getByRole('button', {name: 'Save and close'}).click();
    await page.waitForTimeout(100);
    assert.deepEqual(await page.evaluate(() => (globalThis as any).palette.rows()), ['motion', 'looks', 'media', 'control', 'operators']);
    assert.deepEqual(errors, []);
});

test('each group kept open gets its own block list under its icon, spaced so no two lists overlap', async () => {
    const {page, errors} = await open();
    await page.getByRole('button', {name: 'Open the block palette editor'}).click();
    const editor = editorOf(page);
    await editor.getByRole('button', {name: 'Add a palette'}).click();
    for (const id of ['motion', 'control', 'looks']) await longDrag(page, sourceTile(page, id), area(page));
    for (const index of [0, 1]) {
        await tiles(page).nth(index).click({button: 'right'});
        await editor.getByRole('menuitem', {name: 'Display'}).hover();
        await editor.getByRole('menuitemradio', {name: 'Always open'}).click();
    }
    // The preview draws each kept-open group's blocks under its icon.
    await expect(editor.locator('.tw-bpe-preview-kept')).toHaveCount(2);
    await expect(editor.locator('.tw-bpe-preview-kept').first()).toContainText('move');
    await shot(page, '6-kept-open-preview');
    await editor.getByRole('button', {name: 'Save and close'}).click();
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
    await page.getByRole('button', {name: 'Open the block palette editor'}).click();
    for (const index of [0, 1]) {
        await tiles(page).nth(index).click({button: 'right'});
        await editor.getByRole('menuitem', {name: 'Display'}).hover();
        await editor.getByRole('menuitemradio', {name: 'Opens and closes automatically'}).click();
    }
    await editor.getByRole('button', {name: 'Save and close'}).click();
    await expect(page.locator('svg[data-kept-open-flyout]')).toHaveCount(0);
    assert.ok((await box(page.locator('.scratchCategoryId-control'))).x < motionList.x + motionList.width);
    assert.deepEqual(errors, []);
});

test('a group placed twice appears twice in the saved palette, and each opens its blocks', async () => {
    const {page, errors} = await open();
    await page.getByRole('button', {name: 'Open the block palette editor'}).click();
    const editor = editorOf(page);
    await editor.getByRole('button', {name: 'Add a palette'}).click();
    for (const id of ['motion', 'looks', 'motion']) await longDrag(page, sourceTile(page, id), area(page));
    await tiles(page).nth(2).click({button: 'right'});
    await editor.getByRole('menuitem', {name: 'Edit label…'}).click();
    await editor.getByRole('textbox', {name: 'Label'}).fill('Motion again');
    await page.keyboard.press('Enter');
    await editor.getByRole('button', {name: 'Save and close'}).click();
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
    await page.getByRole('button', {name: 'Open the block palette editor'}).click();
    const editor = editorOf(page);
    const tabs = editor.locator('.dv-tab');
    await expect(tabs).toHaveCount(1);
    await expect(tabs.first()).toContainText('Standard');
    await expect(tabs.first().locator('.dv-default-tab-action')).toBeHidden();
    const order = () => editor.locator('.tw-bpe-tab-content:visible .tw-bpe-tile').evaluateAll(items =>
        items.map(item => item.getAttribute('title')));
    assert.deepEqual(await order(), ['Motion', 'Looks', 'Media', 'Sound', 'Events', 'Control', 'Operators']);
    await expect(sourceTile(page, 'looks').locator('.tw-bpe-badge')).toHaveText('1');
    // It follows the first panel's order.
    await longDrag(page, sourceTile(page, 'operators'), sourceTile(page, 'motion'), 'left');
    assert.deepEqual((await order())[0], 'Operators');
    // Its menu offers no removal, and a duplicate is an ordinary palette.
    await tabs.first().click({button: 'right'});
    await expect(editor.getByRole('menuitem', {name: 'Remove'})).toHaveCount(0);
    await editor.getByRole('menuitem', {name: 'Duplicate'}).click();
    await expect(tabs).toHaveCount(2);
    await expect(tabs.nth(1)).toContainText('Standard copy');
    assert.deepEqual(await tiles(page).evaluateAll(items => items.map(item => item.getAttribute('title'))),
        ['Operators', 'Motion', 'Looks', 'Media', 'Sound', 'Events', 'Control']);
    await tiles(page).nth(0).click({button: 'right'});
    await editor.getByRole('menuitem', {name: 'Remove'}).click();
    await expect(tiles(page)).toHaveCount(6);
    await tabs.nth(1).click({button: 'right'});
    await expect(editor.getByRole('menuitem', {name: 'Remove'})).toHaveCount(1);
    await page.keyboard.press('Escape');
    // Managing the extension set is at the end of the first panel, outside its grid.
    const source = (await editor.locator('.tw-bpe-source').boundingBox())!;
    const add = (await editor.getByRole('button', {name: 'Manage extension set'}).boundingBox())!;
    assert.ok(source.x + source.width - (add.x + add.width) < 24 && source.y + source.height - (add.y + add.height) < 24);
    await expect(editor.locator('.tw-bpe-source-grid').getByRole('button', {name: 'Manage extension set'})).toHaveCount(0);
    await shot(page, '9-default-tab');
    // The default tab chosen and saved, the palette shows every group in the first panel's order.
    await tabs.first().click();
    await editor.getByRole('button', {name: 'Save and close'}).click();
    await expect.poll(() => page.evaluate(() => (globalThis as any).palette.rows()))
        .toEqual(['operators', 'motion', 'looks', 'media', 'sound', 'events', 'control']);
    // Opened again, the default tab is still first and chosen, and the copy kept its change.
    await page.getByRole('button', {name: 'Open the block palette editor'}).click();
    await expect(tabs).toHaveCount(2);
    await tabs.nth(1).click();
    await expect(tiles(page)).toHaveCount(6);
    assert.deepEqual(errors, []);
});

test('the preview\'s 📌 is the item\'s display, and a window\'s size is kept per tab and group', async () => {
    const {page, errors} = await open();
    await page.getByRole('button', {name: 'Open the block palette editor'}).click();
    const editor = editorOf(page);
    await editor.getByRole('button', {name: 'Add a palette'}).click();
    for (const id of ['motion', 'looks', 'control']) await longDrag(page, sourceTile(page, id), area(page));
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
    await expect(tiles(page).nth(1)).toHaveAttribute('data-mode', 'open');
    await expect(kept(keys[1])).toHaveAttribute('data-pinned', 'true');
    await expect(kept(keys[1])).toContainText('show');
    // And the grid's Display menu sets the 📌.
    await tiles(page).nth(0).click({button: 'right'});
    await editor.getByRole('menuitem', {name: 'Display'}).hover();
    await editor.getByRole('menuitemradio', {name: 'Always open'}).click();
    await expect(kept(keys[0]).getByRole('button', {name: 'Let this window close'})).toHaveAttribute('aria-pressed', 'true');
    await kept(keys[1]).getByRole('button', {name: 'Let this window close'}).click();
    await expect(tiles(page).nth(1)).toHaveAttribute('data-mode', 'auto');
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
    // The always-open group's list in the palette has the width it was given.
    const list = page.locator('svg[data-kept-open-flyout="motion"]');
    await expect(list).toBeVisible();
    assert.ok(Math.abs((await list.boundingBox())!.width - Math.round(after.width)) < 3);
    await expect(page.locator('svg[data-kept-open-flyout="looks"]')).toHaveCount(0);
    // Opened again, the tab's window is still pinned and sized.
    await page.getByRole('button', {name: 'Open the block palette editor'}).click();
    await expect(kept(keys[0])).toHaveAttribute('data-pinned', 'true');
    assert.ok(Math.abs((await kept(keys[0]).boundingBox())!.width - after.width) < 3);
    assert.deepEqual(errors, []);
});

test('in the preview, a folder and each group in it open, pin and resize, and saving keeps them', async () => {
    const {page, errors} = await open();
    await page.getByRole('button', {name: 'Open the block palette editor'}).click();
    const editor = editorOf(page);
    await editor.getByRole('button', {name: 'Add a palette'}).click();
    await editor.getByRole('button', {name: 'Add', exact: true}).click();
    await editor.getByRole('menuitem', {name: 'Auto-opening folder'}).click();
    const openFolder = editor.locator('.tw-bpe-tab-content:visible .tw-bpe-folder-open');
    await longDrag(page, sourceTile(page, 'motion'), openFolder);
    await longDrag(page, sourceTile(page, 'looks'), openFolder);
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
    await page.getByRole('button', {name: 'Open the block palette editor'}).click();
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

test('a group kept open in a folder opens its block list, at its saved size, when the folder opens in the palette', async () => {
    const {page, errors} = await open();
    await page.getByRole('button', {name: 'Open the block palette editor'}).click();
    const editor = editorOf(page);
    await editor.getByRole('button', {name: 'Add a palette'}).click();
    await longDrag(page, sourceTile(page, 'control'), area(page));
    await editor.getByRole('button', {name: 'Add', exact: true}).click();
    await editor.getByRole('menuitem', {name: 'Auto-opening folder'}).click();
    const openFolder = editor.locator('.tw-bpe-tab-content:visible .tw-bpe-folder-open');
    for (const id of ['motion', 'looks']) await longDrag(page, sourceTile(page, id), openFolder);
    await openFolder.locator('.tw-bpe-tile').nth(1).click({button: 'right'});
    await editor.getByRole('menuitem', {name: 'Display'}).hover();
    await editor.getByRole('menuitemradio', {name: 'Always open'}).click();
    // Sized in the preview.
    const preview = editor.locator('.tw-bpe-preview-palette');
    await preview.locator('.tw-bpe-preview-auto[data-key] > .tw-bpe-preview-button').filter({hasText: 'Folder'}).click();
    const window = preview.locator('.tw-bpe-preview-kept .tw-bpe-preview-window');
    await expect(window).toContainText('show');
    const before = (await window.boundingBox())!;
    await window.locator('.tw-bpe-window-resize').scrollIntoViewIfNeeded();
    const handle = (await window.locator('.tw-bpe-window-resize').boundingBox())!;
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle.x + 120, handle.y + 50, {steps: 5});
    await page.mouse.up();
    const size = (await window.boundingBox())!;
    assert.ok(size.width > before.width + 80, `resized from ${before.width} to ${size.width}`);
    await editor.getByRole('button', {name: 'Save and close'}).click();
    await expect(editor).toHaveCount(0);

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
    await page.mouse.move(from.x + 8, from.y + from.height / 2);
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

test('a folder goes into a folder, opens inside it in the grid and the preview, and in the palette opens from it', async () => {
    const {page, errors} = await open();
    // Both folders and the open folder's panel must fit in the palettes pane at once, under the dialog frame's header.
    await page.setViewportSize({width: 1200, height: 1000});
    await page.getByRole('button', {name: 'Open the block palette editor'}).click();
    const editor = editorOf(page);
    await editor.getByRole('button', {name: 'Maximize'}).click();
    await editor.getByRole('button', {name: 'Add a palette'}).click();
    for (const _ of [0, 1]) {
        await editor.getByRole('button', {name: 'Add', exact: true}).click();
        await editor.getByRole('menuitem', {name: 'Auto-opening folder'}).click();
    }
    await expect(tiles(page)).toHaveCount(2);
    const [outerKey, innerKey] = await tiles(page).evaluateAll(items => items.map(item => (item as HTMLElement).dataset.key!));
    const panel = (key: string) => editor.locator(`.tw-bpe-tab-content:visible .tw-bpe-folder-open[data-folder-key="${key}"]`);
    // The second folder goes into the first, and its panel opens inside the first's.
    await longDrag(page, tiles(page).nth(1), tiles(page).nth(0));
    await expect(tiles(page)).toHaveCount(1);
    await expect(panel(outerKey).locator(`.tw-bpe-tile[data-key="${innerKey}"]`)).toBeVisible();
    await expect(panel(outerKey).locator(`.tw-bpe-folder-open[data-folder-key="${innerKey}"]`)).toBeVisible();
    await longDrag(page, sourceTile(page, 'motion'), panel(outerKey).locator(':scope > .tw-bpe-grid > .tw-bpe-tile').first(), 'left');
    await longDrag(page, sourceTile(page, 'looks'), panel(innerKey));
    await longDrag(page, sourceTile(page, 'control'), tiles(page).nth(0), 'right');
    assert.deepEqual(await panel(outerKey).locator(':scope > .tw-bpe-grid > .tw-bpe-tile').evaluateAll(items =>
        items.map(item => item.getAttribute('title'))), ['Motion', 'Folder']);
    assert.deepEqual(await panel(innerKey).locator('.tw-bpe-tile').evaluateAll(items => items.map(item => item.getAttribute('title'))),
        ['Looks']);
    // The outer folder cannot go into the inner one.
    await longDrag(page, tiles(page).nth(0), panel(innerKey).locator('.tw-bpe-tile').first());
    await expect(panel(outerKey).locator(`.tw-bpe-tile[data-key="${innerKey}"]`)).toBeVisible();
    await expect(tiles(page)).toHaveCount(2);

    // The preview opens the inner folder's window from the outer's, and Looks's from that.
    const preview = editor.locator('.tw-bpe-preview-palette');
    const button = (key: string) => preview.locator(`.tw-bpe-preview-auto[data-key="${key}"] > .tw-bpe-preview-button`);
    // The folders' icons show what is in them: Motion, then the inner folder's own icon with Looks in it.
    const icon = button(outerKey).locator(':scope .tw-bpe-folder-icon').first();
    await expect(icon.locator(':scope > .tw-bpe-folder-cell')).toHaveCount(1);
    expect(await icon.locator(':scope > .tw-bpe-folder-cell').evaluate(cell => getComputedStyle(cell).backgroundColor))
        .toBe('rgb(76, 151, 255)');
    await expect(icon.locator(':scope > .tw-bpe-folder-icon[data-depth="1"] > .tw-bpe-folder-cell')).toHaveCount(1);
    await expect(tiles(page).nth(0).locator('.tw-bpe-folder-icon > .tw-bpe-folder-icon')).toHaveCount(1);
    await button(outerKey).click();
    await button(innerKey).click();
    const innerWindow = preview.locator(`.tw-bpe-preview-auto[data-key="${innerKey}"] > .tw-bpe-preview-window`);
    await expect(innerWindow).toBeVisible();
    await innerWindow.locator('.tw-bpe-preview-button').click();
    await expect(innerWindow.locator('.tw-bpe-preview-window')).toContainText('show');
    await expect(preview.locator(`.tw-bpe-preview-auto[data-key="${outerKey}"] > .tw-bpe-preview-window`)).toBeVisible();
    await shot(page, '13-nested-folders');

    await editor.getByRole('button', {name: 'Save and close'}).click();
    await expect(editor).toHaveCount(0);
    // In the palette, the outer folder opens a child palette with Motion and the inner folder, which opens Looks.
    await page.locator(`[class~="scratchCategoryId-tw-layout-folder-${outerKey}"]`).click();
    const outerPopup = page.locator(`[data-palette-group-popup="tw-layout-folder-${outerKey}"]`);
    await expect(outerPopup).toBeVisible();
    assert.deepEqual(await outerPopup.locator(':scope > [data-palette-group-item]').evaluateAll(items =>
        items.map(item => item.getAttribute('data-palette-group-item'))), ['motion', `tw-layout-folder-${innerKey}`]);
    await outerPopup.locator(`[data-palette-group-item="tw-layout-folder-${innerKey}"]`).click();
    const innerPopup = page.locator(`[data-palette-group-popup="tw-layout-folder-${innerKey}"]`);
    await expect(innerPopup).toBeVisible();
    await innerPopup.locator('[data-palette-group-item="looks"]').click();
    await expect.poll(() => page.evaluate(() => (globalThis as any).palette.flyoutBlocks())).toEqual(['looks_show']);
    await shot(page, '14-nested-folders-palette');
    assert.deepEqual(errors, []);
});

test('a narrow horizontal palette stays where it is scrolled, and a folder opened at its end stays in its reach', async () => {
    const {page, errors} = await open();
    await page.getByRole('button', {name: 'Open the block palette editor'}).click();
    const editor = editorOf(page);
    await editor.getByRole('button', {name: 'Add a palette'}).click();
    for (const id of ['motion', 'control', 'looks', 'operators']) await longDrag(page, sourceTile(page, id), area(page));
    await editor.getByRole('button', {name: 'Add', exact: true}).click();
    await editor.getByRole('menuitem', {name: 'Auto-opening folder'}).click();
    const openFolder = editor.locator('.tw-bpe-tab-content:visible .tw-bpe-folder-open');
    await longDrag(page, sourceTile(page, 'sound'), openFolder);
    await openFolder.locator('.tw-bpe-tile').first().click({button: 'right'});
    await editor.getByRole('menuitem', {name: 'Display'}).hover();
    await editor.getByRole('menuitemradio', {name: 'Always open'}).click();
    await tiles(page).first().click({button: 'right'});
    await editor.getByRole('menuitem', {name: 'Display'}).hover();
    await editor.getByRole('menuitemradio', {name: 'Always open'}).click();
    await editor.getByRole('button', {name: 'Save and close'}).click();
    await expect(editor).toHaveCount(0);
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

test('in a narrow vertical layout, a preview window and a folder at the palette\'s bottom stay in reach', async () => {
    const {page, errors} = await open(false);
    await page.setViewportSize({width: 820, height: 860});
    await page.getByRole('button', {name: 'Open the block palette editor'}).click();
    const editor = editorOf(page);
    await editor.getByRole('button', {name: 'Add a palette'}).click();
    for (const id of ['motion', 'control']) await longDrag(page, sourceTile(page, id), area(page));
    await editor.getByRole('button', {name: 'Add', exact: true}).click();
    await editor.getByRole('menuitem', {name: 'Auto-opening folder'}).click();
    const openFolder = editor.locator('.tw-bpe-tab-content:visible .tw-bpe-folder-open');
    for (const id of ['looks', 'operators', 'sound']) await longDrag(page, sourceTile(page, id), openFolder);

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
    await editor.getByRole('button', {name: 'Save and close'}).click();
    await expect(editor).toHaveCount(0);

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
