// The block definition dialog in the minimal editor runtime: the common dialog frame, the label editor placed over
// the declaration inside the dialog, Esc and the × closing it, and OK applying the edited definition.
import assert from 'node:assert/strict';
import {after, before, test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {chromium, expect, type Browser} from '@playwright/test';
import {serveEditorRuntime} from '@kubohiroya/turbowarp-plus-editor-test-runtime';

let server: Awaited<ReturnType<typeof serveEditorRuntime>>;
let browser: Browser;
before(async () => {
    server = await serveEditorRuntime({script: fileURLToPath(new URL('./browser/procedure-editor.page.ts', import.meta.url))});
    browser = await chromium.launch(process.env.TWPE_CHROME_EXECUTABLE ? {executablePath: process.env.TWPE_CHROME_EXECUTABLE} : {});
});
after(async () => {
    await browser?.close();
    await server?.close();
});

test('the block definition dialog uses the common frame and keeps the label editor over the declaration', async () => {
    const page = await browser.newPage({viewport: {width: 1200, height: 860}});
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    try {
        await page.goto(server.url);
        await page.evaluate(() => (globalThis as any).setup());
        await page.evaluate(() => (globalThis as any).procedure.open());
        const dialog = page.getByRole('dialog', {name: 'Block definition'});
        await expect(dialog).toBeVisible();
        assert.equal(await dialog.evaluate(node => node.classList.contains('tw-plus-dialog')), true);
        assert.deepEqual(await dialog.locator('.tw-plus-dialog-actions > button').evaluateAll(buttons =>
            buttons.map(button => (button as HTMLElement).dataset.dialogAction)), ['cancel', 'confirm']);

        // A new label opens ScratchBlocks' text editor; it must sit over the declaration, inside the dialog.
        await dialog.getByRole('button', {name: 'Add label'}).click();
        const editor = page.locator('.twPlusProcedureDialog > .blocklyWidgetDiv input');
        await expect(editor).toBeVisible();
        const area = (await dialog.locator('[data-procedure-workspace]').boundingBox())!;
        const box = (await editor.boundingBox())!;
        assert.ok(box.x >= area.x && box.x + box.width <= area.x + area.width &&
            box.y >= area.y && box.y + box.height <= area.y + area.height,
            `editor ${JSON.stringify(box)} outside ${JSON.stringify(area)}`);
        await editor.fill('high');
        await dialog.getByRole('button', {name: 'OK', exact: true}).click();
        await expect(dialog).toHaveCount(0);
        const applied = await page.evaluate(() => (globalThis as any).procedure.applied());
        assert.equal(applied.length, 1);
        assert.match(applied[0], /\bhigh$/);

        // Esc and the × close without applying; a click on the backdrop does nothing.
        await page.evaluate(() => (globalThis as any).procedure.open());
        await page.mouse.click(5, 5);
        await expect(dialog).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
        await page.evaluate(() => (globalThis as any).procedure.open());
        await dialog.getByRole('button', {name: 'Close', exact: true}).click();
        await expect(dialog).toHaveCount(0);
        assert.deepEqual(await page.evaluate(() => (globalThis as any).procedure.applied()), applied);
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});
