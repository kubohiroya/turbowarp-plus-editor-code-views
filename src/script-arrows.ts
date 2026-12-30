import {createOutlineWorker} from './script-outline-worker-client.ts';
import type {OutlineCut} from './script-outline-worker.ts';
import {outlinePoint} from './script-outline.ts';
import {isCulled, measureOutlines, offscreenAttribute, shapeBounds} from './culled-scripts.ts';
import {isFoldedDefinition} from './procedure-edits.ts';
import {readScriptRelations, type RelationTarget, type ScriptEndpoint, type ScriptRelation} from './script-relations.ts';

/** `reference` (arrows declared by extension blocks) follows the other kinds when a caller omits it. */
export type ScriptRelationVisibility = {function: boolean; message: boolean; reference?: boolean};
const shown = (visibility: ScriptRelationVisibility, kind: ScriptRelation['kind']) =>
    kind === 'reference' ? visibility.reference ?? (visibility.function || visibility.message) : visibility[kind];
const anyShown = (visibility: ScriptRelationVisibility) => visibility.function || visibility.message || shown(visibility, 'reference');

export interface ScriptRelationContext {
    vm?: {
        runtime?: {targets?: readonly RelationTarget[]; on?(name: string, listener: () => void): void;
            removeListener?(name: string, listener: () => void): void};
        on?(name: string, listener: () => void): void;
        removeListener?(name: string, listener: () => void): void;
        setEditingTarget?(id: string): void;
    };
    getTarget(): RelationTarget | undefined;
    /** A child window receives the parent's graph rather than interpreting a partial project. */
    getRelations?(): readonly ScriptRelation[];
    getLocale?(): string;
    getTargetName?(id: string): string | undefined;
    navigate?(endpoint: ScriptEndpoint): void;
    initialVisibility?: ScriptRelationVisibility;
}

type Point = {x: number; y: number};
type Box = Point & {width: number; height: number};
type CutRequests = Map<string, OutlineCut>;
type Anchor = {id: string; box: Box; point(side: 'left' | 'right', fraction: number, requests?: CutRequests): Point};
type Drawing = {relation: ScriptRelation; source?: Anchor; destination?: Anchor; count: number;
    serialRoute?: {right: number; top: number; left?: number; clearance: number; radius: number}};

function roundedRoute(points: Point[], radii: readonly number[]) {
    let path = `M ${points[0].x} ${points[0].y}`;
    for (let index = 1; index < points.length - 1; index++) {
        const before = points[index - 1], corner = points[index], after = points[index + 1];
        const entering = Math.hypot(corner.x - before.x, corner.y - before.y);
        const leaving = Math.hypot(after.x - corner.x, after.y - corner.y);
        const size = Math.min(radii[index - 1], entering / 2, leaving / 2);
        if (!size) {path += ` L ${corner.x} ${corner.y}`; continue;}
        const first = {x: corner.x + (before.x - corner.x) * size / entering,
            y: corner.y + (before.y - corner.y) * size / entering};
        const last = {x: corner.x + (after.x - corner.x) * size / leaving,
            y: corner.y + (after.y - corner.y) * size / leaving};
        path += ` L ${first.x} ${first.y} Q ${corner.x} ${corner.y} ${last.x} ${last.y}`;
    }
    const end = points.at(-1);
    return `${path} L ${end.x} ${end.y}`;
}
const ns = 'http://www.w3.org/2000/svg';
// The shared workspace owns navigation even when an arrow is in a read-only preview.
const navigators = new WeakMap<object, (endpoint: ScriptEndpoint) => void>();
export function registerScriptRelationNavigation(vm: object, navigate: (endpoint: ScriptEndpoint) => void) {
    navigators.set(vm, navigate);
    return () => { if (navigators.get(vm) === navigate) navigators.delete(vm); };
}

const transform = (matrix: DOMMatrix, {x, y}: Point): Point => ({
    x: matrix.a * x + matrix.c * y + matrix.e,
    y: matrix.b * x + matrix.d * y + matrix.f
});

