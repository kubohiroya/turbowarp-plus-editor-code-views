import assert from 'node:assert/strict';
import test from 'node:test';
import {observePaletteImports} from '../dist/palette-imports.js';

test('only a legacy share uses opcode inference, including with concurrent identical copies', async () => {
    const table: Record<string, {opcode: string}> = {existing: {opcode: 'one'}};
    const target = {id: 'a', isStage: false, getName: () => 'A', blocks: {_blocks: table}};
    const other = {opcode: 'one'}, mine = {opcode: 'one'};
    const calls: unknown[][] = [];
    let outcome: {blockIds: string[]} | Error | null | undefined;
    const vm = {
        async shareBlocksToTarget(_blocks: unknown, _id: string) {
            Object.assign(table, {other, mine});
            return outcome;
        },
        async shareBlocksToTargetWithReceipt(_blocks: unknown, _id: string) {
            if (outcome instanceof Error) throw outcome;
            return outcome ?? null;
        }
    };
    const stop = observePaletteImports(vm, () => target, blocks => calls.push([...blocks]));
    const reset = () => {delete table.other; delete table.mine;};
    outcome = {blockIds: ['mine']};
    await vm.shareBlocksToTarget([{opcode: 'one'}], 'a');
    assert.deepEqual(calls, [[mine]]);
    assert.equal(calls[0][0], mine);
    reset();
    outcome = null;
    await vm.shareBlocksToTarget([{opcode: 'one'}], 'a');
    await vm.shareBlocksToTargetWithReceipt([], 'a');
    outcome = new Error('partial');
    await assert.rejects(vm.shareBlocksToTargetWithReceipt([], 'a'), error => error === outcome);
    assert.equal(calls.length, 1);
    outcome = {blockIds: ['mine']};
    await vm.shareBlocksToTargetWithReceipt([], 'a');
    assert.equal(calls[1][0], mine);
    reset();
    outcome = undefined;
    await vm.shareBlocksToTarget([{opcode: 'one'}], 'a');
    assert.deepEqual(calls[2], [other, mine]);
    outcome = {blockIds: ['mine']};
    const pending = vm.shareBlocksToTargetWithReceipt([], 'a');
    stop();
    await pending;
    assert.equal(calls.length, 3);
});
