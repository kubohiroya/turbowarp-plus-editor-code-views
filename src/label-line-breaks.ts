// SPDX-License-Identifier: MPL-2.0
/**
 * Line breaks in the words of a block.
 *
 * Scratch Blocks starts a new row only before and after a branch, so the words of a block with a long
 * label make one long row. With this installed, a `\n` in a block's message, such as the `text` of an
 * extension block, starts a new line. Without it, the same message is drawn on one line with a space.
 *
 * The outline of the block is still drawn by Scratch Blocks, which sees one tall row in place of the
 * lines. A reporter stays on one line, because its rounded or slanted ends grow with its height.
 */

type Blockly = any;

interface Line {
    inputs: Blockly[];
    height: number;
}

const installed = new WeakMap<object, () => void>();

/**
 * Split a message into its lines, each with the arguments it uses, numbered from 1 again.
 * Gives nothing when there is no break to draw, or when the message does not use every argument once,
 * which Scratch Blocks reports.
 */
export function splitMessage(message: string, args: readonly unknown[]): {message: string; args: unknown[]}[] | undefined {
    const texts = message.split('\n').map(text => text.trim()).filter(Boolean);
    if (texts.length < 2) return undefined;
    const used = new Set<number>();
    let valid = true;
    const lines = texts.map(text => {
        const own: unknown[] = [];
        const renumbered = text.replace(/%%|%(\d+)/g, (token, digits?: string) => {
            if (!digits) return token;
            const index = Number(digits);
            if (used.has(index) || index < 1 || index > args.length) valid = false;
            used.add(index);
            return `%${own.push(args[index - 1])}`;
        });
        return {message: renumbered, args: own};
    });
    return valid && used.size === args.length ? lines : undefined;
}

/**
 * Draw the line breaks in block messages.
 * @param {Blockly} blocks The loaded ScratchBlocks. Blocks made before this keep one line.
 * @returns {() => void} Restores the original drawing.
 */
export function installLabelLineBreaks(blocks: Blockly): () => void {
    const {Block, BlockSvg} = blocks;
    const existing = installed.get(BlockSvg);
    if (existing) return existing;
    /** The inputs that end a line. */
    const breaks = new WeakSet<object>();
    /** The lines of a row that has several. Whatever replaces the row, such as another layout, draws it instead. */
    const linesOfRow = new WeakMap<object, Line[]>();
    const undo: (() => void)[] = [];

    function patch(owner: Blockly, name: string, make: (original: Function) => Function) {
        const original = owner[name];
        const patched = make(original);
        owner[name] = patched;
        undo.push(() => {if (owner[name] === patched) owner[name] = original;});
    }

    patch(Block.prototype, 'interpolate_', original => function (this: Blockly, message: string, args: unknown[], lastDummyAlign?: string) {
        const lines = splitMessage(message, args);
        if (!lines) return original.call(this, message, args, lastDummyAlign);
        lines.forEach((line, index) => {
            const last = index === lines.length - 1;
            original.call(this, line.message, line.args, last ? lastDummyAlign : undefined);
            if (!last) breaks.add(this.inputList.at(-1));
        });
    });

    /** The first line of a block is as tall as Scratch Blocks makes it. The others are as tall as what they hold. */
    function heightOf(inputs: Blockly[], first: boolean) {
        return Math.max(BlockSvg.MIN_BLOCK_Y_REPORTER, ...inputs.flatMap(input => {
            const child = input.connection?.targetBlock();
            const held = input.type !== blocks.INPUT_VALUE ? 0 :
                (child ? child.getHeightWidth().height : BlockSvg.INPUT_SHAPE_HEIGHT) + 2 * BlockSvg.INLINE_PADDING_Y;
            return [first ? input.renderHeight : held, ...input.fieldRow.map((field: Blockly) => field.getSize().height)];
        }));
    }

    patch(BlockSvg.prototype, 'renderCompute_', original => function (this: Blockly, iconWidth: number) {
        const rows = original.call(this, iconWidth);
        if (this.outputConnection) return rows;
        for (const row of rows) {
            if (row.type !== BlockSvg.INLINE || !row.slice(0, -1).some((input: Blockly) => breaks.has(input))) continue;
            const lines: Line[] = [{inputs: [], height: 0}];
            row.forEach((input: Blockly, index: number) => {
                lines.at(-1)!.inputs.push(input);
                if (breaks.has(input) && index < row.length - 1) lines.push({inputs: [], height: 0});
            });
            lines.forEach((line, index) => {line.height = heightOf(line.inputs, index === 0);});
            const height = lines.reduce((sum, line) => sum + line.height, 0);
            rows.bottomEdge += height - row.height;
            row.height = height;
            linesOfRow.set(row, lines);
        }
        return rows;
    });

    /** Place the fields and inputs of one line, and give its right end. */
    function drawLine(block: Blockly, {inputs, height}: Line, start: number, top: number, rightEdge: number): number {
        const middle = top + height / 2;
        let x = start;
        for (const input of inputs) {
            x = block.renderFields_(input.fieldRow, BlockSvg.getAlignedCursor_(x, input, rightEdge), middle);
            if (input.type !== blocks.INPUT_VALUE) continue;
            // An argument at the start of a block would cover the notch.
            if (block.previousConnection && top === 0) x = Math.max(x, BlockSvg.INPUT_AND_FIELD_MIN_X);
            input.connection.setOffsetInBlock(block.RTL ? -x : x, middle);
            block.renderInputShape_(input, x, middle);
            x += input.renderWidth + BlockSvg.SEP_SPACE_X;
        }
        return x - BlockSvg.SEP_SPACE_X;
    }

    patch(BlockSvg.prototype, 'renderDrawRight_', original => function (this: Blockly, steps: unknown[], rows: Blockly, iconWidth: number) {
        const emptied: [row: Blockly[], inputs: Blockly[]][] = [];
        let top = 0;
        rows.forEach((row: Blockly, index: number) => {
            let lineTop = top;
            const lines = linesOfRow.get(row);
            lines?.forEach((line, lineIndex) => {
                const start = row.paddingStart + (index || lineIndex ? 0 : Math.abs(iconWidth));
                rows.rightEdge = Math.max(rows.rightEdge, drawLine(this, line, start, lineTop, rows.rightEdge) + row.paddingEnd);
                lineTop += line.height;
            });
            if (lines) emptied.push([row, row.splice(0)]);
            top += row.height;
            // Scratch Blocks puts a divider between two branches with no words between them.
            if (row.type === blocks.NEXT_STATEMENT && rows[index + 1]?.type === blocks.NEXT_STATEMENT) top += BlockSvg.EXTRA_STATEMENT_ROW_Y;
        });
        try {
            return original.call(this, steps, rows, iconWidth);
        } finally {
            for (const [row, inputs] of emptied) row.push(...inputs);
        }
    });

    const uninstall = () => {
        installed.delete(BlockSvg);
        for (const restore of undo.splice(0).reverse()) restore();
    };
    installed.set(BlockSvg, uninstall);
    return uninstall;
}
