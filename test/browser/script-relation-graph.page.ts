// Titles of the scripts in the calls panel, with the real VM and Scratch Blocks.
import {readHatScripts, readScriptRelationGraph} from '../../dist/code-pane.js';

declare const EditorRuntime: any;
declare const Blockly: any;

const ID = 'kubohiroyanamedfunctions';
const KEY = `${'1'.repeat(32)}:jump`;

const target = (name: string, isStage: boolean) => ({isStage, name, variables: {}, lists: {}, broadcasts: {}, comments: {}, blocks: {},
    currentCostume: 0, sounds: [], volume: 100, layerOrder: isStage ? 0 : 1, tempo: 60, videoTransparency: 50, videoState: 'on',
    visible: true, x: 0, y: 0, size: 100, direction: 90, draggable: false, rotationStyle: 'all around',
    costumes: [{name: 'blank', assetId: '00000000000000000000000000000000', md5ext: '00000000000000000000000000000000.svg',
        dataFormat: 'svg', rotationCenterX: 0, rotationCenterY: 0}]});
const project = {
    targets: [target('Stage', true), target('Sprite1', false)], monitors: [], extensions: [], meta: {semver: '3.0.0', vm: '0.2.0', agent: 'test'}
};

(globalThis as any).setupGraph = async (locale = 'en') => {
    const host = await EditorRuntime.start(document.getElementById('workspace'), {locale, project});
    const {vm} = host;
    const target = vm.editingTarget;
    host.registerExtension({
        // As the real extension does, name the function by its key only in the sprite that is edited.
        functionMenu: () => (globalThis as any).graph.listed ? [{text: 'jump', value: KEY}] : [{text: '(no functions)', value: ''}],
        getInfo: () => ({id: ID, name: 'Functions', blocks: [
            {opcode: 'defineFunction', blockType: 'hat', text: 'define [NAME]', isEdgeActivated: false,
                arguments: {NAME: {type: 'string', defaultValue: 'jump'}}},
            {opcode: 'callFunctionFromMenu', blockType: 'reporter', text: 'call [FUNCTION] with [ARGS]', arguments: {
                FUNCTION: {type: 'string', menu: 'functionNames'}, ARGS: {type: 'string', defaultValue: '{}'}}}
        ], menus: {functionNames: {acceptReporters: false, items: 'functionMenu'}}})
    });
    (globalThis as any).graph = {
        listed: true,
        load(xml: string) {
            for (const node of Blockly.Xml.textToDom(`<xml>${xml}</xml>`).children) {
                Blockly.Xml.domToBlock(node, host.workspace);
            }
            Blockly.Events.fireNow_();
        },
        titles: () => Object.fromEntries(readScriptRelationGraph([target], Blockly).scripts.map(script => [script.scriptId, script.label])),
        /** Without the extension's blocks, as when it failed to load. */
        titlesWithoutDefinitions() {
            const saved = Blockly.Blocks[`${ID}_callFunctionFromMenu`];
            delete Blockly.Blocks[`${ID}_callFunctionFromMenu`];
            try {
                return this.titles();
            } finally {
                Blockly.Blocks[`${ID}_callFunctionFromMenu`] = saved;
            }
        },
        hats: () => readHatScripts(target, Blockly).map(hat => [hat.id, hat.label, Boolean(hat.thumbnail)])
    };
};
