import assert from 'node:assert/strict';
import {test} from 'node:test';
import {JSDOM} from 'jsdom';
import {installCanvasTextWidth} from '../dist/block-text-width.js';

// Shapes from scratch-blocks core/field.js, reduced to what the patch reads.
function fixture({canvas = true} = {}) {
    const {window} = new JSDOM('<!doctype html><body><svg></svg></body>');
    const document = window.document;
    const svg = document.querySelector('svg')!;
    let fontFamily = '"Helvetica Neue", Helvetica, sans-serif';
    let styleReads = 0;
    const getComputedStyle = window.getComputedStyle.bind(window);
    window.getComputedStyle = ((element: Element) => {
        styleReads++;
        const style = getComputedStyle(element);
        return {fontStyle: 'normal', fontWeight: '500', fontSize: '16px', fontFamily,
            letterSpacing: 'normal', __proto__: style} as unknown as CSSStyleDeclaration;
    }) as typeof window.getComputedStyle;
    const fonts: string[] = [];
    const context = {
        font: '',
        letterSpacing: '',
        measureText(text: string) {
            fonts.push(this.font);
            return {width: text.length * 10};
        }
    };
    window.HTMLCanvasElement.prototype.getContext = (() => canvas ? context : null) as never;
    const layouts: string[] = [];
    const Field = {
        cacheWidths_: {} as Record<string, number> | null,
        getCachedWidth(textElement: any): number {
            layouts.push(textElement.textContent);
            return 7;
        }
    };
    const original = Field.getCachedWidth;
    const text = (content: string, className = 'blocklyText', attached = true) => {
        const element = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        element.setAttribute('class', className);
        element.textContent = content;
        if (attached) svg.append(element);
        return element;
    };
    return {
        Field, original, text, fonts, layouts, context,
        styleReads: () => styleReads,
        setFamily: (family: string) => {fontFamily = family;}
    };
}

test('a text is measured on a canvas with the element\'s font, without a layout', () => {
    const f = fixture();
    installCanvasTextWidth({Field: f.Field});
    assert.equal(f.Field.getCachedWidth(f.text('when clicked')), 120);
    assert.deepEqual(f.layouts, []);
    assert.deepEqual(f.fonts, ['normal 500 16px "Helvetica Neue", Helvetica, sans-serif']);
    assert.equal(f.context.letterSpacing, '0px');
    assert.equal(f.Field.cacheWidths_!['when clicked\nblocklyText'], 120);
});

test('a cached width is returned without measuring, and the font is read once per class', () => {
    const f = fixture();
    installCanvasTextWidth({Field: f.Field});
    f.Field.getCachedWidth(f.text('a'));
    f.Field.getCachedWidth(f.text('a'));
    f.Field.getCachedWidth(f.text('bb'));
    assert.equal(f.fonts.length, 2);
    assert.equal(f.styleReads(), 1);
    f.Field.getCachedWidth(f.text('c', 'blocklyText blocklyDropdownText'));
    assert.equal(f.styleReads(), 2);
});

test('replacing the width cache reads the font again', () => {
    const f = fixture();
    installCanvasTextWidth({Field: f.Field});
    f.Field.getCachedWidth(f.text('a'));
    f.setFamily('Comic Sans MS');
    // The custom-block-text addon changes the font, then replaces the cache.
    f.Field.cacheWidths_ = {};
    f.Field.getCachedWidth(f.text('a'));
    assert.deepEqual(f.fonts.map(font => font.endsWith('Comic Sans MS')), [false, true]);
});

test('texts and elements a canvas cannot measure like SVG fall back to the original', () => {
    const f = fixture();
    installCanvasTextWidth({Field: f.Field});
    for (const content of ['', ' lead', 'trail ', 'two  spaces', 'tab\there']) {
        assert.equal(f.Field.getCachedWidth(f.text(content)), 7);
    }
    assert.equal(f.Field.getCachedWidth(f.text('detached', 'blocklyText', false)), 7);
    assert.deepEqual(f.layouts, ['', ' lead', 'trail ', 'two  spaces', 'tab\there', 'detached']);
    assert.deepEqual(f.fonts, []);
    // The detached element left no font behind: the next attached one is measured.
    assert.equal(f.Field.getCachedWidth(f.text('attached')), 80);
});

test('without a canvas context the original measures', () => {
    const f = fixture({canvas: false});
    installCanvasTextWidth({Field: f.Field});
    assert.equal(f.Field.getCachedWidth(f.text('a')), 7);
    assert.deepEqual(f.layouts, ['a']);
});

test('installing twice patches once, and the returned function restores the original', () => {
    const f = fixture();
    const restore = installCanvasTextWidth({Field: f.Field});
    const patched = f.Field.getCachedWidth;
    installCanvasTextWidth({Field: f.Field});
    assert.equal(f.Field.getCachedWidth, patched);
    restore();
    assert.equal(f.Field.getCachedWidth, f.original);
    restore();
    assert.equal(f.Field.getCachedWidth, f.original);
});
