import {readScriptRelations, type RelationBlock, type RelationTarget} from './script-relations.ts';

// Only core operations with known behavior are allowed. Named Functions blocks, including
// synchronous calls and return values, can write the extension's observable last-error value.
const expressions = new Set([
    'text', 'math_number', 'math_integer', 'math_whole_number', 'math_positive_number', 'math_angle', 'colour_picker',
    'operator_add', 'operator_subtract', 'operator_multiply', 'operator_divide', 'operator_mod', 'operator_round',
    'operator_mathop', 'operator_lt', 'operator_equals', 'operator_gt', 'operator_and', 'operator_or', 'operator_not',
    'operator_join', 'operator_letter_of', 'operator_length', 'operator_contains'
]);
const statements = new Set(['control_if', 'control_if_else', 'control_repeat', 'procedures_return']);
const argumentsOf = (block: RelationBlock | undefined): Set<string> | undefined => {
    if (block?.opcode !== 'procedures_prototype') return;
    try {
        const names: unknown = JSON.parse(String(block.mutation?.argumentnames));
        if (Array.isArray(names) && names.every(name => typeof name === 'string')) return new Set(names);
    } catch {
        // An invalid signature cannot establish that an argument reporter reads a parameter.
    }
};

type Call = {definition: string; owner?: string};
type BlockMap = RelationTarget['blocks']['_blocks'];
const get = (blocks: BlockMap, id: string) => Object.hasOwn(blocks, id) ? blocks[id] : undefined;

/** Read a stack (or a call's inputs) and collect the procedures it depends on. */
function dependencies(blocks: BlockMap, calls: ReadonlyMap<string, Call>, parameters: ReadonlySet<string> | undefined,
    pending: string[], stack: boolean): Set<string> | undefined {
    const used = new Set<string>();
    const visited = new Set<string>();
    while (pending.length) {
        const id = pending.pop()!;
        const block = get(blocks, id);
        if (!block || visited.has(id)) return;
        visited.add(id);
        if (block.opcode === 'procedures_call') {
            const call = calls.get(id);
            if (!call) return;
            used.add(call.definition);
        } else if (block.opcode === 'argument_reporter_string_number' || block.opcode === 'argument_reporter_boolean') {
            // Outside its own signature an argument reporter can use runtime fallbacks (e.g. last key pressed).
            if (!parameters?.has(block.fields?.VALUE?.value as string)) return;
        } else if (!expressions.has(block.opcode) && !(stack && statements.has(block.opcode))) return;

        for (const {block: input} of Object.values(block.inputs ?? {})) if (input) pending.push(input);
        if (stack && block.next) pending.push(block.next);
    }
    return used;
}

/** Return IDs of definitions proved pure and of their calls with pure actual arguments. */
export function readPureFunctionBlocks(target: RelationTarget, isAddonBlock: (code: string) => boolean): string[] {
    if (target.isOriginal === false) return [];
    const blocks = target.blocks._blocks;
    const calls = new Map<string, Call>();
    for (const relation of readScriptRelations([target], {onlyProcedures: true})) {
        if (!relation.destination || isAddonBlock(relation.label)) continue;
        calls.set(relation.source.blockId, {definition: relation.destination.blockId,
            owner: relation.source.scriptId === relation.source.blockId ? undefined : relation.source.scriptId});
    }

    const parameters = new Map<string, ReadonlySet<string>>();
    const outstanding = new Map<string, number>();
    const dependents = new Map<string, string[]>();
    const verified: string[] = [];
    for (const block of Object.values(blocks)) {
        if (block.opcode !== 'procedures_definition' || block.parent || block.topLevel === false || block.shadow) continue;
        const prototype = get(blocks, block.inputs?.custom_block?.block ?? '');
        const code = prototype?.mutation?.proccode;
        const names = argumentsOf(prototype);
        if (!names || typeof code !== 'string' || isAddonBlock(code)) continue;
        parameters.set(block.id, names);
        const uses = dependencies(blocks, calls, names, block.next ? [block.next] : [], true);
        if (!uses) continue;
        if (!uses.size) verified.push(block.id);
        else outstanding.set(block.id, uses.size);
        for (const callee of uses) {
            const callers = dependents.get(callee);
            if (callers) callers.push(block.id);
            else dependents.set(callee, [block.id]);
        }
    }

    // Propagate from proven leaves. Cycles and callers of unverified procedures never enter the queue.
    for (let index = 0; index < verified.length; index++) {
        for (const caller of dependents.get(verified[index]) ?? []) {
            const remaining = outstanding.get(caller)! - 1;
            outstanding.set(caller, remaining);
            if (!remaining) verified.push(caller);
        }
    }
    const pure = new Set(verified);
    for (const [id, {definition, owner}] of calls) {
        if (!pure.has(definition)) continue;
        const inputs = Object.values(blocks[id].inputs ?? {}).flatMap(input => input.block ? [input.block] : []);
        const uses = dependencies(blocks, calls, parameters.get(owner), inputs, false);
        if (uses && [...uses].every(callee => pure.has(callee))) verified.push(id);
    }
    return verified;
}

const endInputs = Symbol();
type PurityResult = {input: unknown[]; ids: readonly string[]};
const purityResults = new WeakMap<RelationTarget, PurityResult>();

/** Reuse a result across view updates when the program read by the analyzer has not changed. */
export function readCachedPureFunctionBlocks(target: RelationTarget, isAddonBlock: (code: string) => boolean): readonly string[] {
    const blocks = target.blocks._blocks;
    const previous = purityResults.get(target);
    const input = previous?.input ?? [];
    let count = 0;
    let changed = !previous;
    // The signature is updated in place. Publish it with the matching result only after both succeed.
    purityResults.delete(target);
    const record = (value: unknown) => {
        if (changed || !Object.is(input[count], value)) {
            input[count] = value;
            changed = true;
        }
        count++;
    };
    record(target.id);
    record(target.isOriginal);
    // VM block records are mutable. Record the inputs to procedure resolution and purity checking,
    // leaving out coordinates, comments and inactive input links.
    for (const id of Object.keys(blocks)) {
        const block = blocks[id];
        record(id);
        record(block.id);
        record(block.opcode);
        record(block.parent);
        record(block.next);
        record(block.topLevel);
        record(block.shadow);
        switch (block.opcode) {
            case 'procedures_definition':
                record(block.inputs?.custom_block?.block);
                break;
            case 'procedures_prototype':
            case 'procedures_call': {
                const code = block.mutation?.proccode;
                if (block.opcode === 'procedures_prototype') record(String(block.mutation?.argumentnames));
                record(code);
                record(typeof code === 'string' && isAddonBlock(code));
                break;
            }
            case 'argument_reporter_string_number':
            case 'argument_reporter_boolean':
                record(block.fields?.VALUE?.value);
                break;
        }
        if (block.inputs) for (const name of Object.keys(block.inputs)) record(block.inputs[name].block);
        record(endInputs);
    }
    const result = !changed && count === input.length ? previous : {input, ids: readPureFunctionBlocks(target, isAddonBlock)};
    input.length = count;
    purityResults.set(target, result);
    return result.ids;
}
