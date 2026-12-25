import React from 'react';
import {IconMenuButton} from '@kubohiroya/turbowarp-plus-editor-windows';
import type {PaletteItem, PaletteSource} from './detached-block-palette.ts';
import {attachPaletteCategoryGroups} from './palette-category-groups.ts';
import type {PaletteCategoryGroupsController, PaletteGroups} from './palette-category-groups.ts';

const noGroups: PaletteGroups = {members: new Map(), withOwnContents: new Set()};

const horizontalLayoutIconPath = 'M2 5h5v6H2zm7 0h5v6H9z';
const verticalLayoutIconPath = 'M5 2h6v5H5zm0 7h6v5H5z';

function BlockPreview({svg, scale = 1}: {svg: SVGSVGElement; scale?: number}) {
    const ref = React.useRef<HTMLSpanElement>(null);
    React.useLayoutEffect(() => {
        const node = ref.current;
        const preview = node.ownerDocument.importNode(svg, true);
        for (const side of ['width', 'height']) preview.setAttribute(side, String(Number(svg.getAttribute(side)) * scale));
        node.replaceChildren(preview);
    }, [svg, scale]);
    return <span ref={ref} aria-hidden="true" />;
}

function LayoutIcon({path}: {path: string}) {
    return <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"
        strokeLinecap="round" strokeLinejoin="round"><path d={path} /></svg>;
}

const dragRadius = 5;
/** The blocks in a panel are close to the size of those in the code. */
const panelScale = 0.75;

/** Start a drag of the code's own from a pressed preview. A touch along the scrolling direction scrolls the list. */
function attachBlockDrag(list: HTMLElement, itemOf: (button: Element) => PaletteItem | undefined, scrollsAcross: () => boolean) {
    const doc = list.ownerDocument;
    let press: {down: MouseEvent | TouchEvent; item: PaletteItem; x: number; y: number; grab: {x: number; y: number}} | undefined;
    const at = (event: MouseEvent | TouchEvent) => 'changedTouches' in event ? event.changedTouches[0] : event;
    const start = (event: MouseEvent | TouchEvent) => {
        press = undefined;
        if ('touches' in event ? event.touches.length !== 1 : event.button !== 0) return;
        const button = (event.target as Element).closest?.('button');
        const item = button && itemOf(button);
        const preview = button?.querySelector('svg');
        if (!item?.drag || item.disabled || !preview) return;
        const {clientX: x, clientY: y} = at(event);
        const {left, top} = preview.getBoundingClientRect();
        press = {down: event, item, x, y, grab: {x: (x - left) / panelScale, y: (y - top) / panelScale}};
    };
    const move = (event: MouseEvent | TouchEvent) => {
        if (!press) return;
        const {clientX, clientY} = at(event);
        const x = Math.abs(clientX - press.x);
        const y = Math.abs(clientY - press.y);
        if (Math.max(x, y) < dragRadius) return;
        const {down, item, grab} = press;
        press = undefined;
        if ('touches' in event && (scrollsAcross() ? x > y : y > x)) return;
        event.preventDefault();
        item.drag(down, event, grab);
    };
    const end = () => { press = undefined; };
    const events = new AbortController();
    const {signal} = events;
    list.addEventListener('mousedown', start, {signal});
    list.addEventListener('touchstart', start, {signal, passive: true});
    doc.addEventListener('mousemove', move, {signal});
    list.addEventListener('touchmove', move, {signal, passive: false});
    for (const type of ['mouseup', 'touchend', 'touchcancel']) doc.addEventListener(type, end, {signal});
    return () => events.abort();
}

/** The blocks of one category, as large as in the panel, to be dragged into the code or added with a press. */
export function LiveBlocks({source, items, startDrag, endDrag}: Pick<PaletteProps, 'startDrag' | 'endDrag'> & {
    source: PaletteSource;
    items: readonly PaletteItem[];
}) {
    const ref = React.useRef<HTMLSpanElement>(null);
    const shown = React.useRef(items);
    shown.current = items;
    const [sameDocument, setSameDocument] = React.useState(false);
    React.useLayoutEffect(() => {
        const list = ref.current;
        const same = list.ownerDocument === source.surface.ownerDocument;
        setSameDocument(same);
        return same ? attachBlockDrag(list, button => shown.current[Number(button.getAttribute('data-item'))], () => false) :
            undefined;
    }, [source]);
    return <span ref={ref} className="tw-live-blocks">
        {items.map((item, index) => item.insert ? <button key={index} type="button" data-item={index} aria-label={item.label}
            title={item.label} disabled={item.disabled} draggable={Boolean(item.preview && !item.disabled && !sameDocument)}
            onDragStart={event => startDrag(item, event.dataTransfer)} onDragEnd={endDrag} onClick={() => item.insert()}>
            {item.preview ? <BlockPreview svg={item.preview} scale={panelScale} /> : item.label}
        </button> : <span key={index}>{item.label}</span>)}
    </span>;
}

