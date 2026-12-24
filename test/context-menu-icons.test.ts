import assert from 'node:assert/strict';
import {test} from 'node:test';
import React from 'react';
import {JSDOM} from 'jsdom';
import {createContextMenuIcons} from '../dist/context-menu-icons.js';

test('section menu icons use the host shared renderer for React and native Blockly menus', () => {
    const dom = new JSDOM('<div></div>');
    const requested: string[] = [];
    const icons = createContextMenuIcons({enabled: true, addonMessages: {}, styles: {icon: 'menu-icon'},
        renderSectionIcon: (section, className) => React.createElement('svg', {'data-section': section, className}),
        createSectionIcon(document, section, className) {
            requested.push(section);
            const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            icon.classList.add(className);
            return icon;
        }});
    for (const section of ['functions', 'calls']) {
        const icon = icons.renderContextMenuIcon(section) as React.ReactElement;
        assert.equal(icon.props['data-section'], section);
        assert.equal(icon.props.className, 'menu-icon');
    }
    const blocks = {ContextMenu: {populate_: options => options}, WidgetDiv: {DIV: dom.window.document.querySelector('div')},
        Msg: {}, Constants: {Data: {VARIABLE_OPTION_CALLBACK_FACTORY: () => () => {}}}};
    icons.installBlockContextMenuIcons(blocks);
    const options = blocks.ContextMenu.populate_(['functions', 'calls'].map(section =>
        ({text: section, twPlusMenuIcon: section, enabled: true, callback() {}})));
    assert.deepEqual(requested, ['functions', 'calls']);
    assert.ok(options.every(option => option.text[0].classList.contains('menu-icon')));
    assert.deepEqual(options.map(option => option.text[1].textContent), ['functions', 'calls']);
    dom.window.close();
});

test('disabled icons pass the native menu options through unchanged', () => {
    const dom = new JSDOM('<div></div>');
    const icons = createContextMenuIcons({enabled: false, addonMessages: {}, styles: {icon: 'menu-icon'},
        renderSectionIcon: () => {throw new Error('Disabled icon renderer must not run');}});
    const blocks = {ContextMenu: {populate_: options => options}, WidgetDiv: {DIV: dom.window.document.querySelector('div')}};
    icons.installBlockContextMenuIcons(blocks);
    const options = [{text: 'Duplicate', twPlusMenuIcon: 'duplicate', enabled: true, callback() {}}];
    assert.equal(blocks.ContextMenu.populate_(options)[0], options[0]);
    assert.equal(icons.renderContextMenuIcon('functions'), null);
    dom.window.close();
});

test('an item with a submenu gets an arrow after its label, with or without icons', () => {
    for (const enabled of [true, false]) {
        const dom = new JSDOM('<div></div>');
        const icons = createContextMenuIcons({enabled, addonMessages: {}, styles: {icon: 'menu-icon'}});
        let shown;
        const element = () => dom.window.document.createElement('div');
        const blocks = {ContextMenu: {populate_: options => {
            shown = options;
            return {getElement: element, getChildAt: () => ({getElement: element})};
        }}, WidgetDiv: {DIV: dom.window.document.querySelector('div'), dispose_: null},
        Msg: {}, Constants: {Data: {VARIABLE_OPTION_CALLBACK_FACTORY: () => () => {}}}};
        icons.installBlockContextMenuIcons(blocks);
        blocks.ContextMenu.populate_([{text: 'Switch This Block', twPlusMenuIcon: 'switch', enabled: true, callback() {},
            twPlusSubmenu: [{text: '−', enabled: true, callback() {}}]}], false);
        const parts = shown[0].text;
        assert.equal(parts.at(-1).className, 'tw-script-view-menu-arrow');
        assert.equal(parts.at(-2).textContent, 'Switch This Block');
        assert.equal(parts[0].classList?.contains('menu-icon') ?? false, enabled);
        dom.window.close();
    }
});

test('script actions are divided by purpose without inserting extra menu entries', () => {
    const dom = new JSDOM('<div></div>');
    const element = () => dom.window.document.createElement('div');
    const icons = createContextMenuIcons({enabled: false, addonMessages: {}, styles: {icon: 'menu-icon'}});
    const rows: HTMLElement[] = [];
    const blocks = {ContextMenu: {populate_: (options, rtl) => {
        rows.push(...options.map(element));
        return {getElement: element, getChildAt: i => ({getElement: () => rows[i]})};
    }}, WidgetDiv: {DIV: element(), dispose_: null}};
    icons.installBlockContextMenuIcons(blocks);
    const items = ['copyScript', 'saveScript', 'space', 'fold', 'lock', 'scriptEditor', 'scriptRelations',
        'scriptRelations', 'scriptRelations', 'deleteSelection'].map((role, i) => ({
        _twPlusMenuRole: role, text: String(i), separator: i === 0 || i === 9,
        twPlusSubmenu: i === 7 || i === 8 ? [{text: 'A', enabled: true, callback() {}}] : undefined
    }));
    blocks.ContextMenu.populate_(items, false);
    assert.equal(rows.length, items.length);
    assert.deepEqual(rows.flatMap((row, i) => row.classList.contains('tw-menu-divider') ? [i] : []), [2, 5, 7, 9]);
    dom.window.close();
});
