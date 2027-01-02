import assert from 'node:assert/strict';
import {test} from 'node:test';
import {scriptRelationMenu} from '../src/script-relation-menu.ts';
import {readScriptRelations, type RelationBlock, type RelationTarget} from '../src/script-relations.ts';

const block = (id: string, opcode: string, values: Partial<RelationBlock> = {}): RelationBlock => ({id, opcode, ...values});
const target = (id: string, blocks: RelationBlock[], values: Partial<RelationTarget> = {}): RelationTarget =>
    ({id, isOriginal: true, blocks: {_blocks: Object.fromEntries(blocks.map(value => [value.id, value]))}, ...values});
const field = (value: unknown) => ({value});
const input = (id: string) => ({block: id, shadow: id});
const definition = (id: string, code: string) => [
    block(id, 'procedures_definition', {topLevel: true, inputs: {custom_block: input(`${id}-prototype`)}}),
    block(`${id}-prototype`, 'procedures_prototype', {parent: id, shadow: true, mutation: {proccode: code}})
];
const call = (id: string, code: string, parent?: string) =>
    block(id, 'procedures_call', {parent, mutation: {proccode: code}});
const send = (id: string, name: string, wait = false, parent?: string) => [
    block(id, wait ? 'event_broadcastandwait' : 'event_broadcast', {parent, inputs: {BROADCAST_INPUT: input(`${id}-message`)}}),
    block(`${id}-message`, 'event_broadcast_menu', {parent: id, shadow: true, fields: {BROADCAST_OPTION: field(name)}})
];
const receive = (id: string, name: string) =>
    block(id, 'event_whenbroadcastreceived', {topLevel: true, fields: {BROADCAST_OPTION: field(name)}});
const named = (id: string, name: string, scope?: string) => [
    block(id, 'kubohiroyanamedfunctions_defineFunction', {
        topLevel: true, inputs: {NAME: input(`${id}-name`)}, fields: scope ? {SCOPE: field(scope)} : {}
    }),
    block(`${id}-name`, 'text', {parent: id, shadow: true, fields: {TEXT: field(name)}})
];
const namedCall = (id: string, name: string, start = false) => [
    block(id, `kubohiroyanamedfunctions_${start ? 'startFunction' : 'callFunction'}`, {inputs: {NAME: input(`${id}-name`)}}),
    block(`${id}-name`, 'text', {parent: id, shadow: true, fields: {TEXT: field(name)}})
];

test('custom blocks resolve within their target, including calls nested in control blocks and definitions', () => {
    const sprite = target('sprite', [block('flag', 'event_whenflagclicked'),
        block('loop', 'control_repeat', {parent: 'flag'}), call('nested-call', 'jump %s', 'loop'),
        ...definition('jump', 'jump %s'), call('recursive-call', 'jump %s', 'jump')]);
    const other = target('other', [...definition('other-jump', 'jump %s'), call('other-call', 'jump %s')]);
    const relations = readScriptRelations([sprite, other]);
    assert.deepEqual(relations.map(({source, destination}) => [source.blockId, source.scriptId, destination?.targetId,
        destination?.blockId]), [
        ['nested-call', 'flag', 'sprite', 'jump'], ['recursive-call', 'jump', 'sprite', 'jump'],
        ['other-call', 'other-call', 'other', 'other-jump']
    ]);
    assert.ok(relations.every(relation => relation.kind === 'function' && relation.wait && !relation.unresolved));
});

test('broadcasts fan out across original targets and use the VM case-insensitive matching', () => {
    const sender = target('sender', [...send('send', 'Hello'), ...send('wait', 'hELLO', true), receive('self', 'hello')]);
    const receiver = target('receiver', [receive('r1', 'HELLO'), receive('r2', 'Hello')]);
    const clone = {...receiver, id: 'clone', isOriginal: false};
    const relations = readScriptRelations([sender, receiver, clone, receiver]);
    assert.equal(relations.length, 6);
    for (const source of ['send', 'wait']) {
        assert.deepEqual(relations.filter(relation => relation.source.blockId === source).map(relation => relation.destination?.blockId),
            ['self', 'r1', 'r2']);
    }
    assert.ok(relations.every(relation => relation.kind === 'message' && relation.wait === (relation.source.blockId === 'wait')));
});

