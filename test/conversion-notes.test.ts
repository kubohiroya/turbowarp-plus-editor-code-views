import assert from 'node:assert/strict';
import {test} from 'node:test';
import {notePorts, readConversionNotes} from '../dist/conversion-notes.js';

const port = Symbol.for('@kubohiroya/turbowarp-compute/conversion-notes/v1');
const target = {id: 'cat', blocks: {_blocks: {}}} as any;

test('conversion notes are read from the port, and are only a hint', context => {
    const warned = context.mock.method(console, 'warn', () => {});
    const read = (notes: unknown, of = target) => readConversionNotes({[port]: {notes}}, of, 'ja');
    assert.deepEqual(readConversionNotes(undefined, target, 'ja'), []);
    assert.deepEqual(readConversionNotes({}, target, 'ja'), []);
    assert.deepEqual(read((id: string, locale: string) => [{blockId: id, message: locale}, {blockId: 1}, null]), [{blockId: 'cat', message: 'ja', reason: 'conversion', level: 'problem'}]);
    assert.deepEqual(read(() => 'no list'), []);
    assert.deepEqual(read(() => [{blockId: 'a', message: 'b'}], {...target, isOriginal: false}), []);
    assert.equal(warned.mock.callCount(), 0);
    assert.deepEqual(read(() => {throw new Error('broken');}), []);
    assert.equal(warned.mock.callCount(), 1);
});

test('notes of both ports are read, and one that fails leaves the other', context => {
    context.mock.method(console, 'warn', () => {});
    const environment = {notes: () => [{blockId: 'a', message: 'elsewhere', level: 'caution'}, {blockId: 'b', message: 'no', level: 'other'}]};
    const runtime = {[port]: {notes: () => {throw new Error('broken');}}, [notePorts.environment]: environment};
    assert.deepEqual(readConversionNotes(runtime, target, 'en'), [{blockId: 'a', message: 'elsewhere', reason: 'environment', level: 'caution'},
        {blockId: 'b', message: 'no', reason: 'environment', level: 'problem'}]);
    assert.deepEqual(readConversionNotes(runtime, target, 'en', ['conversion']), []);
});
