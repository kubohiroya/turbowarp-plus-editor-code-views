import {layoutAction} from './layout-action.ts';
import {alignInColumns} from './clean-up-comments.ts';
import {arrangeScripts} from './script-layout.ts';
import {offscreenAttribute, scriptBounds, withoutCulledClass} from './culled-scripts.ts';
import {paintScripts, readScripts, type LayoutWorkspace} from './script-layout-workspace.ts';
import {openRearrangement, type RearrangementContext} from './script-layout-dialog.ts';
import {attachScriptViewMenu, type ScriptViewMenuBlocks, type ScriptViewMenuWorkspace, type ScriptViewSubmenu} from './script-view-menu.ts';
import type {PresentationElements} from './preview-chrome.ts';
import {attachScriptArrows, type ScriptRelationContext, type ScriptRelationVisibility} from './script-arrows.ts';
import {attachBlockMarks} from './block-marks.ts';
import type {ConversionNote} from './conversion-notes.ts';
import {attachCodeZoomRange} from './code-zoom.ts';
import {setScriptProjection, type ScriptProjection} from './script-projection.ts';
import {openSerialScriptEditor} from './serial-script-editor.ts';
import {openSemanticLayout, type SemanticLayoutContext} from './semantic-layout-dialog.ts';
import {isFoldedDefinition, setFoldedDefinition} from './procedure-edits.ts';
import {countBlocks, deleteUnattachedBlocks, deleteUnusedLocalVariables, readElsewhere, unattachedLabel,
    unattachedStacks, unusedLocalVariables, type TidyProject, type TidyWorkspace} from './workspace-tidy.ts';

export type ScriptView = 'free' | 'z' | 'n';

interface ViewOptions {
    workspace: LayoutWorkspace & ScriptViewMenuWorkspace;
    ScratchBlocks: ScriptViewMenuBlocks;
    getLocale(): string;
    mount?: HTMLElement;
    initialView?: ScriptView;
    canShowBlock?(): boolean;
    onChange?(view: ScriptView): void;
    onRelationVisibilityChange?(value: ScriptRelationVisibility): void;
    hasWorkspaceMenu?(): boolean;
    relations?: ScriptRelationContext;
    getPureFunctionBlocks?(): readonly string[];
    getConversionNotes?(): readonly ConversionNote[];
    semanticLayout?: Pick<SemanticLayoutContext, 'events' | 'canArrange'>;
    /**
     * Whether the free layout's background menu offers to rearrange the scripts by relationships. A code area
     * beside the menu bar offers it in the Code menu instead; a popped-out one has no menu bar.
     */
    relationLayoutInMenu?: boolean;
    /** Items that delete, shown last in the free layout's background menu. */
    deletions?(): {text: string; enabled: boolean; callback(): void; twPlusMenuIcon?: string}[];
}

const choices = [
    {view: 'free', label: 'Show actual positions', jaLabel: '配置どおりに表示'},
    {view: 'z', label: 'View by row (Z)', jaLabel: '行順で縦に表示（Z）'},
    {view: 'n', label: 'View by column (N)', jaLabel: '列順で縦に表示（N）'}
] as const;

