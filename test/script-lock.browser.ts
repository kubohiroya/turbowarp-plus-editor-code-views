import assert from 'node:assert/strict';
import {before, after, test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {chromium} from '@playwright/test';
import {serveEditorRuntime} from '@kubohiroya/turbowarp-plus-editor-test-runtime';

let server, browser;
before(async () => {
    server = await serveEditorRuntime({script: fileURLToPath(new URL('./browser/multiview-sync.page.ts', import.meta.url))});
    browser = await chromium.launch({headless: true});
});
after(async () => {await browser?.close(); await server?.close();});

/** The items the code area's menu offers on a block, without showing the menu. */
const menuScript = () => {
    (globalThis as any).menuTexts = (id: string) => {
        const {workspace} = (globalThis as any).syncFixture;
        const Blockly = (globalThis as any).Blockly;
        const show = Blockly.ContextMenu.show;
        let options: any[] = [];
        Blockly.ContextMenu.show = (_event, items) => {options = items;};
        try {
            workspace.getBlockById(id).showContextMenu_({clientX: 0, clientY: 0, preventDefault() {}, stopPropagation() {}});
        } finally {Blockly.ContextMenu.show = show;}
        return options;
    };
    /** Whether a new block could snap below a block, and below the new one the block's stack. */
    (globalThis as any).snapsBelow = (id: string) => {
        const {workspace} = (globalThis as any).syncFixture;
        const Blockly = (globalThis as any).Blockly;
        Blockly.Events.disable();
        try {
            const free = workspace.newBlock('looks_show');
            free.initSvg();
            free.render();
            const last = workspace.getBlockById(id).nextConnection;
            const result = {into: free.previousConnection.isConnectionAllowed(last, Infinity),
                from: last.isConnectionAllowed(free.previousConnection, Infinity)};
            free.dispose(false);
            return result;
        } finally {Blockly.Events.enable();}
    };
};

async function open() {
    const page = await browser.newPage();
    await page.goto(server.url);
    await page.evaluate(() => (globalThis as any).setupMultiview(false));
    await page.evaluate(menuScript);
    // The code previews of the fixture lie over the workspace; only the workspace is pointed at here.
    await page.evaluate(() => document.querySelectorAll<HTMLElement>('[data-sync-pane]').forEach(pane => {pane.hidden = true;}));
    return page;
}

test('the hat menu offers to lock a script right below folding, and a locked script refuses edits', async () => {
    const page = await open();
    try {
        const texts = await page.evaluate(() => (globalThis as any).menuTexts('start').map(option => option.text));
        const fold = texts.indexOf('Fold This Script');
        assert.ok(fold >= 0, texts.join(', '));
        assert.equal(texts[fold + 1], 'Lock Changes to This Script');

        const state = await page.evaluate(async () => {
            const f = (globalThis as any).syncFixture;
            const option = (globalThis as any).menuTexts('start').find(item => item.text === 'Lock Changes to This Script');
            option.callback();
            await f.flush();
            const block = (id: string) => f.workspace.getBlockById(id);
            const field = block('send-menu').getField('BROADCAST_OPTION');
            return {
                saved: f.vm.editingTarget.blocks._blocks.start.mutation?.['tw-plus-locked'],
                hat: {movable: block('start').isMovable(), deletable: block('start').isDeletable(), editable: block('start').isEditable()},
                body: ['call-1', 'call-2', 'send', 'wait'].map(id =>
                    ({movable: block(id).isMovable(), deletable: block(id).isDeletable(), editable: block(id).isEditable()})),
                fieldEditable: field.isCurrentlyEditable(),
                belowAllowed: (globalThis as any).snapsBelow('wait'),
                otherBelowAllowed: (globalThis as any).snapsBelow('unrelated-body'),
                mark: Boolean(block('start').getSvgRoot().querySelector(':scope > [data-tw-plus-locked-mark]')),
                otherMovable: block('unrelated-body').isMovable(),
                menu: (globalThis as any).menuTexts('start').map(item => item.text),
                errors: f.errors
            };
        });
        assert.equal(state.saved, 'true');
        assert.deepEqual(state.hat, {movable: true, deletable: false, editable: false});
        for (const body of state.body) assert.deepEqual(body, {movable: false, deletable: false, editable: false});
        assert.equal(state.fieldEditable, false);
        assert.deepEqual(state.belowAllowed, {into: false, from: false}, 'nothing snaps below a locked script, nor it below anything');
        assert.deepEqual(state.otherBelowAllowed, {into: true, from: true});
        assert.equal(state.mark, true);
        assert.equal(state.otherMovable, true, 'other scripts stay editable');
        assert.ok(state.menu.includes('Fold This Script'), 'a locked script can still be folded');
        assert.ok(state.menu.includes('Unlock Changes to This Script'));
        assert.deepEqual(state.errors, []);
    } finally {await page.close();}
});

test('dragging a block of a locked script moves the whole script, and unlocking gives back the edits', async () => {
    const page = await open();
    try {
        const flags = () => page.evaluate(() => {
            const {workspace} = (globalThis as any).syncFixture;
            return workspace.getBlockById('definition').getDescendants(false)
                .map(block => [block.id, block.editable_, block.deletable_, block.movable_]);
        });
        const original = await flags();
        await page.evaluate(async () => {
            const f = (globalThis as any).syncFixture;
            (globalThis as any).menuTexts('definition').find(item => item.text === 'Lock Changes to This Script').callback();
            (globalThis as any).menuTexts('start').find(item => item.text === 'Lock Changes to This Script').callback();
            await f.flush();
        });
        const box = await page.evaluate(() => {
            const rect = (globalThis as any).syncFixture.workspace.getBlockById('call-2').getSvgRoot()
                .querySelector(':scope > .blocklyPath').getBoundingClientRect();
            return {x: rect.left + 12, y: rect.top + rect.height / 2};
        });
        const before = await page.evaluate(() => (globalThis as any).syncFixture.workspace.getBlockById('start').getRelativeToSurfaceXY());
        await page.mouse.move(box.x, box.y);
        await page.mouse.down();
        await page.mouse.move(box.x + 40, box.y + 30, {steps: 5});
        await page.mouse.move(box.x + 80, box.y + 60, {steps: 5});
        await page.mouse.up();
        const after = await page.evaluate(async () => {
            const f = (globalThis as any).syncFixture;
            await f.flush();
            const start = f.workspace.getBlockById('start');
            return {position: start.getRelativeToSurfaceXY(), parent: f.workspace.getBlockById('call-2').getParent()?.id,
                vmParent: f.vm.editingTarget.blocks._blocks['call-2'].parent};
        });
        assert.ok(after.position.x - before.x > 40 && after.position.y - before.y > 30,
            `the script moved as a whole: ${JSON.stringify([before, after.position])}`);
        assert.equal(after.parent, 'call-1');
        assert.equal(after.vmParent, 'call-1');

        const unlocked = await page.evaluate(async () => {
            const f = (globalThis as any).syncFixture;
            for (const id of ['start', 'definition']) {
                (globalThis as any).menuTexts(id).find(item => item.text === 'Unlock Changes to This Script').callback();
            }
            await f.flush();
            const block = (id: string) => f.workspace.getBlockById(id);
            return {
                mutation: f.vm.editingTarget.blocks._blocks.start.mutation,
                body: {movable: block('call-2').isMovable(), deletable: block('call-2').isDeletable(), editable: block('call-2').isEditable()},
                hatDeletable: block('start').isDeletable(),
                belowAllowed: (globalThis as any).snapsBelow('wait'),
                mark: Boolean(block('start').getSvgRoot().querySelector(':scope > [data-tw-plus-locked-mark]')),
                errors: f.errors
            };
        });
        assert.deepEqual(unlocked.errors, []);
        assert.equal(unlocked.mutation, undefined, 'an unlocked hat saves as it did before');
        assert.deepEqual(unlocked.body, {movable: true, deletable: true, editable: true});
        assert.equal(unlocked.hatDeletable, true);
        assert.deepEqual(unlocked.belowAllowed, {into: true, from: true});
        assert.deepEqual(await flags(), original, 'unlocking gives every block of a function back what it allowed');
        assert.equal(unlocked.mark, false);
        assert.deepEqual(unlocked.errors, []);
    } finally {await page.close();}
});

test('the lock survives a reload of the workspace and shows in Japanese', async () => {
    const page = await open();
    try {
        const state = await page.evaluate(async () => {
            const f = (globalThis as any).syncFixture;
            (globalThis as any).Blockly.ScratchMsgs.currentLocale_ = 'ja';
            const texts = (globalThis as any).menuTexts('start').map(item => item.text);
            (globalThis as any).menuTexts('start').find(item => item.text === 'このスクリプトの変更をロックする').callback();
            await f.flush();
            f.vm.emitWorkspaceUpdate();
            await f.flush();
            // Scratch Blocks shows the connections of loaded scripts again a moment after the load.
            await new Promise(resolve => setTimeout(resolve, 50));
            await f.flush();
            return {texts, movable: f.workspace.getBlockById('call-1').isMovable(),
                belowAllowed: (globalThis as any).snapsBelow('wait'),
                mark: Boolean(f.workspace.getBlockById('start').getSvgRoot().querySelector(':scope > [data-tw-plus-locked-mark]'))};
        });
        const fold = state.texts.indexOf('このスクリプトを折りたたむ');
        assert.equal(state.texts[fold + 1], 'このスクリプトの変更をロックする');
        assert.equal(state.movable, false);
        assert.deepEqual(state.belowAllowed, {into: false, from: false});
        assert.equal(state.mark, true);
    } finally {await page.close();}
});

test('a practice pane reports each lock change once with the affected hat', async () => {
    const page = await open();
    try {
        const actions = await page.evaluate(async () => {
            const {workspace, flush} = (globalThis as any).syncFixture;
            const pane = workspace.getInjectionDiv();
            const events: unknown[] = [];
            pane.setAttribute('data-tw-layout-practice', 'lock');
            pane.addEventListener('tw-plus-layout-action', (e: CustomEvent) => events.push(e.detail));
            const change = (label: string) => (globalThis as any).menuTexts('start').find(item => item.text === label).callback;
            const lock = change('Lock Changes to This Script');
            lock();
            lock();
            await flush();
            pane.setAttribute('data-tw-layout-practice', 'unlock');
            change('Unlock Changes to This Script')();
            return events;
        });
        assert.deepEqual(actions, [{action: 'lock', ids: ['start']}, {action: 'unlock', ids: ['start']}]);
    } finally {await page.close();}
});
