import {relationFlight} from './relation-flight.ts';
import {attachBlockDrag} from './block-drag.ts';
import {installOffscreenLoad} from './offscreen-load.ts';
import {drawVisibleBlocks} from './visible-blocks.ts';
import {installQuickPlacement} from './quick-placement.ts';
import {attachScriptSelection} from './script-selection.ts';
import {attachViewportPan} from './viewport-pan.ts';
import {registerCodeWorkspace} from './code-workspace-registry.ts';
import {workspaceXML, type CodeTarget} from './history.ts';
import {captureCodePreviewChrome} from './preview-chrome.ts';
import type {PresentationElements} from './preview-chrome.ts';
import {attachScriptView, getDockedScriptLayout, getDockedRelationVisibility, type ScriptView} from './script-layout-view.ts';
import {registerScriptRelationNavigation, type ScriptRelationVisibility} from './script-arrows.ts';
import {type ScriptEndpoint} from './script-relations.ts';
import {attachScriptVisibility, paintPreviewFolds} from './script-visibility.ts';
import {attachProcedureEditor, createFunctionDefinition} from './procedure-workspace.ts';
import {withoutEvents, remeasureHiddenFields, scriptXml, targetXml} from './workspace-xml.ts';

export {remeasureHiddenFields};

export type AttachPreviewMinimap = (workspace, ScratchBlocks, watermark: HTMLElement) => {dispose(): void};
/** Adds the code area's zoom buttons and minimap to another workspace. */
export type AttachWorkspaceNavigation = (workspace, ScratchBlocks) => {dispose(): void} | undefined;

// Keep VM identity and workspace lifetime separate from the lifetime of a floating window.
export interface Presentation {
    scale: number;
    x: number;
    y: number;
    visible: boolean;
    scriptView?: ScriptView;
    relationVisibility?: ScriptRelationVisibility;
    /** Missing for a presentation read back from a saved workspace; the preview then draws without it. */
    chrome?: ReturnType<typeof captureCodePreviewChrome>;
}

interface CodeSession {
    frontView: {target: object; mount: HTMLElement; presentation?: Presentation} | null;
    bridge: ReturnType<typeof attachCodeWorkspace> | null;
    subscribe(listener: (navigation?: ScriptEndpoint) => void): () => void;
    changed(navigation?: ScriptEndpoint): void;
}

const sessions = new WeakMap<object, CodeSession>();

export function getCodeSession(vm: object) {
    let session = sessions.get(vm);
    if (!session) {
        const listeners = new Set<(navigation?: ScriptEndpoint) => void>();
        session = {
            bridge: null,
            frontView: null,
            subscribe(listener) {
                listeners.add(listener);
                return () => listeners.delete(listener);
            },
            changed(navigation) {
                for (const listener of listeners) listener(navigation);
            }
        };
        sessions.set(vm, session);
    }
    return session;
}

