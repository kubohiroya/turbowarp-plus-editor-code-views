import assert from 'node:assert/strict';
import {after, before, test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {chromium, expect, type Browser, type Page} from '@playwright/test';
import {serveEditorRuntime} from '@kubohiroya/turbowarp-plus-editor-test-runtime';

let server: Awaited<ReturnType<typeof serveEditorRuntime>>;
let browser: Browser;
before(async () => {
    server = await serveEditorRuntime({script: fileURLToPath(new URL('./browser/palette-menu.page.ts', import.meta.url))});
    browser = await chromium.launch({headless: true});
});
after(async () => {
    await browser?.close();
    await server?.close();
});

const open = async (horizontal = true, showPaletteMenu = true) => {
    const page = await browser.newPage({viewport: {width: 900, height: 600}});
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(server.url);
    await page.evaluate(({horizontal, showPaletteMenu}) => (globalThis as any).setup(horizontal, showPaletteMenu),
        {horizontal, showPaletteMenu});
    return {page, errors};
};
const showWorkspace = (page: Page, visible: boolean) => page.evaluate(visible => {
    (globalThis as any).palette.host.workspace.setVisible(visible);
}, visible);
const expectOneRow = async (page: Page) => {
    const toolbox = page.locator('[data-horizontal-block-palette]');
    const button = toolbox.getByRole('button', {name: 'Palette menu'});
    await expect(toolbox).toHaveCSS('display', 'flex');
    const palette = (await toolbox.boundingBox())!;
    const control = (await button.boundingBox())!;
    assert.ok(control.y >= palette.y && control.y + control.height <= palette.y + palette.height + 1);
    assert.ok(control.x >= palette.x && control.x + control.width <= palette.x + palette.width + 1);
    assert.ok(palette.height < 65, 'the palette occupies one row');
    await button.click();
    const menu = page.getByRole('menu', {name: 'Palette menu'});
    await expect(menu.getByRole('menuitem', {name: 'Edit', exact: true})).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    return palette.height;
};

test('the horizontal palette keeps its menu in one row after hide/show and workspace resizing', async () => {
    const {page, errors} = await open();
    const height = await expectOneRow(page);
    for (const width of [900, 600, 400, 240, 900]) {
        await page.setViewportSize({width, height: 600});
        await showWorkspace(page, false);
        await expect(page.locator('.blocklyToolboxDiv')).toBeHidden();
        await showWorkspace(page, true);
        assert.equal(await expectOneRow(page), height);
        await page.locator('.scratchCategoryId-motion').click();
        const flyout = page.locator('.blocklyFlyout');
        await expect(flyout).toBeVisible();
        assert.equal((await flyout.boundingBox())!.y, height, 'the flyout stays below the single row');
        await page.keyboard.press('Escape');
    }
    assert.deepEqual(errors, []);
    await page.close();
});

test('the category dropdown fits the workspace and honors a saved size smaller than the default', async () => {
    const {page, errors} = await open();
    const motion = page.locator('.scratchCategoryId-motion');
    const flyout = page.locator('.blocklyFlyout');
    const size = async () => {
        const {width, height} = (await flyout.boundingBox())!;
        return {width, height};
    };
    await motion.click();
    assert.deepEqual(await size(), {width: 280, height: 400});
    await page.setViewportSize({width: 240, height: 400});
    await expect.poll(size).toEqual({width: 232, height: 280});
    await page.setViewportSize({width: 900, height: 600});
    await expect.poll(size).toEqual({width: 280, height: 400});
    await page.keyboard.press('Escape');
    const saved = {width: 210, height: 260};
    await page.evaluate(value => localStorage.setItem('tw-plus-palette-size:motion', JSON.stringify(value)), saved);
    await motion.click();
    assert.deepEqual(await size(), saved);
    assert.deepEqual(errors, []);
    await page.close();
});

test('the workspace measures the palette once until its size changes, then follows the new height', async () => {
    const {page, errors} = await open();
    const measured = await page.evaluate(() => {
        const {workspace} = (globalThis as any).palette.host;
        const menu = document.querySelector<HTMLElement>('[data-horizontal-block-palette]')!;
        const {get} = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!;
        let reads = 0;
        Object.defineProperty(menu, 'offsetHeight', {configurable: true, get() { reads++; return get!.call(this); }});
        for (let i = 0; i < 20; i++) workspace.getMetrics();
        const first = {reads, top: workspace.getMetrics().absoluteTop, height: get!.call(menu)};
        delete (menu as any).offsetHeight;
        // The palette grows without a workspace resize, as when its fonts load.
        menu.style.paddingBottom = '40px';
        const resize = workspace.resize;
        (globalThis as any).resizes = 0;
        workspace.resize = function (...args: unknown[]) {
            (globalThis as any).resizes++;
            return resize.apply(this, args);
        };
        return first;
    });
    assert.ok(measured.reads <= 1, `the palette was measured ${measured.reads} times`);
    assert.equal(measured.top, measured.height);
    await expect.poll(() => page.evaluate(() => (globalThis as any).resizes)).toBe(1);
    const {top, height} = await page.evaluate(() => ({
        top: (globalThis as any).palette.host.workspace.getMetrics().absoluteTop,
        height: document.querySelector<HTMLElement>('[data-horizontal-block-palette]')!.offsetHeight
    }));
    assert.equal(top, height);
    assert.ok(height > measured.height);
    assert.deepEqual(errors, []);
    await page.close();
});

test('the workspace keeps the palette height while the code area is moved to another pane', async () => {
    const {page, errors} = await open();
    const tops = await page.evaluate(() => {
        const {workspace} = (globalThis as any).palette.host;
        const area = workspace.getInjectionDiv() as HTMLElement;
        const parent = area.parentElement!;
        const top = () => workspace.getMetrics().absoluteTop;
        const shown = top();
        area.remove();
        const moving = top();
        parent.append(area);
        workspace.updateToolbox(workspace.options.languageTree);
        area.remove();
        const redrawn = top();
        parent.append(area);
        return {shown, moving, redrawn, after: top()};
    });
    assert.ok(tops.shown > 0);
    assert.deepEqual(tops, {shown: tops.shown, moving: tops.shown, redrawn: tops.shown, after: tops.shown});
    assert.deepEqual(errors, []);
    await page.close();
});

test('switching a shown vertical toolbox to horizontal removes the inline block display', async () => {
    const {page, errors} = await open(false);
    await showWorkspace(page, false);
    await showWorkspace(page, true);
    await expect(page.locator('.blocklyToolboxDiv')).toHaveCSS('display', 'block');
    await page.evaluate(() => (globalThis as any).palette.setHorizontal(true));
    await expectOneRow(page);
    await page.evaluate(() => (globalThis as any).palette.setHorizontal(false));
    await showWorkspace(page, false);
    await expect(page.locator('.blocklyToolboxDiv')).toBeHidden();
    await showWorkspace(page, true);
    await expect(page.locator('.blocklyToolboxDiv')).toHaveCSS('display', 'block');
    assert.deepEqual(errors, []);
    await page.close();
});

test('disposing the workspace removes its visibility wrapper', async () => {
    const {page, errors} = await open();
    assert.equal(await page.evaluate(() => {
        const {host, originalSetVisible} = (globalThis as any).palette;
        return host.workspace.setVisible === originalSetVisible;
    }), false);
    assert.equal(await page.evaluate(() => {
        const {host, originalSetVisible} = (globalThis as any).palette;
        host.workspace.dispose();
        return host.workspace.setVisible === originalSetVisible;
    }), true);
    assert.deepEqual(errors, []);
    await page.close();
});

test('a host can hide the palette menu while categories and layout switching still work', async () => {
    const {page, errors} = await open(false, false);
    const toolbox = page.locator('.blocklyToolboxDiv');
    const button = page.getByRole('button', {name: 'Palette menu'});
    await expect(toolbox).toBeVisible();
    await expect(button).toHaveCount(0);
    await page.evaluate(() => (globalThis as any).palette.setHorizontal(true));
    await expect(toolbox).toHaveAttribute('data-horizontal-block-palette', '');
    await toolbox.locator('.scratchCategoryId-motion').click();
    await expect(page.locator('.blocklyFlyout')).toBeVisible();
    await showWorkspace(page, false);
    await showWorkspace(page, true);
    await expect(button).toHaveCount(0);
    await page.evaluate(() => (globalThis as any).palette.host.workspace.dispose());
    assert.deepEqual(errors, []);
    await page.close();
});

test('a right-click in the palette editor over the palette reaches the document, where React 16 listens', async () => {
    const {page, errors} = await open();
    await page.getByRole('button', {name: 'Palette menu'}).click();
    await page.getByRole('menuitem', {name: 'Edit', exact: true}).click();
    const editor = page.getByRole('region', {name: 'Edit the block palette', exact: true});
    await expect(editor).toBeVisible();
    await page.evaluate(() => {
        const seen: string[] = (globalThis as any).seen = [];
        for (const type of ['contextmenu', 'mousedown']) document.addEventListener(type, () => seen.push(type));
    });
    await editor.locator('header').click({button: 'right', position: {x: 5, y: 5}});
    assert.deepEqual(await page.evaluate(() => (globalThis as any).seen), ['contextmenu']);
    assert.deepEqual(errors, []);
    await page.close();
});

test('a palette is drawn once after the workspace changes, whether or not the GUI gives it a new toolbox', async () => {
    const {page, errors} = await open();
    const drawn = await page.evaluate(async () => {
        const {connect, host: {workspace}} = (globalThis as any).palette;
        const listeners = new Map<string, () => void>();
        const events = {on: (name: string, listener: () => void) => listeners.set(name, listener), off() {}};
        connect({...events, runtime: {...events, targets: [], _blockInfo: [], getTargetForStage() {}, emitProjectChanged() {}}});
        const toolbox = workspace.getToolbox();
        const {populate_: populate} = toolbox;
        const trees: string[] = [];
        toolbox.populate_ = function (tree: Element) {
            trees.push([...tree.querySelectorAll('category')].map(category => category.id || category.getAttribute('id')).join());
            return populate.call(this, tree);
        };
        const xml = (id: string) => `<xml><category name="${id}" id="${id}" colour="#4C97FF" secondaryColour="#3373CC"><block type="motion_movesteps"/></category></xml>`;
        const settle = () => new Promise(resolve => setTimeout(resolve, 100));
        workspace.updateToolbox(xml('first'));
        await settle();
        trees.length = 0;
        listeners.get('workspaceUpdate')!();
        await settle();
        const alone = trees.splice(0);
        // The GUI asks for its own redraw while it handles the same event.
        listeners.get('workspaceUpdate')!();
        setTimeout(() => workspace.updateToolbox(xml('second')), 0);
        await settle();
        return {alone, given: trees};
    });
    assert.deepEqual(drawn, {alone: ['first'], given: ['second']});
    assert.deepEqual(errors, []);
    await page.close();
});

test('layout presets filter the code palette, including an empty Extensions palette', async () => {
    const {page, errors} = await open(false);
    try {
        const setup = (extensions: boolean) => page.evaluate(enabled => {
            const {host} = (globalThis as any).palette;
            const ids = ['motion', 'variables', 'lists', ...(enabled ? ['pen', 'plusstage', 'twplusactorstate',
                'kubohiroyaeditorguide', 'kubohiroyanameddata', 'lmsTempVars2'] : [])];
            host.workspace.updateToolbox('<xml>' + ids.map(id =>
                `<category id="${id}" name="${id}" colour="#123456" secondaryColour="#222222"><block type="looks_show"/></category>`).join('') + '</xml>');
        }, extensions);
        const shown = () => page.evaluate(() => (globalThis as any).palette.host.workspace.getToolbox()
            .categoryMenu_.categories_.map(category => category.id_));
        const choose = async (name: string) => {
            await page.getByRole('button', {name: 'Palette menu'}).click();
            await page.getByRole('menuitem', {name: 'Switch the block palette'}).click();
            await page.getByRole('menuitemradio', {name, exact: true}).click();
        };
        await setup(true);
        await expect.poll(shown).toEqual(['motion', 'variables', 'lists']);
        await page.evaluate(() => (globalThis as any).palette.setHorizontal(true));
        await expect.poll(shown).toEqual(['motion']);
        await choose('Plus Variables');
        await expect.poll(shown).toEqual(['lmsTempVars2', 'kubohiroyanameddata']);
        await choose('Plus Editor');
        await expect.poll(shown).toEqual(['plusstage']);
        await choose('Extensions');
        await expect.poll(shown).toEqual(['pen', 'plusstage', 'twplusactorstate', 'kubohiroyaeditorguide',
            'kubohiroyanameddata', 'lmsTempVars2']);
        await setup(false);
        await expect.poll(shown).toEqual([]);
        assert.deepEqual(await page.evaluate(() => {
            const toolbox = (globalThis as any).palette.host.workspace.getToolbox();
            return [toolbox.getSelectedCategoryId(), toolbox.getCategoryPositionById(toolbox.getSelectedCategoryId())];
        }), ['', 0]);
        await setup(true);
        await expect.poll(shown).toContain('pen');
        await choose('Standard');
        await expect.poll(shown).toEqual(['motion', 'variables', 'lists']);
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});

// The stylesheets of the editor read this mark; asking the box with `:has()` would check every block of the workspace.
test('the box of the code area says whether its palette is a row', async () => {
    const page = await browser.newPage({viewport: {width: 900, height: 600}});
    await page.goto(server.url);
    await page.evaluate(() => {
        document.body.className = 'gui_blocks-wrapper_x';
        return (globalThis as any).setup(true, true);
    });
    const body = page.locator('body');
    await expect(body).toHaveAttribute('data-plus-horizontal-palette', '');
    await page.evaluate(() => (globalThis as any).palette.setHorizontal(false));
    await expect(body).not.toHaveAttribute('data-plus-horizontal-palette');
    await page.evaluate(() => (globalThis as any).palette.setHorizontal(true));
    await expect(body).toHaveAttribute('data-plus-horizontal-palette', '');
    await page.evaluate(() => (globalThis as any).palette.host.workspace.dispose());
    await expect(body).not.toHaveAttribute('data-plus-horizontal-palette');
    await page.close();
});
