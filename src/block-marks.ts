import {shapeBounds} from './culled-scripts.ts';

import {readConversionNotes, type ConversionNote} from './conversion-notes.ts';
import {readCachedPureFunctionBlocks} from './function-purity.ts';
import type {RelationTarget} from './script-relations.ts';

interface RenderedBlock {
    type: string;
    width: number;
    RTL?: boolean;
    getSvgRoot(): SVGElement | null;
}

interface Options {
    workspace: {
        getCanvas(): SVGElement;
        getBlockById?(id: string): RenderedBlock | null;
        addChangeListener?(listener: (event: {type: string}) => void): void;
        removeChangeListener?(listener: (event: {type: string}) => void): void;
    };
    vm?: {
        runtime?: {getAddonBlock?(code: string): unknown; on?(name: string, listener: () => void): void;
            removeListener?(name: string, listener: () => void): void};
        on?(name: string, listener: () => void): void;
        removeListener?(name: string, listener: () => void): void;
    };
    getTarget(): RelationTarget | undefined;
    getLocale(): string;
    getPureFunctionBlocks?(): readonly string[];
    getConversionNotes?(): readonly ConversionNote[];
}

type Kind = 'pure' | 'conversion';
type Mark = {id: string; kind: Kind; label?: string};
const markers = {pure: 'data-tw-plus-pure-function', conversion: 'data-tw-plus-conversion-note'} as const;
const isMark = (element: Element) => Object.values(markers).some(marker => element.hasAttribute?.(marker));
const markSelector = Object.values(markers).map(marker => `[${marker}]`).join();
const svg = 'http://www.w3.org/2000/svg';
// A check, and an exclamation mark.
const shapes = {pure: 'M-3.4 0l2.3 2.4 4.5-4.8', conversion: 'M0-3.6v4M0 3.1v.5'} as const;
/** The color of the circle and of the sign on it. A problem is larger and filled, so that it is found. */
const looks = {
    pure: {radius: 6, circle: '#fff', sign: '#087a44', scale: 1},
    conversion: {radius: 10, circle: '#b3261e', sign: '#fff', scale: 1.6}
} as const;
const markRadius = looks.pure.radius;
function createMark(document: Document, kind: Kind) {
    const group = document.createElementNS(svg, 'g');
    group.setAttribute(markers[kind], '');
    group.setAttribute('role', 'img');
    const title = document.createElementNS(svg, 'title');
    const circle = document.createElementNS(svg, 'circle');
    const look = looks[kind];
    circle.setAttribute('r', String(look.radius));
    circle.setAttribute('fill', look.circle);
    // A block can be red, too.
    if (kind === 'conversion') circle.setAttribute('stroke', '#fff');
    const check = document.createElementNS(svg, 'path');
    check.setAttribute('d', shapes[kind]);
    check.setAttribute('fill', 'none');
    if (look.scale !== 1) check.setAttribute('transform', `scale(${look.scale})`);
    check.setAttribute('stroke', look.sign);
    check.setAttribute('stroke-width', '1.7');
    check.setAttribute('stroke-linecap', 'round');
    check.setAttribute('stroke-linejoin', 'round');
    group.append(title, circle, check);
    return group;
}

function markPosition(block: RenderedBlock, root: SVGElement, kind: Kind): string | undefined {
    if (kind === 'conversion') {
        // On the top edge near the start, where the round end of a reporter is over. A call of a pure function has its mark at the end.
        const path = root.querySelector<SVGPathElement>(':scope > .blocklyPath');
        const outline = path && shapeBounds(path);
        if (!outline?.width) return;
        const inset = Math.min(outline.height / 2, 24);
        return `translate(${block.RTL ? outline.x + outline.width - inset : outline.x + inset},${outline.y})`;
    }
    if (block.type === 'procedures_definition') {
        // The definition label is its own field on the hat, separate from the procedure name.
        const label = root.querySelector<SVGTextElement>(':scope > text.blocklyText');
        const bounds = label && shapeBounds(label);
        if (!bounds?.width) return;
        const offset = `translate(${bounds.x + markRadius},${bounds.y - markRadius - 2})`;
        const transform = label.getAttribute('transform');
        return transform ? `${transform} ${offset}` : offset;
    }
    // Blockly's block width can include the stack below it. Use the call's own outline.
    const path = root.querySelector<SVGPathElement>(':scope > .blocklyPath');
    const outline = path && shapeBounds(path);
    const right = outline?.width ? outline.x + outline.width : block.width;
    return `translate(${(block.RTL ? -1 : 1) * (right - 1)},0)`;
}