export function attachCodeWorkspace({vm, ScratchBlocks: blocks, workspace, options, onError, presentationElements = null as PresentationElements | null}) {
    const session = getCodeSession(vm);
    let disposed = false;
    const procedureEditors = new Set<() => void>();
    const unregisterCodeWorkspace = registerCodeWorkspace(workspace);
    installQuickPlacement(blocks);
    installOffscreenLoad(blocks);
    drawVisibleBlocks(blocks, workspace);
    const homeDocument: Document = workspace.getInjectionDiv().ownerDocument;
    const histories = new WeakMap();
    const signature = target => target.blocks.toXML(target.comments);
    let loadedTarget = vm.editingTarget;
    let loadedSignature = loadedTarget && signature(loadedTarget);
    let pendingFrame = null;

    function changed() {
        if (disposed || pendingFrame !== null) return;
        pendingFrame = requestAnimationFrame(() => {
            pendingFrame = null;
            session.changed();
        });
    }

    function flush() {
        workspace.cancelCurrentGesture();
        blocks.hideChaff();
        blocks.Events.fireNow_();
    }

    function capturePresentation({preserveViewport = false, includeNavigation = true} = {}): Presentation | undefined {
        const metrics = workspace.getMetrics();
        if (!metrics || !loadedTarget) return;
        const area = workspace.getParentSvg().getBoundingClientRect();
        const roots = workspace.getTopBlocks(false);
        const visible = preserveViewport || !roots.length || roots.some(block => {
            const bounds = block.getSvgRoot()?.getBoundingClientRect();
            return bounds && bounds.left < area.right && bounds.right > area.left + metrics.absoluteLeft &&
                bounds.top < area.bottom && bounds.bottom > area.top + metrics.absoluteTop;
        });
        return {
            scale: workspace.scale,
            x: workspace.scrollX + metrics.absoluteLeft,
            y: workspace.scrollY + metrics.absoluteTop,
            visible,
            scriptView: getDockedScriptLayout(vm)?.view.view,
            relationVisibility: getDockedRelationVisibility(vm),
            chrome: captureCodePreviewChrome(workspace, loadedTarget, presentationElements, includeNavigation)
        };
    }

    function rememberView() {
        const {frontView} = session;
        if (!frontView || frontView.target !== loadedTarget ||
                !frontView.mount?.contains(workspace.getInjectionDiv())) return;
        const presentation = capturePresentation();
        if (presentation) frontView.presentation = presentation;
    }

    let parentFrame = null;
    const parentTargets = new Set();
    // Show edits made in a function editor in the code area when it displays the same target.
    function refreshParent(target) {
        parentTargets.add(target);
        if (parentFrame !== null) return;
        parentFrame = requestAnimationFrame(() => {
            parentFrame = null;
            const target = vm.editingTarget;
            const pending = parentTargets.has(target);
            parentTargets.clear();
            if (!pending || vm.runtime.getTargetById(target?.id) !== target) return;
            withoutEvents(blocks, () => vm.emit('workspaceUpdate', {xml: workspaceXML(vm, target)}));
        });
    }

    // Function editors take the code area's palette, which the GUI replaces as the editing target changes.
    const toolboxListeners = new Set<() => void>();
    const updateToolbox = workspace.updateToolbox;
    workspace.updateToolbox = function (...args) {
        const result = updateToolbox.apply(this, args);
        for (const listener of toolboxListeners) listener();
        return result;
    };

    const bridge = {
        onError,
        capturePane(targetId: string) {
            if (loadedTarget?.id === targetId) return capturePresentation({preserveViewport: true, includeNavigation: false});
        },
        restorePane(targetId: string, presentation: Presentation) {
            const injection = workspace.getInjectionDiv();
            if (loadedTarget?.id !== targetId || !injection.clientWidth || !injection.clientHeight) return;
            blocks.svgResize(workspace);
            workspace.setScale(presentation.scale);
            const metrics = workspace.getMetrics();
            if (!metrics) return;
            workspace.scrollbar.set(metrics.absoluteLeft - presentation.x - metrics.contentLeft,
                metrics.absoluteTop - presentation.y - metrics.contentTop);
        },
        prepareImport(target) {
            if (loadedTarget === target) flush();
            const before = signature(target);
            const stored = histories.get(target);
            const previous = loadedTarget === target && loadedSignature === before ? workspace.undoStack_.slice() :
                (stored?.signature === before ? stored.undo : []);
            return ({blockIds, rootBlockIds}) => {
                const group = crypto.randomUUID();
                const added = new Set(blockIds);
                const events = rootBlockIds.map(blockId => {
                    const xml = target.blocks.blockToXML(blockId, target.comments);
                    const root: Element = blocks.Xml.textToDom(`<xml>${xml}</xml>`).firstElementChild;
                    const ids = [blockId, ...Array.from(root.querySelectorAll('block[id], shadow[id]'),
                        child => child.id)].filter(id => added.has(id));
                    const event = blocks.Events.fromJson({type: 'create', blockId, xml, ids}, workspace);
                    // The pinned ScratchBlocks block decoder does not restore the event group.
                    event.group = group;
                    return event;
                });
                const history = {signature: signature(target), undo: [...previous, ...events], redo: []};
                histories.set(target, history);
                if (loadedTarget === target) {
                    loadedSignature = history.signature;
                    workspace.undoStack_ = history.undo.slice();
                    workspace.redoStack_ = [];
                }
            };
        },
        blockListener(event) {
            if (event.workspaceId !== workspace.id || !loadedTarget || vm.editingTarget !== loadedTarget ||
                vm.runtime.getEditingTarget() !== loadedTarget) return;
            vm.blockListener(event);
            if (event.recordUndo !== undefined && event.type !== 'ui') loadedSignature = signature(loadedTarget);
            changed();
        },
        beforeReload() {
            if (loadedTarget !== vm.editingTarget) rememberView();
            if (loadedTarget && vm.runtime.getTargetById(loadedTarget.id) === loadedTarget) {
                if (signature(loadedTarget) === loadedSignature) {
                    histories.set(loadedTarget, {signature: loadedSignature,
                        undo: workspace.undoStack_.slice(), redo: workspace.redoStack_.slice()});
                } else {
                    histories.delete(loadedTarget);
                }
            }
        },
        load: action => withoutEvents(blocks, action),
        afterReload() {
            loadedTarget = vm.editingTarget;
            loadedSignature = loadedTarget && signature(loadedTarget);
            const history = histories.get(loadedTarget);
            if (history && history.signature === loadedSignature) {
                workspace.undoStack_ = history.undo.slice();
                workspace.redoStack_ = history.redo.slice();
            }
            visibility.paint();
            changed();
        },
        select(view) {
            const {target} = view;
            if (vm.runtime.getTargetById(target.id) !== target) return false;
            if (target !== vm.editingTarget) {
                flush();
                vm.setEditingTarget(target.id);
            } else if (session.frontView !== view) {
                rememberView();
                flush();
            }
            if (session.frontView !== view) getDockedScriptLayout(vm)?.view.setView(view.presentation?.scriptView ?? 'free');
            return true;
        },
        preview(element, chrome, view) {
            const {target, presentation, attachMinimap, watermark, locale, onScriptViewChange, dropElement, scriptId} = view;
            // ScratchBlocks injects into the document where its bundle was evaluated.
            // Initialize the read-only preview there, then move it into the popout.
            const staging = element.ownerDocument === homeDocument ? null : homeDocument.createElement('div');
            if (staging) homeDocument.body.appendChild(staging);
            let preview;
            try {
                preview = withoutEvents(blocks, () => blocks.inject(staging ?? element, {
                    readOnly: true, scrollbars: false, sounds: false, media: options.media, rtl: options.rtl,
                    colours: options.colours, grid: options.grid,
                    zoom: {startScale: presentation?.scale ?? options.zoom?.startScale}
                }));
                if (staging) element.appendChild(preview.getInjectionDiv());
                drawVisibleBlocks(blocks, preview);
            } finally {
                staging?.remove();
            }
            workspace.markFocused();
            presentation?.chrome?.mount(chrome);
            const minimap = attachMinimap?.(preview, blocks, watermark);
            const scriptView = attachScriptView({workspace: preview, ScratchBlocks: blocks, mount: chrome.parentElement,
                getLocale: () => locale ?? workspace.getInjectionDiv().ownerDocument.documentElement.lang,
                relations: {vm, getTarget: () => target, initialVisibility: view.relationVisibility ?? presentation?.relationVisibility},
                initialView: view.scriptView ?? presentation?.scriptView,
                onRelationVisibilityChange: view.onRelationVisibilityChange,
                onChange: next => {
                    if (presentation) presentation.scriptView = next;
                    onScriptViewChange?.(next);
                }, hasWorkspaceMenu: () => false});
            let renderedXml;
            const resize = () => {
                blocks.svgResize(preview);
                if (presentation?.visible) {
                    preview.scrollX = presentation.x;
                    preview.scrollY = presentation.y;
                    preview.translate(presentation.x, presentation.y);
                    return;
                }
                const width = element.clientWidth;
                const height = element.clientHeight;
                if (!width || !height) return;
                const bounds = preview.getBlocksBoundingBox();
                // Preserve the existing coordinates when the whole preview already fits.
                const fits = bounds.x >= 0 && bounds.y >= 0 &&
                    bounds.x + bounds.width <= width && bounds.y + bounds.height <= height;
                const padding = Math.min(16, width / 4, height / 4);
                const scale = fits ? 1 : Math.min(1,
                    (width - 2 * padding) / Math.max(1, bounds.width),
                    (height - 2 * padding) / Math.max(1, bounds.height));
                // setScale hides Blockly widgets globally, including those in the active editor.
                preview.scale = scale;
                const x = fits ? 0 : (width - bounds.width * scale) / 2 - bounds.x * scale;
                const y = fits ? 0 : (height - bounds.height * scale) / 2 - bounds.y * scale;
                preview.translate(x, y);
            };
            const unregister = blockDrag.register({element: dropElement, workspace: preview, target});
            const observer = new ResizeObserver(resize);
            observer.observe(element);
            return {
                workspace: preview,
                setRelationVisibility: (visibility: ScriptRelationVisibility) => scriptView.relations?.setVisibility(visibility),
                update() {
                    if (vm.runtime.getTargetById(target.id) !== target) return;
                    // A view that shows one script previews only that script.
                    const xml = scriptId && target.blocks._blocks[scriptId] ? scriptXml(vm, target, scriptId) : targetXml(vm, target);
                    if (renderedXml === xml) return;
                    try {
                        withoutEvents(blocks, () => blocks.Xml.clearWorkspaceAndLoadFromXml(
                            blocks.Xml.textToDom(xml), preview));
                        paintPreviewFolds(blocks, preview, target,
                            /^ja(?:-|$)/i.test(locale ?? homeDocument.documentElement.lang ?? '') ? '折りたたみ中' : 'Folded');
                        renderedXml = xml;
                        resize();
                    } catch (error) {
                        onError(error);
                    }
                },
                dispose() {
                    unregister();
                    observer.disconnect();
                    scriptView.dispose();
                    minimap?.dispose();
                    presentation?.chrome?.dispose();
                    withoutEvents(blocks, () => preview.dispose());
                }
            };
        },
        /**
         * Show only one script in the code area, a hat or a function, or every script again without `id`.
         * `onLost` runs when that script is deleted.
         */
        focusScript(id?: string, onLost?: () => void, refit = false) {
            visibility.focus(id, onLost, refit);
        },
        get focusedScript() { return visibility.focusedScript; },
        createFunction(target: CodeTarget & {id: string}, kind: 'procedure' | 'named', name: string, {loadNamedFunctions}: {
            loadNamedFunctions?(): Promise<void>;
        } = {}) {
            return createFunctionDefinition({vm, blocks, workspace, target, kind, name, loadNamedFunctions,
                loadedTarget: () => loadedTarget, refreshParent});
        },
        editProcedure(element: HTMLElement, {target, definitionId, editable, attachNavigation, locale = '', focusBlock}: {
            target: CodeTarget & {id: string}; definitionId: string; editable: boolean;
            attachNavigation?: AttachWorkspaceNavigation; locale?: string; focusBlock?: string;
        }) {
            const editor = attachProcedureEditor({vm, blocks, workspace, options, onError, homeDocument, element, target,
                definitionId, editable, attachNavigation, toolboxListeners, refreshParent, locale, focusBlock});
            const dispose = () => {
                procedureEditors.delete(dispose);
                editor.dispose();
            };
            procedureEditors.add(dispose);
            return {...editor, dispose};
        },
        dispose() {
            if (disposed) return;
            disposed = true;
            for (const dispose of procedureEditors) dispose();
            blockDrag.dispose();
            scriptSelection.dispose();
            viewportPan.dispose();
            unregisterRelationNavigation();
            unregisterCodeWorkspace();
            shown?.disconnect();
            visibility.dispose();
            if (pendingFrame !== null) cancelAnimationFrame(pendingFrame);
            if (parentFrame !== null) cancelAnimationFrame(parentFrame);
            if (workspace.updateToolbox !== updateToolbox) workspace.updateToolbox = updateToolbox;
            if (session.bridge === bridge) {
                session.bridge = null;
                session.changed();
            }
            vm.runtime.removeListener('PROJECT_CHANGED', changed);
        }
    };

    // The code area loads the editing target's scripts while another section covers it, such as after a function
    // is added from the functions sections; lay them out again once it shows.
    const injection = workspace.getInjectionDiv();
    const view = injection.ownerDocument.defaultView;
    const shown = typeof view?.ResizeObserver === 'function' ? new view.ResizeObserver(() => {
        if (!injection.clientWidth || !injection.clientHeight) return;
        withoutEvents(blocks, () => remeasureHiddenFields(workspace));
        visibility.resized();
    }) : null;
    shown?.observe(injection);

    const blockDrag = attachBlockDrag({vm, workspace, ScratchBlocks: blocks, onError, prepareImport: bridge.prepareImport});
    // Handle Escape for a recent jump before the selection's Escape handler.
    const flight = relationFlight(workspace);
    const scriptSelection = attachScriptSelection({workspace, ScratchBlocks: blocks, vm, onError});
    const viewportPan = attachViewportPan({workspace, ScratchBlocks: blocks});
    const visibility = attachScriptVisibility({vm, blocks, workspace, homeDocument, onError, scriptSelection, flight});
    const unregisterRelationNavigation = registerScriptRelationNavigation(vm, endpoint => {
        if (vm.runtime.getTargetById(endpoint.targetId)?.blocks._blocks[endpoint.blockId] === undefined) return;
        if (vm.editingTarget?.id !== endpoint.targetId) vm.setEditingTarget(endpoint.targetId);
        view.requestAnimationFrame(() => {
            if (session.bridge !== bridge) return;
            // Let a target switch restore that pane's mode first. Normal views keep showing all scripts.
            if (visibility.focusedScript) {
                visibility.focus(endpoint.scriptId, undefined, true);
                session.changed(endpoint);
            } else workspace.centerOnBlock(endpoint.scriptId);
        });
    });
    visibility.paint();
    session.bridge = bridge;
    vm.runtime.on('PROJECT_CHANGED', changed);
    changed();
    return bridge;
}
