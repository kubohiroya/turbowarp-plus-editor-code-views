import React from 'react';
import {BlockPaletteEditor, defaultArrangement} from './block-palette-editor.tsx';
import type {PaletteEditorArrangement} from './block-palette-editor.tsx';
import {attachPaletteMirror} from './palette-mirror.ts';
import {attachPaletteZoom, paletteZoom} from './palette-zoom.ts';
import type {PaletteMirrorPort} from './palette-mirror.ts';
import Palette, {EmptyPalette, panelScale} from './detached-block-palette-view.tsx';
import type {PaletteItem, PaletteSource} from './detached-block-palette.ts';
import {paletteSourceModes, paletteSourceSorts} from './palette-source-tree.ts';
import type {SavedPaletteLayouts} from './palette-layout.ts';

/** Shorter than this, as on a phone, the categories are in a row, whose windows drop down. */
const editorHeight = 400;
/** Narrower than this, the parts of the editor do not stand side by side. */
const columnsWidth = 480;

interface PanelProps {
    source?: PaletteSource;
    locale: string;
    categoryIcons: Readonly<Record<string, string>>;
    /** Whether the palettes can be arranged, or only used. */
    editing: boolean;
    onEditing(editing: boolean): void;
    startDrag(item: PaletteItem, data: DataTransfer): void;
    endDrag(): void;
    /** Where the editor is for the palette in the code: whether that is horizontal, and what changes it. */
    horizontal?: boolean;
    onHorizontal?(horizontal: boolean): void;
}

const storageKey = 'tw-plus-palette-editor-arrangement';

function readArrangement(): PaletteEditorArrangement {
    try {
        const saved = JSON.parse(localStorage.getItem(storageKey) ?? '{}');
        const share = (value: unknown): value is [number, number, number] => Array.isArray(value) && value.length === 3 &&
            value.every(size => typeof size === 'number' && size > 0 && size < 1);
        const {stack, columns} = saved.sizes ?? {};
        const {mode, sort} = saved.source ?? {};
        return {direction: saved.direction === 'columns' ? 'columns' : 'stack', sizes: {
            stack: share(stack) ? stack : defaultArrangement.sizes.stack,
            columns: share(columns) ? columns : defaultArrangement.sizes.columns
        }, source: {
            mode: paletteSourceModes.includes(mode) ? mode : 'flat', sort: paletteSourceSorts.includes(sort) ? sort : 'palette'
        }};
    } catch {
        return defaultArrangement;
    }
}

function keepArrangement(arrangement: PaletteEditorArrangement) {
    try {
        localStorage.setItem(storageKey, JSON.stringify(arrangement));
    } catch {
        // It lasts while the panel does.
    }
}

const zoomKey = 'tw-plus-palette-editor-zoom';

function readZoom() {
    try {
        const saved = Number(localStorage.getItem(zoomKey));
        return saved >= paletteZoom.min && saved <= paletteZoom.max ? saved : 1;
    } catch {
        return 1;
    }
}

/** What shows the palette to use, whose blocks the wheel and a pinch zoom. */
function Zoomed({workspace, children}: {workspace?: {cancelCurrentGesture(): void}; children(zoom: number): React.ReactNode}) {
    const ref = React.useRef<HTMLDivElement>(null);
    const [zoom, setZoom] = React.useState(readZoom);
    const current = React.useRef(zoom);
    React.useLayoutEffect(() => attachPaletteZoom(ref.current!, {
        zoom: () => current.current,
        change(next) {
            current.current = next;
            setZoom(next);
            try {
                localStorage.setItem(zoomKey, String(next));
            } catch {
                // It lasts while the panel does.
            }
        },
        scrolls: target => Boolean(target.closest('.blocklyFlyout, .blocklyFlyoutScrollbar, .tw-palette-mirror__menu, ' +
            '.tw-palette-group-popup, .tw-detached-palette')),
        pinching: () => workspace?.cancelCurrentGesture()
    }), [workspace]);
    return <div ref={ref} className="tw-palette-zoomed">{children(zoom)}</div>;
}

/** The palette of the code once more, made of the same parts. */
function Mirror({port, zoom, vertical, onSize, onPin}: {
    port: PaletteMirrorPort;
    zoom: number;
    vertical: boolean;
    onSize(key: string, size: {width: number; height: number}): void;
    onPin?(key: string, pinned: boolean): void;
}) {
    const ref = React.useRef<HTMLDivElement>(null);
    const keep = React.useRef({onSize, onPin});
    keep.current = {onSize, onPin};
    const pins = Boolean(onPin);
    const mirror = React.useRef<ReturnType<typeof attachPaletteMirror>>();
    React.useLayoutEffect(() => {
        const attached = mirror.current = attachPaletteMirror(ref.current!, port, {
            zoom, vertical, onSize: (key, size) => keep.current.onSize(key, size),
            onPin: pins ? (key, pinned) => keep.current.onPin?.(key, pinned) : undefined
        });
        return () => {
            mirror.current = undefined;
            attached.dispose();
        };
    }, [port, vertical, pins]);
    React.useLayoutEffect(() => mirror.current?.zoom(zoom), [zoom]);
    return <div ref={ref} className="tw-palette-mirror" />;
}

