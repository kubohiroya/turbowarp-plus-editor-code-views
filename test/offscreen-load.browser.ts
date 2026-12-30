// Loads a workspace with real Scratch Blocks and checks which scripts the browser has to style.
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

test('scripts load as outside the view, and those in view are shown before the next paint', async () => {
    const page = await browser.newPage({viewport: {width: 1400, height: 800}});
    try {
        const errors: string[] = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.goto(server.url);
        const result = await page.evaluate(async () => {
            await (globalThis as any).setup();
            const {Blockly, fixture} = globalThis as any;
            const {workspace, settle} = fixture;
            const xml = Blockly.Xml.textToDom(`<xml>
                <block type="looks_show" id="near" x="40" y="40"><next><block type="looks_hide" id="near-body"></block></next></block>
                <block type="looks_show" id="far" x="40" y="9000"><next><block type="looks_hide" id="far-body"></block></next></block>
            </xml>`);
            const hidden = (id: string) => getComputedStyle(workspace.getBlockById(id).getSvgRoot()).display === 'none';
            const states = () => ({near: hidden('near'), far: hidden('far')});
            const seen: Record<string, unknown> = {};
            // The workspace measures itself for its scrollbars at the end of the load, which makes the browser style it.
            const resize = workspace.setResizesEnabled;
            workspace.setResizesEnabled = function (enabled: boolean) {
                if (enabled && workspace.getBlockById('far') && !seen.measured) seen.measured = states();
                return resize.call(this, enabled);
            };
            Blockly.Xml.clearWorkspaceAndLoadFromXml(xml, workspace);
            delete workspace.setResizesEnabled;
            await Promise.resolve();
            seen.painted = states();
            seen.size = workspace.getBlockById('far').getHeightWidth().height > 0;
            workspace.translate(310, -8900);
            // A script that leaves the view is hidden once the view rests.
            await settle();
            await new Promise(resolve => setTimeout(resolve, 500));
            seen.scrolled = states();
            // A single new block, such as one dragged from the palette, is drawn at once.
            const added = Blockly.Xml.domToBlock(Blockly.Xml.textToDom('<xml><block type="looks_show" id="new"></block></xml>').firstChild, workspace);
            seen.added = hidden(added.id);
            return seen;
        });
        assert.deepEqual(result, {
            measured: {near: true, far: true}, painted: {near: false, far: true}, size: true,
            scrolled: {near: true, far: false}, added: false
        });
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});
