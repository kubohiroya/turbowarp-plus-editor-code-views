// Block text widths against the real Blockly and the browser's own SVG text layout.
import {installCanvasTextWidth} from '../../dist/block-text-width.js';

declare const EditorRuntime: any;
declare const Blockly: any;

const words = ['when', 'まんじゅう', 'こわい', 'Kamishibai', 'JSON', '{"title":"表紙"}', 'WWW', 'iiii', '😀', '台本'];
const block = (id: string, opcode: string, rest = {}) => ({opcode, inputs: {}, fields: {},
    next: null, parent: null, shadow: false, topLevel: false, ...rest, id});
/** A stack of `say` blocks, each with a text no other block uses. */
const stack = (count: number) => {
    const blocks: Record<string, any> = {hat: block('hat', 'event_whenflagclicked', {topLevel: true, x: 0, y: 0, next: 'say-0'})};
    for (let index = 0; index < count; index++) {
        const text = `${words[index % words.length]} ${index} ${words[(index * 7) % words.length]}`;
        blocks[`say-${index}`] = block(`say-${index}`, 'looks_say', {parent: index ? `say-${index - 1}` : 'hat',
            next: index + 1 < count ? `say-${index + 1}` : null, inputs: {MESSAGE: [1, `text-${index}`]}});
        blocks[`text-${index}`] = block(`text-${index}`, 'text', {parent: `say-${index}`, shadow: true,
            fields: {TEXT: [text]}});
    }
    for (const data of Object.values(blocks)) delete data.id;
    return blocks;
};
const target = (name: string, isStage: boolean, blocks: object) => ({name, isStage, variables: {}, lists: {},
    broadcasts: {}, blocks, comments: {},
    costumes: [{name: 'blank', assetId: '00000000000000000000000000000000',
        md5ext: '00000000000000000000000000000000.svg', dataFormat: 'svg', rotationCenterX: 0, rotationCenterY: 0}],
    sounds: [], currentCostume: 0, volume: 100, layerOrder: isStage ? 0 : 1, tempo: 60,
    videoTransparency: 50, videoState: 'on', visible: true, x: 0, y: 0, size: 100,
    direction: 90, draggable: false, rotationStyle: 'all around'});

(globalThis as any).setupTextWidth = async (count: number) => {
    const mount = document.getElementById('workspace')!;
    mount.style.cssText = 'position:absolute;left:0;top:0;width:900px;height:600px';
    // Playwright installs IPA Gothic on Linux. Use the same face for Japanese
    // and Latin text so that SVG and canvas do not pick different fallbacks.
    const style = document.createElement('style');
    style.textContent = '.blocklyText { font-family: IPAPGothic, IPAGothic, "Helvetica Neue", Helvetica, sans-serif !important; }';
    document.head.append(style);
    const project = {targets: [target('Stage', true, stack(count)), target('Empty', false, {})], monitors: [],
        extensions: [], meta: {semver: '3.0.0', vm: '0.2.0', agent: 'block text width browser test'}};
    const host = await EditorRuntime.start(mount, {locale: 'en', project});
    const {workspace, vm} = host;
    // Match canvas text rendering and compare CSS pixels at 1:1 scale.
    workspace.setScale(1);
    mount.style.textRendering = 'geometricPrecision';
    const frames = async () => {
        for (let index = 0; index < 3; index++) await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    };
    const measure = SVGTextContentElement.prototype.getComputedTextLength;
    let layouts = 0;
    // Only an element in the document is laid out: one not attached yet measures 0 at no cost.
    SVGTextContentElement.prototype.getComputedTextLength = function () {
        if (this.isConnected) layouts++;
        return measure.call(this);
    };
    /** Opens the stage with an empty width cache, as the first time; returns each text field's width and the SVG text layouts asked for. */
    const openStage = async () => {
        vm.setEditingTarget(vm.runtime.targets.find((item: any) => !item.isStage).id);
        await frames();
        Blockly.Field.cacheWidths_ = {};
        layouts = 0;
        vm.setEditingTarget(vm.runtime.getTargetForStage().id);
        await frames();
        const widths: Record<string, number> = {};
        for (const item of workspace.getAllBlocks()) {
            if (item.type !== 'text') continue;
            widths[item.id] = item.getField('TEXT').size_.width;
        }
        return {layouts, widths};
    };
    let restore: (() => void) | undefined;
    (globalThis as any).textWidth = {
        // The pinned Blocks build already measures on canvas. Use the browser's
        // SVG layout as an independent reference for the first pass only.
        openSvg: async () => {
            const original = Blockly.Field.getCachedWidth;
            Blockly.Field.getCachedWidth = (text: SVGTextContentElement) => text.getComputedTextLength();
            try {
                return await openStage();
            } finally {
                Blockly.Field.getCachedWidth = original;
            }
        },
        openStage,
        install: () => {restore = installCanvasTextWidth(Blockly);},
        restore: () => restore?.()
    };
};
