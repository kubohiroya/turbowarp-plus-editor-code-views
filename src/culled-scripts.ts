// SPDX-License-Identifier: MPL-2.0
/**
 * Scratch Blocks stops drawing a script outside the view. It once set `display` on the script's root; it now adds a
 * class whose rule hides the root and everything in it with `!important`. Either way the browser reports an empty
 * `getBBox()` for its shapes, while their transforms stay readable. The helpers here let code that needs the real
 * script, such as a copy of it, an arrow to it or its size, work without waiting until it is scrolled into view.
 */
const culledClass = 'blocklyCulled';

/** Marks a shape that is not painted because its block is above or below the view. It keeps its size and position. */
export const offscreenAttribute = 'data-tw-plus-offscreen';

/** Roots of long scripts with blocks that the browser has not laid out yet, which have no size until then. */
export const unlaidScripts = new WeakSet<Element>();

/** Whether this root of a script, or a part of it, is not laid out only because it is outside the view. */
export const isCulled = (root: SVGElement) => root.classList.contains(culledClass) || root.style.display === 'none' ||
    unlaidScripts.has(root);

/** Makes a copy of a script visible, whether or not the original was outside the view. */
export function uncull(copy: SVGElement) {
    copy.style.removeProperty('display');
    copy.classList.remove(culledClass);
    for (const shape of copy.querySelectorAll(`[${offscreenAttribute}]`)) shape.removeAttribute(offscreenAttribute);
    if (!copy.getAttribute('class')) copy.removeAttribute('class');
}

/** The class list without the mark, to tell a change of drawing from a change of the script. */
export const withoutCulledClass = (value: string | null) =>
    (value ?? '').split(/\s+/).filter(name => name && name !== culledClass).join(' ');

/** Measures copies next to the block canvas, where the same styles apply and no observer of the canvas sees them. */
function measureCopies(elements: readonly SVGGraphicsElement[]): DOMRect[] {
    const svg = elements[0]?.ownerSVGElement;
    if (!svg) return elements.map(element => element.getBBox());
    const host = svg.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'g');
    host.setAttribute('visibility', 'hidden');
    host.setAttribute('aria-hidden', 'true');
    const copies = elements.map(element => {
        const copy = element.cloneNode(true) as SVGGraphicsElement;
        for (const node of [copy, ...copy.querySelectorAll('[id], [data-id]')]) {
            node.removeAttribute('id');
            node.removeAttribute('data-id');
        }
        uncull(copy);
        host.append(copy);
        return copy;
    });
    svg.append(host);
    try {
        return copies.map(copy => copy.getBBox());
    } finally {
        host.remove();
    }
}

/** The bounds of whole scripts, each in its own coordinates. Those not drawn are measured together. */
export function scriptBounds(roots: readonly SVGElement[]): DOMRect[] {
    const culled = roots.filter(isCulled) as SVGGraphicsElement[];
    const measured = new Map(measureCopies(culled).map((box, index) => [culled[index] as SVGElement, box]));
    return roots.map(root => measured.get(root) ?? (root as SVGGraphicsElement).getBBox());
}

const outlines = new Map<string, DOMRect>();
let outlineLimit = 2000;

const culledOutline = (element: SVGGraphicsElement) => {
    const data = element.ownerSVGElement && element.getAttribute('d');
    const script = data && element.closest<SVGElement>('.blocklyBlockCanvas > *');
    return script && isCulled(script) ? data : undefined;
};

/**
 * Measures together the outlines of shapes that are not drawn, so later `shapeBounds` calls only read. Measuring one
 * at a time makes the browser lay out the whole workspace again for each block, which stops the editor for minutes
 * when a sprite has thousands of them.
 */
export function measureOutlines(elements: Iterable<SVGGraphicsElement>) {
    const wanted = new Map<string, SVGGraphicsElement>();
    for (const element of elements) {
        const data = culledOutline(element);
        if (data && !wanted.has(data)) wanted.set(data, element);
    }
    let missing = [...wanted].filter(([data]) => !outlines.has(data));
    if (!missing.length) return;
    outlineLimit = Math.max(2000, 2 * wanted.size);
    if (outlines.size + missing.length > outlineLimit) {
        outlines.clear();
        missing = [...wanted];
    }
    const boxes = measureCopies(missing.map(([, element]) => element));
    for (const [index, [data]] of missing.entries()) outlines.set(data, boxes[index]);
}

/** The bounds of one shape or label of a script. An outline depends on its data alone, so it is measured once. */
export function shapeBounds(element: SVGGraphicsElement): DOMRect {
    const box = element.getBBox();
    if (box.width || box.height || !element.ownerSVGElement) return box;
    const script = element.closest<SVGElement>('.blocklyBlockCanvas > *');
    if (!script || !isCulled(script)) return box;
    const data = element.getAttribute('d');
    const kept = data && outlines.get(data);
    if (kept) return kept;
    const [measured] = measureCopies([element]);
    if (data) {
        if (outlines.size >= outlineLimit) outlines.clear();
        outlines.set(data, measured);
    }
    return measured;
}
