import type {SavedPaletteLayouts} from './palette-layout.ts';

/**
 * The palette layout each code tab shows. The layouts belong to the project; the one a tab shows belongs to the
 * tab, so saving a choice in the block palette editor changes only the tab the code area is in. A tab that has not
 * chosen one shows the project's own choice.
 */
export interface PalettePaneChoice {
    /** The code tab the code area is in, or nothing when it is in none. */
    readonly current: string | undefined;
    setCurrent(paneId: string | undefined): void;
    /** The layout a tab has chosen, or nothing when it shows the project's choice. */
    get(paneId: string): string | undefined;
    set(paneId: string, layoutId: string | undefined): void;
    forget(paneId: string): void;
    /** The layouts with the current tab's choice as the active one. */
    shown(saved: SavedPaletteLayouts | undefined): SavedPaletteLayouts | undefined;
    /**
     * Keeps layouts saved in the block palette editor: the active one becomes the current tab's choice, and the
     * project's choice stays as it was. Without a current tab the project's choice changes, as before.
     */
    keep(saved: SavedPaletteLayouts, before: SavedPaletteLayouts | undefined): SavedPaletteLayouts;
    /** Called when the shown layout may have changed: another tab became current or a choice changed. */
    subscribe(listener: () => void): () => void;
    /** Called when a tab's choice changed, so the tab's saved state can be written again. */
    subscribeChosen(listener: (paneId: string) => void): () => void;
}

const choices = new WeakMap<object, PalettePaneChoice>();

export function getPalettePaneChoice(vm: object): PalettePaneChoice {
    let choice = choices.get(vm);
    if (choice) return choice;
    let current: string | undefined;
    const chosen = new Map<string, string>();
    const listeners = new Set<() => void>();
    const chosenListeners = new Set<(paneId: string) => void>();
    const notify = () => {for (const listener of listeners) listener();};
    choice = {
        get current() {
            return current;
        },
        setCurrent(paneId) {
            if (current === paneId) return;
            const before = current === undefined ? undefined : chosen.get(current);
            current = paneId;
            if (before !== (paneId === undefined ? undefined : chosen.get(paneId))) notify();
        },
        get: paneId => chosen.get(paneId),
        set(paneId, layoutId) {
            if (chosen.get(paneId) === layoutId) return;
            if (layoutId === undefined) chosen.delete(paneId);
            else chosen.set(paneId, layoutId);
            for (const listener of chosenListeners) listener(paneId);
            if (paneId === current) notify();
        },
        forget(paneId) {
            chosen.delete(paneId);
            if (current === paneId) choice!.setCurrent(undefined);
        },
        shown(saved) {
            const id = current === undefined ? undefined : chosen.get(current);
            if (!saved || id === undefined || !saved.layouts.some(layout => layout.id === id)) return saved;
            return {...saved, active: id};
        },
        keep(saved, before) {
            if (current === undefined) return saved;
            choice!.set(current, saved.active);
            const next: SavedPaletteLayouts = {...saved};
            if (before?.active !== undefined && saved.layouts.some(layout => layout.id === before.active)) {
                next.active = before.active;
            } else {
                delete next.active;
            }
            return next;
        },
        subscribe(listener) {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        subscribeChosen(listener) {
            chosenListeners.add(listener);
            return () => chosenListeners.delete(listener);
        }
    };
    choices.set(vm, choice);
    return choice;
}
