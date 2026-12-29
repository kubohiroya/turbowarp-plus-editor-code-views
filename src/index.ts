import {getCodeDynamicShapes, getCodeExtensions} from './code-extensions.ts';
import {createIsolatedNativeField, customField, reserveAttachedNativeField, usesAttachedNativeEditor} from './custom-extension-fields.ts';
import {projectNativeFieldGraphics} from './native-field-svg.ts';
import {openNativeField} from './native-extension-field.ts';
import {readFieldActionPanel, runFieldAction, type FieldActionPanel, type ProgrammaticExtensionField} from './programmatic-extension-field.ts';
import {capture, createHistory, restore, workspaceXML} from './history.ts';
import {removeObsoleteProcedureInputs} from './procedure-edits.ts';
import {decodeEdit, isCodeEdit, isCommentEdit} from './protocol.ts';
import {readScriptRelations, type ScriptEndpoint} from './script-relations.ts';
import {NOTES_CHANGED, readConversionNotes} from './conversion-notes.ts';
import {readCachedPureFunctionBlocks} from './function-purity.ts';
import {providedUndoTarget, runProvidedUndo, type UndoProvider} from './target-undo-history.ts';

export {attachDockedCodeExtensions} from './code-extensions.ts';
export type {NativeFieldEditSession} from './native-extension-field.ts';
export type {FieldActionPanel, ProgrammaticExtensionField} from './programmatic-extension-field.ts';
export {encodeEdit} from './protocol.ts';
export type {UndoProvider} from './target-undo-history.ts';
export {fitScriptInWorkspace} from './script-fit.ts';
export {readScriptRelations, registerScriptRelationResolver} from './script-relations.ts';
export type {ScriptEndpoint, ScriptRelation, ScriptRelationKind, ScriptRelationBlockDeclaration, ScriptRelationProgram,
    ScriptRelationReferenceDeclaration,
    ScriptRelationResolver} from './script-relations.ts';

// A drop must stay within one target's block and comment history.
const supportsSharedHistory = script => !script.variables.length && !script.extensionIDs?.length &&
    !Object.keys(script.extensionURLs).length;
const referenceTypes = {VARIABLE: '', LIST: 'list', BROADCAST_OPTION: 'broadcast_msg'} as const;
type ReferenceName = keyof typeof referenceTypes;
type ReferenceField = {id?: string; value?: string};

const referenceNames = Object.keys(referenceTypes) as ReferenceName[];
const isReferenceName = (name: unknown): name is ReferenceName =>
    typeof name === 'string' && Object.hasOwn(referenceTypes, name);
const needsEditingTarget = event => isCommentEdit(event) ||
    event.type === 'change' && event.element === 'field' && isReferenceName(event.name);

function referenceField(block: unknown, name: ReferenceName): ReferenceField | undefined {
    const {opcode, fields} = (block ?? {}) as {opcode?: string; fields?: Partial<Record<ReferenceName, ReferenceField>>};
    const supported = name === 'BROADCAST_OPTION' ?
        opcode === 'event_whenbroadcastreceived' || opcode === 'event_broadcast_menu' : opcode?.startsWith('data_');
    return supported ? fields?.[name] : undefined;
}

function scopedReference(target, stage, id: unknown, name: ReferenceName) {
    if (typeof id !== 'string') return undefined;
    const variable = target.lookupVariableById(id);
    if (variable?.type !== referenceTypes[name]) return undefined;
    // Broadcast IDs belong to the stage even when the block is on a sprite.
    if (name === 'BROADCAST_OPTION' && stage?.variables[id] !== variable) return undefined;
    return variable;
}

// The VM workspace emitter also removes unused broadcasts. Project a read-only XML view here.
export function refreshExternalBlockViews(vm, targets) {
    if (targets.includes(vm.editingTarget)) {
        vm.emit('workspaceUpdate', {xml: workspaceXML(vm, vm.editingTarget)});
    }
    vm.emit('EXTERNAL_BLOCKS_RELOADED', targets);
}

