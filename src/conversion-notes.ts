import type {RelationTarget} from './script-relations.ts';

/** Why a block has a note: a function that uses it cannot be converted for Workers, or it does not work somewhere else. */
export type NoteReason = 'conversion' | 'environment';
/**
 * A note on one block. The one who offers it words the message; this package only draws it. A `caution` is about a
 * block that works, but not everywhere or not in the same way.
 */
export type ConversionNote = {blockId: string; message: string; reason?: NoteReason; level?: 'problem' | 'caution'};

/** Where the notes are offered on the VM's runtime, as `{notes(targetId, locale)}`. */
export const notePorts: Readonly<Record<NoteReason, symbol>> = {
    conversion: Symbol.for('@kubohiroya/turbowarp-compute/conversion-notes/v1'),
    environment: Symbol.for('@kubohiroya/turbowarp-plus-editor/environment-notes/v1')
};
/** Emitted on the runtime when the notes changed although the project did not. */
export const NOTES_CHANGED = 'TW_PLUS_BLOCK_NOTES_CHANGED';

/** The notes on the blocks of a sprite. None without a port, or when it fails: a mark is only a hint. */
export function readConversionNotes(runtime: unknown, target: RelationTarget, locale: string,
    reasons: readonly NoteReason[] = ['conversion', 'environment']): readonly ConversionNote[] {
    if (target.isOriginal === false) return [];
    return reasons.flatMap(reason => {
        const port = (runtime as Record<symbol, {notes?(targetId: string, locale: string): unknown} | undefined> | undefined)?.[notePorts[reason]];
        try {
            const notes = port?.notes?.(target.id, locale);
            return Array.isArray(notes) ? notes.flatMap((note): ConversionNote[] =>
                typeof note?.blockId === 'string' && typeof note.message === 'string' ? [{blockId: note.blockId, message: note.message,
                    reason, level: note.level === 'caution' ? 'caution' : 'problem'}] : []) : [];
        } catch (error) {
            console.warn(`The ${reason} notes of blocks could not be read.`, error);
            return [];
        }
    });
}