export function attachScriptView({
    workspace, ScratchBlocks, getLocale, mount, initialView = 'free', canShowBlock, onChange, hasWorkspaceMenu = () => true,
    relations: relationContext, getPureFunctionBlocks, getConversionNotes, semanticLayout, deletions, relationLayoutInMenu = true,
    onRelationVisibilityChange
}: ViewOptions) {
    const injection = workspace.getInjectionDiv();
    const restoreZoomRange = attachCodeZoomRange(workspace);
    const host = mount ?? injection;
    const document = host.ownerDocument;
    const window = document.defaultView;
    const surface = document.createElement('div');
    surface.className = 'tw-script-view-surface';
    surface.dataset.codeViewControl = '';
    surface.tabIndex = 0;
    surface.toggleAttribute('data-can-show-block', Boolean(canShowBlock || relationContext?.vm));
    const contents = document.createElement('div');
    surface.append(contents);
    const gutter = document.createElement('div');
    gutter.className = 'tw-script-fold-gutter';
    gutter.dataset.codeViewControl = '';
    const foldStrip = document.createElement('div');
    gutter.append(foldStrip);
    const foldButtons = new Map<string, HTMLButtonElement>();
    let view = initialView;
    let editor: ReturnType<typeof openSerialScriptEditor>;
    let semanticDialog: ReturnType<typeof openSemanticLayout> | undefined;
    let frame: number | undefined;
    let rebuildProjection = true;
    let projection: ScriptProjection | undefined;
    const svg = workspace.getParentSvg();
    const canvas = workspace.getCanvas();
    const comparisonStyle = document.createElement('div').style;
    const withoutDisplay = (style: string | null) => {
        comparisonStyle.cssText = style ?? '';
        comparisonStyle.removeProperty('display');
        return comparisonStyle.cssText;
    };
    const observer = new window.MutationObserver(records => {
        const changes = records.filter(record => record.attributeName !== offscreenAttribute &&
            !(record.target as Element).closest?.('[data-script-relation-layer]'));
        if (!changes.length) return;
        for (const {target, attributeName, oldValue} of changes) {
            if (target === canvas && attributeName === 'transform') continue;
            // The copies are drawn even when native viewport culling hides the script they were made from.
            if (target.parentNode === canvas && (attributeName === 'style' &&
                withoutDisplay(oldValue) === withoutDisplay((target as Element).getAttribute('style')) ||
                attributeName === 'class' &&
                withoutCulledClass(oldValue) === withoutCulledClass((target as Element).getAttribute('class')))) continue;
            update();
            return;
        }
        schedule();
    });
    const relations = relationContext && attachScriptArrows({workspace, getLocale, ...relationContext});
    const purity = relationContext && (relationContext.vm || getPureFunctionBlocks) && attachBlockMarks({
        workspace, vm: relationContext.vm, getTarget: relationContext.getTarget, getLocale, getPureFunctionBlocks, getConversionNotes
    });
    const japanese = () => /^ja(?:-|$)/i.test(getLocale());

    function setFold(ids: string[], value?: boolean) {
        const target = relationContext?.getTarget();
        const runtime = relationContext?.vm?.runtime as {emitProjectChanged?(): void} | undefined;
        if (!target || !runtime?.emitProjectChanged || (canShowBlock && !canShowBlock())) return;
        for (const id of ids) {
            const block = target.blocks._blocks[id];
            if (block) setFoldedDefinition(block, value ?? !isFoldedDefinition(block));
        }
        runtime.emitProjectChanged();
        update();
    }

    function paintFoldButtons(placements: ReturnType<typeof arrangeScripts>, scale: number) {
        const target = relationContext?.getTarget();
        const ids = new Set(placements.map(({script}) => script.id));
        for (const [id, button] of foldButtons) if (!ids.has(id)) {button.remove(); foldButtons.delete(id);}
        for (const {script, y} of placements) {
            let button = foldButtons.get(script.id);
            if (!button) {
                button = document.createElement('button');
                button.type = 'button';
                button.dataset.scriptFoldToggle = script.id;
                button.addEventListener('click', event => {event.stopPropagation(); setFold([script.id]);});
                button.addEventListener('pointerdown', event => event.stopPropagation());
                foldButtons.set(script.id, button);
                foldStrip.append(button);
            }
            const block = target?.blocks._blocks[script.id];
            const folded = isFoldedDefinition(block);
            const label = japanese() ? (folded ? '折りたたみを解除' : '折りたたむ') : (folded ? 'Unfold script' : 'Fold script');
            const top = `${y * scale}px`;
            if (button.style.top !== top) button.style.top = top;
            const symbol = folded ? '▶' : '▼';
            if (button.textContent !== symbol) button.textContent = symbol;
            const disabled = !block || Boolean(canShowBlock && !canShowBlock());
            if (button.disabled !== disabled) button.disabled = disabled;
            if (button.title !== label) {
                button.setAttribute('aria-label', label);
                button.setAttribute('aria-expanded', String(!folded));
                button.title = label;
            }
        }
    }

    function foldOptions() {
        const target = relationContext?.getTarget();
        const runtime = relationContext?.vm?.runtime as {emitProjectChanged?(): void} | undefined;
        if (view === 'free' || !target || !runtime?.emitProjectChanged || (canShowBlock && !canShowBlock())) return [];
        const roots = readScripts(workspace).map(script => target.blocks._blocks[script.id]).filter(Boolean);
        const options = [
            {value: true, text: japanese() ? 'すべて折りたたむ' : 'Fold all'},
            {value: false, text: japanese() ? '折りたたみをすべて解除' : 'Unfold all'}
        ];
        return options.map(({value, text}) => ({text,
            enabled: roots.some(block => isFoldedDefinition(block) !== value),
            callback() {setFold(readScripts(workspace).map(script => script.id), value);}
        }));
    }

    const canRelate = () => Boolean(view === 'free' && semanticLayout && relationContext && semanticLayout.canArrange());
    /** Open the dialog that rearranges the scripts by how they call each other. The Code menu offers it. */
    function openRelationLayout(interactive = false) {
        if (!canRelate()) return;
        semanticDialog?.close();
        semanticDialog = openSemanticLayout({workspace, relations: relationContext!, ...semanticLayout!,
            canArrange: () => view === 'free' && semanticLayout!.canArrange()}, getLocale(), interactive);
    }

    /** Whether "fold all" (true) or "unfold all" (false) would change a script in a serial layout. */
    function canFoldAll(value: boolean) {
        return foldOptions()[value ? 0 : 1]?.enabled ?? false;
    }

    function foldAll(value: boolean) {
        if (canFoldAll(value)) setFold(readScripts(workspace).map(script => script.id), value);
    }

    function labels() {
        const choice = choices.find(choice => choice.view === view);
        surface.setAttribute('aria-label', japanese() ? choice.jaLabel : choice.label);
    }

    const menu = attachScriptViewMenu(ScratchBlocks, workspace, host, surface, target =>
        view === 'free' ? !hasWorkspaceMenu() && (target === host || target.closest('.blocklyMainBackground') !== null) :
            surface.contains(target) && !target.closest('[data-script-view-block]'),
    () => {
        const ja = japanese();
        const submenus: ScriptViewSubmenu[] = [{
            label: ja ? 'コードの表示方法' : 'Code layout', icon: 'cleanup',
            choices: choices.map(choice => ({
                text: ja ? choice.jaLabel : choice.label,
                enabled: true,
                checked: choice.view === view,
                callback: () => chooseView(choice.view)
            }))
        }];
        if (view === 'free' && relations?.enabled) {
            const labels = ja ? {function: '関数の呼び出し', message: 'メッセージの送受信', reference: '拡張ブロックの参照'} :
                {function: 'Function calls', message: 'Message sends and receivers', reference: 'Extension block references'};
            submenus.push({
                label: ja ? '矢印の表示' : 'Show arrows', icon: 'arrows',
                choices: (['function', 'message', 'reference'] as const).map(kind => ({
                    text: labels[kind], enabled: true, checkbox: true, checked: relations.visibleKinds[kind],
                    callback() {
                        const before = relations.visibleKinds;
                        const next = {...before, [kind]: !before[kind]};
                        relations.setVisibility(next);
                        if (relations.visibleKinds[kind] === next[kind]) {
                            layoutAction(injection, next[kind] ? 'arrowsOn' : 'arrowsOff', [kind]);
                        }
                        onRelationVisibilityChange?.(next);
                    }
                }))
            });
        }
        return {
            submenus,
            deleteLabel: ja ? '削除' : 'Delete',
            deleteAllLabel: count => {
                const suffix = count > 1 ? '…' : '';
                return ja ? `すべてのブロック（${count}個）を削除${suffix}` :
                    `Delete all blocks (${count})${suffix}`;
            },
            options: [...foldOptions(), ...(relationLayoutInMenu && view === 'free' && semanticLayout && relationContext ? [{
                text: ja ? '呼び出しやメッセージに沿って並べる…' : 'Arrange scripts by calls and messages…',
                enabled: semanticLayout.canArrange(),
                callback: () => openRelationLayout()
            }] : [])],
            deletions: view === 'free' ? deletions?.() : undefined
        };
    });

    function render() {
        frame = undefined;
        labels();
        if (view === 'free') return;
        const {left, right, top} = svg.getBoundingClientRect();
        const toolbox = injection.querySelector(':scope > .blocklyToolboxDiv');
        const bounds = toolbox?.getBoundingClientRect();
        const horizontal = toolbox?.hasAttribute('data-horizontal-block-palette');
        const scale = workspace.scale || 1;
        const rendered = readScripts(workspace);
        // Include raised hats and labels, and exclude folded bodies, when measuring the visible gap.
        const boxes = scriptBounds(rendered.map(script => script.root));
        const scripts = rendered.map((script, index) => {
            const box = boxes[index];
            return {...script, x: script.origin.x + box.x, y: script.origin.y + box.y,
                width: box.width, height: box.height};
        });
        const placements = arrangeScripts(scripts, view, 'vertical', Math.max(64, 48 / scale))
            // Leave room for incoming arrowheads and return paths beside the fixed fold gutter.
            .map(placement => ({...placement, x: placement.x + 40 / scale}));
        const topInset = bounds && horizontal ? Math.max(0, bounds.bottom - top) : 0;
        const leftInset = bounds && !horizontal && bounds.left <= left + 2 ? bounds.width : 0;
        const rightInset = bounds && !horizontal && bounds.right >= right - 2 ? bounds.width : 0;
        for (const overlay of [surface, gutter]) {
            overlay.style.setProperty('--tw-script-view-top', `${topInset}px`);
            overlay.style.setProperty('--tw-script-view-left', `${leftInset}px`);
        }
        surface.style.setProperty('--tw-script-view-right', `${rightInset}px`);
        const projectedSvg = paintScripts(contents, placements, scale, rebuildProjection ? undefined : projection?.svg);
        projection = {surface, svg: projectedSvg, progressive: view === 'z'};
        rebuildProjection = false;
        paintFoldButtons(placements, scale);
        relations?.setProjection(projectedSvg, view === 'z');
        setScriptProjection(workspace, projection);
    }

    function update() {
        rebuildProjection = true;
        schedule();
    }

    function schedule() {
        if (view === 'free' || frame !== undefined) return;
        frame = window.requestAnimationFrame(render);
    }

    function setView(next: ScriptView) {
        if (next !== view) semanticDialog?.close();
        menu.close();
        editor?.dispose();
        editor = undefined;
        observer.disconnect();
        view = next;
        surface.hidden = view === 'free';
        gutter.hidden = view === 'free';
        foldStrip.style.removeProperty('transform');
        svg.toggleAttribute('data-script-serial', view !== 'free');
        labels();
        if (view === 'free') {
            projection = undefined;
            setScriptProjection(workspace);
            relations?.setProjection(null);
            contents.replaceChildren();
            foldStrip.replaceChildren();
            foldButtons.clear();
        }
        else {
            observer.observe(canvas, {attributes: true, attributeOldValue: true, childList: true, subtree: true});
            surface.scrollTo(0, 0);
            update();
        }
    }

    function chooseView(next: ScriptView) {
        setView(next);
        onChange?.(next);
    }

    surface.addEventListener('click', event => {
        event.stopPropagation();
        const id = (event.target as Element).closest('[data-script-view-block]')?.getAttribute('data-script-view-block');
        if (!id || (canShowBlock && !canShowBlock())) return;
        if (relationContext?.vm) {
            editor?.dispose();
            editor = openSerialScriptEditor(relationContext.vm, relationContext.getTarget(), id, document, getLocale());
            if (editor) return;
        }
        if (!canShowBlock?.()) return;
        chooseView('free');
        workspace.centerOnBlock(id);
    });
    const resize = new window.ResizeObserver(entries => {
        for (const {target, contentRect} of entries) {
            if (target === surface) {
                // The content box excludes the scrollbar. Use the layout already observed by the browser.
                gutter.style.height = `${contentRect.height}px`;
            } else update();
        }
    });
    resize.observe(host);
    resize.observe(surface);
    const language = new window.MutationObserver(() => {labels(); update();});
    language.observe(document.documentElement, {attributes: true, attributeFilter: ['lang']});
    // The Blockly keyboard listener is document-wide.
    surface.addEventListener('keydown', event => {
        if (event.key !== 'Tab') event.stopPropagation();
    });
    gutter.addEventListener('keydown', event => {
        if (event.key !== 'Tab') event.stopPropagation();
    });
    host.append(surface, gutter);
    surface.addEventListener('scroll', () => {
        const transform = `translateY(${-surface.scrollTop}px)`;
        if (foldStrip.style.transform !== transform) foldStrip.style.transform = transform;
        if (view !== 'free' && projection) setScriptProjection(workspace, projection);
    }, {passive: true});
    setView(initialView);
    return {
        update,
        relations,
        purity,
        labels,
        get view() { return view; },
        setView,
        chooseView,
        canRelate,
        openRelationLayout: () => openRelationLayout(),
        openInteractiveLayout: () => openRelationLayout(true),
        canFoldAll,
        foldAll,
        dispose() {
            semanticDialog?.close();
            editor?.dispose();
            setScriptProjection(workspace);
            restoreZoomRange();
            resize.disconnect();
            observer.disconnect();
            language.disconnect();
            if (frame !== undefined) window.cancelAnimationFrame(frame);
            menu.dispose();
            relations?.dispose();
            purity?.dispose();
            surface.remove();
            gutter.remove();
            foldButtons.clear();
            svg.removeAttribute('data-script-serial');
        }
    };
}

