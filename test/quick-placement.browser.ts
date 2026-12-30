// Loads scripts with real Scratch Blocks and compares where everything is with the way Scratch Blocks places it.
import assert from 'node:assert/strict';
import {after, before, test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {chromium, type Browser} from '@playwright/test';
import {serveEditorRuntime} from '@kubohiroya/turbowarp-plus-editor-test-runtime';

let server: Awaited<ReturnType<typeof serveEditorRuntime>>;
let browser: Browser;
before(async () => {
    server = await serveEditorRuntime({script: fileURLToPath(new URL('./browser/script-selection.page.ts', import.meta.url))});
    browser = await chromium.launch({headless: true,
        ...(process.env.TWPE_CHROME_EXECUTABLE ? {executablePath: process.env.TWPE_CHROME_EXECUTABLE} : {})});
});
after(async () => {await browser?.close(); await server?.close();});

test('scripts load with every block and connection where Scratch Blocks puts it', async () => {
    const page = await browser.newPage({viewport: {width: 1400, height: 800}});
    try {
        const errors: string[] = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.goto(server.url);
        const result = await page.evaluate(async () => {
            await (globalThis as any).setup();
            const {Blockly, fixture} = globalThis as any;
            const {workspace, settle, nativeDomToBlock} = fixture;
            const number = (name: string, value: number) => `<value name="${name}"><shadow type="math_number"><field name="NUM">${value}</field></shadow></value>`;
            const scripts = [
                // Nested reporters, a loop with two branches, blocks after it, a comment and a collapsed block.
                `<block type="event_whenflagclicked" x="70" y="33"><next><block type="motion_movesteps">` +
                `<value name="STEPS"><shadow type="math_number"><field name="NUM">10</field></shadow>` +
                `<block type="operator_add">${number('NUM1', 1)}<value name="NUM2"><shadow type="math_number"><field name="NUM">2</field></shadow>` +
                `<block type="operator_random">${number('FROM', 1)}${number('TO', 12345678)}</block></value></block></value>` +
                `<next><block type="control_if_else"><value name="CONDITION"><block type="operator_not"><value name="OPERAND">` +
                `<block type="sensing_mousedown"/></value></block></value>` +
                `<statement name="SUBSTACK"><block type="control_repeat"><value name="TIMES"><shadow type="math_whole_number"><field name="NUM">10</field></shadow></value>` +
                `<statement name="SUBSTACK"><block type="looks_show"><comment pinned="true" h="80" w="120" x="400" y="90">note</comment><next><block type="looks_hide"/></next></block></statement></block></statement>` +
                `<statement name="SUBSTACK2"><block type="looks_hide"/></statement>` +
                `<next><block type="looks_show" collapsed="true"><next><block type="control_stop"><field name="STOP_OPTION">all</field></block></next></block></next>` +
                `</block></next></block></next></block>`,
                `<block type="operator_join" x="-20" y="400"><value name="STRING1"><shadow type="text"><field name="TEXT">apple</field></shadow></value></block>`,
                `<block type="control_forever"></block>`
            ];
            const load = async (domToBlock: (xml: Element, workspace: unknown) => any, xml: string) => {
                workspace.clear();
                const element = Blockly.Xml.textToDom(`<xml>${xml}</xml>`).firstChild;
                const top = domToBlock(element, workspace);
                top.moveBy(Number(element.getAttribute('x')), Number(element.getAttribute('y')));
                const read = () => top.getDescendants(true).map((block: any) => ({type: block.type,
                    at: block.getRelativeToSurfaceXY(), transform: block.getSvgRoot().getAttribute('transform'),
                    connections: block.getConnections_(true).map((connection: any) => [connection.x_, connection.y_]),
                    icons: block.getIcons().map((icon: any) => icon.iconXY_ && [icon.iconXY_.x, icon.iconXY_.y])}));
                const placed = JSON.stringify(read());
                await settle();
                const found = top.getDescendants(true).flatMap((block: any) => block.getConnections_(true)).every((connection: any) => connection.inDB_);
                // Drawing the blocks again finds nothing to move.
                for (const block of top.getDescendants(false).reverse()) block.render(false);
                return {placed, found, again: JSON.stringify(read()) === placed};
            };
            const results = [];
            for (const xml of scripts) {
                const native = await load(nativeDomToBlock, xml);
                const quick = await load(Blockly.Xml.domToBlock, xml);
                results.push({same: native.placed === quick.placed, native: native.placed === quick.placed ? '' : native.placed,
                    quick: native.placed === quick.placed ? '' : quick.placed, found: quick.found, again: quick.again});
            }
            return results;
        });
        for (const entry of result) assert.deepEqual(entry, {same: true, native: '', quick: '', found: true, again: true});
        assert.equal(result.length, 3);
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});

test('loading a long script does not look up each block through all blocks above it', async () => {
    const page = await browser.newPage({viewport: {width: 1400, height: 800}});
    try {
        await page.goto(server.url);
        const lookups = await page.evaluate(async () => {
            await (globalThis as any).setup();
            const {Blockly, fixture: {workspace, settle, bridge: _bridge}} = globalThis as any;
            const count = async (length: number) => {
                let xml = '';
                for (let index = 0; index < length; index++) xml = `<block type="looks_show">${xml && `<next>${xml}</next>`}</block>`;
                let calls = 0;
                const {getRelativeXY} = Blockly.utils;
                Blockly.utils.getRelativeXY = (...args: unknown[]) => {calls++; return getRelativeXY(...args);};
                try {
                    Blockly.Xml.clearWorkspaceAndLoadFromXml(Blockly.Xml.textToDom(`<xml>${xml}</xml>`), workspace);
                } finally {Blockly.utils.getRelativeXY = getRelativeXY;}
                await settle();
                return calls;
            };
            return [await count(50), await count(400)];
        });
        assert.ok(lookups[1] < 2000, `400 blocks took ${lookups[1]} lookups, 50 took ${lookups[0]}`);
    } finally {await page.close();}
});
