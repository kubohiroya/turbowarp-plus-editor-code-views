// Line breaks in block words on the real ScratchBlocks and VM.
import {installArgumentLayout} from '../../dist/argument-layout.js';
import {installLabelLineBreaks} from '../../dist/label-line-breaks.js';

declare const EditorRuntime: any;
declare const Blockly: any;

const block = (opcode: string, parent: string | null, more: object = {}) =>
    ({opcode, next: null, parent, inputs: {}, fields: {}, shadow: false, topLevel: parent === null, ...more});
const text = (value: string) => [1, [10, value]];

(globalThis as any).setup = async (installed: boolean, rtl = false) => {
    const mount = document.getElementById('workspace')!;
    mount.style.cssText = 'position:absolute;left:0;top:0;width:1100px;height:760px';
    if (installed) installLabelLineBreaks(Blockly);
    const host = await EditorRuntime.start(mount, {locale: 'en'});
    const {vm, workspace} = host;
    // Blocks take their direction from the workspace when they are made.
    if (rtl) workspace.RTL = true;
    const string = (defaultValue: string) => ({type: 'string', defaultValue});
    host.registerExtension({
        getInfo: () => ({id: 'testlines', name: 'Lines', blockIconURI: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>', blocks: [
            {opcode: 'page', blockType: 'loop', branchCount: 2, branchIconURI: null, text: ['build page [NAME] from these\nhead [TITLE]', 'body'],
                arguments: {NAME: string('page'), TITLE: string('title')}},
            {opcode: 'plain', blockType: 'loop', branchCount: 2, branchIconURI: null, text: ['build page [NAME] from these head [TITLE]', 'body'],
                arguments: {NAME: string('page'), TITLE: string('title')}},
            {opcode: 'three', blockType: 'command', text: 'one [A]\n[B] two\nthree', arguments: {A: string('a'), B: string('b')}},
            {opcode: 'both', blockType: 'reporter', text: 'one [A]\ntwo', arguments: {A: string('a')}},
            {opcode: 'same', blockType: 'reporter', text: 'one [A] two', arguments: {A: string('a')}}
        ]}),
        page() {}, plain() {}, three() {}, both: () => '', same: () => ''
    });
    const layout = installArgumentLayout(vm, Blockly, {getLocale: () => 'en'});
    await host.loadProject({
        targets: [{isStage: true, name: 'Stage', variables: {}, lists: {}, broadcasts: {}, comments: {}, currentCostume: 0, costumes: [],
            sounds: [], volume: 100, tempo: 60, blocks: {
                page: block('testlines_page', null, {x: 40, y: 40, next: 'three', inputs: {NAME: text('page'), TITLE: text('My page'),
                    SUBSTACK: [2, 'inner'], SUBSTACK2: [2, 'second']}}),
                inner: block('testlines_three', 'page', {inputs: {A: text('a'), B: [3, 'both', [10, '']]}}),
                both: block('testlines_both', 'inner', {inputs: {A: text('nested')}}),
                second: block('control_wait', 'page', {inputs: {DURATION: [1, [4, '1']]}}),
                three: block('testlines_three', 'page', {inputs: {A: text('a'), B: text('b')}}),
                plain: block('testlines_plain', null, {x: 620, y: 40, inputs: {NAME: text('page'), TITLE: text('My page')}}),
                same: block('testlines_same', null, {x: 620, y: 400, inputs: {A: text('nested')}}),
                alone: block('testlines_both', null, {x: 620, y: 480, inputs: {A: text('nested')}})
            }}],
        monitors: [], extensions: ['testlines'], meta: {semver: '3.0.0', vm: '0.2.0', agent: 'test'}
    });
    vm.setEditingTarget(vm.runtime.getTargetForStage().id);
    const at = (id: string) => workspace.getBlockById(id);
    const box = (element: Element) => {
        const {left, top, right, bottom} = element.getBoundingClientRect();
        return {left, top, right, bottom, middle: (top + bottom) / 2};
    };
    (globalThis as any).fixture = {
        /** Each word of the block itself, and where it is. */
        words: (id: string) => Object.fromEntries(at(id).inputList.flatMap((input: any) => input.fieldRow)
            .filter((field: any) => field instanceof Blockly.FieldLabel && field.getText().trim())
            .map((field: any) => [field.getText().trim(), box(field.getSvgRoot())])),
        outline: (id: string) => box(at(id).svgPath_),
        path: (id: string) => at(id).svgPath_.getAttribute('d'),
        size: (id: string) => at(id).getHeightWidth(),
        /** How far each plugged block is from its connection, and whether it is inside the outline. */
        held: (id: string) => at(id).inputList.filter((input: any) => input.connection?.targetBlock()).map((input: any) => {
            const child = input.connection.targetConnection;
            return {name: input.name, distance: Math.hypot(child.x_ - input.connection.x_, child.y_ - input.connection.y_),
                ...box(input.connection.targetBlock().svgPath_)};
        }),
        external(id: string) {
            const xml = Blockly.Xml.blockToDom(at(id), true);
            const mutation = document.createElementNS(xml.namespaceURI, 'mutation');
            mutation.setAttribute('tw-plus-argument-layout', 'external');
            xml.prepend(mutation);
            const made = Blockly.Xml.domToBlock(xml, workspace);
            made.moveBy(620, 540);
            return [made.id, layout.layoutOf(made)];
        }
    };
};
