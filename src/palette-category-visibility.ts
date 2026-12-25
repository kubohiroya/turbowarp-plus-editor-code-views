/**
 * Which block groups the palette shows for each sprite and the stage.
 *
 * The settings belong to the editor, not to the project's code: they are kept in memory per target and saved with
 * the editor's own screen state (a slice of `tw-plus/workspace.json` in an SB3, `.tw-plus/workspace.json` in a
 * project folder), the same way the tab layout is. Hiding a group changes only what the palette offers; blocks
 * already in the code stay visible and editable.
 */

/** The standard groups, by the palette's category IDs. `lists` is Plus's own split of `variables`. */
export const standardGroups = ['motion', 'looks', 'sound', 'events', 'control', 'sensing', 'operators', 'variables', 'lists',
    'myBlocks'] as const;

import {parsePaletteLayouts} from './palette-layout.ts';
import type {SavedPaletteLayouts} from './palette-layout.ts';

const replaceablePaletteGroups = ['variables', 'lists'] as const;
export type ReplaceablePaletteGroup = typeof replaceablePaletteGroups[number];

/** The standard groups an extension explicitly offers to replace. */
export function paletteReplacementGroups(value: unknown): ReplaceablePaletteGroup[] {
    return Array.isArray(value) ? replaceablePaletteGroups.filter(group => value.includes(group)) : [];
}

/** Notify the palette about newly enabled extensions after an explicit host action succeeds. */
export async function withPaletteExtensionActivation<Result>(
    vm: {extensionManager: {isExtensionLoaded(id: string): boolean}},
    ids: readonly string[],
    activate: () => Promise<Result>,
    notify?: (owner: object, extensionIds: readonly string[]) => void,
    signal?: AbortSignal
): Promise<Result> {
    if (!notify) return activate();
    const candidates = ids.filter(id => !vm.extensionManager.isExtensionLoaded(id));
    const result = await activate();
    if (signal?.aborted) return result;
    const added = candidates.filter(id => vm.extensionManager.isExtensionLoaded(id));
    if (added.length) notify(vm, added);
    return result;
}

/** A named set of groups the project keeps. */
export interface SavedGroupSet {
    name: string;
    groups: string[];
}

export interface PaletteGroupSet {
    id: string;
    name: string;
    groups: readonly string[];
}

const builtinSetNames: Record<string, {en: string; ja: string}> = {
    standard: {en: 'Standard', ja: '標準'},
    expression: {en: 'Expression', ja: '表現'},
    data: {en: 'Variables and lists', ja: '変数・リスト'},
    basics: {en: 'Basic control', ja: '基本の制御'}
};
const builtinSetGroups: Record<string, readonly string[]> = {
    standard: standardGroups,
    expression: ['motion', 'looks', 'sound', 'sensing'],
    data: ['variables', 'lists'],
    basics: ['events', 'control', 'operators']
};
const japanese = (locale?: string) => /^ja(?:-|$)/i.test(locale ?? '');

/** The sets every project has, then the project's own sets. */
export function paletteGroupSets(locale?: string, projectSets: Record<string, SavedGroupSet> = {}): PaletteGroupSet[] {
    const builtin = Object.keys(builtinSetGroups).map(id => ({
        id, name: builtinSetNames[id][japanese(locale) ? 'ja' : 'en'], groups: builtinSetGroups[id]
    }));
    return builtin.concat(Object.entries(projectSets).map(([id, set]) => ({id, name: set.name, groups: set.groups})));
}

const standardPrefixes: Record<string, string> = {
    motion: 'motion', looks: 'looks', sound: 'sound', event: 'events', control: 'control', sensing: 'sensing',
    operator: 'operators', procedures: 'myBlocks', argument: 'myBlocks'
};

/**
 * One block group an extension offers. An extension that declares no groups offers one, named and identified like
 * the extension. One that declares `groups: [{id, name, color1?, color2?, color3?, menuIconURI?}]` in `getInfo()` and
 * marks blocks with `paletteGroup` offers each group as `extensionId/groupId`, and its unmarked blocks as one more
 * group with the extension's ID. Standard TurboWarp ignores both fields and shows the extension as one category.
 */
export interface ExtensionPaletteGroup {
    id: string;
    extensionId: string;
    /** The group's own name; for the unmarked blocks, the extension's name. */
    name: string;
    extensionName: string;
    /** Whether this is a group the extension declares, rather than its unmarked blocks. */
    declared: boolean;
    color1?: string;
    color2?: string;
    menuIconURI?: string;
    /**
     * The ID of the declared group this one is nested in, from the group's `parent` in `getInfo()`. The palette shows
     * it inside that group, and the settings screen indents it under that group.
     */
    parent?: string;
    /** Whether the group holds no blocks of its own and is offered only as the group of its nested groups. */
    empty?: boolean;
}

