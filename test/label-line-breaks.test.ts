import assert from 'node:assert/strict';
import {test} from 'node:test';
import {splitMessage} from '../src/label-line-breaks.ts';

test('a message is split at its breaks, and each line numbers its own arguments', () => {
    assert.deepEqual(splitMessage('build %1 now\n head %3 of %2 ', ['a', 'b', 'c']),
        [{message: 'build %1 now', args: ['a']}, {message: 'head %1 of %2', args: ['c', 'b']}]);
    assert.deepEqual(splitMessage('%10\n%1 %2 %3 %4 %5 %6 %7 %8 %9', [...'abcdefghij'])?.map(line => line.args),
        [['j'], [...'abcdefghi']]);
    assert.deepEqual(splitMessage('100%% of\r\n%1', ['a']), [{message: '100%% of', args: []}, {message: '%1', args: ['a']}]);
});

test('a message without a break to draw is left to Scratch Blocks', () => {
    for (const message of ['build %1', '\nbuild %1\n', 'build %1\n \n']) assert.equal(splitMessage(message, ['a']), undefined);
});

test('a message that does not use every argument once is left to Scratch Blocks, which reports it', () => {
    for (const [message, args] of [['a\n%2', ['a']], ['%1\n%1', ['a']], ['a\nb', ['a']], ['a\n%0', ['a']]] as const) {
        assert.equal(splitMessage(message, args), undefined, message);
    }
});
