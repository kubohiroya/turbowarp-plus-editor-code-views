interface AssetTarget {
    id: string;
    getCostumes(): object[];
    getSounds(): object[];
}

interface AssetVM {
    editingTarget?: AssetTarget | null;
    runtime: {getTargetById(id: string): AssetTarget | undefined};
}

// A pending conversion must yield to a newer edit. An already displayed
// bitmap can still finish encoding until another image is committed.
const pendingEdits = new WeakMap<object, object>();
const committedImages = new WeakMap<object, object>();

export function commitCostumeImage(costume: object) {
    pendingEdits.delete(costume);
    const revision = {};
    committedImages.set(costume, revision);
    return () => committedImages.get(costume) === revision;
}

/** Follow the images a VM commits, so that a bitmap that finishes encoding late does not replace a newer image. */
export function trackCostumeImages(vm: any) {
    vm.onCostumeImageUpdate = commitCostumeImage;
    const updateSvg = vm._updateSvg;
    vm._updateSvg = function (this: any, costume: object | undefined, ...rest: unknown[]) {
        if (costume) commitCostumeImage(costume);
        return updateSvg.call(this, costume, ...rest);
    };
}

export function prepareAssetHistoryMove<T>(from: T[], to: T[], getCurrent: () => T) {
    return {
        item: from[from.length - 1],
        commit() {
            to.push(getCurrent());
            from.pop();
        }
    };
}

interface SoundHistoryItem {
    samples?: Float32Array;
    sampleRate: number;
    trimStart: number | null;
    trimEnd: number | null;
}

/** The part of the GUI's sound editor an undo or redo works with. */
export interface SoundHistoryEditor {
    undoStack: SoundHistoryItem[];
    redoStack: SoundHistoryItem[];
    getUndoItem(): SoundHistoryItem;
    handlePlay(): void;
    setState(state: {trimStart: number | null; trimEnd: number | null}, callback: () => void): void;
    /** Encode and store the samples. `updateHistory` runs once they are accepted. */
    submitNewSamples(samples: Float32Array, sampleRate: number, updateHistory: () => void): Promise<boolean>;
}

/** Undo or redo a sound edit, moving the history only when the restored sound is accepted. */
export async function moveSoundHistory(editor: SoundHistoryEditor, direction: 'undo' | 'redo') {
    const [from, to] = direction === 'undo' ? [editor.undoStack, editor.redoStack] : [editor.redoStack, editor.undoStack];
    const {item, commit} = prepareAssetHistoryMove(from, to, () => editor.getUndoItem());
    if (!item?.samples) return;
    if (await editor.submitNewSamples(item.samples, item.sampleRate, commit)) {
        editor.setState({trimStart: item.trimStart, trimEnd: item.trimEnd}, () => editor.handlePlay());
    }
}

export function captureRecordingTarget(vm: AssetVM) {
    const target = vm.editingTarget;
    return (currentVm: AssetVM) =>
        currentVm === vm && target && vm.runtime.getTargetById(target.id) === target ? target.id : undefined;
}

export function createAssetEditSession(kind: 'costume' | 'sound') {
    const assets = (target: AssetTarget) => kind === 'costume' ? target.getCostumes() : target.getSounds();
    let selection: {vm: AssetVM; target: AssetTarget; index: number; asset: object} | undefined;

    return {
        select(vm: AssetVM, index: number) {
            const target = vm.editingTarget;
            const asset = target && assets(target)[index];
            if (!target || !asset) {
                selection = undefined;
            } else if (selection?.vm !== vm || selection.target !== target ||
                    selection.index !== index || selection.asset !== asset) {
                selection = {vm, target, index, asset};
            }
        },
        begin() {
            const started = selection;
            const revision = {};
            if (started) pendingEdits.set(started.asset, revision);
            return () => started !== undefined && selection === started &&
                pendingEdits.get(started.asset) === revision &&
                started.vm.editingTarget === started.target &&
                started.vm.runtime.getTargetById(started.target.id) === started.target &&
                assets(started.target)[started.index] === started.asset;
        },
        cancelPending() {
            if (selection) pendingEdits.delete(selection.asset);
        },
        close() {
            selection = undefined;
        }
    };
}