test('broadcast matching uses upper case, including non-ASCII names', () => {
    const relations = readScriptRelations([target('sprite', [...send('send', 'straße'), receive('receive', 'STRASSE')])]);
    assert.equal(relations[0].destination?.blockId, 'receive');
});

test('an active reporter never resolves to the menu or text shadow that it covers', () => {
    const blocks = [...send('message', 'literal'), ...namedCall('function', 'literal'),
        block('message-expression', 'operator_join', {parent: 'message'}),
        block('function-expression', 'data_variable', {parent: 'function'})];
    blocks.find(value => value.id === 'message')!.inputs!.BROADCAST_INPUT.block = 'message-expression';
    blocks.find(value => value.id === 'function')!.inputs!.NAME.block = 'function-expression';
    const relations = readScriptRelations([target('sprite', [...blocks, receive('receive', 'literal'), ...named('definition', 'literal')])]);
    assert.deepEqual(relations.map(relation => [relation.source.blockId, relation.unresolved, relation.destination]),
        [['message', 'dynamic', undefined], ['function', 'dynamic', undefined]]);
});

test('named functions respect sprite and global scope, including legacy global hats', () => {
    const a = target('a', [...named('a-local', 'local', 'sprite'), ...namedCall('a-call', 'local'),
        ...named('global', 'shared', 'global'), ...named('legacy', 'legacy')]);
    const b = target('b', [...named('b-local', 'local', 'sprite'), ...namedCall('b-call', 'local'),
        ...namedCall('b-global', 'shared'), ...namedCall('b-legacy', 'legacy'), ...namedCall('start', 'shared', true)]);
    const c = target('c', [...namedCall('hidden-local', 'local')]);
    const relations = readScriptRelations([a, b, c]);
    assert.deepEqual(relations.map(relation => [relation.source.blockId, relation.destination?.blockId, relation.unresolved]), [
        ['a-call', 'a-local', undefined], ['b-call', 'b-local', undefined], ['b-global', 'global', undefined],
        ['b-legacy', 'legacy', undefined], ['start', 'global', undefined], ['hidden-local', undefined, 'missing']
    ]);
    assert.equal(relations.find(relation => relation.source.blockId === 'start')!.wait, false);
    assert.equal(relations.find(relation => relation.source.blockId === 'b-global')!.wait, true);
});

test('fixed function menus name the same definitions as literal named calls', () => {
    const relations = readScriptRelations([target('sprite', [...named('fn', 'jump'),
        block('menu-call', 'kubohiroyanamedfunctions_callFunctionFromMenu', {fields: {FUNCTION: field('jump')}})])]);
    assert.equal(relations.length, 1);
    assert.equal(relations[0].destination?.blockId, 'fn');
    assert.equal(relations[0].label, 'jump');
});

test('a call with one input per argument names its function in the mutation', () => {
    const relations = readScriptRelations([target('sprite', [...named('fn', 'jump'),
        block('inputs-call', 'kubohiroyanamedfunctions_callFunctionWithInputs',
            {mutation: {blockInfo: {namedFunction: {name: 'jump', parameters: []}}}}),
        block('inputs-start', 'kubohiroyanamedfunctions_startFunctionWithInputs',
            {mutation: {blockInfo: {namedFunction: {name: 'jump', parameters: []}}}}),
        block('nameless', 'kubohiroyanamedfunctions_callFunctionWithInputs', {mutation: {}})])]);
    assert.deepEqual(relations.map(relation => [relation.source.blockId, relation.destination?.blockId, relation.label,
        relation.wait, relation.unresolved]), [
        ['inputs-call', 'fn', 'jump', true, undefined], ['inputs-start', 'fn', 'jump', false, undefined],
        ['nameless', undefined, '', true, 'missing']
    ]);
});