/** Add display-only SVG marks to the editable blocks and to the source of the serial layout's copies. */
export function attachBlockMarks({workspace, vm, getTarget, getLocale, getPureFunctionBlocks, getConversionNotes}: Options) {
    const canvas = workspace.getCanvas();
    const document = canvas.ownerDocument;
    const view = document.defaultView;
    const painted = new Map<string, SVGGElement>();
    let marks: Mark[] = [];
    let notesLocale: string | undefined;
    let dirty = true;
    let frame: number | undefined;

    function draw() {
        frame = undefined;
        const target = getTarget();
        const locale = getLocale();
        if (dirty || locale !== notesLocale) {
            const pure = getPureFunctionBlocks?.() ??
                (target && vm ? readCachedPureFunctionBlocks(target, code => Boolean(vm.runtime?.getAddonBlock?.(code))) : []);
            const notes = getConversionNotes?.() ?? (target && vm ? readConversionNotes(vm.runtime, target, locale) : []);
            marks = [...pure.map((id): Mark => ({id, kind: 'pure'})),
                ...notes.map(({blockId, message}): Mark => ({id: blockId, kind: 'conversion', label: message}))];
            notesLocale = locale;
            dirty = false;
        }
        const pureLabel = /^ja(?:-|$)/i.test(locale) ? '純粋関数' : 'Pure function';
        const visible = new Set<string>();
        for (const {id, kind, label = pureLabel} of marks) {
            const key = `${kind} ${id}`;
            const block = workspace.getBlockById?.(id);
            if (!block || block.type !== target?.blocks._blocks[id]?.opcode || !Number.isFinite(block.width)) continue;
            const root = block.getSvgRoot();
            if (!root || !canvas.contains(root)) continue;
            const position = markPosition(block, root, kind);
            if (!position) continue;
            let mark = painted.get(key);
            if (mark?.parentNode !== root) {
                mark?.remove();
                mark = createMark(document, kind);
                root.appendChild(mark);
                painted.set(key, mark);
            }
            if (mark.getAttribute('transform') !== position) mark.setAttribute('transform', position);
            if (mark.getAttribute('aria-label') !== label) {
                mark.setAttribute('aria-label', label);
                mark.firstElementChild!.textContent = label;
            }
            visible.add(key);
        }
        for (const [key, mark] of painted) if (!visible.has(key)) {
            mark.remove();
            painted.delete(key);
        }
    }

    function schedule() {
        frame ??= view.requestAnimationFrame(draw);
    }
    function update() {
        dirty = true;
        schedule();
    }
    const changed = ({type}: {type: string}) => {
        if (type === 'create' || type === 'change' || type === 'move' || type === 'delete') update();
    };
    const observer = new view.MutationObserver(records => {
        // A workspace reload can replace SVG blocks while Blockly events are disabled.
        if (records.some(record => record.type === 'attributes' ?
            record.attributeName === 'lang' || (record.target as Element).matches('.blocklyPath, text.blocklyText') :
            !(record.target as Element).closest(markSelector) &&
            [...record.addedNodes, ...record.removedNodes].some(node => !isMark(node as Element)))) schedule();
    });
    observer.observe(canvas, {childList: true, subtree: true, attributes: true, attributeFilter: ['d', 'transform']});
    observer.observe(document.documentElement, {attributes: true, attributeFilter: ['lang']});
    workspace.addChangeListener?.(changed);
    vm?.runtime?.on?.('PROJECT_CHANGED', update);
    vm?.on?.('workspaceUpdate', update);
    update();
    return {update, dispose() {
        observer.disconnect();
        workspace.removeChangeListener?.(changed);
        vm?.runtime?.removeListener?.('PROJECT_CHANGED', update);
        vm?.removeListener?.('workspaceUpdate', update);
        if (frame !== undefined) view.cancelAnimationFrame(frame);
        for (const mark of painted.values()) mark.remove();
        painted.clear();
    }};
}
