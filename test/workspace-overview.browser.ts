import assert from 'node:assert/strict';
import {before, after, test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {chromium, expect} from '@playwright/test';
import {serveEditorRuntime} from '@kubohiroya/turbowarp-plus-editor-test-runtime';

let server, browser;
before(async () => {
    server = await serveEditorRuntime({script: fileURLToPath(new URL('./browser/script-arrows.page.ts', import.meta.url))});
    browser = await chromium.launch({headless: true});
});
after(async () => {await browser?.close(); await server?.close();});
const open = async () => {
    const page = await browser.newPage({viewport: {width: 1200, height: 760}});
    await page.goto(server.url);
    await page.evaluate(async () => {await (globalThis as any).setup(); await (globalThis as any).fixture.attachOverview();});
    await expect(page.locator('[data-workspace-minimap]')).toBeVisible();
    return page;
};

test('the overview reuses shapes during scroll and native offscreen culling, and refreshes real edits', async () => {
    const page = await open();
    const result = await page.evaluate(async () => {
        const f = (globalThis as any).fixture, w = f.workspace;
        const map = document.querySelector('[data-workspace-minimap]');
        const shapes = map.firstElementChild;
        const path = shapes.firstElementChild;
        let writes = 0, scans = 0;
        const original = w.getAllBlocks;
        w.getAllBlocks = function (...args) {scans++; return original.apply(this, args);};
        const observer = new MutationObserver(records => writes += records.length);
        observer.observe(shapes, {attributes: true, childList: true, subtree: true});
        try {
            const viewport = map.querySelector('rect');
            const before = viewport.getAttribute('x');
            w.scrollbar.set(250, 100);
            w.getBlockById('unrelated').getSvgRoot().style.display = 'none';
            await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
            return {writes, scans, same: path === shapes.firstElementChild, moved: viewport.getAttribute('x') !== before};
        } finally {w.getAllBlocks = original; observer.disconnect();}
    });
    assert.deepEqual(result, {writes: 0, scans: 0, same: true, moved: true});
    const before = await page.locator('[data-workspace-minimap] > g').innerHTML();
    await page.evaluate(() => (globalThis as any).fixture.move('definition', 20, 30));
    assert.notEqual(await page.locator('[data-workspace-minimap] > g').innerHTML(), before);
    await page.evaluate(() => (globalThis as any).fixture.hideScript('start', true));
    const reduced = await page.locator('[data-workspace-minimap] > g > path').count();
    await page.evaluate(() => (globalThis as any).fixture.hideScript('start', false));
    assert.ok(await page.locator('[data-workspace-minimap] > g > path').count() > reduced);
    await page.evaluate(() => (globalThis as any).fixture.disposeOverview());
    assert.equal(await page.locator('[data-workspace-minimap]').count(), 0);
    await page.close();
});

test('minimap clicks and viewport drags move the actual workspace', async () => {
    const page = await open();
    const map = page.locator('[data-workspace-minimap]');
    const before = await page.evaluate(() => (globalThis as any).fixture.workspace.getMetrics().viewLeft);
    const box = await map.boundingBox();
    await page.mouse.click(box.x + box.width * .8, box.y + box.height * .7);
    await expect.poll(() => page.evaluate(() => (globalThis as any).fixture.workspace.getMetrics().viewLeft)).not.toBe(before);
    const viewport = map.locator('.tw-workspace-overview-viewport');
    const center = await viewport.evaluate((element: SVGRectElement) => {
        const point = new DOMPoint(element.x.baseVal.value + element.width.baseVal.value / 2,
            element.y.baseVal.value + element.height.baseVal.value / 2).matrixTransform(element.getScreenCTM());
        return {x: point.x, y: point.y};
    });
    const previous = await page.evaluate(() => (globalThis as any).fixture.workspace.getMetrics().viewLeft);
    await page.mouse.move(center.x, center.y); await page.mouse.down();
    await page.mouse.move(center.x - 8, center.y - 6, {steps: 3}); await page.mouse.up();
    await expect.poll(() => page.evaluate(() => (globalThis as any).fixture.workspace.getMetrics().viewLeft)).not.toBe(previous);
    await page.close();
});

test('hovering the minimap previews the view a click produces, and leaving hides it', async () => {
    const page = await open();
    const map = page.locator('[data-workspace-minimap]');
    const target = map.locator('.tw-workspace-overview-target');
    await expect(target).toBeHidden();
    const box = await map.boundingBox();
    const rect = (selector: string) => map.locator(selector).evaluate((element: SVGRectElement) =>
        ['x', 'y', 'width', 'height'].map(name => Math.round(Number(element.getAttribute(name)))));
    // Near a corner, the preview is clamped to where the view can actually go.
    for (const [fx, fy] of [[.8, .7], [.02, .03]]) {
        await page.mouse.move(box.x + box.width * fx, box.y + box.height * fy);
        await expect(target).toBeVisible();
        const preview = await rect('.tw-workspace-overview-target');
        await page.mouse.down(); await page.mouse.up();
        await expect.poll(() => rect('.tw-workspace-overview-viewport')).toEqual(preview);
    }
    await page.mouse.move(box.x - 40, box.y - 40);
    await expect(target).toBeHidden();
    await page.close();
});

const chooseFromMenu = async (page, menu: string, choice: string, radio = false) => {
    const map = page.locator('[data-workspace-minimap]');
    const box = await map.boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, {button: 'right'});
    await page.getByRole('menuitem', {name: menu}).hover();
    const item = page.getByRole(radio ? 'menuitemradio' : 'menuitem', {name: choice});
    await item.click();
    await expect(item).toHaveCount(0);
};
const overviewState = page => page.evaluate(() => {
    const map = document.querySelector<SVGSVGElement>('[data-workspace-minimap]');
    const rect = (element: SVGGraphicsElement) => ['x', 'y', 'width', 'height'].map(name => Number(element.getAttribute(name)));
    const shapes = map.querySelector<SVGGElement>(':scope > g').getBBox();
    return {viewBox: map.getAttribute('viewBox').split(' ').map(Number),
        viewport: rect(map.querySelector('.tw-workspace-overview-viewport')),
        shapes: [shapes.x, shapes.y, shapes.width, shapes.height], scale: (globalThis as any).fixture.workspace.scale};
});
const contains = ([x, y, width, height]: number[], [ix, iy, iwidth, iheight]: number[], slack = 1) =>
    ix >= x - slack && iy >= y - slack && ix + iwidth <= x + width + slack && iy + iheight <= y + height + slack;

