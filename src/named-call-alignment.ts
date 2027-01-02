import {isCodeWorkspace} from './code-workspace-registry.ts';
import {refreshExternalBlockViews} from './index.ts';
import {installNamedArgumentBlocks} from './named-argument-blocks.ts';
import {callsInnerFirst, contentsOf, readCallInfo, reshapeCall, shapeKey, type CallBlockInfo, type Renames, type VmBlock} from './named-call-plan.ts';

/**
 * Keep placed call blocks of `turbowarp-named-functions` in step with the function definitions.
 *
 * The extension says on the runtime which blocks call each function now. When the arguments of a function
 * change, every call to it is made again with the new inputs, in every sprite:
 *
 * - In the sprite the code area shows, on Blockly's workspace and in the undo group of the edit that
 *   changed the definition, so one undo takes back both.
 * - In the others, on a workspace that is not shown, whose events go to the VM's blocks as an edit's do.
 *   Undoing the definition changes the arguments again, so these calls are put back from what they
 *   were, if nobody edited them since.
 *
 * What a call holds for an argument stays with it when only its name changed, as far as the extension can tell.
 *
 * Blocks that start a function without waiting are calls here too, where the extension offers them.
 *
 * Calls of a function with a unique id are left alone: the extension makes those follow, and a function without
 * an id may have the same name.
 *
 * Only a change of the arguments starts this. A project that is opened with calls that do not fit keeps
 * them until then, so opening a project never edits it.
 */

const CALL_BLOCKS_PORT = Symbol.for('@kubohiroya/turbowarp-named-functions/call-blocks/v1');

interface CallBlocksPort {
    readonly opcode: string;
    /** With the blocks that start a function without waiting. Offered since named-functions 0.36.1. */
    readonly opcodes?: readonly string[];
    callBlocks(targetId: string, opcode?: string): unknown[];
    /** Offered since named-functions 0.16.0: which arguments only changed their name. */
    renamedArguments?(functionName: string, before: string[], after: string[]): Renames;
}

interface Target {
    id: string;
    isOriginal?: boolean;
    comments: Record<string, unknown>;
    blocks: {
        _blocks: Record<string, VmBlock>;
        blockToXML(id: string, comments: object): string;
        blocklyListen(event: unknown): void;
    };
}

export interface CallAlignmentVM {
    editingTarget: Target | null;
    blockListener?: unknown;
    runtime: {
        targets: Target[];
        on(event: string, listener: () => void): void;
        removeListener(event: string, listener: () => void): void;
    };
    on(event: string, listener: () => void): void;
    removeListener(event: string, listener: () => void): void;
}

type Blockly = any;

/** One call made again: the XML before and after, and the blocks put beside it. */
interface Step {
    id: string;
    before: Element;
    after: Element;
    left: {id: string; xml: Element; x: number; y: number}[];
    beforeKey: string;
    afterKey: string;
    name: string;
}

/** The steps of one change in one sprite, with the contents of all of their blocks on either side. */
interface Change {
    steps: Step[];
    before: string;
    after: string;
}

const changeLimit = 50;
/** Undo, code windows and shared tabs deliver an edit in parts; the calls may be among them. */
const settleDelay = 100;
const editingPoll = 50;

/**
 * Take the comments off a block and everything in it, to put them on the blocks made in their place.
 * Blockly leaves the comments out of the record of a deleted block, and shows those of a new one a moment
 * later as an edit of its own. As edits of their own here, undo and redo bring them back with the rest.
 */
function takeComments(block: Blockly) {
    const taken = block.getDescendants(false).flatMap((owner: Blockly) => {
        const {comment} = owner;
        if (!comment || typeof comment !== 'object') return [];
        const {x, y} = comment.getXY();
        const {width, height} = comment.getHeightWidth();
        const data = {owner: owner.id, id: comment.id, text: comment.getText(), minimized: comment.isMinimized(), x, y, width, height};
        comment.dispose();
        return [data];
    });
    return (workspace: Blockly) => {
        for (const {owner, id, text, minimized, x, y, width, height} of taken) {
            const block = workspace.getBlockById(owner);
            // Redoing the creation of a comment leaves its text out, so the text is a change after it.
            block.setCommentText('', id, x, y, minimized);
            block.comment.setText(text);
            block.comment.setSize(width, height);
        }
    };
}

