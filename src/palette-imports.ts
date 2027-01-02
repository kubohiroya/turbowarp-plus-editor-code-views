// SPDX-License-Identifier: MPL-2.0
import type {PaletteTarget} from './palette-category-visibility.js';

export type ImportedBlock = {opcode?: string; shadow?: boolean};

export interface ImportPort {
    shareBlocksToTarget?(payload: unknown, targetId: string, fromTargetId?: string): Promise<unknown>;
    shareBlocksToTargetWithReceipt?(payload: unknown, targetId: string, hooks?: unknown):
        Promise<{blockIds: readonly string[]} | null>;
}

/** A legacy share may return an unrelated value. Cancellation and invalid receipts never allow inference. */
export function importedIds(result: unknown, legacy: () => string[]): readonly string[] {
    if (result === null || result === false) return [];
    if (typeof result !== 'object' || !('blockIds' in result)) return legacy();
    const ids = (result as {blockIds?: unknown} | null)?.blockIds;
    return Array.isArray(ids) && ids.every(id => typeof id === 'string') ? ids : [];
}

/** Observe copies without changing the VM operation, including its error or receipt. */
export function observePaletteImports(vm: ImportPort, find: (id: string) => PaletteTarget | undefined,
    activate: (blocks: Iterable<ImportedBlock | undefined>) => void) {
    let active = true;
    function register<K extends keyof ImportPort>(key: K) {
        const method = vm[key];
        if (!method) return;
        const before = Object.getOwnPropertyDescriptor(vm, key);
        const wrapper = function (this: ImportPort, ...args: [unknown, string, unknown?]) {
            const [payload, id] = args;
            const target = active && find(id);
            const incoming = Array.isArray(payload) ? payload : (payload as {blocks?: unknown})?.blocks;
            const legacy = key === 'shareBlocksToTarget' && target?.blocks?._blocks && Array.isArray(incoming);
            const existing = legacy && new Set(Object.keys(target.blocks._blocks));
            const opcodes = legacy && new Set(incoming.filter(block => !block?.shadow && block?.opcode).map(block => block.opcode));
            const result = Reflect.apply(method, this, args);
            if (target) result.then(receipt => {
                if (!active || find(id) !== target) return;
                const table = target.blocks?._blocks ?? {};
                const ids = importedIds(receipt, () => legacy ? Object.keys(table)
                    .filter(key => !existing.has(key) && opcodes.has(table[key]?.opcode)) : []);
                if (ids.length) activate(ids.map(key => table[key]));
            }, () => {}).catch(error => console.warn('Unable to update imported palette groups', error));
            return result;
        };
        vm[key] = wrapper as ImportPort[K];
        return () => {
            if (vm[key] !== wrapper) return;
            if (before) Object.defineProperty(vm, key, before);
            else delete vm[key];
        };
    }
    const stopLegacy = register('shareBlocksToTarget');
    const stopReceipt = register('shareBlocksToTargetWithReceipt');
    return () => {
        active = false;
        stopReceipt?.();
        stopLegacy?.();
    };
}