export function createCodeSession({vm, workspace, ScratchBlocks, document, locale, canUse, onError, receiveBackpackDrop,
    undoProvider}: {vm; workspace; ScratchBlocks; document; locale?; canUse; onError?; receiveBackpackDrop?;
    /** Takes undo and redo of a target while it owns it, in the code area and in code windows. */
    undoProvider?: UndoProvider}) {
    const parent = document.defaultView;
    const container = workspace.getParentSvg().parentElement;
    const originalInert = container.inert;
    const nativeUndo = workspace.undo;
    const nativeHasUndo = workspace.hasUndoStack;
    const nativeHasRedo = workspace.hasRedoStack;
    const histories = new Map();
    type CodeView = {
        target: typeof selectedTarget;
        port: MessagePort;
        document: Document;
        close(): void;
        duplicate?: () => void;
        relationFocus?: ScriptEndpoint;
        relationSignature?: string;
        closeNativeField?: () => void;
        fieldAction?: {request: number; blockId: string; name: string; value: string;
            editor: ProgrammaticExtensionField; panel: FieldActionPanel; submitted?: boolean};
    };
    const views = new Set<CodeView>();
    const dirty = new Set();
    const externalDirty = new Set();
    const thumbnails = new WeakMap();
    let catalog = [];
    let activeView;
    let selectedTarget = vm.editingTarget;
    let switchingWorkspace = false;
    let owner;
    let pending;
    let dropJob;
    let lease = 0;
    let projecting = false;
    let disposed = false;
    let relationsPending = false;
    let canDuplicate = false;
    let flushRequest = 0;
    const flushes = new Set<{request: number; waiting: Set<CodeView>; resolve(): void}>();
    const drops = new Set<Promise<unknown>>();

    const exists = target => vm.runtime.getTargetById(target.id) === target;
    const selectable = target => Boolean(target?.isOriginal || target?.isStage);
    const parentFocused = () => document.hasFocus();
    const viewFocused = view => view.document.hasFocus();
    const updateInput = () => {
        container.inert = originalInert || Boolean(owner || pending || dropJob);
    };
    const dynamicShapesFor = target => getCodeDynamicShapes(vm.runtime, target);
    // The provider's answer changes when sharing starts or stops, so ask it each time.
    const provided = target => providedUndoTarget(undoProvider, vm, target?.id);
    const undoState = target => {
        const state = histories.get(target).state;
        const targetId = provided(target);
        return targetId === undefined ? state : {...state,
            canUndo: undoProvider.canUndo(vm, targetId, false), canRedo: undoProvider.canUndo(vm, targetId, true)};
    };
    const reportError = error => (onError ?? console.error)(error);
    const projection = (target, xml = workspaceXML(vm, target)) => ({
        ...undoState(target), xml, dynamicShapes: dynamicShapesFor(target),
        blocks: target.blocks._blocks,
        scriptRelations: readScriptRelations(vm.runtime.targets.filter(selectable)),
        pureFunctionBlocks: readCachedPureFunctionBlocks(target, code => Boolean(vm.runtime.getAddonBlock?.(code))),
        conversionNotes: notesFor(target),
        nativeFieldGraphics: vm.editingTarget === target ? projectNativeFieldGraphics(vm.runtime, target, workspace) : []
    });
    const notesFor = target => readConversionNotes(vm.runtime, target, locale ?? 'en');
    const signatureOf = (relations, notes) => JSON.stringify([relations, notes]);
    const extensionsFor = target => getCodeExtensions(vm.runtime, target);
    const send = (view, message) => {
        if (message.scriptRelations) view.relationSignature = signatureOf(message.scriptRelations, message.conversionNotes);
        view.port.postMessage(message);
    };

    function updateRelations() {
        if (relationsPending || !views.size) return;
        relationsPending = true;
        queueMicrotask(() => {
            relationsPending = false;
            if (disposed || !views.size) return;
            const scriptRelations = readScriptRelations(vm.runtime.targets.filter(selectable));
            for (const view of views) {
                // An edit in another sprite can start or stop the use of a function of this one.
                const conversionNotes = notesFor(view.target);
                if (view.relationSignature !== signatureOf(scriptRelations, conversionNotes)) {
                    send(view, {type: 'relations', scriptRelations, conversionNotes});
                }
            }
        });
    }

    function updateCatalog() {
        const targets = vm.runtime.targets.filter(selectable).map(target => {
            const asset = target.getCostumes?.()[target.currentCostume]?.asset;
            if (asset && !thumbnails.has(asset)) thumbnails.set(asset, asset.encodeDataURI());
            return {id: target.id, name: target.getName(), isStage: Boolean(target.isStage),
                thumbnailUrl: asset && thumbnails.get(asset)};
        });
        if (targets.length === catalog.length && targets.every(({id, name, isStage, thumbnailUrl}, index) =>
            id === catalog[index].id && name === catalog[index].name && isStage === catalog[index].isStage &&
            thumbnailUrl === catalog[index].thumbnailUrl)) return;
        catalog = targets;
        for (const view of views) send(view, {type: 'targets', targets});
    }

    function closeNativeEditor(view: CodeView) {
        const close = view.closeNativeField;
        view.closeNativeField = undefined;
        close?.();
    }

    function refreshParentWorkspace(xml: string) {
        projecting = true;
        ScratchBlocks.Events.disable();
        try {
            vm.emit('workspaceUpdate', {xml});
        } finally {
            ScratchBlocks.Events.enable();
            projecting = false;
        }
    }

    function publish(target, source, refreshParent) {
        for (const view of views) {
            if (view.target !== target) continue;
            view.fieldAction = undefined;
            closeNativeEditor(view);
        }
        const xml = workspaceXML(vm, target);
        if (refreshParent && vm.editingTarget === target) refreshParentWorkspace(xml);
        if (!views.size) return;
        const data = projection(target, xml);
        for (const view of views) {
            if (view.target !== target) continue;
            // The editing source must keep its live fields and queued edits; only other views reload XML.
            send(view, view === source ? {type: 'history', ...histories.get(target).state,
                blocks: data.blocks, scriptRelations: data.scriptRelations,
                pureFunctionBlocks: data.pureFunctionBlocks, conversionNotes: data.conversionNotes} : {type: 'update', ...data});
        }
        updateRelations();
    }

    function flushParent() {
        const targets = new Set([...dirty, ...externalDirty]);
        for (const target of targets) {
            if (exists(target) && histories.get(target)?.commit()) {
                // Parent workspace events already drew the edit. Direct VM edits also need that view refreshed.
                publish(target, null, externalDirty.has(target) && !dirty.has(target));
            }
        }
        dirty.clear();
        externalDirty.clear();
    }

    function projectChanged() {
        if (disposed) return;
        updateRelations();
        // Function creation and single-script editors can change the VM without parent Blockly events.
        // Wait for the whole synchronous edit before comparing snapshots; normal edits commit themselves.
        const pending = externalDirty.size > 0;
        for (const target of histories.keys()) externalDirty.add(target);
        if (!pending && externalDirty.size) queueMicrotask(() => {
            if (!disposed) flushParent();
        });
    }

    function observeParent(event) {
        if (projecting || switchingWorkspace || disposed || dropJob?.running) return;
        const target = vm.editingTarget;
        if (isCodeEdit(event) && histories.has(target)) {
            dirty.add(target);
            queueMicrotask(flushParent);
        } else if (/^var_/.test(event.type) && histories.size) {
            // These operations can affect blocks on multiple targets and need a wider history model.
            queueMicrotask(() => {
                if (disposed) return;
                for (const tracked of histories.keys()) {
                    if (!exists(tracked)) continue;
                    histories.set(tracked, createHistory(tracked, vm.runtime.getTargetForStage()));
                    publish(tracked, null, false);
                }
                dirty.clear();
            });
        }
    }

    function flushWorkspaceProjection() {
        if (!switchingWorkspace && !owner) return;
        // Selection changes and refreshes of the inert parent workspace only queue
        // projection events. Do not let those events reset shared history.
        switchingWorkspace = true;
        try {
            ScratchBlocks.Events.fireNow_();
        } finally {
            switchingWorkspace = false;
        }
    }

    function retarget(view, target) {
        if (owner === view) {
            view.nextTarget = target;
            revoke();
            return;
        }
        if (target === view.target || !exists(target)) return;
        view.target = target;
        if (!histories.has(target)) histories.set(target, createHistory(target, vm.runtime.getTargetForStage()));
        send(view, {type: 'target', targetId: target.id, extensions: extensionsFor(target), ...projection(target)});
        if (view.relationFocus?.targetId === target.id) {
            const {blockId, scriptId} = view.relationFocus;
            view.relationFocus = undefined;
            send(view, {type: 'relation-focus', blockId, scriptId});
        }
    }

    function grant() {
        if (disposed || owner) return;
        if (dropJob) {
            if (!dropJob.running) void runDrop(dropJob);
            return;
        }
        const view = pending;
        pending = undefined;
        if (!view || !views.has(view) || !viewFocused(view) || !exists(view.target)) {
            updateInput();
            return;
        }
        workspace.cancelCurrentGesture();
        ScratchBlocks.hideChaff();
        if (document.activeElement?.matches('.scratchCommentTextarea')) document.activeElement.blur();
        ScratchBlocks.Events.fireNow_();
        flushParent();
        if (vm.editingTarget !== view.target) vm.setEditingTarget(view.target.id);
        owner = view;
        view.lease = ++lease;
        view.draining = false;
        updateInput();
        send(view, {type: 'grant', lease: view.lease, extensions: extensionsFor(view.target), ...projection(view.target)});
    }

    function revoke() {
        if (!owner || owner.draining) return;
        owner.draining = true;
        owner.fieldAction = undefined;
        closeNativeEditor(owner);
        send(owner, {type: 'revoke', lease: owner.lease});
    }

    function parentFocus() {
        pending = undefined;
        revoke();
        updateInput();
    }

    function owns(view, message) {
        return owner === view && view.lease === message.lease && view.target.id === message.targetId &&
            exists(view.target);
    }

    function renameTarget(view, value) {
        const target = view.target;
        const name = typeof value === 'string' ? value.trim() : '';
        const oldName = target.getName();
        if (!name || !target.isOriginal || target.isStage || vm.editingTarget !== target ||
            vm.runtime.targets.some(other => other !== target && selectable(other) && !other.isStage &&
                other.getName() === name)) return false;
        if (name === oldName) return true;
        ScratchBlocks.Events.fireNow_();
        flushParent();
        // Passing an unused name keeps the VM's sprite name and all its block references identical.
        vm.renameSprite(target.id, name);
        const actual = target.getName();
        if (actual === oldName) return false;
        for (const [tracked, history] of histories) {
            history.renameSpriteReferences(oldName, actual);
            publish(tracked, null, true);
        }
        return true;
    }

    function settleFlushes(view?: CodeView) {
        for (const flush of flushes) {
            if (view) flush.waiting.delete(view);
            if (flush.waiting.size) continue;
            flushes.delete(flush);
            flush.resolve();
        }
    }

    // Collects edits that external views have not sent yet, plus backpack drops in progress.
    // The views keep their leases, so a save while someone types in a code window does not
    // interrupt them. Views that close before answering have nothing left to collect.
    async function flush() {
        if (disposed) return;
        const request = ++flushRequest;
        const waiting = new Set(views);
        await new Promise<void>(resolve => {
            flushes.add({request, waiting, resolve});
            for (const view of waiting) send(view, {type: 'flush', request});
            settleFlushes();
        });
        while (drops.size) await Promise.allSettled([...drops]);
        ScratchBlocks.Events.fireNow_();
        flushParent();
    }

    async function runDrop(job) {
        try {
            if (disposed || !exists(job.target)) {
                job.resolve(false);
                return;
            }
            workspace.cancelCurrentGesture();
            ScratchBlocks.hideChaff();
            ScratchBlocks.Events.fireNow_();
            flushParent();
            job.running = true;
            const applied = await job.apply();
            // The importer refreshes the docked workspace. Drain its queued projection events
            // while the drop still owns the transaction so they cannot reset shared history.
            ScratchBlocks.Events.fireNow_();
            if (applied && !disposed && exists(job.target) && histories.get(job.target)?.commit()) {
                publish(job.target, null, true);
            }
            job.resolve(applied);
        } catch (error) {
            job.reject(error);
        } finally {
            dropJob = undefined;
            grant();
        }
    }

    function queueDrop(target, apply) {
        if (disposed || dropJob) return false;
        const drop = new Promise((resolve, reject) => {
            dropJob = {target, apply, resolve, reject, running: false};
            updateInput();
            if (owner) {
                if (!pending && viewFocused(owner)) pending = owner;
                revoke();
            } else {
                grant();
            }
        });
        drops.add(drop);
        void drop.catch(() => {}).finally(() => drops.delete(drop));
        return drop;
    }

    function handleFieldAction(view, message) {
        if (view.draining || !viewFocused(view) || vm.editingTarget !== view.target) return;
        const target = view.target;
        const pending = view.fieldAction;
        if (message.type === 'field-action' && pending?.submitted) return;
        view.fieldAction = undefined;
        const {request, blockId, name, action} = message;
        if (!Number.isSafeInteger(request) || typeof blockId !== 'string' || typeof name !== 'string') return;
        const block = target.blocks.getBlock(blockId);
        const value = block?.fields?.[name]?.value;
        if (typeof value !== 'string') return;
        const definition = customField(vm.runtime, block.opcode, name);
        const commit = (next: string) => {
            target.blocks.blocklyListen({type: 'change', blockId, element: 'field', name, newValue: next});
            if (histories.get(target).commit()) publish(target, null, true);
        };
        const lease = view.lease;
        if (definition?.native && message.type === 'field-editor') {
            const {anchor} = message;
            if (!Number.isFinite(anchor?.left) || !Number.isFinite(anchor?.bottom)) return;
            closeNativeEditor(view);
            const field = workspace.getBlockById(blockId)?.getField(name);
            const isolated = definition.native.isolatedEditor === true;
            const attached = usesAttachedNativeEditor(definition.native);
            if (attached && !reserveAttachedNativeField(field, definition.native)) return;
            let editorField = field;
            if (isolated) {
                try {
                    editorField = createIsolatedNativeField(field, definition.native);
                    if (!editorField) return;
                } catch (error) {
                    onError?.(error);
                    return;
                }
            }
            view.closeNativeField = openNativeField({
                blocks: ScratchBlocks, field: editorField, document: view.document, anchor,
                isolatedValue: isolated ? value : undefined,
                onAttachedClose: attached ? () => {
                    // A commit already refreshes the projection. Replace the retired field only if it is still installed.
                    queueMicrotask(() => {
                        if (vm.editingTarget === target && workspace.getBlockById(blockId)?.getField(name) === field) {
                            refreshParentWorkspace(workspaceXML(vm, target));
                        }
                    });
                } : undefined,
                parentDocument: definition.native.parentDocument === true,
                asyncCommit: definition.native.asyncCommit === true,
                resources: {manifest: definition.native.resources, canFetch: url => vm.securityManager.canFetch(url)},
                valid: () => owns(view, {targetId: target.id, lease}) && !view.draining && viewFocused(view) &&
                    vm.editingTarget === target && workspace.getBlockById(blockId)?.getField(name) === field &&
                    target.blocks.getBlock(blockId)?.fields?.[name]?.value === value,
                commit, onError
            });
            return;
        }
        const editor = definition?.programmatic;
        if (!editor) return;
        try {
            if (message.type === 'field-editor') {
                const panel = readFieldActionPanel(editor, value);
                if (!panel) return;
                view.fieldAction = {request, blockId, name, value, editor, panel};
                send(view, {type: 'field-panel', lease: view.lease, request, panel});
            } else if (pending?.request === request && pending.blockId === blockId && pending.name === name &&
                pending.editor === editor && pending.value === value && pending.panel.actions.some(item => item.id === action)) {
                pending.submitted = true;
                view.fieldAction = pending;
                const takeCurrent = () => {
                    if (view.fieldAction !== pending) return false;
                    view.fieldAction = undefined;
                    return !disposed && views.has(view) && owns(view, {targetId: target.id, lease}) &&
                        !view.draining && viewFocused(view) && vm.editingTarget === target &&
                        target.blocks.getBlock(blockId) === block && block.fields[name]?.value === value &&
                        customField(vm.runtime, block.opcode, name)?.programmatic === editor;
                };
                runFieldAction(editor, value, action, next => {
                    if (!takeCurrent() || typeof next !== 'string' || next === value) return;
                    try {
                        commit(next);
                    } catch (error) {
                        onError?.(error);
                    }
                }, error => {
                    if (takeCurrent()) onError?.(error);
                });
            }
        } catch (error) {
            onError?.(error);
        }
    }

    function receive(view, message) {
        if (!views.has(view) || !message || typeof message !== 'object') return;
        if (message.type === 'flushed') {
            for (const flush of flushes) if (flush.request === message.request) flush.waiting.delete(view);
            settleFlushes();
            return;
        }
        if (message.type === 'focus') {
            if (owner === view && !view.draining || !viewFocused(view)) return;
            activeView = view;
            pending = view;
            if (owner) revoke();
            else grant();
            return;
        }
        if (message.type === 'release') {
            if (owner === view && view.lease === message.lease) {
                view.fieldAction = undefined;
                closeNativeEditor(view);
                owner = undefined;
                const target = view.nextTarget;
                view.nextTarget = undefined;
                if (target) retarget(view, target);
                grant();
            }
            return;
        }
        if (message.type === 'duplicate-view' && canDuplicate && view.duplicate && exists(view.target) && viewFocused(view)) {
            view.duplicate(view.target);
            return;
        }
        if (message.type === 'dock' || message.type === 'failed') {
            view.close();
            return;
        }
        if (message.type === 'backpack-drop' && receiveBackpackDrop) {
            const {targetId, raw, position} = message;
            const {target} = view;
            const valid = () => !disposed && views.has(view) && exists(target);
            if (targetId !== target.id || typeof raw !== 'string' || !valid() ||
                !Number.isFinite(position?.x) || !Number.isFinite(position?.y)) return;
            void receiveBackpackDrop({vm, target, raw, position, canUse: valid, onError,
                accept: supportsSharedHistory, commit: apply => queueDrop(target, apply)});
            return;
        }
        if (message.type === 'relation-navigate') {
            if (view.draining || !viewFocused(view) || !exists(view.target)) return;
            const endpoint = {targetId: message.targetId, blockId: message.blockId, scriptId: message.scriptId};
            const matches = candidate => candidate && candidate.targetId === endpoint.targetId &&
                candidate.blockId === endpoint.blockId && candidate.scriptId === endpoint.scriptId;
            // Navigation is limited to an existing endpoint related to this window's target.
            if (!readScriptRelations(vm.runtime.targets.filter(selectable)).some(relation =>
                (relation.source.targetId === view.target.id || relation.destination?.targetId === view.target.id) &&
                (matches(relation.source) || matches(relation.destination)))) return;
            const target = vm.runtime.getTargetById(endpoint.targetId);
            if (!selectable(target)) return;
            if (target === view.target) send(view, {type: 'relation-focus', blockId: endpoint.blockId, scriptId: endpoint.scriptId});
            else {
                view.relationFocus = endpoint;
                pending = view;
                retarget(view, target);
            }
            return;
        }
        if (!owns(view, message)) return;
        if (message.type === 'field-editor' || message.type === 'field-action') {
            handleFieldAction(view, message);
            return;
        }
        view.fieldAction = undefined;
        closeNativeEditor(view);
        if (message.type === 'select-target') {
            if (view.draining || !viewFocused(view)) return;
            const target = vm.runtime.getTargetById(message.nextTargetId);
            if (selectable(target) && target !== view.target) {
                pending = view;
                retarget(view, target);
            }
            return;
        }
        if (message.type === 'rename-target') {
            if (view.draining) return;
            let accepted = false;
            try {
                if (viewFocused(view)) accepted = renameTarget(view, message.name);
            } catch (error) {
                onError?.(error);
            }
            send(view, {type: 'rename-result', lease: view.lease, accepted});
            return;
        }
        if (message.type === 'edits' && Array.isArray(message.events) && message.events.length <= 1000) {
            const edits = message.events.map(decodeEdit);
            if (!edits.length || edits.some(event => !event)) return;
            const {target} = view;
            // Those fields resolve through the VM's current editing target rather than the Blocks container.
            if (vm.runtime.getEditingTarget() !== target && edits.some(needsEditingTarget)) return;
            const stage = vm.runtime.getTargetForStage();
            const before = capture(target);
            let applied = false;
            const reject = () => {
                if (applied) restore(target, before);
                publish(target, null, applied);
            };
            try {
                const mutations = new Set<string>();
                for (const event of edits) {
                    const {name} = event;
                    if (event.type === 'change' && event.element === 'field' && typeof name === 'string') {
                        const field = customField(vm.runtime, target.blocks.getBlock(event.blockId)?.opcode, name);
                        if (field?.programmatic || field?.native) {
                            reject();
                            return;
                        }
                    }
                    if (event.type === 'change' && event.element === 'field' && isReferenceName(name) &&
                        referenceField(target.blocks.getBlock(event.blockId), name) &&
                        !scopedReference(target, stage, event.newValue, name)) {
                        reject();
                        return;
                    }
                    target.blocks.blocklyListen(event);
                    applied = true;
                    if (event.type === 'change' && event.element === 'mutation') mutations.add(event.blockId);
                }
                removeObsoleteProcedureInputs(target.blocks, mutations);
                // Create XML stores variable IDs directly. Only check changed references so old projects
                // with unrelated unresolved fields can still be edited.
                if (edits.some(event => event.type === 'create') &&
                    Object.entries(target.blocks._blocks).some(([id, block]) => referenceNames.some(name => {
                        const field = referenceField(block, name);
                        const previous = referenceField(before.blocks[id], name);
                        if (!field || (previous && field.id === previous.id && field.value === previous.value)) return false;
                        const variable = scopedReference(target, stage, field.id, name);
                        return !variable || variable.name !== field.value;
                    }))) {
                    reject();
                    return;
                }
            } catch (error) {
                restore(target, before);
                publish(target, null, true);
                view.close();
                onError?.(error);
                return;
            }
            if (histories.get(target).commit()) publish(target, view, true);
        } else if (message.type === 'step' && typeof message.redo === 'boolean' && !view.draining &&
            vm.editingTarget === view.target) {
            const targetId = provided(view.target);
            if (targetId === undefined) {
                if (histories.get(view.target).step(message.redo)) publish(view.target, view, true);
                send(view, {type: 'step-result', lease: view.lease, ...projection(view.target)});
                return;
            }
            void runProvidedUndo(undoProvider, vm, targetId, message.redo, reportError).then(() => {
                if (!disposed && views.has(view) && exists(view.target)) {
                    send(view, {type: 'step-result', lease: view.lease, ...projection(view.target)});
                }
            });
        }
    }

    function targetsUpdated() {
        updateRelations();
        if (views.size) updateCatalog();
        for (const view of views) if (!exists(view.target)) view.close();
        for (const target of histories.keys()) if (!exists(target)) histories.delete(target);
        const target = vm.editingTarget;
        if (target === selectedTarget) return;
        selectedTarget = target;
        switchingWorkspace = true;
        queueMicrotask(flushWorkspaceProjection);
        if (parentFocused() && activeView && selectable(target)) retarget(activeView, target);
        if (owner && target !== owner.target) revoke();
    }

    function extensionsUpdated() {
        for (const view of views) {
            view.fieldAction = undefined;
            closeNativeEditor(view);
            send(view, {type: 'extensions', extensions: extensionsFor(view.target), dynamicShapes: dynamicShapesFor(view.target)});
        }
    }

    function attach({target, mount, port, close, duplicate, layoutMenu}) {
        if (disposed || !exists(target)) {
            close();
            return () => {};
        }
        if (!views.size) {
            selectedTarget = vm.editingTarget;
            updateCatalog();
        }
        if (!histories.has(target)) histories.set(target, createHistory(target, vm.runtime.getTargetForStage()));
        const view: CodeView = {target, port, document: mount.ownerDocument, close, duplicate};
        const listener = event => receive(view, event.data);
        const discardFieldAction = () => {view.fieldAction = undefined;};
        const child = view.document.defaultView;
        const windowEvents = new AbortController();
        child?.addEventListener('blur', discardFieldAction, {signal: windowEvents.signal});
        child?.addEventListener('pagehide', discardFieldAction, {signal: windowEvents.signal});
        views.add(view);
        port.addEventListener('message', listener);
        port.start();
        send(view, {type: 'snapshot', targetId: target.id, targets: catalog, locale,
            backpackDrop: Boolean(receiveBackpackDrop), layoutMenu: Boolean(layoutMenu),
            canDuplicate: Boolean(duplicate && canDuplicate), extensions: extensionsFor(target), ...projection(target)});
        return () => {
            discardFieldAction();
            windowEvents.abort();
            closeNativeEditor(view);
            views.delete(view);
            port.removeEventListener('message', listener);
            settleFlushes(view);
            if (activeView === view) activeView = undefined;
            if (pending === view) pending = undefined;
            if (owner === view) owner = undefined;
            grant();
        };
    }

    workspace.undo = function (redo) {
        const target = vm.editingTarget;
        if (!parentFocused() || owner || pending || dropJob || !canUse()) return;
        const targetId = provided(target);
        if (targetId !== undefined) {
            ScratchBlocks.Events.fireNow_();
            flushParent();
            return runProvidedUndo(undoProvider, vm, targetId, Boolean(redo), reportError);
        }
        const history = histories.get(target);
        if (!history) return nativeUndo.call(this, redo);
        ScratchBlocks.Events.fireNow_();
        flushParent();
        if (history.step(Boolean(redo))) publish(target, null, true);
    };
    workspace.hasUndoStack = function () {
        const targetId = provided(vm.editingTarget);
        if (targetId !== undefined) return undoProvider.canUndo(vm, targetId, false);
        return histories.get(vm.editingTarget)?.state.canUndo ?? nativeHasUndo.call(this);
    };
    workspace.hasRedoStack = function () {
        const targetId = provided(vm.editingTarget);
        if (targetId !== undefined) return undoProvider.canUndo(vm, targetId, true);
        return histories.get(vm.editingTarget)?.state.canRedo ?? nativeHasRedo.call(this);
    };
    const externalBlocksReloaded = targets => {
        for (const target of targets) {
            if (!exists(target) || !histories.has(target)) continue;
            dirty.delete(target);
            histories.set(target, createHistory(target, vm.runtime.getTargetForStage()));
            publish(target, null, false);
        }
    };
    vm.on('EXTERNAL_BLOCKS_RELOADED', externalBlocksReloaded);
    workspace.addChangeListener(observeParent);
    parent.addEventListener('focus', parentFocus);
    vm.on('targetsUpdate', targetsUpdated);
    vm.on('workspaceUpdate', flushWorkspaceProjection);
    vm.on('EXTENSION_ADDED', extensionsUpdated);
    vm.on('BLOCKSINFO_UPDATE', extensionsUpdated);
    vm.runtime.on?.('PROJECT_CHANGED', projectChanged);
    vm.runtime.on?.(NOTES_CHANGED, updateRelations);

    return {attach, flush, setCanDuplicate(available) {
        if (available === canDuplicate) return;
        canDuplicate = available;
        for (const view of views) if (view.duplicate) send(view, {type: 'can-duplicate', available});
    }, dispose() {
        disposed = true;
        if (dropJob && !dropJob.running) {
            dropJob.resolve(false);
            dropJob = undefined;
        }
        for (const view of views) view.close();
        views.clear();
        for (const flush of flushes) flush.resolve();
        flushes.clear();
        workspace.removeChangeListener(observeParent);
        workspace.undo = nativeUndo;
        workspace.hasUndoStack = nativeHasUndo;
        workspace.hasRedoStack = nativeHasRedo;
        parent.removeEventListener('focus', parentFocus);
        vm.removeListener('targetsUpdate', targetsUpdated);
        vm.removeListener('workspaceUpdate', flushWorkspaceProjection);
        vm.runtime.removeListener?.('PROJECT_CHANGED', projectChanged);
        vm.runtime.removeListener?.(NOTES_CHANGED, updateRelations);
        vm.removeListener('EXTERNAL_BLOCKS_RELOADED', externalBlocksReloaded);
        vm.removeListener('EXTENSION_ADDED', extensionsUpdated);
        vm.removeListener('BLOCKSINFO_UPDATE', extensionsUpdated);
        container.inert = originalInert;
    }};
}

export {attachStageCodePrewarm} from './stage-code-prewarm.ts';
