// SPDX-License-Identifier: MPL-2.0
/**
 * Tidying the code area: the blocks no hat runs, and the variables and lists no block uses.
 *
 * A stack runs only from a hat at its top. A stack whose top block can join a stack above it or an input
 * (a command or a reporter left on its own) never runs, so it can be deleted without changing what the
 * project does. Function definitions and extension and test hats have neither connection and stay.
 *
 * Each deletion is one Blockly event group, so one undo brings it all back.
 */

export interface TidyBlock {
    id: string;
    isShadow(): boolean;
    previousConnection?: unknown;
    outputConnection?: unknown;
    getDescendants(ordered: boolean): TidyBlock[];
    dispose(healStack: boolean, animate?: boolean): void;
}

export interface TidyVariable {
    getId(): string;
    name: string;
    type: string;
    isLocal?: boolean;
}

export interface TidyWorkspace {
    getTopBlocks(ordered: boolean): TidyBlock[];
    getVariablesOfType(type: string): TidyVariable[];
    getVariableUsesById(id: string): unknown[];
    deleteVariableById(id: string): void;
}

export interface TidyEvents {
    setGroup(group: string | boolean): void;
}

/** What another sprite reads of this one through the "of" sensing block, by variable name. */
export interface TidyProject {
    runtime?: {targets?: readonly TidyTarget[]};
}

interface TidyTarget {
    isStage?: boolean;
    getName?(): string;
    sprite?: {name?: string};
    blocks?: {_blocks?: Record<string, {opcode?: string; fields?: Record<string, {value?: unknown}>;
        inputs?: Record<string, {block?: string | null; shadow?: string | null}>}>};
}

/** The top-level stacks no hat starts: their top block joins a stack or an input. */
export function unattachedStacks(workspace: TidyWorkspace): TidyBlock[] {
    return workspace.getTopBlocks(false).filter(block =>
        !block.isShadow() && Boolean(block.previousConnection || block.outputConnection));
}

/** The blocks the stacks hold, not counting the shadow blocks inside inputs. */
export function countBlocks(stacks: readonly TidyBlock[]): number {
    return stacks.reduce((count, stack) => count + stack.getDescendants(false).filter(block => !block.isShadow()).length, 0);
}

/** Delete every stack no hat starts, as one undoable edit. Returns how many blocks went. */
export function deleteUnattachedBlocks(workspace: TidyWorkspace, events: TidyEvents): number {
    const stacks = unattachedStacks(workspace);
    const count = countBlocks(stacks);
    if (!stacks.length) return 0;
    events.setGroup(true);
    try {
        for (const stack of stacks) stack.dispose(false, false);
    } finally {
        events.setGroup(false);
    }
    return count;
}

/**
 * The names of this sprite's variables that other sprites read through the "of" sensing block
 * ("my variable of Sprite1"). Such a variable has no use in this sprite's own code but is still used.
 */
export function readElsewhere(project: TidyProject | undefined, target: TidyTarget | undefined): Set<string> {
    const names = new Set<string>();
    const spriteName = target?.sprite?.name ?? target?.getName?.();
    if (!spriteName || target?.isStage) return names;
    for (const other of project?.runtime?.targets ?? []) {
        const blocks = other.blocks?._blocks ?? {};
        for (const block of Object.values(blocks)) {
            if (block.opcode !== 'sensing_of') continue;
            const menuId = block.inputs?.OBJECT?.block ?? block.inputs?.OBJECT?.shadow;
            const menu = menuId ? blocks[menuId] : undefined;
            const property = block.fields?.PROPERTY?.value;
            if (menu?.fields?.OBJECT?.value === spriteName && typeof property === 'string') names.add(property);
        }
    }
    return names;
}

/** This sprite's own variables and lists that no block uses, here or through another sprite's "of" block. */
export function unusedLocalVariables(workspace: TidyWorkspace, usedElsewhere: ReadonlySet<string> = new Set()): TidyVariable[] {
    return ['', 'list'].flatMap(type => workspace.getVariablesOfType(type)).filter(variable =>
        variable.isLocal && !usedElsewhere.has(variable.name) && !workspace.getVariableUsesById(variable.getId()).length);
}

/** Delete this sprite's unused variables and lists, as one undoable edit. Returns how many went. */
export function deleteUnusedLocalVariables(workspace: TidyWorkspace, events: TidyEvents,
    usedElsewhere: ReadonlySet<string> = new Set()): number {
    const unused = unusedLocalVariables(workspace, usedElsewhere);
    if (!unused.length) return 0;
    events.setGroup(true);
    try {
        for (const variable of unused) workspace.deleteVariableById(variable.getId());
    } finally {
        events.setGroup(false);
    }
    return unused.length;
}

/** The background menu's label for deleting the stacks no hat starts. */
export function unattachedLabel(count: number, locale: string): string {
    if (/^ja(?:-|$)/i.test(locale)) return `ハットにつながっていないブロックを削除（${count}個）`;
    return count === 1 ? 'Delete 1 block not under a hat' : `Delete ${count} blocks not under a hat`;
}