test('a named definition with a reporter in NAME is not treated as a callable literal definition', () => {
    const blocks = [...named('definition', 'hidden-name'), ...namedCall('call', 'hidden-name')];
    blocks.find(value => value.id === 'definition')!.inputs!.NAME.block = 'expression';
    blocks.push(block('expression', 'operator_join', {parent: 'definition'}));
    const relations = readScriptRelations([target('sprite', blocks)]);
    assert.equal(relations.length, 1);
    assert.equal(relations[0].unresolved, 'missing');
    assert.equal(relations[0].destination, undefined);
});

test('a hat that shows its arguments is a definition by the name and scope in its mutation', () => {
    const shown = (id: string, name: string, scope: string) => block(id, 'kubohiroyanamedfunctions_defineFunctionWithArguments',
        {topLevel: true, mutation: {blockInfo: {namedDefinition: {name, scope}}}});
    const first = target('first', [shown('all', ' add ', 'global'), shown('own', 'mine', 'sprite'), ...namedCall('to-own', 'mine')]);
    const second = target('second', [...namedCall('to-all', 'add'), ...namedCall('to-hidden', 'mine')]);
    assert.deepEqual(readScriptRelations([first, second]).map(({source, destination, unresolved}) =>
        [source.blockId, destination?.blockId ?? unresolved]), [['to-own', 'own'], ['to-all', 'all'], ['to-hidden', 'missing']]);
});

test('a function with a unique id is found by it, whatever other sprites call theirs', () => {
    const [one, two, gone] = ['1', '2', '3'].map(digit => digit.repeat(32));
    const hat = (id: string, name: string, scope: string, unique?: string) => block(id, 'kubohiroyanamedfunctions_defineFunctionWithArguments',
        {topLevel: true, mutation: {blockInfo: {namedDefinition: {name, scope, ...(unique ? {id: unique} : {})}}}});
    const inputs = (id: string, name: string, unique: string) => block(id, 'kubohiroyanamedfunctions_callFunctionWithInputs',
        {mutation: {blockInfo: {namedFunction: {id: unique, name, parameters: []}}}});
    const menu = (id: string, value: string) => block(id, 'kubohiroyanamedfunctions_callFunctionFromMenu', {fields: {FUNCTION: field(value)}});
    const read = (...targets: ReturnType<typeof target>[]) => readScriptRelations(targets).map(({source, destination, unresolved, label}) =>
        [source.blockId, label, destination?.blockId ?? unresolved]);
    const first = target('first', [hat('first-add', 'add', 'global', one), inputs('own', 'add', one)]);
    const second = target('second', [hat('second-add', 'add', 'global', two), inputs('other', 'add', one), menu('menu', `${one}:add`),
        menu('deleted', `${gone}:add`), ...namedCall('by-name', 'add')]);
    const third = target('third', namedCall('from-elsewhere', 'add'));
    assert.deepEqual(read(first, second, third), [['own', 'add', 'first-add'], ['other', 'add', 'first-add'], ['menu', 'add', 'first-add'],
        ['deleted', 'add', 'missing'], ['by-name', 'add', 'second-add'], ['from-elsewhere', 'add', 'ambiguous']]);
    // By name, one without an id comes before those with one in other sprites.
    const stage = target('stage', [hat('old-add', 'add', 'global')]);
    assert.deepEqual(read(first, second, third, stage).slice(-2), [['by-name', 'add', 'second-add'], ['from-elsewhere', 'add', 'old-add']]);
    // Another sprite cannot call one for its own sprite only, by its id either.
    assert.deepEqual(read(target('a', [hat('mine', 'add', 'sprite', one)]), target('b', [inputs('call', 'add', one)])), [['call', 'add', 'missing']]);
});