/** The palette while no code is on screen, such as beside a costume. */
export function EmptyPalette({locale}: {locale: string}) {
    return <p className="tw-detached-palette__empty">{/^ja(?:-|$)/i.test(locale) ?
        'コードを開くと、ここにブロックが並びます。' : 'Open a code area to list its blocks here.'}</p>;
}

type PaletteProps = {
    source: PaletteSource;
    locale: string;
    categoryIcons: Readonly<Record<string, string>>;
    /** Shown inside a panel, which has a frame and a layout menu of its own. */
    panel?: boolean;
    close?(): void;
    startDrag(item: PaletteItem, data: DataTransfer): void;
    endDrag(): void;
};

export default function Palette({source, locale, categoryIcons, panel = false, close, startDrag, endDrag}: PaletteProps) {
    const ja = /^ja(?:-|$)/i.test(locale);
    const [vertical, setVertical] = React.useState(false);
    const [categoryId, setCategory] = React.useState('');
    const [revision, refresh] = React.useReducer(value => value + 1, 0);
    const [items, setItems] = React.useState<PaletteItem[]>([]);
    const [tooltip, setTooltip] = React.useState<{label: string; position: React.CSSProperties} | null>(null);
    const categories = source.categories();
    const selected = categories.find(category => category.id === categoryId) ?? categories[0];
    const selectedId = selected?.id;
    React.useLayoutEffect(() => source.subscribe(refresh), [source]);

    const root = React.useRef<HTMLElement>(null);
    const blockList = React.useRef<HTMLDivElement>(null);
    const shownItems = React.useRef(items);
    shownItems.current = items;
    // A low panel, such as the sheet at the bottom of a phone, has the categories above one row of blocks.
    React.useLayoutEffect(() => {
        const element = root.current;
        const view = element?.ownerDocument.defaultView;
        if (!panel || !element || !view?.ResizeObserver) return;
        const observer = new view.ResizeObserver(() => setVertical(element.clientHeight > 0 && element.clientHeight < 300));
        observer.observe(element);
        return () => observer.disconnect();
    }, [panel]);
    const [sameDocument, setSameDocument] = React.useState(false);
    React.useLayoutEffect(() => {
        const blocks = blockList.current;
        const same = panel && blocks?.ownerDocument === source.surface.ownerDocument;
        setSameDocument(same);
        if (!same) return;
        return attachBlockDrag(blocks, button => shownItems.current[Number(button.getAttribute('data-item'))],
            () => layout.current);
    }, [source, panel]);

    // The editor's groups open in child palettes here too, and pinning one shows its members in this list.
    const list = React.useRef<HTMLDivElement>(null);
    const groupsControl = React.useRef<PaletteCategoryGroupsController | null>(null);
    const layout = React.useRef(vertical);
    layout.current = vertical;
    const grouping = source.grouping?.();
    // Opening a child palette or pinning a group only draws the list again; the blocks shown stay as they are.
    const [, redraw] = React.useReducer(value => value + 1, 0);
    React.useLayoutEffect(() => {
        const menu = list.current;
        const controller = attachPaletteCategoryGroups(menu, {
            categories: () => source.categories().map(({id, label}) => ({
                id_: id, name_: label, setSelected() {},
                item_: menu.querySelector<HTMLElement>(`button[data-category-id="${CSS.escape(id)}"]`)
            })).filter(category => category.item_),
            // A row of categories, when the blocks are laid out below them.
            horizontal: () => layout.current,
            choose: category => {
                setCategory(category.id_);
                setTooltip(null);
            },
            order: () => source.grouping?.()?.order,
            locale: () => locale,
            onChange: redraw
        });
        groupsControl.current = controller;
        return () => {
            groupsControl.current = null;
            controller.dispose();
        };
    }, [source, locale]);
    const categoryKey = categories.map(category => category.id).join('\n');
    React.useLayoutEffect(() => {
        groupsControl.current?.update(grouping?.groups ?? noGroups);
    }, [categoryKey, grouping?.groups, vertical]);
    React.useLayoutEffect(() => grouping?.order.subscribe(redraw), [grouping?.order]);
    // A group stands for the selected category while its child palette holds it.
    const pressed = (id: string) => id === selectedId ||
        (!!selectedId && groupsControl.current?.isGroup(id) && groupsControl.current.shownAs(selectedId) === id);
    React.useLayoutEffect(() => {
        setItems(selectedId ? source.read(selectedId) : []);
    }, [source, selectedId, revision]);

    function showLabel(button: HTMLButtonElement, label: string) {
        const {left, right, top, bottom, height} = button.getBoundingClientRect();
        const viewportWidth = button.ownerDocument.documentElement.clientWidth;
        const positionOnLeft = left < viewportWidth / 2;
        const position = vertical
            ? {top: bottom + 8, ...(positionOnLeft ? {left} : {right: viewportWidth - right})}
            : {top: top + height / 2, ...(positionOnLeft ? {left: right + 8} : {right: viewportWidth - left + 8})};
        setTooltip({label, position});
    }

    return <main ref={root} className={'tw-detached-palette' + (panel ? ' tw-detached-palette--panel' : '')} data-palette-orientation={vertical ? 'vertical' : 'horizontal'}>
        <div className="tw-detached-palette__content">
            <div ref={list} className="tw-detached-palette__categories" role="group"
                aria-label={ja ? 'ブロックのカテゴリ' : 'Block categories'} onScroll={() => setTooltip(null)}>
                {categories.map(({id, label, color, image}) => {
                    const artwork = categoryIcons[id];
                    const backgroundImage = image || (artwork ? `url("${artwork}")` : undefined);
                    // Each category sits in a row of its own, which a group hides while it holds the category.
                    return <span key={id} className="tw-detached-palette__category"><button type="button" data-category-id={id}
                        aria-label={label} aria-pressed={Boolean(pressed(id))}
                        onMouseEnter={event => showLabel(event.currentTarget, label)}
                        onMouseLeave={() => setTooltip(null)}
                        onFocus={event => showLabel(event.currentTarget, label)}
                        onBlur={() => setTooltip(null)}
                        onKeyDown={event => { if (event.key === 'Escape') setTooltip(null); }}
                        onClick={() => {
                            setCategory(id);
                            setTooltip(null);
                        }}>
                        <span aria-hidden="true" className="tw-detached-palette__category-icon" style={{backgroundColor: color, backgroundImage}}>
                            {!backgroundImage && <LayoutIcon path="M2 4h5V2h3v2h4v8H2z" />}
                        </span>
                    </button></span>;
                })}
            </div>
            <div ref={blockList} className="tw-detached-palette__blocks" role="group" aria-label={selected?.label}>
                {items.map((item, index) => item.insert ? <button key={index} type="button" data-item={index} aria-label={item.label}
                    title={item.label} disabled={item.disabled} draggable={Boolean(item.preview && !item.disabled && !sameDocument)}
                    onDragStart={event => startDrag(item, event.dataTransfer)} onDragEnd={endDrag}
                    onClick={() => item.insert()}>
                    {item.preview ? <BlockPreview svg={item.preview} scale={panel ? panelScale : 1} /> : item.label}
                </button> : <span key={index}>{item.label}</span>)}
            </div>
        </div>
        {tooltip && <div className="tw-detached-palette__tooltip" role="tooltip" style={tooltip.position}>{tooltip.label}</div>}
        {close && <IconMenuButton className="tw-detached-palette__layout-menu" label={ja ? 'ブロックパレットのレイアウト' : 'Block palette layout'}
            icon={<LayoutIcon path={vertical ? verticalLayoutIconPath : horizontalLayoutIconPath} />} items={[
                {id: 'horizontal', label: ja ? '横並びにする' : 'Arrange horizontally', checked: !vertical,
                    icon: <LayoutIcon path={horizontalLayoutIconPath} />, onSelect: () => setVertical(false)},
                {id: 'vertical', label: ja ? '縦並びにする' : 'Arrange vertically', checked: vertical,
                    icon: <LayoutIcon path={verticalLayoutIconPath} />, onSelect: () => setVertical(true)},
                {id: 'dock', label: ja ? 'このパネルを別画面から元に戻す' : 'Return this panel to the editor',
                    icon: <LayoutIcon path="M9 3h4v10H3V9m0-6 6 6M5 9h4V5" />, onSelect: close}
            ]} />}
    </main>;
}
