import type {RelationTarget} from './script-relations.ts';

/**
 * Where `turbowarp-compute` says, on the VM's runtime, which blocks keep a function from being converted for
 * its Workers. The extension words the messages; this package only draws them.
 */
const CONVERSION_NOTES_PORT = Symbol.for('@kubohiroya/turbowarp-compute/conversion-notes/v1');

export type ConversionNote = {blockId: string; message: string};

/** The notes on the blocks of a sprite. None without the extension, or when it fails: a mark is only a hint. */
export function readConversionNotes(runtime: unknown, target: RelationTarget, locale: string): readonly ConversionNote[] {
    if (target.isOriginal === false) return [];
    const port = (runtime as Record<symbol, {notes?(targetId: string, locale: string): unknown} | undefined> | undefined)?.[CONVERSION_NOTES_PORT];
    try {
        const notes = port?.notes?.(target.id, locale);
        return Array.isArray(notes) ? notes.flatMap(note =>
            typeof note?.blockId === 'string' && typeof note.message === 'string' ? [{blockId: note.blockId, message: note.message}] : []) : [];
    } catch (error) {
        console.warn('The notes of turbowarp-compute could not be read.', error);
        return [];
    }
}
