import assert from 'node:assert/strict';
import {after, before, test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {chromium, expect, type Browser, type Page} from '@playwright/test';
import {serveEditorRuntime} from '@kubohiroya/turbowarp-plus-editor-test-runtime';

let server: Awaited<ReturnType<typeof serveEditorRuntime>>;
let browser: Browser;
before(async () => {
    server = await serveEditorRuntime({script: fileURLToPath(new URL('./browser/script-editor-menu.page.ts', import.meta.url))});
    browser = await chromium.launch({headless: true,
        ...(process.env.TWPE_CHROME_EXECUTABLE ? {executablePath: process.env.TWPE_CHROME_EXECUTABLE} : {})});
});
after(async () => {await browser?.close(); await server?.close();});

const open = async (locale = 'ja') => {
    const page = await browser.newPage({viewport: {width: 1200, height: 760}});
    await page.goto(server.url);
    await page.evaluate(value => (globalThis as any).setupScriptMenu(value), locale);
    return page;
};
const show = (page: Page, id: string) => page.evaluate(value => (globalThis as any).menuFixture.show(value), id);
const roles = (page: Page) => page.evaluate(() => (globalThis as any).menuFixture.roles());
const opened = (page: Page) => page.evaluate(() => (globalThis as any).menuFixture.opened.at(-1));
const item = (page: Page, name: string) => page.getByRole('menuitem', {name, exact: true});
const edit = 'このスクリプトを個別の画面で編集する';
const calls = 'このスクリプトの呼び出し関係を開く';

test('Free layout background menu toggles three independent arrow kinds in the current pane', async () => {
    const page = await open();
    try {
        await page.evaluate(() => {
            document.documentElement.lang = 'ja';
            (globalThis as any).menuFixture.setupArrowMenu();
        });
        const background = () => page.evaluate(() => (globalThis as any).menuFixture.workspace
            .showContextMenu_(new MouseEvent('contextmenu', {clientX: 450, clientY: 240})));
        const arrows = item(page, '矢印の表示');
        const filters = page.getByRole('menuitemcheckbox');
        const lines = (kind: string) => page.locator(`[data-script-relation-layer] > [data-script-relation="${kind}"]`);
        await expect(lines('function')).toHaveCount(3);
        await expect(lines('reference').first()).toBeAttached();
        await background();
        const deletion = item(page, '削除');
        await expect(deletion).toHaveAttribute('aria-haspopup', 'menu');
        await deletion.hover();
        await expect(page.getByRole('menuitem', {name: /すべてのブロック（[0-9]+個）を削除/})).toBeVisible();
        await item(page, 'コードの表示方法').hover();
        await expect(deletion).toHaveAttribute('aria-expanded', 'false');
        await expect(page.getByRole('menuitemradio')).toHaveCount(3);
        await arrows.hover();
        await expect(page.getByRole('menuitemradio')).toHaveCount(0);
        await expect(filters).toHaveText(['関数の呼び出し', 'メッセージの送受信', '拡張ブロックの参照']);
        for (const index of [0, 1, 2]) {
            await expect(filters.nth(index)).toHaveAttribute('aria-checked', 'true');
            await filters.nth(index).click();
            await expect(filters).toHaveCount(0);
            await expect(lines('function')).toHaveCount(0);
            if (index === 0) await expect(lines('message').first()).toBeAttached();
            else await expect(lines('message')).toHaveCount(0);
            if (index < 2) await expect(lines('reference').first()).toBeAttached();
            else await expect(lines('reference')).toHaveCount(0);
            await background();
            await arrows.hover();
            await expect(filters.nth(index)).toHaveAttribute('aria-checked', 'false');
        }
        await filters.first().click();
        assert.deepEqual(await page.evaluate(() => {
            const {visibility} = (globalThis as any).menuFixture;
            return ['first', 'second'].map(visibility);
        }), [{function: true, message: false, reference: false}, {function: true, message: true}]);
        await expect(lines('function')).toHaveCount(3);
        await page.evaluate(() => (globalThis as any).menuFixture.view('z'));
        await background();
        await expect(item(page, 'コードの表示方法')).toBeVisible();
        await expect(arrows).toHaveCount(0);
    } finally {await page.close();}
});

test('block menus offer the containing script and the called function, named by role for the host ordering', async () => {
    const page = await open();
    try {
        for (const [block, script] of [['start', 'start'], ['call-1', 'start'], ['send', 'start'],
            ['definition', 'definition'], ['recursive', 'definition']]) {
            await show(page, block);
            const expected = [['scriptEditor', edit], ['scriptRelations', calls]];
            if (block === 'call-1' || block === 'recursive') expected.push(['showFunction', 'この関数を表示']);
            assert.deepEqual(await roles(page), expected);
            await item(page, edit).click();
            assert.deepEqual(await opened(page), {kind: 'script', id: script, block, section: 'functions'});
        }
        await show(page, 'call-1');
        await item(page, 'この関数を表示').click();
        assert.deepEqual(await opened(page), {kind: 'callee', id: 'definition'});
        await show(page, 'call-1');
        await item(page, calls).click();
        assert.deepEqual(await opened(page), {kind: 'script', id: 'start', block: 'call-1', section: 'calls'});
    } finally {await page.close();}
});

test('the edit entry is limited to free layout and disappears after disposal', async () => {
    const page = await open();
    try {
        await page.evaluate(() => (globalThis as any).menuFixture.focused(true));
        await show(page, 'call-1');
        await expect(item(page, edit)).toHaveCount(0);
        await expect(item(page, 'この関数を表示')).toHaveCount(1);
        await page.keyboard.press('Escape');
        await page.evaluate(() => (globalThis as any).menuFixture.focused(false));
        for (const view of ['z', 'n']) {
            await page.evaluate(value => (globalThis as any).menuFixture.view(value), view);
            await show(page, 'call-1');
            await expect(item(page, edit)).toHaveCount(0);
            await page.keyboard.press('Escape');
        }
        await page.evaluate(() => (globalThis as any).menuFixture.view('free'));
        await show(page, 'call-1');
        await expect(item(page, edit)).toHaveCount(1);
        await page.keyboard.press('Escape');
        await page.evaluate(() => (globalThis as any).menuFixture.detach());
        await show(page, 'call-1');
        await expect(item(page, edit)).toHaveCount(0);
    } finally {await page.close();}
});

test('English menus use the localized edit label', async () => {
    const page = await open('en');
    try {
        await show(page, 'start');
        await expect(item(page, 'Edit this script in a separate view')).toHaveCount(1);
    } finally {await page.close();}
});

test('an item with choices opens them in a submenu, by pointer and by keyboard', async () => {
    const page = await open();
    try {
        await page.evaluate(() => (globalThis as any).menuFixture.addSubmenu());
        await show(page, 'start');
        const trigger = item(page, 'このブロックを切り替え');
        await expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
        await trigger.hover();
        await expect(trigger).toHaveAttribute('aria-expanded', 'true');
        await item(page, '×').click();
        assert.deepEqual(await opened(page), {kind: 'switch', id: '×'});
        await expect(page.getByRole('menuitem')).toHaveCount(0);

        await show(page, 'start');
        await trigger.click();
        await expect(page.locator('.tw-script-view-submenu')).toBeFocused();
        await page.keyboard.press('ArrowLeft');
        await expect(trigger).toHaveAttribute('aria-expanded', 'false');
        await page.keyboard.press('ArrowRight');
        await expect(page.locator('.tw-script-view-submenu')).toBeFocused();
        await page.keyboard.press('Escape');
        await page.keyboard.press('ArrowRight');
        await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    } finally {await page.close();}
});

const selected = (page: Page) => page.evaluate(() => (globalThis as any).menuFixture.selected());
const relations = async () => {
    const page = await open();
    page.setDefaultTimeout(3000);
    await page.evaluate(() => (globalThis as any).menuFixture.attachWorkspace());
    return page;
};
const functions = '関数呼び出し一覧';
const messages = 'メッセージ送信一覧';
const allFunctions = 'このスクリプトが利用する関数定義すべてを選択に追加';
const allReceivers = 'このスクリプトが送信するメッセージ受信スクリプトをすべて選択に追加';

test('script menus add definitions and local receivers without clearing or duplicating a selection', async () => {
    const page = await relations();
    try {
        await show(page, 'unrelated');
        await expect(item(page, functions)).toHaveCount(0);
        await expect(item(page, messages)).toHaveCount(0);
        await page.keyboard.press('Escape');
        await show(page, 'send');
        await item(page, functions).hover();
        await expect(item(page, '2. jump')).toBeVisible();
        await item(page, '1. jump').hover();
        await item(page, 'この関数を選択に追加').click();
        assert.deepEqual(await selected(page), ['definition']);
        await show(page, 'call-1');
        await item(page, messages).hover();
        await expect(item(page, '2. go（送って待つ）')).toBeVisible();
        await item(page, '1. go').hover();
        await expect(item(page, '受信先を表示 2・Secondary')).toBeVisible();
        await item(page, 'このメッセージの受信スクリプトを選択に追加').click();
        assert.deepEqual(await selected(page), ['definition', 'receive']);
        for (const [title, action] of [[functions, allFunctions], [messages, allReceivers]]) {
            await show(page, 'start');
            await item(page, title).hover();
            await item(page, action).click();
            assert.deepEqual(await selected(page), ['definition', 'receive']);
            await expect(page.locator('.tw-script-view-submenu')).toHaveCount(0);
        }
    } finally {await page.close();}
});

test('nested menus navigate to a specific call, definition, send or remote receiver', async () => {
    const page = await relations();
    try {
        const jump = async (menu: string, site: string, action: string, id: string) => {
            await show(page, 'start');
            await item(page, menu).hover();
            await item(page, site).hover();
            await item(page, action).click();
            await expect(page.locator('.tw-script-view-submenu')).toHaveCount(0);
            await expectJump(page, id);
        };
        await jump(functions, '2. jump', 'この関数の呼び出しを表示', 'call-2');
        await jump(functions, '1. jump', 'この関数の定義を表示', 'definition');
        await jump(messages, '2. go（送って待つ）', 'このメッセージの送信箇所を表示', 'wait');
        await jump(messages, '1. go', '受信先を表示 2・Secondary', 'remote-receive');
        assert.equal(await page.evaluate(() => (globalThis as any).menuFixture.vm.editingTarget.getName()), 'Secondary');
    } finally {await page.close();}
});

test('switching lists closes their descendants and keyboard navigation opens the next level', async () => {
    const page = await relations();
    try {
        await show(page, 'start');
        await item(page, functions).hover();
        await item(page, '1. jump').hover();
        await item(page, messages).hover();
        await expect(item(page, 'この関数の定義を表示')).toHaveCount(0);
        await item(page, functions).click();
        await page.keyboard.press('ArrowRight');
        await expect(item(page, 'この関数の呼び出しを表示')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(item(page, 'この関数の定義を表示')).toHaveCount(0);
        await expect(item(page, '1. jump')).toBeVisible();
        await page.keyboard.press('ArrowRight');
        await page.keyboard.press('End');
        await page.keyboard.press('Enter');
        assert.deepEqual(await selected(page), ['definition']);
    } finally {await page.close();}
});

const callers = '関数の呼び出し元一覧';
const senders = 'メッセージの送信元一覧';
const flagSource = '1. Primary・緑の旗が押されたとき（2か所）';
const expectJump = async (page: Page, id: string) => {
    await page.waitForFunction(value => {
        const {workspace} = (globalThis as any).menuFixture;
        return workspace.getBlockById(value)?.getSvgRoot().querySelector(':scope > .blocklyPath').getAnimations().length;
    }, id);
    await expect(page.locator(`.blocklyBlockCanvas [data-id="${id}"]`).first()).toBeInViewport();
};

test('definition menus work from the body, distinguish calls and add all callers including recursion', async () => {
    const page = await relations();
    try {
        await show(page, 'recursive');
        await expect(item(page, functions)).toBeVisible();
        await item(page, callers).hover();
        await item(page, flagSource).hover();
        await item(page, '呼び出し箇所を表示 2').click();
        await expectJump(page, 'call-2');
        await show(page, 'definition');
        await item(page, callers).hover();
        await item(page, flagSource).hover();
        await item(page, 'この呼び出し元を選択に追加').click();
        assert.deepEqual(await selected(page), ['start']);
        await show(page, 'definition');
        await item(page, callers).hover();
        await item(page, 'この関数の呼び出し元をすべて選択に追加').click();
        assert.deepEqual(await selected(page), ['definition', 'start']);
        await page.keyboard.press('Escape');
        assert.deepEqual(await selected(page), []);
        await show(page, 'start');
        await expect(item(page, callers)).toHaveCount(0);
        await expect(item(page, senders)).toHaveCount(0);
    } finally {await page.close();}
});

test('receiver menus jump to sends, extend selection locally and allow returning to a remote sender', async () => {
    const page = await relations();
    try {
        await show(page, 'start');
        await item(page, functions).hover();
        await item(page, allFunctions).click();
        await show(page, 'receive-body');
        await item(page, senders).hover();
        await item(page, flagSource).hover();
        await item(page, 'この送信元を選択に追加').click();
        assert.deepEqual(await selected(page), ['definition', 'start']);
        await show(page, 'receive');
        await item(page, senders).hover();
        await item(page, 'このメッセージの送信元をすべて選択に追加').click();
        assert.deepEqual(await selected(page), ['definition', 'start']);
        await show(page, 'receive');
        await item(page, senders).hover();
        await item(page, flagSource).hover();
        await item(page, '送信箇所を表示 2（送って待つ）').click();
        await expectJump(page, 'wait');
        await show(page, 'start');
        await item(page, messages).hover();
        await item(page, '1. go').hover();
        await item(page, '受信先を表示 2・Secondary').click();
        await expectJump(page, 'remote-receive');
        await show(page, 'remote-receive');
        await item(page, senders).hover();
        await expect(item(page, 'このメッセージの送信元をすべて選択に追加')).toHaveAttribute('aria-disabled', 'true');
        await item(page, flagSource).hover();
        await expect(item(page, 'この送信元を選択に追加')).toHaveAttribute('aria-disabled', 'true');
        await item(page, '送信箇所を表示 1').click();
        await expectJump(page, 'send');
        assert.deepEqual(await selected(page), []);
    } finally {await page.close();}
});

test('script menus leave two em of padding and separate lists, navigation and selection', async () => {
    const page = await relations();
    try {
        await show(page, 'definition');
        await item(page, callers).hover();
        await item(page, flagSource).hover();
        const menus = page.locator('.blocklyWidgetDiv .blocklyContextMenu');
        await expect(menus).toHaveCount(3);
        const metrics = await menus.evaluateAll(elements => elements.map(menu => {
            const items = [...menu.querySelectorAll('.goog-menuitem')];
            return {
                padding: items.map(item => {
                    const style = getComputedStyle(item);
                    return parseFloat(style.paddingInlineEnd) / parseFloat(style.fontSize);
                }),
                dividers: items.filter(item => getComputedStyle(item).borderTopStyle === 'solid')
                    .map(item => item.textContent.trim())
            };
        }));
        for (const menu of metrics) assert.ok(menu.padding.length && menu.padding.every(value => value === 2));
        assert.ok(metrics[0].dividers.includes(callers));
        assert.ok(!metrics[0].dividers.includes(functions));
        assert.deepEqual(metrics[1].dividers, ['この関数の呼び出し元をすべて選択に追加']);
        assert.deepEqual(metrics[2].dividers, ['この呼び出し元を選択に追加']);
        await item(page, 'この呼び出し元を選択に追加').click();
        assert.deepEqual(await selected(page), ['start']);
    } finally {await page.close();}
});

test('free layout jumps from the clicked block and offers a receiver list for send and wait', async () => {
    const page = await relations();
    try {
        await show(page, 'start');
        await expect(item(page, '関数の定義へジャンプ')).toHaveCount(0);
        await show(page, 'call-2');
        await item(page, '関数の定義へジャンプ').click();
        await expectJump(page, 'definition');
        assert.equal(await opened(page), undefined);
        await show(page, 'wait');
        await item(page, 'メッセージの受信先へジャンプ').hover();
        await page.getByRole('menuitem', {name: /^2\. Secondary/}).click();
        await expectJump(page, 'remote-receive');
        await expect(page.locator('[data-flying]')).toHaveCount(0);
    } finally {await page.close();}
});

test('reduced motion takes a single scroll step and does not change the project', async () => {
    const page = await relations();
    try {
        await page.emulateMedia({reducedMotion: 'reduce'});
        const positions = () => page.evaluate(() => (globalThis as any).menuFixture.workspace.getTopBlocks(false)
            .map(b => b.getRelativeToSurfaceXY()));
        const before = await positions();
        await show(page, 'call-1');
        await page.evaluate(() => {
            const {scrollbar} = (globalThis as any).menuFixture.workspace;
            const set = scrollbar.set.bind(scrollbar);
            (globalThis as any).moves = 0;
            scrollbar.set = (x, y) => { (globalThis as any).moves++; set(x, y); };
        });
        await item(page, '関数の定義へジャンプ').click();
        await expectJump(page, 'definition');
        assert.equal(await page.evaluate(() => (globalThis as any).moves), 1);
        assert.deepEqual(await positions(), before);
    } finally {await page.close();}
});

test('following an arrow uses the exact call and yields immediately to panning input', async () => {
    const page = await relations();
    try {
        const source = '[data-source-call="call-2"][data-destination-block="definition"]';
        await expect(page.locator(source)).toHaveCount(1);
        await page.evaluate(() => {
            const {workspace} = (globalThis as any).menuFixture;
            const bar = workspace.scrollbar, set = bar.set.bind(bar);
            const trail = (globalThis as any).trail = [];
            bar.set = (x, y) => {
                set(x, y);
                const current = document.querySelector<SVGGElement>('[data-flying]');
                trail.push([current?.dataset.sourceCall, x, y]);
                if (current) queueMicrotask(() => window.dispatchEvent(new WheelEvent('wheel')));
            };
        });
        await show(page, 'call-2');
        await item(page, '関数の定義へジャンプ').click();
        await page.waitForFunction(() => (globalThis as any).trail.length);
        await expect(page.locator('[data-flying]')).toHaveCount(0);
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const calls = await page.evaluate(() => (globalThis as any).trail.map(row => row[0]));
        assert.deepEqual(calls, ['call-2']);
    } finally {await page.close();}
});

test('reverse jumps sample the selected arrow from its tip back to the exact call or send', async () => {
    const page = await relations();
    try {
        for (const [hat, label, site, suffix] of [
            ['definition', '関数の呼び出し元へジャンプ', 'call-2', ''],
            ['receive', 'メッセージの送信元へジャンプ', 'wait', '（送って待つ）']
        ]) {
            await page.evaluate(({hat, site}) => {
                const {workspace} = (globalThis as any).menuFixture;
                workspace.centerOnBlock(hat);
                const line = document.querySelector<SVGPathElement>(
                    `[data-source-call="${site}"][data-destination-block="${hat}"] .tw-script-relation-line`);
                const points = (globalThis as any).samples = [];
                const sample = line.getPointAtLength.bind(line);
                line.getPointAtLength = distance => {
                    if (line.parentElement.hasAttribute('data-flying')) points.push(distance / line.getTotalLength());
                    return sample(distance);
                };
            }, {hat, site});
            await show(page, hat);
            await item(page, label).hover();
            await page.getByRole('menuitem', {name: new RegExp('緑の旗が押されたとき・2か所目' + suffix + '$')}).click();
            await expectJump(page, site);
            const samples: number[] = await page.evaluate(() => (globalThis as any).samples);
            assert.ok(samples.length > 1 && samples[0] > samples.at(-1));
            assert.ok(samples.every((value, i) => !i || value <= samples[i - 1]));
            await expect(page.locator('[data-flying]')).toHaveCount(0);
        }
        await show(page, 'receive-body');
        await expect(item(page, 'メッセージの送信元へジャンプ')).toHaveCount(0);
        await expect(item(page, senders)).toBeVisible();
    } finally {await page.close();}
});

const viewport = (page: Page) => page.evaluate(() => {
    const {workspace, vm} = (globalThis as any).menuFixture;
    const {viewLeft, viewTop} = workspace.getMetrics();
    return {id: vm.editingTarget.id, scale: workspace.scale,
        x: Math.round(viewLeft * 1000), y: Math.round(viewTop * 1000)};
});

test('Escape restores the exact pre-jump viewport once, before clearing the selection', async () => {
    const page = await relations();
    try {
        await show(page, 'start');
        await item(page, functions).hover();
        await item(page, allFunctions).click();
        await page.evaluate(() => (globalThis as any).fixture.zoom(.75));
        await show(page, 'call-1');
        const before = await viewport(page);
        await item(page, '関数の定義へジャンプ').click();
        await expectJump(page, 'definition');
        assert.notDeepEqual(await viewport(page), before);
        await page.keyboard.press('Escape');
        assert.deepEqual(await viewport(page), before);
        assert.deepEqual(await selected(page), ['definition']);
        await page.keyboard.press('Escape');
        assert.deepEqual(await selected(page), []);
        assert.deepEqual(await viewport(page), before);
    } finally {await page.close();}
});

test('Escape returns to the original sprite and viewport after an immediate jump', async () => {
    const page = await relations();
    try {
        await page.emulateMedia({reducedMotion: 'reduce'});
        await page.evaluate(() => (globalThis as any).fixture.zoom(.75));
        await show(page, 'wait');
        const before = await viewport(page);
        await item(page, 'メッセージの受信先へジャンプ').hover();
        await page.getByRole('menuitem', {name: /^2\. Secondary/}).click();
        await expectJump(page, 'remote-receive');
        assert.notEqual((await viewport(page)).id, before.id);
        await page.keyboard.press('Escape');
        await expect.poll(() => viewport(page)).toEqual(before);
    } finally {await page.close();}
});

test('A stage reflow after a guided jump preserves the Escape return', async () => {
    const page = await relations();
    try {
        await page.emulateMedia({reducedMotion: 'reduce'});
        await page.evaluate(() => (globalThis as any).fixture.zoom(.75));
        await show(page, 'wait');
        const before = await viewport(page);
        await page.evaluate(() => {
            const pane = document.querySelector('.injectionDiv')!;
            pane.setAttribute('data-tw-layout-practice', 'jumpAcross');
            pane.addEventListener('tw-plus-layout-action', e => {
                pane.removeAttribute('data-tw-layout-practice');
                pane.setAttribute('data-practice-result', (e as CustomEvent).detail.action);
                window.dispatchEvent(new Event('resize'));
            }, {once: true});
        });
        await item(page, 'メッセージの受信先へジャンプ').hover();
        await page.getByRole('menuitem', {name: /^2\. Secondary/}).click();
        await expectJump(page, 'remote-receive');
        await page.locator('[data-practice-result="jumpAcross"]').waitFor();
        await page.keyboard.press('Escape');
        await expect.poll(() => viewport(page)).toEqual(before);
    } finally {await page.close();}
});

test('Escape during a reverse flight cancels pending frames and returns to the receiver', async () => {
    const page = await relations();
    try {
        await show(page, 'receive');
        const before = await viewport(page);
        await item(page, 'メッセージの送信元へジャンプ').hover();
        await page.getByRole('menuitem', {name: /緑の旗が押されたとき・2か所目（送って待つ）/}).click();
        await page.waitForSelector('[data-flying]', {state: 'attached'});
        await page.keyboard.press('Escape');
        await expect(page.locator('[data-flying]')).toHaveCount(0);
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        assert.deepEqual(await viewport(page), before);
    } finally {await page.close();}
});

test('an intervening workspace interaction dismisses the return position', async () => {
    const page = await relations();
    try {
        await page.emulateMedia({reducedMotion: 'reduce'});
        await show(page, 'call-2');
        const before = await viewport(page);
        await item(page, '関数の定義へジャンプ').click();
        await expectJump(page, 'definition');
        const after = await viewport(page);
        assert.notDeepEqual(after, before);
        await page.evaluate(() => window.dispatchEvent(new WheelEvent('wheel')));
        await page.keyboard.press('Escape');
        assert.deepEqual(await viewport(page), after);
    } finally {await page.close();}
});
