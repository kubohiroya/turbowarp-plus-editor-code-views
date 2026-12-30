import assert from 'node:assert/strict';
import {test} from 'node:test';
import {JSDOM} from 'jsdom';
import {activePaletteLayout, maxFolderDepth, pathOfKey, itemAt, removeLayoutItem, applyPaletteLayoutToTree, folderCategoryId, insertLayoutItem, layoutPaletteOrder, layoutUsage,
    moveLayoutItem, parsePaletteLayouts, withDefaultLayout, materializePaletteLayout, duplicatePaletteLayout, reorderLayoutByCategories, resolvePaletteLayout, setLayoutWindow, updateLayoutItem} from '../dist/palette-layout.js';
import {createPaletteOrder} from '../dist/palette-category-visibility.js';

const group = (key, ref, mode = 'auto', label = undefined) => ({kind: 'group', key, ref, mode, ...(label ? {label} : {})});
const layout = items => ({id: 'l', name: 'L', items});
const shapeOf = item => item.kind === 'folder' ? `[${item.key}:${item.items.map(shapeOf).join(',')}]` :
    item.kind === 'separator' ? '|' : item.key;
const shape = value => value.items.map(shapeOf).join(' ');
const folder = (key, items = [], mode = 'auto') => ({kind: 'folder', key, label: key.toUpperCase(), mode, items});

test('saved layouts keep what is well formed and give unique keys', () => {
    const parsed = parsePaletteLayouts({active: 'b', sourceOrder: ['looks'], layouts: [
        {id: 'a', name: 'A', items: [group('x', 'motion'), group('x', 'looks', 'open'), {kind: 'nope'}, {kind: 'separator', key: 's'}]},
        {id: 'b', name: 'B', items: [{kind: 'folder', key: 'f', label: 'F', mode: 'open', items: [group('y', 'pen'), {kind: 'separator'}]}]},
        'junk'
    ]});
    assert.equal(parsed.active, 'b');
    assert.deepEqual(parsed.sourceOrder, ['looks']);
    assert.equal(parsed.layouts.length, 2);
    const [a, b] = parsed.layouts;
    assert.equal(a.items.length, 3);
    assert.notEqual(a.items[0].key, a.items[1].key);
    assert.equal(a.items[1].mode, 'open');
    assert.deepEqual(b.items[0].items.map(item => item.ref), ['pen']);
    assert.equal(parsePaletteLayouts({layouts: 'no'}), undefined);
    assert.equal(parsePaletteLayouts({layouts: [], active: 'missing'}).active, undefined);
});

test('an empty or unchosen layout leaves the palette showing every group', () => {
    assert.equal(activePaletteLayout(undefined), undefined);
    assert.equal(activePaletteLayout({layouts: [layout([{kind: 'separator', key: 's'}])], active: 'l'}), undefined);
    assert.equal(activePaletteLayout({layouts: [layout([group('a', 'motion')])]}), undefined);
    assert.equal(activePaletteLayout({layouts: [layout([group('a', 'motion')])], active: 'l'}).id, 'l');
});

test('usage counts references in folders too', () => {
    const usage = layoutUsage(layout([group('a', 'motion'), {kind: 'folder', key: 'f', label: '', mode: 'auto',
        items: [group('b', 'motion'), group('c', 'pen')]}]));
    assert.deepEqual([...usage], [['motion', 2], ['pen', 1]]);
});

