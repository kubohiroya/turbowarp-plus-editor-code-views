/**
 * Block palette layouts: arrangements of the palette's block groups that the person makes in the block palette
 * editor, several per project, one shown at a time.
 *
 * A layout is a row of items: references to block groups, folders that hold references and other folders, and
 * separators. Each group
 * reference and folder is either always open (its members shown in the palette that shows it, as a pinned group) or
 * opened on demand (its members in a child palette that opens from its icon). A group may be referenced more than
 * once across layouts, and the palette draws the first reference of the shown layout.
 *
 * The layouts are kept with the rest of the palette settings, in the editor's screen state.
 */
import type {PaletteOrder} from './palette-category-visibility.ts';

/** How an item shows its members: always open in place, or in a child palette that opens and closes by itself. */
export type PaletteLayoutMode = 'open' | 'auto';

export interface PaletteLayoutGroup {
    kind: 'group';
    /** Unique within the layout. */
    key: string;
    /** The block group's category ID. */
    ref: string;
    /** A name to show in place of the group's own. */
    label?: string;
    mode: PaletteLayoutMode;
}

export interface PaletteLayoutFolder {
    kind: 'folder';
    key: string;
    label: string;
    mode: PaletteLayoutMode;
    /** The references and folders in it, which open from it as its child palette does. */
    items: PaletteLayoutMember[];
}

/** What a folder holds: group references and other folders. */
export type PaletteLayoutMember = PaletteLayoutGroup | PaletteLayoutFolder;

/** How deep folders may go: a folder in a folder in a folder, and so on. */
export const maxFolderDepth = 8;

export interface PaletteLayoutSeparator {
    kind: 'separator';
    key: string;
}

export type PaletteLayoutItem = PaletteLayoutGroup | PaletteLayoutFolder | PaletteLayoutSeparator;

/**
 * The size the drop-down window of a group or folder was given in the editor's preview by dragging its bottom-right
 * corner, in CSS pixels. Whether the window is pinned open is the item's mode: `open` is pinned.
 */
export interface PaletteWindowState {
    width?: number;
    height?: number;
}

/** The smallest and largest a window may be made. */
export const paletteWindowSize = {min: 60, max: 1200};

export interface PaletteLayout {
    id: string;
    name: string;
    items: PaletteLayoutItem[];
    /** The drop-down windows' states, by the key of the item each opens from; the default layout's keys are `default:<group>`. */
    windows?: Record<string, PaletteWindowState>;
    /**
     * Presets are read-only. Their contents are derived from the available groups.
     */
    builtin?: boolean;
    /** Derived from the display catalog, never part of the project. */
    extensionIds?: readonly string[];
}

/** The ID of the default layout. */
export const defaultLayoutId = 'default';

/** The block groups in the order the editor's source panel was arranged into; groups not arranged keep their order. */
export function orderSourceGroups<T extends string | {id: string}>(groups: readonly T[], sourceOrder: readonly string[] = []): T[] {
    const idOf = (group: T) => typeof group === 'string' ? group : group.id;
    const rank = (group: T, index: number) => {
        const at = sourceOrder.indexOf(idOf(group));
        return at < 0 ? sourceOrder.length + index : at;
    };
    return groups.map((group, index) => ({group, rank: rank(group, index)})).sort((a, b) => a.rank - b.rank)
        .map(entry => entry.group);
}

/** The standard groups, by the palette's category IDs. `lists` is Plus's own split of `variables`. */
export const standardGroups = ['motion', 'looks', 'sound', 'events', 'control', 'sensing', 'operators', 'variables', 'lists',
    'myBlocks'] as const;

const presets = {
    default: ['Standard', '標準'],
    'plus-standard': ['Plus Standard', 'Plus標準'],
    'plus-variables': ['Plus Variables', 'Plus変数'],
    'plus-editor': ['Plus Editor', 'Plusエディタ'],
    extensions: ['Extensions', '機能拡張']
};
export const variableExtensions = ['lmsTempVars2', 'kubohiroyanameddata', 'kubohiroyanamedvalues', 'kubohiroyanamedfunctions'];
const standard = new Set<string>(standardGroups);

