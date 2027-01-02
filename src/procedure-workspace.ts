import {drawVisibleBlocks} from './visible-blocks.ts';
import {type CodeTarget} from './history.ts';
import {isFoldedDefinition, removeObsoleteProcedureInputs, setFoldedDefinition} from './procedure-edits.ts';
import {decodeEdit, encodeEdit, isCommentEdit} from './protocol.ts';
import {attachScriptArrows} from './script-arrows.ts';
import {attachBlockMarks} from './block-marks.ts';
import {readNamedDefinition, type RelationBlock} from './script-relations.ts';
import {fitScriptInWorkspace} from './script-fit.ts';
import {withoutEvents, remeasureHiddenFields} from './workspace-xml.ts';

type ProcedureTarget = CodeTarget & {
    id: string;
    blocks: CodeTarget['blocks'] & {
        _blocks: Record<string, RelationBlock>;
        blockToXML(id: string, comments: CodeTarget['comments']): string;
        blocklyListen(event: object): void;
    };
};

const foldedBodyType = 'twplus_folded_body';

/** The mark below a folded hat: a statement that ends the stack and holds only its label. */
function registerFoldedBodyBlock(blocks) {
    blocks.Blocks[foldedBodyType] ??= {
        init() {
            this.jsonInit({
                message0: '%1', args0: [{type: 'field_label', name: 'LABEL', text: ''}],
                previousStatement: null, colour: '#9E9E9E', colourSecondary: '#8A8A8A', colourTertiary: '#757575'
            });
        }
    };
}

/**
 * An editor of one custom block definition script, for the functions section of a sprite tab.
 * It shares this page's ScratchBlocks, so extension blocks and field editors work as in the code area,
 * and it takes the code area's palette, zoom buttons and minimap, which show while the pointer is over it.
 * Edits go straight to the target's blocks, and edits made anywhere else reload it.
 * The definition hat cannot be moved or deleted here: moving it would rearrange the code area, and
 * deleting it would leave the calls in other scripts without a definition.
 */