/** The extension groups the project's extensions offer, and which group each of their blocks belongs to. */
export interface PaletteGroupCatalog {
    groups: readonly ExtensionPaletteGroup[];
    /** Block opcode to group ID, for the blocks of declared groups. */
    groupOf: ReadonlyMap<string, string>;
}

/** A declared group as kept on the VM's category info. */
interface DeclaredGroup {
    id: string;
    name: GroupName;
    color1?: string;
    color2?: string;
    color3?: string;
    menuIconURI?: string;
    /** The ID of another group of the same extension that this one is nested in. */
    parent?: string;
}
/** The parts of the VM's category info (`runtime._blockInfo`) this module reads. */
export interface PaletteCategoryInfo {
    id: string;
    name?: string;
    color1?: string;
    color2?: string;
    menuIconURI?: string;
    blockIconURI?: string;
    /** The groups the extension declares, kept by {@link installExtensionPaletteGroups}. */
    paletteGroups?: unknown;
    /** Optional `getInfo().replacesPaletteGroups`, kept by {@link installExtensionPaletteGroups}. */
    replacesPaletteGroups?: readonly ReplaceablePaletteGroup[];
    blocks?: readonly {info?: {paletteGroup?: unknown}; json?: {type?: unknown} | null}[];
}

/**
 * A group's display name: one text, or one per locale such as `{en: 'Speech', ja: 'セリフ'}`. A line break (`\n`)
 * starts a new line in the palette and the settings screen.
 */
export type GroupName = string | Readonly<Record<string, string>>;

/** The name to show in `locale`: that locale, then its language, then English, then the first one given. */
export function resolveGroupName(name: GroupName, locale?: string): string {
    if (typeof name === 'string') return name;
    const entries = Object.entries(name);
    const wanted = (locale ?? '').toLowerCase();
    const language = wanted.split(/[-_]/)[0];
    return entries.find(([key]) => key.toLowerCase() === wanted)?.[1] ??
        entries.find(([key]) => key.toLowerCase() === language)?.[1] ??
        entries.find(([key]) => key.toLowerCase().split(/[-_]/)[0] === language && language)?.[1] ??
        entries.find(([key]) => key.toLowerCase() === 'en')?.[1] ?? entries[0]?.[1] ?? '';
}

/** A name as `getInfo()` gives it, or nothing when it is neither a text nor texts by locale. */
function groupName(value: unknown): GroupName | undefined {
    if (typeof value === 'string') return value || undefined;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
    const names = Object.fromEntries(Object.entries(value as Record<string, unknown>)
        .filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1] !== ''));
    return Object.keys(names).length ? names : undefined;
}

const groupIdPattern = /^[A-Za-z0-9_-]+$/;
const optionalString = (value: unknown) => typeof value === 'string' && value ? value : undefined;
/**
 * The groups `getInfo()` declares, leaving out any that are not well formed or repeat an ID. A `parent` that names no
 * other declared group, names the group itself or leads back to it is dropped, so the group stays at the top level.
 * The groups come in the order the palette lists them: each one followed by the groups nested in it, depth first.
 */
function declaredGroups(value: unknown): DeclaredGroup[] {
    if (!Array.isArray(value)) return [];
    const groups: DeclaredGroup[] = [];
    for (const item of value) {
        if (!item || typeof item !== 'object') continue;
        const {id, name} = item as Record<string, unknown>;
        if (typeof id !== 'string' || !groupIdPattern.test(id) || groups.some(group => group.id === id)) continue;
        const entry = item as Record<string, unknown>;
        groups.push({id, name: groupName(name) ?? id, color1: optionalString(entry.color1),
            color2: optionalString(entry.color2), color3: optionalString(entry.color3),
            menuIconURI: optionalString(entry.menuIconURI), parent: optionalString(entry.parent)});
    }
    const ids = new Set(groups.map(group => group.id));
    const parentOf = new Map(groups.filter(group => group.parent && ids.has(group.parent)).map(group => [group.id, group.parent!]));
    const nested = (id: string) => {
        const seen = new Set<string>();
        for (let current = parentOf.get(id); current !== undefined; current = parentOf.get(current)) {
            if (current === id) return false;
            if (seen.has(current)) return true;
            seen.add(current);
        }
        return parentOf.has(id);
    };
    const resolved = groups.map((group): DeclaredGroup => {
        const {parent, ...rest} = group;
        return nested(group.id) ? {...rest, parent} : rest;
    });
    const ordered: DeclaredGroup[] = [];
    const visit = (group: DeclaredGroup) => {
        ordered.push(group);
        for (const child of resolved) if (child.parent === group.id) visit(child);
    };
    for (const group of resolved) if (!group.parent) visit(group);
    return ordered;
}

/**
 * Keeps the groups each extension declares on its category info, where {@link extensionPaletteCatalog} reads them,
 * and draws the blocks of a group with a colour of its own in the group's colours. Install it before extensions load.
 * Returns the function that removes it.
 */
