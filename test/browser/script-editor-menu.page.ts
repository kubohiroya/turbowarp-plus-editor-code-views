import './script-arrows.page.ts';
import {attachFunctionCallMenu, createCodePaneAdapter} from '../../dist/code-pane.js';
import {createContextMenuIcons} from '../../dist/context-menu-icons.js';
import {attachDockedScriptLayout} from '../../dist/script-layout-view.js';
import {selectedScriptIds} from '../../dist/script-selection.js';
import {attachCodeWorkspace, getCodeSession} from '../../dist/workspace.js';

declare const Blockly: any;

(globalThis as any).setupScriptMenu = async (locale = 'ja') => {
    await (globalThis as any).setup();
    const {workspace, vm, arrows, settle} = (globalThis as any).fixture;
    arrows.dispose();
    const layout = attachDockedScriptLayout({workspace, vm, ScratchBlocks: Blockly, locale, canUse: () => true});
    const opened: {kind: string; id: string; block?: string; section?: string}[] = [];
    const detach = attachFunctionCallMenu(Blockly, {
        label: () => locale === 'ja' ? 'この関数を表示' : 'Show this function',
        find: id => ['call-1', 'call-2', 'recursive'].includes(id) ? 'definition' : undefined,
        open: id => opened.push({kind: 'callee', id}),
        scriptEditor: {vm, locale, open: (id, block, section) => opened.push({kind: 'script', id, block, section})}
    });
    createContextMenuIcons({enabled: false, addonMessages: {}, styles: {icon: 'menu-icon'}})
        .installBlockContextMenuIcons(Blockly);
    // The options the menu was shown with, as the host's ordering receives them.
    let shown: {text: unknown; _twPlusMenuRole?: string}[] = [];
    const show = Blockly.ContextMenu.show;
    Blockly.ContextMenu.show = function (event, options, rtl) {
        shown = options;
        return show.call(this, event, options, rtl);
    };
    (globalThis as any).menuFixture = {
        workspace, vm, opened,
        setupArrowMenu() {
            // Give existing blocks a test extension declaration so the same endpoints have two arrow kinds.
            vm.runtime._blockInfo.push({blocks: [
                {json: {type: 'event_broadcast'}, info: {scriptRelations: {
                    references: [{channel: 'test.link', argument: 'BROADCAST_INPUT'}]}}},
                {json: {type: 'event_whenbroadcastreceived'}, info: {scriptRelations: {
                    targets: [{channel: 'test.link', argument: 'BROADCAST_OPTION'}]}}}
            ]});
            layout.view.relations.update();
            const adapter = createCodePaneAdapter(vm, locale);
            adapter.restore({id: 'first', targetId: vm.editingTarget.id, section: 0});
            this.visibility = adapter.relations.getVisibility;
        },
        selected: () => selectedScriptIds(workspace).sort(),
        attachWorkspace() {
            Blockly.ScratchMsgs.currentLocale_ = locale;
            attachCodeWorkspace({vm, ScratchBlocks: Blockly, workspace,
                options: {...workspace.options, media: './media/', zoom: {startScale: 1}},
                onError: (error: unknown) => {throw error;}});
        },
        async view(value: 'free' | 'z' | 'n') {layout.view.setView(value); await settle();},
        focused(value: boolean) {
            getCodeSession(vm).bridge = value ? {focusedScript: 'start'} as never : undefined;
        },
        show(id: string) {
            workspace.getBlockById(id).showContextMenu_(new MouseEvent('contextmenu', {clientX: 450, clientY: 240}));
        },
        roles: () => shown.filter(option => option._twPlusMenuRole)
            .map(option => [option._twPlusMenuRole, String(option.text)]),
        addSubmenu() {
            Blockly.ContextMenu.show = function (event, options, rtl) {
                shown = options;
                options.push({text: 'このブロックを切り替え', enabled: true, callback() {}, twPlusSubmenu: ['−', '×'].map(text =>
                    ({text, enabled: true, callback: () => opened.push({kind: 'switch', id: text})}))});
                return show.call(this, event, options, rtl);
            };
        },
        detach,
        dispose() {detach(); layout.dispose();}
    };
    await settle();
};