test('duplicate function definitions stay ambiguous rather than claiming a destination', () => {
    const sprite = target('sprite', [...definition('one', 'jump'), ...definition('two', 'jump'), call('call', 'jump'),
        ...named('local', 'shared', 'sprite'), ...namedCall('named-call', 'shared')]);
    const other = target('other', [...named('global', 'shared', 'global')]);
    assert.deepEqual(readScriptRelations([sprite, other]).map(relation => [relation.source.blockId, relation.unresolved,
        relation.destination]), [['call', 'ambiguous', undefined], ['named-call', 'ambiguous', undefined]]);
});

test('missing definitions and empty inputs do not invent destinations', () => {
    const relations = readScriptRelations([target('sprite', [call('unknown', 'not defined'),
        block('empty', 'event_broadcast'), ...send('no-receiver', 'not received')])]);
    assert.deepEqual(relations.map(relation => [relation.source.blockId, relation.unresolved, relation.label]), [
        ['unknown', 'missing', 'not defined'], ['empty', 'missing', ''], ['no-receiver', 'missing', 'not received']
    ]);
});

test('folding changes no relations, and extraction does not modify serialized project data', () => {
    const sprite = target('sprite', [...definition('fn', 'jump'), call('call', 'jump', 'fn'),
        ...send('send', 'ready', false, 'fn'), receive('receive', 'ready')]);
    const before = readScriptRelations([sprite]);
    sprite.blocks._blocks.fn.mutation = {'tw-plus-folded': 'true'};
    sprite.blocks._blocks.receive.mutation = {'tw-plus-folded': 'true'};
    const snapshot = structuredClone(sprite);
    assert.deepEqual(readScriptRelations([sprite]), before);
    assert.deepEqual(sprite, snapshot);
});

test('malformed parent cycles and dangling parents stop traversal without inventing roots', () => {
    const sprite = target('sprite', [...definition('fn', 'jump'), call('cycle-one', 'jump', 'cycle-two'),
        block('cycle-two', 'control_repeat', {parent: 'cycle-one'}), call('dangling', 'jump', 'absent'), call('valid', 'jump')]);
    assert.deepEqual(readScriptRelations([sprite]).map(relation => relation.source.blockId), ['valid']);
});

const yamlOpcode = (operation: string) => `kamishibai_${operation}`;
const declaredRuntime = (dynamicMenu?: () => [string, string][]) => ({_blockInfo: [{
    blocks: [
        {info: {opcode: 'documentHat', scriptRelations: {targets: [{channel: 'example.document', argument: 'DOCUMENT'}]}},
            json: {type: yamlOpcode('documentHat'), args0: [{type: 'field_dropdown', name: 'DOCUMENT', options: dynamicMenu ?? [['story.yml', 'doc:story']]}]}},
        {info: {opcode: 'documentRoot', scriptRelations: {references: [{channel: 'example.document', argument: 'DOCUMENT'}]}},
            json: {type: yamlOpcode('documentRoot'), args0: [{type: 'field_dropdown', name: 'DOCUMENT', options: dynamicMenu ?? [['story.yml', 'doc:story']]}]}},
        {info: {opcode: 'include', arguments: {DOCUMENT: {menu: 'includes'}},
            scriptRelations: {references: [{channel: 'example.document', argument: 'DOCUMENT'}]}},
            json: {type: yamlOpcode('include'), args0: [{type: 'input_value', name: 'DOCUMENT'}]}},
        {info: {opcode: 'scene', scriptRelations: {targets: [{channel: 'example.scene', argument: 'SCENE'}]}},
            json: {type: yamlOpcode('scene')}},
        {info: {opcode: 'goto', scriptRelations: {references: [{channel: 'example.scene', argument: 'SCENE'}, {channel: 'bad channel!', argument: 'SCENE'}]}},
            json: {type: yamlOpcode('goto')}},
        {info: {}, xml: '<button/>'}
    ],
    menus: [{json: {type: yamlOpcode('menu_includes'), args0: [{type: 'field_dropdown', name: 'includes', options: () => [['part.yml', 'doc:part']]}]}}]
}]});
const documentHat = (id: string, value: string) =>
    block(id, yamlOpcode('documentHat'), {topLevel: true, fields: {DOCUMENT: field(value)}});

