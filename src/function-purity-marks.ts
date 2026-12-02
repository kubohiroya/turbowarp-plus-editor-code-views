import {readPureFunctionBlocks} from './function-purity.ts';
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
}

const marker = 'data-tw-plus-pure-function';
const svg = 'http://www.w3.org/2000/svg';
const green = '#087a44';
function createMark(document: Document) {
    const group = document.createElementNS(svg, 'g');
    group.setAttribute(marker, '');
    group.setAttribute('role', 'img');
    const title = document.createElementNS(svg, 'title');
    const box = document.createElementNS(svg, 'rect');
    box.setAttribute('x', '-6');
    box.setAttribute('y', '-6');
    box.setAttribute('width', '12');
    box.setAttribute('height', '12');
    box.setAttribute('rx', '1.5');
    box.setAttribute('fill', '#fff');
    box.setAttribute('stroke', green);
    const check = document.createElementNS(svg, 'path');
    check.setAttribute('d', 'M-3.4 0l2.3 2.4 4.5-4.8');
    check.setAttribute('fill', 'none');
    check.setAttribute('stroke', green);
    check.setAttribute('stroke-width', '1.7');
    check.setAttribute('stroke-linecap', 'round');
    check.setAttribute('stroke-linejoin', 'round');
    group.append(title, box, check);
    return group;
}

function markPosition(block: RenderedBlock, root: SVGElement): string | undefined {
    if (block.type === 'procedures_definition') {
        // The definition label is its own field on the hat, separate from the procedure name.
        const label = root.querySelector<SVGTextElement>(':scope > text.blocklyText');
        const bounds = label?.getBBox();
        if (!bounds?.width) return;
        const offset = `translate(${bounds.x + bounds.width + 4},${bounds.y - 3})`;
        const transform = label.getAttribute('transform');
        return transform ? `${transform} ${offset}` : offset;
    }
    // Blockly's block width can include the stack below it. Use the call's own outline.
    const outline = root.querySelector<SVGPathElement>(':scope > .blocklyPath')?.getBBox();
    const right = outline?.width ? outline.x + outline.width : block.width;
    return `translate(${(block.RTL ? -1 : 1) * (right - 1)},0)`;
}

/** Add display-only SVG marks to the editable blocks and to the source of the serial layout's copies. */
export function attachFunctionPurityMarks({workspace, vm, getTarget, getLocale, getPureFunctionBlocks}: Options) {
    const canvas = workspace.getCanvas();
    const document = canvas.ownerDocument;
    const view = document.defaultView;
    const painted = new Map<string, SVGGElement>();
    let ids: readonly string[] = [];
    let dirty = true;
    let frame: number | undefined;

    function draw() {
        frame = undefined;
        const target = getTarget();
        if (dirty) {
            ids = getPureFunctionBlocks?.() ??
                (target && vm ? readPureFunctionBlocks(target, code => Boolean(vm.runtime?.getAddonBlock?.(code))) : []);
            dirty = false;
        }
        const label = /^ja(?:-|$)/i.test(getLocale()) ? '純粋関数' : 'Pure function';
        const visible = new Set<string>();
        for (const id of ids) {
            const block = workspace.getBlockById?.(id);
            if (!block || block.type !== target?.blocks._blocks[id]?.opcode || !Number.isFinite(block.width)) continue;
            const root = block.getSvgRoot();
            if (!root || !canvas.contains(root)) continue;
            const position = markPosition(block, root);
            if (!position) continue;
            let mark = painted.get(id);
            if (mark?.parentNode !== root) {
                mark?.remove();
                mark = createMark(document);
                root.appendChild(mark);
                painted.set(id, mark);
            }
            if (mark.getAttribute('transform') !== position) mark.setAttribute('transform', position);
            if (mark.getAttribute('aria-label') !== label) {
                mark.setAttribute('aria-label', label);
                mark.firstElementChild!.textContent = label;
            }
            visible.add(id);
        }
        for (const [id, mark] of painted) if (!visible.has(id)) {
            mark.remove();
            painted.delete(id);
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
            !(record.target as Element).closest(`[${marker}]`) &&
            [...record.addedNodes, ...record.removedNodes].some(node => !(node as Element).hasAttribute?.(marker)))) schedule();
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
