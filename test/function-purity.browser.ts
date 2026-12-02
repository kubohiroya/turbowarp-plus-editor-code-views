import assert from 'node:assert/strict';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {chromium} from '@playwright/test';
import {serveEditorRuntime} from '@kubohiroya/turbowarp-plus-editor-test-runtime';

const mark = '[data-tw-plus-pure-function]';
const nativeMark = (id: string) => `#workspace [data-id="${id}"] > ${mark}`;

test('function marks follow an edited callee, undo and redo, and appear in the serial view', async () => {
    const server = await serveEditorRuntime({script: fileURLToPath(new URL('./browser/function-purity.page.ts', import.meta.url))});
    try {
        const browser = await chromium.launch({headless: true});
        try {
            const page = await browser.newPage();
            page.setDefaultTimeout(5000);
            await page.goto(server.url);
            await page.evaluate(() => (globalThis as any).setupPurity());
            assert.equal(await page.locator(nativeMark('definition')).count(), 0, 'recursive callee');
            assert.equal(await page.locator(nativeMark('call-1')).count(), 0);
            await page.evaluate(() => (globalThis as any).purityFixture.detachRecursive());
            const definition = page.locator(nativeMark('definition'));
            await definition.waitFor({state: 'attached'});
            assert.deepEqual(await definition.evaluate(mark => {
                const text = mark.parentElement!.querySelector(':scope > text.blocklyText')!;
                const label = text.getBoundingClientRect();
                const {left, bottom} = mark.getBoundingClientRect();
                return {
                    label: text.textContent?.trim(),
                    alignedLeft: Math.abs(left - label.left) < 1,
                    gapAbove: label.top - bottom > 0 && label.top - bottom < 4,
                    whiteCircle: mark.querySelector('circle')?.getAttribute('fill') === '#fff',
                    greenCheck: mark.querySelector('path')?.getAttribute('stroke') === '#087a44'
                };
            }), {label: 'define', alignedLeft: true, gapAbove: true, whiteCircle: true, greenCheck: true});
            assert.equal(await page.locator(nativeMark('call-1')).getAttribute('aria-label'), 'Pure function');
            assert.equal(await page.locator(nativeMark('call-2')).count(), 1);
            assert.equal(await page.locator(nativeMark('send')).count(), 0);
            assert.equal(await page.evaluate(() => (globalThis as any).Blockly.Xml.domToText(
                (globalThis as any).Blockly.Xml.workspaceToDom((globalThis as any).purityFixture.workspace)
            ).includes('data-tw-plus-pure-function')), false);
            const snapshots = await page.evaluate(() => (globalThis as any).purityFixture.updates('a'));
            assert.ok(snapshots.some(message => message.pureFunctionBlocks?.includes('call-1')));

            await page.evaluate(() => (globalThis as any).purityFixture.undo());
            assert.equal(await page.evaluate(() => (globalThis as any).purityFixture.target.blocks._blocks.definition.next), 'recursive');
            await page.locator(nativeMark('definition')).waitFor({state: 'detached'});
            assert.equal(await page.locator(nativeMark('call-1')).count(), 0);
            await page.evaluate(async () => {
                const {undo, setLayout} = (globalThis as any).purityFixture;
                document.documentElement.lang = 'ja';
                await undo(true);
                setLayout('z');
            });
            const projected = page.locator(`#workspace [data-script-view-block="definition"] ${mark}`);
            await projected.waitFor({state: 'attached'});
            assert.equal(await projected.getAttribute('aria-label'), '純粋関数');
            await page.evaluate(() => (globalThis as any).purityFixture.switchTarget());
            await projected.waitFor({state: 'detached'});
            assert.equal(await page.locator(`#workspace ${mark}`).count(), 0);
        } finally {
            await browser.close();
        }
    } finally {
        await server.close();
    }
});
