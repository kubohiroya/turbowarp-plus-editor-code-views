// A definition hat with its argument as a shadow in it, in the minimal editor runtime.
import {attachNamedCallAlignment} from '../../dist/named-call-alignment.js';

declare const EditorRuntime: any;
declare const Blockly: any;

const ID = 'testfunctions';
(globalThis as any).setup = async () => {
    const host = await EditorRuntime.start(document.getElementById('workspace'), {locale: 'en'});
    host.registerExtension({
        getInfo: () => ({id: ID, name: 'Functions', blocks: [
            {opcode: 'hat', blockType: 'hat', text: 'define add [ARG1]', isEdgeActivated: false, arguments: {ARG1: {type: 'string'}}},
            {opcode: 'argument', blockType: 'reporter', text: 'a'}
        ]}),
        hat: () => true, argument: () => 0
    });
    const {vm, workspace} = host;
    const errors: string[] = [];
    vm.runtime[Symbol.for('@kubohiroya/turbowarp-named-functions/definition-blocks/v1')] =
        {hatOpcode: `${ID}_hat`, argumentOpcode: `${ID}_argument`};
    const before = Blockly.scratchBlocksUtils.isShadowArgumentReporter;
    const attached = attachNamedCallAlignment({vm, getBlockly: () => Blockly, onError: error => errors.push(String(error))});
    await attached.ready;
    const block = (opcode: string, parent: string | null, more: object = {}) =>
        ({opcode, next: null, parent, inputs: {}, fields: {}, shadow: false, topLevel: parent === null, ...more});
    await host.loadProject({
        targets: [{isStage: true, name: 'Stage', variables: {}, lists: {}, broadcasts: {}, comments: {}, currentCostume: 0, costumes: [],
            sounds: [], volume: 100, tempo: 60, blocks: {
                hat: block(`${ID}_hat`, null, {x: 60, y: 60, next: 'say', inputs: {ARG1: [1, 'argument']}}),
                argument: block(`${ID}_argument`, 'hat', {shadow: true}),
                say: block('looks_say', 'hat', {inputs: {MESSAGE: [1, [10, 'hello']]}}),
                other: block('motion_xposition', null, {x: 60, y: 300})
            }}],
        monitors: [], extensions: [ID], meta: {semver: '3.0.0', vm: '0.2.0', agent: 'test'}
    });
    (globalThis as any).fixture = {
        workspace, errors,
        /** The middle of a block's left end on the screen, where it can be grabbed, or of an input. */
        at(id: string, input?: string) {
            const found = workspace.getBlockById(id);
            const box = (input ? found.getInputTargetBlock(input) : found).getSvgRoot().getBoundingClientRect();
            return {x: box.left + 8, y: box.top + box.height / 2};
        },
        state() {
            const blocks = vm.editingTarget.blocks._blocks;
            const name = (id: string | null | undefined) => id ? `${blocks[id].opcode}${blocks[id].shadow ? '*' : ''}` : null;
            return {hat: name(blocks.hat.inputs.ARG1.block), own: blocks.hat.inputs.ARG1.block, say: name(blocks.say.inputs.MESSAGE.block),
                next: blocks.hat.next, count: Object.keys(blocks).length, drawn: workspace.getAllBlocks().length};
        },
        detach() {
            attached.dispose();
            return Blockly.scratchBlocksUtils.isShadowArgumentReporter === before;
        }
    };
};
