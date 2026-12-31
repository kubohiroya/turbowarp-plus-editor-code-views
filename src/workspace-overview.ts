import {getScriptProjection, type ScriptProjection} from './script-projection.ts';
import {attachSubmenu, createSubmenuArrow, type SubmenuOption} from './context-submenu.ts';

type OverviewOptions = {
    workspace: any;
    ScratchBlocks: any;
    zoomHeight?: number;
    zoomWidth?: number;
    /** Position the host's zoom controls in injection-div coordinates; null restores their own placement. */
    placeZoom?(position: {left: number; top: number} | null): void;
    getCorner?(metrics: any): {right: number; bottom: number};
    watermark?: HTMLElement;
    getWatermark?(): HTMLElement | undefined | null;
    /** The editor's language for the minimap's menu; defaults to the document's `lang`. */
    getLocale?(): string;
};

/** Which part of the code area the menu brings into view. The minimap itself always shows the whole map. */
export type OverviewRange = 'map' | 'scripts' | 'topLeft';
/** How many times the standard size the minimap is drawn. */
export type OverviewSize = 1 | 1.5 | 2 | 3 | 4;
export type OverviewPosition = 'top-left' | 'top-right' | 'bottom-right' | 'bottom-left';

const sizeKey = 'tw-plus:workspace-overview-size';
const positionKey = 'tw-plus:workspace-overview-position';
const ranges: OverviewRange[] = ['map', 'scripts', 'topLeft'];
const sizes: OverviewSize[] = [4, 3, 2, 1.5, 1];
const positions: OverviewPosition[] = ['top-left', 'top-right', 'bottom-right', 'bottom-left'];

const menuText = {
    en: {range: 'Show in code area', map: 'Whole map', scripts: 'All scripts', topLeft: 'Top-left script',
        size: 'Minimap size', 4: 'Largest (x4)', 3: 'Extra large (x3)', 2: 'Large (x2)', 1.5: 'Medium (x1.5)', 1: 'Small (x1)',
        position: 'Minimap position', 'top-left': 'Top left', 'top-right': 'Top right',
        'bottom-right': 'Bottom right', 'bottom-left': 'Bottom left'},
    ja: {range: '表示範囲', map: 'マップを全体表示', scripts: 'すべてのスクリプトを表示', topLeft: '左上端スクリプトを表示',
        size: 'ミニマップのサイズ', 4: '最大 (x4)', 3: '特大 (x3)', 2: '大 (x2)', 1.5: '中 (x1.5)', 1: '小 (x1)',
        position: 'ミニマップの表示位置', 'top-left': '左上', 'top-right': '右上',
        'bottom-right': '右下', 'bottom-left': '左下'}
};

function readPreference<T>(view: Window, key: string, allowed: readonly T[], fallback: T): T {
    try {
        const stored = view.localStorage.getItem(key);
        return allowed.find(value => String(value) === stored) ?? fallback;
    } catch {
        return fallback;
    }
}

function writePreference(view: Window, key: string, value: string | number) {
    try {view.localStorage.setItem(key, String(value));} catch { /* The choice then lasts for this minimap only. */ }
}

type Box = {x: number; y: number; width: number; height: number};

const svgNamespace = 'http://www.w3.org/2000/svg';

type ScriptPosition = {root: SVGGraphicsElement; x: number; y: number};

function scriptPositions({svg}: ScriptProjection): ScriptPosition[] | undefined {
    const positions: ScriptPosition[] = [];
    for (const root of svg.querySelectorAll<SVGGraphicsElement>(':scope > [data-script-view-block]')) {
        // paintScripts translates each root in projection coordinates, independently of SVG zoom.
        const transforms = root.transform.baseVal;
        if (transforms.numberOfItems !== 1) return;
        const transform = transforms.getItem(0);
        if (transform.type !== svg.ownerDocument.defaultView.SVGTransform.SVG_TRANSFORM_TRANSLATE) return;
        positions.push({root, x: transform.matrix.e, y: transform.matrix.f});
    }
    return positions;
}

