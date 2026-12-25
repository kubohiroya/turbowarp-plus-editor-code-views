import React from 'react';
import {BlockPaletteEditor} from './block-palette-editor.tsx';
import Palette, {EmptyPalette, LiveBlocks} from './detached-block-palette-view.tsx';
import type {PaletteItem, PaletteSource} from './detached-block-palette.ts';
import type {SavedPaletteLayouts} from './palette-layout.ts';

/** Shorter than this, as on a phone, the finished palette is one row of blocks. */
const editorHeight = 400;

interface PanelProps {
    source?: PaletteSource;
    locale: string;
    categoryIcons: Readonly<Record<string, string>>;
    /** Whether the palettes can be arranged, or only used. */
    editing: boolean;
    onEditing(editing: boolean): void;
    startDrag(item: PaletteItem, data: DataTransfer): void;
    endDrag(): void;
}

/** The block palette editor as a panel. Every change takes effect at once, and can be undone. */
export default function PaletteEditorPanel({source, ...props}: PanelProps) {
    const {locale} = props;
    // Each code has its own choice of palette, so its editor starts anew.
    const key = React.useRef({last: source, serial: 0});
    if (key.current.last !== source) key.current = {last: source, serial: key.current.serial + 1};
    return source?.editor ? <Panel key={key.current.serial} source={source} {...props} /> : <EmptyPalette locale={locale} />;
}

function Panel({source, locale, categoryIcons, editing, onEditing, startDrag, endDrag}: PanelProps & {source: PaletteSource}) {
    const editor = source.editor!;
    const [revision, refresh] = React.useReducer((value: number) => value + 1, 0);
    React.useLayoutEffect(() => source.subscribe(refresh), [source]);
    const root = React.useRef<HTMLDivElement>(null);
    const [short, setShort] = React.useState(false);
    React.useLayoutEffect(() => {
        const element = root.current;
        const view = element?.ownerDocument.defaultView;
        if (!element || !view?.ResizeObserver) return;
        const observer = new view.ResizeObserver(() => {
            if (element.clientHeight) setShort(element.clientHeight < editorHeight);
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

    // The blocks are drawn from the code's own list, once for each group and state of the code.
    const cache = React.useRef({revision: -1, items: new Map<string, PaletteItem[]>()});
    if (cache.current.revision !== revision) cache.current = {revision, items: new Map()};
    const [, drawBlocks] = React.useReducer((value: number) => value + 1, 0);
    const wanted = React.useRef(new Set<string>());
    React.useLayoutEffect(() => {
        if (!wanted.current.size) return;
        for (const id of wanted.current) cache.current.items.set(id, source.read(id));
        wanted.current.clear();
        drawBlocks();
    });
    const renderBlocks = (id: string) => {
        const items = cache.current.items.get(id);
        if (!items) wanted.current.add(id);
        // The heading is on the group already.
        const blocks = items?.filter(item => item.insert);
        return blocks?.length ? <LiveBlocks source={source} items={blocks} startDrag={startDrag} endDrag={endDrag} /> : null;
    };

    const groups = editor.groups().map(group => ({...group, ...(!group.iconURI && {glyph: categoryIcons[group.id]})}));
    return <div ref={root} className="tw-palette-editor-panel" data-short={short || undefined}>
        <BlockPaletteEditor locale={locale} horizontal groups={groups} describeExtension={editor.describeExtension} initial={saved} editing={editing} onEditing={onEditing}
            onChange={change} renderBlocks={renderBlocks} onUndo={undo.current.length ? back : null}
            renderResult={short ? () => <Palette source={source} locale={locale} categoryIcons={categoryIcons} panel
                startDrag={startDrag} endDrag={endDrag} /> : undefined}
            onManageExtensions={editor.manageExtensions && (() => {
                // The library belongs to the code, which can be in another window.
                source.surface.ownerDocument.defaultView!.focus();
                editor.manageExtensions!();
            })} />
    </div>;
}