test('items move before others, and into and out of folders', () => {
    const base = layout([group('a', 'motion'), group('b', 'looks'), {kind: 'folder', key: 'f', label: 'F', mode: 'auto', items: []},
        {kind: 'separator', key: 's'}]);
    let next = moveLayoutItem(base, 'b', {before: 'a'});
    assert.equal(shape(next), 'b a [f:] |');
    next = moveLayoutItem(next, 'a', {into: 'f'});
    assert.equal(shape(next), 'b [f:a] |');
    next = moveLayoutItem(next, 'b', {before: 'a'});
    assert.equal(shape(next), '[f:b,a] |');
    next = moveLayoutItem(next, 'a', {end: true});
    assert.equal(shape(next), '[f:b] | a');
    // A separator dropped in a folder lands before the folder.
    next = moveLayoutItem(next, 's', {before: 'b'});
    assert.equal(shape(next), '| [f:b] a');
    // A folder never goes into itself, and dropping an item on itself changes nothing.
    assert.equal(moveLayoutItem(next, 'f', {into: 'f'}), next);
    assert.equal(moveLayoutItem(next, 'a', {before: 'a'}), next);
    next = moveLayoutItem(next, 'a', {end: true, folder: 'f'});
    assert.equal(shape(next), '| [f:b,a]');
    assert.equal(shape(base), 'a b [f:] |', 'the layout given is left as it was');
    assert.equal(shape(insertLayoutItem(next, group('n', 'pen'), {before: 'missing'})), '| [f:b,a] n');
});

test('labels and modes change, and an empty label returns a group to its own name', () => {
    let next = updateLayoutItem(layout([group('a', 'motion')]), {index: 0}, {label: 'Move', mode: 'open'});
    assert.deepEqual(next.items[0], group('a', 'motion', 'open', 'Move'));
    next = updateLayoutItem(next, {index: 0}, {label: '  '});
    assert.equal(next.items[0].label, undefined);
});

const toolbox = () => new JSDOM(`<xml>
    <category id="motion" name="Motion" colour="#4C97FF"><block type="motion_movesteps"/></category>
    <category id="looks" name="Looks"><block type="looks_show"/></category>
    <sep/>
    <category id="kami" name="Kami"><block type="kami_a"/>
        <category id="kami/scene" name="Scene"><block type="kami_b"/></category>
        <category id="kami/actor" name="Actor"><block type="kami_c"/></category>
    </category>
    <category id="pen" name="Pen"><block type="pen_clear"/></category>
</xml>`, {contentType: 'text/xml'}).window.document.documentElement;
const tops = tree => Array.from(tree.children).map(child => child.tagName === 'category' ?
    `${child.getAttribute('id')}${child.querySelector('category') ? `(${Array.from(child.children).filter(item => item.tagName === 'category')
        .map(item => item.getAttribute('id')).join(',')})` : ''}` : child.tagName);

test('a layout rearranges the toolbox: its order, folders, labels, open items and separators', () => {
    const tree = toolbox();
    const folder = {kind: 'folder', key: 'f', label: 'Tools', mode: 'open', items: [group('p', 'pen'), group('m', 'motion')]};
    const applied = applyPaletteLayoutToTree(tree, layout([
        group('k', 'kami', 'open'), {kind: 'separator', key: 's1'}, group('l', 'looks', 'auto', 'Look'), group('dup', 'looks'),
        group('gone', 'missing'), folder, {kind: 'separator', key: 's2'}
    ]));
    assert.deepEqual(tops(tree), ['kami(kami/scene,kami/actor)', 'looks', 'looks~2', `${folderCategoryId(folder)}(pen,motion)`]);
    assert.equal(tree.querySelector('[id="looks"]').getAttribute('name'), 'Look');
    assert.deepEqual([...applied.pinned].sort(), [folderCategoryId(folder), 'kami'].sort());
    assert.deepEqual(applied.separatorsBefore, ['looks', null]);
    assert.deepEqual([...applied.folders], [folderCategoryId(folder)]);
    assert.equal(applied.placed.get('looks'), 'l');
    assert.equal(applied.placed.get('looks~2'), 'dup', 'a group referenced again is drawn again, as a copy');
    assert.equal(tree.querySelector('[id="looks~2"]').getAttribute('name'), 'Looks');
    assert.equal(tree.querySelector('[id="looks~2"] block').getAttribute('type'), 'looks_show');
});

test('a nested group the layout places itself leaves the group it was in', () => {
    const tree = toolbox();
    applyPaletteLayoutToTree(tree, layout([group('k', 'kami'), group('s', 'kami/scene')]));
    assert.deepEqual(tops(tree), ['kami(kami/actor)', 'kami/scene']);
});

