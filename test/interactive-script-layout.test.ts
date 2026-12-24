import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createLayoutGraph} from '../dist/interactive-script-layout.js';

const script = (id: string, x: number, y: number) => ({id, x, y, width: 180, height: 90});
const end = (scriptId: string, targetId = 'local') => ({scriptId, targetId, blockId: scriptId});
const edge = (a: string, b: string, target?: string) => ({
    source: end(a), destination: end(b, target), kind: 'message' as const, label: 'go', wait: false
});

test('only selected scripts move, along local links, with drag constraints and independent obstacles', async () => {
    const scripts = [script('a', 450, 90), script('b', 50, 90), script('fixed', 360, 90)];
    const graph = createLayoutGraph(scripts, [edge('a', 'b'), edge('a', 'b'), edge('a', 'fixed', 'remote')],
        'local', [script('note', 50, 440)], ['a', 'b']);
    assert.equal(graph.links.length, 1);
    const [a, b, fixed] = graph.nodes;
    await graph.prepare(new AbortController().signal);
    graph.step();
    assert.ok(a.x < 450 && a.x > 50);
    graph.pin(a, {x: 60, y: 270});
    for (let i = 0; i < 180; i++) graph.step();
    assert.deepEqual([a.x, a.y], [60, 270]);
    assert.ok(b.x > a.x && b.y > 120);
    assert.equal(graph.conflicts().size, 0);
    assert.deepEqual([fixed.x, fixed.y], [360, 90]);
    assert.equal(graph.positions().length, 2);
    graph.pin(b, {x: 60, y: 270});
    assert.equal(graph.conflicts().size, 2);
    graph.pin(b, {x: 60, y: 440});
    assert.ok(graph.conflicts().has(b));
    graph.select(b, false);
    assert.equal(graph.conflicts().size, 0);
    assert.deepEqual([b.x, b.y], [50, 90]);
    assert.equal(scripts[0].x, 450);
});

test('cancelled planning cannot change the displayed positions', async () => {
    const graph = createLayoutGraph([script('a', 20, 30), script('b', 100, 400)], [edge('a', 'b')], 'local', [], []);
    const initial = graph.positions();
    const controller = new AbortController();
    const pending = graph.prepare(controller.signal);
    controller.abort();
    await assert.rejects(pending, /cancelled/);
    assert.deepEqual(graph.positions(), initial);
});
