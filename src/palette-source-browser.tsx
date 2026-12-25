// SPDX-License-Identifier: MPL-2.0
/** The available block groups as folders, as a tree, or as the columns of a class browser. */
import React from 'react';
import {followPath} from './palette-source-tree.ts';
import type {PaletteSourceNode} from './palette-source-tree.ts';

type TileProps = React.HTMLAttributes<HTMLElement> & {[name: `data-${string}`]: string | undefined};

interface SourceBrowserProps {
    mode: 'folders' | 'tree' | 'columns';
    tree: readonly PaletteSourceNode[];
    text: {all: string; open(name: string): string; blocks: string; choose: string};
    /** Draws a block group, which is dragged, added and explained the same way in every view. */
    tile(node: PaletteSourceNode, props?: TileProps): React.ReactNode;
    describe(node: PaletteSourceNode): string;
    color(node: PaletteSourceNode): string;
}

const FolderIcon = () => <svg className="tw-bpe-kind-icon" viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
    <path d="M2 5.5a1.5 1.5 0 0 1 1.5-1.5h4l1.8 2h7.2A1.5 1.5 0 0 1 18 7.5v7a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 2 14.5z"
        fill="currentColor" /></svg>;

const countOf = (node: PaletteSourceNode): number =>
    node.children.reduce((sum, child) => sum + 1 + countOf(child), 0);

export function SourceBrowser({mode, tree, text, tile, describe, color}: SourceBrowserProps) {
    // The folder that is open and the column that is chosen are the same place, so another view starts there.
    const [path, setPath] = React.useState<readonly string[]>([]);
    const [closed, setClosed] = React.useState<ReadonlySet<string>>(new Set());
    const root = React.useRef<HTMLDivElement>(null);
    const trail = followPath(tree, path);

    // The newest column comes into sight.
    React.useLayoutEffect(() => {
        if (mode === 'columns' && root.current) root.current.scrollLeft = root.current.scrollWidth;
    }, [mode, trail.length]);

    /** Moves the focus among the rows with the arrow keys. */
    const rows = (event: React.KeyboardEvent<HTMLElement>, within: string) => {
        const step = {ArrowDown: 1, ArrowUp: -1}[event.key];
        const list = (event.target as Element).closest(within);
        if (!step || !list) return;
        const all = Array.from(list.querySelectorAll<HTMLElement>('[data-row]'));
        const next = all[all.indexOf((event.target as Element).closest<HTMLElement>('[data-row]')!) + step];
        if (!next) return;
        event.preventDefault();
        next.focus();
    };
    const folder = (node: PaletteSourceNode, props: React.ButtonHTMLAttributes<HTMLButtonElement> & TileProps) =>
        <button type="button" className="tw-bpe-kind" data-kind-id={node.id} {...props}>
            <FolderIcon /><span className="tw-bpe-tile-label">{node.name}</span>
            <span className="tw-bpe-kind-count">{countOf(node)}</span>
        </button>;

    if (mode === 'folders') {
        const inside = trail.filter(node => node.children.length);
        const here = inside.at(-1)?.children ?? tree;
        return <div ref={root} className="tw-bpe-source-folders">
            <nav className="tw-bpe-crumbs">
                {[undefined, ...inside].map((node, index) => <React.Fragment key={node?.id ?? ''}>
                    {node && <span aria-hidden="true">›</span>}
                    <button type="button" aria-current={index === inside.length ? 'location' : undefined}
                        onClick={() => setPath(inside.slice(0, index).map(({id}) => id))}>{node?.name ?? text.all}</button>
                </React.Fragment>)}
            </nav>
            <div className="tw-bpe-grid tw-bpe-source-grid" role="list">
                {here.map(node => {
                    const enter = () => setPath([...inside.map(({id}) => id), node.id]);
                    if (!node.group) return <span key={node.id} role="listitem">{folder(node, {onClick: enter})}</span>;
                    return <span key={node.id} role="listitem" className="tw-bpe-source-entry">{tile(node, {role: 'group'})}
                        {node.children.length > 0 && <button type="button" className="tw-bpe-enter" title={text.open(node.name)}
                            aria-label={text.open(node.name)} onClick={enter}>›</button>}</span>;
                })}
            </div>
        </div>;
    }

    if (mode === 'tree') {
        const toggle = (id: string, open?: boolean) => setClosed(current => {
            const next = new Set(current);
            if (open ?? next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
        const branch = (nodes: readonly PaletteSourceNode[], depth: number): React.ReactNode => nodes.map(node => {
            const parent = node.children.length > 0;
            const open = parent && !closed.has(node.id);
            const row = {
                role: 'treeitem', 'data-row': '', 'aria-expanded': parent ? open : undefined, 'aria-level': depth + 1
            };
            return <React.Fragment key={node.id}>
                <div className="tw-bpe-tree-row" role="none" style={{paddingInlineStart: `${depth * 1.1}rem`}} onKeyDown={event => {
                    if (parent && (event.key === 'ArrowRight' || event.key === 'ArrowLeft')) {
                        event.preventDefault();
                        toggle(node.id, event.key === 'ArrowRight');
                    }
                }}>
                    <span className="tw-bpe-twist" aria-hidden="true" onClick={() => parent && toggle(node.id)}>
                        {parent ? open ? '▼' : '▶' : ''}</span>
                    {node.group ? tile(node, row) : folder(node, {...row, onClick: () => toggle(node.id)})}
                </div>
                {open && branch(node.children, depth + 1)}
            </React.Fragment>;
        });
        return <div ref={root} className="tw-bpe-source-tree" role="tree" onKeyDown={event => rows(event, '[role=tree]')}>{branch(tree, 0)}</div>;
    }

    const columns = [tree, ...trail.map(node => node.children).filter(children => children.length)];
    const last = trail.at(-1);
    const move = (event: React.KeyboardEvent<HTMLElement>) => {
        rows(event, '.tw-bpe-column');
        const step = {ArrowRight: 1, ArrowLeft: -1}[event.key];
        const column = (event.target as Element).closest('.tw-bpe-column');
        const next = step === 1 ? column?.nextElementSibling : step && column?.previousElementSibling;
        const row = next && (next.querySelector<HTMLElement>('[data-row][data-chosen]') ?? next.querySelector<HTMLElement>('[data-row]'));
        if (!row) return;
        event.preventDefault();
        row.focus();
    };
    return <div ref={root} className="tw-bpe-source-columns" onKeyDown={move}>
        {columns.map((nodes, depth) => <div key={depth} className="tw-bpe-column" role="listbox">
            {nodes.map(node => {
                const chosen = trail[depth] === node;
                const choose = () => setPath([...trail.slice(0, depth).map(({id}) => id), node.id]);
                const row: TileProps = {role: 'option', 'data-row': '', 'data-chosen': chosen ? '' : undefined, 'aria-selected': chosen,
                    onClick: choose, onFocus: choose};
                return <div key={node.id} className="tw-bpe-column-row" role="none">
                    {node.group ? tile(node, row) : folder(node, row)}
                    {(node.children.length > 0 || node.group) && <span className="tw-bpe-column-more" aria-hidden="true">›</span>}
                </div>;
            })}
        </div>)}
        {last?.group ? <div className="tw-bpe-column tw-bpe-column-blocks" role="group" aria-label={text.blocks}>
            <p>{describe(last)}</p>
            <ul>{last.group.blocks.map((block, index) => <li key={index} style={{background: color(last)}}>{block}</li>)}</ul>
        </div> : <div className="tw-bpe-column tw-bpe-column-blocks"><p>{text.choose}</p></div>}
    </div>;
}
