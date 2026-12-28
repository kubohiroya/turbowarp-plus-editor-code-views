// Argument layouts on the real ScratchBlocks and VM, with the context menu of the code area.
import {installArgumentLayout} from '../../dist/argument-layout.js';
import {createContextMenuIcons} from '../../dist/context-menu-icons.js';

declare const EditorRuntime: any;
declare const Blockly: any;

const block = (opcode: string, parent: string | null, more: object = {}) =>
    ({opcode, next: null, parent, inputs: {}, fields: {}, shadow: false, topLevel: parent === null, ...more});
const num = (value: string) => [1, [4, value]];
const over = (id: string) => [3, id, [4, '']];

(globalThis as any).setup = async (saved?: object, late = false) => {
    const mount = document.getElementById('workspace')!;
    mount.style.cssText = 'position:absolute;left:0;top:0;width:1100px;height:760px';
    const host = await EditorRuntime.start(mount, {locale: 'ja'});
    const {vm, workspace} = host;
    host.registerExtension({
        getInfo: () => ({id: 'testdata', name: 'Data', blocks: [
            {opcode: 'put', blockType: 'command', text: 'put [A] at [B] of [C] when [D] as [E]', arguments: {
                A: {type: 'string', defaultValue: 'value'}, B: {type: 'string', defaultValue: 'path'},
                C: {type: 'string', defaultValue: '{"title":"cover"}'}, D: {type: 'Boolean'}, E: {type: 'number', defaultValue: 1}}},
            {opcode: 'tell', blockType: 'command', text: '[A] を [B] 秒言う', arguments: {
                A: {type: 'string', defaultValue: 'こんにちは'}, B: {type: 'number', defaultValue: 2}}},
            {opcode: 'glide', blockType: 'command', text: '[A] 秒でx座標を [B] に、y座標を [C] に変える', arguments: {
                A: {type: 'number', defaultValue: 1}, B: {type: 'number', defaultValue: 0}, C: {type: 'number', defaultValue: 0}}}
        ]}),
        put() {}, tell() {}, glide() {}
    });
    const install = () => installArgumentLayout(vm, Blockly, {getLocale: () => 'ja'});
    createContextMenuIcons({enabled: true, addonMessages: {}, styles: {icon: 'icon'}}).installBlockContextMenuIcons(Blockly);
    let layout = late ? undefined : install();
    await host.loadProject(saved ?? {
        targets: [{isStage: true, name: 'Stage', variables: {}, lists: {}, broadcasts: {}, comments: {}, currentCostume: 0, costumes: [],
            sounds: [], volume: 100, tempo: 60, blocks: {
                flag: block('event_whenflagclicked', null, {x: 40, y: 40, next: 'say'}),
                say: block('looks_sayforsecs', 'flag', {next: 'until', inputs: {MESSAGE: [3, 'join', [10, '']], SECS: num('2')}}),
                join: block('operator_join', 'say', {inputs: {STRING1: [1, [10, 'total ']], STRING2: [3, 'add', [10, '']]}}),
                add: block('operator_add', 'join', {inputs: {NUM1: over('mul'), NUM2: num('3')}}),
                mul: block('operator_multiply', 'add', {inputs: {NUM1: num('4'), NUM2: num('5')}}),
                until: block('control_repeat_until', 'say', {next: 'put', inputs: {CONDITION: [2, 'and'], SUBSTACK: [2, 'wait']}}),
                and: block('operator_and', 'until', {inputs: {OPERAND1: [2, 'gt']}}),
                gt: block('operator_gt', 'and', {inputs: {OPERAND1: num('1'), OPERAND2: num('50')}}),
                wait: block('control_wait', 'until', {inputs: {DURATION: num('1')}}),
                put: block('testdata_put', 'until', {next: 'tell', inputs: {A: [1, [10, 'value']], B: [1, [10, 'path']],
                    C: [1, [10, '{"title":"cover"}']], E: num('1')}}),
                tell: block('testdata_tell', 'put', {inputs: {A: [1, [10, 'こんにちは']], B: num('2')}})
            }}, {isStage: false, name: 'Other', variables: {}, lists: {}, broadcasts: {}, comments: {}, currentCostume: 0, costumes: [],
            sounds: [], volume: 100, layerOrder: 1, visible: true, x: 0, y: 0, size: 100, direction: 90, draggable: false,
            rotationStyle: 'all around', blocks: {
                far: block('testdata_tell', null, {x: 40, y: 40, inputs: {A: [1, [10, 'far']], B: num('1')}})
            }}],
        monitors: [], extensions: ['testdata'], meta: {semver: '3.0.0', vm: '0.2.0', agent: 'test'}
    });
    vm.setEditingTarget(vm.runtime.getTargetForStage().id);
    if (late) layout = install();
    const settle = () => new Promise(resolve => setTimeout(resolve, 60));
    (globalThis as any).fixture = {
        settle, workspace, vm,
        layout: (id: string) => layout!.layoutOf(workspace.getBlockById(id)),
        saved: (id: string) => vm.editingTarget.blocks._blocks[id]?.mutation ?? null,
        json: () => JSON.parse(vm.toJSON(undefined, {allowOptimization: false})),
        path: (id: string) => workspace.getBlockById(id).svgPath_.getAttribute('d'),
        paths: () => workspace.getAllBlocks().map((item: any) => item.svgPath_.getAttribute('d')).join('\n'),
        anywhere: (id: string) => vm.runtime.targets.map((target: any) => target.blocks._blocks[id]).find(Boolean)?.mutation ?? null,
        openPalette() {
            const xml = Blockly.Xml.textToDom('<xml><block type="testdata_tell" id="palette-tell"></block></xml>');
            workspace.getFlyout().show(Array.from(xml.children));
        },
        paletteWords() {
            const label = workspace.getFlyout().getWorkspace().getTopBlocks()[0].inputList.flatMap((input: any) => input.fieldRow)
                .find((field: any) => field instanceof Blockly.FieldLabel && field.getText().trim());
            const box = label.getSvgRoot().getBoundingClientRect();
            return {x: box.left + box.width / 2, y: box.top + box.height / 2};
        },
        ids: (type: string) => workspace.getAllBlocks().filter((item: any) => item.type === type).map((item: any) => item.id),
        dispose: () => {layout!.dispose(); for (const item of workspace.getTopBlocks()) for (const inner of item.getDescendants().reverse()) inner.render(false);},
        async undo(redo: boolean) {workspace.undo(redo); await settle();},
        async copy(id: string) {
            const made = Blockly.Xml.domToBlock(Blockly.Xml.blockToDom(workspace.getBlockById(id), true), workspace);
            made.moveBy(500, 500);
            await settle();
            return made.id;
        },
        grip(id: string) {
            const box = workspace.getBlockById(id).svgPath_.getBoundingClientRect();
            return {x: box.left + 5, y: box.top + box.height / 2, top: box.top, right: box.right, left: box.left, bottom: box.bottom};
        },
        /** The middle of the first words of a block, or null. */
        words(id: string) {
            const label = workspace.getBlockById(id).inputList.flatMap((input: any) => input.fieldRow)
                .find((field: any) => field instanceof Blockly.FieldLabel && field.getText().trim());
            const box = label.getSvgRoot().getBoundingClientRect();
            return {x: box.left + box.width / 2, y: box.top + box.height / 2};
        },
        rows: (id: string) => workspace.getBlockById(id).inputList.flatMap((input: any) => [
            ...input.fieldRow.filter((field: any) => field instanceof Blockly.FieldLabel).map((field: any) => {
                const box = field.getSvgRoot().getBoundingClientRect();
                return [field.getText(), Math.round(box.top + box.height / 2)];
            }),
            ...(input.connection ? [[input.name, Math.round((() => {
                const box = input.connection.targetBlock().getSvgRoot().getBoundingClientRect();
                return box.top + box.height / 2;
            })())]] : [])]),
        gap(id: string) {
            const item = workspace.getBlockById(id);
            const to = item.outputConnection.targetConnection;
            return [item.outputConnection.x_ - to.x_, item.outputConnection.y_ - to.y_];
        },
        parent: (id: string) => workspace.getBlockById(id).getParent()?.id ?? null
    };
};
