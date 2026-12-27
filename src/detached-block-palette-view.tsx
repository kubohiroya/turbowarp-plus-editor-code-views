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
export const panelScale = 0.75;

/** Start a drag of the code's own from a pressed preview. A touch along the scrolling direction scrolls the list. */
function attachBlockDrag(list: HTMLElement, itemOf: (button: Element) => PaletteItem | undefined, scrollsAcross: () => boolean,
    scale: () => number) {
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
        press = {down: event, item, x, y, grab: {x: (x - left) / scale(), y: (y - top) / scale()}};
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
    /** The size of the blocks in a panel. */
    scale?: number;
    /** Keeps the size of the window of a layout's item, and whether it stays open. */
    onSize?(key: string, size: {width: number; height: number}): void;
    onPin?(key: string, pinned: boolean): void;
    close?(): void;
    startDrag(item: PaletteItem, data: DataTransfer): void;
    endDrag(): void;
};

export default function Palette({source, locale, categoryIcons, panel = false, scale = panelScale, onSize, onPin, close, startDrag, endDrag}: PaletteProps) {
    const ja = /^ja(?:-|$)/i.test(locale);
    const [vertical, setVertical] = React.useState(false);
    const [categoryId, setCategory] = React.useState('');
    const [revision, refresh] = React.useReducer(value => value + 1, 0);
    // The blocks of each group shown: in a panel, of the one chosen and of those kept open, each in a window of its own.
    const [shown, setShown] = React.useState<{id: string; items: PaletteItem[]}[]>([]);
    const [tooltip, setTooltip] = React.useState<{label: string; position: React.CSSProperties} | null>(null);
    const categories = source.categories();
    const selected = categories.find(category => category.id === categoryId) ?? (panel ? undefined : categories[0]);
    const selectedId = selected?.id;
    React.useLayoutEffect(() => source.subscribe(refresh), [source]);

    const root = React.useRef<HTMLElement>(null);
    const blockList = React.useRef<HTMLDivElement>(null);
    const shownScale = React.useRef(scale);
    shownScale.current = scale;
    const shownItems = React.useRef(shown);
    shownItems.current = shown;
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
        return attachBlockDrag(blocks, button => shownItems.current
            .find(({id}) => id === button.closest('[data-category-window]')?.getAttribute('data-category-window'))
            ?.items[Number(button.getAttribute('data-item'))],
            () => layout.current, () => shownScale.current);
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
    const applied = panel ? source.mirror?.applied() : undefined;
    const isKept = (id: string) => Boolean(applied?.pinned.has(id) && !applied.folders.has(id)) &&
        !(grouping?.groups.members.has(id) && !grouping.groups.withOwnContents.has(id));
    const parents = new Map([...grouping?.groups.members ?? []].flatMap(([group, members]) => members.map(id => [id, group] as const)));
    // A group in a folder that is closed is not in the palette.
    const inPalette = (id: string): boolean => {
        const parent = parents.get(id);
        return parent === undefined || Boolean(grouping?.order.isPinned(parent)) && inPalette(parent);
    };
    const wanted = categories.map(({id}) => id).filter(id => id === selectedId || isKept(id) && inPalette(id));
    const wantedKey = wanted.join('\n');
    React.useLayoutEffect(() => {
        setShown(wanted.map(id => ({id, items: source.read(id)})));
    }, [source, wantedKey, revision]);

    function showLabel(button: HTMLButtonElement, label: string) {
        const {left, right, top, bottom, height} = button.getBoundingClientRect();
        const viewportWidth = button.ownerDocument.documentElement.clientWidth;
        const positionOnLeft = left < viewportWidth / 2;
        const position = vertical
            ? {top: bottom + 8, ...(positionOnLeft ? {left} : {right: viewportWidth - right})}
            : {top: top + height / 2, ...(positionOnLeft ? {left: right + 8} : {right: viewportWidth - left + 8})};
        setTooltip({label, position});
    }

    const pressedSize = React.useRef<{width: number; height: number}>();
    /** The list's own heading is left out where the window has it. */
    const blocksOf = (items: readonly PaletteItem[], heading?: string) => items.map((item, index) =>
        index === 0 && !item.insert && item.label === heading ? null : item.insert ?
        <button key={index} type="button" data-item={index} aria-label={item.label}
            title={item.label} disabled={item.disabled} draggable={Boolean(item.preview && !item.disabled && !sameDocument)}
            onDragStart={event => startDrag(item, event.dataTransfer)} onDragEnd={endDrag}
            onClick={() => item.insert()}>
            {item.preview ? <BlockPreview svg={item.preview} scale={panel ? scale : 1} /> : item.label}
        </button> : <span key={index}>{item.label}</span>);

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
                            // In a panel, its window closes on another press, unless it is kept open.
                            setCategory(current => panel && current === id ? '' : id);
                            setTooltip(null);
                        }}>
                        <span aria-hidden="true" className="tw-detached-palette__category-icon" style={{backgroundColor: color, backgroundImage}}>
                            {!backgroundImage && <LayoutIcon path="M2 4h5V2h3v2h4v8H2z" />}
                        </span>
                    </button></span>;
                })}
            </div>
            <div ref={blockList} className={panel ? 'tw-detached-palette__windows' : 'tw-detached-palette__blocks'} role="group"
                aria-label={panel ? undefined : selected?.label} data-category-window={panel ? undefined : selectedId}>
                {panel ? shown.map(({id, items}) => {
                    const label = categories.find(category => category.id === id)?.label ?? id;
                    const key = applied?.placed?.get(id);
                    const size = applied?.sizes.get(id);
                    const kept = isKept(id);
                    const pin = kept ? ja ? 'この小窓を閉じられるようにする' : 'Let this window close' :
                        ja ? 'この小窓を開いたままにする' : 'Keep this window open';
                    return <section key={id} className="tw-detached-palette__window" aria-label={label} data-category-window={id}
                        style={{inlineSize: size?.width, blockSize: size?.height}}
                        onPointerDown={event => {
                            const {offsetWidth, offsetHeight} = event.currentTarget;
                            pressedSize.current = {width: offsetWidth, height: offsetHeight};
                        }}
                        onPointerUp={event => {
                            // Its corner is the browser's own, which only changes the element.
                            const {offsetWidth: width, offsetHeight: height} = event.currentTarget;
                            const before = pressedSize.current;
                            if (key !== undefined && before && (before.width !== width || before.height !== height)) onSize?.(key, {width, height});
                        }}>
                        <header><span>{label}</span>{onPin && key !== undefined && <button type="button" className="tw-palette-window-pin"
                            aria-pressed={kept} aria-label={pin} title={pin} onClick={() => {
                                if (kept && categoryId === id) setCategory('');
                                onPin(key, !kept);
                            }} />}</header>
                        <div className="tw-detached-palette__blocks">{blocksOf(items, label)}</div>
                    </section>;
                }) : blocksOf(shown[0]?.items ?? [])}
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
