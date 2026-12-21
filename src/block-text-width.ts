/**
 * Block text widths measured on a canvas.
 *
 * Scratch Blocks sizes every field by `Blockly.Field.getCachedWidth`, which asks the field's SVG
 * text element for `getComputedTextLength()`. While a workspace is filled, each new block's SVG
 * has just been added, so every width the cache does not hold yet forces a layout of the whole
 * workspace drawn so far. The cost grows with the blocks already drawn, and a workspace of a few
 * thousand blocks with many distinct texts took about a minute to open the first time, with the
 * page not responding. A canvas `measureText` with the element's computed font gives the same
 * width without a layout.
 *
 * The font is read once for each class of text element, and read again whenever the width cache
 * is replaced: the custom-block-text addon replaces it after changing the blocks' font. A text
 * whose spacing SVG collapses, or an element whose font cannot be read, such as one not in the
 * document, is measured by the original function.
 */

interface TextElement {
    textContent: string | null;
    className: {baseVal: string};
    ownerDocument: Document;
}

interface Field {
    getCachedWidth(textElement: TextElement): number;
    cacheWidths_?: Record<string, number> | null;
}

/** The part of ScratchBlocks this reads and patches. */
export interface TextWidthScratchBlocks {
    Field: Field;
}

type Measure = Field['getCachedWidth'];
const installed = new WeakMap<Field, Measure>();
// SVG collapses ordinary whitespace; a canvas would measure it. Scratch Blocks draws spaces as
// no-break spaces, so this only sends unusual texts back to the original measurement.
const collapsedSpace = /^[ \t\r\n]|[ \t\r\n]$|[ \t\r\n]{2}|[\t\r\n]/;

/**
 * Measure block texts on a canvas instead of by an SVG layout.
 * @param {TextWidthScratchBlocks} ScratchBlocks The loaded ScratchBlocks.
 * @returns {() => void} Restores the original measurement.
 */
export function installCanvasTextWidth(ScratchBlocks: TextWidthScratchBlocks): () => void {
    const field = ScratchBlocks.Field;
    if (installed.has(field)) return () => uninstall(field);
    const original = field.getCachedWidth;
    let context: CanvasRenderingContext2D | null | undefined;
    let fonts = new Map<string, {font: string; letterSpacing: string} | null>();
    let fontsFor: object | null | undefined;

    const fontOf = (element: TextElement, className: string) => {
        const cache = field.cacheWidths_;
        if (cache !== fontsFor) {
            fonts = new Map();
            fontsFor = cache;
        }
        if (fonts.has(className)) return fonts.get(className);
        const view = element.ownerDocument.defaultView;
        const style = view && (element as unknown as Element).isConnected ?
            view.getComputedStyle(element as unknown as Element) : undefined;
        const font = style && style.fontSize && style.fontFamily ? {
            font: `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`,
            letterSpacing: style.letterSpacing
        } : null;
        // An element outside the document has no font yet; ask again for the next one.
        if (font) fonts.set(className, font);
        return font;
    };

    const measure: Measure = textElement => {
        const text = textElement.textContent ?? '';
        const className = textElement.className.baseVal;
        const key = `${text}\n${className}`;
        const cache = field.cacheWidths_;
        const cached = cache?.[key];
        if (cached) return cached;
        if (!text || collapsedSpace.test(text)) return original.call(field, textElement);
        if (context === undefined) {
            try {
                context = textElement.ownerDocument.createElement('canvas').getContext('2d');
            } catch {
                context = null;
            }
        }
        const font = context && fontOf(textElement, className);
        if (!context || !font) return original.call(field, textElement);
        context.font = font.font;
        // SVG text is laid out without hinting. A canvas on Linux hints by default and rounds each
        // advance to a whole pixel, which made a 120px label 1.5px narrower.
        if ('textRendering' in context) context.textRendering = 'geometricPrecision';
        if ('letterSpacing' in context) {
            context.letterSpacing = font.letterSpacing === 'normal' ? '0px' : font.letterSpacing;
        }
        const width = context.measureText(text).width;
        if (cache) cache[key] = width;
        return width;
    };

    installed.set(field, original);
    field.getCachedWidth = measure;
    return () => uninstall(field);
}

function uninstall(field: Field) {
    const original = installed.get(field);
    if (!original) return;
    installed.delete(field);
    field.getCachedWidth = original;
}