test('while a layout is shown, the palette order reads and edits the layout', () => {
    const base = createPaletteOrder();
    base.setPinned('kami/scene', true);
    let current = layout([group('k', 'kami', 'open'), {kind: 'separator', key: 's'}, group('l', 'looks'),
        {kind: 'folder', key: 'f', label: 'F', mode: 'auto', items: [group('p', 'pen'), group('m', 'motion')]}]);
    const tree = toolbox();
    const applied = applyPaletteLayoutToTree(tree, current);
    const order = layoutPaletteOrder(base, {layout: () => current, applied: () => applied, change: next => { current = next; }});
    assert.deepEqual(order.categories(), []);
    assert.equal(order.isPinned('kami'), true);
    assert.equal(order.isPinned('looks'), false);
    assert.equal(order.isPinned('kami/scene'), true, 'groups the layout does not place keep the project order');
    order.setPinned('looks', true);
    assert.equal(current.items[2].mode, 'open');
    order.setCategories(['looks', folderCategoryId({key: 'f'}), 'kami']);
    assert.equal(shape(current), 'l | f k'.replace('f', '[f:p,m]'));
    order.setMembers(folderCategoryId({key: 'f'}), ['motion', 'pen']);
    assert.deepEqual(current.items.find(item => item.kind === 'folder').items.map(item => item.ref), ['motion', 'pen']);
    order.setMembers('kami', ['kami/actor', 'kami/scene']);
    assert.deepEqual(base.members('kami'), ['kami/actor', 'kami/scene']);
});

test('reordering by categories keeps separators where they were', () => {
    const next = reorderLayoutByCategories(layout([group('a', 'motion'), {kind: 'separator', key: 's'}, group('b', 'looks')]),
        ['looks', 'motion']);
    assert.equal(shape(next), 'b | a');
});

test('the preview leaves out what the palette leaves out, and nested groups follow the layout', () => {
    const offered = [{id: 'motion'}, {id: 'kami'}, {id: 'kami/scene', parent: 'kami'}, {id: 'kami/actor', parent: 'kami'}];
    const current = layout([{kind: 'separator', key: 's0'}, group('a', 'motion'), {kind: 'separator', key: 's1'},
        {kind: 'separator', key: 's2'}, group('b', 'motion'), group('c', 'gone'), group('k', 'kami'),
        {kind: 'folder', key: 'f', label: 'F', mode: 'auto', items: [group('d', 'gone')]}, group('e', 'kami/actor')]);
    const {omitted, nested} = resolvePaletteLayout(current, offered);
    assert.deepEqual(Object.fromEntries(omitted), {s0: 'separator', s2: 'separator', c: 'missing', d: 'missing', f: 'empty'});
    assert.deepEqual(nested('kami'), ['kami/scene']);
    // The same layout drawn into a toolbox agrees.
    const tree = toolbox();
    const applied = applyPaletteLayoutToTree(tree, current);
    assert.deepEqual(tops(tree), ['motion', 'motion~2', 'kami(kami/scene)', 'kami/actor']);
    assert.deepEqual(applied.separatorsBefore, ['motion~2']);
});

test('a copy of a group brings its own nested groups, and reordering and pinning in the palette edit the right reference', () => {
    let current = layout([group('k1', 'kami', 'open'), group('s', 'kami/scene'), group('k2', 'kami')]);
    const tree = toolbox();
    const applied = applyPaletteLayoutToTree(tree, current);
    assert.deepEqual(tops(tree), ['kami(kami/actor)', 'kami/scene', 'kami~2(kami/actor~2)']);
    assert.deepEqual([...applied.pinned], ['kami']);
    const order = layoutPaletteOrder(createPaletteOrder(), {layout: () => current, applied: () => applied, change: next => { current = next; }});
    assert.equal(order.isPinned('kami~2'), false);
    order.setPinned('kami~2', true);
    assert.deepEqual(current.items.map(item => item.mode), ['open', 'auto', 'open']);
    order.setCategories(['kami~2', 'kami/scene', 'kami']);
    assert.deepEqual(current.items.map(item => item.key), ['k2', 's', 'k1']);
});

