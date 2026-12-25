// The script-selection fixture with another sprite's code shown beside it or in a window.
import './script-selection.page.ts';

const {setup} = globalThis as any;
(globalThis as any).setup = async () => {
    await setup();
    const {fixture} = globalThis as any;
    const {vm, bridge, settle} = fixture;
    const own = document.getElementById('workspace')!;
    own.style.right = '500px';
    // The editor's panes clip a dragged block at their edge.
    own.style.overflow = 'hidden';
    fixture.show = async (host: Document, style: string) => {
        const pane = host.createElement('div'), chrome = host.createElement('div'), element = host.createElement('div');
        pane.id = 'beside';
        pane.style.cssText = style;
        element.style.cssText = 'position:absolute;inset:0';
        pane.append(element, chrome);
        host.body.append(pane);
        const preview = bridge.preview(element, chrome, {dropElement: element, locale: 'en',
            target: vm.runtime.targets.find((entry: any) => entry.getName() === 'Other')});
        preview.update();
        preview.resize?.();
        await settle();
        fixture.beside = preview.workspace;
    };
};
