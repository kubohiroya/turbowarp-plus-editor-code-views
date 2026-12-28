/**
 * Argument blocks of `turbowarp-named-functions` act like the arguments of a custom block.
 *
 * Its `define` hat that shows the arguments holds one block for each, as a shadow. ScratchBlocks copies a
 * dragged shadow only for its own two argument reporters; for any other it drags the block around it. Here
 * the argument blocks count as such reporters too, so a drag out of the hat takes a copy. They also keep
 * their places: nothing else can be dropped into the hat.
 */

const DEFINITION_BLOCKS_PORT = Symbol.for('@kubohiroya/turbowarp-named-functions/definition-blocks/v1');

interface DefinitionBlocksPort {
    readonly hatOpcode: string;
    readonly argumentOpcode: string;
}

type Blockly = any;

/** @returns A function that puts ScratchBlocks back as it was. */
export function installNamedArgumentBlocks(runtime: object, blocks: Blockly): () => void {
    const port = () => (runtime as Record<symbol, DefinitionBlocksPort | undefined>)[DEFINITION_BLOCKS_PORT];
    const {scratchBlocksUtils: utils, RenderedConnection: {prototype: connection}, Gesture: {prototype: gesture},
        INPUT_VALUE, Events} = blocks;

    const isArgument = utils.isShadowArgumentReporter;
    const isNamedArgument = function (this: unknown, block: Blockly): boolean {
        return isArgument.call(this, block) || (block.isShadow() && block.type === port()?.argumentOpcode);
    };
    utils.isShadowArgumentReporter = isNamedArgument;

    // The copy and the drag that places it are one step to undo: the drag goes on in this group and ends it.
    const {duplicateOnDrag_: duplicate} = gesture;
    const duplicateInGroup = function (this: Blockly) {
        if (this.targetBlock_.type === port()?.argumentOpcode && !Events.getGroup()) Events.setGroup(true);
        return duplicate.call(this);
    };
    gesture.duplicateOnDrag_ = duplicateInGroup;

    const {isConnectionAllowed} = connection;
    const allowed = function (this: Blockly, candidate: Blockly, ...rest: unknown[]): boolean {
        return !(candidate.type === INPUT_VALUE && candidate.getSourceBlock().type === port()?.hatOpcode) &&
            isConnectionAllowed.call(this, candidate, ...rest);
    };
    connection.isConnectionAllowed = allowed;

    return () => {
        if (utils.isShadowArgumentReporter === isNamedArgument) utils.isShadowArgumentReporter = isArgument;
        if (gesture.duplicateOnDrag_ === duplicateInGroup) gesture.duplicateOnDrag_ = duplicate;
        if (connection.isConnectionAllowed === allowed) connection.isConnectionAllowed = isConnectionAllowed;
    };
}