test('the default layout comes first, holds only standard groups in source order, and its copies are ordinary layouts', () => {
    const saved = withDefaultLayout({layouts: [layout([group('a', 'motion')])], active: 'l'}, 'Standard');
    assert.deepEqual(saved.layouts.map(item => [item.id, item.builtin ?? false]), [['default', true], ['plus-standard', true],
        ['plus-variables', true], ['plus-editor', true], ['extensions', true], ['l', false]]);
    assert.equal(saved.active, 'l');
    assert.equal(withDefaultLayout(undefined, 'Standard').active, 'default');
    assert.equal(withDefaultLayout(saved, 'Standard').layouts.length, 6, 'it is added once');
    const builtin = saved.layouts[0];
    const items = materializePaletteLayout(builtin, ['motion', 'looks', 'pen'], ['pen']).items;
    assert.deepEqual(items.map(item => item.ref), ['motion', 'looks']);
    assert.equal(activePaletteLayout({...saved, active: 'default'}), undefined, 'without the groups it is left out');
    assert.equal(activePaletteLayout({...saved, active: 'default'}, ['motion']).items.length, 1);
    const copy = duplicatePaletteLayout({...builtin, items}, 'Copy');
    assert.equal(copy.builtin, undefined);
    assert.notEqual(copy.id, builtin.id);
    assert.deepEqual(copy.items.map(item => item.ref), ['motion', 'looks']);
    assert.ok(copy.items.every((item, index) => item.key !== items[index].key));
    const parsed = parsePaletteLayouts({layouts: [{id: 'default', name: 'S', builtin: true, items: []}, {id: 'x', builtin: true}]});
    assert.deepEqual(parsed.layouts.map(item => item.builtin ?? false), [true, false]);
});

test('drop-down windows keep their size per layout and item, and the palette opens always-open items at that size', () => {
    let current = layout([group('l', 'looks', 'open'), {kind: 'folder', key: 'f', label: 'F', mode: 'auto', items: [group('p', 'pen')]}]);
    current = setLayoutWindow(current, 'l', {width: 230.4, height: 5});
    current = setLayoutWindow(current, 'f', {width: 100});
    assert.deepEqual(current.windows, {l: {width: 230, height: 60}, f: {width: 100}});
    current = setLayoutWindow(current, 'f', {width: undefined});
    assert.deepEqual(current.windows, {l: {width: 230, height: 60}}, 'a window with nothing set is forgotten');

    const saved = parsePaletteLayouts({layouts: [{...current, windows: {...current.windows, junk: 'x', z: {width: 'wide'}, p: {pinned: true}}},
        {id: 'default', name: 'D', items: [], builtin: true, windows: {'default:looks': {height: 9999}}}]});
    assert.deepEqual(saved.layouts[0].windows, {l: {width: 230, height: 60}});
    assert.deepEqual(saved.layouts[1].windows, {'default:looks': {height: 1200}});
    assert.deepEqual(materializePaletteLayout(saved.layouts[1], ['looks']).windows, {'default:looks': {height: 1200}});

    const copy = duplicatePaletteLayout(current, 'C');
    assert.deepEqual(copy.windows, {[copy.items[0].key]: {width: 230, height: 60}});

    const applied = applyPaletteLayoutToTree(toolbox(), current);
    assert.ok(applied.pinned.has('looks'));
    assert.deepEqual(applied.sizes.get('looks'), {width: 230, height: 60});
    // Folding it in the palette folds the item, and the size stays for when it opens again.
    const order = layoutPaletteOrder(createPaletteOrder(), {layout: () => current, applied: () => applied, change: next => { current = next; }});
    order.setPinned('looks', false);
    assert.equal(current.items[0].mode, 'auto');
    assert.deepEqual(current.windows, {l: {width: 230, height: 60}});
});

