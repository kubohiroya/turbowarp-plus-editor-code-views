// Two sprites that call one function, in the minimal editor runtime. The function is defined by a hat whose
// text is its arguments, and the runtime offers the call blocks as turbowarp-named-functions does.
import {attachNamedCallAlignment} from '../../dist/named-call-alignment.js';

declare const EditorRuntime: any;
declare const Blockly: any;

const ID = 'testfunctions';
const CALL = `${ID}_call`;
const START = `${ID}_start`;
const INPUT = {number: 'number', string: 'string', boolean: 'Boolean'};

/** A dynamic block takes its inputs from the mutation, once, as in the GUI. */
function defineCall(type = CALL) {
    Blockly.Blocks[type] = {
        init() {
            this.jsonInit({type, inputsInline: true, colour: '#4C97FF', colourSecondary: '#3373CC', colourTertiary: '#3373CC'});
        },
        domToMutation(mutation: Element) {
            if (this.info) throw new Error('Attempted to update block info twice');
            this.info = mutation.getAttribute('blockInfo');
            const info = JSON.parse(this.info);
            this.setOutput(true);
            this.setOutputShape(Blockly.OUTPUT_SHAPE_ROUND);
            const args: object[] = [];
            this.interpolate_(info.text.replace(/\[(.+?)]/g, (_match: string, name: string) => {
                args.push({type: 'input_value', name, ...(info.arguments[name].type === 'Boolean' ? {check: 'Boolean'} : {})});
                return `%${args.length}`;
            }), args);
        },
        mutationToDom() {
            const mutation = document.createElement('mutation');
            mutation.setAttribute('blockInfo', this.info ?? '{}');
            return mutation;
        }
    };
}

const infoOf = (types: Record<string, keyof typeof INPUT>, start = false) => {
    const parameters = Object.entries(types).map(([name, type], index) => ({input: `ARG${index + 1}`, name, type}));
    return {
        opcode: start ? 'start' : 'call', blockType: 'reporter', isDynamic: true, disableMonitor: true,
        text: [start ? 'start add' : 'call add', ...parameters.map(({input, name}) => `${name} [${input}]`)].join(' '),
        arguments: Object.fromEntries(parameters.map(({input, type}) => [input, {type: INPUT[type]}])),
        namedFunction: {name: 'add', parameters}
    };
};

/**
 * `noted`: the call of the shown sprite has a comment too, as the other's always has.
 * `starts`: each sprite also starts the function without waiting, in a block below `say`.
 */