test('the range menu moves the code area onto the chosen range, and the minimap keeps the whole map', async () => {
    const page = await open();
    const map = page.locator('[data-workspace-minimap]');
    // Zoomed in far enough that the scripts do not all fit in the view.
    await page.evaluate(async () => {
        const w = (globalThis as any).fixture.workspace;
        w.setScale(3);
        w.scrollbar.set(0, 0);
        await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    });
    const zoomed = await overviewState(page);
    assert.ok(!contains(zoomed.viewport, zoomed.shapes));

    // Ranges are actions, not settings: no checks.
    const box = await map.boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, {button: 'right'});
    await page.getByRole('menuitem', {name: 'Show in code area'}).hover();
    await expect(page.getByRole('menuitem', {name: 'All scripts'})).toBeVisible();
    await expect(page.getByRole('menuitemradio', {name: 'All scripts'})).toHaveCount(0);
    await page.keyboard.press('Escape');

    await chooseFromMenu(page, 'Show in code area', 'All scripts');
    await expect.poll(async () => (await overviewState(page)).scale).toBeLessThan(zoomed.scale);
    await expect.poll(async () => {
        const state = await overviewState(page);
        return contains(state.viewport, state.shapes);
    }).toBe(true);
    const scripts = await overviewState(page);
    // The minimap still shows the whole map around every script and the view, not just the chosen range.
    assert.ok(contains(scripts.viewBox, scripts.shapes) && contains(scripts.viewBox, scripts.viewport));

    // The top-left script fits at this scale, so the view only scrolls onto it.
    await page.evaluate(() => (globalThis as any).fixture.workspace.scrollbar.set(10000, 10000));
    await expect.poll(async () => (await overviewState(page)).viewport).not.toEqual(scripts.viewport);
    const away = await overviewState(page);
    await chooseFromMenu(page, 'Show in code area', 'Top-left script');
    const corner = await page.evaluate(() => {
        const boxes = (globalThis as any).fixture.workspace.getTopBlocks(false).map(block => {
            const {topLeft, bottomRight} = block.getBoundingRectangle();
            return [topLeft.x, topLeft.y, bottomRight.x - topLeft.x, bottomRight.y - topLeft.y];
        });
        const left = Math.min(...boxes.map(box => box[0])), top = Math.min(...boxes.map(box => box[1]));
        return boxes.reduce((best, box) =>
            Math.hypot(box[0] - left, box[1] - top) < Math.hypot(best[0] - left, best[1] - top) ? box : best);
    });
    await expect.poll(async () => contains((await overviewState(page)).viewport, corner)).toBe(true);
    const topLeft = await overviewState(page);
    assert.equal(topLeft.scale, away.scale);
    assert.deepEqual(topLeft.viewBox, away.viewBox);

    await page.evaluate(() => (globalThis as any).fixture.workspace.setScale(3));
    await chooseFromMenu(page, 'Show in code area', 'Whole map');
    await expect.poll(async () => {
        const state = await overviewState(page);
        return state.scale < 3 && contains(state.viewport, state.shapes);
    }).toBe(true);
    await page.close();
});

