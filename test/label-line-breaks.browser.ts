import assert from 'node:assert/strict';
import {after, before, test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {chromium, type Browser} from '@playwright/test';
import {serveEditorRuntime} from '@kubohiroya/turbowarp-plus-editor-test-runtime';

let server: Awaited<ReturnType<typeof serveEditorRuntime>>;
let browser: Browser;
before(async () => {
    server = await serveEditorRuntime({script: fileURLToPath(new URL('./browser/label-line-breaks.page.ts', import.meta.url))});
    browser = await chromium.launch({headless: true,
        ...(process.env.TWPE_CHROME_EXECUTABLE ? {executablePath: process.env.TWPE_CHROME_EXECUTABLE} : {})});
});
after(async () => {await browser?.close(); await server?.close();});

async function open(installed: boolean, rtl = false) {
    const page = await browser.newPage({viewport: {width: 1100, height: 760}});
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(server.url);
    await page.evaluate(([on, right]) => (globalThis as any).setup(on, right), [installed, rtl] as const);
    await page.waitForTimeout(100);
    const call = (name: string, ...args: unknown[]) =>
        page.evaluate(([method, values]) => (globalThis as any).fixture[method as string](...values as unknown[]), [name, args] as const);
    if (process.env.SHOTS) await page.screenshot({path: `${process.env.SHOTS}/lines-${installed}-${rtl}.png`});
    return {page, errors, call};
}

for (const rtl of [false, true]) test(`words after a break start a new line${rtl ? ', from right to left' : ''}`, async () => {
    const {page, errors, call} = await open(true, rtl);
    const words = await call('words', 'page');
    const outline = await call('outline', 'page');
    assert.equal(words['from these'].left < words['build page'].left, rtl);
    const start = rtl ? 'right' : 'left';
    assert.ok(words.head.top > words['build page'].bottom, 'head is below the first line');
    assert.ok(Math.abs(words.head[start] - words.body[start]) < 1, 'head starts where body does');
    assert.ok(Math.abs(words['from these'].middle - words['build page'].middle) < 1, 'the first line stays together');
    for (const id of ['page', 'inner', 'three']) {
        const own = await call('outline', id);
        for (const item of await call('held', id)) {
            assert.ok(item.distance < 0.01, `${id} ${item.name} stays connected`);
            if (!item.name.startsWith('SUBSTACK')) {
                assert.ok(item.left >= own.left && item.right <= own.right && item.top >= own.top && item.bottom <= own.bottom, `${id} ${item.name} is inside`);
            }
        }
    }
    const held = Object.fromEntries((await call('held', 'page')).map((item: any) => [item.name, item]));
    assert.ok(Math.abs(held.TITLE.middle - words.head.middle) < 1, 'the argument is on the line of its words');
    assert.ok(held.SUBSTACK.top >= words.head.bottom && held.SUBSTACK.top < words.body.top && held.SUBSTACK.bottom <= words.body.middle, 'the branch follows the last line');
    assert.ok((await call('outline', 'three')).top >= outline.bottom - 20, 'the next block is below');
    const three = await call('words', 'three');
    assert.ok(three.one.bottom < three.two.top && three.two.bottom < three.three.top, 'a block has as many lines as its message');
    assert.ok((await call('size', 'page')).width < (await call('size', 'plain')).width, 'the block is narrower than on one line');
    assert.deepEqual(errors, []);
    await page.close();
});

test('a reporter, and blocks without a break, are drawn as before', async () => {
    const [on, off] = [await open(true), await open(false)];
    assert.equal(await on.call('path', 'plain'), await off.call('path', 'plain'));
    assert.equal(await on.call('path', 'second'), await off.call('path', 'second'));
    const words = await on.call('words', 'alone');
    assert.ok(Math.abs(words.one.middle - words.two.middle) < 1);
    assert.equal(await on.call('path', 'alone'), await on.call('path', 'same'), 'a break in a reporter is a space');
    const plain = await off.call('words', 'page');
    assert.equal(Object.keys(plain).length, 3, 'without this the message stays on one line');
    for (const {page, errors} of [on, off]) {
        assert.deepEqual(errors, []);
        await page.close();
    }
});

test('arguments connected on the right keep their own lines', async () => {
    const {page, errors, call} = await open(true);
    const [id, layout] = await call('external', 'three');
    assert.equal(layout, 'external');
    const [held, outline] = [await call('held', id), await call('outline', id)];
    assert.equal(held.length, 2);
    for (const item of held) {
        assert.ok(item.distance < 0.01, item.name);
        assert.ok(item.right > outline.right, `${item.name} sticks out of the right edge`);
    }
    if (process.env.SHOTS) await page.screenshot({path: `${process.env.SHOTS}/lines-external.png`});
    assert.deepEqual(errors, []);
    await page.close();
});
