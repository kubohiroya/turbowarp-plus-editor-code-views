import assert from 'node:assert/strict';
import test from 'node:test';
import * as compatibility from '@kubohiroya/turbowarp-plus-editor-code-views/asset-edit-session';
import * as sessions from '@kubohiroya/turbowarp-plus-editor-sprite-panes/asset-edit-session';

test('old and new entry points share the same state and implementation', () => {
    for (const name of ['captureRecordingTarget', 'commitCostumeImage', 'createAssetEditSession',
        'moveSoundHistory', 'prepareAssetHistoryMove', 'trackCostumeImages'] as const) {
        assert.equal(typeof compatibility[name], 'function');
        assert.strictEqual(compatibility[name], sessions[name]);
    }
    const costume = {};
    const target = {id: 'a', getCostumes: () => [costume], getSounds: () => []};
    const vm = {editingTarget: target, runtime: {getTargetById: () => target}, _updateSvg() {}};
    const stop = compatibility.trackCostumeImages(vm);
    const oldEditor = compatibility.createAssetEditSession('costume');
    const nextEditor = sessions.createAssetEditSession('costume');
    try {
        assert.equal(sessions.trackCostumeImages(vm), stop);
        oldEditor.select(vm, 0);
        nextEditor.select(vm, 0);
        const previous = oldEditor.begin();
        const latest = nextEditor.begin();
        assert.equal(previous(), false);
        assert.equal(latest(), true);
        vm._updateSvg(costume);
        assert.equal(latest(), false);
    } finally {
        oldEditor.close();
        nextEditor.close();
        stop();
    }
});