/** Refresh localized preset names and preserve custom palettes and per-preset window sizes. */
export function withDefaultLayout(saved: SavedPaletteLayouts | undefined, name: string, plus = false): SavedPaletteLayouts {
    const layouts = saved?.layouts ?? [];
    const builtins = Object.entries(presets).map(([id, names]) => ({
        ...layouts.find(layout => layout.builtin && layout.id === id),
        id, name: names[name === '標準' ? 1 : 0], items: [], builtin: true
    }));
    // Older projects have a single preset. Once migrated, retain the user's tab order.
    const complete = builtins.every(preset => layouts.some(layout => layout.builtin && layout.id === preset.id));
    const next = {...saved, layouts: complete ?
        layouts.map(layout => layout.builtin ? builtins.find(preset => preset.id === layout.id) ?? layout : layout) :
        [...builtins, ...layouts.filter(layout => !layout.builtin)]};
    if (!next.layouts.some(layout => layout.id === next.active)) next.active = plus ? 'plus-standard' : defaultLayoutId;
    return next;
}

/** Derive presets each time the target or its available extension groups change. */
export function materializePaletteLayout(layout: PaletteLayout, groups: readonly string[], sourceOrder?: readonly string[]):
    PaletteLayout {
    if (!layout.builtin) return layout;
    const ordered = orderSourceGroups(groups, sourceOrder);
    const preset = layout.extensionIds ?? (layout.id === 'plus-variables' ? variableExtensions : undefined);
    const refs = preset ?
        preset.flatMap(id => groups.filter(ref => ref.split('/')[0] === id)) :
        ordered.filter(ref => {
            switch (layout.id) {
            case 'extensions': return !standard.has(ref);
            case 'plus-editor': return ref === 'plusstage';
            case 'plus-standard': return standard.has(ref) && ref !== 'variables' && ref !== 'lists';
            default: return standard.has(ref);
            }
        });
    return {...layout, items: refs.map(ref => ({kind: 'group', key: `${layout.id}:${ref}`, ref, mode: 'auto'}))};
}

/** A copy of a layout under a new ID and name, every item with a new key, that can be edited and removed. */
export function duplicatePaletteLayout(layout: PaletteLayout, name: string): PaletteLayout {
    const keys = new Map<string, string>();
    const fresh = (key: string) => {
        const next = newLayoutKey();
        keys.set(key, next);
        return next;
    };
    const rekey = <T extends PaletteLayoutItem>(item: T): T => item.kind === 'folder' ?
        {...item, key: fresh(item.key), items: item.items.map(rekey)} : {...item, key: fresh(item.key)};
    const copy: PaletteLayout = {id: newLayoutKey('l'), name, items: structuredClone(layout.items).map(rekey)};
    const windows = Object.entries(layout.windows ?? {}).filter(([key]) => keys.has(key))
        .map(([key, state]) => [keys.get(key)!, {...state}] as const);
    if (windows.length) copy.windows = Object.fromEntries(windows);
    return copy;
}

/** The layouts of a project, the one the palette shows, and the order of the editor's source panel. */
export interface SavedPaletteLayouts {
    layouts: PaletteLayout[];
    active?: string;
    sourceOrder?: string[];
}

/**
 * Where an item is: at `index` of the layout, or, with `children`, at `children[0]` of the folder there, then at
 * `children[1]` of the folder at that place, and so on.
 */
export interface PaletteLayoutPath {
    index: number;
    children?: number[];
}

/** The groups and folders of a layout, depth first, each with the folders it is in, outermost first. */
export function* layoutMembers(items: readonly PaletteLayoutItem[], folders: PaletteLayoutFolder[] = []):
    Generator<{item: PaletteLayoutMember; folders: PaletteLayoutFolder[]}> {
    for (const item of items) {
        if (item.kind === 'separator') continue;
        yield {item, folders};
        if (item.kind === 'folder') yield* layoutMembers(item.items, [...folders, item]);
    }
}