test('extension blocks declare references by channel, including blocks inside a script and fan-out', () => {
    const runtime = declaredRuntime();
    const stage = target('stage', [
        block('root', yamlOpcode('documentRoot'), {topLevel: true, fields: {DOCUMENT: field('doc:story')}}),
        documentHat('story', 'doc:story'),
        block('include', yamlOpcode('include'), {parent: 'story', inputs: {DOCUMENT: input('include-menu')}}),
        block('include-menu', yamlOpcode('menu_includes'), {parent: 'include', shadow: true, fields: {includes: field('doc:part')}}),
        block('scene', yamlOpcode('scene'), {parent: 'include', inputs: {SCENE: input('scene-name')}}),
        block('scene-name', 'text', {parent: 'scene', shadow: true, fields: {TEXT: field('opening')}})
    ], {runtime});
    const sprite = target('sprite', [documentHat('part', 'doc:part'), documentHat('part-copy', 'doc:part'),
        block('flag', 'event_whenflagclicked', {topLevel: true}),
        block('goto', yamlOpcode('goto'), {parent: 'flag', inputs: {SCENE: input('goto-name')}}),
        block('goto-name', 'text', {parent: 'goto', shadow: true, fields: {TEXT: field('opening')}})], {runtime});
    const relations = readScriptRelations([stage, sprite]);
    assert.deepEqual(relations.map(({kind, source, destination, label, unresolved}) =>
        [kind, source.blockId, destination?.targetId, destination?.blockId, destination?.scriptId, label, unresolved]), [
        ['reference', 'root', 'stage', 'story', 'story', 'story.yml', undefined],
        ['reference', 'include', 'sprite', 'part', 'part', 'part.yml', undefined],
        ['reference', 'include', 'sprite', 'part-copy', 'part-copy', 'part.yml', undefined],
        ['reference', 'goto', 'stage', 'scene', 'story', 'opening', undefined]
    ]);
});

test('declared references report computed and missing values without executing a failing menu', () => {
    const runtime = declaredRuntime(() => { throw new Error('menu unavailable'); });
    const stage = target('stage', [
        documentHat('story', 'doc:story'),
        block('root', yamlOpcode('documentRoot'), {topLevel: true, fields: {DOCUMENT: field('doc:other')}}),
        block('goto', yamlOpcode('goto'), {topLevel: true, inputs: {SCENE: {block: 'reporter', shadow: 'goto-name'}}}),
        block('reporter', 'operator_join', {parent: 'goto'}),
        block('goto-name', 'text', {parent: 'goto', shadow: true, fields: {TEXT: field('opening')}}),
        block('empty', yamlOpcode('goto'), {topLevel: true})
    ], {runtime});
    assert.deepEqual(readScriptRelations([stage]).map(({source, label, unresolved}) => [source.blockId, label, unresolved]), [
        ['root', 'doc:other', 'missing'], ['goto', '', 'dynamic'], ['empty', '', 'missing']
    ]);
    // Without a runtime or declarations, extension blocks contribute nothing.
    assert.deepEqual(readScriptRelations([{...stage, runtime: undefined}]), []);
});

test('registered and per-call resolvers add relations, and a failing resolver keeps the others', async () => {
    const {registerScriptRelationResolver} = await import('../src/script-relations.ts');
    const sprite = target('sprite', [receive('hat', 'go'), ...send('send', 'go')]);
    const unregister = registerScriptRelationResolver({resolve: programs => programs.flatMap(({endpoint}) => {
        const source = endpoint('send');
        const destination = endpoint('hat');
        return source && destination ? [{kind: 'reference' as const, source, destination, label: 'extra', wait: true}] : [];
    })});
    try {
        const relations = readScriptRelations([sprite], {resolvers: [{resolve() { throw new Error('broken'); }}]});
        assert.deepEqual(relations.map(relation => [relation.kind, relation.label]), [['message', 'go'], ['reference', 'extra']]);
    } finally {
        unregister();
    }
    assert.deepEqual(readScriptRelations([sprite]).map(relation => relation.kind), ['message']);
});