export function attachProcedureEditor({vm, blocks, workspace, options, onError, homeDocument, element, target: codeTarget,
    definitionId, editable, attachNavigation, toolboxListeners, refreshParent, locale, focusBlock}) {
    const target = codeTarget as ProcedureTarget;
    const document: Document = element.ownerDocument;
    // ScratchBlocks injects only into a container in its own document, and a tab may mount before it is shown.
    const staging = document === homeDocument && element.isConnected ? null : homeDocument.createElement('div');
    if (staging) homeDocument.body.appendChild(staging);
    // The palette is the code area's, which holds the editing target's blocks; a read-only editor has none.
    const palette = (): Node | null => editable && vm.editingTarget === codeTarget ?
        workspace.options.languageTree?.cloneNode(true) ?? null : null;
    let editor;
    try {
        // An editable workspace gets the default categories when it has no toolbox.
        const defaultToolbox = blocks.Blocks.defaultToolbox;
        blocks.Blocks.defaultToolbox = null;
        try {
            editor = withoutEvents(blocks, () => blocks.inject(staging ?? element, {
                readOnly: !editable, toolbox: palette() ?? undefined,
                scrollbars: true, sounds: false, comments: true, trashcan: false,
                media: options.media, rtl: options.rtl, colours: options.colours, grid: options.grid,
                zoom: {...options.zoom, controls: true}
            }));
        } finally {
            blocks.Blocks.defaultToolbox = defaultToolbox;
        }
        if (staging) element.appendChild(editor.getInjectionDiv());
        drawVisibleBlocks(blocks, editor);
    } finally {
        staging?.remove();
    }
    // Injecting focuses the new workspace; the GUI keeps reading the code area as the main one.
    workspace.markFocused();

    function refreshPalette() {
        const tree = palette();
        if (tree && editor.toolbox_) editor.updateToolbox(tree);
    }
    if (editor.toolbox_) {
        // My Blocks lists every function of the target, as in the code area, not only the one shown here.
        const callbacks = {...editor.toolboxCategoryCallbacks_};
        const procedures = callbacks[blocks.PROCEDURE_CATEGORY_NAME];
        callbacks[blocks.PROCEDURE_CATEGORY_NAME] = flyoutWorkspace => vm.editingTarget === target ?
            blocks.Procedures.flyoutCategory(workspace) : procedures(flyoutWorkspace);
        editor.toolboxCategoryCallbacks_ = callbacks;
        toolboxListeners.add(refreshPalette);
    }
    // The zoom buttons and minimap show while the pointer is over the editor, as in the code area,
    // and so does the palette, which would otherwise sit over a single script all the time.
    element.setAttribute('data-code-hover-surface', '');
    element.setAttribute('data-hover-palette', '');
    let navigation: {dispose(): void} | undefined;
    try {
        navigation = attachNavigation?.(editor, blocks) ?? undefined;
    } catch (error) {
        onError(error);
    }

    const exists = () => vm.runtime.getTargetById(target.id) === target;
    // Scripts pulled out of the definition here stay in view until this editor closes.
    const detached = new Set<string>();
    const roots = () => [definitionId, ...detached].filter(id => id === definitionId ? target.blocks._blocks[id] :
        target.blocks._blocks[id]?.topLevel);
    function xml() {
        const stage: CodeTarget = vm.runtime.getTargetForStage();
        const globals = Object.values(stage.variables).map(variable => variable.toXML());
        const locals = target.isStage ? [] : Object.values(target.variables).map(variable => variable.toXML(true));
        return `<xml xmlns="http://www.w3.org/1999/xhtml"><variables>${globals.join('')}${locals.join('')}</variables>` +
            roots().map(id => target.blocks.blockToXML(id, target.comments)).join('') + '</xml>';
    }

    // A script can be folded to its hat, with a mark below it that unfolds it when clicked.
    // The dialog, for working on the whole body, always shows it.
    const modal = element.closest('dialog');
    const foldable = !modal;
    const foldLabels = /^ja(?:-|$)/i.test(locale) ? {fold: '折りたたみ', unfold: '折りたたみを解除', folded: '折りたたみ中'} :
        {fold: 'Fold', unfold: 'Unfold', folded: 'Folded'};
    const foldedBodyId = `${definitionId}:tw-plus-folded`;
    const folded = () => foldable && isFoldedDefinition(target.blocks._blocks[definitionId]);
    function fold(value: boolean) {
        const hat = target.blocks._blocks[definitionId];
        if (!editable || !exists() || !hat || isFoldedDefinition(hat) === value) return;
        setFoldedDefinition(hat, value);
        vm.runtime.emitProjectChanged();
        // A click or menu choice is still being handled, so reload after it.
        scheduleLoad();
    }
    // Add-ons append items such as cut to every block menu; these blocks offer only folding.
    function offerOnly(block, option: {text: string; enabled: boolean; callback(): void}) {
        block.contextMenu = editable;
        block.customContextMenu = options => {
            options.splice(0, options.length, option);
        };
        // Shown as ScratchBlocks shows a menu, without ContextMenu.show, where add-ons append and decorate items.
        block.showContextMenu_ = function (event) {
            if (this.workspace.options.readOnly || !this.contextMenu) return;
            const {ContextMenu, WidgetDiv} = blocks;
            WidgetDiv.show(ContextMenu, this.RTL, null);
            const menu = ContextMenu.populate_([{...option, callback() {
                ContextMenu.hide();
                option.callback();
            }}], this.RTL);
            ContextMenu.position_(menu, event, this.RTL);
            setTimeout(() => menu.getElement()?.focus(), 1);
        };
    }
    const unfoldOption = {text: foldLabels.unfold, enabled: true, callback: () => fold(false)};
    function showFolded(hat) {
        withoutEvents(blocks, () => {
            hat.nextConnection?.targetBlock()?.dispose(false);
            registerFoldedBodyBlock(blocks);
            const mark = blocks.Xml.domToBlock(blocks.Xml.textToDom(
                `<xml><block type="${foldedBodyType}" id="${foldedBodyId}"></block></xml>`).firstElementChild, editor);
            mark.setFieldValue(foldLabels.folded, 'LABEL');
            mark.setMovable(false);
            mark.setDeletable(false);
            mark.setEditable(false);
            offerOnly(mark, unfoldOption);
            hat.nextConnection?.connect(mark.previousConnection);
        });
    }

    let rendered: string | undefined;
    let positioned = false;
    function position() {
        return fitScriptInWorkspace(editor, definitionId, blocks);
    }
    function load() {
        if (!exists() || !target.blocks._blocks[definitionId]) return;
        const next = xml();
        if (next === rendered) return;
        const {scrollX, scrollY} = editor;
        try {
            withoutEvents(blocks, () => blocks.Xml.clearWorkspaceAndLoadFromXml(blocks.Xml.textToDom(next), editor));
        } catch (error) {
            onError(error);
            return;
        }
        rendered = next;
        const definition = editor.getBlockById(definitionId);
        if (definition) {
            definition.setMovable(false);
            definition.setDeletable(false);
            // A definition's own menu edits its inputs, which needs the callers that live in other scripts.
            // Only folding is offered here, and the dialog offers nothing.
            if (foldable) offerOnly(definition, folded() ? unfoldOption :
                {text: foldLabels.fold, enabled: true, callback: () => fold(true)});
            else definition.contextMenu = false;
            if (folded()) showFolded(definition);
        }
        editor.clearUndo();
        if (positioned) {
            editor.scrollX = scrollX;
            editor.scrollY = scrollY;
            editor.resize();
        } else positioned = position();
        reveal();
    }

    // A block to show, such as a call picked in the list of a function's uses. A folded script unfolds for it,
    // and a hidden tab shows it once it is laid out.
    let pendingBlock: string | undefined = focusBlock;
    function reveal() {
        if (!pendingBlock || !element.clientWidth || !element.clientHeight) return;
        const block = editor.getBlockById(pendingBlock);
        if (!block) {
            if (folded() && target.blocks._blocks[pendingBlock]) fold(false);
            else pendingBlock = undefined;
            return;
        }
        pendingBlock = undefined;
        fitScriptInWorkspace(editor, definitionId, blocks);
        block.select();
    }

    let disposed = false;
    let frame: number | undefined;
    const view = document.defaultView;
    function scheduleLoad() {
        if (disposed || frame !== undefined) return;
        frame = view.requestAnimationFrame(() => {
            frame = undefined;
            if (editor.isDragging()) scheduleLoad();
            else load();
        });
    }

    editor.addChangeListener(event => {
        if (!editable || !exists()) return;
        if (event.type === 'ui' && event.element === 'click' && event.blockId === foldedBodyId) {
            fold(false);
            return;
        }
        const edit = decodeEdit(encodeEdit(event));
        if (!edit) return;
        // The folded mark stands for the body the VM still has: nothing may take its place under the hat.
        if (folded() && (edit.blockId === foldedBodyId || edit.newParentId === definitionId ||
            edit.newParentId === foldedBodyId)) {
            rendered = undefined;
            scheduleLoad();
            return;
        }
        // The VM files comments under the editing target, whatever blocks container receives them.
        if (isCommentEdit(edit) && vm.runtime.getEditingTarget() !== target) {
            rendered = undefined;
            scheduleLoad();
            return;
        }
        try {
            target.blocks.blocklyListen(edit);
            if (edit.type === 'change' && edit.element === 'mutation') {
                removeObsoleteProcedureInputs(target.blocks, new Set([edit.blockId]));
            }
        } catch (error) {
            onError(error);
            rendered = undefined;
            scheduleLoad();
            return;
        }
        if ((edit.type === 'create' || edit.type === 'move') && edit.blockId !== definitionId &&
            target.blocks._blocks[edit.blockId]?.topLevel) detached.add(edit.blockId);
        rendered = xml();
        refreshParent(target);
    });

    const observer = new view.ResizeObserver(() => {
        if (!element.clientWidth || !element.clientHeight) return;
        // A tab may load its script before it is shown.
        withoutEvents(blocks, () => remeasureHiddenFields(editor));
        blocks.svgResize(editor);
        if (!positioned) positioned = position();
        reveal();
    });
    observer.observe(element);
    // A click elsewhere in the GUI gives the code area back its place as the main workspace,
    // which the GUI and the project search read through ScratchBlocks.getMainWorkspace().
    const releaseFocus = (event: Event) => {
        const node = event.target as Element;
        if (blocks.mainWorkspace !== editor || element.contains(node) ||
            node?.closest?.('.blocklyWidgetDiv, .blocklyDropDownDiv')) return;
        workspace.markFocused();
    };
    document.addEventListener('pointerdown', releaseFocus, true);
    vm.runtime.on('PROJECT_CHANGED', scheduleLoad);
    const relations = attachScriptArrows({workspace: editor, vm, getTarget: () => target,
        getLocale: () => locale});
    const purity = attachBlockMarks({workspace: editor, vm, getTarget: () => target, getLocale: () => locale});
    load();

    // In a modal dialog the rest of the page is inert, including the text and dropdown editors
    // ScratchBlocks keeps in the body. Lend them to the dialog, which covers the viewport so their
    // page coordinates still line up, as the block definition dialog does.
    const popups = modal ? [blocks.WidgetDiv?.DIV, blocks.DropDownDiv?.DIV_].filter(Boolean) as HTMLElement[] : [];
    const lent = popups.map(popup => ({popup, parent: popup.parentNode}));
    for (const popup of popups) modal.appendChild(popup);

    return {
        workspace: editor,
        flush() {blocks.Events.fireNow_();},
        showBlock(id: string) {
            pendingBlock = id;
            reveal();
        },
        dispose() {
            if (disposed) return;
            disposed = true;
            toolboxListeners.delete(refreshPalette);
            relations.dispose();
            purity.dispose();
            navigation?.dispose();
            element.removeAttribute('data-code-hover-surface');
            element.removeAttribute('data-hover-palette');
            observer.disconnect();
            document.removeEventListener('pointerdown', releaseFocus, true);
            vm.runtime.removeListener('PROJECT_CHANGED', scheduleLoad);
            if (frame !== undefined) view.cancelAnimationFrame(frame);
            if (blocks.mainWorkspace === editor) {
                blocks.hideChaff();
                workspace.markFocused();
            }
            if (lent.length) {
                blocks.WidgetDiv.hide?.(true);
                blocks.DropDownDiv.hideWithoutAnimation?.();
                for (const {popup, parent} of lent) (parent ?? homeDocument.body).appendChild(popup);
            }
            withoutEvents(blocks, () => editor.dispose());
        }
    };
}

