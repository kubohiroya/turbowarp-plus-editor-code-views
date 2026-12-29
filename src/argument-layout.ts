// SPDX-License-Identifier: MPL-2.0
import {isCodeWorkspace} from './code-workspace-registry.ts';
import {refreshExternalBlockViews} from './index.ts';
import {argumentLayoutAttribute, setBlockAttribute} from './procedure-edits.ts';

/**
 * How a block shows its arguments. The context menu of a placed block chooses for that block, alone or with
 * every block in its arguments and branches. The menu
 * of a block in the palette chooses for every block of that kind already in the project, in every sprite, or
 * for those placed from the palette from now on.
 *
 * - `inline`: in holes inside the block, as Scratch does.
 * - `external`: each argument on a line of its own, plugged into the right edge, as Blockly's external inputs.
 * - `auto`: `external` while its arguments are nested or it would be hard to read inline, and `inline`
 *   otherwise. The default, which leaves nothing in the project.
 *
 * Only the drawing changes. The choice is an attribute of the block's mutation, as a hat's fold and lock are,
 * so it is saved in the project and goes along with copies. What new blocks start with is the author's
 * preference and stays in the browser. ScratchBlocks' own drawing is still used for
 * everything but the lines of an external block, whose place it draws as one empty row.
 */
export type ArgumentLayout = 'inline' | 'auto' | 'external';

export {argumentLayoutAttribute};
const changeElement = 'twPlusArgumentLayout';
const defaultsKey = 'tw-plus-argument-layout-defaults';

/** What a block that says nothing about its layout gets. */
export const defaultArgumentLayout: ArgumentLayout = 'auto';

/**
 * What `auto` connects on the right. Reaching any one of these is enough. A depth of 2 is a nested argument.
 * The width counts only when an argument holds a block with arguments: words and plain values stay one sentence.
 */
export const autoLayoutLimits = {arguments: 4, depth: 2, width: 480} as const;

export function readArgumentLayout(value: unknown): ArgumentLayout {
    return value === 'inline' || value === 'external' ? value : defaultArgumentLayout;
}

export function needsExternal({count, depth, width}: {count: number; depth: number; width: number}) {
    return count >= autoLayoutLimits.arguments || depth >= autoLayoutLimits.depth ||
        (depth > 0 && width > autoLayoutLimits.width);
}

/**
 * Whether the words between two arguments name the one after them: `に、y座標を`, `초 동안 x:`.
 * Words such as `から` or `を` only say what the one before them is.
 */
export function namesNextArgument(words: string) {
    return /[:：]\s*$|[、，,]\s*\S/.test(words);
}

type Blockly = any;
interface Line {
    /** The fields before the argument, in the order they are drawn. */
    fields: Blockly[][];
    value?: Blockly;
    height: number;
    /** From the top of the line to the middle of its label. */
    base: number;
    /** From the top of the plugged block to the middle of its first line. */
    lead: number;
    size: {width: number; height: number};
}

/** How far a plugged block's left end goes into the block that holds it. */
const socketDepth = 12;
/** The blocks that define a custom block. Their arguments are its parameters. */
const definitionTypes = new Set(['procedures_prototype', 'procedures_definition', 'procedures_declaration']);
/** The largest rounding or slant of an external reporter's left end. */
const maxCap = 20;

const labels = {
    ja: {title: '引数の表示', inline: 'Scratch式（ブロックの中）', auto: '自動', external: '右につなぐ',
        nested: (count: number) => `このブロックと中のすべて（${count}個）`, only: 'このブロックだけ',
        existing: (count: number) => `作品内の既存のブロックすべてに適用（${count}個）`, fresh: 'これから置くブロックに適用'},
    en: {title: 'Argument layout', inline: 'Inside the block (Scratch style)', auto: 'Automatic', external: 'Connected on the right',
        nested: (count: number) => `This block and all inside it (${count})`, only: 'This block only',
        existing: (count: number) => `Apply to all existing blocks in the project (${count})`, fresh: 'Apply to blocks placed from now on'}
};

export interface ArgumentLayoutVM {
    blockListener?: unknown;
    editingTarget: Target | null;
    runtime: {targets: Target[]; emitProjectChanged(): void; getTargetById(id: string): Target | undefined};
}

interface Target {
    id: string;
    isOriginal?: boolean;
    blocks: {_blocks: Record<string, any>};
}