test('a JSON argument declares one reference per string value of the first object path that exists', () => {
    const routes = {channel: 'example.scene', argument: 'ROUTES', json: {objectPaths: [['routes'], []]}};
    const runtime = {_blockInfo: [{blocks: [
        {info: {scriptRelations: {targets: [{channel: 'example.scene', argument: 'SCENE'}]}}, json: {type: 'ext_scene'}},
        {info: {scriptRelations: {references: [routes]}}, json: {type: 'ext_keyRoutes'}}
    ]}]};
    const scene = (id: string, name: string) => [
        block(id, 'ext_scene', {topLevel: true, inputs: {SCENE: input(`${id}-name`)}}),
        block(`${id}-name`, 'text', {parent: id, shadow: true, fields: {TEXT: field(name)}})
    ];
    const keyRoutes = (id: string, json: string) => [
        block(id, 'ext_keyRoutes', {topLevel: true, inputs: {ROUTES: input(`${id}-routes`)}}),
        block(`${id}-routes`, 'text', {parent: id, shadow: true, fields: {TEXT: field(json)}})
    ];
    const stage = target('stage', [...scene('opening', 'opening'), ...scene('ending', 'ending'),
        ...keyRoutes('flat', '{"Space":"ending","ArrowLeft":"opening","Enter":"lost","x":3}'),
        ...keyRoutes('nested', '{"stableId":"opening","routes":{"Space":"ending"}}'),
        ...keyRoutes('broken', '{"Space":'), ...keyRoutes('array', '["ending"]')], {runtime});
    assert.deepEqual(readScriptRelations([stage]).map(({source, destination, label, unresolved}) =>
        [source.blockId, destination?.blockId, label, unresolved]), [
        ['flat', 'ending', 'Space → ending', undefined],
        ['flat', 'opening', 'ArrowLeft → opening', undefined],
        ['flat', undefined, 'Enter → lost', 'missing'],
        ['nested', 'ending', 'Space → ending', undefined],
        ['broken', undefined, '', 'missing'],
        ['array', undefined, '', 'missing']
    ]);
});

test('a JSON argument with a value path reads the reference from inside each object value', () => {
    const options = {channel: 'example.scene', argument: 'OPTIONS',
        json: {objectPaths: [['options'], []], valuePath: ['scene']}};
    const runtime = {_blockInfo: [{blocks: [
        {info: {scriptRelations: {targets: [{channel: 'example.scene', argument: 'SCENE'}]}}, json: {type: 'ext_scene'}},
        {info: {scriptRelations: {references: [options]}}, json: {type: 'ext_choice'}}
    ]}]};
    const scene = (id: string, name: string) => [
        block(id, 'ext_scene', {topLevel: true, inputs: {SCENE: input(`${id}-name`)}}),
        block(`${id}-name`, 'text', {parent: id, shadow: true, fields: {TEXT: field(name)}})
    ];
    const choice = (id: string, json: string) => [
        block(id, 'ext_choice', {topLevel: true, inputs: {OPTIONS: input(`${id}-options`)}}),
        block(`${id}-options`, 'text', {parent: id, shadow: true, fields: {TEXT: field(json)}})
    ];
    const stage = target('stage', [...scene('upstairs', 'upstairs'), ...scene('outside', 'outside'),
        ...choice('flat', '{"stairs":{"scene":"upstairs","key":"KeyA"},"door":{"scene":"lost"},"bare":"outside","none":{"key":"KeyC"}}'),
        ...choice('wrapped', '{"options":{"door":{"scene":"outside","key":"KeyB"}}}')], {runtime});
    assert.deepEqual(readScriptRelations([stage]).map(({source, destination, label, unresolved}) =>
        [source.blockId, destination?.blockId, label, unresolved]), [
        ['flat', 'upstairs', 'stairs → upstairs', undefined],
        ['flat', undefined, 'door → lost', 'missing'],
        ['wrapped', 'outside', 'door → outside', undefined]
    ]);
});