/** One renderer and semantic stylesheet serve live code, folded scripts, previews and serial layouts. */
export function attachScriptArrows({workspace, vm, getTarget, getRelations, getLocale, getTargetName, navigate,
    initialVisibility}: ScriptRelationContext & {
    workspace: {
        getInjectionDiv(): HTMLElement;
        getCanvas(): SVGElement;
        getParentSvg(): SVGElement;
        getBlockById?(id: string): {width?: number; height?: number; getSvgRoot(): SVGElement | null} | null;
        addChangeListener?(listener: (event: {type?: string}) => void): void;
        removeChangeListener?(listener: (event: {type?: string}) => void): void;
        centerOnBlock(id: string): void;
        RTL?: boolean;
    };
}) {
    const injection = workspace.getInjectionDiv();
    const document = injection.ownerDocument;
    const view = document.defaultView;
    const canvas = workspace.getCanvas();
    const layer = document.createElementNS(ns, 'g');
    layer.setAttribute('data-script-relation-layer', '');
    layer.setAttribute('aria-hidden', 'true');
    layer.setAttribute('pointer-events', 'none');
    // Keep arrow mutations outside the block canvas observed by the minimap and serial previews.
    canvas.before(layer);
    const destinations = document.createElement('div');
    destinations.className = 'tw-script-relation-guide tw-script-relation-destinations';
    destinations.dataset.scriptRelationGuide = '';
    destinations.dataset.codeViewControl = '';
    destinations.hidden = true;
    // Blockly listens on the document; operating these controls must not delete or undo a block.
    destinations.addEventListener('keydown', event => {
        if (event.key !== 'Tab') event.stopPropagation();
    });
    injection.append(destinations);
    let projection: SVGSVGElement | null = null;
    let projectedLayer: SVGGElement | undefined;
    let progressiveProjection = false;
    let pendingCuts = false;
    let workerUnavailable = false;
    const outlineWorker = createOutlineWorker(view);
    const workerCuts = new Map<string, number | null>();
    let frame: number | undefined;
    let disposed = false;
    let dirty = true;
    let graph: readonly ScriptRelation[] = [];
    let selected: string | undefined;
    let enabled = true;
    let visibility: ScriptRelationVisibility = {...initialVisibility ?? {function: true, message: true}};
    let geometryChanged = true;
    let lastMatrix: DOMMatrix | undefined;
    let edgeDrawings: {key: string; drawing: Drawing; group: SVGGElement; highlighted: boolean}[] = [];
    let viewportDrawings: {drawing: Drawing; visible: boolean}[] = [];
    let measuredAnchors = new Map<string, Anchor | undefined>();
    const renderedGroups = new WeakMap<SVGGElement, Map<string, SVGGElement>>();
    const syncTransform = (matrix: DOMMatrix) => {
        // Workspace dragging lends the two native canvases to a separate SVG which must keep exactly two children.
        // Leave our layer in place and project that surface's transform back into its original parent instead.
        const parent = layer.parentElement as unknown as SVGGraphicsElement;
        const relative = canvas.parentElement !== layer.parentElement && parent.getScreenCTM()?.inverse().multiply(matrix);
        const transform = relative ? `matrix(${relative.a},${relative.b},${relative.c},${relative.d},${relative.e},${relative.f})` :
            canvas.getAttribute('transform');
        if (layer.getAttribute('transform') !== transform) {
            if (transform === null) layer.removeAttribute('transform');
            else layer.setAttribute('transform', transform);
        }
    };
    const markedScripts = new Map<SVGElement, 'source' | 'related'>();
    const text = () => /^ja(?:-|$)/i.test(getLocale?.() ?? document.documentElement.lang) ? {
        title: '呼び出しの矢印', function: '関数呼び出し', message: 'メッセージ送信', reference: '参照', wait: '送って待つ',
        dynamic: '実行時に決定', missing: '接続先が見つかりません', ambiguous: '接続先が複数の定義に一致',
        incoming: '呼び出し元', outgoing: '接続先', count: '件'
    } : {
        title: 'Script arrows', function: 'Function call', message: 'Message send', reference: 'Reference', wait: 'Send and wait',
        dynamic: 'Determined at runtime', missing: 'Destination not found', ambiguous: 'Multiple definitions match',
        incoming: 'Source', outgoing: 'Destination', count: 'calls'
    };

    function element<K extends keyof SVGElementTagNameMap>(tag: K, attributes: Record<string, string> = {}) {
        const node = document.createElementNS(ns, tag);
        for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
        return node;
    }

    function markScripts(next: Map<SVGElement, 'source' | 'related'>) {
        for (const [root, role] of markedScripts) {
            if (next.get(root) !== role) root.removeAttribute(`data-script-relation-${role === 'source' ? 'drag-source' : 'related'}`);
        }
        for (const [root, role] of next) {
            if (markedScripts.get(root) !== role) root.setAttribute(`data-script-relation-${role === 'source' ? 'drag-source' : 'related'}`, '');
        }
        markedScripts.clear();
        for (const entry of next) markedScripts.set(...entry);
    }

    function blockRoot(id: string, roots: Map<string, SVGElement>) {
        // Blockly lends a dragged stack to an SVG outside the canvas; the Block keeps its SVG identity.
        return roots.get(id) ?? (!projection ? workspace.getBlockById?.(id)?.getSvgRoot() ?? undefined : undefined);
    }

    function go(endpoint: ScriptEndpoint) {
        const target = getTarget();
        const current = vm?.runtime?.targets?.find(item => item.id === endpoint.targetId);
        if (vm && (!current || !current.blocks._blocks[endpoint.blockId])) return;
        const handler = navigate ?? (vm && navigators.get(vm));
        if (handler) handler(endpoint);
        else {
            if (endpoint.targetId !== target?.id) vm?.setEditingTarget?.(endpoint.targetId);
            view.requestAnimationFrame(() => {
                if (!disposed) workspace.centerOnBlock(endpoint.blockId);
            });
        }
    }

    type GuideItem = {kind: ScriptRelation['kind']; label: string; text: string; endpoint?: ScriptEndpoint};
    function addGuideButton() {
        const button = document.createElement('button');
        const label = document.createTextNode('');
        const entry = {button, label, endpoint: undefined as ScriptEndpoint | undefined};
        button.type = 'button';
        button.hidden = true;
        button.append(label);
        button.addEventListener('click', () => {if (entry.endpoint) go(entry.endpoint);});
        destinations.append(button);
        return entry;
    }

    // Keep the first destination slot attached before interaction. Larger lists grow the pool when needed.
    const guideButtons = [addGuideButton()];
    function paintGuides(items: GuideItem[]) {
        for (const [index, item] of items.entries()) {
            if (!guideButtons[index]) guideButtons.push(addGuideButton());
            const entry = guideButtons[index];
            const {button, label, endpoint} = entry;
            if (button.ownerDocument.activeElement === button &&
                (endpoint?.targetId !== item.endpoint?.targetId || endpoint?.blockId !== item.endpoint?.blockId)) button.blur();
            entry.endpoint = item.endpoint;
            if (label.data !== item.text) label.data = item.text;
            setAttribute(button, 'aria-label', item.label);
            setAttribute(button, 'data-script-relation', item.kind);
            button.toggleAttribute('data-highlighted', true);
            button.toggleAttribute('disabled', !item.endpoint);
            button.toggleAttribute('hidden', false);
        }
        for (let index = items.length; index < guideButtons.length; index++) {
            const entry = guideButtons[index];
            entry.endpoint = undefined;
            entry.button.removeAttribute('data-highlighted');
            entry.button.toggleAttribute('hidden', true);
        }
        destinations.toggleAttribute('hidden', !items.length);
    }

    function anchor(endpoint: ScriptEndpoint, target: RelationTarget, roots: Map<string, SVGElement>, inverse: DOMMatrix): Anchor | undefined {
        if (endpoint.targetId !== target.id) return;
        const top = blockRoot(endpoint.scriptId, roots);
        // A script hidden by the one-script view is not the same as its folded body.
        if (!top || top.closest('[data-tw-plus-hidden]')) return;
        // Native viewport culling hides the whole stack, but its real endpoints still exist.
        const culled = !projection && isCulled(top);
        if (!culled && !top.getClientRects().length) return;
        const folded = isFoldedDefinition(target.blocks._blocks[endpoint.scriptId]);
        let id = folded ? endpoint.scriptId : endpoint.blockId;
        let root = blockRoot(id, roots);
        // Native Blockly collapsing can also hide a caller inside a control block.
        const visited = new Set<string>();
        const hidden = (node: SVGElement) => {
            if (node.closest('[data-tw-plus-hidden]')) return true;
            if (!culled) return !node.getClientRects().length || view.getComputedStyle(node).display === 'none';
            // A collapsed parent below the culled stack still needs its visible proxy anchor. Culling hides every
            // block in the stack; Blockly's own collapsing sets the block's inline display.
            for (let ancestor = node; ancestor && ancestor !== top; ancestor = ancestor.parentElement as unknown as SVGElement) {
                if (ancestor.style.display === 'none') return true;
            }
            return false;
        };
        while (root && hidden(root) && !visited.has(id)) {
            visited.add(id);
            id = target.blocks._blocks[id]?.parent ?? '';
            root = blockRoot(id, roots);
        }
        if (!root) return;
        const path = root.querySelector<SVGGeometryElement>(':scope > .blocklyPath');
        const matrix = (path ?? root as SVGGraphicsElement).getScreenCTM();
        if (!matrix) return;
        const block = workspace.getBlockById?.(id);
        const bounds = path ? shapeBounds(path) : {x: workspace.RTL ? -(block?.width ?? 0) : 0,
            y: 0, width: block?.width ?? 0, height: block?.height ?? 0};
        if (!bounds.width || !bounds.height) return;
        const convert = (point: Point) => transform(inverse, transform(matrix, point));
        const first = convert(bounds);
        const last = convert({x: bounds.x + bounds.width, y: bounds.y + bounds.height});
        const points = new Map<string, Point>();
        return {id, box: {x: Math.min(first.x, last.x), y: Math.min(first.y, last.y),
            width: Math.abs(last.x - first.x), height: Math.abs(last.y - first.y)}, point(side, fraction, requests) {
            const localSide = first.x <= last.x ? side : side === 'left' ? 'right' : 'left';
            const y = bounds.y + bounds.height * fraction;
            const fallback = {x: bounds.x + (localSide === 'right' ? bounds.width : 0), y};
            const key = `${localSide}:${fraction}`;
            const data = progressiveProjection && !workerUnavailable && path?.getAttribute('d');
            if (data) {
                const cutKey = `${localSide}:${y.toFixed(6)}:${data}`;
                if (requests && !workerCuts.has(cutKey)) requests.set(cutKey, {data, y, left: localSide === 'left'});
                const x = workerCuts.get(cutKey);
                if (typeof x === 'number') return convert({x, y});
            }
            if (requests) return convert(fallback);
            if (!points.has(key)) points.set(key, convert(path ? outlinePoint(path, bounds, localSide, fraction) : fallback));
            return points.get(key);
        }};
    }

    function arrowEndpoints({relation, source, destination}: Drawing, requests?: CutRequests) {
        const recursive = source && destination && relation.source.scriptId === relation.destination.scriptId &&
            relation.source.targetId === relation.destination.targetId;
        return {
            start: source?.point('right', recursive ? .75 : .5, requests),
            end: destination?.point('left', recursive ? .25 : Math.min(.5, 24 / destination.box.height), requests),
            recursive
        };
    }

    function arrowGeometry(drawing: Drawing, matrix: DOMMatrix, inverse: DOMMatrix, area: DOMRect, highlighted: boolean) {
        const {source, destination, serialRoute} = drawing;
        // Anchor an external link to the viewport edge; the list itself remains keyboard accessible.
        const local = source ?? destination;
        const edgeX = source ? area.right - 12 : area.left + 12;
        const screenY = transform(matrix, {x: local.box.x, y: local.box.y + local.box.height / 2}).y;
        const edge = transform(inverse, {x: edgeX, y: Math.max(area.top + 12, Math.min(area.bottom - 12, screenY))});
        const endpoints = arrowEndpoints(drawing);
        const start = endpoints.start ?? edge;
        const end = endpoints.end ?? edge;
        const bend = Math.max(36, Math.abs(end.x - start.x) / 2);
        let path = `M ${start.x} ${start.y} C ${start.x + bend} ${start.y}, ${end.x - bend} ${end.y}, ${end.x} ${end.y}`;
        const {recursive} = endpoints;
        let badgePoint = {x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 - 6};
        if (recursive) {
            const right = Math.max(source.box.x + source.box.width, destination.box.x + destination.box.width) + 144;
            const left = Math.min(source.box.x, destination.box.x) - 72;
            const top = Math.min(source.box.y, destination.box.y) - 64;
            const middle = (left + right) / 2;
            path = `M ${start.x} ${start.y} C ${right} ${start.y}, ${right} ${top}, ${middle} ${top}` +
                ` C ${left} ${top}, ${left} ${end.y}, ${end.x} ${end.y}`;
            badgePoint = {x: middle, y: top - 6};
        }
        if (serialRoute && source && destination) {
            const {right, top, left, clearance, radius} = serialRoute;
            // Leave room beside every script before turning vertically, then return through the gap above the hat.
            // A destination inside the script is approached from the script's left edge, clear of its outer blocks.
            const approach = Math.min(end.x, left ?? end.x) - clearance;
            path = roundedRoute([start, {x: right, y: start.y}, {x: right, y: top},
                {x: approach, y: top}, {x: approach, y: end.y}, end], [radius, radius, clearance, clearance]);
            badgePoint = {x: right, y: (start.y + top) / 2};
        }
        const head = `M ${end.x - 9} ${end.y - 5} L ${end.x} ${end.y} L ${end.x - 9} ${end.y + 5}`;
        return {path, head, recursive, badgePoint};
    }

    function setAttribute(node: Element | null, name: string, value: string | number) {
        const text = String(value);
        if (node && node.getAttribute(name) !== text) node.setAttribute(name, text);
    }

    function prepareArrow(drawing: Drawing, matrix: DOMMatrix, inverse: DOMMatrix, area: DOMRect, highlighted: boolean,
        previous?: SVGGElement) {
        const {relation, source, destination, count} = drawing;
        const {path, head, recursive, badgePoint} = arrowGeometry(drawing, matrix, inverse, area, highlighted);
        const strings = text();
        const waiting = relation.kind === 'message' && relation.wait;
        const label = `${strings[relation.kind]}: ${relation.label}${waiting ? ` · ${strings.wait}` : ''}`;
        const group = previous ?? element('g');
        if (!previous) group.append(element('title'), element('path', {class: 'tw-script-relation-line'}),
            element('path', {class: 'tw-script-relation-head'}));
        return {group, paint() {
            setAttribute(group, 'data-script-relation', relation.kind);
            setAttribute(group, 'data-source-block', source?.id ?? relation.source.blockId);
            setAttribute(group, 'data-source-call', relation.source.blockId);
            setAttribute(group, 'data-destination-block', destination?.id ?? relation.destination?.blockId ?? '');
            setAttribute(group, 'data-count', count);
            setAttribute(group, 'data-wait', String(relation.wait));
            group.toggleAttribute('data-highlighted', highlighted);
            group.toggleAttribute('data-recursive', Boolean(recursive));
            group.toggleAttribute('data-script-external', !source || !destination);
            const [description, line, arrowhead] = Array.from(group.children);
            if (description.textContent !== label) description.textContent = label;
            setAttribute(line, 'd', path);
            setAttribute(arrowhead, 'd', head);
            const currentBadge = group.children[3];
            if (count > 1) {
                const badge = currentBadge ?? element('text', {class: 'tw-script-relation-badge', 'text-anchor': 'middle'});
                setAttribute(badge, 'x', badgePoint.x);
                setAttribute(badge, 'y', badgePoint.y);
                if (badge.textContent !== `×${count}`) badge.textContent = `×${count}`;
                if (!currentBadge) group.append(badge);
            } else currentBadge?.remove();
        }};
    }

    /**
     * A box that certainly contains the arrow, read from the anchor boxes alone so culling needs no outline cuts.
     * Each Bézier segment stays inside the hull of its control points, which the box covers.
     */
    function routeBounds({relation, source, destination, serialRoute}: Drawing): Box {
        const boxes = [source, destination].filter(Boolean).map(anchor => anchor.box);
        let left = Math.min(...boxes.map(box => box.x));
        let right = Math.max(...boxes.map(box => box.x + box.width));
        let top = Math.min(...boxes.map(box => box.y));
        const bottom = Math.max(...boxes.map(box => box.y + box.height));
        // An external link is pinned to the viewport edge, so only its local block decides whether it is shown.
        if (source && destination) {
            // Control points sit `bend` beyond each end, and the ends lie inside their boxes.
            const bend = Math.max(36, (right - left) / 2);
            left -= bend;
            right += bend;
            const recursive = relation.source.scriptId === relation.destination.scriptId &&
                relation.source.targetId === relation.destination.targetId;
            if (recursive) {
                left -= 72;
                right += 144;
                top -= 64;
            }
            if (serialRoute) {
                right = Math.max(right, serialRoute.right);
                top = Math.min(top, serialRoute.top);
                left = Math.min(left, (serialRoute.left ?? left) - serialRoute.clearance);
            }
        }
        return {x: left, y: top, width: right - left, height: bottom - top};
    }

    // Screen pixels for the stroke, the arrowhead and the ×n badge drawn around a route.
    const routeMargin = 24;
    /** Omit only arrows that certainly cannot be seen, so an arrow being followed does not vanish while scrolling. */
    function inViewport(drawing: Drawing, matrix: DOMMatrix, area: DOMRect) {
        const box = routeBounds(drawing);
        const first = transform(matrix, box);
        const last = transform(matrix, {x: box.x + box.width, y: box.y + box.height});
        const margin = drawing.source && drawing.destination ? routeMargin : 0;
        return Math.max(first.x, last.x) + margin > area.left && Math.min(first.x, last.x) - margin < area.right &&
            Math.max(first.y, last.y) + margin > area.top && Math.min(first.y, last.y) - margin < area.bottom;
    }

    function render() {
        frame = undefined;
        if (disposed) return;
        if (!enabled || !anyShown(visibility)) { clear(); return; }
        const strings = text();
        const toolbox = injection.querySelector<HTMLElement>(':scope > .blocklyToolboxDiv');
        const toolboxBounds = toolbox?.getBoundingClientRect();
        const horizontal = toolbox?.hasAttribute('data-horizontal-block-palette');
        // The horizontal palette sits above the blocks, including in the Editor's default layout.
        const guideTop = horizontal ? Math.max(10, toolboxBounds.bottom - injection.getBoundingClientRect().top + 10) : 10;
        const drawingRoot = projection ?? canvas;
        const drawingLayer = projection ? projectedLayer : layer;
        if (!drawingLayer) return;
        const target = getTarget();
        if (!target) { clear(); return; }
        const matrix = (drawingRoot as SVGGraphicsElement).getScreenCTM();
        if (!matrix) { markScripts(new Map()); return; }
        const inverse = matrix.inverse();
        if (![inverse.a, inverse.b, inverse.c, inverse.d, inverse.e, inverse.f].every(Number.isFinite)) {
            markScripts(new Map());
            return;
        }
        // Read the viewport once, before committing any arrow or guide mutations.
        const area = (projection ?? workspace.getParentSvg()).getBoundingClientRect();
        const sameScale = lastMatrix && matrix.a === lastMatrix.a && matrix.b === lastMatrix.b &&
            matrix.c === lastMatrix.c && matrix.d === lastMatrix.d;
        const reuseAnchors = !geometryChanged && !projection && sameScale;
        if (reuseAnchors &&
            viewportDrawings.every(item => item.visible === inViewport(item.drawing, matrix, area))) {
            const geometry = edgeDrawings.map(item => ({...item,
                shape: arrowGeometry(item.drawing, matrix, inverse, area, item.highlighted)}));
            syncTransform(matrix);
            for (const {group, shape} of geometry) {
                setAttribute(group.querySelector('.tw-script-relation-line'), 'd', shape.path);
                setAttribute(group.querySelector('.tw-script-relation-head'), 'd', shape.head);
                const count = group.querySelector('.tw-script-relation-badge');
                setAttribute(count, 'x', shape.badgePoint.x);
                setAttribute(count, 'y', shape.badgePoint.y);
            }
            lastMatrix = matrix;
            return;
        }
        geometryChanged = false;
        lastMatrix = matrix;
        edgeDrawings = [];
        viewportDrawings = [];
        if (!reuseAnchors) measuredAnchors = new Map();
        const paint: SVGElement[] = [];
        const paintArrows: (() => void)[] = [];
        const guides: GuideItem[] = [];
        const previousGroups = renderedGroups.get(drawingLayer);
        const nextGroups = new Map<string, SVGGElement>();
        if (getRelations) graph = getRelations();
        else if (dirty) {
            graph = readScriptRelations(vm?.runtime?.targets ?? [target]);
            dirty = false;
        }
        const roots = new Map<string, SVGElement>();
        for (const root of drawingRoot.querySelectorAll<SVGElement>('[data-id]')) roots.set(root.dataset.id, root);
        const nativeSelection = [...roots.values()].find(root => root.classList.contains('blocklySelected'))?.dataset.id;
        const emphasized = selected ?? scriptOf(nativeSelection, target);
        const dragging = !projection && injection.querySelector<SVGElement>('[data-id].blocklyDragging');
        const draggedIds = new Set<string>();
        if (dragging) {
            draggedIds.add(dragging.dataset.id);
            for (const root of dragging.querySelectorAll<SVGElement>('[data-id]')) draggedIds.add(root.dataset.id);
        }
        const inDrag = (endpoint?: ScriptEndpoint) => Boolean(endpoint && endpoint.targetId === target.id && draggedIds.has(endpoint.blockId));
        const incident = (relation: ScriptRelation) => inDrag(relation.source) || inDrag(relation.destination);
        const drawings = new Map<string, Drawing>();
        const measuredAnchor = (endpoint: ScriptEndpoint) => {
            const key = `${endpoint.targetId}\0${endpoint.scriptId}\0${endpoint.blockId}`;
            if (!measuredAnchors.has(key)) measuredAnchors.set(key, anchor(endpoint, target, roots, inverse));
            return measuredAnchors.get(key);
        };
        const relations = graph.filter(relation => shown(visibility, relation.kind) &&
            (relation.source.targetId === target.id || relation.destination?.targetId === target.id));
        // Measuring a script outside the view changes the document, so measure them all before reading any position.
        if (!projection) {
            const outlines = relations.flatMap(({source, destination}) => [source, destination])
                .filter(endpoint => endpoint?.targetId === target.id)
                .map(endpoint => blockRoot(isFoldedDefinition(target.blocks._blocks[endpoint.scriptId]) ?
                    endpoint.scriptId : endpoint.blockId, roots)?.querySelector<SVGGraphicsElement>(':scope > .blocklyPath'));
            measureOutlines(outlines.filter(Boolean));
        }
        for (const relation of relations) {
            const source = measuredAnchor(relation.source);
            const destination = relation.destination && measuredAnchor(relation.destination);
            if (!source && !destination) continue;
            const key = JSON.stringify([relation.kind, source?.id ?? relation.source,
                destination?.id ?? relation.destination, relation.wait, relation.unresolved, relation.label]);
            const existing = drawings.get(key);
            if (existing) existing.count++;
            else drawings.set(key, {relation, source, destination, count: 1});
        }
        if (progressiveProjection && !workerUnavailable) {
            const requests: CutRequests = new Map();
            for (const drawing of drawings.values()) {
                if (inViewport(drawing, matrix, area)) arrowEndpoints(drawing, requests);
            }
            if (requests.size) {
                if (!pendingCuts) {
                    pendingCuts = true;
                    const keys = [...requests.keys()];
                    void outlineWorker.calculate([...requests.values()]).then(results => {
                        pendingCuts = false;
                        if (disposed) return;
                        if (results) {
                            if (workerCuts.size + keys.length > Math.max(4096, 2 * keys.length)) workerCuts.clear();
                            for (const [i, key] of keys.entries()) workerCuts.set(key, results[i]);
                        } else workerUnavailable = true;
                        // Re-read the current projection. The worker only returns intrinsic coordinates.
                        if (progressiveProjection) schedule();
                    });
                }
                return;
            }
        }
        // Keep the original viewport until we can draw routes and size the projection together.
        if (projection) {
            const unit = 1 / (Math.hypot(matrix.a, matrix.b) || 1);
            const scripts = new Map<string, Box>();
            for (const root of projection.querySelectorAll<SVGGraphicsElement>('[data-script-view-block]')) {
                const rect = root.getBoundingClientRect();
                const first = transform(inverse, {x: rect.left, y: rect.top});
                const last = transform(inverse, {x: rect.right, y: rect.bottom});
                scripts.set(root.getAttribute('data-script-view-block'),
                    {x: first.x, y: first.y, width: last.x - first.x, height: last.y - first.y});
            }
            const rightEdge = [...scripts.values()].reduce((edge, box) => Math.max(edge, box.x + box.width), 0);
            let lane = 0;
            for (const drawing of drawings.values()) {
                if (!drawing.source || !drawing.destination) continue;
                const destination = scripts.get(drawing.relation.destination.scriptId);
                if (!destination) continue;
                drawing.serialRoute = {right: rightEdge + (96 + lane * 16) * unit,
                    top: destination.y - (14 + lane % 4 * 6) * unit, left: destination.x, clearance: 8 * unit, radius: 48 * unit};
                lane++;
            }
            // Reserve actual scrollable SVG width for the right-hand routes while preserving the block scale.
            const box = projection.viewBox.baseVal;
            const width = Math.ceil(rightEdge + (112 + Math.max(0, lane - 1) * 16) * unit);
            if (lane && width > box.width) {
                const scale = Math.hypot(matrix.a, matrix.b);
                projection.setAttribute('viewBox', `${box.x} ${box.y} ${width} ${box.height}`);
                projection.setAttribute('width', String(width * scale));
            }
        }
        const related = new Set<string>();
        for (const relation of graph) if (shown(visibility, relation.kind) && dragging && incident(relation)) {
            if (inDrag(relation.source) && relation.destination?.targetId === target.id && !inDrag(relation.destination)) {
                related.add(relation.destination.scriptId);
            }
            if (inDrag(relation.destination) && relation.source.targetId === target.id && !inDrag(relation.source)) {
                related.add(relation.source.scriptId);
            }
        }
        const marked = new Map<SVGElement, 'source' | 'related'>();
        if (dragging) marked.set(dragging, 'source');
        for (const id of related) {
            const root = blockRoot(id, roots);
            if (root && root.getClientRects().length && !root.closest('[data-tw-plus-hidden]')) marked.set(root, 'related');
        }
        // Shade the whole stack, including its body; the original block paint and runtime glow stay intact.
        for (const [root, role] of marked) {
            const bounds = root.getBoundingClientRect();
            const first = transform(inverse, {x: bounds.left, y: bounds.top});
            const last = transform(inverse, {x: bounds.right, y: bounds.bottom});
            paint.push(element('rect', {x: String(first.x - 7), y: String(first.y - 7),
                width: String(Math.max(0, last.x - first.x) + 14), height: String(Math.max(0, last.y - first.y) + 14),
                rx: '10', class: 'tw-script-relation-script-highlight', 'data-emphasis': role}));
        }
        for (const [key, drawing] of drawings) {
            const visible = inViewport(drawing, matrix, area);
            viewportDrawings.push({drawing, visible});
            if (!visible) continue;
            const {relation, source, destination, count} = drawing;
            const highlighted = dragging ? incident(relation) :
                emphasized && (emphasized === relation.source.scriptId || emphasized === relation.destination?.scriptId);
            if ((!source || !destination) && highlighted) {
                const endpoint = source ? relation.destination : relation.source;
                const name = endpoint && (getTargetName?.(endpoint.targetId) ??
                    vm?.runtime?.targets?.find(item => item.id === endpoint.targetId)?.getName?.());
                const reason = relation.unresolved && strings[relation.unresolved];
                const description = `${name ? `${name} · ` : ''}` +
                    `${relation.label}${reason ? ` · ${reason}` : ''}${count > 1 ? ` ×${count}` : ''}`;
                guides.push({kind: relation.kind, endpoint, label: `${strings[relation.kind]}: ${description}`, text: description});
            }
            const arrow = prepareArrow(drawing, matrix, inverse, area, Boolean(highlighted), previousGroups?.get(key));
            const group = arrow.group;
            paintArrows.push(arrow.paint);
            nextGroups.set(key, group);
            if (!source || !destination) edgeDrawings.push({key, drawing, group, highlighted: Boolean(highlighted)});
            paint.push(group);
        }
        syncTransform(matrix);
        // Keep attached groups in place while updating their paths and highlights after all geometry reads.
        for (const paintArrow of paintArrows) paintArrow();
        layer.style.display = projection ? 'none' : '';
        drawingLayer.toggleAttribute('data-script-dragging', Boolean(dragging));
        // Keep unchanged lines in place, including when an unrelated script was edited or dragged.
        const wanted = new Set(paint);
        for (const child of Array.from(drawingLayer.children)) if (!wanted.has(child as SVGElement)) child.remove();
        let cursor = drawingLayer.firstChild;
        for (const node of paint) {
            if (node === cursor) cursor = cursor.nextSibling;
            else drawingLayer.insertBefore(node, cursor);
        }
        renderedGroups.set(drawingLayer, nextGroups);
        destinations.style.top = `${guideTop}px`;
        paintGuides(guides);
        markScripts(marked);
    }

    function clear() {
        if (layer.childElementCount) layer.replaceChildren();
        if (projectedLayer?.childElementCount) projectedLayer.replaceChildren();
        paintGuides([]);
        edgeDrawings = [];
        viewportDrawings = [];
        measuredAnchors.clear();
        lastMatrix = undefined;
        renderedGroups.delete(layer);
        if (projectedLayer) renderedGroups.delete(projectedLayer);
        markScripts(new Map());
    }

    function schedule() {
        if (!enabled || !anyShown(visibility)) { clear(); return; }
        if (!disposed && frame === undefined) frame = view.requestAnimationFrame(render);
    }
    function update() {
        geometryChanged = true;
        schedule();
    }
    function changed() { dirty = true; update(); }
    function scriptOf(id: string | undefined, target = getTarget()) {
        const blocks = target?.blocks._blocks;
        const visited = new Set<string>();
        while (id && blocks?.[id]?.parent && !visited.has(id)) { visited.add(id); id = blocks[id].parent; }
        return id;
    }
    function selectedScript(event: Event) {
        if ((event.target as Element).closest?.('[data-script-relation-guide]')) return;
        const node = (event.target as Element).closest?.('[data-id]') as SVGElement | null;
        const id = scriptOf(node?.dataset.id);
        if (id !== selected) { selected = id; update(); }
    }
    const dragSurface = injection.querySelector('.blocklyBlockDragSurface');
    const workspaceDragSurface = injection.querySelector('.blocklyWsDragSurface');
    const mutations = new view.MutationObserver(records => {
        // Panning also translates the empty drag surface. It has no endpoints until a block is dragged.
        const dragging = injection.querySelector('[data-id].blocklyDragging');
        // Loading a long script leaves tens of thousands of records. The first one that is not a pan settles it.
        let panned = false;
        for (const record of records) {
            const {target, attributeName, type} = record;
            if (attributeName === offscreenAttribute || attributeName?.startsWith('data-script-relation-')) continue;
            if (target === layer || layer.contains(target) || !dragging && dragSurface?.contains(target)) continue;
            if (projection || type !== 'attributes' ||
                !(target === canvas && attributeName === 'transform' || target === workspaceDragSurface)) {
                update();
                return;
            }
            panned = true;
        }
        if (panned) schedule();
    });
    mutations.observe(canvas, {attributes: true, childList: true, subtree: true});
    // Its CSS translation changes on every drag step, while the workspace canvas stays untouched.
    if (dragSurface) mutations.observe(dragSurface, {attributes: true, childList: true, subtree: true});
    if (workspaceDragSurface) mutations.observe(workspaceDragSurface, {attributes: true, childList: true});
    const resized = new view.ResizeObserver(update);
    resized.observe(injection);
    const toolbox = injection.querySelector('.blocklyToolboxDiv');
    if (toolbox) resized.observe(toolbox);
    injection.addEventListener('pointerover', selectedScript);
    injection.addEventListener('pointerdown', selectedScript);
    const language = new view.MutationObserver(update);
    language.observe(document.documentElement, {attributes: true, attributeFilter: ['lang']});
    vm?.runtime?.on?.('PROJECT_CHANGED', changed);
    vm?.on?.('targetsUpdate', changed);
    vm?.on?.('workspaceUpdate', changed);
    workspace.addChangeListener?.(changed);
    update();
    return {
        update: changed,
        get enabled() { return enabled; },
        get visibility() { return {...visibility}; },
        // Freeze the effective reference value when a user changes any one of the three switches.
        get visibleKinds() { return {...visibility, reference: shown(visibility, 'reference')}; },
        setVisibility(value: ScriptRelationVisibility) {
            if (value.function === visibility.function && value.message === visibility.message &&
                value.reference === visibility.reference) return;
            visibility = {...value};
            update();
        },
        setEnabled(value: boolean) { enabled = value; update(); },
        setProjection(svg: SVGSVGElement | null, progressive = false) {
            if (svg === projection && progressive === progressiveProjection) { update(); return; }
            if (frame !== undefined) view.cancelAnimationFrame(frame);
            frame = undefined;
            projectedLayer?.remove();
            projection = svg;
            progressiveProjection = Boolean(svg && progressive);
            if (svg) layer.style.display = 'none';
            destinations.hidden = true;
            projectedLayer = svg ? element('g', {'data-script-relation-layer': '', 'aria-hidden': 'true', 'pointer-events': 'none'}) : undefined;
            if (projectedLayer) svg.prepend(projectedLayer);
            if (progressiveProjection && enabled && anyShown(visibility)) {
                // Give the projected blocks a paint before reading or drawing the relations.
                frame = view.requestAnimationFrame(() => {frame = view.requestAnimationFrame(render);});
            } else update();
        },
        dispose() {
            disposed = true;
            outlineWorker.dispose();
            workerCuts.clear();
            markScripts(new Map());
            if (frame !== undefined) view.cancelAnimationFrame(frame);
            mutations.disconnect();
            resized.disconnect();
            language.disconnect();
            workspace.removeChangeListener?.(changed);
            vm?.runtime?.removeListener?.('PROJECT_CHANGED', changed);
            vm?.removeListener?.('targetsUpdate', changed);
            vm?.removeListener?.('workspaceUpdate', changed);
            injection.removeEventListener('pointerover', selectedScript);
            injection.removeEventListener('pointerdown', selectedScript);
            projectedLayer?.remove();
            layer.remove();
            destinations.remove();
        }
    };
}