(globalThis as any).setup = async (noted = false, starts = false) => {
    const costume = {name: 'c', assetId: 'cd21514d0531fdffb22204e0ec5ed84a', md5ext: 'cd21514d0531fdffb22204e0ec5ed84a.svg',
        dataFormat: 'svg', rotationCenterX: 0, rotationCenterY: 0};
    const base = {variables: {}, lists: {}, broadcasts: {}, comments: {}, currentCostume: 0, costumes: [costume], sounds: [],
        volume: 100, layerOrder: 0};
    const block = (opcode: string, parent: string | null, more: object = {}) =>
        ({opcode, next: null, parent, inputs: {}, fields: {}, shadow: false, topLevel: parent === null, ...more});
    const call = (parent: string, inputs: object, more: object = {}) => block(CALL, parent, {inputs,
        mutation: {tagName: 'mutation', children: [], blockInfo: infoOf({a: 'number', b: 'number'})}, ...more});
    /** say (call add a (score) b (call add a (1) b (x position))) */
    const caller = (key: string) => ({
        [`${key}-flag`]: block('event_whenflagclicked', null, {x: 40, y: 200, next: `${key}-say`}),
        [`${key}-say`]: block('looks_say', `${key}-flag`, {inputs: {MESSAGE: [3, `${key}-outer`, [10, 'hello']]},
            next: starts ? `${key}-think` : null}),
        ...starts && {
            [`${key}-think`]: block('looks_think', `${key}-say`, {inputs: {MESSAGE: [3, `${key}-start`, [10, 'hm']]}}),
            [`${key}-start`]: block(START, `${key}-think`, {
                inputs: {ARG1: [1, [4, '5']], ARG2: [3, `${key}-y`, [4, '6']]},
                mutation: {tagName: 'mutation', children: [], blockInfo: infoOf({a: 'number', b: 'number'}, true)}
            }),
            [`${key}-y`]: block('motion_yposition', `${key}-start`)
        },
        [`${key}-outer`]: call(`${key}-say`, {ARG1: [3, [12, 'score', 'score'], [4, '7']], ARG2: [3, `${key}-inner`, [4, '8']]},
            key === 'one' && !noted ? {} : {comment: `${key}-note`}),
        [`${key}-inner`]: call(`${key}-outer`, {ARG1: [1, [4, '1']], ARG2: [3, `${key}-x`, [4, '9']]}),
        [`${key}-x`]: block('motion_xposition', `${key}-inner`)
    });
    const sprite = (name: string, key: string, blocks: object, layerOrder: number) => ({...base, isStage: false, name, layerOrder,
        blocks: {...blocks, ...caller(key)},
        comments: key === 'one' && !noted ? {} : {[`${key}-note`]: {blockId: `${key}-outer`, x: 400, y: 200, width: 120, height: 80, minimized: false, text: 'why'}},
        visible: true, x: 0, y: 0, size: 100, direction: 90, draggable: false, rotationStyle: 'all around'});
    const host = await EditorRuntime.start(document.getElementById('workspace'), {locale: 'en'});
    host.registerExtension({
        getInfo: () => ({id: ID, name: 'Functions', blocks: [
            {opcode: 'define', blockType: 'hat', text: 'define add [ARGS]', isEdgeActivated: false,
                arguments: {ARGS: {type: 'string', defaultValue: ''}}},
            {...infoOf({}), hideFromPalette: true},
            {...infoOf({}, true), hideFromPalette: true}
        ]}),
        define: () => true,
        call: () => 0,
        start: () => ''
    });
    defineCall();
    defineCall(START);
    const {vm, workspace} = host;
    const errors: string[] = [];
    let renames: string[][] = [];
    const definitionText = () => {
        const blocks = vm.runtime.targets[1]?.blocks._blocks ?? {};
        return blocks[blocks.define?.inputs.ARGS.shadow]?.fields.TEXT.value;
    };
    vm.runtime[Symbol.for('@kubohiroya/turbowarp-named-functions/call-blocks/v1')] = {
        opcode: CALL,
        ...starts && {opcodes: [CALL, START]},
        renamedArguments: () => renames,
        callBlocks(_targetId: string, opcode = CALL) {
            try {
                return [infoOf(JSON.parse(definitionText()), opcode === START)];
            } catch {
                return [];
            }
        }
    };
    // As the GUI does after loading another sprite's blocks.
    vm.on('workspaceUpdate', () => workspace.clearUndo());
    const alignment = attachNamedCallAlignment({vm, getBlockly: () => Blockly, onError: error => errors.push(String((error as Error)?.stack ?? error))});
    await alignment.ready;
    await host.loadProject({
        targets: [
            {...base, isStage: true, name: 'Stage', blocks: {}, variables: {score: ['score', 40]}, tempo: 60,
                videoTransparency: 50, videoState: 'off', textToSpeechLanguage: null},
            sprite('Shown', 'one', {define: block(`${ID}_define`, null, {x: 20, y: 20,
                inputs: {ARGS: [1, [10, '{"a":"number","b":"number"}']]}})}, 1),
            sprite('Hidden', 'two', {}, 2)
        ],
        monitors: [], extensions: [ID], meta: {semver: '3.0.0', vm: '0.2.0', agent: 'test'}
    });
    const settle = () => new Promise(resolve => setTimeout(resolve, 180));
    await settle();
    const target = (index: number) => vm.runtime.targets[index];
    /** The block as text, such as `call(a: score, b: 8)`; typed values are quoted. */
    const read = (blocks: any, id: string | null): string => {
        const at = blocks[id as string];
        if (!at) return '-';
        if (at.shadow) return JSON.stringify(Object.values<any>(at.fields)[0].value);
        if (at.opcode !== CALL && at.opcode !== START) return at.fields.VARIABLE?.value ?? at.opcode;
        return `${at.opcode === START ? 'start' : 'call'}(${at.mutation.blockInfo.namedFunction.parameters.map(({name, input}: any) =>
            `${name}: ${read(blocks, at.inputs[input]?.block)}`).join(', ')})`;
    };
    (globalThis as any).fixture = {
        vm, workspace, errors, settle,
        /** `renamed`: what the extension says about it. */
        async define(types: object | string, renamed: string[][] = []) {
            renames = renamed;
            const block = workspace.getBlockById('define').getInputTargetBlock('ARGS');
            block.getField('TEXT').setValue(typeof types === 'string' ? types : JSON.stringify(types));
            await settle();
        },
        /** Type over the definition, leaving the text editor open, or close it. */
        type(types: object) {
            const field = workspace.getBlockById('define').getInputTargetBlock('ARGS').getField('TEXT');
            if (!Blockly.WidgetDiv.isVisible()) field.showEditor_();
            Blockly.FieldTextInput.htmlInput_.value = JSON.stringify(types);
            field.onHtmlInputChange_({type: 'keyup'});
        },
        closeEditor: () => Blockly.WidgetDiv.hide(true),
        /** As `clearUndo` of the GUI after a load: comments show, and record themselves, a moment later. */
        clearUndo: () => workspace.clearUndo(),
        async undo(redo = false) {workspace.undo(redo); await settle();},
        /** Say which function the calls of both sprites belong to, as those of a function with a unique id do. */
        identify(id: string) {
            for (const index of [1, 2]) {
                for (const at of Object.values<any>(target(index).blocks._blocks)) {
                    if (at.opcode === CALL) at.mutation.blockInfo.namedFunction.id = id;
                }
            }
        },
        async show(index: number) {vm.setEditingTarget(target(index).id); await settle();},
        /** What each sprite has: the argument of `say`, and the scripts beside the two it began with. */
        state: () => [1, 2].map(index => {
            const blocks = target(index).blocks._blocks;
            const key = index === 1 ? 'one' : 'two';
            const scripts = target(index).blocks._scripts;
            return {
                say: read(blocks, blocks[`${key}-say`].inputs.MESSAGE.block),
                beside: scripts.filter((id: string) => !['define', `${key}-flag`].includes(id)).map((id: string) => read(blocks, id)),
                note: blocks[`${key}-outer`].comment === `${key}-note` && target(index).comments[`${key}-note`]?.blockId === `${key}-outer` &&
                    target(index).comments[`${key}-note`].text === 'why',
                broken: Object.values<any>(blocks).filter(at => at.parent ? !blocks[at.parent] : !at.shadow && !scripts.includes(at.id))
                    .map(at => at.id)
            };
        }),
        /** The argument of `think` in each sprite. */
        started: () => [1, 2].map(index => {
            const blocks = target(index).blocks._blocks;
            return read(blocks, blocks[`${index === 1 ? 'one' : 'two'}-think`].inputs.MESSAGE.block);
        }),
        /** What the code area draws matches the VM. */
        shownMatches: () => {
            const blocks = vm.editingTarget.blocks._blocks;
            return workspace.getAllBlocks().every((at: any) => blocks[at.id] && (at.getParent()?.id ?? null) === (blocks[at.id].parent ?? null));
        }
    };
};