test('script menu groups direct sites in script order and selects only unique local destinations', () => {
    const sprite = target('a', [
        block('start', 'event_whenflagclicked'), block('loop', 'control_repeat', {parent: 'start'}),
        ...definition('f', 'one'), ...definition('g', 'two'), ...definition('indirect', 'other'),
        call('nested', 'one', 'loop'), call('again', 'one', 'start'), call('second', 'two', 'start'),
        call('inside', 'other', 'g'), call('unknown', 'missing', 'start'),
        ...send('send1', 'go', false, 'loop'), ...send('send2', 'Go', true, 'start'),
        ...send('send3', 'stop', false, 'start'), receive('r1', 'go'), receive('r2', 'go'), receive('r3', 'stop'),
        block('dynamic', 'event_broadcast', {parent: 'start', inputs: {BROADCAST_INPUT: {block: 'value'}}}),
        block('value', 'data_variable', {parent: 'dynamic'})
    ]);
    const received: string[][] = [];
    const bulk: boolean[] = [];
    const menus = scriptRelationMenu({targets: [sprite, target('b', [receive('remote', 'go')])],
        targetId: 'a', scriptId: 'start', order: ['second', 'nested', 'again', 'unknown', 'send1', 'send2', 'send3', 'dynamic'],
        japanese: false, show() {}, add: (ids, all) => {received.push(ids); bulk.push(all);}});
    assert.deepEqual(menus.map(menu => menu.text), ['Function calls', 'Message sends']);
    const [functions, messages] = menus.map(menu => menu.twPlusSubmenu);
    assert.deepEqual(functions.slice(0, -1).map(item => item.text), ['1. two', '2. one', '3. one', '4. missing']);
    assert.deepEqual(functions[3].children.map(item => item.enabled), [true, false, false]);
    assert.deepEqual(messages[3].children.map(item => item.enabled), [true, false, false]);
    assert.equal(messages[0].children.length, 5);
    functions.at(-1).callback();
    messages[0].children.at(-1).callback();
    messages.at(-1).callback();
    assert.deepEqual(bulk, [true, false, true]);
    assert.deepEqual(received, [['g', 'f'], ['r1', 'r2'], ['r1', 'r2', 'r3']]);
});

test('incoming menus separate sprites sharing IDs and order repeated sends by script links', () => {
    const sender = (name: string) => block('start', 'event_whenflagclicked', {next: name});
    const local = target('a', [receive('r', 'go'), receive('other', 'stop'), sender('first'),
        ...send('last', 'go', true, 'first'), ...send('first', 'Go', false, 'start'),
        ...send('different', 'stop', false, 'start'), block('key', 'event_whenkeypressed', {next: 'third'}),
        ...send('third', 'GO', true, 'key')], {getName: () => 'A'});
    local.blocks._blocks.first.next = 'last';
    const remote = target('b', [sender('first'), ...send('first', 'go', false, 'start')], {getName: () => 'B'});
    const shown: string[] = [];
    const added: string[][] = [];
    const menus = scriptRelationMenu({targets: [local, remote], targetId: 'a', scriptId: 'r',
        order: ['r'], japanese: false, show: e => shown.push(e.targetId + '/' + e.blockId), add: ids => added.push(ids)});
    assert.deepEqual(menus.map(menu => menu.text), ['Message senders']);
    const [flag, key, other, all] = menus[0].twPlusSubmenu;
    assert.match(String(flag.text), /A .*2 sites/);
    assert.match(String(other.text), /B .*green flag/);
    assert.equal(flag.children.length, 3);
    flag.children[0].callback();
    flag.children[1].callback();
    other.children[0].callback();
    assert.deepEqual(shown, ['a/first', 'a/last', 'b/first']);
    assert.equal(other.children.at(-1).enabled, false);
    key.children.at(-1).callback();
    all.callback();
    assert.deepEqual(added, [['key'], ['start', 'key']]);
});