const namedFunctionsExtension = 'kubohiroyanamedfunctions';
const DEFINITION_BLOCKS_PORT = Symbol.for('@kubohiroya/turbowarp-named-functions/definition-blocks/v1');
/** What this uses of the extension's port. Versions before functions had unique ids do not offer `newDefinition`. */
type DefinitionBlocksPort = {newDefinition?(targetId: string, name: string): string};
const escapeXml = (text: string) => text.replace(/[<>&"']/g, character =>
    ({'<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;'})[character]);

const createError = (message: string, code: 'duplicate' | 'invalid' | 'unavailable') => Object.assign(new Error(message), {code});

/**
 * Add a function definition of the name the functions section asked for. A Scratch custom block gets
 * that text and no arguments, which its own Edit dialog can add later; a named function is made by the
 * extension, with a unique id, or from the palette entry of an older version with that name. A name another definition here already has is refused.
 * The definition goes into the target's blocks directly, so it does not depend on the code area being
 * shown, and the code area is reloaded when it shows this target. Resolves with the id of the new hat.
 */
export async function createFunctionDefinition({vm, blocks, workspace, target: codeTarget, kind, name: asked, loadNamedFunctions,
    loadedTarget, refreshParent}) {
    const name = String(asked ?? '').replace(/\s+/g, ' ').trim();
    if (!name) throw createError('A function needs a name', 'invalid');
    const target = codeTarget as ProcedureTarget & {blocks: {_blocks: Record<string, {
        topLevel?: boolean; shadow?: boolean; x?: number; y?: number; opcode?: string;
        mutation?: {proccode?: string; [key: string]: unknown}; inputs?: Record<string, {block?: string}>; fields?: Record<string, {value?: unknown}>;
    }>}};
    const exists = () => vm.runtime.getTargetById(target.id) === target;
    const tops = () => Object.values(target.blocks._blocks).filter(block => block.topLevel && !block.shadow);
    // Below the scripts already there, in the code area's coordinates.
    function place() {
        const shown = loadedTarget() === target ? workspace : null;
        let x = Infinity;
        let bottom = -Infinity;
        for (const [id, block] of Object.entries(target.blocks._blocks)) {
            if (!block.topLevel || block.shadow) continue;
            x = Math.min(x, Number(block.x) || 0);
            const height = shown?.getBlockById(id)?.getHeightWidth?.().height;
            bottom = Math.max(bottom, (Number(block.y) || 0) + (height || 160));
        }
        return Number.isFinite(x) ? {x: Math.round(x), y: Math.round(bottom + 48)} : {x: 48, y: 48};
    }
    function insert(xml: string, id: string) {
        if (!exists()) throw new Error('The sprite was removed');
        target.blocks.blocklyListen({type: 'create', blockId: id, xml: {outerHTML: xml}});
        refreshParent(target);
        return id;
    }
    const id = blocks.utils.genUid();

    if (kind === 'procedure') {
        // %s, %n and %b would read as argument slots in the block text.
        if (/%[snb]/.test(name)) throw createError('The name reads as an argument', 'invalid');
        // Each definition has one prototype, so a prototype with this proccode means the block exists.
        if (Object.values(target.blocks._blocks).some(block =>
            block.opcode === 'procedures_prototype' && block.mutation?.proccode === name)) {
            throw createError('A block with this definition already exists', 'duplicate');
        }
        const {x, y} = place();
        return insert(`<block type="procedures_definition" id="${id}" x="${x}" y="${y}"><value name="custom_block">` +
            `<shadow type="procedures_prototype" id="${blocks.utils.genUid()}"><mutation proccode="${escapeXml(name)}" ` +
            `argumentids="[]" argumentnames="[]" argumentdefaults="[]" warp="false"></mutation></shadow></value></block>`, id);
    }

    if (!vm.extensionManager.isExtensionLoaded(namedFunctionsExtension)) {
        if (!loadNamedFunctions) throw Object.assign(new Error('named-functions is not loaded'), {code: 'unavailable'});
        await loadNamedFunctions();
        if (!vm.extensionManager.isExtensionLoaded(namedFunctionsExtension) || !exists()) {
            throw Object.assign(new Error('named-functions could not be loaded'), {code: 'unavailable'});
        }
    }
    const used = new Set(tops().filter(block => block.opcode === `${namedFunctionsExtension}_defineFunction`)
        .map(block => String(target.blocks._blocks[block.inputs?.NAME?.block]?.fields?.TEXT?.value ?? '').trim())
        .concat(tops().flatMap(block => readNamedDefinition(block)?.name ?? [])));
    if (used.has(name)) throw createError('A named function with this name already exists', 'duplicate');
    function insertHat(hat: Element) {
        // The extension gives no ids to the shadows; the VM needs one for each block.
        for (const node of hat.querySelectorAll('block, shadow')) {
            if (!node.getAttribute('id')) node.setAttribute('id', blocks.utils.genUid());
        }
        // The VM reads this as HTML, where only an end tag closes an element: `<mutation/>` would take in what follows.
        for (const node of hat.querySelectorAll('*')) if (!node.firstChild) node.append('');
        const {x, y} = place();
        hat.setAttribute('id', id);
        hat.setAttribute('x', String(x));
        hat.setAttribute('y', String(y));
        return insert(new XMLSerializer().serializeToString(hat), id);
    }
    const port = (vm.runtime as Record<symbol, DefinitionBlocksPort | undefined>)[DEFINITION_BLOCKS_PORT];
    if (port?.newDefinition) {
        return insertHat(new DOMParser().parseFromString(port.newDefinition(target.id, name), 'text/xml').documentElement);
    }
    // The palette entry has the defaults of the loaded version, including fields a newer one adds.
    const category = vm.runtime.getBlocksXML(target).find(entry => entry.id === namedFunctionsExtension);
    const palette = new DOMParser().parseFromString(category?.xml ?? '<xml/>', 'text/xml');
    const hat = [...palette.getElementsByTagName('block')]
        .find(block => block.getAttribute('type') === `${namedFunctionsExtension}_defineFunction`);
    if (!hat) throw Object.assign(new Error('named-functions has no define function block'), {code: 'unavailable'});
    const field = (name: string) => [...hat.children].find(child => child.getAttribute('name') === name)
        ?.getElementsByTagName('field')[0];
    const nameField = field('NAME');
    if (nameField) nameField.textContent = name;
    for (const name of ['DESCRIPTION', 'RETURNS']) {
        const text = field(name);
        if (text) text.textContent = '';
    }
    const schema = field('SCHEMA');
    if (schema) schema.textContent = '{"type":"object","properties":{}}';
    return insertHat(hat);
}
