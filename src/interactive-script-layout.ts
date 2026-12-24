import type {ScriptBounds} from './script-layout.ts';
import type {ScriptRelation} from './script-relations.ts';
import {arrangeSemanticScripts, type SemanticPlacement} from './semantic-script-layout.ts';

type Point = {x: number; y: number};
export type LayoutNode<T extends ScriptBounds> = SemanticPlacement<T> & {
    selected: boolean;
    pinned: boolean;
    goal: Point;
    velocity: Point;
};

const gap = 24;
const center = (box: ScriptBounds) => ({x: box.x + box.width / 2, y: box.y + box.height / 2});
const round = (p: Point) => ({x: Math.round(p.x), y: Math.round(p.y)});

/** The live model owns preview coordinates. No blocks or comments are moved here. */
export function createLayoutGraph<T extends ScriptBounds>(scripts: T[], relations: readonly ScriptRelation[], target: string,
    obstacles: ScriptBounds[], selection: string[]) {
    if ([...scripts, ...obstacles].some(s => ![s.x, s.y, s.width, s.height].every(Number.isFinite) ||
        s.width <= 0 || s.height <= 0)) throw new Error('Invalid script or comment bounds');
    const chosen = new Set(selection);
    const nodes: LayoutNode<T>[] = scripts.map(script => ({
        script, x: script.x, y: script.y, column: 0, group: 0, pinned: false,
        selected: !chosen.size || chosen.has(script.id), goal: {x: script.x, y: script.y}, velocity: {x: 0, y: 0}
    }));
    const byId = new Map(nodes.map(node => [node.script.id, node]));
    const neighbors = new Map(nodes.map(node => [node, new Set<LayoutNode<T>>()]));
    const links: {from: LayoutNode<T>; to: LayoutNode<T>; kind: ScriptRelation['kind']}[] = [];
    const seen = new Set<string>();
    for (const {source, destination, kind, unresolved} of relations) {
        if (unresolved || source.targetId !== target || destination?.targetId !== target) continue;
        const from = byId.get(source.scriptId), to = byId.get(destination.scriptId);
        if (!from || !to || from === to) continue;
        const key = JSON.stringify([source.scriptId, destination.scriptId, kind]);
        if (seen.has(key)) continue;
        seen.add(key);
        links.push({from, to, kind});
        neighbors.get(from)!.add(to);
        neighbors.get(to)!.add(from);
    }

    function select(node: LayoutNode<T>, value: boolean) {
        if (node.selected === value) return;
        node.selected = value;
        node.pinned = false;
        node.x = node.script.x;
        node.y = node.script.y;
        node.velocity = {x: 0, y: 0};
    }
    function pin(node: LayoutNode<T>, point: Point) {
        node.selected = node.pinned = true;
        Object.assign(node, round(point));
        node.velocity = {x: 0, y: 0};
    }

    // Use the same cycle-aware ranks as the one-shot layout, anchored near the selected scripts.
    async function prepare(signal: AbortSignal) {
        const active = nodes.filter(n => n.selected).map(n => n.script);
        if (!active.length) return;
        const {placements} = await arrangeSemanticScripts(active, relations, target, {signal});
        if (signal.aborted) return;
        const left = Math.min(...active.map(s => s.x)) - Math.min(...placements.map(p => p.x));
        const top = Math.min(...active.map(s => s.y)) - Math.min(...placements.map(p => p.y));
        for (const p of placements) {
            const node = byId.get(p.script.id)!;
            node.column = p.column;
            node.group = p.group;
            node.goal = round({x: left + p.x, y: top + p.y});
            node.velocity = {x: 0, y: 0};
        }
    }

    const mobile = (n: LayoutNode<T>) => n.selected && !n.pinned;
    // Sweep rectangles along x. Fixed scripts and loose comments participate only as obstacles.
    function collisions(resolve: boolean) {
        const conflicts = new Set<LayoutNode<T>>();
        const boxes = [
            ...nodes.map(node => ({id: node.script.id, width: node.script.width, height: node.script.height,
                ...round(node), node})),
            ...obstacles.map(box => ({...box, node: undefined as LayoutNode<T> | undefined}))
        ].sort((a, b) => a.x - b.x);
        const adjustments = new Map<LayoutNode<T>, Point>();
        const pushAway = (node: LayoutNode<T>, axis: 'x' | 'y', distance: number) => {
            const offset = adjustments.get(node) ?? {x: 0, y: 0};
            // Dense piles should separate locally rather than launching a block across the canvas.
            if (Math.abs(offset[axis]) < Math.abs(distance)) offset[axis] = distance;
            adjustments.set(node, offset);
        };
        for (let i = 0; i < boxes.length; i++) {
            const a = boxes[i];
            for (let j = i + 1; j < boxes.length; j++) {
                const b = boxes[j];
                if (b.x >= a.x + a.width + gap) break;
                if (!a.node?.selected && !b.node?.selected) continue;
                const dx = Math.min(a.x + a.width - b.x, b.x + b.width - a.x);
                const dy = Math.min(a.y + a.height - b.y, b.y + b.height - a.y);
                if (dx <= -gap || dy <= -gap) continue;
                if (dx > 0 && dy > 0) {
                    if (a.node?.selected) conflicts.add(a.node);
                    if (b.node?.selected) conflicts.add(b.node);
                }
                if (!resolve) continue;
                const moveA = a.node && mobile(a.node), moveB = b.node && mobile(b.node);
                if (!moveA && !moveB) continue;
                const axis = dx < dy ? 'x' : 'y';
                const sign = center(a)[axis] <= center(b)[axis] ? 1 : -1;
                const push = sign * (Math.min(dx, dy) + gap) / (moveA && moveB ? 2 : 1);
                if (moveA) pushAway(a.node, axis, -push);
                if (moveB) pushAway(b.node, axis, push);
            }
        }
        for (const [node, {x, y}] of adjustments) {
            if (x) {node.x += x; node.velocity.x = 0;}
            if (y) {node.y += y; node.velocity.y = 0;}
        }
        return conflicts;
    }

    /** Damped springs follow the ranked layout. A dragged anchor pulls its neighbors with it. */
    function step() {
        for (const node of nodes) {
            if (!mobile(node)) continue;
            let dx = 0, dy = 0, weight = 0;
            for (const other of neighbors.get(node)!) {
                if (!other.selected) continue;
                const w = other.pinned ? 3 : 1;
                dx += (other.x - other.goal.x) * w;
                dy += (other.y - other.goal.y) * w;
                weight += w;
            }
            const vx = (node.goal.x + dx / (1 + weight) - node.x) * .012;
            const vy = (node.goal.y + dy / (1 + weight) - node.y) * .012;
            node.velocity.x = node.velocity.x * .82 + vx;
            node.velocity.y = node.velocity.y * .82 + vy;
        }
        for (const node of nodes) if (mobile(node)) {
            node.x += node.velocity.x;
            node.y += node.velocity.y;
        }
        collisions(true);
    }
    return {nodes, links, neighbors, select, pin, prepare, step,
        conflicts: () => collisions(false),
        positions: () => nodes.filter(n => n.selected).map(({script, x, y, group, column}) =>
            ({script, ...round({x, y}), group, column}))};
}