function sharedTranslation(before: ScriptPosition[] | undefined, after: ScriptPosition[] | undefined) {
    if (!before || !after || before.length !== after.length) return;
    if (!before.length) return {x: 0, y: 0};
    const x = after[0].x - before[0].x, y = after[0].y - before[0].y;
    const close = (a: number, b: number) => Math.abs(a - b) < .0001;
    if (Number.isFinite(x) && Number.isFinite(y) && before.every((old, i) => {
        const next = after[i];
        return old.root === next.root && close(next.x - old.x, x) && close(next.y - old.y, y);
    })) return {x, y};
}

/** A cached overview drawn from public block geometry; offscreen culling never changes the project map. */
export function attachWorkspaceOverview({workspace, ScratchBlocks, zoomHeight = 0, zoomWidth = 0, placeZoom, getCorner,
    watermark, getWatermark, getLocale}: OverviewOptions) {
    const container = workspace.getInjectionDiv() as HTMLElement;
    const document = container.ownerDocument;
    const view = document.defaultView;
    const canvas = workspace.getCanvas() as SVGElement;
    const element = <K extends keyof SVGElementTagNameMap>(tag: K) => document.createElementNS(svgNamespace, tag);
    const map = element('svg');
    map.dataset.workspaceMinimap = '';
    map.classList.add('tw-workspace-overview');
    map.setAttribute('aria-hidden', 'true');
    const shapes = element('g');
    shapes.classList.add('tw-workspace-overview-shapes');
    const clip = element('svg');
    clip.setAttribute('overflow', 'hidden');
    const viewport = element('rect');
    viewport.classList.add('tw-workspace-overview-viewport');
    // Where a click would place the view, shown while the pointer hovers the overview.
    const target = element('rect');
    target.classList.add('tw-workspace-overview-target');
    target.toggleAttribute('hidden', true);
    clip.append(viewport, target);
    map.append(shapes, clip);
    container.append(map);
    const paths = new Map<string, SVGPathElement>();
    const pathScripts = new WeakMap<SVGPathElement, string>();
    let size = readPreference(view, sizeKey, sizes, 1);
    let position = readPreference<OverviewPosition | undefined>(view, positionKey, positions, undefined);
    // A range chosen from the menu, waiting to be brought into view. 'wait' holds it until a zoomed projection is redrawn.
    let goal: {range: OverviewRange; phase: 'fit' | 'wait' | 'move'; box?: Box} | undefined;
    // Each script's bounds in the shapes' own coordinates, measured once per shape refresh.
    let scriptBoxes: Box[] | undefined;
    let needsShapes = true;
    let needsPlacement = false;
    let sampledPositions: ScriptPosition[] | undefined;
    let frame: number | undefined;
    let disposed = false;
    let hover: {x: number; y: number} | undefined;
    const attribute = (node: Element, name: string, value: string | number) => {
        const text = String(value);
        if (node.getAttribute(name) !== text) node.setAttribute(name, text);
    };
    const style = (node: HTMLElement | SVGElement, name: string, value: string) => {
        if (node.style.getPropertyValue(name) !== value) node.style.setProperty(name, value);
    };

    function refreshShapes() {
        const retained = new Set<string>();
        const additions = document.createDocumentFragment();
        const painting: [string, string, string, string, string][] = [];
        const paint = (id: string, data: string, fill: string, transform: string, script: string) => {
            painting.push([id, data, fill, transform, script]);
        };
        const projection = getScriptProjection(workspace);
        if (projection) {
            const inverse = projection.svg.getScreenCTM()?.inverse();
            if (inverse) for (const source of projection.svg.querySelectorAll<SVGPathElement>('.blocklyPath')) {
                if (source.closest('[data-tw-plus-hidden]')) continue;
                const id = source.closest('[data-id]')?.getAttribute('data-id');
                const data = source.getAttribute('d');
                const matrix = source.getScreenCTM();
                if (!id || !data || !matrix) continue;
                const transform = inverse.multiply(matrix);
                paint(id, data, source.getAttribute('fill') || view.getComputedStyle(source).fill,
                    `matrix(${transform.a} ${transform.b} ${transform.c} ${transform.d} ${transform.e} ${transform.f})`,
                    source.closest('[data-script-view-block]')?.getAttribute('data-script-view-block') ?? id);
            }
        } else {
            // Blocks inside another follow it here, so each place is one step from its parent's. Looking each one up
            // through all blocks above it takes seconds for a script of thousands.
            const places = new Map<unknown, {x: number; y: number; script: string}>();
            for (const block of workspace.getAllBlocks(false)) {
                const root = block.getSvgRoot() as SVGElement | null;
                const parent = block.getParent();
                const above = parent && places.get(parent);
                if (!root || (parent ? !above || root.hasAttribute('data-tw-plus-hidden') :
                    !canvas.contains(root) || root.closest('[data-tw-plus-hidden]'))) continue;
                const step = above ? ScratchBlocks.utils.getRelativeXY(root) : block.getRelativeToSurfaceXY();
                const position = above ? {x: above.x + step.x, y: above.y + step.y, script: above.script} :
                    {x: step.x, y: step.y, script: block.id};
                places.set(block, position);
                const source = root.querySelector(':scope > .blocklyPath');
                const data = source?.getAttribute('d');
                if (!data) continue;
                paint(block.id, data, source.getAttribute('fill') || block.getColour(),
                    `translate(${position.x} ${position.y})${block.RTL ? ' scale(-1 1)' : ''}`, position.script);
            }
        }
        // Measure every projected path before updating the live overview's cached shapes.
        for (const [id, data, fill, transform, script] of painting) {
            retained.add(id);
            let path = paths.get(id);
            if (!path) {
                path = element('path');
                paths.set(id, path);
                additions.append(path);
            }
            attribute(path, 'd', data);
            attribute(path, 'fill', fill);
            attribute(path, 'transform', transform);
            pathScripts.set(path, script);
        }
        for (const [id, path] of paths) if (!retained.has(id)) {path.remove(); paths.delete(id);}
        if (additions.childNodes.length) shapes.append(additions);
        needsShapes = false;
        scriptBoxes = undefined;
    }

    /** Measures each script's painted bounds. Only the script ranges need this, so the whole map never pays for it. */
    function measureScripts() {
        const boxes = new Map<string, Box>();
        for (const path of paths.values()) {
            const script = pathScripts.get(path);
            const matrix = path.transform.baseVal.consolidate()?.matrix;
            if (!script) continue;
            const box = path.getBBox();
            const corners = [[box.x, box.y], [box.x + box.width, box.y], [box.x, box.y + box.height],
                [box.x + box.width, box.y + box.height]].map(([x, y]) =>
                matrix ? new view.DOMPoint(x, y).matrixTransform(matrix) : {x, y});
            const left = Math.min(...corners.map(point => point.x)), top = Math.min(...corners.map(point => point.y));
            const right = Math.max(...corners.map(point => point.x)), bottom = Math.max(...corners.map(point => point.y));
            const previous = boxes.get(script);
            const x = Math.min(left, previous?.x ?? left), y = Math.min(top, previous?.y ?? top);
            boxes.set(script, {x, y,
                width: Math.max(right, previous ? previous.x + previous.width : right) - x,
                height: Math.max(bottom, previous ? previous.y + previous.height : bottom) - y});
        }
        return [...boxes.values()].filter(box => Number.isFinite(box.x + box.y + box.width + box.height));
    }

    /** The area around the chosen scripts, in the overview's coordinates, with a margin. */
    function scriptArea(range: 'scripts' | 'topLeft', shift: {x: number; y: number}): Box | undefined {
        scriptBoxes ??= measureScripts();
        if (!scriptBoxes.length) return;
        const left = Math.min(...scriptBoxes.map(box => box.x)), top = Math.min(...scriptBoxes.map(box => box.y));
        let chosen: Box[] = scriptBoxes;
        if (range === 'topLeft') {
            // The script whose corner is nearest the corner of all scripts.
            const distance = (box: Box) => Math.hypot(box.x - left, box.y - top);
            chosen = [scriptBoxes.reduce((best, box) => distance(box) < distance(best) ? box : best)];
        }
        const x = Math.min(...chosen.map(box => box.x)), y = Math.min(...chosen.map(box => box.y));
        const width = Math.max(...chosen.map(box => box.x + box.width)) - x;
        const height = Math.max(...chosen.map(box => box.y + box.height)) - y;
        const margin = Math.max(width, height) * .05 + 8;
        return {x: x + shift.x - margin, y: y + shift.y - margin, width: width + 2 * margin, height: height + 2 * margin};
    }

    function render() {
        frame = undefined;
        if (disposed) return;
        const metrics = workspace.isVisible() && workspace.getMetrics();
        if (!metrics || metrics.viewWidth <= 32 || metrics.viewHeight <= 32) {map.toggleAttribute('hidden', true); return;}
        const scale = workspace.scale;
        const projection = getScriptProjection(workspace);
        const x = projection ? projection.surface.scrollLeft / scale : metrics.viewLeft / scale;
        const y = projection ? projection.surface.scrollTop / scale : metrics.viewTop / scale;
        const width = (projection ? projection.surface.clientWidth : metrics.viewWidth) / scale;
        const height = (projection ? projection.surface.clientHeight : metrics.viewHeight) / scale;
        const content = metrics.contentWidth > 0 && metrics.contentHeight > 0;
        const box = projection?.svg.viewBox.baseVal;
        const area = box ? {x: box.x, y: box.y, width: Math.max(box.width, width), height: Math.max(box.height, height)} :
            content ? {x: metrics.contentLeft / scale, y: metrics.contentTop / scale,
            width: metrics.contentWidth / scale, height: metrics.contentHeight / scale} : {x, y, width, height};
        if (!projection && !workspace.scrollbar && content) {
            const right = Math.max(x + width, area.x + area.width), bottom = Math.max(y + height, area.y + area.height);
            area.x = Math.min(x, area.x); area.y = Math.min(y, area.y);
            area.width = right - area.x; area.height = bottom - area.y;
        }
        const corner = getCorner?.(metrics);
        if (!watermark?.isConnected) watermark = getWatermark?.() ?? undefined;
        let mapWidth = Math.min(164 * size, metrics.viewWidth * Math.min(.7, .4 * size)) * .8;
        let mapHeight = Math.min(104 * size, metrics.viewHeight * Math.min(.7, .35 * size)) * .8;
        const spacing = zoomHeight ? zoomHeight + 8 : 0;
        // A larger minimap takes room from the watermark above it.
        if (watermark && corner) mapHeight = Math.min(mapHeight, Math.max(0, corner.bottom - spacing - 8) * (size > 1 ? .9 : .6));
        let right = corner ? container.clientWidth - corner.right : undefined;
        let bottom = corner ? container.clientHeight - corner.bottom + spacing :
            (metrics.toolboxPosition === ScratchBlocks.TOOLBOX_AT_BOTTOM ? metrics.toolboxHeight : 0) + 16;
        let watermarkSize = corner ? Math.max(0, Math.min(64, corner.bottom - spacing - mapHeight - 8)) : 0;
        let watermarkBottom = bottom + mapHeight + 8;
        let watermarkRight = right;
        let zoomPosition: {left: number; top: number} | null = null;
        if (position) {
            const scrollbar = workspace.scrollbar ? ScratchBlocks.Scrollbar.scrollbarThickness : 0;
            const rect = container.getBoundingClientRect();
            const leftEdge = Math.max(metrics.absoluteLeft + 12, -rect.left - container.clientLeft + 12);
            const topEdge = Math.max((metrics.absoluteTop || 0) + 12, -rect.top - container.clientTop + 12);
            const rightFlyout = metrics.toolboxPosition === ScratchBlocks.TOOLBOX_AT_RIGHT ? metrics.flyoutWidth || 0 : 0;
            const bottomFlyout = metrics.toolboxPosition === ScratchBlocks.TOOLBOX_AT_BOTTOM ? metrics.flyoutHeight || 0 : 0;
            const rightEdge = Math.max(leftEdge, Math.min(container.clientWidth - 12,
                metrics.absoluteLeft + metrics.viewWidth - rightFlyout - scrollbar - 12,
                document.documentElement.clientWidth - rect.left - container.clientLeft - 12));
            const bottomEdge = Math.max(topEdge, Math.min(container.clientHeight - 12,
                (metrics.absoluteTop || 0) + metrics.viewHeight - bottomFlyout - scrollbar - 12,
                document.documentElement.clientHeight - rect.top - container.clientTop - 12));
            const atTop = position.startsWith('top-'), atLeft = position.endsWith('-left');
            const availableHeight = bottomEdge - topEdge;
            mapWidth = Math.min(mapWidth, rightEdge - leftEdge);
            mapHeight = Math.min(mapHeight, Math.max(0, availableHeight - spacing));
            watermarkSize = Math.max(0, Math.min(64, availableHeight - mapHeight - spacing - 8));
            const mapLeft = atLeft ? leftEdge : rightEdge - mapWidth;
            const mapTop = atTop ? topEdge : bottomEdge - spacing - mapHeight;
            right = container.clientWidth - mapLeft - mapWidth;
            bottom = container.clientHeight - mapTop - mapHeight;
            const zoomTop = atTop ? mapTop + mapHeight + 8 : bottomEdge - zoomHeight;
            zoomPosition = {left: atLeft ? leftEdge : rightEdge - zoomWidth, top: zoomTop};
            const watermarkTop = atTop ? mapTop + mapHeight + spacing + 8 : mapTop - 8 - watermarkSize;
            watermarkBottom = container.clientHeight - watermarkTop - watermarkSize;
            watermarkRight = atLeft ? container.clientWidth - leftEdge - watermarkSize : container.clientWidth - rightEdge;
        }
        const borderX = container.offsetWidth - container.clientWidth - container.clientLeft;
        const borderY = container.offsetHeight - container.clientHeight - container.clientTop;
        const positions = projection && (needsShapes || needsPlacement) ? scriptPositions(projection) : undefined;
        const shift = needsPlacement && !needsShapes ? sharedTranslation(sampledPositions, positions) : undefined;
        const hoverMatrix = hover && map.getScreenCTM();
        const destination = hoverMatrix && hover ?
            clickedView(new view.DOMPoint(hover.x, hover.y).matrixTransform(hoverMatrix.inverse())) : undefined;

        // All layout reads above precede writes. Identical values do not invalidate the editor's styles.
        if (needsShapes || needsPlacement && !shift) {
            refreshShapes();
            sampledPositions = positions;
            if (shapes.hasAttribute('transform')) shapes.removeAttribute('transform');
        } else if (shift?.x || shift?.y) {
            attribute(shapes, 'transform', `translate(${shift.x} ${shift.y})`);
        } else if (shift && shapes.hasAttribute('transform')) {
            shapes.removeAttribute('transform');
        }
        needsPlacement = false;
        map.toggleAttribute('hidden', false);
        const viewBox = `${area.x} ${area.y} ${area.width} ${area.height}`;
        attribute(map, 'viewBox', viewBox); attribute(clip, 'viewBox', viewBox);
        for (const [name, value] of Object.entries(area)) attribute(clip, name, value);
        for (const [name, value] of Object.entries({x, y, width, height})) attribute(viewport, name, value);
        if (destination) for (const [name, value] of Object.entries(destination)) attribute(target, name, value);
        if (target.hasAttribute('hidden') !== !destination) target.toggleAttribute('hidden', !destination);
        style(map, 'width', `${mapWidth}px`); style(map, 'height', `${mapHeight}px`);
        style(map, 'bottom', `${bottom}px`);
        style(map, 'right', right !== undefined ? `${right}px` : 'auto');
        style(map, 'left', right !== undefined ? 'auto' : `${metrics.absoluteLeft + 12}px`);
        placeZoom?.(zoomPosition);
        if (watermark && (corner || position)) {
            if (!watermark.classList.contains('tw-workspace-overview-watermark')) watermark.classList.add('tw-workspace-overview-watermark');
            if (!watermark.hasAttribute('data-plus-workspace-watermark')) watermark.dataset.plusWorkspaceWatermark = '';
            style(watermark, '--plus-watermark-right', `${watermarkRight + borderX}px`);
            style(watermark, '--plus-watermark-bottom', `${watermarkBottom + borderY}px`);
            style(watermark, '--plus-watermark-size', `${watermarkSize}px`);
        }
        if (goal && goal.phase !== 'wait') bringIntoView(goal, area, width, height, Boolean(projection));
    }

    /**
     * Moves the code area's view onto the chosen range, zooming out first when it does not fit.
     * The minimap keeps showing the whole map; only the view moves.
     */
    function bringIntoView(pending: NonNullable<typeof goal>, area: Box, width: number, height: number, projected: boolean) {
        const offset = shapes.transform.baseVal.consolidate()?.matrix;
        // Without a projection, zoom keeps workspace coordinates, so the range measured before zooming still holds.
        // The whole map must not be measured again: Blockly pads it by the view, which grows as it zooms out.
        const chosen = pending.box ??
            (pending.range === 'map' ? {...area} : scriptArea(pending.range, {x: offset?.e ?? 0, y: offset?.f ?? 0}));
        if (!chosen) {goal = undefined; return;}
        const scale = workspace.scale;
        if (pending.phase === 'fit') {
            const minimum = Math.max(workspace.options?.zoomOptions?.minScale || 0, .001);
            const fit = Math.max(minimum, Math.min(scale, width * scale / chosen.width, height * scale / chosen.height));
            if (fit < scale * .999) {
                // A projected layout spaces its scripts by the scale, so measure again once it has been redrawn.
                pending.phase = projected ? 'wait' : 'move';
                if (!projected) pending.box = chosen;
                workspace.setScale(fit);
                schedule();
                return;
            }
        }
        goal = undefined;
        // Centre the range when it fits; otherwise show its top-left corner.
        const place = (start: number, length: number, room: number) => length <= room ? start + (length - room) / 2 : start;
        moveView(place(chosen.x, chosen.width, width), place(chosen.y, chosen.height, height));
    }
    const schedule = () => {
        if (!disposed && frame === undefined) frame = view.requestAnimationFrame(render);
    };
    const changes = new view.MutationObserver(records => {
        needsShapes ||= records.some(record => record.type === 'childList' || record.target !== canvas);
        schedule();
    });
    // Native intersection culling only writes display styles. Those blocks still belong in the overview.
    changes.observe(canvas, {subtree: true, childList: true,
        attributeFilter: ['transform', 'd', 'fill', 'data-tw-plus-hidden']});
    const surface = container.querySelector('.blocklyWsDragSurface');
    const scrolling = new view.MutationObserver(schedule);
    if (surface) scrolling.observe(surface, {attributes: true});
    const resize = new view.ResizeObserver(schedule);
    resize.observe(container);
    const events = new view.AbortController();
    let displayedProjection: ScriptProjection | undefined;
    function projectionChanged() {
        const next = getScriptProjection(workspace);
        // Reusing an SVG keeps its shape data, but zoom can still change spacing between scripts.
        const changedSVG = next?.svg !== displayedProjection?.svg;
        needsShapes ||= changedSVG;
        needsPlacement ||= next !== displayedProjection;
        displayedProjection = next;
        if (goal?.phase === 'wait') goal.phase = 'move';
        if (changedSVG) {
            if (frame !== undefined) view.cancelAnimationFrame(frame);
            frame = undefined;
            if (next?.progressive) {
                map.toggleAttribute('hidden', true);
                // The controls must not act on the previous projection while the new map is pending.
                frame = view.requestAnimationFrame(() => {frame = view.requestAnimationFrame(render);});
                return;
            }
        }
        schedule();
    }
    container.addEventListener('scriptprojectionchange', projectionChanged, {signal: events.signal});
    view.addEventListener('resize', schedule, {signal: events.signal});
    view.addEventListener('scroll', schedule, {signal: events.signal, passive: true});

    /** The view a click at this overview point produces: centred on it, within the same limits as moveView. */
    function clickedView(center: DOMPoint) {
        const projection = getScriptProjection(workspace);
        const metrics = workspace.getMetrics();
        if (!metrics || (!projection && !workspace.scrollbar)) return;
        const scale = workspace.scale;
        const width = (projection ? projection.surface.clientWidth : metrics.viewWidth) / scale;
        const height = (projection ? projection.surface.clientHeight : metrics.viewHeight) / scale;
        const clamp = (value: number, minimum: number, maximum: number) => Math.max(minimum, Math.min(value, Math.max(minimum, maximum)));
        const left = center.x - width / 2, top = center.y - height / 2;
        if (projection) {
            const surface = projection.surface;
            return {x: clamp(left, 0, (surface.scrollWidth - surface.clientWidth) / scale),
                y: clamp(top, 0, (surface.scrollHeight - surface.clientHeight) / scale), width, height};
        }
        return {x: clamp(left, metrics.contentLeft / scale, (metrics.contentLeft + metrics.contentWidth - metrics.viewWidth) / scale),
            y: clamp(top, metrics.contentTop / scale, (metrics.contentTop + metrics.contentHeight - metrics.viewHeight) / scale),
            width, height};
    }
    const moveView = (left: number, top: number) => {
        const projection = getScriptProjection(workspace);
        if (projection) {
            projection.surface.scrollTo(left * workspace.scale, top * workspace.scale);
            return;
        }
        const metrics = workspace.getMetrics();
        if (!metrics || !workspace.scrollbar) return;
        const clamp = (value: number, maximum: number) => Math.max(0, Math.min(value, Math.max(0, maximum)));
        workspace.scrollbar.set(clamp(left * workspace.scale - metrics.contentLeft, metrics.contentWidth - metrics.viewWidth),
            clamp(top * workspace.scale - metrics.contentTop, metrics.contentHeight - metrics.viewHeight));
    };
    type Pointer = {id: number; x: number; y: number; start: DOMPoint; inverse: DOMMatrix;
        left: number; top: number; viewport: boolean; moved: boolean};
    let pointer: Pointer | undefined;
    const point = (event: PointerEvent, inverse: DOMMatrix) =>
        new view.DOMPoint(event.clientX, event.clientY).matrixTransform(inverse);
    map.addEventListener('pointerdown', event => {
        const projection = getScriptProjection(workspace);
        if (!event.isPrimary || event.button !== 0 || pointer || (!projection && !workspace.scrollbar)) return;
        const matrix = map.getScreenCTM(), metrics = workspace.getMetrics();
        if (!matrix || !metrics) return;
        const inverse = matrix.inverse();
        pointer = {id: event.pointerId, x: event.clientX, y: event.clientY, start: point(event, inverse), inverse,
            left: projection ? projection.surface.scrollLeft / workspace.scale : metrics.viewLeft / workspace.scale,
            top: projection ? projection.surface.scrollTop / workspace.scale : metrics.viewTop / workspace.scale,
            viewport: event.target === viewport, moved: false};
        map.setPointerCapture(event.pointerId);
    }, {signal: events.signal});
    const move = (event: PointerEvent) => {
        if (pointer?.id !== event.pointerId) return;
        if (!pointer.moved && Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) >= 3) {
            pointer.moved = true;
            if (pointer.viewport) {map.dataset.dragging = ''; ScratchBlocks.hideChaff(true);}
        }
        if (pointer.moved && pointer.viewport) {
            const current = point(event, pointer.inverse);
            moveView(pointer.left + current.x - pointer.start.x, pointer.top + current.y - pointer.start.y);
        }
    };
    map.addEventListener('pointermove', move, {signal: events.signal});
    const showTarget = (event: PointerEvent) => {
        // Touch has no hover, and a drag already moves the view itself.
        const next = event.pointerType === 'touch' || pointer?.moved ? undefined : {x: event.clientX, y: event.clientY};
        if (!next && !hover) return;
        hover = next;
        schedule();
    };
    const hideTarget = () => {
        if (!hover) return;
        hover = undefined;
        schedule();
    };
    map.addEventListener('pointerover', showTarget, {signal: events.signal});
    map.addEventListener('pointermove', showTarget, {signal: events.signal});
    map.addEventListener('pointerleave', hideTarget, {signal: events.signal});
    const finish = (event: PointerEvent) => {
        if (pointer?.id !== event.pointerId) return;
        if (event.type === 'pointerup') {
            move(event);
            if (!pointer.moved) {
                const current = point(event, pointer.inverse), metrics = workspace.getMetrics();
                const projection = getScriptProjection(workspace);
                if (metrics) moveView(current.x - (projection ? projection.surface.clientWidth : metrics.viewWidth) / (2 * workspace.scale),
                    current.y - (projection ? projection.surface.clientHeight : metrics.viewHeight) / (2 * workspace.scale));
                ScratchBlocks.hideChaff(true);
            }
        }
        pointer = undefined;
        delete map.dataset.dragging;
    };
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) map.addEventListener(type, finish, {signal: events.signal});

    // The minimap's own menu: which part of the code area to bring into view, its size and its corner.
    map.addEventListener('contextmenu', event => {
        event.preventDefault();
        event.stopPropagation();
        const {ContextMenu, WidgetDiv} = ScratchBlocks;
        if (!ContextMenu?.populate_ || !WidgetDiv?.show) return;
        const locale = getLocale?.() || document.documentElement.lang || 'en';
        const text = /^ja(?:-|$)/i.test(locale) ? menuText.ja : menuText.en;
        const rtl = Boolean(workspace.RTL);
        const owner = map;
        const trigger = (label: string): SubmenuOption =>
            ({text: [document.createTextNode(label), createSubmenuArrow(document)], enabled: true, callback() {}});
        const choose = <T>(values: T[], current: T | undefined, apply: (value: T) => void) => values.map(value => ({
            text: text[String(value) as keyof typeof text],
            enabled: true,
            // Ranges are one-off moves of the view, so they carry no check.
            ...current === undefined ? {} : {checked: value === current},
            callback() {apply(value);}
        }));
        hideTarget();
        const menu = ContextMenu.populate_([trigger(text.range), trigger(text.size), trigger(text.position)], rtl);
        const outside = new view.AbortController();
        WidgetDiv.show(owner, rtl, () => {
            outside.abort();
            menu.dispose();
        });
        attachSubmenu(ScratchBlocks, menu, 0, {label: text.range, choices: choose(ranges, undefined, value => {
            goal = {range: value, phase: 'fit'};
            schedule();
        })}, rtl, owner);
        attachSubmenu(ScratchBlocks, menu, 1, {label: text.size, choices: choose(sizes, size, value => {
            size = value;
            writePreference(view, sizeKey, value);
            schedule();
        })}, rtl, owner);
        attachSubmenu(ScratchBlocks, menu, 2, {label: text.position,
            choices: choose(positions, position ?? (getCorner ? 'bottom-right' : 'bottom-left'), value => {
                position = value;
                writePreference(view, positionKey, value);
                schedule();
            })}, rtl, owner);
        ContextMenu.position_(menu, event, rtl);
        document.addEventListener('pointerdown', down => {
            if (!WidgetDiv.DIV?.contains(down.target as Node)) WidgetDiv.hideIfOwner(owner);
        }, {capture: true, signal: outside.signal});
    }, {signal: events.signal});
    projectionChanged();
    return {dispose() {
        disposed = true;
        ScratchBlocks.WidgetDiv?.hideIfOwner?.(map);
        events.abort(); changes.disconnect(); scrolling.disconnect(); resize.disconnect();
        if (frame !== undefined) view.cancelAnimationFrame(frame);
        map.remove(); paths.clear();
        placeZoom?.(null);
        if (watermark) {
            watermark.classList.remove('tw-workspace-overview-watermark');
            delete watermark.dataset.plusWorkspaceWatermark;
            for (const name of ['right', 'bottom', 'size']) watermark.style.removeProperty(`--plus-watermark-${name}`);
        }
    }};
}
