// The test page for procedure-editor.browser.ts: the block definition dialog over the minimal editor runtime.
import styles from '../../src/styles.css';
import windowStyles from '@kubohiroya/turbowarp-plus-editor-windows/styles.css';
import {installProcedureEditor} from '../../dist/procedure-editor.js';

declare const EditorRuntime: any;
declare const Blockly: any;

(globalThis as any).setup = async () => {
    const style = document.createElement('style');
    style.textContent = `${windowStyles}${styles}`;
    document.head.append(style);
    const host = await EditorRuntime.start(document.getElementById('workspace'), {locale: 'en'});
    const applied: string[] = [];
    installProcedureEditor({blocks: Blockly, workspace: host.workspace, getLocale: () => 'en', canEdit: () => true,
        commit: (change: () => void) => change()});
    (globalThis as any).procedure = {
        applied: () => applied,
        open() {
            const mutation = document.createElement('mutation');
            for (const [name, value] of Object.entries({proccode: 'jump', argumentids: '[]', argumentnames: '[]',
                argumentdefaults: '[]', warp: 'false'})) mutation.setAttribute(name, value);
            Blockly.Procedures.externalProcedureDefCallback(mutation,
                (result: Element) => applied.push(result.getAttribute('proccode')!));
        }
    };
};