/** A block of a sprite and the layout it gets. Written as JSON in the undo event. */
type Change = [targetId: string, blockId: string, layout: ArgumentLayout];

/** Blocks of one opcode are not all one kind: a call is known by the custom block or function it calls. */
export function kindOf(opcode: string, mutation?: {proccode?: unknown; blockInfo?: any}) {
    let info = mutation?.blockInfo;
    if (typeof info === 'string') {
        try {
            info = JSON.parse(info);
        } catch {
            info = undefined;
        }
    }
    const name = mutation?.proccode ?? info?.namedFunction?.name;
    return typeof name === 'string' ? `${opcode} ${name}` : opcode;
}

function browserStorage() {
    try {
        return globalThis.localStorage;
    } catch {
        return undefined; // Blocked storage: the preference then lasts until the page closes.
    }
}

function readDefaults(storage: Pick<Storage, 'getItem'> | undefined) {
    try {
        const saved = JSON.parse(storage?.getItem(defaultsKey) ?? '{}');
        return new Map(Object.entries(saved ?? {}).map(([kind, layout]) => [kind, readArgumentLayout(layout)] as const));
    } catch {
        return new Map<string, ArgumentLayout>();
    }
}

export function installArgumentLayout(vm: ArgumentLayoutVM, blocks: Blockly, {getLocale = () => 'en', storage = browserStorage()}: {
    getLocale?(): string;
    storage?: Pick<Storage, 'getItem' | 'setItem'>;
} = {}) {
    const {BlockSvg, Events, Xml} = blocks;
    const prototype = BlockSvg.prototype;
    const layouts = new WeakMap<object, ArgumentLayout>();
    const drawn = new WeakMap<object, Line[]>();
    const defaults = readDefaults(storage);
    let placing = false;
    const undo: (() => void)[] = [];

    function patch(owner: Blockly, name: string, make: (original: Function) => Function) {
        const original = owner[name];
        const patched = make(original);
        owner[name] = patched;
        undo.push(() => {if (owner[name] === patched) owner[name] = original;});
    }

    const valueInputs = (block: Blockly) => block.inputList.filter(input => input.type === blocks.INPUT_VALUE && input.isVisible());
    const hasArguments = (block: Blockly) => !block.isShadow() && !definitionTypes.has(block.type) && valueInputs(block).length > 0;
    const supports = (block: Blockly) => !block.isInFlyout && hasArguments(block);
    const layoutOf = (block: Blockly) => layouts.get(block) ?? defaultArgumentLayout;
    /** How deep blocks with arguments go in a block's arguments. One without any, such as a variable, reads as a value. */
    const depthOf = (block: Blockly): number => Math.max(0, ...valueInputs(block).map(input => {
        const child = input.connection.targetBlock();
        return child && hasArguments(child) ? 1 + depthOf(child) : 0;
    }));

    // Drawing

    const isLabel = (field: Blockly) => !(field instanceof blocks.FieldImage) &&
        !(blocks.FieldVerticalSeparator && field instanceof blocks.FieldVerticalSeparator);

    /**
     * Which words go with which argument. Usually the words before it: `glide (1) secs to x: (0)`.
     * Where a block starts with an argument and ends with words, as most do in Japanese, the words after
     * it say what it is: `(hello) を (2) 秒言う`. Where the words between two arguments also name the
     * next one, the lines keep the order of the sentence: `(1) 秒でx座標を (0) に、y座標を (0) に変える`.
     */
    function wordsOf(row: Blockly[]): Pick<Line, 'fields' | 'value'>[] {
        const lines: Pick<Line, 'fields' | 'value'>[] = [{fields: []}];
        for (const input of row) {
            lines.at(-1)!.fields.push(input.fieldRow);
            if (input.type !== blocks.INPUT_VALUE) continue;
            lines.at(-1)!.value = input;
            lines.push({fields: []});
        }
        const words = (line: Pick<Line, 'fields'>) => line.fields.flat().some(isLabel);
        const last = lines.pop()!;
        if (!words(last)) return lines;
        const names = (line: Pick<Line, 'fields'>) => namesNextArgument(
            line.fields.flat().filter(field => field instanceof blocks.FieldLabel).map(field => field.getText()).join(' '));
        if (words(lines[0]) || lines.slice(1).some(names)) return [...lines, last];
        return lines.map(({fields, value}, index) =>
            ({value, fields: [...(index ? [] : fields), ...(lines[index + 1] ?? last).fields]}));
    }

    function linesOf(block: Blockly, row: Blockly[]): Line[] {
        return wordsOf(row).map(({fields, value}, index) => {
            const minimum = index || block.outputConnection ? BlockSvg.MIN_BLOCK_Y_REPORTER :
                BlockSvg.MIN_BLOCK_Y + (block.isScratchExtension ? 2 * BlockSvg.GRID_UNIT : 0);
            const tallest = Math.max(0, ...fields.flat().map(field => field.getSize().height));
            const child = value?.connection.targetBlock();
            const size = child ? child.getHeightWidth() :
                {height: value ? BlockSvg.INPUT_SHAPE_HEIGHT : 0, width: value?.renderWidth ?? 0};
            const lead = (child && drawn.get(child)?.[0].base) ?? size.height / 2;
            const padding = value ? BlockSvg.INLINE_PADDING_Y : 0;
            const base = Math.max(minimum / 2, tallest / 2, lead + padding);
            return {fields, value, base, lead, size,
                height: Math.max(minimum, base + tallest / 2, base - lead + size.height + padding)};
        });
    }

    patch(prototype, 'renderCompute_', original => function (this: Blockly, iconWidth: number) {
        const rows = original.call(this, iconWidth);
        drawn.delete(this);
        const layout = layoutOf(this);
        const row = rows[0];
        // Inputs below a branch stay as they are.
        if (layout === 'inline' || !supports(this) || row?.type !== BlockSvg.INLINE) return rows;
        const values = row.filter(input => input.type === blocks.INPUT_VALUE);
        if (!values.length) return rows;
        if (layout === 'auto' && !needsExternal({count: values.length, depth: depthOf(this),
            width: row.reduce((sum, input) => sum + input.fieldWidth + input.renderWidth + BlockSvg.SEP_SPACE_X, 0)})) return rows;
        const lines = linesOf(this, row);
        drawn.set(this, lines);
        const height = lines.reduce((sum, line) => sum + line.height, 0);
        rows.bottomEdge += height - row.height;
        rows[0] = Object.assign([], {type: row.type, height, paddingStart: 0, paddingEnd: 0,
            statementNotchAtBottom: row.statementNotchAtBottom});
        return rows;
    });

    patch(prototype, 'computeOutputPadding_', original => function (this: Blockly, rows: Blockly) {
        original.call(this, rows);
        const shape = this.getOutputShape();
        const row = rows[0];
        if (rows.length !== 1 || !this.outputConnection || this.isShadow() || !row.length) return;
        // The straight sides of an external block do not follow the rounded or slanted ends of this one.
        const radius = row.height / 2;
        const corner = Math.min(radius, maxCap + BlockSvg.INLINE_PADDING_Y);
        const room = BlockSvg.GRID_UNIT + (shape === blocks.OUTPUT_SHAPE_HEXAGONAL ? radius - corner :
            radius - Math.sqrt(radius ** 2 - (radius - corner) ** 2));
        const external = (input: Blockly) => drawn.has(input.connection?.targetBlock() ?? this);
        if (!row[0].fieldRow.length && external(row[0])) row.paddingStart = Math.max(row.paddingStart, room);
        if (external(row.at(-1))) row.paddingEnd = Math.max(row.paddingEnd, room);
    });

    patch(prototype, 'renderDrawTop_', original => function (this: Blockly, ...args: unknown[]) {
        // A tall reporter would otherwise get an end as deep as half its height.
        if (drawn.has(this) && this.edgeShape_) this.edgeShapeWidth_ = Math.min(this.edgeShapeWidth_, maxCap);
        return original.apply(this, args);
    });

    patch(prototype, 'renderDrawRight_', original => function (this: Blockly, steps: unknown[], rows: Blockly, iconWidth: number) {
        const lines = drawn.get(this);
        if (!lines) return original.call(this, steps, rows, iconWidth);
        const {edgeShape_: shape, edgeShapeWidth_: cap} = this;
        const start = !shape ? BlockSvg.SEP_SPACE_X :
            shape === blocks.OUTPUT_SHAPE_HEXAGONAL ? cap : cap / 2 + BlockSvg.GRID_UNIT / 2;
        let top = 0;
        let right = 0;
        const middles = lines.map(({fields, value, base, height}, index) => {
            const middle = top + base;
            let x = start + (index ? 0 : Math.abs(iconWidth));
            for (const fieldRow of fields) x = this.renderFields_(fieldRow, x, middle);
            right = Math.max(right, value ? x + socketDepth : x);
            top += height;
            return middle;
        });
        rows.rightEdge = Math.max(rows.rightEdge, right);
        const x = rows.rightEdge - socketDepth;
        let width = rows.rightEdge;
        lines.forEach(({value, lead, size}, index) => {
            if (!value) return;
            const y = middles[index] - lead + size.height / 2;
            value.connection.setOffsetInBlock(this.RTL ? -x : x, y);
            this.renderInputShape_(value, x, y);
            width = Math.max(width, x + size.width);
        });
        // The right edge is straight, so that every argument plugs into the same line.
        this.edgeShape_ = null;
        this.edgeShapeWidth_ = 0;
        let bottom: number;
        try {
            bottom = original.call(this, steps, rows, iconWidth);
        } finally {
            this.edgeShape_ = shape;
            this.edgeShapeWidth_ = cap;
        }
        if (shape) steps.push(BlockSvg.BOTTOM_RIGHT_CORNER);
        this.width = Math.max(this.width, width);
        // The line to a comment starts beside the arguments, not across them.
        rows.rightEdge = this.width;
        return bottom;
    });

    patch(prototype, 'renderDrawLeft_', original => function (this: Blockly, steps: unknown[]) {
        if (!drawn.has(this) || !this.edgeShape_) return original.call(this, steps);
        this.outputConnection.setOffsetInBlock(0, this.height / 2);
        const cap = this.edgeShapeWidth_;
        const side = `v ${2 * cap - this.height}`;
        steps.push(this.edgeShape_ === blocks.OUTPUT_SHAPE_HEXAGONAL ? `l ${-cap} ${-cap} ${side} l ${cap} ${-cap} z` :
            `a ${cap} ${cap} 0 0 1 ${-cap} ${-cap} ${side} a ${cap} ${cap} 0 0 1 ${cap} ${-cap} z`);
    });

    // The choice in copies, undone deletions, and what the VM hands over

    const mutationIn = (element: Element) =>
        Array.from(element.children).find(child => child.localName.toLowerCase() === 'mutation');

    const kindIn = (type: string, mutation: Element | undefined) => kindOf(type, {
        proccode: mutation?.getAttribute('proccode') ?? undefined, blockInfo: mutation?.getAttribute('blockInfo') ?? undefined});
    const kindOfBlock = (block: Blockly) => kindIn(block.type, mutationIn(Xml.blockToDom(block)));

    patch(blocks.Flyout.prototype, 'placeNewBlock_', original => function (this: unknown, ...args: unknown[]) {
        placing = true;
        try {
            return original.apply(this, args);
        } finally {
            placing = false;
        }
    });

    patch(Xml, 'blockToDom', original => function (this: unknown, block: Blockly, ...rest: unknown[]) {
        const element: Element = original.call(this, block, ...rest);
        let mutation = mutationIn(element);
        const layout = placing && block.isInFlyout && hasArguments(block) ? defaults.get(kindIn(block.type, mutation)) ?? defaultArgumentLayout :
            layoutOf(block);
        if (layout === defaultArgumentLayout) return element;
        if (!mutation) {
            mutation = element.ownerDocument.createElementNS(element.namespaceURI, 'mutation');
            element.prepend(mutation);
        }
        mutation.setAttribute(argumentLayoutAttribute, layout);
        return element;
    });

    patch(Xml, 'domToBlockHeadless_', original => function (this: unknown, element: Element, ...rest: unknown[]) {
        const block = original.call(this, element, ...rest);
        const layout = readArgumentLayout(mutationIn(element)?.getAttribute(argumentLayoutAttribute));
        if (block && layout !== defaultArgumentLayout) layouts.set(block, layout);
        return block;
    });

    // An edit of a function replaces the whole mutation of its calls in the VM.
    patch(Events, 'fire', original => function (this: unknown, event: Blockly) {
        if (event.type === 'change' && event.element === 'mutation' && typeof event.newValue === 'string') {
            const block = blocks.Workspace.getById(event.workspaceId)?.getBlockById(event.blockId);
            const layout = block ? layoutOf(block) : defaultArgumentLayout;
            if (layout !== defaultArgumentLayout && !event.newValue.includes(argumentLayoutAttribute)) {
                event.newValue = event.newValue.replace(/^<mutation\b/, `$& ${argumentLayoutAttribute}="${layout}"`);
            }
        }
        return original.call(this, event);
    });

    // Choosing

    /** Inner blocks first, each once: a block is drawn from the sizes of those in it. */
    function redraw(roots: Iterable<Blockly>) {
        for (const root of roots) for (const block of root.getDescendants(false).reverse()) block.render(false);
    }

    /** Give blocks their layouts, in the project and where they are drawn, as one step of the workspace's undo. */
    function apply(workspace: Blockly, changes: Change[], source?: Blockly) {
        const before: Change[] = [];
        const done: Change[] = [];
        const roots = new Set<Blockly>();
        const elsewhere = new Set<Target>();
        for (const [targetId, blockId, layout] of changes) {
            const target = vm.runtime.getTargetById(targetId);
            const saved = target?.blocks._blocks[blockId];
            const old = readArgumentLayout(saved?.mutation?.[argumentLayoutAttribute]);
            if (!saved || old === layout) continue;
            before.push([targetId, blockId, old]);
            done.push([targetId, blockId, layout]);
            setBlockAttribute(saved, argumentLayoutAttribute, layout === defaultArgumentLayout ? undefined : layout);
            const block = target === vm.editingTarget ? workspace.getBlockById(blockId) : undefined;
            if (!block) {
                elsewhere.add(target);
                continue;
            }
            if (layout === defaultArgumentLayout) layouts.delete(block);
            else layouts.set(block, layout);
            roots.add(block.getRootBlock());
        }
        if (!done.length) return;
        redraw(roots);
        if (roots.size) blocks.resizeSvgContents(workspace);
        const event = new Events.Change(source ?? null, changeElement, null, '', '');
        Object.assign(event, {workspaceId: workspace.id, group: Events.getGroup(), recordUndo: Events.recordUndo,
            element: changeElement, name: null, oldValue: JSON.stringify(before), newValue: JSON.stringify(done)});
        Events.fire(event);
        vm.runtime.emitProjectChanged();
        if (elsewhere.size) refreshExternalBlockViews(vm, Array.from(elsewhere));
    }

    patch(Events.Change.prototype, 'run', original => function (this: Blockly, forward: boolean) {
        if (this.element !== changeElement) return original.call(this, forward);
        apply(this.getEventWorkspace_(), JSON.parse(forward ? this.newValue : this.oldValue));
    });

    function edit(workspace: Blockly, changes: Change[], source?: Blockly) {
        const group = Events.getGroup();
        Events.setGroup(true);
        try {
            apply(workspace, changes, source);
        } finally {
            Events.setGroup(group || false);
        }
    }

    function setDefault(kind: string, layout: ArgumentLayout) {
        if (layout === defaultArgumentLayout) defaults.delete(kind);
        else defaults.set(kind, layout);
        try {
            storage?.setItem(defaultsKey, JSON.stringify(Object.fromEntries(defaults)));
        } catch { /* The preference then lasts until the page closes. */ }
    }

    /** Every placed block of a kind, in every sprite. */
    const placed = (kind: string) => vm.runtime.targets.filter(target => target.isOriginal !== false).flatMap(target =>
        Object.values(target.blocks._blocks).filter(block => !block.shadow && kindOf(block.opcode, block.mutation) === kind)
            .map(block => [target.id, block.id] as const));

    const choices = ['inline', 'external', 'auto'] as const;
    const icons = {inline: 'argumentInline', external: 'argumentExternal', auto: 'argumentAuto'};

    /** A block and those in its arguments and branches, but not the ones that follow it. */
    const withInner = (block: Blockly): Blockly[] => [block, ...block.inputList.flatMap(input =>
        input.connection?.targetBlock()?.getDescendants(false) ?? [])].filter(hasArguments);

    function blockChoices(block: Blockly, text: typeof labels.ja) {
        const inner = withInner(block);
        const give = (blocksToChange: Blockly[], layout: ArgumentLayout, source?: Blockly) => {
            const target = vm.editingTarget;
            if (target) edit(block.workspace, blocksToChange.map((item): Change => [target.id, item.id, layout]), source);
        };
        return choices.map(layout => ({text: text[layout], twPlusMenuIcon: icons[layout], enabled: true,
            checked: layoutOf(block) === layout, callback() {}, children: [
                {text: text.nested(inner.length), enabled: inner.length > 1, callback: () => give(inner, layout)},
                {text: text.only, enabled: true, callback: () => give([block], layout, block)}
            ]}));
    }

    function paletteChoices(block: Blockly, workspace: Blockly, text: typeof labels.ja) {
        const kind = kindOfBlock(block);
        const count = placed(kind).length;
        return choices.map(layout => ({text: text[layout], twPlusMenuIcon: icons[layout], enabled: true, callback() {}, children: [
            {text: text.existing(count), enabled: count > 0,
                callback: () => edit(workspace, placed(kind).map(([target, id]): Change => [target, id, layout]))},
            {text: text.fresh, enabled: true, checked: (defaults.get(kind) ?? defaultArgumentLayout) === layout,
                callback: () => setDefault(kind, layout)}
        ]}));
    }

    patch(prototype, 'showContextMenu_', original => function (this: Blockly, event: unknown) {
        const workspace = this.isInFlyout ? this.workspace.targetWorkspace : this.workspace;
        if (!workspace || workspace.options.readOnly || !hasArguments(this) || !isCodeWorkspace(vm, workspace)) {
            return original.call(this, event);
        }
        const text = /^ja(?:-|$)/i.test(getLocale()) ? labels.ja : labels.en;
        // The item itself shows the layout in use: the block's, or the one new blocks of this kind get.
        const current = this.isInFlyout ? defaults.get(kindOfBlock(this)) ?? defaultArgumentLayout : layoutOf(this);
        const twPlusSubmenu = this.isInFlyout ? paletteChoices(this, workspace, text) : blockChoices(this, text);
        const owned = Object.prototype.hasOwnProperty.call(this, 'customContextMenu');
        const custom = this.customContextMenu;
        this.customContextMenu = function (options: unknown[]) {
            custom?.call(this, options);
            options.push({text: text.title, enabled: true, callback() {}, twPlusMenuIcon: icons[current],
                _twPlusMenuRole: 'argumentLayout', twPlusSubmenu});
        };
        try {
            return original.call(this, event);
        } finally {
            if (owned) this.customContextMenu = custom;
            else delete this.customContextMenu;
        }
    });

    // A project may have been drawn before this was installed.
    for (const workspace of Object.values<Blockly>(blocks.Workspace.WorkspaceDB_ ?? {})) {
        if (!workspace.rendered || !isCodeWorkspace(vm, workspace)) continue;
        const roots = new Set<Blockly>();
        for (const block of workspace.getAllBlocks()) {
            const layout = readArgumentLayout(vm.editingTarget?.blocks._blocks[block.id]?.mutation?.[argumentLayoutAttribute]);
            if (layout !== defaultArgumentLayout) layouts.set(block, layout);
            if (layout === 'external' || (layout === 'auto' && supports(block) && needsExternal({
                count: valueInputs(block).length, depth: depthOf(block), width: block.width}))) roots.add(block.getRootBlock());
        }
        if (!roots.size) continue;
        redraw(roots);
        blocks.resizeSvgContents(workspace);
    }

    return {
        layoutOf,
        dispose() {
            for (const restore of undo.splice(0).reverse()) restore();
        }
    };
}

/** Offer the choice once ScratchBlocks has loaded. This takes the context the GUI hands to the host's `attachToWorkspace`. */
export function attachArgumentLayout({vm, getBlockly, getLocale, onError = error => console.error(error)}: {
    vm: ArgumentLayoutVM;
    getBlockly(): Blockly | Promise<Blockly>;
    getLocale?(): string;
    onError?: (error: unknown) => void;
}) {
    let disposed = false;
    let installed: ReturnType<typeof installArgumentLayout> | undefined;
    const ready = Promise.resolve().then(getBlockly).then(blocks => {
        if (!disposed) installed = installArgumentLayout(vm, blocks, {getLocale});
    }).catch(onError);
    return {
        ready,
        dispose() {
            disposed = true;
            installed?.dispose();
            installed = undefined;
        }
    };
}
