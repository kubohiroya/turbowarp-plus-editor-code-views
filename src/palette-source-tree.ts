// SPDX-License-Identifier: MPL-2.0
/** The block groups that a palette can use, as a hierarchy: kinds of extensions, groups, and the groups inside those. */
import type {PaletteSourceGroup} from './block-palette-editor.tsx';

/** A kind of extension, such as those for data, with the IDs of its extensions. */
export interface PaletteExtensionCategory {
    id: string;
    name: string;
    extensions: readonly string[];
}

export interface PaletteSourceNode {
    id: string;
    name: string;
    /** The block group, or nothing for a folder that only sorts them. */
    group?: PaletteSourceGroup;
    children: PaletteSourceNode[];
}

export const paletteSourceModes = ['flat', 'folders', 'tree', 'columns'] as const;
export type PaletteSourceMode = typeof paletteSourceModes[number];
export const paletteSourceSorts = ['palette', 'name', 'kind', 'used'] as const;
export type PaletteSourceSort = typeof paletteSourceSorts[number];

/** How the available groups are shown. */
export interface PaletteSourceView {
    mode: PaletteSourceMode;
    sort: PaletteSourceSort;
}

/** The folders at the top, in the order of `categories`, each with its groups in the order given. */
export function paletteSourceTree(groups: readonly PaletteSourceGroup[], categories: readonly PaletteExtensionCategory[],
    names: {standard: string; others: string}): PaletteSourceNode[] {
    const nodes = new Map<string, PaletteSourceNode>(groups.map(group =>
        [group.id, {id: group.id, name: group.name, group, children: []}]));
    const folders: PaletteSourceNode[] = [
        {id: 'category:', name: names.standard, children: []},
        ...categories.map(({id, name}) => ({id: `category:${id}`, name, children: []})),
        {id: 'others:', name: names.others, children: []}
    ];
    const folderOf = new Map(categories.flatMap(({extensions}, index) => extensions.map(id => [id, folders[index + 1]] as const)));
    for (const group of groups) {
        const parent = group.parent !== undefined && group.parent !== group.id ? nodes.get(group.parent) : undefined;
        const place = parent ?? (group.extensionId === undefined ? folders[0] : folderOf.get(group.extensionId) ?? folders.at(-1)!);
        place.children.push(nodes.get(group.id)!);
    }
    return folders.filter(folder => folder.children.length);
}

/** The nodes that an ID path leads through, as far as they still exist. */
export function followPath(tree: readonly PaletteSourceNode[], path: readonly string[]): PaletteSourceNode[] {
    const found: PaletteSourceNode[] = [];
    let level = tree;
    for (const id of path) {
        const node = level.find(item => item.id === id);
        if (!node) break;
        found.push(node);
        level = node.children;
    }
    return found;
}

/** The groups whose name, extension, kind or blocks have every word of the query, sorted. */
export function listSourceGroups(groups: readonly PaletteSourceGroup[], tree: readonly PaletteSourceNode[],
    {query, sort, used, locale}: {query: string; sort: PaletteSourceSort; used(id: string): number; locale?: string}) {
    const kind = new Map<string, number>();
    const visit = (nodes: readonly PaletteSourceNode[], index: number) => {
        for (const {id, children} of nodes) {
            kind.set(id, index);
            visit(children, index);
        }
    };
    tree.forEach(({children}, index) => visit(children, index));
    const plain = (text: string) => text.normalize('NFKC').toLowerCase();
    const words = plain(query).split(/\s+/).filter(Boolean);
    const found = groups.filter(group => {
        if (!words.length) return true;
        const text = plain([group.name, group.extensionName ?? '', tree[kind.get(group.id) ?? -1]?.name ?? '', ...group.blocks].join('\n'));
        return words.every(word => text.includes(word));
    });
    const by: Record<PaletteSourceSort, (a: PaletteSourceGroup, b: PaletteSourceGroup) => number> = {
        palette: () => 0,
        name: (a, b) => a.name.localeCompare(b.name, locale),
        kind: (a, b) => (kind.get(a.id) ?? 0) - (kind.get(b.id) ?? 0),
        used: (a, b) => used(b.id) - used(a.id)
    };
    return found.sort(by[sort]);
}