interface DockedScriptLayoutOptions {
    vm: {editingTarget?: object; runtime?: {getEditingTarget(): unknown}};
    workspace: LayoutWorkspace & ScriptViewMenuWorkspace & {
        options: {readOnly: boolean};
    };
    ScratchBlocks: ScriptViewMenuBlocks & {Events: RearrangementContext['events']; getMainWorkspace(): unknown};
    canUse(): boolean;
    locale: string;
    /** The host's elements around the workspace. Without them, the workspace's own element is the surface. */
    presentationElements?: PresentationElements | null;
}

const dockedViews = new WeakMap<object, ReturnType<typeof attachDockedScriptLayout>>();
const relationVisibilities = new WeakMap<object, {
    value: ScriptRelationVisibility;
    onChange?: (value: ScriptRelationVisibility) => void;
}>();

export function getDockedRelationVisibility(vm: object): ScriptRelationVisibility {
    return {...relationVisibilities.get(vm)?.value ?? {function: true, message: true}};
}

export function setDockedRelationVisibility(vm: object, visibility: ScriptRelationVisibility,
    onChange?: (value: ScriptRelationVisibility) => void) {
    relationVisibilities.set(vm, {value: {...visibility}, onChange});
    dockedViews.get(vm)?.view.relations?.setVisibility(visibility);
}

