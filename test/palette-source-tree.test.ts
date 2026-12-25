import assert from 'node:assert/strict';
import {test} from 'node:test';
import {followPath, listSourceGroups, paletteSourceTree} from '../src/palette-source-tree.ts';

const groups = [
    {id: 'motion', name: '動き', blocks: ['( ) 歩動かす']},
    {id: 'control', name: '制御', blocks: ['( ) 秒待つ']},
    {id: 'json', name: 'JSON', extensionId: 'json', extensionName: 'JSON', blocks: []},
    {id: 'json/read', name: '読む', extensionId: 'json', extensionName: 'JSON', parent: 'json', blocks: ['( ) を読む']},
    {id: 'pen', name: 'ペン', extensionId: 'pen', extensionName: 'ペン', blocks: ['全部消す']}
];
const names = {standard: '標準', others: 'そのほか'};
const kinds = [{id: 'media', name: '表示', extensions: ['title']}, {id: 'data', name: 'データ', extensions: ['json']}];

test('the groups are sorted into the standard ones, the kinds of extensions that have any, and the others', () => {
    const tree = paletteSourceTree(groups, kinds, names);
    assert.deepEqual(tree.map(({name, children}) => [name, children.map(({id}) => id)]),
        [['標準', ['motion', 'control']], ['データ', ['json']], ['そのほか', ['pen']]]);
    assert.deepEqual(tree[1].children[0].children.map(({id}) => id), ['json/read']);
    assert.deepEqual(paletteSourceTree(groups, [], names).map(({name}) => name), ['標準', 'そのほか']);
    assert.deepEqual(followPath(tree, ['category:data', 'json', 'gone']).map(({id}) => id), ['category:data', 'json']);
});

test('the list is narrowed down by names, kinds and blocks, and sorted', () => {
    const tree = paletteSourceTree(groups, kinds, names);
    const list = (query: string, sort: 'palette' | 'name' | 'kind' | 'used' = 'palette') =>
        listSourceGroups(groups, tree, {query, sort, used: id => id === 'pen' ? 2 : 0, locale: 'ja'}).map(({id}) => id);
    assert.deepEqual(list('待つ'), ['control']);
    assert.deepEqual(list('データ　読む'), ['json/read']);
    assert.deepEqual(list('ｊｓｏｎ'), ['json', 'json/read']);
    assert.deepEqual(list('', 'used')[0], 'pen');
    assert.deepEqual(list('', 'kind'), groups.map(({id}) => id));
    assert.equal(list('なし').length, 0);
});