test('folders go into folders, never into themselves or too deep, and a separator stays at the top level', () => {
    let next = layout([group('a', 'motion'), folder('f'), folder('g'), {kind: 'separator', key: 's'}]);
    next = moveLayoutItem(next, 'g', {into: 'f'});
    assert.equal(shape(next), 'a [f:[g:]] |');
    next = moveLayoutItem(next, 'a', {into: 'g'});
    assert.equal(shape(next), '[f:[g:a]] |');
    assert.deepEqual(pathOfKey(next, 'a'), {index: 0, children: [0, 0]});
    assert.equal(itemAt(next, pathOfKey(next, 'a')).ref, 'motion');
    // A folder never goes into itself or into a folder in it.
    assert.equal(moveLayoutItem(next, 'f', {into: 'g'}), next);
    assert.equal(moveLayoutItem(next, 'f', {before: 'a'}), next);
    // After the last item in a nested folder is the end of that folder; before an item is in its folder.
    next = insertLayoutItem(next, group('b', 'looks'), {end: true, folder: 'g'});
    next = insertLayoutItem(next, group('c', 'pen'), {before: 'a'});
    assert.equal(shape(next), '[f:[g:c,a,b]] |');
    // A separator dropped deep inside lands before the outermost folder.
    next = moveLayoutItem(next, 's', {before: 'b'});
    assert.equal(shape(next), '| [f:[g:c,a,b]]');
    // Out again, to the top level.
    next = moveLayoutItem(next, 'g', {end: true});
    assert.equal(shape(next), '| [f:] [g:c,a,b]');
    next = removeLayoutItem(next, pathOfKey(next, 'a'));
    assert.equal(shape(next), '| [f:] [g:c,b]');

    // Folders go only so deep: a folder that would go deeper lands next to the deepest folder it may go in.
    let deep = folder('d1');
    for (let depth = maxFolderDepth; depth > 1; depth--) deep = folder(`d${depth}`, [deep]);
    let chain = layout([deep, folder('x')]);
    assert.equal(pathOfKey(chain, 'd1').children.length, maxFolderDepth - 1);
    chain = moveLayoutItem(chain, 'x', {into: 'd1'});
    assert.equal(pathOfKey(chain, 'x').children.length, maxFolderDepth - 1, 'it goes next to the deepest folder');
    assert.equal(itemAt(chain, {index: 0, children: Array(maxFolderDepth - 1).fill(0)}).key, 'x');

    // Saved folders keep their folders, as deep as they may go.
    const saved = parsePaletteLayouts({layouts: [{id: 'l', name: 'L', items: [folder('p', [folder('q', [group('r', 'pen')])])]}]});
    assert.equal(shape(saved.layouts[0]), '[p:[q:r]]');
    let tooDeep = folder('z', [group('zz', 'pen')]);
    for (let depth = 0; depth < maxFolderDepth; depth++) tooDeep = folder(`z${depth}`, [tooDeep]);
    const parsed = parsePaletteLayouts({layouts: [{id: 'l', name: 'L', items: [tooDeep]}]}).layouts[0];
    let level = parsed.items[0];
    let depth = 1;
    while (level.items[0]?.kind === 'folder') { level = level.items[0]; depth++; }
    assert.equal(depth, maxFolderDepth);
});

