// SPDX-License-Identifier: MPL-2.0
let serial = 0;

/** Filter the painted stack as a single silhouette so connections and inputs have no individual borders. */
export function scriptContour(svg: SVGSVGElement, color = 'var(--tw-plus-script-selection, #126bff)') {
    const make = <K extends keyof SVGElementTagNameMap>(name: K, attrs: Record<string, string>) => {
        const element = svg.ownerDocument.createElementNS('http://www.w3.org/2000/svg', name);
        for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value);
        return element;
    };
    const id = `tw-script-contour-${++serial}`;
    const filter = make('filter', {id, 'color-interpolation-filters': 'sRGB'});
    const gap = make('feMorphology', {in: 'SourceAlpha', operator: 'dilate', result: 'gap'});
    const outer = make('feMorphology', {in: 'gap', operator: 'dilate', result: 'outer'});
    const ink = make('feFlood', {result: 'ink'});
    ink.style.floodColor = color;
    filter.append(gap, outer,
        make('feComposite', {in: 'outer', in2: 'gap', operator: 'out', result: 'ring'}),
        ink, make('feComposite', {in: 'ink', in2: 'ring', operator: 'in', result: 'border'}),
        make('feComposite', {in: 'SourceGraphic', in2: 'border', operator: 'over'}));
    svg.append(filter);
    let previous = 0;
    return {
        url: `url(#${id})`,
        resize(scale: number) {
            if (scale === previous || scale <= 0) return;
            previous = scale;
            // The gap and stroke are each four screen pixels, even at reduced workspace zoom.
            const radius = String(4 / scale);
            gap.setAttribute('radius', radius);
            outer.setAttribute('radius', radius);
            // Allow room on all sides, including on short, single-block scripts.
            const margin = 10 / (32 * scale);
            for (const key of ['x', 'y']) filter.setAttribute(key, String(-margin));
            for (const key of ['width', 'height']) filter.setAttribute(key, String(1 + 2 * margin));
        },
        remove: () => filter.remove()
    };
}