test('the minimap size is chosen from its menu and remembered, and the minimap is opaque under the pointer', async () => {
    const page = await open();
    const map = page.locator('[data-workspace-minimap]');
    const background = () => map.evaluate(element => getComputedStyle(element).backgroundColor);
    const resting = await background();
    const small = await map.boundingBox();
    await page.mouse.move(small.x + small.width / 2, small.y + small.height / 2);
    await expect.poll(background).not.toBe(resting);
    assert.doesNotMatch(await background(), /rgba\(.*, 0\.\d+\)/);
    await page.mouse.move(small.x - 40, small.y - 40);
    await expect.poll(background).toBe(resting);

    await chooseFromMenu(page, 'Minimap size', 'Large (x2)', true);
    await expect.poll(async () => (await map.boundingBox()).width).toBeGreaterThan(small.width * 1.5);
    const large = await map.boundingBox();
    await chooseFromMenu(page, 'Minimap size', 'Medium (x1.5)', true);
    await expect.poll(async () => (await map.boundingBox()).width).toBeLessThan(large.width);

    // The checked size is the current one, and a new minimap starts with it.
    const box = await map.boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, {button: 'right'});
    await page.getByRole('menuitem', {name: 'Minimap size'}).hover();
    await expect(page.getByRole('menuitemradio', {name: 'Medium (x1.5)'})).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Escape');
    await page.evaluate(async () => {await (globalThis as any).fixture.attachOverview();});
    await expect.poll(async () => (await map.boundingBox()).width).toBeGreaterThan(small.width * 1.2);
    await page.close();
});

test('zoom controls reach two percent, keep finite scroll metrics, and restore the viewport', async () => {
    const page = await open();
    const result = await page.evaluate(async () => {
        const f = (globalThis as any).fixture;
        await f.attachLayout();
        const w = f.workspace;
        for (let i = 0; i < 40; i++) w.zoomCenter(-1);
        await f.settle();
        const minimum = w.scale;
        const metrics = w.getMetrics();
        w.zoomCenter(1);
        const larger = w.scale;
        w.setScale(w.options.zoomOptions.startScale);
        return {minimum, larger, reset: w.scale, start: w.options.zoomOptions.startScale,
            finite: Object.values(metrics).filter(value => typeof value === 'number').every(Number.isFinite)};
    });
    assert.equal(result.minimum, .02); assert.ok(result.larger > .02); assert.equal(result.reset, result.start);
    assert.equal(result.finite, true);
    await page.close();
});
