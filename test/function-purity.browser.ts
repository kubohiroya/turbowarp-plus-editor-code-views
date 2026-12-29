import assert from 'node:assert/strict';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {chromium} from '@playwright/test';
import {serveEditorRuntime} from '@kubohiroya/turbowarp-plus-editor-test-runtime';

const mark = '[data-tw-plus-pure-function]';
const note = '[data-tw-plus-conversion-note]';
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
            const noted = page.locator(`#workspace [data-id="call-1"] > ${note}`);
            await noted.waitFor({state: 'attached'});
            assert.equal(await page.locator(`#workspace ${note}`).count(), 1, 'a note on a missing block is left out');
            assert.deepEqual(await noted.evaluate(mark => {
                const outline = mark.parentElement!.querySelector(':scope > .blocklyPath')!.getBoundingClientRect();
                const box = mark.querySelector('circle')!.getBoundingClientRect();
                return {title: mark.querySelector('title')?.textContent, label: mark.getAttribute('aria-label'),
                    atStart: Math.abs(box.left + box.width / 2 - outline.left - 24) < 1 && Math.abs(box.top + box.height / 2 - outline.top) < 2};
            }), {title: 'en: cannot be converted', label: 'en: cannot be converted', atStart: true});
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
            assert.equal(await noted.count(), 1, 'both marks fit on one block');
            assert.equal(await page.locator(nativeMark('call-2')).count(), 1);
            assert.equal(await page.locator(nativeMark('send')).count(), 0);
            assert.equal(await page.evaluate(() => (globalThis as any).Blockly.Xml.domToText(
                (globalThis as any).Blockly.Xml.workspaceToDom((globalThis as any).purityFixture.workspace)
            ).includes('data-tw-plus-pure-function')), false);
            const snapshots = await page.evaluate(() => (globalThis as any).purityFixture.updates('a'));
            assert.ok(snapshots.some(message => message.pureFunctionBlocks?.includes('call-1')));
            assert.ok(snapshots.some(message => message.conversionNotes?.some(({blockId}: {blockId: string}) => blockId === 'call-1')));

            // Notes of another reason share the mark of the block. Alone, a caution is hollow.
            const setNotes = (notes: unknown[]) => page.evaluate(given => (globalThis as any).purityFixture.setEnvironmentNotes(given), notes);
            await setNotes([{blockId: 'call-1', message: 'elsewhere', level: 'caution'}, {blockId: 'call-2', message: 'elsewhere', level: 'caution'}]);
            const other = page.locator(`#workspace [data-id="call-2"] > ${note}`);
            await other.waitFor({state: 'attached'});
            const seen = (item: typeof noted) => item.evaluate(mark => [mark.getAttribute('aria-label'), mark.querySelector('circle')!.getAttribute('fill')]);
            assert.deepEqual([await noted.count(), await seen(noted), await seen(other)],
                [1, ['en: cannot be converted\nelsewhere', '#b3261e'], ['elsewhere', '#fff']]);
            if (process.env.SCREENSHOT) await page.screenshot({path: process.env.SCREENSHOT});
            assert.ok((await page.evaluate(() => (globalThis as any).purityFixture.updates('a', 'relations')))
                .some((message: any) => message.conversionNotes?.some((item: any) => item.reason === 'environment' && item.level === 'caution')));
            await setNotes([]);
            await other.waitFor({state: 'detached'});
            assert.deepEqual(await seen(noted), ['en: cannot be converted', '#b3261e']);

            await page.evaluate(() => {
                (globalThis as any).purityFixture.clearNotes();
                (globalThis as any).purityFixture.vm.runtime.emit('PROJECT_CHANGED');
            });
            await noted.waitFor({state: 'detached'});
            assert.equal(await page.locator(nativeMark('call-1')).count(), 1);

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