export function getDockedScriptLayout(vm: object) {
    return dockedViews.get(vm);
}

export function attachDockedScriptLayout({vm, workspace, ScratchBlocks, canUse, locale, presentationElements}: DockedScriptLayoutOptions) {
    const injection = workspace.getInjectionDiv();
    const {wrapper, extensionButton, watermark} = presentationElements?.(injection) ?? {};
    const host = wrapper?.parentElement ?? injection;
    // The stylesheet hides these on a hover surface and in an inactive split view by these marks.
    watermark?.setAttribute('data-code-watermark', '');
    extensionButton?.setAttribute('data-code-extension-button', '');
    const canArrange = () => {
        const group = host.closest('.dv-groupview');
        // The last sprite's workspace can stay visible when a stage or document group is active.
        return Boolean(vm.editingTarget && vm.runtime?.getEditingTarget() === vm.editingTarget &&
            canUse() && workspace.isVisible() && !workspace.isDragging() && !workspace.options.readOnly &&
            ScratchBlocks.getMainWorkspace() === workspace && !host.closest('[hidden], [inert]') &&
            (!group || group.classList.contains('dv-active-group')));
    };
    const getLocale = () => injection.ownerDocument.documentElement.lang || locale;
    const tidy = workspace as unknown as TidyWorkspace;
    const usedElsewhere = () => readElsewhere(vm as TidyProject, vm.editingTarget as Parameters<typeof readElsewhere>[1]);
    const tools = {
        unattachedBlocks: () => canArrange() ? countBlocks(unattachedStacks(tidy)) : 0,
        deleteUnattachedBlocks: () => canArrange() ? deleteUnattachedBlocks(tidy, ScratchBlocks.Events) : 0,
        unusedVariables: () => canArrange() ? unusedLocalVariables(tidy, usedElsewhere()).map(variable => variable.name) : [],
        deleteUnusedVariables: () => canArrange() ? deleteUnusedLocalVariables(tidy, ScratchBlocks.Events, usedElsewhere()) : 0,
        /** Align only. The native workspace cleanup can also prompt to delete project data. */
        cleanUp() {
            if (!canArrange() || view.view !== 'free') return;
            ScratchBlocks.Events.fireNow_();
            alignInColumns(workspace as unknown as Parameters<typeof alignInColumns>[0], ScratchBlocks.Events);
            ScratchBlocks.Events.fireNow_();
        }
    };
    const view = attachScriptView({workspace, ScratchBlocks, getLocale,
        canShowBlock: canArrange, semanticLayout: {events: ScratchBlocks.Events, canArrange}, relationLayoutInMenu: false,
        deletions: () => {
            const count = tools.unattachedBlocks();
            return [{text: unattachedLabel(count, getLocale()), enabled: count > 0, twPlusMenuIcon: 'delete',
                callback() { tools.deleteUnattachedBlocks(); }}];
        },
        onRelationVisibilityChange(value) {
            const change = relationVisibilities.get(vm)?.onChange;
            if (change) change(value);
            else setDockedRelationVisibility(vm, value);
        },
        relations: {vm: vm as ScriptRelationContext['vm'],
            getTarget: () => vm.editingTarget as ReturnType<ScriptRelationContext['getTarget']>,
            initialVisibility: getDockedRelationVisibility(vm)}});
    host.setAttribute('data-code-hover-surface', '');
    let dialog: ReturnType<typeof openRearrangement> | undefined;
    const attachment = {
        view,
        canArrange: () => canArrange() && !injection.querySelector(':scope > .tw-live-layout'),
        ...tools,
        open(locale: string) {
            if (!canArrange()) return;
            dialog?.close();
            dialog = openRearrangement({workspace, events: ScratchBlocks.Events, canArrange, target: () => vm.editingTarget}, locale);
        },
        dispose() {
            dialog?.close();
            view.dispose();
            host.removeAttribute('data-code-hover-surface');
            watermark?.removeAttribute('data-code-watermark');
            extensionButton?.removeAttribute('data-code-extension-button');
            if (dockedViews.get(vm) === attachment) dockedViews.delete(vm);
        }
    };
    dockedViews.set(vm, attachment);
    return attachment;
}
