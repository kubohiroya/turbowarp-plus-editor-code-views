import {layoutAction} from './layout-action.ts';
import {scriptContour} from './script-contour.ts';
import {attachPlacementGuide} from './script-placement-guide.ts';
import {createLayoutGraph, type LayoutNode} from './interactive-script-layout.ts';
import {createScriptMarquee, intersects} from './script-selection.ts';
import {paintScripts} from './script-layout-workspace.ts';
import type {readSemanticWorkspace, SemanticScript} from './semantic-layout-workspace.ts';
import type {ScriptRelation} from './script-relations.ts';

const ns = 'http://www.w3.org/2000/svg';
type Node = LayoutNode<SemanticScript>;
type Point = {x: number; y: number};

/** A single SVG scene for the lifetime of the preview. Only transforms and links change per frame. */
export function interactivePreview(host: HTMLElement, snapshot: ReturnType<typeof readSemanticWorkspace>,
    edges: readonly ScriptRelation[], targetId: string, selection: string[], signal: AbortSignal,
    t: (en: string, ja: string) => string, status: HTMLElement, apply: HTMLButtonElement, canvas: SVGGraphicsElement, pane: HTMLElement) {
    const doc = host.ownerDocument, win = doc.defaultView!;
    const graph = createLayoutGraph(snapshot.scripts, edges, targetId, snapshot.obstacles, selection);
    const {nodes, links} = graph;
    const selectedIds = () => nodes.filter(n => n.selected).map(n => n.script.id);
    const toolbar = doc.createElement('div');
    toolbar.className = 'tw-live-tools';
    const viewport = doc.createElement('div');
    viewport.className = 'tw-live-canvas';
    host.append(toolbar, viewport);
    const button = (text: string, action: () => void) => {
        const el = doc.createElement('button');
        el.type = 'button';
        el.textContent = text;
        el.addEventListener('click', action);
        toolbar.append(el);
        return el;
    };
    const start = t('Start layout', '自動配置を開始');
    const pause = t('Pause', '一時停止');
    const resume = t('Resume', '再開');
    const play = button(start, () => {
        if (running) {
            paused = true; stop(); draw();
            layoutAction(pane, 'pause', selectedIds());
        } else if (prepared) {
            animate();
            layoutAction(pane, 'resume', selectedIds());
        }
        else void prepare();
    });
    const all = button(t('Select all', 'すべて選択'), () => change(nodes, true));
    const clear = button(t('Clear selection', '選択を解除'), () => change(nodes, false));
    const expand = button(t('Add neighbors', 'つながる相手を追加'), () => {
        const count = selectedIds().length;
        change(nodes.filter(n => n.selected).flatMap(n => [...graph.neighbors.get(n)!]), true);
        if (selectedIds().length > count) layoutAction(pane, 'neighbors', selectedIds());
    });
    const unlock = button(t('Unpin all', 'すべての固定を解除'), () => {
        const pinned = nodes.filter(node => node.pinned).map(node => node.script.id);
        for (const node of nodes) node.pinned = false;
        wake();
        if (pinned.length) layoutAction(pane, 'unpinAll', pinned);
    });
    const zoomOut = button('−', () => zoom(.8));
    zoomOut.setAttribute('aria-label', t('Zoom out', '縮小'));
    button(t('Fit', '全体表示'), () => fit(false));
    const zoomIn = button('+', () => zoom(1.25));
    zoomIn.setAttribute('aria-label', t('Zoom in', '拡大'));

    const scene = paintScripts(viewport, nodes, 1);
    scene.removeAttribute('aria-hidden');
    scene.setAttribute('role', 'group');
    scene.setAttribute('aria-label', t('Scripts and connections', 'スクリプトとつながり'));
    scene.setAttribute('width', '100%');
    scene.setAttribute('height', '100%');
    const make = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>) => {
        const el = doc.createElementNS(ns, tag);
        for (const [key, val] of Object.entries(attrs)) el.setAttribute(key, String(val));
        return el;
    };
    const selectedRing = scriptContour(scene);
    const pinnedRing = scriptContour(scene, '#02856d');
    const overlapRing = scriptContour(scene, '#db4040');
    scene.style.setProperty('--tw-selection-contour', selectedRing.url);
    scene.style.setProperty('--tw-pinned-contour', pinnedRing.url);
    scene.style.setProperty('--tw-overlap-contour', overlapRing.url);
    const paths = make('g', {'pointer-events': 'none'});
    scene.prepend(paths);
    const wires = links.map(link => {
        const color = {message: '#b57b0b', function: '#9c52d4', reference: '#008981'}[link.kind];
        const path = make('path', {stroke: color, fill: 'none', 'stroke-width': 2.5, 'vector-effect': 'non-scaling-stroke'});
        if (link.kind === 'message') path.setAttribute('stroke-dasharray', '6 4');
        const head = make('path', {fill: color, d: 'M0 0 L-13 -7 L-13 7 Z'});
        paths.append(path, head);
        return {...link, path, head};
    });
    const copies = scene.querySelectorAll<SVGElement>('[data-script-view-block]');
    const cards = nodes.map((node, i) => {
        const {script: s} = node;
        const card = make('g', {'data-live-script': s.id, tabindex: 0, role: 'button'});
        const hitArea = make('rect', {x: -8, y: -8, width: s.width + 16, height: s.height + 16, rx: 10});
        const body = copies[i];
        body.classList.remove('tw-plus-script-selected');
        body.setAttribute('transform', `translate(${s.origin.x - s.x} ${s.origin.y - s.y})`);
        body.setAttribute('aria-hidden', 'true');
        const badge = make('text', {x: -3, y: -14, 'font-size': 18, 'font-weight': 700});
        const name = (s.block as {toString(limit?: number): string}).toString(48);
        card.setAttribute('aria-label', `${i + 1} · ${name}`);
        card.append(hitArea, body, badge);
        scene.append(card);
        card.addEventListener('keydown', event => {
            if (calculating) return;
            const dir = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]}[event.key];
            if (event.key === ' ' || event.key === 'Enter') toggle(node);
            else if (dir && node.selected) {
                const amount = event.shiftKey ? 32 : 8;
                graph.pin(node, {x: node.x + dir[0] * amount, y: node.y + dir[1] * amount});
                wake();
            } else return;
            event.preventDefault();
        });
        // The hat's inline inputs do not belong to the body below its notch.
        const next = (s.block as {getNextBlock?(): {id: string} | null}).getNextBlock?.();
        const stack = next && Array.from(body.children).find(child => child.getAttribute('data-id') === next.id);
        return {node, card, badge, hitArea, hat: body, stack: stack as SVGElement | undefined};
    });
    const lookup = new Map(cards.map(c => [c.node.script.id, c]));
    // The old card edges can sit far from the blocks, especially when a script has comments.
    // Measure the first visible block once, before the graph starts moving.
    const anchors = new Map<Node, {left: number; right: number; y: number}>();
    for (const {node, hat, hitArea} of cards) {
        if (!graph.neighbors.get(node)?.size) continue;
        const box = hitArea.getBoundingClientRect();
        const block = hat.querySelector(':scope > .blocklyPath')?.getBoundingClientRect();
        if (!box.width || !block?.width) continue;
        const unit = hitArea.width.baseVal.value / box.width;
        const left = hitArea.x.baseVal.value + (block.left - box.left) * unit;
        const top = hitArea.y.baseVal.value + (block.top - box.top) * unit;
        // Stay on the header even for a C-shaped top block.
        anchors.set(node, {left, right: left + block.width * unit, y: top + Math.min(26, block.height * unit / 2)});
    }
    for (const c of snapshot.comments) {
        const owner = lookup.get(c.rootId);
        const x = c.x - (owner?.node.script.x ?? 0), y = c.y - (owner?.node.script.y ?? 0);
        const note = make('foreignObject', {x, y, width: c.width, height: c.height, 'pointer-events': 'none'});
        const text = doc.createElement('div');
        text.className = 'tw-live-note';
        text.textContent = c.text;
        note.append(text);
        (owner?.card ?? scene).append(note);
    }

    let scale = 1, cx = 0, cy = 0;
    let drawnScale = 0;
    function view() {
        if (scale !== drawnScale) {
            drawnScale = scale;
            for (const ring of [selectedRing, pinnedRing, overlapRing]) ring.resize(scale);
            drawWires();
        }
        const w = viewport.clientWidth / scale, h = viewport.clientHeight / scale;
        if (w && h) scene.setAttribute('viewBox', `${cx - w / 2} ${cy - h / 2} ${w} ${h}`);
    }
    function fit(includeGoals: boolean) {
        initial = false;
        const boxes = [...nodes.flatMap(n => [n, ...(includeGoals && n.selected && !n.pinned ? [n.goal] : [])]
            .map(p => ({x: p.x, y: p.y, width: n.script.width, height: n.script.height}))), ...snapshot.obstacles];
        if (!boxes.length) return;
        const left = Math.min(...boxes.map(b => b.x)), right = Math.max(...boxes.map(b => b.x + b.width));
        const top = Math.min(...boxes.map(b => b.y)) - 26, bottom = Math.max(...boxes.map(b => b.y + b.height));
        cx = (left + right) / 2;
        cy = (top + bottom) / 2;
        scale = Math.min(1.15, viewport.clientWidth / (right - left + 100), viewport.clientHeight / (bottom - top + 100)) || 1;
        view();
    }
    function zoom(factor: number) {
        initial = false;
        scale = Math.min(3, Math.max(.001, scale * factor));
        view();
    }
    // Preserve the workspace camera on entry. Fit only when the user asks or the layout would move out of view.
    let initial = true;
    function syncView() {
        const matrix = canvas.getScreenCTM();
        if (initial && matrix && viewport.clientWidth && viewport.clientHeight) {
            const rect = viewport.getBoundingClientRect();
            scale = Math.hypot(matrix.a, matrix.b) || 1;
            cx = (rect.left + rect.width / 2 - matrix.e) / scale;
            cy = (rect.top + rect.height / 2 - matrix.f) / scale;
        }
        view();
    }
    const resize = new win.ResizeObserver(syncView);
    resize.observe(viewport);
    scene.addEventListener('wheel', e => {
        e.preventDefault();
        if (!drag) zoom(e.deltaY > 0 ? .9 : 1 / .9);
    }, {passive: false});

    let running = false, prepared = false, calculating = false, paused = false, frame = 0, remaining = 0;
    let drag: {id: number; node?: Node; start: Point; origin: Point; moved: boolean;
        group?: {node: Node; x: number; y: number}[]; marquee?: ReturnType<typeof createScriptMarquee>} | undefined;
    const placement = attachPlacementGuide({
        surface: scene, canvas: scene, selector: '[data-live-script]',
        getScale: () => scale, isDragging: () => Boolean(drag),
        resolve(root) {
            const item = lookup.get(root.dataset.liveScript);
            if (item) return {top: item.node.script.block, hat: item.hat, body: item.stack};
        }
    });
    function wireEnd(node: Node, side: number) {
        const anchor = anchors.get(node);
        const edge = side > 0 ? (anchor?.right ?? node.script.width) : (anchor?.left ?? 0);
        const gap = node.selected ? 8 / scale : 0;
        return {x: Math.round(node.x) + edge + side * gap, y: Math.round(node.y) + (anchor?.y ?? node.script.height / 2)};
    }
    function drawWires() {
        for (const {from: a, to: b, path, head} of wires) {
            const sign = a.x + a.script.width / 2 <= b.x + b.script.width / 2 ? 1 : -1;
            const start = wireEnd(a, sign), end = wireEnd(b, -sign);
            const {x, y} = start, {x: u, y: v} = end;
            const curve = sign * Math.max(42, Math.abs(u - x) / 2);
            path.setAttribute('d', `M${x} ${y} C${x + curve} ${y} ${u - curve} ${v} ${u} ${v}`);
            head.setAttribute('transform', `translate(${u} ${v}) scale(${sign} 1)`);
            path.style.opacity = head.style.opacity = a.selected && b.selected ? '1' : '.35';
        }
    }
    function draw() {
        if (signal.aborted) return;
        const conflicts = graph.conflicts();
        let count = 0, pinned = 0;
        for (const {node: n, card, badge} of cards) {
            card.setAttribute('transform', `translate(${Math.round(n.x)} ${Math.round(n.y)})`);
            card.setAttribute('aria-pressed', String(n.selected));
            card.toggleAttribute('data-pinned', n.pinned);
            card.toggleAttribute('data-overlap', conflicts.has(n));
            const label = n.pinned ? t('◆ Pinned', '◆ 固定') : '';
            if (badge.textContent !== label) badge.textContent = label;
            if (n.selected) count++;
            if (n.pinned) pinned++;
        }
        drawWires();
        const playing = running ? pause : prepared ? resume : start;
        if (play.textContent !== playing) play.textContent = playing;
        play.disabled = calculating || count === pinned;
        all.disabled = calculating || count === nodes.length;
        clear.disabled = calculating || !count;
        expand.disabled = calculating || !links.some(({from, to}) => from.selected !== to.selected);
        unlock.disabled = calculating || !pinned;
        apply.disabled = calculating || !!drag || conflicts.size > 0 ||
            !nodes.some(n => n.selected && (Math.round(n.x) !== n.script.x || Math.round(n.y) !== n.script.y));
        host.dataset.running = String(running);
        const summary = t(`${count}/${nodes.length} selected · ${pinned} pinned`, `${nodes.length}件中${count}件を選択・${pinned}件を固定`);
        const message = calculating ? t('Calculating…', '計算中…') : !nodes.length ? t('No scripts', 'スクリプトがありません') :
            conflicts.size ? t('Overlap — move the marked scripts', '重なったスクリプトを離してください') :
            running ? t('Arranging', '自動配置中') : !count ? t('Select scripts', 'スクリプトを選択してください') : '';
        const info = message ? summary + '  ·  ' + message : summary;
        if (status.textContent !== info) status.textContent = info;
    }
    function stop() {
        running = false;
        win.cancelAnimationFrame(frame);
    }
    function animate() {
        if (signal.aborted || calculating) return;
        stop();
        paused = false;
        running = true;
        remaining = 180;
        const tick = () => {
            if (!running || signal.aborted) return;
            if (!drag?.marquee && (!drag?.node || drag.moved)) graph.step();
            if (--remaining <= 0 && !drag) running = false;
            draw();
            if (running) frame = win.requestAnimationFrame(tick);
        };
        frame = win.requestAnimationFrame(tick);
        draw();
    }
    async function prepare() {
        stop();
        calculating = true;
        draw();
        try {
            await graph.prepare(signal);
            if (signal.aborted) return;
            calculating = false;
            prepared = true;
            const visible = (p: Point, n: Node) => p.x >= cx - viewport.clientWidth / scale / 2 &&
                p.y >= cy - viewport.clientHeight / scale / 2 &&
                p.x + n.script.width <= cx + viewport.clientWidth / scale / 2 &&
                p.y + n.script.height <= cy + viewport.clientHeight / scale / 2;
            if (nodes.some(n => n.selected && (!visible(n, n) || (!n.pinned && !visible(n.goal, n))))) fit(true);
            animate();
            layoutAction(pane, 'start', selectedIds());
        } catch {
            if (signal.aborted) return;
            calculating = false;
            draw();
            status.textContent = t('Cannot arrange this selection. Try fewer scripts.', '選択した範囲を小さくして再度お試しください。');
        }
    }
    function wake() {
        if (!nodes.some(n => n.selected && !n.pinned)) stop();
        else if (prepared && !running && !paused) animate();
        remaining = 180;
        draw();
    }
    function change(list: Node[], value: boolean) {
        if (calculating) return;
        stop();
        prepared = false;
        for (const n of list) graph.select(n, value);
        draw();
    }
    function toggle(n: Node) {
        if (n.pinned) {n.pinned = false; wake(); layoutAction(pane, 'unpin', [n.script.id]);}
        else change([n], !n.selected);
    }
    scene.addEventListener('pointerdown', e => {
        if (calculating || drag || e.button !== 0) return;
        const id = (e.target as Element).closest('[data-live-script]')?.getAttribute('data-live-script');
        const node = lookup.get(id)?.node;
        // Capture the gesture at its origin, even if Shift is released or the pointer crosses a script.
        const wholeScript = e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey;
        const marquee = !node && e.shiftKey ? createScriptMarquee(viewport, e) : undefined;
        const group = node && wholeScript ? nodes.filter(n => n === node || n.selected)
            .map(n => ({node: n, x: Math.round(n.x), y: Math.round(n.y)})) : undefined;
        drag = {node, group, marquee, id: e.pointerId, moved: false, start: {x: e.clientX, y: e.clientY},
            origin: node ? {x: node.x, y: node.y} : {x: cx, y: cy}};
        // A dragged script must remain reachable even if dropped on top of a fixed one.
        if (node && (node.selected || wholeScript)) {
            scene.append(lookup.get(id)!.card);
            node.velocity = {x: 0, y: 0};
        }
        scene.setPointerCapture(e.pointerId);
        e.preventDefault();
    });
    scene.addEventListener('pointermove', e => {
        if (!drag || drag.id !== e.pointerId) return;
        const dx = e.clientX - drag.start.x, dy = e.clientY - drag.start.y;
        if (!drag.moved && Math.hypot(dx, dy) < 4) return;
        drag.moved = true;
        const {node, origin} = drag;
        if (drag.marquee) {
            drag.marquee.place(e);
        } else if (drag.group) {
            if (!node.selected) change([node], true);
            const x = Math.round(dx / scale), y = Math.round(dy / scale);
            for (const member of drag.group) graph.pin(member.node, {x: member.x + x, y: member.y + y});
            wake();
        } else if (node) {
            if (!node.selected) return;
            graph.pin(node, {x: origin.x + dx / scale, y: origin.y + dy / scale});
            wake();
        } else {
            initial = false;
            cx = origin.x - dx / scale;
            cy = origin.y - dy / scale;
            view();
        }
    });
    const end = (e: PointerEvent) => {
        if (drag?.id !== e.pointerId) return;
        const {node, moved, marquee} = drag;
        drag = undefined;
        if (marquee) {
            const rect = marquee.place(e);
            marquee.element.remove();
            if (moved && e.type === 'pointerup') {
                const hits = cards.filter(({hitArea, node}) => node.selected === marquee.remove &&
                    intersects(rect, hitArea.getBoundingClientRect()));
                if (hits.length) change(hits.map(c => c.node), !marquee.remove);
            }
        } else if (node && e.type === 'pointerup') {
            if (!moved) toggle(node);
            else if (prepared && node.pinned) layoutAction(pane, 'pin', [node.script.id]);
        }
        placement.refresh();
        draw();
    };
    scene.addEventListener('pointerup', end);
    scene.addEventListener('pointercancel', end);
    scene.addEventListener('lostpointercapture', end);
    signal.addEventListener('abort', () => {
        stop();
        drag?.marquee?.element.remove();
        drag = undefined;
        placement.dispose();
        resize.disconnect();
        host.dataset.running = 'false';
        host.inert = true;
    }, {once: true});
    host.inert = false;
    syncView();
    draw();
    return graph.positions;
}
