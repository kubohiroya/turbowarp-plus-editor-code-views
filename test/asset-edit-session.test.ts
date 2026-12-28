import assert from 'node:assert/strict';
import test from 'node:test';
import {
    captureRecordingTarget, commitCostumeImage, createAssetEditSession, moveSoundHistory, trackCostumeImages
} from '../dist/asset-edit-session.js';

function setup() {
    const target = (id: string) => {
        const costumes = [{}, {}], sounds = [{}, {}];
        return {id, costumes, sounds, getCostumes: () => costumes, getSounds: () => sounds};
    };
    const first = target('a'), second = target('b');
    const targets = new Map([[first.id, first], [second.id, second]]);
    const vm = {editingTarget: first as ReturnType<typeof target> | null, runtime: {getTargetById: (id: string) => targets.get(id)}};
    return {vm, first, second, targets};
}

for (const kind of ['costume', 'sound'] as const) {
    test(`a ${kind} edit that finishes late does not overwrite a newer edit of the same asset in another pane`, () => {
        const {vm} = setup();
        const left = createAssetEditSession(kind), right = createAssetEditSession(kind);
        left.select(vm, 0);
        right.select(vm, 0);
        const early = left.begin();
        assert.equal(early(), true);
        const late = right.begin();
        assert.equal(early(), false);
        assert.equal(late(), true);
    });

    test(`a ${kind} edit is dropped once another asset or sprite is selected, or its own is gone`, () => {
        const changes: ((context: ReturnType<typeof setup>, session: ReturnType<typeof createAssetEditSession>) => void)[] = [
            ({vm}, session) => session.select(vm, 1),
            ({vm, second}) => { vm.editingTarget = second; },
            ({targets, first}) => { targets.delete(first.id); },
            ({first}) => { first.costumes.shift(); first.sounds.shift(); },
            (_context, session) => session.close()
        ];
        for (const change of changes) {
            const context = setup();
            const session = createAssetEditSession(kind);
            session.select(context.vm, 0);
            const isCurrent = session.begin();
            assert.equal(isCurrent(), true);
            change(context, session);
            assert.equal(isCurrent(), false, change.toString());
        }
    });
}

test('selecting the same asset again keeps its edit', () => {
    const {vm} = setup();
    const session = createAssetEditSession('costume');
    session.select(vm, 0);
    const isCurrent = session.begin();
    session.select(vm, 0);
    assert.equal(isCurrent(), true);
});

test('drawing on the canvas or committing another image cancels a pending conversion', () => {
    const {vm, first} = setup();
    const session = createAssetEditSession('costume');
    session.select(vm, 0);
    const drawnOver = session.begin();
    session.cancelPending();
    assert.equal(drawnOver(), false);
    const replaced = session.begin();
    commitCostumeImage(first.costumes[0]!);
    assert.equal(replaced(), false);
});

test('a bitmap that finishes encoding late does not replace a newer image', () => {
    const costume = {}, other = {};
    const old = commitCostumeImage(costume);
    commitCostumeImage(other);
    assert.equal(old(), true);
    const latest = commitCostumeImage(costume);
    assert.equal(old(), false);
    assert.equal(latest(), true);
});

test('a vector image a VM commits replaces a bitmap that is still being encoded', () => {
    const drawn: unknown[][] = [];
    const vm: any = {_updateSvg(...args: unknown[]) { drawn.push([this === vm, ...args]); return 'drawn'; }};
    trackCostumeImages(vm);
    const costume = {};
    const isLatest = vm.onCostumeImageUpdate(costume);
    assert.equal(isLatest(), true);
    assert.equal(vm._updateSvg(costume, '<svg/>', 1, 2), 'drawn');
    assert.equal(isLatest(), false);
    vm._updateSvg(undefined, '<svg/>');
    assert.deepEqual(drawn, [[true, costume, '<svg/>', 1, 2], [true, undefined, '<svg/>']]);
});

test('a recording belongs to the sprite it was started for', () => {
    const {vm, first, second, targets} = setup();
    const resolve = captureRecordingTarget(vm);
    vm.editingTarget = second;
    assert.equal(resolve(vm), first.id);
    assert.equal(resolve(setup().vm), undefined);
    targets.delete(first.id);
    assert.equal(resolve(vm), undefined);
});

test('undo and redo move the sound history only when the restored sound is accepted', async () => {
    const item = (name: string) => ({name, samples: new Float32Array(1), sampleRate: 1, trimStart: 0, trimEnd: 1});
    let current = item('now'), accept = true;
    const played: unknown[] = [];
    const editor = {
        undoStack: [item('before')], redoStack: [] as ReturnType<typeof item>[], getUndoItem: () => current,
        handlePlay() { played.push('play'); },
        setState(state: unknown, callback: () => void) { played.push(state); callback(); },
        async submitNewSamples(samples: Float32Array, _rate: number, updateHistory: () => void) {
            if (!accept) return false;
            updateHistory();
            current = [...editor.undoStack, ...editor.redoStack, item('before')].find(entry => entry.samples === samples) ?? item('before');
            return true;
        }
    };
    const names = () => [editor.undoStack, editor.redoStack].map(stack => stack.map(entry => entry.name));
    accept = false;
    await moveSoundHistory(editor, 'undo');
    assert.deepEqual([names(), played], [[['before'], []], []]);
    accept = true;
    await moveSoundHistory(editor, 'undo');
    assert.deepEqual(names(), [[], ['now']]);
    assert.deepEqual(played, [{trimStart: 0, trimEnd: 1}, 'play']);
    await moveSoundHistory(editor, 'undo');
    assert.deepEqual(names(), [[], ['now']]);
    await moveSoundHistory(editor, 'redo');
    assert.deepEqual(names(), [['before'], []]);
});