export function installExtensionPaletteGroups(runtime: {_fillExtensionCategory?: (...args: any[]) => unknown}): () => void {
    const original = runtime._fillExtensionCategory;
    if (typeof original !== 'function') return () => {};
    const wrapped = function (this: unknown, categoryInfo: any, extensionInfo: any, ...rest: unknown[]) {
        const result = original.call(this, categoryInfo, extensionInfo, ...rest);
        const groups = declaredGroups(extensionInfo?.groups);
        if (categoryInfo && typeof categoryInfo === 'object') {
            categoryInfo.paletteGroups = groups;
            const replacements = paletteReplacementGroups(extensionInfo?.replacesPaletteGroups);
            if (replacements.length) categoryInfo.replacesPaletteGroups = replacements;
            else delete categoryInfo.replacesPaletteGroups;
            for (const block of Array.isArray(categoryInfo.blocks) ? categoryInfo.blocks : []) {
                const group = groups.find(item => item.id === block?.info?.paletteGroup);
                if (!group?.color1 || !block.json || block.info.color1 !== undefined) continue;
                block.json.colour = group.color1;
                if (group.color2) block.json.colourSecondary = group.color2;
                if (group.color3) block.json.colourTertiary = group.color3;
            }
        }
        return result;
    };
    runtime._fillExtensionCategory = wrapped;
    return () => {
        if (runtime._fillExtensionCategory === wrapped) runtime._fillExtensionCategory = original;
    };
}

/** The groups of the loaded extensions, in palette order, from the VM's category info, named in `locale`. */
export function extensionPaletteCatalog(categories: readonly PaletteCategoryInfo[] = [], locale?: string): PaletteGroupCatalog {
    const groups: ExtensionPaletteGroup[] = [];
    const groupOf = new Map<string, string>();
    for (const category of categories) {
        const extensionName = category.name || category.id;
        const declared = declaredGroups(category.paletteGroups);
        const used = new Set<string>();
        let unmarked = declared.length === 0;
        for (const block of category.blocks ?? []) {
            const opcode = block?.json?.type;
            if (typeof opcode !== 'string') continue;
            const group = declared.find(item => item.id === block.info?.paletteGroup);
            if (!group) {
                unmarked = true;
                continue;
            }
            groupOf.set(opcode, `${category.id}/${group.id}`);
            used.add(group.id);
        }
        // A group is offered when it or a group nested in it holds blocks.
        const offered = new Set<string>();
        for (const id of used) {
            for (let current: string | undefined = id; current !== undefined && !offered.has(current);
                current = declared.find(group => group.id === current)?.parent) offered.add(current);
        }
        const menuIconURI = category.menuIconURI || category.blockIconURI || undefined;
        if (unmarked) {
            groups.push({id: category.id, extensionId: category.id, name: extensionName, extensionName, declared: false,
                color1: category.color1, color2: category.color2, menuIconURI});
        }
        for (const group of declared) {
            if (!offered.has(group.id)) continue;
            const entry: ExtensionPaletteGroup = {id: `${category.id}/${group.id}`, extensionId: category.id,
                name: resolveGroupName(group.name, locale), extensionName, declared: true,
                color1: group.color1 ?? category.color1, color2: group.color2 ?? category.color2,
                menuIconURI: group.menuIconURI ?? menuIconURI};
            if (group.parent) entry.parent = `${category.id}/${group.parent}`;
            if (!used.has(group.id)) entry.empty = true;
            groups.push(entry);
        }
    }
    return {groups, groupOf};
}

/** The group a block belongs to, or null for a block no palette group offers. */
export function groupOfOpcode(opcode: string, catalog?: PaletteGroupCatalog): string | null {
    const declared = catalog?.groupOf.get(opcode);
    if (declared) return declared;
    const separator = opcode.indexOf('_');
    if (separator <= 0) return null;
    const prefix = opcode.slice(0, separator);
    if (prefix === 'data') return /list/i.test(opcode.slice(separator + 1)) ? 'lists' : 'variables';
    return standardPrefixes[prefix] ?? prefix;
}

type BlockLike = {opcode?: string; shadow?: boolean};
/** The parts of a VM target this module reads. */
export interface PaletteTarget {
    id: string;
    isStage: boolean;
    getName(): string;
    blocks?: {_blocks?: Record<string, BlockLike>};
}

/** The group and the groups it is nested in, innermost first. */
export function paletteGroupLineage(id: string, catalog?: PaletteGroupCatalog): string[] {
    const lineage = [id];
    for (let current = catalog?.groups.find(group => group.id === id)?.parent; current !== undefined && !lineage.includes(current);
        current = catalog?.groups.find(group => group.id === current)?.parent) lineage.push(current);
    return lineage;
}

/**
 * How many blocks of each group the target's code uses. Menus and other shadow blocks are not counted. A group that
 * other groups are nested in counts their blocks too, so it is in use whenever one of them is.
 */
