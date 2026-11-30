import assert from 'node:assert/strict';
import {after, before, test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {chromium, expect} from '@playwright/test';
import {serveEditorRuntime} from '@kubohiroya/turbowarp-plus-editor-test-runtime';

let server, browser;
before(async () => {
    server = await serveEditorRuntime({script: fileURLToPath(new URL('./browser/script-arrows.page.ts', import.meta.url))});
    browser = await chromium.launch({headless: true});
});
after(async () => {await browser?.close(); await server?.close();});

const open = async (layout: 'z' | 'n', locale = 'en') => {
    const page = await browser.newPage({viewport: {width: 1200, height: 760}});
    page.setDefaultTimeout(8000);
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(server.url);
    await page.evaluate(async ({layout, locale}) => {
        await (globalThis as any).setup();
        document.documentElement.lang = locale;
        const f = (globalThis as any).fixture;
        await f.attachLayout();
        await f.attachOverview();
        await f.layout(layout);
    }, {layout, locale});
    await expect(page.locator('.tw-script-view-surface [data-script-view-block]')).toHaveCount(4);
    await expect(page.locator('[data-workspace-minimap] path[transform^="matrix("]').first()).toBeAttached();
    return {page, errors};
};

for (const layout of ['z', 'n'] as const) {
    test(`${layout}: highlighting and zoom update the existing arrow elements`, async () => {
        const {page, errors} = await open(layout);
        try {
            const surface = page.locator('.tw-script-view-surface');
            const arrow = surface.locator('[data-source-call="call-1"]');
            const line = arrow.locator('.tw-script-relation-line');
            const original = await line.elementHandle();
            const path = await line.getAttribute('d');
            await surface.locator('[data-id="call-1"]').hover();
            await expect(arrow).toHaveAttribute('data-highlighted', '');
            assert.equal(await line.evaluate((node, saved) => node === saved, original), true);
            await page.evaluate(scale => (globalThis as any).fixture.zoom(scale), 0.5);
            assert.notEqual(await line.getAttribute('d'), path);
            assert.equal(await line.evaluate((node, saved) => node === saved, original), true);
            assert.deepEqual(errors, []);
        } finally {await page.close();}
    });

    test(`${layout}: zoom reuses projection and overview shapes, and a source edit refreshes them`, async () => {
        const {page, errors} = await open(layout);
        try {
            const root = page.locator('[data-script-view-block="start"]');
            const original = await root.elementHandle();
            const before = await root.boundingBox();
            const zoom = await page.evaluate(async () => {
                const fixture = (globalThis as any).fixture;
                const map = document.querySelector('[data-workspace-minimap]');
                const paths = [...map.querySelectorAll('g path')];
                const transforms = paths.map(path => path.getAttribute('transform'));
                const before = map.querySelector('rect').getAttribute('width');
                const querySelectorAll = Element.prototype.querySelectorAll;
                let scans = 0;
                Element.prototype.querySelectorAll = function (selectors: string) {
                    if (selectors === '.blocklyPath' && this.closest('.tw-script-layout-svg')) scans++;
                    return querySelectorAll.call(this, selectors);
                };
                try {
                    fixture.workspace.getBlockById('start').setIntersects(false);
                    await fixture.zoom(.8);
                    const after = [...map.querySelectorAll('g path')];
                    const retained = {scans, reused: paths.length === after.length &&
                        after.every((path, i) => path === paths[i] && path.getAttribute('transform') === transforms[i]),
                        viewportChanged: map.querySelector('rect').getAttribute('width') !== before};
                    const {actual, expected} = fixture.overviewGeometry(document.querySelector('[data-script-view-block="start"]'));
                    scans = 0;
                    await fixture.zoom(.5);
                    return {retained, aligned: actual.every((value, i) => Math.abs(value - expected[i]) < .01),
                        reflowScans: scans};
                } finally {Element.prototype.querySelectorAll = querySelectorAll;}
            });
            assert.deepEqual(zoom.retained, {scans: 0, reused: true, viewportChanged: true});
            assert.equal(zoom.aligned, true);
            assert.ok(zoom.reflowScans > 0);
            assert.ok((await root.boundingBox()).width < before.width);
            assert.equal(await root.evaluate((node, saved) => node === saved, original), true);
            const {actual, expected} = await root.evaluate(node => (globalThis as any).fixture.overviewGeometry(node));
            actual.forEach((value, index) => assert.ok(Math.abs(value - expected[index]) < .01));
            const count = await page.locator('[data-workspace-minimap] > g path').count();
            await page.evaluate(() => (globalThis as any).fixture.hideScript('start', true));
            await expect.poll(() => page.locator('[data-workspace-minimap] > g path').count()).toBeLessThan(count);
            await page.evaluate(() => (globalThis as any).fixture.hideScript('start', false));
            await expect(page.locator('[data-workspace-minimap] > g path')).toHaveCount(count);
            await page.evaluate(() => (globalThis as any).fixture.reload());
            assert.equal(await root.evaluate((node, saved) => node === saved, original), false);
            assert.deepEqual(errors, []);
        } finally {await page.close();}
    });

    test(`${layout}: incoming arrows fit between the fold gutter and the scripts at every zoom`, async () => {
        const {page, errors} = await open(layout);
        try {
            const before = await page.evaluate(() => (globalThis as any).fixture.locations());
            for (const scale of [1, .2, 2]) {
                await page.evaluate(async scale => {await (globalThis as any).fixture.zoom(scale);}, scale);
                await expect(page.locator('.tw-script-view-surface [data-script-relation-layer] > [data-script-relation]:not([data-script-external])').first()).toBeAttached();
                const bounds = await page.evaluate(() => {
                    const gutter = document.querySelector('.tw-script-fold-gutter').getBoundingClientRect();
                    const surface = document.querySelector('.tw-script-view-surface');
                    const groups = [...surface.querySelectorAll('[data-script-relation-layer] > [data-script-relation]:not([data-script-external])')];
                    return {gutterRight: gutter.right,
                        lines: groups.map(group => group.querySelector('.tw-script-relation-line').getBoundingClientRect().left),
                        heads: groups.map(group => group.querySelector('.tw-script-relation-head').getBoundingClientRect().left)};
                });
                assert.ok(bounds.lines.length > 0);
                for (const left of [...bounds.lines, ...bounds.heads]) {
                    assert.ok(left >= bounds.gutterRight + 4, `incoming geometry clipped at zoom ${scale}: ${left} < ${bounds.gutterRight + 4}`);
                }
            }
            assert.deepEqual(await page.evaluate(() => (globalThis as any).fixture.locations()), before);
            assert.deepEqual(errors, []);
        } finally {await page.close();}
    });

    test(`${layout}: local arrows use separate routes beyond the right edge of every script`, async () => {
        const {page, errors} = await open(layout);
        try {
            for (const scale of [1, .2]) {
                await page.evaluate(async scale => {await (globalThis as any).fixture.zoom(scale);}, scale);
                await expect(page.locator('.tw-script-view-surface [data-script-relation-layer] > [data-script-relation]:not([data-script-external])').first()).toBeAttached();
                const routes = await page.locator('.tw-script-view-surface svg').evaluate(svg => {
                    const edge = Math.max(...[...svg.querySelectorAll('[data-script-view-block]')]
                        .map(root => root.getBoundingClientRect().right));
                    return [...svg.querySelectorAll<SVGPathElement>(
                        '[data-script-relation-layer] > [data-script-relation]:not([data-script-external]) .tw-script-relation-line'
                    )].map(line => {
                        const matrix = line.getScreenCTM(), length = line.getTotalLength();
                        const point = distance => {
                            const p = line.getPointAtLength(distance);
                            return new DOMPoint(p.x, p.y).matrixTransform(matrix);
                        };
                        const start = point(0), next = point(1), beforeEnd = point(length - 1), end = point(length);
                        const box = line.getBBox();
                        const right = new DOMPoint(box.x + box.width, box.y).matrixTransform(matrix).x;
                        return {outset: right - edge, right, leavesRight: next.x > start.x && Math.abs(next.y - start.y) < .1,
                            entersRight: end.x > beforeEnd.x && Math.abs(end.y - beforeEnd.y) < .1};
                    });
                });
                assert.ok(routes.length >= 4);
                assert.equal(new Set(routes.map(route => Math.round(route.right))).size, routes.length);
                for (const route of routes) {
                    assert.ok(route.outset >= 95, `rightward clearance ${route.outset}px`);
                    assert.equal(route.leavesRight, true);
                    assert.equal(route.entersRight, true);
                }
                const bend = await page.locator('.tw-script-view-surface [data-source-call="call-1"] .tw-script-relation-line')
                    .evaluate(line => {
                        const commands = line.getAttribute('d').match(/[MLQ][^MLQ]*/g);
                        const turn = commands.findIndex(command => command.startsWith('Q'));
                        const numbers = command => command.slice(1).trim().split(/[ ,]+/).map(Number);
                        const before = numbers(commands[turn - 1]), corner = numbers(commands[turn]);
                        const matrix = (line as SVGPathElement).getScreenCTM();
                        return Math.abs(corner[0] - before[0]) * Math.hypot(matrix.a, matrix.b);
                    });
                assert.ok(bend >= (scale === 1 ? 40 : 16), `right-hand bend must remain easy to follow at ${scale}: ${bend}px`);
            }
            assert.deepEqual(errors, []);
        } finally {await page.close();}
    });

    test(`${layout}: left-edge fold buttons toggle one script and follow scrolling, zoom and bulk changes`, async () => {
        const {page, errors} = await open(layout, 'ja');
        try {
            const before = await page.evaluate(() => (globalThis as any).fixture.locations());
            const button = page.locator('[data-script-fold-toggle="start"]');
            await expect(button).toHaveText('▼');
            await expect(button).toHaveAttribute('aria-expanded', 'true');
            await button.click();
            await expect(button).toHaveText('▶');
            await expect(button).toHaveAttribute('aria-expanded', 'false');
            await expect(page.locator('.tw-script-view-surface [data-tw-plus-folded-mark]')).toHaveCount(1);
            await expect(page.getByRole('dialog')).toHaveCount(0);
            await button.press('Enter');
            await expect(button).toHaveText('▼');
            await expect(page.locator('.tw-script-view-surface [data-tw-plus-folded-mark]')).toHaveCount(0);
            const offsetReads = await page.evaluate(async () => {
                const f = (globalThis as any).fixture;
                const surface = document.querySelector<HTMLElement>('.tw-script-view-surface');
                const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetLeft');
                let reads = 0;
                Object.defineProperty(surface, 'offsetLeft', {configurable: true, get() {
                    reads++;
                    return original.get.call(surface);
                }});
                const mount = f.workspace.getInjectionDiv().parentElement;
                try {
                    mount.style.width = '500px';
                    mount.style.height = '460px';
                    (globalThis as any).Blockly.svgResize(f.workspace);
                    await f.zoom(1.5);
                    return reads;
                } finally { Reflect.deleteProperty(surface, 'offsetLeft'); }
            });
            assert.equal(offsetReads, 0);
            await page.locator('.tw-script-view-surface').evaluate(surface => surface.scrollTo(100, 140));
            await expect.poll(() => page.locator('.tw-script-view-surface').evaluate(surface => surface.scrollLeft)).toBeGreaterThan(0);
            const readPositions = () => page.locator('.tw-script-fold-gutter').evaluate(gutter => {
                const surface = gutter.parentElement.querySelector('.tw-script-view-surface').getBoundingClientRect();
                return [...gutter.querySelectorAll<HTMLElement>('[data-script-fold-toggle]')].map(button => {
                    const rect = button.getBoundingClientRect();
                    const root = gutter.parentElement.querySelector(`[data-script-view-block="${button.dataset.scriptFoldToggle}"]`)
                        .getBoundingClientRect();
                    return {deltaY: rect.top - root.top, deltaX: rect.left - surface.left};
                });
            });
            // Scroll coordinates change before the scroll handler aligns the pinned gutter.
            await expect.poll(async () => (await readPositions()).map(position =>
                Math.abs(position.deltaY) < 1.1 && Math.abs(position.deltaX - 2) < 1.1
            )).toEqual([true, true, true, true]);
            const positions = await readPositions();
            assert.equal(positions.length, 4);
            positions.forEach(position => {
                assert.ok(Math.abs(position.deltaY) < 1.1, `vertical alignment ${position.deltaY}`);
                assert.ok(Math.abs(position.deltaX - 2) < 1.1, `pinned left edge ${position.deltaX}`);
            });
            await expect.poll(() => page.locator('.tw-script-fold-gutter').evaluate(gutter => {
                const surface = gutter.parentElement.querySelector('.tw-script-view-surface');
                return Math.abs(gutter.getBoundingClientRect().height - surface.clientHeight);
            })).toBeLessThan(1);
            await page.evaluate(async () => {
                const f = (globalThis as any).fixture;
                const mount = f.workspace.getInjectionDiv().parentElement;
                mount.style.width = '1200px';
                mount.style.height = '760px';
                (globalThis as any).Blockly.svgResize(f.workspace);
                await f.zoom(1);
            });
            await page.locator('.tw-script-view-surface').evaluate(surface => surface.scrollTo(0, 0));
            await page.locator('.tw-script-view-surface').click({button: 'right', position: {x: 700, y: 20}});
            await page.getByText('すべて折りたたむ', {exact: true}).click();
            await expect(page.locator('[data-script-fold-toggle][aria-expanded="false"]')).toHaveCount(4);
            await page.evaluate(() => (globalThis as any).fixture.layout('free'));
            await expect(page.locator('.tw-script-fold-gutter')).toBeHidden();
            assert.deepEqual(await page.evaluate(() => (globalThis as any).fixture.locations()), before);
            assert.deepEqual(errors, []);
        } finally {await page.close();}
    });

    test(`${layout}: overview follows the serial geometry, scroll and click navigation`, async () => {
        const {page, errors} = await open(layout);
        try {
            const before = await page.evaluate(() => (globalThis as any).fixture.locations());
            const geometry = await page.evaluate(() => {
                const surface = document.querySelector<HTMLElement>('.tw-script-view-surface');
                const svg = surface.querySelector<SVGSVGElement>('svg');
                const roots = [...svg.querySelectorAll<SVGGraphicsElement>(':scope > [data-script-view-block]')];
                const boxes = roots.map(root => root.getBoundingClientRect());
                const gaps = boxes.slice(1).map((box, index) => box.top - boxes[index].bottom);
                return {gaps, ...(globalThis as any).fixture.overviewGeometry(roots[0])};
            });
            for (const gap of geometry.gaps) assert.ok(gap >= 47, `visible gap ${gap}`);
            geometry.actual.forEach((value, index) => assert.ok(Math.abs(value - geometry.expected[index]) < .01));
            await page.locator('.tw-script-view-surface').evaluate(surface => surface.scrollTo(0, 240));
            await expect.poll(() => page.locator('[data-workspace-minimap] .tw-workspace-overview-viewport').getAttribute('y')).not.toBe('0');
            await page.locator('[data-workspace-minimap]').click({position: {x: 65, y: 6}});
            await expect.poll(() => page.locator('.tw-script-view-surface').evaluate(surface => surface.scrollTop)).toBe(0);
            await page.evaluate(() => (globalThis as any).fixture.layout('free'));
            assert.deepEqual(await page.evaluate(() => (globalThis as any).fixture.locations()), before);
            assert.deepEqual(errors, []);
        } finally {await page.close();}
    });

    test(`${layout}: edit a script without changing its free position or the selected layout`, async () => {
        const {page, errors} = await open(layout);
        try {
            const before = await page.evaluate(() => (globalThis as any).fixture.locations());
            await page.locator('[data-script-view-block="unrelated"]').click();
            await expect(page.getByRole('dialog', {name: 'Edit script'})).toBeVisible();
            await page.evaluate(async () => {
                const f = (globalThis as any).fixture;
                const editor = f.serialEditor;
                const hat = editor.getBlockById('unrelated');
                if (hat.isMovable()) throw new Error('The root must remain fixed');
                const tail = editor.newBlock('looks_show');
                tail.initSvg(); tail.render();
                editor.getBlockById('unrelated-body').nextConnection.connect(tail.previousConnection);
                await f.flush();
            });
            await page.locator('[data-serial-script-editor] [data-id="unrelated"] .blocklyEditableText').click();
            await page.locator('.blocklyDropDownDiv').getByText('a', {exact: true}).click();
            await page.getByRole('button', {name: 'Close', exact: true}).click();
            assert.equal(await page.locator('.blocklySvg[data-script-serial]').count(), 1);
            const state = await page.evaluate(() => {
                const f = (globalThis as any).fixture;
                const blocks = f.vm.editingTarget.blocks._blocks;
                return {locations: f.locations(), key: blocks.unrelated.fields.KEY_OPTION.value,
                    added: blocks[blocks['unrelated-body'].next]?.opcode, errors: f.procedureErrors()};
            });
            assert.deepEqual(state.locations, before);
            assert.equal(state.key, 'a');
            assert.equal(state.added, 'looks_show');
            assert.deepEqual(state.errors, []);
            await page.evaluate(() => (globalThis as any).fixture.layout('free'));
            assert.deepEqual(await page.evaluate(() => (globalThis as any).fixture.locations()), before);
            assert.deepEqual(errors, []);
        } finally {await page.close();}
    });

    test(`${layout}: background menu folds and unfolds every script in Japanese`, async () => {
        const {page, errors} = await open(layout, 'ja');
        try {
            const before = await page.evaluate(() => (globalThis as any).fixture.locations());
            const background = page.locator('.tw-script-view-surface');
            await background.click({button: 'right', position: {x: 700, y: 20}});
            await page.getByText('すべて折りたたむ', {exact: true}).click();
            await expect.poll(() => page.locator('.tw-script-view-surface [data-tw-plus-folded-mark]').count()).toBe(4);
            await background.click({button: 'right', position: {x: 700, y: 20}});
            await page.getByText('折りたたみをすべて解除', {exact: true}).click();
            await expect.poll(() => page.locator('.tw-script-view-surface [data-tw-plus-folded-mark]').count()).toBe(0);
            assert.deepEqual(await page.evaluate(() => (globalThis as any).fixture.locations()), before);
            assert.deepEqual(errors, []);
        } finally {await page.close();}
    });
}

test('n: the minimap menu zooms the serial layout out until every script is in view, without changing the minimap range', async () => {
    const {page, errors} = await open('n');
    try {
        const map = page.locator('[data-workspace-minimap]');
        const state = () => page.evaluate(() => {
            const minimap = document.querySelector<SVGSVGElement>('[data-workspace-minimap]');
            const rect = minimap.querySelector('.tw-workspace-overview-viewport');
            const shapes = minimap.querySelector<SVGGElement>(':scope > g').getBBox();
            const svg = document.querySelector<SVGSVGElement>('.tw-script-view-surface svg').viewBox.baseVal;
            return {scale: (globalThis as any).fixture.workspace.scale,
                viewBox: minimap.getAttribute('viewBox').split(' ').map(Number), map: [svg.x, svg.y, svg.width, svg.height],
                viewport: ['x', 'y', 'width', 'height'].map(name => Number(rect.getAttribute(name))),
                shapes: [shapes.x, shapes.y, shapes.width, shapes.height]};
        });
        const inside = ([x, y, width, height]: number[], [ix, iy, iwidth, iheight]: number[]) =>
            ix >= x - 1 && iy >= y - 1 && ix + iwidth <= x + width + 1 && iy + iheight <= y + height + 1;
        await page.evaluate(() => (globalThis as any).fixture.zoom(3));
        assert.equal(inside((await state()).viewport, (await state()).shapes), false);
        const box = await map.boundingBox();
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, {button: 'right'});
        await page.getByRole('menuitem', {name: 'Show in code area'}).hover();
        await page.getByRole('menuitem', {name: 'All scripts'}).click();
        await expect.poll(async () => {
            const current = await state();
            return current.scale < 3 && inside(current.viewport, current.shapes);
        }).toBe(true);
        // The minimap still spans the whole projected map, not only the scripts.
        const current = await state();
        assert.ok(inside(current.viewBox, current.map));
        assert.deepEqual(errors, []);
    } finally {await page.close();}
});