/** The block palette editor as a panel. Every change takes effect at once, and can be undone. */
export default function PaletteEditorPanel({source, ...props}: PanelProps) {
    const {locale} = props;
    // Each code has its own choice of palette, so its editor starts anew.
    const key = React.useRef({last: source, serial: 0});
    if (key.current.last !== source) key.current = {last: source, serial: key.current.serial + 1};
    return source?.editor ? <Panel key={key.current.serial} source={source} {...props} /> : <EmptyPalette locale={locale} />;
}

function Panel({source, locale, categoryIcons, editing, onEditing, startDrag, endDrag, horizontal, onHorizontal}: PanelProps & {source: PaletteSource}) {
    const editor = source.editor!;
    const [, refresh] = React.useReducer((value: number) => value + 1, 0);
    React.useLayoutEffect(() => source.subscribe(refresh), [source]);
    const root = React.useRef<HTMLDivElement>(null);
    const [short, setShort] = React.useState(false);
    const [narrow, setNarrow] = React.useState(false);
    React.useLayoutEffect(() => {
        const element = root.current;
        const view = element?.ownerDocument.defaultView;
        if (!element || !view?.ResizeObserver) return;
        const observer = new view.ResizeObserver(() => {
            if (element.clientHeight) setShort(element.clientHeight < editorHeight);
            if (element.clientWidth) setNarrow(element.clientWidth < columnsWidth);
        });
        observer.observe(element);
        return () => observer.disconnect();
    }, []);

    // The same object while nothing changed, so that the editor does not take its own change for another's.
    const current = React.useRef<{json: string; saved?: SavedPaletteLayouts}>({json: ''});
    const read = editor.layouts();
    const json = JSON.stringify(read) ?? '';
    const undo = React.useRef<(SavedPaletteLayouts | undefined)[]>([]);
    if (json !== current.current.json) current.current = {json, saved: read};
    const {saved} = current.current;
    // Choosing a palette is not a change to undo.
    const arrangement = (value: SavedPaletteLayouts | undefined) =>
        JSON.stringify([value?.layouts.filter(layout => !layout.builtin), value?.sourceOrder]);
    const known = React.useRef(arrangement(saved));
    if (arrangement(saved) !== known.current) {
        // Changed outside this panel, such as by opening another project.
        known.current = arrangement(saved);
        undo.current = [];
    }
    const change = (next: SavedPaletteLayouts) => {
        const before = editor.layouts();
        if (arrangement(next) !== arrangement(before)) undo.current = [...undo.current.slice(-49), before];
        editor.change(next);
        known.current = arrangement(editor.layouts());
        refresh();
    };
    const back = () => {
        if (!undo.current.length) return;
        const previous = undo.current.pop();
        editor.change(previous ?? {layouts: []});
        known.current = arrangement(editor.layouts());
        refresh();
    };

    const [arranged] = React.useState(() => {
        const saved = readArrangement();
        return horizontal === undefined ? saved : {...saved, direction: horizontal ? 'columns' as const : 'stack' as const};
    });
    // Scratch Blocks drags a block only within a window. In another one the blocks are pictures the browser drags.
    const [sameWindow, setSameWindow] = React.useState(true);
    React.useLayoutEffect(() => {
        setSameWindow(root.current?.ownerDocument === source.surface.ownerDocument);
    }, [source]);
    const groups = editor.groups().map(group => ({...group, ...(!group.iconURI && {glyph: categoryIcons[group.id]})}));
    return <div ref={root} className="tw-palette-editor-panel" data-short={short || undefined}>
        <BlockPaletteEditor locale={locale} narrow={narrow} groups={groups} describeExtension={editor.describeExtension}
            extensionCategories={editor.extensionCategories} initial={saved} editing={editing} onEditing={onEditing}
            onChange={change} onUndo={undo.current.length ? back : null}
            arrangement={arranged} onArrangement={next => {
                // The direction is that of the palette in the code then, and not of the panel.
                keepArrangement(onHorizontal ? {...next, direction: readArrangement().direction} : next);
                onHorizontal?.(next.direction === 'columns');
            }}
            renderResult={(onSize, direction, onPin) => <Zoomed workspace={source.mirror?.workspace}>{zoom =>
                source.mirror && sameWindow ? <Mirror port={source.mirror} zoom={zoom} vertical={direction === 'stack' && !short}
                    onSize={onSize} onPin={onPin} /> :
                    <Palette source={source} locale={locale} categoryIcons={categoryIcons} panel scale={panelScale * zoom}
                        onSize={onSize} onPin={onPin}
                        startDrag={startDrag} endDrag={endDrag} />}</Zoomed>}
            onManageExtensions={editor.manageExtensions && (() => {
                // The library belongs to the code, which can be in another window.
                source.surface.ownerDocument.defaultView!.focus();
                editor.manageExtensions!();
            })} />
    </div>;
}
