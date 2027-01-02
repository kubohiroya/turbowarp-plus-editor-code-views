import assert from 'node:assert/strict';
import {after, before, test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {chromium, type Browser} from '@playwright/test';
import {serveEditorRuntime} from '@kubohiroya/turbowarp-plus-editor-test-runtime';

let server: Awaited<ReturnType<typeof serveEditorRuntime>>;
let browser: Browser;
before(async () => {
    server = await serveEditorRuntime({script: fileURLToPath(new URL('./browser/block-text-width.page.ts', import.meta.url))});
    browser = await chromium.launch({headless: true,
        ...(process.env.TWPE_CHROME_EXECUTABLE ? {executablePath: process.env.TWPE_CHROME_EXECUTABLE} : {})});
});
after(async () => {await browser?.close(); await server?.close();});

type Opened = {layouts: number; widths: Record<string, number>};

test('canvas widths match the SVG layout\'s, without an SVG text layout', async () => {
    const page = await browser.newPage({viewport: {width: 1000, height: 700}});
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    try {
        await page.goto(server.url);
        await page.evaluate(count => (globalThis as any).setupTextWidth(count), 600);
        const svg: Opened = await page.evaluate(() => (globalThis as any).textWidth.openSvg());
        await page.evaluate(() => (globalThis as any).textWidth.install());
        const canvas: Opened = await page.evaluate(() => (globalThis as any).textWidth.openStage());
        await page.evaluate(() => (globalThis as any).textWidth.restore());

        const ids = Object.keys(svg.widths);
        assert.equal(ids.length, 600);
        assert.deepEqual(Object.keys(canvas.widths).sort(), ids.sort());
        // On macOS the two agree within a pixel. Linux picks its CJK fallback per glyph and
        // differs by up to about half a percent on a long label, which a block does not show.
        const apart = ids.filter(id => Math.abs(canvas.widths[id] - svg.widths[id]) > Math.max(1, svg.widths[id] / 100))
            .map(id => `${id}: canvas ${canvas.widths[id]}, SVG ${svg.widths[id]}`);
        assert.deepEqual(apart, []);
        // Each distinct text forced a layout of the workspace drawn so far; on a canvas none does.
        assert.ok(svg.layouts >= 600, `SVG layouts: ${svg.layouts}`);
        assert.equal(canvas.layouts, 0);
        assert.deepEqual(errors, []);
    } finally {
        await page.close();
    }
});