test('a folder in a folder is drawn as a category in its category, and opens in place when always open', () => {
    const tree = toolbox();
    const inner = folder('in', [group('p', 'pen')], 'open');
    const outer = folder('out', [group('m', 'motion'), inner]);
    const current = layout([outer, group('l', 'looks')]);
    const applied = applyPaletteLayoutToTree(tree, current);
    assert.deepEqual(tops(tree), [`${folderCategoryId(outer)}(motion,${folderCategoryId(inner)})`, 'looks']);
    assert.ok(tree.querySelector(`[id="${folderCategoryId(inner)}"] > [id="pen"]`));
    assert.deepEqual([...applied.folders].sort(), [folderCategoryId(inner), folderCategoryId(outer)].sort());
    assert.ok(applied.pinned.has(folderCategoryId(inner)));
    assert.equal(applied.placed.get('pen'), 'p');
    assert.deepEqual([...layoutUsage(current)].sort(), [['looks', 1], ['motion', 1], ['pen', 1]]);
    // An empty folder in a folder is left out, and a folder of only empty folders too.
    const {omitted} = resolvePaletteLayout(layout([folder('e', [folder('ee')]), group('l', 'looks')]), [{id: 'looks'}]);
    assert.equal(omitted.get('e'), 'empty');
    assert.equal(omitted.get('ee'), 'empty');
    // Reordering in the palette reorders the folder the categories are in.
    const changes = [];
    const order = layoutPaletteOrder(createPaletteOrder(), {layout: () => current, applied: () => applied, change: next => changes.push(next)});
    order.setMembers(folderCategoryId(outer), [folderCategoryId(inner), 'motion']);
    assert.equal(shape(changes[0]), '[out:[in:p],m] l');
    order.setPinned(folderCategoryId(inner), false);
    assert.equal(changes[1].items[0].items[1].mode, 'auto', 'unpinning a folder in a folder folds it');
});

test('presets follow layout defaults, keep choices and never fall through to all blocks when empty', () => {
    const groups = ['motion', 'variables', 'lists', 'myBlocks', 'plusstage', 'twplusactorstate',
        'kubohiroyaeditorguide', 'kubohiroyanamedfunctions', 'pen', 'kubohiroyanamedvalues',
        'lmsTempVars2', 'kubohiroyanameddata'];
    const saved = withDefaultLayout(undefined, '標準', true);
    assert.equal(saved.active, 'plus-standard');
    assert.deepEqual(saved.layouts.map(layout => layout.name), ['標準', 'Plus標準', 'Plus変数', 'Plusエディタ', '機能拡張']);
    const refs = (active: string, ids = groups) => activePaletteLayout({...saved, active}, ids)!.items.map(item => item.ref);
    assert.deepEqual(refs('default'), groups.slice(0, 4));
    assert.deepEqual(refs('plus-standard'), ['motion', 'myBlocks']);
    assert.deepEqual(refs('plus-variables'), ['lmsTempVars2', 'kubohiroyanameddata', 'kubohiroyanamedvalues', 'kubohiroyanamedfunctions']);
    assert.deepEqual(refs('plus-editor'), ['plusstage']);
    assert.deepEqual(refs('extensions'), groups.slice(4));
    assert.deepEqual(refs('extensions', ['motion']), []);
    assert.deepEqual(refs('plus-variables', ['motion', 'pen']), []);
    assert.deepEqual(parsePaletteLayouts(saved), saved);
    assert.equal(withDefaultLayout({...saved, active: 'extensions'}, 'Standard', true).active, 'extensions');
});

test('reopening a localized preset list preserves manually reordered tabs and window sizes', () => {
    const saved = withDefaultLayout(undefined, 'Standard');
    saved.layouts.reverse();
    saved.layouts[0].windows = {'extensions:pen': {width: 240}};
    const localized = withDefaultLayout(parsePaletteLayouts(saved), '標準');
    assert.equal(localized.layouts[0].name, '機能拡張');
    assert.deepEqual(localized.layouts[0].windows, saved.layouts[0].windows);
});

test('catalog tabs survive localization, expose only loaded groups in catalog order and leave custom tabs intact', () => {
    const saved = withDefaultLayout(undefined, 'Standard');
    const custom = layout([group('x','motion')]);
    saved.layouts.push(custom, {id:'catalog-camera',name:'Camera',builtin:true,items:[],extensionIds:['camera','qr','scan']});
    const next = withDefaultLayout({...saved,active:'catalog-camera'},'標準');
    const preset = next.layouts.at(-1);
    assert.equal(next.layouts.at(-2), custom);
    assert.equal(next.active, preset.id);
    assert.deepEqual(materializePaletteLayout(preset, ['motion','scan','rtc','camera']).items.map(item=>item.ref),['camera','scan']);
    assert.deepEqual(materializePaletteLayout(preset, ['motion']).items, []);
});
