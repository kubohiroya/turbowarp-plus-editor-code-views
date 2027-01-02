import {type CodeTarget} from './history.ts';

export const withoutEvents = (blocks, action) => {
    blocks.Events.disable();
    try {
        return action();
    } finally {
        blocks.Events.enable();
    }
};

type MeasuredField = {textElement_?: {textContent?: string | null} | null; size_?: {width: number}};
type MeasuredBlock = {
    rendered?: boolean;
    inputList: {fieldRow: MeasuredField[]}[];
    getRootBlock(): MeasuredBlock;
    getDescendants(ordered: boolean): MeasuredBlock[];
    render(bubble?: boolean): void;
};

/** The variables of a target and one of its scripts, as `targetXml` gives all of them. */
export function scriptXml(vm: {runtime: {getTargetForStage(): CodeTarget}}, target: CodeTarget, id: string) {
    const stage = vm.runtime.getTargetForStage();
    const globals = Object.values(stage.variables).map(variable => variable.toXML());
    const locals = target === stage ? [] : Object.values(target.variables).map(variable => variable.toXML(true));
    return `<xml xmlns="http://www.w3.org/1999/xhtml"><variables>${globals.join('')}${locals.join('')}</variables>` +
        `${(target.blocks as unknown as {blockToXML(id: string, comments: object): string}).blockToXML(id, target.comments)}</xml>`;
}

/**
 * Lay out again the blocks a workspace drew while it was not displayed. ScratchBlocks measures text with the
 * SVG it draws, which reads as no width in a hidden container, and keeps that width: labels then overlap and
 * blocks shrink. Children are laid out before their parents, so each parent takes their new size.
 * Returns whether anything was laid out again.
 */
export function remeasureHiddenFields(workspace: {getAllBlocks(ordered: boolean): MeasuredBlock[]}) {
    const unmeasured = (field: MeasuredField) => Boolean(field.textElement_?.textContent) && field.size_?.width === 0;
    const roots = new Set<MeasuredBlock>();
    for (const block of workspace.getAllBlocks(false)) {
        if (block.rendered && block.inputList.some(input => input.fieldRow.some(unmeasured))) roots.add(block.getRootBlock());
    }
    for (const root of roots) {
        for (const block of root.getDescendants(false).reverse()) {
            for (const input of block.inputList) {
                for (const field of input.fieldRow) if (field.size_ && field.textElement_) field.size_.width = 0;
            }
            if (block.rendered) block.render(false);
        }
    }
    return roots.size > 0;
}

export function targetXml(vm: {runtime: {getTargetForStage(): CodeTarget}}, target: CodeTarget) {
    const stage = vm.runtime.getTargetForStage();
    const globals = Object.values(stage.variables).map(variable => variable.toXML());
    const locals = target === stage ? [] : Object.values(target.variables).map(variable => variable.toXML(true));
    const comments = Object.values(target.comments).filter(comment => comment.blockId === null)
        .map(comment => comment.toXML());
    return `<xml xmlns="http://www.w3.org/1999/xhtml"><variables>${globals.join('')}${locals.join('')}</variables>` +
        `${comments.join('')}${target.blocks.toXML(target.comments)}</xml>`;
}