test('a global named definition lists its remote callers without selecting a different sprite', () => {
    const local = target('sprite', named('def', 'move', 'global'));
    const remote = target('other', namedCall('call', 'move'), {getName: () => 'Other'});
    const shown: string[] = [];
    const [menu] = scriptRelationMenu({targets: [local, remote], targetId: 'sprite', scriptId: 'def',
        order: ['def'], japanese: false, show: e => shown.push(e.blockId), add: () => assert.fail()});
    assert.equal(menu.text, 'Function callers');
    const [caller, all] = menu.twPlusSubmenu;
    caller.children[0].callback();
    assert.deepEqual(shown, ['call']);
    assert.equal(caller.children.at(-1).enabled, false);
    assert.equal(all.enabled, false);
});

test('a direct jump uses only the clicked call or send and preserves its exact arrow source', () => {
    const sprite = target('a', [block('start', 'event_whenflagclicked'), ...definition('f', 'step'),
        call('first', 'step', 'start'), call('second', 'step', 'start'), call('missing', 'gone', 'start'),
        ...send('message', 'go', true, 'start'), receive('local', 'go'), ...send('empty', 'none', false, 'start')]);
    const shown = [];
    const menu = (blockId: string) => scriptRelationMenu({targets: [sprite, target('b', [receive('remote', 'go')])],
        targetId: 'a', scriptId: 'start', blockId, order: ['first', 'second', 'missing', 'message', 'empty'],
        japanese: false, show: (end, from) => shown.push([from.blockId, end.targetId, end.blockId]), add() {}});
    for (const id of ['start', 'missing', 'empty']) assert.ok(menu(id).every(item => !item.text.startsWith('Jump')));
    assert.equal(menu('second')[0].text, 'Jump to function definition');
    menu('second')[0].callback();
    const receivers = menu('message')[0];
    assert.equal(receivers.text, 'Jump to message receiver');
    assert.equal(receivers.twPlusSubmenu.length, 2);
    for (const receiver of receivers.twPlusSubmenu) receiver.callback();
    assert.deepEqual(shown, [['second', 'a', 'f'], ['message', 'a', 'local'], ['message', 'b', 'remote']]);
});

test('reverse shortcuts follow the selected site in script order, including repeated sends and remote callers', () => {
    const a = target('a', [receive('r', 'go'), block('hat', 'event_whenflagclicked', {next: 'first'}),
        ...send('last', 'go', true, 'first'), ...send('first', 'go', false, 'hat'),
        ...named('f', 'move', 'global'), ...definition('unused', 'unused')]);
    a.blocks._blocks.first.next = 'last';
    const b = target('b', [...namedCall('remote', 'move'), ...send('first', 'go')], {getName: () => 'Other'});
    const shown = [];
    const menu = (id: string) => scriptRelationMenu({targets: [a, b], targetId: 'a', scriptId: id,
        blockId: id, order: [id], japanese: false, show: (e, origin) => shown.push([e.targetId, e.blockId, origin]), add() {}});
    assert.deepEqual(menu('unused'), []);
    const [caller] = menu('f');
    assert.equal(caller.text, 'Jump to function caller');
    assert.equal(caller.twPlusSubmenu, undefined);
    caller.callback();
    const [senders, list] = menu('r');
    assert.equal(senders.text, 'Jump to message sender');
    assert.match(String(senders.twPlusSubmenu[1].text), /site 2.*send and wait/);
    for (const option of senders.twPlusSubmenu) option.callback();
    list.twPlusSubmenu[0].children[1].callback();
    const back = {blockId: 'r', reverse: true};
    assert.deepEqual(shown, [['b', 'remote', {blockId: 'f', reverse: true}],
        ['a', 'first', back], ['a', 'last', back], ['b', 'first', back], ['a', 'last', back]]);
});