export function usedGroups(target: Pick<PaletteTarget, 'blocks'>, catalog?: PaletteGroupCatalog): Map<string, number> {
    const counts = new Map<string, number>();
    for (const block of Object.values(target.blocks?._blocks ?? {})) {
        if (!block || block.shadow || typeof block.opcode !== 'string') continue;
        const group = groupOfOpcode(block.opcode, catalog);
        if (!group) continue;
        for (const id of paletteGroupLineage(group, catalog)) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return counts;
}

/**
 * The groups shown when a target has no setting of its own: every standard group, and the groups of
 * the extension groups its code already uses, with the groups they are nested in, so a project opens with nothing missing. `extensionGroups` are the
 * IDs of the extension groups on offer: the extension IDs, or with a catalog, its group IDs.
 */
export function defaultVisibleGroups(target: Pick<PaletteTarget, 'blocks'>, extensionGroups: readonly string[],
    catalog?: PaletteGroupCatalog): string[] {
    const used = usedGroups(target, catalog);
    return [...standardGroups, ...extensionGroups.filter(id => used.has(id))];
}

/** A category for one group of an extension, drawn like the extension's own unless the group has its own look. */
function groupCategory(category: Element, group: ExtensionPaletteGroup, children: Element[]): Element {
    const part = category.cloneNode(false) as Element;
    part.setAttribute('id', group.id);
    part.setAttribute('name', group.name);
    if (group.color1) part.setAttribute('colour', group.color1);
    if (group.color2) part.setAttribute('secondaryColour', group.color2);
    if (group.menuIconURI) part.setAttribute('iconURI', group.menuIconURI);
    part.append(...children);
    return part;
}

/**
 * Splits each extension category whose extension declares groups into one category per group, in the catalog's
 * order. A label, separator or button goes with the block after it, or with the last block when none follows.
 * With `nested`, the extension's category stays, with its unmarked blocks, and holds the categories of its declared
 * groups, so the palette can show it as a group that opens them (see `./palette-category-groups`). A group with a
 * `parent` is then nested in its parent's category in turn, and a parent without blocks of its own still gets a
 * category while a group nested in it has blocks. Without `nested`, every group with blocks is a category of its own
 * at the top level, and a parent without blocks of its own is left out.
 */
export function splitExtensionCategories(tree: Element, catalog: PaletteGroupCatalog,
    {nested = false}: {nested?: boolean} = {}): void {
    for (const category of Array.from(tree.querySelectorAll(':scope > category'))) {
        const extensionId = category.getAttribute('id');
        const groups = catalog.groups.filter(group => group.extensionId === extensionId);
        if (!extensionId || !groups.some(group => group.declared)) continue;
        const items = new Map<string, Element[]>();
        let pending: Element[] = [];
        let last = extensionId;
        for (const child of Array.from(category.children)) {
            if (child.tagName.toLowerCase() !== 'block') {
                pending.push(child);
                continue;
            }
            last = catalog.groupOf.get(child.getAttribute('type') ?? '') ?? extensionId;
            items.set(last, [...items.get(last) ?? [], ...pending, child]);
            pending = [];
        }
        if (pending.length) items.set(last, [...items.get(last) ?? [], ...pending]);
        if (nested) {
            category.replaceChildren(...items.get(extensionId) ?? []);
            const declared = groups.filter(group => group.declared);
            // Groups that hold blocks, or hold a group that does; nested groups follow their parent in the catalog.
            const kept = new Set<string>();
            for (const group of [...declared].reverse()) {
                if (items.has(group.id)) kept.add(group.id);
                if (kept.has(group.id) && group.parent) kept.add(group.parent);
            }
            const parts = new Map<string, Element>();
            for (const group of declared) {
                if (!kept.has(group.id)) continue;
                const part = groupCategory(category, group, items.get(group.id) ?? []);
                part.removeAttribute('showStatusButton');
                parts.set(group.id, part);
                (group.parent && parts.get(group.parent) || category).append(part);
            }
            continue;
        }
        let first = true;
        for (const group of groups) {
            const children = items.get(group.id);
            if (!children) continue;
            const part = groupCategory(category, group, children);
            if (!first) part.removeAttribute('showStatusButton');
            first = false;
            category.before(part);
        }
        category.remove();
    }
}

/**
 * Removes the categories the target does not show from a parsed toolbox, before the palette is drawn from it.
 * With a catalog, an extension that declares groups is first split into a category per group.
 */
export function filterToolboxTree(tree: Element | null | undefined, visible: ReadonlySet<string>,
    catalog?: PaletteGroupCatalog): void {
    if (!tree) return;
    if (catalog) splitExtensionCategories(tree, catalog);
    for (const category of Array.from(tree.querySelectorAll(':scope > category'))) {
        const id = category.getAttribute('id');
        if (id && !visible.has(id)) category.remove();
    }
}

/** The screen-state slice the settings are saved as. Sprites are named as the tab layout names them. */
export const paletteScreenStateKey = 'blockPalette';
export interface SavedPaletteVisibility {
    version: 1;
    stage?: {groups: string[]};
    sprites?: Record<string, {groups: string[]}>;
    sets?: Record<string, SavedGroupSet>;
    order?: SavedPaletteOrder;
    /** The palette layouts made in the block palette editor, and the one the palette shows. */
    layouts?: SavedPaletteLayouts;
}

/**
 * The order the palette's categories were dragged into: the top level, and the members of each group, by ID; and the
 * groups pinned open, whose members the palette shows in place of the group's child palette.
 */
export interface SavedPaletteOrder {
    categories?: string[];
    groups?: Record<string, string[]>;
    pinned?: string[];
}

/** The order the palette's categories were dragged into, for the whole project. */
export interface PaletteOrder {
    /** The top-level categories, by ID, in order. Categories not listed follow them. */
    categories(): string[];
    setCategories(ids: readonly string[]): void;
    /** A group's members, by ID, in order, or nothing when they were never reordered. */
    members(groupId: string): string[] | undefined;
    setMembers(groupId: string, ids: readonly string[]): void;
    /** Whether the group is pinned open, its members shown in the palette that shows the group. */
    isPinned(groupId: string): boolean;
    setPinned(groupId: string, pinned: boolean): void;
    /** Calls `listener` after anything changes, including a loaded or forgotten order. Returns the function that stops. */
    subscribe(listener: () => void): () => void;
    /** The order to save, or nothing when nothing was reordered or pinned. */
    capture(): SavedPaletteOrder | undefined;
    /** Takes a saved order. A value that is not one leaves the palette in its own order. */
    apply(value: unknown): void;
    reset(): void;
}

/** Keeps the order of the palette's categories. `onChange` is called when the user reorders them. */
export function createPaletteOrder({onChange}: {onChange?(): void} = {}): PaletteOrder {
    let categories: string[] = [];
    let groups = new Map<string, string[]>();
    let pinned = new Set<string>();
    const listeners = new Set<() => void>();
    const notify = () => {
        for (const listener of [...listeners]) listener();
    };
    const changed = () => {
        onChange?.();
        notify();
    };
    return {
        categories: () => [...categories],
        setCategories(ids) {
            categories = [...ids];
            changed();
        },
        members: groupId => groups.has(groupId) ? [...groups.get(groupId)!] : undefined,
        setMembers(groupId, ids) {
            groups.set(groupId, [...ids]);
            changed();
        },
        isPinned: groupId => pinned.has(groupId),
        setPinned(groupId, value) {
            if (pinned.has(groupId) === value) return;
            if (value) pinned.add(groupId);
            else pinned.delete(groupId);
            changed();
        },
        subscribe(listener) {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        capture() {
            const saved: SavedPaletteOrder = {};
            if (categories.length) saved.categories = [...categories];
            if (groups.size) saved.groups = Object.fromEntries([...groups].map(([id, ids]) => [id, [...ids]]));
            if (pinned.size) saved.pinned = [...pinned];
            return saved.categories || saved.groups || saved.pinned ? saved : undefined;
        },
        apply(value) {
            categories = [];
            groups = new Map();
            pinned = new Set();
            if (value && typeof value === 'object') {
                const saved = value as Record<string, unknown>;
                categories = strings(saved.categories) ?? [];
                if (saved.groups && typeof saved.groups === 'object' && !Array.isArray(saved.groups)) {
                    for (const [id, ids] of Object.entries(saved.groups as Record<string, unknown>)) {
                        const members = strings(ids);
                        if (members) groups.set(id, members);
                    }
                }
                pinned = new Set(strings(saved.pinned) ?? []);
            }
            notify();
        },
        reset() {
            categories = [];
            groups = new Map();
            pinned = new Set();
            notify();
        }
    };
}

const strings = (value: unknown): string[] | undefined =>
    Array.isArray(value) && value.every(item => typeof item === 'string') ? [...value] : undefined;
const sameGroups = (left: readonly string[], right: readonly string[]) =>
    left.length === right.length && new Set(left).size === left.length && left.every(group => right.includes(group));

export interface PaletteVisibilityStore {
    /**
     * The groups the palette shows for the target. `extensionIds` are the extension groups on offer: the extension
     * IDs, or the group IDs of a catalog when the store was given one.
     */
    visible(target: PaletteTarget, extensionIds: readonly string[]): Set<string>;
    /** Keeps the target's groups. Groups equal to its default leave it without a setting of its own. */
    set(target: PaletteTarget, groups: readonly string[], extensionIds: readonly string[]): void;
    /** A new sprite made from another, such as a duplicate, starts with its setting. */
    copy(from: Pick<PaletteTarget, 'id'>, to: Pick<PaletteTarget, 'id'>): void;
    /** The project's own sets. */
    sets(): Record<string, SavedGroupSet>;
    addSets(sets: readonly PaletteGroupSet[]): void;
    /** The slice to save, or nothing when no target has a setting and the project has no sets. */
    capture(targets: readonly PaletteTarget[]): SavedPaletteVisibility | undefined;
    /** Takes the settings of a loaded project. A value that is not a saved slice leaves every target at its default. */
    apply(value: unknown, targets: readonly PaletteTarget[]): void;
    /** Forgets every setting, for a project without any. */
    reset(): void;
    /** The order of the palette's categories, saved and loaded with the other settings. */
    order: PaletteOrder;
    /** The palette layouts of the block palette editor, or nothing when the project has none. */
    layouts(): SavedPaletteLayouts | undefined;
    setLayouts(layouts: SavedPaletteLayouts | undefined): void;
}

/** The settings of one project, by runtime target ID, so a renamed sprite keeps its setting. */
export function createPaletteVisibilityStore({catalog, onOrderChange}: {
    /** The extension groups on offer now, so the default counts the blocks of declared groups. */
    catalog?: () => PaletteGroupCatalog | undefined;
    /** Called when the user reorders the palette's categories, so the project can be marked as changed. */
    onOrderChange?(): void;
} = {}): PaletteVisibilityStore {
    const order = createPaletteOrder({onChange: onOrderChange});
    const defaults = (target: PaletteTarget, extensionIds: readonly string[]) =>
        defaultVisibleGroups(target, extensionIds, catalog?.());
    let groups = new Map<string, string[]>();
    let projectSets: Record<string, SavedGroupSet> = {};
    let layouts: SavedPaletteLayouts | undefined;
    return {
        visible(target, extensionIds) {
            return new Set(groups.get(target.id) ?? defaults(target, extensionIds));
        },
        set(target, chosen, extensionIds) {
            if (sameGroups(chosen, defaults(target, extensionIds))) groups.delete(target.id);
            else groups.set(target.id, [...chosen]);
        },
        copy(from, to) {
            const chosen = groups.get(from.id);
            if (chosen) groups.set(to.id, [...chosen]);
        },
        sets: () => ({...projectSets}),
        addSets(sets) {
            for (const set of sets) projectSets[set.id] = {name: set.name, groups: [...set.groups]};
        },
        capture(targets) {
            const saved: SavedPaletteVisibility = {version: 1};
            const sprites: Record<string, {groups: string[]}> = {};
            for (const target of targets) {
                const chosen = groups.get(target.id);
                if (!chosen) continue;
                if (target.isStage) saved.stage = {groups: [...chosen]};
                else sprites[target.getName()] = {groups: [...chosen]};
            }
            if (Object.keys(sprites).length) saved.sprites = sprites;
            if (Object.keys(projectSets).length) saved.sets = structuredClone(projectSets);
            const arranged = order.capture();
            if (arranged) saved.order = arranged;
            if (layouts && (layouts.layouts.length || layouts.sourceOrder?.length)) saved.layouts = structuredClone(layouts);
            return saved.stage || saved.sprites || saved.sets || saved.order || saved.layouts ? saved : undefined;
        },
        apply(value, targets) {
            groups = new Map();
            projectSets = {};
            layouts = undefined;
            order.reset();
            if (!value || typeof value !== 'object' || (value as {version?: unknown}).version !== 1) return;
            const saved = value as Record<string, unknown>;
            order.apply(saved.order);
            layouts = parsePaletteLayouts(saved.layouts);
            const setting = (entry: unknown) => entry && typeof entry === 'object' ?
                strings((entry as {groups?: unknown}).groups) : undefined;
            const sprites = saved.sprites && typeof saved.sprites === 'object' ? saved.sprites as Record<string, unknown> : {};
            for (const target of targets) {
                const chosen = target.isStage ? setting(saved.stage) :
                    Object.hasOwn(sprites, target.getName()) ? setting(sprites[target.getName()]) : undefined;
                if (chosen) groups.set(target.id, chosen);
            }
            if (saved.sets && typeof saved.sets === 'object') {
                for (const [id, set] of Object.entries(saved.sets as Record<string, unknown>)) {
                    const name = set && typeof set === 'object' ? (set as {name?: unknown}).name : undefined;
                    const members = setting(set);
                    if (typeof name === 'string' && members) projectSets[id] = {name, groups: members};
                }
            }
        },
        reset() {
            groups = new Map();
            projectSets = {};
            layouts = undefined;
            order.reset();
        },
        order,
        layouts: () => layouts && structuredClone(layouts),
        setLayouts(value) {
            layouts = value && structuredClone(value);
        }
    };
}

/** The label of the ▼ button when it opens the block palette editor. */
export const blockPaletteEditorLabel = (locale: string) => japanese(locale) ? 'ブロックパレットエディタを開く' :
    'Open the block palette editor';

export interface PaletteMenuItem {
    label: string;
    onSelect?(): void;
    /** The lines of a picture before the label, as an SVG path in a square of 16. */
    icon?: string;
    /** Whether the item is the one in use, for items that are choices of one setting. */
    checked?: boolean;
    /** A menu that opens beside the item in place of what it does. */
    items?: readonly PaletteMenuItem[];
    /** Draws a separator above the item. */
    separated?: boolean;
}

const menuButtonLabel = (locale: string) => japanese(locale) ? 'パレットのメニュー' : 'Palette menu';

/**
 * Adds a ▼ button at the end of the palette's category menu: after the categories, so it sits at the
 * right end of a horizontal palette and at the bottom of a vertical one. Pressing it lists the items
 * the host gives and runs the one chosen; with `onPress`, pressing it runs that instead, such as opening the
 * block palette editor.
 */
export function attachPaletteMenuButton(menu: HTMLElement, getLocale: () => string,
    getItems: (locale: string) => readonly PaletteMenuItem[], onPress?: () => void) {
    const doc = menu.ownerDocument;
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'tw-palette-menu-button';
    button.textContent = '▼';
    button.setAttribute('aria-haspopup', onPress ? 'dialog' : 'menu');
    if (!onPress) button.setAttribute('aria-expanded', 'false');
    const label = () => {
        const text = onPress ? blockPaletteEditorLabel(getLocale()) : menuButtonLabel(getLocale());
        button.setAttribute('aria-label', text);
        button.title = text;
    };
    label();
    /** The page can be wider than a phone's screen. Keep the button, which sticks to the end of the menu, in sight. */
    const reach = () => {
        const beyond = menu.getBoundingClientRect().right - doc.documentElement.clientWidth;
        button.style.insetInlineEnd = beyond > 0 && doc.documentElement.clientWidth ? `${beyond}px` : '';
    };
    const Observer = doc.defaultView?.ResizeObserver;
    const observer = Observer && new Observer(reach);
    observer?.observe(menu);
    let popup: HTMLElement | null = null;
    const closeMenu = (focusButton = false) => {
        if (!popup) return;
        popup.remove();
        popup = null;
        button.setAttribute('aria-expanded', 'false');
        doc.removeEventListener('pointerdown', outside, true);
        doc.removeEventListener('keydown', keys, true);
        if (focusButton) button.focus();
    };
    const outside = (event: Event) => {
        if (popup && !popup.contains(event.target as Node) && event.target !== button) closeMenu();
    };
    const keys = (event: KeyboardEvent) => {
        if (!popup) return;
        // The arrow keys move within the list of the focused item, and between a submenu and the item that opens it.
        const focused = popup.contains(doc.activeElement) ? doc.activeElement as HTMLButtonElement : null;
        const list = focused?.parentElement ?? popup;
        const items = Array.from(list.querySelectorAll<HTMLButtonElement>(':scope > [role^="menuitem"]'));
        if (event.key === 'Escape') {
            event.preventDefault();
            closeMenu(true);
        } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            const step = event.key === 'ArrowDown' ? 1 : -1;
            items[(items.indexOf(focused!) + step + items.length) % items.length]?.focus();
        } else if (event.key === 'ArrowRight' && focused?.hasAttribute('aria-expanded')) {
            event.preventDefault();
            if (focused.getAttribute('aria-expanded') !== 'true') focused.click();
            focused.nextElementSibling!.querySelector<HTMLButtonElement>('button')?.focus();
        } else if (event.key === 'ArrowLeft' && list !== popup) {
            event.preventDefault();
            const opener = list.previousElementSibling as HTMLButtonElement;
            closeSubmenus(opener.parentElement!);
            opener.focus();
        }
    };
    const closeSubmenus = (list: HTMLElement) => {
        for (const submenu of Array.from(list.querySelectorAll<HTMLElement>('.tw-palette-submenu'))) {
            submenu.hidden = true;
            submenu.previousElementSibling!.setAttribute('aria-expanded', 'false');
        }
    };
    /** Beside the item that opens it: on the right, or on the left where there is no room. On a phone it opens in the list. */
    const placeSubmenu = (submenu: HTMLElement, entry: HTMLElement) => {
        if (popup!.hasAttribute('data-narrow')) {
            place();
            return;
        }
        const {clientWidth, clientHeight} = doc.documentElement;
        const list = entry.parentElement!.getBoundingClientRect();
        const item = entry.getBoundingClientRect();
        const {offsetWidth, offsetHeight} = submenu;
        const right = list.right - 2;
        const left = list.left - offsetWidth + 2;
        const fits = right + offsetWidth <= clientWidth - 4 || left >= 4;
        submenu.style.left = `${right + offsetWidth <= clientWidth - 4 ? right : left >= 4 ? left :
            Math.max(4, Math.min(item.left + 16, clientWidth - offsetWidth - 4))}px`;
        submenu.style.top = `${Math.max(4, Math.min(fits ? item.top - 4 : item.bottom, clientHeight - offsetHeight - 4))}px`;
    };
    /** Below the button, or above it where there is no room, as at the end of a vertical palette. */
    const place = () => {
        if (!popup) return;
        const rect = button.getBoundingClientRect();
        const {clientWidth, clientHeight} = doc.documentElement;
        const {offsetWidth, offsetHeight} = popup;
        const below = rect.bottom + 4;
        const top = below + offsetHeight <= clientHeight - 4 ? below : Math.max(4, Math.min(rect.top - 4, clientHeight - 4) - offsetHeight);
        popup.style.top = `${top}px`;
        popup.style.left = `${Math.max(4, Math.min(rect.right - offsetWidth < 4 ? rect.left : rect.right - offsetWidth, clientWidth - offsetWidth - 4))}px`;
    };
    const openMenu = () => {
        const locale = getLocale();
        const items = getItems(locale);
        if (!items.length) return;
        popup = doc.createElement('div');
        popup.className = 'tw-palette-menu';
        const {clientWidth} = doc.documentElement;
        popup.toggleAttribute('data-narrow', clientWidth > 0 && clientWidth < 600);
        popup.setAttribute('role', 'menu');
        popup.setAttribute('aria-label', menuButtonLabel(locale));
        const fill = (list: HTMLElement, items: readonly PaletteMenuItem[]) => {
            for (const item of items) {
                if (item.separated && list.childElementCount) {
                    const separator = doc.createElement('div');
                    separator.setAttribute('role', 'separator');
                    list.append(separator);
                }
                const entry = doc.createElement('button');
                entry.type = 'button';
                entry.setAttribute('role', item.checked === undefined ? 'menuitem' : 'menuitemradio');
                if (item.checked !== undefined) entry.setAttribute('aria-checked', String(item.checked));
                entry.textContent = item.label;
                if (items.some(({icon}) => icon)) {
                    // The labels of a list stay in line where only some items have a picture.
                    const picture = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
                    picture.setAttribute('viewBox', '0 0 16 16');
                    picture.setAttribute('aria-hidden', 'true');
                    const path = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
                    path.setAttribute('d', item.icon ?? '');
                    picture.append(path);
                    entry.prepend(picture);
                }
                list.append(entry);
                if (!item.items) {
                    entry.addEventListener('pointerenter', event => { if (event.pointerType === 'mouse') closeSubmenus(list); });
                    entry.addEventListener('click', event => {
                        event.stopPropagation();
                        closeMenu();
                        item.onSelect?.();
                    });
                    continue;
                }
                const submenu = doc.createElement('div');
                submenu.className = 'tw-palette-menu tw-palette-submenu';
                submenu.setAttribute('role', 'menu');
                submenu.setAttribute('aria-label', item.label);
                submenu.hidden = true;
                fill(submenu, item.items);
                entry.setAttribute('aria-haspopup', 'menu');
                entry.setAttribute('aria-expanded', 'false');
                const open = () => {
                    if (!submenu.hidden) return;
                    closeSubmenus(list);
                    submenu.hidden = false;
                    entry.setAttribute('aria-expanded', 'true');
                    placeSubmenu(submenu, entry);
                };
                entry.addEventListener('click', event => {
                    event.stopPropagation();
                    // Without a mouse, whose pointer opens it, a second press closes what may cover other items.
                    if (submenu.hidden || (event as PointerEvent).pointerType === 'mouse') open();
                    else {
                        closeSubmenus(list);
                        place();
                    }
                });
                entry.addEventListener('pointerenter', event => { if (event.pointerType === 'mouse') open(); });
                list.append(submenu);
            }
        };
        fill(popup, items);
        popup.style.position = 'fixed';
        doc.body.append(popup);
        place();
        button.setAttribute('aria-expanded', 'true');
        doc.addEventListener('pointerdown', outside, true);
        doc.addEventListener('keydown', keys, true);
        popup.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
    };
    // The category menu reacts to presses on its items; this one only opens its own menu.
    const press = (event: Event) => event.stopPropagation();
    button.addEventListener('mousedown', press);
    button.addEventListener('pointerdown', press);
    button.addEventListener('click', event => {
        event.stopPropagation();
        if (onPress) onPress();
        else if (popup) closeMenu();
        else openMenu();
    });
    menu.append(button);
    return {
        button,
        /** Puts the button back at the end after the host rebuilds the menu, and follows the locale. */
        update() {
            label();
            reach();
            if (button.parentElement !== menu || menu.lastElementChild !== button) menu.append(button);
        },
        close: () => closeMenu(),
        dispose() {
            closeMenu();
            observer?.disconnect();
            button.remove();
        }
    };
}
