/**
 * How a placed call block takes on a new shape: which argument keeps which contents.
 *
 * The call blocks of `turbowarp-named-functions` with one input per argument carry their function name
 * and arguments in `mutation.blockInfo.namedFunction`. A dynamic block takes its shape only once, so a
 * block with a new shape is a new block, made from the old one's XML. This file has the parts that
 * need no workspace.
 */

import {argumentLayoutAttribute} from './procedure-edits.ts';

export interface CallParameter {
    /** The block input. Its name follows the position, so it says nothing about which argument it holds. */
    input: string;
    /** The key in the arguments object, which is what an argument is known by. */
    name: string;
    type: string;
}

export type Renames = readonly (readonly [from: string, to: string])[];

/** The `mutation.blockInfo` of a call block. */
export interface CallBlockInfo {
    /** With a unique id, the call belongs to that function whatever its name, and the extension keeps it in step. */
    namedFunction: {id?: string; name: string; parameters: CallParameter[]};
    [key: string]: unknown;
}

export const readCallInfo = (value: unknown): CallBlockInfo | null => {
    let info = value as CallBlockInfo | null;
    if (typeof value === 'string') {
        try {
            info = JSON.parse(value);
        } catch {
            return null;
        }
    }
    const shape = info?.namedFunction;
    return shape && typeof shape.name === 'string' && Array.isArray(shape.parameters) &&
        shape.parameters.every(entry => typeof entry?.input === 'string' && typeof entry.name === 'string' &&
            typeof entry.type === 'string') ? info : null;
};

/** Text that is equal exactly when two call blocks have the same arguments in the same inputs. */
export const shapeKey = ({namedFunction: {parameters}}: CallBlockInfo) =>
    JSON.stringify(parameters.map(({input, name, type}) => [input, name, type]));

const kindOf = (type: string) => type === 'boolean' ? 'boolean' : type === 'string' ? 'text' : 'number';

const childrenOf = (element: Element | undefined, name: string) =>
    Array.from(element?.children ?? []).filter(child => child.localName.toLowerCase() === name);

function literal(document: Document, kind: string, id: string, text: string) {
    const [type, field] = kind === 'text' ? ['text', 'TEXT'] : ['math_number', 'NUM'];
    const shadow = document.createElement('shadow');
    shadow.setAttribute('type', type);
    shadow.setAttribute('id', id);
    const value = document.createElement('field');
    value.setAttribute('name', field);
    value.textContent = text;
    shadow.append(value);
    return shadow;
}

/** What was typed into an input, for an input of another kind. */
function carriedText(shadow: Element | undefined, kind: string) {
    const text = childrenOf(shadow, 'field')[0]?.textContent ?? '';
    if (kind === 'text') return text;
    return text.trim() !== '' && Number.isFinite(Number(text)) ? text : '0';
}

/**
 * The XML of a call block with the shape of `next`. Arguments are matched by name, or by `renames`: a plugged-in block and
 * a typed value stay with their argument. Blocks whose argument is gone, or that do not fit an argument
 * that became a Boolean, are returned in `left` to be put beside the call.
 * @param {Element} block XML of the placed block, as `Blockly.Xml.blockToDom` makes it.
 * @param {CallBlockInfo} next The info of a new block for the function.
 * @param {Array} renames The old and new name of each renamed argument, whose contents go to the new name.
 * @param {Function} fitsBoolean Whether the block with this ID can go into a Boolean input.
 * @returns {object | null} The new XML and the blocks left over, or null when it is not a call block.
 */
