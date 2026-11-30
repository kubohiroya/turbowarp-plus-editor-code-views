import assert from 'node:assert/strict';
import {after, before, test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {chromium, expect, type Browser, type Page} from '@playwright/test';
import {serveEditorRuntime} from '@kubohiroya/turbowarp-plus-editor-test-runtime';

let server: Awaited<ReturnType<typeof serveEditorRuntime>>;
let browser: Browser;
before(async () => {
    server = await serveEditorRuntime({script: fileURLToPath(new URL('./browser/script-editor-menu.page.ts', import.meta.url))});
    browser = await chromium.launch({headless: true,
        ...(process.env.TWPE_CHROME_EXECUTABLE ? {executablePath: process.env.TWPE_CHROME_EXECUTABLE} : {})});
});
after(async () => {await browser?.close(); await server?.close();});

const open = async (locale = 'ja') => {
    const page = await browser.newPage({viewport: {width: 1200, height: 760}});
    await page.goto(server.url);
    await page.evaluate(value => (globalThis as any).setupScriptMenu(value), locale);
    return page;
};
const show = (page: Page, id: string) => page.evaluate(value => (globalThis as any).menuFixture.show(value), id);
const roles = (page: Page) => page.evaluate(() => (globalThis as any).menuFixture.roles());
const opened = (page: Page) => page.evaluate(() => (globalThis as any).menuFixture.opened.at(-1));
const item = (page: Page, name: string) => page.getByRole('menuitem', {name, exact: true});
const edit = 'このスクリプトを個別の画面で編集する';
const calls = 'このスクリプトの呼び出し関係を開く';

test('block menus offer the containing script and the called function, named by role for the host ordering', async () => {
    const page = await open();
    try {
        for (const [block, script] of [['start', 'start'], ['call-1', 'start'], ['send', 'start'],
            ['definition', 'definition'], ['recursive', 'definition']]) {
            await show(page, block);
            const expected = [['scriptEditor', edit], ['scriptRelations', calls]];
            if (block === 'call-1' || block === 'recursive') expected.push(['showFunction', 'この関数を表示']);
            assert.deepEqual(await roles(page), expected);
            await item(page, edit).click();
            assert.deepEqual(await opened(page), {kind: 'script', id: script, block, section: 'functions'});
        }
        await show(page, 'call-1');
        await item(page, 'この関数を表示').click();
        assert.deepEqual(await opened(page), {kind: 'callee', id: 'definition'});
        await show(page, 'call-1');
        await item(page, calls).click();
        assert.deepEqual(await opened(page), {kind: 'script', id: 'start', block: 'call-1', section: 'calls'});
    } finally {await page.close();}
});

test('the edit entry is limited to free layout and disappears after disposal', async () => {
    const page = await open();
    try {
        await page.evaluate(() => (globalThis as any).menuFixture.focused(true));
        await show(page, 'call-1');
        await expect(item(page, edit)).toHaveCount(0);
        await expect(item(page, 'この関数を表示')).toHaveCount(1);
        await page.keyboard.press('Escape');
        await page.evaluate(() => (globalThis as any).menuFixture.focused(false));
        for (const view of ['z', 'n']) {
            await page.evaluate(value => (globalThis as any).menuFixture.view(value), view);
            await show(page, 'call-1');
            await expect(item(page, edit)).toHaveCount(0);
            await page.keyboard.press('Escape');
        }
        await page.evaluate(() => (globalThis as any).menuFixture.view('free'));
        await show(page, 'call-1');
        await expect(item(page, edit)).toHaveCount(1);
        await page.keyboard.press('Escape');
        await page.evaluate(() => (globalThis as any).menuFixture.detach());
        await show(page, 'call-1');
        await expect(item(page, edit)).toHaveCount(0);
    } finally {await page.close();}
});

test('English menus use the localized edit label', async () => {
    const page = await open('en');
    try {
        await show(page, 'start');
        await expect(item(page, 'Edit this script in a separate view')).toHaveCount(1);
    } finally {await page.close();}
});

test('an item with choices opens them in a submenu, by pointer and by keyboard', async () => {
    const page = await open();
    try {
        await page.evaluate(() => (globalThis as any).menuFixture.addSubmenu());
        await show(page, 'start');
        const trigger = item(page, 'このブロックを切り替え');
        await expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
        await trigger.hover();
        await expect(trigger).toHaveAttribute('aria-expanded', 'true');
        await item(page, '×').click();
        assert.deepEqual(await opened(page), {kind: 'switch', id: '×'});
        await expect(page.getByRole('menuitem')).toHaveCount(0);

        await show(page, 'start');
        await trigger.click();
        await expect(page.locator('.tw-script-view-submenu')).toBeFocused();
        await page.keyboard.press('ArrowLeft');
        await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    } finally {await page.close();}
});