/** Replace a block by `xml` where it is, with blocks beside it to remove first or to add. */
function replaceBlock(blocks: Blockly, workspace: Blockly, id: string, xml: Element, remove: string[], add: Step['left']) {
    const block = workspace.getBlockById(id);
    const parent = block.outputConnection.targetConnection;
    const {x, y} = block.getRelativeToSurfaceXY();
    // The covered default of the input stays covered: do not let it show up in between.
    const covered = parent?.getShadowDom();
    parent?.setShadowDom(null);
    for (const other of remove) workspace.getBlockById(other)?.dispose(false);
    block.dispose(false);
    const made = blocks.Xml.domToBlock(xml.cloneNode(true), workspace);
    if (parent) {
        parent.connect(made.outputConnection);
        parent.setShadowDom(covered);
    } else made.moveBy(x, y);
    for (const beside of add) blocks.Xml.domToBlock(beside.xml.cloneNode(true), workspace).moveBy(beside.x, beside.y);
}

/** A function has a block of each kind. */
const blockKey = (opcode: string, name: string) => JSON.stringify([opcode, name]);

const argumentNames = ({namedFunction: {parameters}}: CallBlockInfo) => parameters.map(({name}) => name);

/** Give a call the shape of `info`. Returns what was done, or null when there is nothing to do. */
function alignCall(blocks: Blockly, workspace: Blockly, id: string, info: CallBlockInfo, port?: CallBlocksPort): Step | null {
    const block = workspace.getBlockById(id);
    if (!block) return null;
    const putComments = takeComments(block);
    const before: Element = blocks.Xml.blockToDom(block);
    const own = readCallInfo(Array.from(before.children)
        .find(child => child.localName.toLowerCase() === 'mutation')?.getAttribute('blockInfo'));
    const renames = own && port?.renamedArguments?.(info.namedFunction.name, argumentNames(own), argumentNames(info));
    const reshaped = reshapeCall(before, info, renames ?? [], pluggedId => {
        const accepted = workspace.getBlockById(pluggedId)?.outputConnection?.check_;
        return !accepted || accepted.includes('Boolean');
    });
    if (!reshaped) {
        putComments(workspace);
        return null;
    }
    before.removeAttribute('x');
    before.removeAttribute('y');
    const root = block.getRootBlock();
    const corner = root.getRelativeToSurfaceXY();
    // Without a drawing there is no width: leave room for a long script.
    const x = corner.x + (workspace.rendered ? root.getHeightWidth().width + 32 : 480);
    const y = workspace.rendered ? block.getRelativeToSurfaceXY().y : corner.y;
    const step: Step = {
        id, before, after: reshaped.block, name: info.namedFunction.name, afterKey: shapeKey(info),
        beforeKey: shapeKey(own),
        left: reshaped.left.map((xml, index) => ({id: xml.getAttribute('id'), xml, x, y: y + index * 56}))
    };
    replaceBlock(blocks, workspace, id, step.after, [], step.left);
    putComments(workspace);
    return step;
}

