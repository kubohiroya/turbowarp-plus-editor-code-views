import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readCachedPureFunctionBlocks, readPureFunctionBlocks} from '../src/function-purity.ts';
import {registerScriptRelationResolver, type RelationBlock} from '../src/script-relations.ts';

const block = (id: string, opcode: string, values: Partial<RelationBlock> = {}): RelationBlock => ({id, opcode, ...values});
const definition = (id: string, next?: string, names: string[] = [], code = id) => [
    block(id, 'procedures_definition', {topLevel: true, next, inputs: {custom_block: {block: `${id}-prototype`}}}),
    block(`${id}-prototype`, 'procedures_prototype', {parent: id,
        mutation: {proccode: code, argumentnames: JSON.stringify(names)}})
];
const call = (id: string, code: string, values: Partial<RelationBlock> = {}) =>
    block(id, 'procedures_call', {mutation: {proccode: code}, ...values});
const read = (blocks: RelationBlock[], isAddonBlock = (_code: string) => false) =>
    readPureFunctionBlocks({id: 'sprite', blocks: {_blocks: Object.fromEntries(blocks.map(value => [value.id, value]))}},
        isAddonBlock).sort();

test('a definition and synchronous calls can be proven pure through branches, arguments and return values', () => {
    const blocks = [
        ...definition('base', 'return', ['value']),
        block('return', 'procedures_return', {parent: 'base', inputs: {VALUE: {block: 'add'}}}),
        block('add', 'operator_add', {parent: 'return', inputs: {NUM1: {block: 'argument'},
            NUM2: {block: 'number'}}}),
        block('number', 'math_number', {parent: 'add', shadow: true}),
        block('argument', 'argument_reporter_string_number', {parent: 'add', fields: {VALUE: {value: 'value'}}}),
        ...definition('wrapper', 'branch', ['flag']),
        block('branch', 'control_if', {parent: 'wrapper', inputs: {SUBSTACK: {block: 'inside'}}}),
        call('inside', 'base', {parent: 'branch', inputs: {value: {block: 'flag'}}}),
        block('flag', 'argument_reporter_boolean', {parent: 'inside', fields: {VALUE: {value: 'flag'}}}),
        call('outside', 'wrapper', {next: 'unrelated'}),
        block('unrelated', 'looks_show', {parent: 'outside'})
    ];
    assert.deepEqual(read(blocks), ['base', 'inside', 'outside', 'wrapper']);
});

test('external reads, writes and unknown effects exclude a definition and its indirect callers', () => {
    for (const opcode of [
        'data_variable', 'data_setvariableto', 'data_itemoflist', 'data_addtolist',
        'lmsTempVars2_getRuntimeVariable', 'lmsTempVars2_setRuntimeVariable', 'lmsTempVars2_getThreadVariable',
        'lmsTempVars2_setThreadVariable', 'operator_random', 'sensing_timer', 'event_broadcast',
        'looks_show', 'sound_play', 'other_extension_operation', 'kubohiroyanamedfunctions_callFunction',
        'kubohiroyanamedfunctions_returnValue'
    ]) {
        assert.deepEqual(read([
            ...definition('leaf', 'branch'),
            block('branch', 'control_if_else', {parent: 'leaf', inputs: {SUBSTACK2: {block: 'effect'}}}),
            block('effect', opcode, {parent: 'branch'}),
            ...definition('wrapper', 'inside'), call('inside', 'leaf', {parent: 'wrapper'}), call('outside', 'wrapper')
        ]), [], opcode);
    }
});

test('calls only use active inputs and argument reporters from their own procedure', () => {
    const blocks = [
        ...definition('pure'),
        call('show', 'pure', {inputs: {value: {block: 'literal', shadow: 'inactive'}}}),
        block('literal', 'math_number', {parent: 'show'}),
        block('inactive', 'data_variable', {parent: 'show', shadow: true}),
        call('hide', 'pure', {inputs: {value: {block: 'variable', shadow: 'fallback'}}}),
        block('variable', 'data_variable', {parent: 'hide'}),
        block('fallback', 'math_number', {parent: 'hide', shadow: true}),
        call('key-call', 'pure', {inputs: {value: {block: 'key'}}}),
        block('key', 'argument_reporter_string_number', {parent: 'key-call', fields: {VALUE: {value: 'last key pressed'}}})
    ];
    assert.deepEqual(read(blocks), ['pure', 'show']);
});

test('recursion, missing calls, ambiguous calls, runtime addon callbacks and malformed graphs fail closed', () => {
    const blocks = [
        ...definition('mutual-a', 'call-b'), call('call-b', 'mutual-b', {parent: 'mutual-a'}),
        ...definition('mutual-b', 'call-a'), call('call-a', 'mutual-a', {parent: 'mutual-b'}),
        ...definition('calls-missing', 'missing'), call('missing', 'no definition', {parent: 'calls-missing'}),
        ...definition('broken', 'missing-body'),
        ...definition('cyclic', 'conditional'), block('conditional', 'control_if', {parent: 'cyclic', next: 'conditional'}),
        ...definition('identical-a', undefined, [], 'same'), ...definition('identical-b', undefined, [], 'same'),
        ...definition('calls-ambiguous', 'ambiguous'), call('ambiguous', 'same', {parent: 'calls-ambiguous'}),
        ...definition('addon'), call('from-addon', 'addon'),
        ...definition('calls-addon', 'inside-addon'), call('inside-addon', 'addon', {parent: 'calls-addon'})
    ];
    assert.deepEqual(read(blocks, code => code === 'addon'), ['identical-a', 'identical-b']);
});

test('purity analysis never invokes extension-provided relationship resolvers', () => {
    let resolved = false;
    const remove = registerScriptRelationResolver({resolve() {resolved = true; return [];}});
    try {
        assert.deepEqual(read([...definition('pure'), call('call', 'pure')]), ['call', 'pure']);
        assert.equal(resolved, false);
    } finally {
        remove();
    }
});

test('cached purity follows structural VM changes and reuses results after moving a stack', () => {
    const records = [
        ...definition('base', 'return', ['value']),
        block('return', 'procedures_return', {parent: 'base', inputs: {VALUE: {block: 'parameter', shadow: 'number'}}}),
        block('parameter', 'argument_reporter_string_number', {parent: 'return', fields: {VALUE: {value: 'value'}}}),
        block('number', 'math_number', {parent: 'return', shadow: true}),
        block('random', 'operator_random', {parent: 'return'}),
        ...definition('outer', 'nested'), call('nested', 'base', {parent: 'outer'})
    ];
    const blocks = Object.fromEntries(records.map(record => [record.id, record]));
    const target = {id: 'sprite', blocks: {_blocks: blocks}};
    const noAddon = (_code: string) => false;
    const result = () => readCachedPureFunctionBlocks(target, noAddon);
    const original = result();
    assert.deepEqual([...original].sort(), ['base', 'nested', 'outer']);

    blocks.base.x = 100;
    blocks.base.y = 200;
    assert.equal(result(), original);

    blocks.return.inputs!.VALUE.block = 'random';
    assert.deepEqual(result(), []);
    blocks.return.inputs!.VALUE.block = 'parameter';
    assert.deepEqual([...result()].sort(), ['base', 'nested', 'outer']);

    blocks['base-prototype'].mutation!.argumentnames = '["renamed"]';
    assert.deepEqual(result(), []);
    blocks['base-prototype'].mutation!.argumentnames = '["value"]';
    assert.deepEqual([...result()].sort(), ['base', 'nested', 'outer']);

    assert.deepEqual(readCachedPureFunctionBlocks(target, code => code === 'base'), []);
});
