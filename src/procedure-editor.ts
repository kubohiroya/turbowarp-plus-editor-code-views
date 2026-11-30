import {createPlusDialog, dialogAction, dialogActions} from '@kubohiroya/turbowarp-plus-editor-windows';

export function installProcedureEditor({blocks, workspace, getLocale, canEdit, commit}) {
    const document = workspace.getInjectionDiv().ownerDocument as Document;
    let cancel = () => {};
    let creating = false;
    const createDefinition = blocks.Procedures.createProcedureDefCallback_;
    blocks.Procedures.createProcedureDefCallback_ = function (source) {
        creating = true;
        try {
            createDefinition.call(this, source);
        } finally {
            creating = false;
        }
    };

    blocks.Procedures.externalProcedureDefCallback = (mutation, apply) => {
        if (!canEdit()) return;
        cancel();
        const originalName = creating ? null : mutation.getAttribute('proccode');
        const ja = /^ja(?:-|$)/i.test(getLocale());
        const text = ja ? {
            title: 'ブロック定義', input: '引数を追加（数値または文字列）', boolean: '真偽値の引数を追加',
            label: 'ラベルを追加', warp: '画面を再描画せずに実行する', cancel: 'キャンセル', save: 'OK', close: '閉じる',
            duplicate: 'このブロック定義はすでにあります。'
        } : {
            title: 'Block definition', input: 'Add number or text input', boolean: 'Add boolean input',
            label: 'Add label', warp: 'Run without screen refresh', cancel: 'Cancel', save: 'OK', close: 'Close',
            duplicate: 'This block definition already exists.'
        };
        const frame = createPlusDialog(document, {
            title: text.title, closeLabel: text.close, className: 'twPlusProcedureDialog', onRequestClose: () => cancel()
        });
        const {dialog} = frame;
        const form = document.createElement('form');
        form.innerHTML = `<div data-procedure-workspace></div>
            <div data-procedure-buttons></div>
            <label><input type="checkbox"><span></span></label>
            <p role="alert" hidden></p>`;
        form.querySelector('label span').textContent = text.warp;
        const error = form.querySelector('p');
        const footer = dialogActions(document);
        form.append(footer);
        frame.body.append(form);
        const addButton = (container: HTMLElement, label: string, onClick?: () => void) => {
            const button = document.createElement('button');
            button.type = onClick ? 'button' : 'submit';
            button.textContent = label;
            if (onClick) button.addEventListener('click', onClick);
            container.appendChild(button);
            return button;
        };
        const area = form.querySelector<HTMLElement>('[data-procedure-workspace]');
        frame.showModal();

        // ScratchBlocks positions its text editor in document coordinates. Inside the dialog it keeps
        // to the modal focus scope, and the style sheet fixes it to the viewport so the coordinates hold.
        const widget = blocks.WidgetDiv.DIV;
        dialog.appendChild(widget);
        const draft = blocks.inject(area, {
            toolbox: '<xml></xml>', media: workspace.options.pathToMedia, scrollbars: true,
            rtl: workspace.RTL, zoom: {startScale: 0.9}
        });
        const declaration = draft.newBlock('procedures_declaration');
        declaration.setMovable(false);
        declaration.setDeletable(false);
        declaration.contextMenu = false;
        declaration.domToMutation(mutation);
        declaration.initSvg();
        declaration.render();
        declaration.moveBy(16, 20);
        const warp = form.querySelector('input');
        warp.checked = declaration.getWarp();

        cancel = () => {
            cancel = () => {};
            blocks.WidgetDiv.hide(true);
            document.body.appendChild(widget);
            draft.dispose();
            workspace.markFocused();
            frame.close();
            dialog.remove();
        };
        const buttons = form.querySelector<HTMLElement>('[data-procedure-buttons]');
        const addPart = (label, add) => addButton(buttons, label, () => {
            blocks.WidgetDiv.hide(true);
            declaration.onChangeFn();
            add.call(declaration);
        });
        addPart(text.input, declaration.addStringNumberExternal);
        addPart(text.boolean, declaration.addBooleanExternal);
        addPart(text.label, declaration.addLabelExternal);
        dialogAction(addButton(footer, text.cancel, () => cancel()), 'cancel');
        dialogAction(addButton(footer, text.save), 'confirm');
        form.addEventListener('submit', event => {
            event.preventDefault();
            if (!canEdit()) {
                cancel();
                return;
            }
            blocks.WidgetDiv.hide(true);
            declaration.onChangeFn();
            declaration.setWarp(warp.checked);
            const result = declaration.mutationToDom(true);
            const name = result.getAttribute('proccode');
            if (name !== originalName && blocks.Procedures.getDefineBlock(name, workspace)) {
                error.textContent = text.duplicate;
                error.hidden = false;
                return;
            }
            cancel();
            commit(() => {
                apply(result);
                workspace.refreshToolboxSelection_();
            });
        });
    };
    return {cancel: () => cancel()};
}