export function reshapeCall(block: Element, next: CallBlockInfo, renames: Renames, fitsBoolean: (blockId: string) => boolean) {
    const old = readCallInfo(childrenOf(block, 'mutation')[0]?.getAttribute('blockInfo'));
    if (!old) return null;
    const document = block.ownerDocument;
    const id = block.getAttribute('id') ?? '';
    const values = new Map(childrenOf(block, 'value').map(value => [value.getAttribute('name'), value]));
    const held = new Map(old.namedFunction.parameters.map(parameter => {
        const value = values.get(parameter.input);
        return [parameter.name, {kind: kindOf(parameter.type), plugged: childrenOf(value, 'block')[0], shadow: childrenOf(value, 'shadow')[0]}];
    }));
    const result = block.cloneNode(false) as Element;
    result.removeAttribute('x');
    result.removeAttribute('y');
    const mutation = document.createElement('mutation');
    mutation.setAttribute('blockInfo', JSON.stringify(next));
    // How the call shows its arguments is the author's choice, not the definition's.
    const layout = childrenOf(block, 'mutation')[0].getAttribute(argumentLayoutAttribute);
    if (layout) mutation.setAttribute(argumentLayoutAttribute, layout);
    result.append(mutation);

    const gone = new Set(renames.map(([from]) => from));
    const oldNames = new Map(renames.map(([from, to]) => [to, from]));
    // A shadow that moved to a new name keeps its ID, which an argument that takes over the old name must not get.
    const kept = new Set(Array.from(held.values(), ({shadow}) => shadow?.getAttribute('id')));
    const literalId = (kind: string, name: string) => {
        let made = `${id}-${kind}-${encodeURIComponent(name)}`;
        while (kept.has(made)) made += '-';
        return made;
    };
    const left = new Set(Array.from(held.values()).flatMap(({plugged}) => plugged ?? []));
    for (const {input, name, type} of next.namedFunction.parameters) {
        const kind = kindOf(type);
        const {kind: oldKind, plugged, shadow} = held.get(oldNames.get(name) ?? (gone.has(name) ? '' : name)) ?? {};
        const value = document.createElement('value');
        value.setAttribute('name', input);
        if (kind !== 'boolean') {
            // The ID depends only on the call and the argument, so tabs that share a project agree on it.
            value.append(oldKind === kind && shadow ? shadow.cloneNode(true) :
                literal(document, kind, literalId(kind, name), carriedText(shadow, kind)));
        }
        if (plugged && (kind !== 'boolean' || fitsBoolean(plugged.getAttribute('id') ?? ''))) {
            value.append(plugged.cloneNode(true));
            left.delete(plugged);
        }
        if (value.firstChild) result.append(value);
    }
    return {block: result, left: Array.from(left, plugged => plugged.cloneNode(true) as Element)};
}

export interface VmBlock {
    id: string;
    opcode: string;
    shadow?: boolean;
    parent?: string | null;
    comment?: string;
    fields?: Record<string, {value?: unknown; id?: unknown}>;
    inputs?: Record<string, {block?: string | null; shadow?: string | null}>;
    next?: string | null;
    mutation?: {blockInfo?: unknown; [key: string]: unknown};
}

/** Text that is equal exactly when a block of the VM has the same contents, wherever it lies. */
export function contentsOf(blocks: Record<string, VmBlock>, id: string | null | undefined): string {
    const read = (blockId: string | null | undefined): unknown => {
        const block = blockId ? blocks[blockId] : undefined;
        if (!block) return null;
        const sorted = <T>(record: Record<string, T> | undefined) =>
            Object.entries(record ?? {}).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
        return [block.id, block.opcode, sorted(block.fields).map(([name, field]) => [name, String(field.value), field.id ?? null]),
            sorted(block.inputs).map(([name, input]) => [name, read(input.block), input.shadow === input.block ? null : read(input.shadow)]),
            readCallInfo(block.mutation?.blockInfo) ? shapeKey(readCallInfo(block.mutation.blockInfo)) : null, read(block.next)];
    };
    return JSON.stringify(read(id));
}

/** The blocks with one of these opcodes among `blocks`, those inside another one first. */
export function callsInnerFirst(blocks: Record<string, VmBlock>, opcodes: readonly string[]): VmBlock[] {
    const depth = (block: VmBlock) => {
        let count = 0;
        for (let at: VmBlock | undefined = block; at?.parent && count < 10000; at = blocks[at.parent]) count++;
        return count;
    };
    return Object.values(blocks).filter(block => opcodes.includes(block.opcode))
        .map(block => ({block, depth: depth(block)})).sort((a, b) => b.depth - a.depth).map(({block}) => block);
}
