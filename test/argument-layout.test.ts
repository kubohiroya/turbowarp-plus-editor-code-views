import assert from 'node:assert/strict';
import {test} from 'node:test';
import {kindOf, needsExternal, readArgumentLayout} from '../dist/argument-layout.js';

test('calls are kinds of their own by what they call, in the VM and in Blockly', () => {
    const info = {namedFunction: {name: 'add', parameters: []}};
    assert.notEqual(kindOf('procedures_call', {proccode: 'a %s'}), kindOf('procedures_call', {proccode: 'b %s'}));
    assert.equal(kindOf('x_call', {blockInfo: info}), kindOf('x_call', {blockInfo: JSON.stringify(info)}));
    assert.notEqual(kindOf('x_call', {blockInfo: info}), kindOf('x_call'));
    assert.equal(kindOf('looks_say', {blockInfo: '{'}), 'looks_say');
});

test('automatic goes external at any one limit, and an unknown layout is the default', () => {
    const plain = {count: 3, depth: 2, width: 480};
    assert.equal(needsExternal(plain), false);
    for (const more of [{count: 4}, {depth: 3}, {width: 481}]) assert.equal(needsExternal({...plain, ...more}), true);
    assert.equal(readArgumentLayout('other'), 'inline');
});
