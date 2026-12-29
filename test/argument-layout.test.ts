import assert from 'node:assert/strict';
import {test} from 'node:test';
import {kindOf, namesNextArgument, needsExternal, readArgumentLayout} from '../dist/argument-layout.js';

test('calls are kinds of their own by what they call, in the VM and in Blockly', () => {
    const info = {namedFunction: {name: 'add', parameters: []}};
    assert.notEqual(kindOf('procedures_call', {proccode: 'a %s'}), kindOf('procedures_call', {proccode: 'b %s'}));
    assert.equal(kindOf('x_call', {blockInfo: info}), kindOf('x_call', {blockInfo: JSON.stringify(info)}));
    assert.notEqual(kindOf('x_call', {blockInfo: info}), kindOf('x_call'));
    assert.equal(kindOf('looks_say', {blockInfo: '{'}), 'looks_say');
});

test('automatic goes external at any one limit, and an unknown layout is the default', () => {
    const plain = {count: 3, depth: 1, width: 480};
    assert.equal(needsExternal(plain), false);
    for (const more of [{count: 4}, {depth: 2}, {width: 481}]) assert.equal(needsExternal({...plain, ...more}), true);
    assert.equal(needsExternal({count: 3, depth: 0, width: 2000}), false, 'a long sentence of plain values stays inside');
    assert.deepEqual([undefined, 'other', 'auto', 'inline', 'external'].map(readArgumentLayout), ['auto', 'auto', 'auto', 'inline', 'external']);
});

test('words between two arguments name the next one, or only follow the one before', () => {
    for (const words of ['に、y座標を', 'に、yざひょうを', '초 동안 x:', ' y: ', 'saniyede x:']) assert.equal(namesNextArgument(words), true, words);
    for (const words of ['を', 'から', '秒で', 'に', 'の効果を', '>', ',', 'contains', '']) assert.equal(namesNextArgument(words), false, words);
});
