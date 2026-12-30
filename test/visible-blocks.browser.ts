// Scrolls, edits and drags long scripts in real Scratch Blocks and checks which blocks the browser paints.
import assert from 'node:assert/strict';
import {after, before, test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {chromium, type Browser, type Page} from '@playwright/test';
import {serveEditorRuntime} from '@kubohiroya/turbowarp-plus-editor-test-runtime';

let server: Awaited<ReturnType<typeof serveEditorRuntime>>;
let browser: Browser;
before(async () => {
    server = await serveEditorRuntime({script: fileURLToPath(new URL('./browser/script-selection.page.ts', import.meta.url))});
    browser = await chromium.launch({headless: true,
        ...(process.env.TWPE_CHROME_EXECUTABLE ? {executablePath: process.env.TWPE_CHROME_EXECUTABLE} : {})});
});
after(async () => {await browser?.close(); await server?.close();});

/** Loads a script of 150 rows: a hat, then `move` blocks that each hold a reporter, one in a loop. */
async function open(run: (page: Page) => Promise<void>) {
    const page = await browser.newPage({viewport: {width: 1400, height: 800}});
    try {
        const errors: string[] = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.goto(server.url);
        await page.evaluate(async () => {
            await (globalThis as any).setup();
            const {Blockly, fixture} = globalThis as any;
            const {workspace, settle} = fixture;
            const move = (index: number, next: string) => `<block type="motion_movesteps" id="row${index}"><value name="STEPS">` +
                `<shadow type="math_number"><field name="NUM">1</field></shadow><block type="operator_add" id="sum${index}"/></value>${next}</block>`;
            let xml = '';
            for (let index = 149; index >= 0; index--) {
                const next = xml && `<next>${xml}</next>`;
                xml = index === 100 ? `<block type="control_forever" id="loop"><statement name="SUBSTACK">${move(index, next)}</statement></block>` :
                    move(index, next);
            }
            Blockly.Xml.clearWorkspaceAndLoadFromXml(Blockly.Xml.textToDom(
                `<xml><block type="event_whenflagclicked" id="hat" x="40" y="40"><next>${xml}</next></block>` +
                '<block type="looks_show" id="other" x="500" y="60"/></xml>'), workspace);
            await settle();
            workspace.clearUndo();
            const block = (id: string) => workspace.getBlockById(id);
            const shape = (id: string) => block(id).getSvgRoot().querySelector(':scope > .blocklyPath');
            const painted = (id: string) => getComputedStyle(shape(id)).visibility === 'visible' && shape(id).getClientRects().length > 0;
            const area = () => workspace.getParentSvg().getBoundingClientRect();
            const every = () => workspace.getAllBlocks(false).filter((item: any) => shape(item.id));
            Object.assign(globalThis, {test: {block, shape, painted, settle, workspace,
                scrollTo: async (id: string) => {workspace.translate(310, 200 - block(id).getRelativeToSurfaceXY().y * workspace.scale); await settle();},
                /** Blocks in the view that are not painted, and blocks far from it that are. */
                wrong: () => every().filter((item: any) => {
                    const rect = shape(item.id).getBoundingClientRect();
                    const box = area();
                    const inside = rect.bottom > box.top && rect.top < box.bottom;
                    const far = rect.bottom < box.top - 400 || rect.top > box.bottom + 400;
                    // A loop reaches as far as the blocks in it, but its bounds are those of its own outline.
                    // A script that just left the view is hidden once the view rests, except the long one.
                    return inside ? !painted(item.id) : far && painted(item.id) && item.getRootBlock().id !== 'other';
                }).map((item: any) => item.id),
                /** The browser gets to the blocks outside the view while the editor is idle. */
                laidOut: async () => {while (document.querySelector('[data-tw-plus-offscreen="unlaid"]')) await settle();},
                paintedCount: () => every().filter((item: any) => painted(item.id)).length}});
        });
        await run(page);
        assert.deepEqual(await page.evaluate(() => (globalThis as any).fixture.errors), []);
        assert.deepEqual(errors, []);
    } finally {await page.close();}
}

test('only the blocks of a long script near the view are painted', () => open(async page => {
    const result = await page.evaluate(async () => {
        const {test: {painted, scrollTo, wrong, paintedCount, workspace, settle, block}} = globalThis as any;
        const seen: any = {start: wrong(), first: painted('row0'), last: painted('row149'), few: paintedCount() < 120};
        await scrollTo('row70');
        seen.middle = [wrong(), painted('row0'), painted('row70'), painted('sum70'), painted('row149')];
        await scrollTo('row120');
        seen.inLoop = [wrong(), painted('row120'), painted('loop')];
        // Away from the script and back.
        const other = () => getComputedStyle(block('other').getSvgRoot()).display === 'none';
        workspace.translate(310, 9000);
        await settle();
        // The other script leaves the page once the view rests, and stays when the view is back before that.
        seen.leaving = [painted('row70'), other()];
        await scrollTo('row0');
        await new Promise(resolve => setTimeout(resolve, 500));
        seen.returned = [painted('other'), other(), wrong()];
        // It waits for as long as the view moves.
        for (let step = 0, until = performance.now() + 1500; performance.now() < until; step++) {
            workspace.translate(310, 9000 + step);
            await settle();
        }
        seen.moving = other();
        await new Promise(resolve => setTimeout(resolve, 500));
        seen.away = [paintedCount(), workspace.getBlockById('hat').intersects_];
        await scrollTo('row70');
        seen.back = [wrong(), painted('row70')];
        workspace.setScale(.4);
        await settle();
        seen.zoomed = wrong();
        return seen;
    });
    assert.deepEqual(result, {start: [], first: true, last: false, few: true, middle: [[], false, true, true, false],
        inLoop: [[], true, true], leaving: [false, false], returned: [true, false, []], moving: false, away: [0, false], back: [[], true], zoomed: []});
}));

test('the check runs before the next paint, and blocks keep their size and position while not painted', () => open(async page => {
    const result = await page.evaluate(async () => {
        const {test: {painted, shape, laidOut, workspace, block}} = globalThis as any;
        await laidOut();
        const far = shape('row149');
        const box = far.getBBox(), rect = far.getBoundingClientRect();
        const y = block('row149').getRelativeToSurfaceXY().y;
        const seen: any = {size: box.width > 0 && box.height > 0,
            place: Math.abs(rect.top - workspace.getCanvas().getScreenCTM().f - y * workspace.scale) < 2 * workspace.scale + 1};
        workspace.translate(310, 200 - block('row100').getRelativeToSurfaceXY().y);
        await Promise.resolve();
        seen.painted = painted('row100');
        return seen;
    });
    assert.deepEqual(result, {size: true, place: true, painted: true});
}));

test('a long script outside the view is laid out only when it is first shown, the blocks in the view first', () => open(async page => {
    const result = await page.evaluate(async () => {
        const {test: {painted, wrong, shape, scrollTo, laidOut, settle, workspace, block}, Blockly, fixture} = globalThis as any;
        const unlaid = () => document.querySelectorAll('.blocklyPath[data-tw-plus-offscreen="unlaid"]').length;
        const xml = Blockly.Xml.workspaceToDom(workspace);
        xml.querySelector('#hat').setAttribute('y', '9000');
        const seen: any = {};
        const load = async () => {
            workspace.translate(310, 0);
            Blockly.Xml.clearWorkspaceAndLoadFromXml(xml, workspace);
            await settle();
            await new Promise(resolve => setTimeout(resolve, 200));
        };
        await load();
        const all = unlaid();
        seen.away = [all > 300, shape('row70').getBBox().height, block('hat').getSvgRoot().classList.contains('blocklyCulled')];
        // The size of the script does not wait for that.
        seen.height = fixture.scriptBounds([block('hat').getSvgRoot()])[0].height > 5000;
        workspace.translate(310, 200 - block('row70').getRelativeToSurfaceXY().y);
        await Promise.resolve();
        seen.shown = [painted('row70'), painted('sum70'), shape('row70').getBBox().height > 0, unlaid() > all / 2, wrong()];
        await laidOut();
        seen.rest = [shape('row149').getBBox().height > 0, painted('row149'), wrong()];
        // An edit does not wait for the rest either.
        await load();
        workspace.translate(310, 200 - block('row10').getRelativeToSurfaceXY().y);
        await settle();
        block('row60').unplug();
        block('row60').moveBy(300, 50);
        seen.waiting = unlaid();
        await scrollTo('row60');
        seen.edited = [painted('row60'), wrong()];
        await scrollTo('row120');
        // The part above left the view, and is hidden once the view rests.
        await new Promise(resolve => setTimeout(resolve, 500));
        seen.scrolled = [painted('row120'), wrong()];
        return seen;
    });
    assert.deepEqual(result, {away: [true, 0, false], height: true, shown: [true, true, true, true, []],
        rest: [true, false, []], waiting: 0, edited: [true, []], scrolled: [true, []]});
}));

test('edits, moves and undo leave every block in the view painted', () => open(async page => {
    const result = await page.evaluate(async () => {
        const {test: {painted, wrong, block, workspace, settle, scrollTo, laidOut}, Blockly} = globalThis as any;
        await laidOut();
        const seen: any = {};
        // A reporter from a block outside the view, on its own beside the first blocks, then inside one of them.
        const sum = block('sum140');
        const order = () => workspace.getBlockById('hat').getDescendants(true).map((item: any) => item.id).join();
        const original = order();
        seen.before = painted('sum140');
        sum.unplug();
        sum.moveBy(400 - sum.getRelativeToSurfaceXY().x, 200 - sum.getRelativeToSurfaceXY().y);
        await settle();
        seen.alone = [painted('sum140'), wrong()];
        block('sum1').getInput('NUM1').connection.connect(sum.outputConnection);
        await settle();
        seen.inside = [painted('sum140'), wrong()];
        // Out of the view again, in a block that is not painted.
        sum.unplug();
        block('sum130').getInput('NUM1').connection.connect(sum.outputConnection);
        await settle();
        seen.gone = [painted('sum140'), wrong()];
        // The end of the script moves up when what is above it goes away.
        Blockly.Events.setGroup(true);
        block('row2').unplug();
        Blockly.Events.setGroup(false);
        block('row145').unplug();
        block('row145').moveBy(500, 300 - block('row145').getRelativeToSurfaceXY().y);
        await settle();
        seen.tail = [painted('row145'), painted('sum149'), wrong()];
        for (let count = 0; count < 20 && workspace.undoStack_.length; count++) {
            workspace.undo(false);
            await settle();
            seen.undone = wrong();
            if (seen.undone.length) break;
        }
        seen.restored = order() === original;
        await scrollTo('row149');
        seen.end = [painted('row149'), wrong()];
        return seen;
    });
    assert.deepEqual(result, {before: false, alone: [true, []], inside: [true, []], gone: [false, []],
        tail: [true, true, []], undone: [], restored: true, end: [true, []]});
}));

test('dragging a long script up brings the rest of it into the view', () => open(async page => {
    const start = await page.evaluate(() => {
        const {x, y, width, height} = (globalThis as any).test.shape('hat').getBoundingClientRect();
        return {x: x + width * .3, y: y + height * .6};
    });
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x + 20, start.y - 20, {steps: 3});
    await page.mouse.move(start.x + 20, -4000 + 4010, {steps: 4});
    const result = await page.evaluate(async () => {
        const {test: {wrong, workspace, settle}} = globalThis as any;
        // A pointer cannot leave the page here, so move the dragged script itself.
        const gesture = workspace.currentGesture_;
        const top = gesture?.blockDragger_?.draggingBlock_;
        const dragging = Boolean(top);
        const {x, y} = top.getRelativeToSurfaceXY();
        top.moveDuringDrag({x, y: y - 3000});
        await Promise.resolve();
        const during = wrong();
        top.moveDuringDrag({x, y});
        await settle();
        return {dragging, during, back: wrong()};
    });
    await page.mouse.up();
    assert.deepEqual(result, {dragging: true, during: [], back: []});
    assert.deepEqual(await page.evaluate(async () => {await (globalThis as any).test.settle(); return (globalThis as any).test.wrong();}), []);
}));

test('copies of a script are complete', () => open(async page => {
    const result = await page.evaluate(() => {
        const {test: {block}, fixture: {uncull, scriptBounds}} = globalThis as any;
        const root = block('hat').getSvgRoot();
        const marks = (element: Element) => element.querySelectorAll('[data-tw-plus-offscreen]').length;
        const copy = root.cloneNode(true);
        uncull(copy);
        return {marked: marks(root) > 0, left: marks(copy), whole: scriptBounds([root])[0].height > 5000};
    });
    assert.deepEqual(result, {marked: true, left: 0, whole: true});
}));