/** The prefix of the category ID a folder is drawn with in the palette. */
export const layoutFolderPrefix = 'tw-layout-folder-';
export const folderCategoryId = (folder: Pick<PaletteLayoutFolder, 'key'>) => `${layoutFolderPrefix}${folder.key}`;

let counter = 0;
/** A key no other item of this session has. */
export const newLayoutKey = (prefix = 'i') =>
    `${prefix}${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown) => typeof value === 'string' ? value : undefined;
const mode = (value: unknown): PaletteLayoutMode => value === 'open' ? 'open' : 'auto';

function parseGroup(value: unknown, keys: Set<string>): PaletteLayoutGroup | undefined {
    if (!isRecord(value) || value.kind !== 'group' || !text(value.ref)) return undefined;
    const key = uniqueKey(text(value.key), keys);
    const group: PaletteLayoutGroup = {kind: 'group', key, ref: value.ref as string, mode: mode(value.mode)};
    if (text(value.label)) group.label = value.label as string;
    return group;
}
function uniqueKey(key: string | undefined, keys: Set<string>) {
    let result = key && !keys.has(key) ? key : newLayoutKey();
    while (keys.has(result)) result = newLayoutKey();
    keys.add(result);
    return result;
}
function parseFolder(value: Record<string, unknown>, keys: Set<string>, depth: number): PaletteLayoutFolder {
    const items = Array.isArray(value.items) ? value.items.map(item => parseMember(item, keys, depth + 1))
        .filter((item): item is PaletteLayoutMember => !!item) : [];
    return {kind: 'folder', key: uniqueKey(text(value.key), keys), label: text(value.label) ?? '', mode: mode(value.mode), items};
}
/** A folder's member; folders deeper than {@link maxFolderDepth} are left out. */
function parseMember(value: unknown, keys: Set<string>, depth: number): PaletteLayoutMember | undefined {
    if (isRecord(value) && value.kind === 'folder') return depth <= maxFolderDepth ? parseFolder(value, keys, depth) : undefined;
    return parseGroup(value, keys);
}
function parseItem(value: unknown, keys: Set<string>): PaletteLayoutItem | undefined {
    if (!isRecord(value)) return undefined;
    if (value.kind === 'separator') return {kind: 'separator', key: uniqueKey(text(value.key), keys)};
    if (value.kind === 'folder') return parseFolder(value, keys, 1);
    return parseGroup(value, keys);
}

const windowLength = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ?
    Math.round(Math.min(paletteWindowSize.max, Math.max(paletteWindowSize.min, value))) : undefined;

/** A window state with only what is set, or nothing when nothing is. */
function cleanWindow(value: unknown): PaletteWindowState | undefined {
    if (!isRecord(value)) return undefined;
    const state: PaletteWindowState = {};
    const width = windowLength(value.width);
    const height = windowLength(value.height);
    if (width !== undefined) state.width = width;
    if (height !== undefined) state.height = height;
    return Object.keys(state).length ? state : undefined;
}

/** The layout with the window of an item changed; what `change` sets to `undefined` is cleared. */
export function setLayoutWindow(layout: PaletteLayout, key: string, change: Partial<Record<keyof PaletteWindowState, unknown>>):
    PaletteLayout {
    const windows = {...layout.windows};
    const state = cleanWindow({...windows[key], ...change});
    if (state) windows[key] = state;
    else delete windows[key];
    const next: PaletteLayout = {...layout, windows};
    if (!Object.keys(windows).length) delete next.windows;
    return next;
}

/** Takes saved layouts, leaving out what is not well formed. A value that is not saved layouts gives none. */
export function parsePaletteLayouts(value: unknown): SavedPaletteLayouts | undefined {
    if (!isRecord(value) || !Array.isArray(value.layouts)) return undefined;
    const ids = new Set<string>();
    const layouts: PaletteLayout[] = [];
    for (const entry of value.layouts) {
        if (!isRecord(entry)) continue;
        const id = uniqueKey(text(entry.id), ids);
        const keys = new Set<string>();
        const items = Array.isArray(entry.items) ? entry.items.map(item => parseItem(item, keys))
            .filter((item): item is PaletteLayoutItem => !!item) : [];
        const layout: PaletteLayout = {id, name: text(entry.name) ?? '', items};
        if (entry.builtin === true && Object.hasOwn(presets, id)) layout.builtin = true;
        if (isRecord(entry.windows)) {
            const windows = Object.entries(entry.windows).flatMap(([key, state]) => {
                const clean = cleanWindow(state);
                return clean ? [[key, clean] as const] : [];
            });
            if (windows.length) layout.windows = Object.fromEntries(windows);
        }
        layouts.push(layout);
    }
    const saved: SavedPaletteLayouts = {layouts};
    const active = text(value.active);
    if (active && ids.has(active)) saved.active = active;
    if (Array.isArray(value.sourceOrder) && value.sourceOrder.every(item => typeof item === 'string')) {
        saved.sourceOrder = [...value.sourceOrder as string[]];
    }
    return saved;
}

/**
 * The layout the palette shows, or nothing when none is chosen or the chosen one is empty. The default layout is
 * given with its items when the block groups on offer are given, and is left out otherwise.
 */
export function activePaletteLayout(saved: SavedPaletteLayouts | undefined, groups?: readonly string[]): PaletteLayout | undefined {
    const chosen = saved?.layouts.find(item => item.id === saved.active);
    if (chosen?.builtin && !groups) return undefined;
    const layout = chosen && materializePaletteLayout(chosen, groups ?? [], saved?.sourceOrder);
    return layout && (layout.builtin || layout.items.some(item => item.kind !== 'separator')) ? layout : undefined;
}

/** How many times each block group is referenced in the layout, folders included. */
export function layoutUsage(layout: PaletteLayout | undefined): Map<string, number> {
    const counts = new Map<string, number>();
    for (const {item} of layoutMembers(layout?.items ?? [])) {
        if (item.kind === 'group') counts.set(item.ref, (counts.get(item.ref) ?? 0) + 1);
    }
    return counts;
}

/** Whether the layout references the block group, directly or in a folder. */
export const layoutReferences = (layout: PaletteLayout, ref: string) => layoutUsage(layout).has(ref);

/* Edits. Each returns a new layout and leaves the one given as it was. */

const clone = (layout: PaletteLayout): PaletteLayout => structuredClone(layout);

export function itemAt(layout: PaletteLayout, path: PaletteLayoutPath): PaletteLayoutItem | undefined {
    let item: PaletteLayoutItem | undefined = layout.items[path.index];
    for (const child of path.children ?? []) item = item?.kind === 'folder' ? item.items[child] : undefined;
    return item;
}

/** The list an item is in, the folder that list belongs to (none at the top level), and where in it the item is. */
function placeOf(layout: PaletteLayout, path: PaletteLayoutPath):
    {list: PaletteLayoutItem[]; folder?: PaletteLayoutFolder; position: number} | undefined {
    const children = path.children ?? [];
    if (!children.length) return {list: layout.items, position: path.index};
    const folder = itemAt(layout, {index: path.index, children: children.slice(0, -1)});
    return folder?.kind === 'folder' ? {list: folder.items, folder, position: children.at(-1)!} : undefined;
}

/** The folders an item is in, outermost first. */
export function foldersOf(layout: PaletteLayout, key: string): PaletteLayoutFolder[] | undefined {
    for (const {item, folders} of layoutMembers(layout.items)) if (item.key === key) return folders;
    return layout.items.some(item => item.key === key) ? [] : undefined;
}

/** Adds an item at the end of the layout. */
export function appendLayoutItem(layout: PaletteLayout, item: PaletteLayoutItem): PaletteLayout {
    const next = clone(layout);
    next.items.push(item);
    return next;
}

/** Removes an item; a folder goes with what is in it. */
export function removeLayoutItem(layout: PaletteLayout, path: PaletteLayoutPath): PaletteLayout {
    const next = clone(layout);
    const place = placeOf(next, path);
    if (place && place.position < place.list.length) place.list.splice(place.position, 1);
    return next;
}

/** Changes the label or mode of an item. An empty label returns a group to its own name. */
export function updateLayoutItem(layout: PaletteLayout, path: PaletteLayoutPath,
    change: {label?: string; mode?: PaletteLayoutMode}): PaletteLayout {
    const next = clone(layout);
    const item = itemAt(next, path);
    if (!item || item.kind === 'separator') return layout;
    if (change.mode) item.mode = change.mode;
    if (change.label !== undefined) {
        if (item.kind === 'folder') item.label = change.label;
        else if (change.label.trim()) item.label = change.label;
        else delete item.label;
    }
    return next;
}

/**
 * Where a dragged item lands, by the keys of the items around it: before an item (at the top level or in a folder),
 * into a folder, or at the end of the layout or of a folder.
 */
export type PaletteLayoutDrop =
    | {before: string}
    | {into: string}
    | {end: true; folder?: string};

/** The path of the item with the key, or nothing when the layout has none. */
export function pathOfKey(layout: PaletteLayout, key: string): PaletteLayoutPath | undefined {
    const search = (items: readonly PaletteLayoutItem[], trail: number[]): number[] | undefined => {
        for (let index = 0; index < items.length; index++) {
            const item = items[index];
            if (item.key === key) return [...trail, index];
            if (item.kind === 'folder') {
                const found = search(item.items, [...trail, index]);
                if (found) return found;
            }
        }
        return undefined;
    };
    const found = search(layout.items, []);
    if (!found) return undefined;
    return found.length > 1 ? {index: found[0], children: found.slice(1)} : {index: found[0]};
}

/** How many folders deep a folder's contents go: 1 for a folder of groups, 2 with a folder in it, and so on. */
const folderHeight = (item: PaletteLayoutItem): number => item.kind !== 'folder' ? 0 :
    1 + Math.max(0, ...item.items.map(folderHeight));

/**
 * Inserts an item where it was dropped. Group references and folders go into folders, as deep as
 * {@link maxFolderDepth} allows; a separator dropped in a folder, or a folder that would go too deep, lands before or
 * after the outermost folder there instead. A drop on an item the layout does not have adds it at the end.
 */
export function insertLayoutItem(layout: PaletteLayout, item: PaletteLayoutItem, drop: PaletteLayoutDrop): PaletteLayout {
    const next = clone(layout);
    // Whether the item may go into a list `depth` folders deep.
    const fits = (depth: number) => depth === 0 || (item.kind !== 'separator' && depth + folderHeight(item) <= maxFolderDepth);
    const putAt = (key: string, after: boolean) => {
        const path = pathOfKey(next, key);
        if (!path) {
            next.items.push(item);
            return;
        }
        // Up to the outermost list the item may go into.
        let depth = path.children?.length ?? 0;
        while (!fits(depth)) depth--;
        const at: PaletteLayoutPath = depth ? {index: path.index, children: path.children!.slice(0, depth)} : {index: path.index};
        const place = placeOf(next, at)!;
        place.list.splice(place.position + (after ? 1 : 0), 0, item);
    };
    if ('into' in drop || ('end' in drop && drop.folder !== undefined)) {
        const key = 'into' in drop ? drop.into : drop.folder!;
        const path = pathOfKey(next, key);
        const folder = path && itemAt(next, path);
        if (folder?.kind === 'folder' && fits((path!.children?.length ?? 0) + 1)) folder.items.push(item as PaletteLayoutMember);
        else if (folder) putAt(key, !('into' in drop));
        else next.items.push(item);
        return next;
    }
    if ('end' in drop) {
        next.items.push(item);
        return next;
    }
    putAt(drop.before, false);
    return next;
}

/**
 * Moves the item with the key to where it was dropped, as {@link insertLayoutItem} places it. A folder does not move
 * into itself or a folder in it.
 */
export function moveLayoutItem(layout: PaletteLayout, key: string, drop: PaletteLayoutDrop): PaletteLayout {
    const from = pathOfKey(layout, key);
    if (!from) return layout;
    const target = 'before' in drop ? drop.before : 'into' in drop ? drop.into : drop.folder;
    if (target === key) return layout;
    const item = itemAt(layout, from)!;
    if (target !== undefined && item.kind === 'folder' && foldersOf(layout, target)?.some(folder => folder.key === key)) return layout;
    return insertLayoutItem(removeLayoutItem(layout, from), item, drop);
}

/** The category an item is drawn as when each group is referenced once. */
const defaultCategoryOf = (item: PaletteLayoutItem) =>
    item.kind === 'group' ? item.ref : item.kind === 'folder' ? folderCategoryId(item) : undefined;

/** The ID of the category drawn for the `count`th reference (from 1) of a block group, or of a group nested in it. */
export const copyCategoryId = (id: string, count: number) => count > 1 ? `${id}~${count}` : id;

/** Reorders the top-level items by the order of the categories they are drawn as, keeping separators in place. */
export function reorderLayoutByCategories(layout: PaletteLayout, categoryIds: readonly string[],
    categoryOf: (item: PaletteLayoutItem) => string | undefined = defaultCategoryOf): PaletteLayout {
    const idOf = categoryOf;
    const slots = layout.items.map((item, index) => ({item, index, id: idOf(item)}));
    const movable = slots.filter(slot => slot.id !== undefined && categoryIds.includes(slot.id));
    const ordered = [...movable].sort((a, b) => categoryIds.indexOf(a.id!) - categoryIds.indexOf(b.id!));
    const next = clone(layout);
    movable.forEach((slot, position) => {
        next.items[slot.index] = structuredClone(ordered[position].item);
    });
    return next;
}

/** Reorders a folder's references and folders by the order of their categories. */
export function reorderFolderByCategories(layout: PaletteLayout, folderId: string, categoryIds: readonly string[],
    categoryOf: (item: PaletteLayoutItem) => string | undefined = defaultCategoryOf): PaletteLayout {
    const next = clone(layout);
    let folder: PaletteLayoutFolder | undefined;
    for (const {item} of layoutMembers(next.items)) {
        if (item.kind === 'folder' && folderCategoryId(item) === folderId) folder = item;
    }
    if (!folder) return layout;
    const rank = (member: PaletteLayoutMember) => {
        const index = categoryIds.indexOf(categoryOf(member) ?? '');
        return index < 0 ? categoryIds.length : index;
    };
    folder.items.sort((a, b) => rank(a) - rank(b));
    return next;
}

/* Drawing a layout in the palette. */

/** What the palette needs to draw a layout after its toolbox tree was rearranged. */
export interface AppliedPaletteLayout {
    /** The categories shown open in place: always-open groups and folders. */
    pinned: Set<string>;
    /** The categories drawn for the layout's group references and folders, by the item each stands for. */
    placed: Map<string, string>;
    /** The top-level categories that follow a separator; `null` stands for a separator at the end. */
    separatorsBefore: (string | null)[];
    /** The folders' categories. */
    folders: Set<string>;
    /** The sizes set for the categories' windows. */
    sizes: Map<string, {width?: number; height?: number}>;
}

const isCategory = (node: Node): node is Element => node.nodeType === 1 && (node as Element).tagName.toLowerCase() === 'category';

/**
 * Rearranges a toolbox tree, whose extension groups are already nested in their extensions, into the layout: its group
 * references at the top level in order, each folder as a category holding its references, and every block group the
 * layout does not reference removed. A group that holds other groups brings them along unless the layout places one
 * itself. A group referenced again is drawn again, as a copy whose categories' IDs end in `~2`, `~3` and so on.
 */
export function applyPaletteLayoutToTree(tree: Element, layout: PaletteLayout,
    {folderColor = '#8a94a6'}: {folderColor?: string} = {}): AppliedPaletteLayout {
    const doc = tree.ownerDocument;
    const byId = new Map<string, Element>();
    for (const category of Array.from(tree.getElementsByTagName('category'))) {
        const id = category.getAttribute('id');
        if (id && !byId.has(id)) byId.set(id, category);
    }
    // Groups referenced again are drawn from a copy of the tree as it was, without the nested groups the layout
    // places itself, under IDs of their own.
    const pristine = tree.cloneNode(true) as Element;
    const pristineById = new Map<string, Element>();
    for (const category of Array.from(pristine.getElementsByTagName('category'))) {
        const id = category.getAttribute('id');
        if (id && !pristineById.has(id)) pristineById.set(id, category);
    }
    const referenced = new Set([...layoutMembers(layout.items)].flatMap(({item}) => item.kind === 'group' ? [item.ref] : []));
    const uses = new Map<string, number>();
    const applied: AppliedPaletteLayout = {pinned: new Set(), placed: new Map(), separatorsBefore: [], folders: new Set(),
        sizes: new Map()};
    // An item pinned open stays open in the palette, at the size its window was given in the preview.
    const place = (id: string, item: PaletteLayoutGroup | PaletteLayoutFolder) => {
        applied.placed.set(id, item.key);
        const window = layout.windows?.[item.key];
        if (item.mode === 'open') applied.pinned.add(id);
        if (window?.width !== undefined || window?.height !== undefined) {
            applied.sizes.set(id, {width: window.width, height: window.height});
        }
    };
    const top: Element[] = [];
    let separatorPending = false;
    const take = (group: PaletteLayoutGroup): Element | undefined => {
        const original = byId.get(group.ref);
        if (!original) return undefined;
        const count = (uses.get(group.ref) ?? 0) + 1;
        uses.set(group.ref, count);
        let category = original;
        if (count === 1) original.remove();
        else {
            category = pristineById.get(group.ref)!.cloneNode(true) as Element;
            for (const nested of Array.from(category.getElementsByTagName('category'))) {
                if (referenced.has(nested.getAttribute('id') ?? '')) nested.remove();
            }
            for (const part of [category, ...Array.from(category.getElementsByTagName('category'))]) {
                const id = part.getAttribute('id');
                if (id) part.setAttribute('id', copyCategoryId(id, count));
            }
        }
        const id = category.getAttribute('id')!;
        if (group.label) category.setAttribute('name', group.label);
        place(id, group);
        return category;
    };
    const push = (category: Element) => {
        if (separatorPending) applied.separatorsBefore.push(category.getAttribute('id'));
        separatorPending = false;
        top.push(category);
    };
    // A folder is a category holding its references' and folders' categories; an empty one is left out.
    const makeFolder = (item: PaletteLayoutFolder): Element | undefined => {
        const members = item.items.map(member => member.kind === 'group' ? take(member) : makeFolder(member))
            .filter((category): category is Element => !!category);
        if (!members.length) return undefined;
        const folder = doc.createElement('category');
        const id = folderCategoryId(item);
        folder.setAttribute('id', id);
        folder.setAttribute('name', item.label || '📁');
        folder.setAttribute('colour', folderColor);
        folder.setAttribute('secondaryColour', folderColor);
        folder.append(...members);
        applied.folders.add(id);
        place(id, item);
        return folder;
    };
    for (const item of layout.items) {
        if (item.kind === 'separator') {
            if (top.length) separatorPending = true;
            continue;
        }
        if (item.kind === 'group') {
            const category = take(item);
            if (category) push(category);
            continue;
        }
        const folder = makeFolder(item);
        if (folder) push(folder);
    }
    if (separatorPending) applied.separatorsBefore.push(null);
    for (const child of Array.from(tree.childNodes)) {
        if (isCategory(child) || (child.nodeType === 1 && (child as Element).tagName.toLowerCase() === 'sep')) child.remove();
    }
    tree.append(...top);
    return applied;
}

/**
 * The palette order while a layout is shown: the layout decides the top-level order, the folders' members and which
 * groups and folders are open, and reordering or pinning in the palette edits the layout. Groups the layout does not
 * place itself, such as the groups an extension nests, keep the project's own order.
 */
export function layoutPaletteOrder(base: PaletteOrder, {layout, applied, change}: {
    layout(): PaletteLayout | undefined;
    applied(): AppliedPaletteLayout | undefined;
    change(layout: PaletteLayout): void;
}): PaletteOrder {
    const placedItem = (id: string) => {
        const current = layout();
        const key = applied()?.placed.get(id);
        const path = current && key !== undefined ? pathOfKey(current, key) : undefined;
        return path && {current: current!, path};
    };
    // The category each item was drawn as, copies included.
    const categoryOf = (item: PaletteLayoutItem) => {
        for (const [id, key] of applied()?.placed ?? []) if (key === item.key) return id;
        return undefined;
    };
    return {
        ...base,
        categories: () => layout() ? [] : base.categories(),
        setCategories(ids) {
            const current = layout();
            if (current) change(reorderLayoutByCategories(current, ids, categoryOf));
            else base.setCategories(ids);
        },
        members: groupId => applied()?.folders.has(groupId) ? undefined : base.members(groupId),
        setMembers(groupId, ids) {
            const current = layout();
            if (current && applied()?.folders.has(groupId)) change(reorderFolderByCategories(current, groupId, ids, categoryOf));
            else base.setMembers(groupId, ids);
        },
        isPinned: groupId => applied()?.placed.has(groupId) ? applied()!.pinned.has(groupId) : base.isPinned(groupId),
        setPinned(groupId, pinned) {
            const found = placedItem(groupId);
            if (found) change(updateLayoutItem(found.current, found.path, {mode: pinned ? 'open' : 'auto'}));
            else base.setPinned(groupId, pinned);
        }
    };
}

/** Why an item of a layout is not drawn in the palette. */
export type PaletteLayoutOmission = 'missing' | 'empty' | 'separator';

/**
 * What the palette will draw for a layout, as {@link applyPaletteLayoutToTree} draws it, for previews: the items left
 * out and why, and for each group the nested groups it brings along. `groups` are the block groups the palette offers,
 * each with the group it is nested in.
 */
export function resolvePaletteLayout(layout: PaletteLayout, groups: readonly {id: string; parent?: string}[]): {
    omitted: Map<string, PaletteLayoutOmission>;
    nested(ref: string): string[];
} {
    const offered = new Set(groups.map(group => group.id));
    const referenced = new Set<string>();
    for (const {item} of layoutMembers(layout.items)) if (item.kind === 'group') referenced.add(item.ref);
    const omitted = new Map<string, PaletteLayoutOmission>();
    // Whether a member is drawn: a group the palette offers, or a folder with something drawn in it.
    const take = (member: PaletteLayoutMember): boolean => {
        if (member.kind === 'folder') {
            const shown = member.items.map(take).some(Boolean);
            if (!shown) omitted.set(member.key, 'empty');
            return shown;
        }
        if (offered.has(member.ref)) return true;
        omitted.set(member.key, 'missing');
        return false;
    };
    let drawn = 0;
    let separatorPending: string | undefined;
    for (const item of layout.items) {
        if (item.kind === 'separator') {
            if (!drawn || separatorPending) omitted.set(item.key, 'separator');
            else separatorPending = item.key;
            continue;
        }
        if (take(item)) {
            drawn++;
            separatorPending = undefined;
        }
    }
    return {
        omitted,
        // A nested group the layout references itself is drawn where the layout puts it, not in its group.
        nested: ref => groups.filter(group => group.parent === ref && !referenced.has(group.id)).map(group => group.id)
    };
}