export function installNamedCallAlignment(vm: CallAlignmentVM, blocks: Blockly, {
    onError = error => console.error(error)
}: {onError?: (error: unknown) => void} = {}) {
    const {runtime} = vm;
    // The arguments last seen for each function, from each sprite that calls one. A function that is gone
    // for a moment, such as while its definition is being moved, is remembered.
    let known = new WeakMap<Target, Map<string, string>>();
    let changes = new WeakMap<Target, Change[]>();
    let lastUndo: unknown;
    let queued = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let settling = false;
    let unrecorded = false;
    let disposed = false;

    const port = () => (runtime as unknown as Record<symbol, CallBlocksPort | undefined>)[CALL_BLOCKS_PORT];
    const codeWorkspace = () => Object.values<Blockly>(blocks.Workspace.WorkspaceDB_ ?? {})
        .find(workspace => workspace.rendered && !workspace.isFlyout && isCodeWorkspace(vm, workspace));
    const topUndo = () => codeWorkspace()?.undoStack_?.at(-1);

    const opcodesOf = ({opcode, opcodes}: CallBlocksPort) => opcodes ?? [opcode];

    /** The functions whose arguments changed, with their blocks, for every sprite that calls one of them. */
    function findChanges(calls: CallBlocksPort) {
        const opcodes = opcodesOf(calls);
        const found: {target: Target; infos: Map<string, CallBlockInfo>; seen: Map<string, string>}[] = [];
        for (const target of runtime.targets) {
            if (target.isOriginal === false) continue;
            const used = new Set(Object.values(target.blocks._blocks).map(block => block.opcode));
            const placed = opcodes.filter(opcode => used.has(opcode));
            if (!placed.length) continue;
            const infos = new Map<string, CallBlockInfo>();
            const seen = new Map(known.get(target));
            for (const opcode of placed) {
                for (const value of calls.callBlocks(target.id, opcode)) {
                    const info = readCallInfo(value);
                    if (!info || info.namedFunction.id !== undefined) continue;
                    const block = blockKey(opcode, info.namedFunction.name);
                    const key = shapeKey(info);
                    if (seen.has(block) && seen.get(block) !== key) infos.set(block, info);
                    seen.set(block, key);
                }
            }
            if (infos.size) found.push({target, infos, seen});
            else known.set(target, seen);
        }
        return found;
    }

    /** The calls of a sprite that do not fit, inner ones first. */
    const outdated = (target: Target, opcodes: readonly string[], infos: Map<string, CallBlockInfo>) =>
        callsInnerFirst(target.blocks._blocks, opcodes).flatMap(block => {
            const own = readCallInfo(block.mutation?.blockInfo);
            const info = own && own.namedFunction.id === undefined ? infos.get(blockKey(block.opcode, own.namedFunction.name)) : undefined;
            return info && shapeKey(own) !== shapeKey(info) ? {id: block.id, info} : [];
        });

    /** Run `edit` on a workspace with these scripts of a sprite that is not drawn, and send its events to the VM. */
    function editHidden(target: Target, ids: string[], edit: (workspace: Blockly) => void) {
        const vmBlocks = target.blocks._blocks;
        const rootOf = (id: string) => {
            let at = id;
            while (vmBlocks[at]?.parent) at = vmBlocks[at].parent;
            return at;
        };
        // Comments belong to the sprite, not to its blocks: keep them out, and tie them to the new blocks.
        const comments = Object.fromEntries(Object.keys(target.comments).map(id => [id, {toXML: () => ''}]));
        const commented = Object.values(vmBlocks).flatMap(({id, comment}) => comment ? [[id, comment]] : []);
        const workspace = new blocks.Workspace();
        // Only a drawn workspace has this, which connecting blocks calls to redraw custom reporters.
        workspace.procedureReturnsWillChange ??= () => {};
        const {Events, Xml} = blocks;
        // Whatever the code area still has to send belongs before this.
        Events.fireNow_();
        const group = Events.getGroup();
        try {
            Events.disable();
            try {
                for (const id of new Set(ids.filter(id => vmBlocks[id]).map(rootOf))) {
                    const xml = Xml.textToDom(`<xml xmlns="http://www.w3.org/1999/xhtml">${target.blocks.blockToXML(id, comments)}</xml>`).firstElementChild;
                    Xml.domToBlock(xml, workspace).moveBy(Number(xml.getAttribute('x')) || 0, Number(xml.getAttribute('y')) || 0);
                }
            } finally {
                Events.enable();
            }
            workspace.addChangeListener(event => target.blocks.blocklyListen(event));
            Events.setGroup(true);
            edit(workspace);
            Events.fireNow_();
        } finally {
            Events.setGroup(group || false);
            for (const [id, comment] of commented) if (vmBlocks[id]) vmBlocks[id].comment = comment;
            Events.disable();
            try {
                workspace.dispose();
            } finally {
                Events.enable();
            }
        }
    }

    const snapshot = (vmBlocks: Target['blocks']['_blocks'], steps: Step[]) => {
        const ids = new Set(steps.flatMap(({id, left}) => [id, ...left.map(beside => beside.id)]));
        return JSON.stringify(Array.from(ids).sort().map(id => contentsOf(vmBlocks, id)));
    };

    /** Put a sprite's calls back to what an earlier change found or made, if that is what is wanted now. */
    function stepBack(target: Target, wanted: {id: string; info: CallBlockInfo}[]) {
        const changed = changes.get(target) ?? [];
        for (let index = changed.length - 1; index >= 0; index--) {
            const {steps, before, after} = changed[index];
            const covers = (key: 'beforeKey' | 'afterKey') => wanted.length === steps.length && wanted.every(({id, info}) =>
                steps.some(step => step.id === id && step[key] === shapeKey(info)));
            const now = snapshot(target.blocks._blocks, steps);
            const ids = steps.flatMap(({id, left}) => [id, ...left.map(beside => beside.id)]);
            if (now === after && covers('beforeKey')) {
                editHidden(target, ids, workspace => {
                    for (const {id, before: xml, left} of steps.slice().reverse()) {
                        replaceBlock(blocks, workspace, id, xml, left.map(beside => beside.id), []);
                    }
                });
                return true;
            }
            if (now === before && covers('afterKey')) {
                editHidden(target, ids, workspace => {
                    for (const {id, after: xml, left} of steps) replaceBlock(blocks, workspace, id, xml, [], left);
                });
                return true;
            }
        }
        return false;
    }

    function alignHidden(target: Target, wanted: {id: string; info: CallBlockInfo}[]) {
        if (stepBack(target, wanted)) return;
        const steps: Step[] = [];
        const old = structuredClone(target.blocks._blocks);
        editHidden(target, wanted.map(({id}) => id), workspace => {
            for (const {id, info} of wanted) {
                const step = alignCall(blocks, workspace, id, info, port());
                if (step) steps.push(step);
            }
        });
        if (!steps.length) return;
        const list = changes.get(target) ?? [];
        list.push({steps, before: snapshot(old, steps), after: snapshot(target.blocks._blocks, steps)});
        changes.set(target, list.slice(-changeLimit));
    }

    /** `undo` is the event of the code area whose undo is to take the calls along, if the edit was made there. */
    function apply(opcodes: readonly string[], found: ReturnType<typeof findChanges>, undo?: {group?: string}) {
        const reloaded: Target[] = [];
        for (const {target, infos, seen} of found) {
            known.set(target, seen);
            const wanted = outdated(target, opcodes, infos);
            if (!wanted.length) continue;
            try {
                if (undo && target === vm.editingTarget) {
                    const {Events} = blocks;
                    const group = Events.getGroup();
                    undo.group ||= blocks.utils.genUid();
                    Events.setGroup(undo.group);
                    try {
                        for (const {id, info} of wanted) alignCall(blocks, codeWorkspace(), id, info, port());
                    } finally {
                        Events.fireNow_();
                        Events.setGroup(group || false);
                    }
                } else {
                    alignHidden(target, wanted);
                    reloaded.push(target);
                }
            } catch (error) {
                onError(error);
            }
        }
        if (reloaded.length) refreshExternalBlockViews(vm, reloaded);
    }

    const busy = () => blocks.WidgetDiv?.isVisible?.() || codeWorkspace()?.isDragging?.();

    function check(settled = false) {
        if (disposed) return;
        const calls = port();
        if (!calls) return;
        try {
            const found = findChanges(calls);
            if (!found.length) {
                unrecorded = false;
                lastUndo = topUndo();
                return;
            }
            // Text being typed is not a definition yet, and a dragged block must not be replaced.
            if (busy()) return wait(editingPoll);
            const undo = topUndo();
            const recorded = !unrecorded && undo && undo !== lastUndo && !codeWorkspace().redoStack_.length;
            if (!recorded && !settled) {
                unrecorded = true;
                return wait(settleDelay, true);
            }
            unrecorded = false;
            apply(opcodesOf(calls), found, recorded ? undo : undefined);
            lastUndo = topUndo();
        } catch (error) {
            onError(error);
        }
    }

    function wait(delay: number, settled = false) {
        if (timer !== undefined) return;
        settling = settled;
        timer = setTimeout(() => {
            timer = undefined;
            check(settled);
        }, delay);
    }

    // An edit without an undo group cannot be joined afterwards by who has already recorded it, such as
    // Workspace Hub. Give an edit of the extension's own blocks a group when it is made; typing is one.
    const {fire} = blocks.Events;
    let typing: {block: string; group: string} | undefined;
    const grouped = function (this: unknown, event: Blockly) {
        const opcode = port()?.opcode;
        if (opcode && event.type === 'change' && event.recordUndo && !event.group) {
            const block = blocks.Workspace.getById(event.workspaceId)?.getBlockById(event.blockId);
            const prefix = opcode.slice(0, opcode.lastIndexOf('_') + 1);
            if (block?.type.startsWith(prefix) || block?.getParent()?.type.startsWith(prefix)) {
                const open = blocks.WidgetDiv?.isVisible?.();
                event.group = open && typing?.block === event.blockId ? typing.group : blocks.utils.genUid();
                typing = open ? {block: event.blockId, group: event.group} : undefined;
            }
        }
        return fire.call(this, event);
    };
    blocks.Events.fire = grouped;

    // The change event arrives in the middle of a batch of edits: look once the batch is through.
    const changed = () => {
        if (settling && timer !== undefined) {
            // More of the same edit: wait for the last of it.
            clearTimeout(timer);
            timer = undefined;
            wait(settleDelay, true);
        }
        if (queued || timer !== undefined) return;
        queued = true;
        queueMicrotask(() => {
            queued = false;
            check();
        });
    };
    const loaded = () => {
        known = new WeakMap();
        changes = new WeakMap();
        changed();
    };
    // The code area shows another sprite, with that sprite's undo history.
    const shown = () => setTimeout(() => {
        if (!disposed) lastUndo = topUndo();
    });
    runtime.on('PROJECT_CHANGED', changed);
    runtime.on('PROJECT_LOADED', loaded);
    vm.on('workspaceUpdate', shown);
    changed();
    return {
        dispose() {
            disposed = true;
            clearTimeout(timer);
            if (blocks.Events.fire === grouped) blocks.Events.fire = fire;
            runtime.removeListener('PROJECT_CHANGED', changed);
            runtime.removeListener('PROJECT_LOADED', loaded);
            vm.removeListener('workspaceUpdate', shown);
        }
    };
}

/**
 * Keep call blocks aligned, and let arguments be dragged out of a definition, once ScratchBlocks has loaded. This takes the context the GUI hands to the
 * host's `attachToWorkspace`.
 * @returns Something to dispose.
 */
export function attachNamedCallAlignment({vm, getBlockly, onError = error => console.error(error)}: {
    vm: CallAlignmentVM;
    getBlockly(): Blockly | Promise<Blockly>;
    onError?: (error: unknown) => void;
}) {
    let disposed = false;
    let installed: {dispose(): void} | undefined;
    const ready = Promise.resolve().then(getBlockly).then(blocks => {
        if (disposed) return;
        const alignment = installNamedCallAlignment(vm, blocks, {onError});
        const removeArguments = installNamedArgumentBlocks(vm.runtime, blocks);
        installed = {
            dispose() {
                removeArguments();
                alignment.dispose();
            }
        };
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
