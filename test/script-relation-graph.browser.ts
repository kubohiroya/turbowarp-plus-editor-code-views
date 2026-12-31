import assert from 'node:assert/strict';
import {after, before, test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {chromium, type Browser} from '@playwright/test';
import {serveEditorRuntime} from '@kubohiroya/turbowarp-plus-editor-test-runtime';

let server: Awaited<ReturnType<typeof serveEditorRuntime>>;
let browser: Browser;
before(async () => {
    server = await serveEditorRuntime({script: fileURLToPath(new URL('./browser/script-relation-graph.page.ts', import.meta.url))});
    browser = await chromium.launch({headless: true});
});
after(async () => {await browser?.close(); await server?.close();});

const ID = 'kubohiroyanamedfunctions';
const menuCall = (id: string) => `<block type="${ID}_callFunctionFromMenu" id="${id}"><field name="FUNCTION">${'1'.repeat(32)}:jump</field>` +
    '<value name="ARGS"><shadow type="text"><field name="TEXT">{}</field></shadow></value></block>';
const send = (id: string) => `<block type="event_broadcast" id="${id}"><value name="BROADCAST_INPUT"><shadow type="event_broadcast_menu">` +
    '<field name="BROADCAST_OPTION" id="go-id" variabletype="broadcast_msg">go</field></shadow></value></block>';

test('a script without a hat is titled by the text of its top block in the calls panel', async () => {
    const page = await browser.newPage();
    try {
        await page.goto(server.url);
        await page.evaluate(() => (globalThis as any).setupGraph());
        await page.evaluate(xml => (globalThis as any).graph.load(xml), [
            `<block type="event_whenflagclicked" id="flag"><next>${send('under-flag')}</next></block>`,
            menuCall('loose-call'),
            send('loose-send'),
            `<block type="control_repeat" id="loose-repeat"><value name="TIMES"><shadow type="math_whole_number"><field name="NUM">10</field></shadow></value>` +
                `<statement name="SUBSTACK">${send('inside')}</statement></block>`,
            `<block type="looks_say" id="nested"><value name="MESSAGE"><shadow type="text"><field name="TEXT"></field></shadow>${menuCall('nested-call')}</value></block>`
        ].join(''));
        const titles = {flag: 'when green flag clicked', 'loose-call': 'call jump with {}', 'loose-send': 'broadcast go',
            'loose-repeat': 'repeat 10', nested: 'say call jump with {}'};
        assert.deepEqual(await page.evaluate(() => (globalThis as any).graph.titles()), titles);
        // In a sprite that is not edited the menu does not know the function, and has only its `id:name`.
        await page.evaluate(() => {(globalThis as any).graph.listed = false;});
        assert.deepEqual(await page.evaluate(() => (globalThis as any).graph.titles()), titles);
        assert.equal((await page.evaluate(() => (globalThis as any).graph.titlesWithoutDefinitions()))['loose-call'], 'jump');
        assert.deepEqual(await page.evaluate(() => (globalThis as any).graph.hats()), [['flag', 'when green flag clicked', true]],
            'the list of hat scripts still has hats only');
    } finally {
        await page.close();
    }
});
