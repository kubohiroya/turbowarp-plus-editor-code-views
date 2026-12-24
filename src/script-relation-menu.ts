// SPDX-License-Identifier: MPL-2.0
import type {FlightOrigin} from './relation-flight.ts';
import type {SubmenuOption} from './context-submenu.ts';
import {readScriptRelations, type RelationBlock, type RelationTarget, type ScriptEndpoint, type ScriptRelation} from './script-relations.ts';

interface MenuContext {
    targets: RelationTarget[];
    targetId: string;
    scriptId: string;
    blockId?: string;
    order: string[];
    japanese: boolean;
    scriptTitle?(id: string): string | undefined;
    show(endpoint: ScriptEndpoint, origin?: FlightOrigin): void;
    add(ids: string[], all: boolean): void;
}

interface RelationOption extends SubmenuOption {
    text: string;
    _twPlusMenuRole: 'scriptRelations';
    twPlusMenuIcon: string;
    twPlusSubmenu?: SubmenuOption[];
}

interface Site {
    relation: ScriptRelation;
    destinations: ScriptEndpoint[];
}

/** Read the block order from the active inputs and next links, including on other sprites. */
function orderedSources(target: RelationTarget, links: ScriptRelation[]) {
    if (links.length < 2) return links;
    const pending = [links[0].source.scriptId];
    const positions = new Map<string, number>();
    while (pending.length) {
        const id = pending.pop();
        const block = target.blocks._blocks[id];
        if (!block || positions.has(id)) continue;
        positions.set(id, positions.size);
        if (block.next) pending.push(block.next);
        for (const input of Object.values(block.inputs ?? {}).reverse()) {
            if (input.block) pending.push(input.block);
        }
    }
    const position = (link: ScriptRelation) => positions.get(link.source.blockId) ?? positions.size;
    return links.sort((a, b) => position(a) - position(b));
}

/** List direct calls and sends by site, and their sources by script. */
export function scriptRelationMenu({targets, targetId, scriptId, blockId, order, japanese, scriptTitle, show, add}: MenuContext) {
    const t = (en: string, ja: string) => japanese ? ja : en;
    const sites = new Map<string, Site>();
    const byId = new Map(targets.filter(target => target.isOriginal !== false).map(target => [target.id, target]));
    // Block IDs can repeat in another sprite. Group by the actual top block, including for recursion.
    const incoming = {
        function: new Map<RelationBlock, ScriptRelation[]>(),
        message: new Map<RelationBlock, ScriptRelation[]>()
    };
    for (const relation of readScriptRelations(targets)) {
        const {kind, source, destination} = relation;
        if (kind === 'reference') continue;
        if (destination?.targetId === targetId && destination.scriptId === scriptId) {
            const top = byId.get(source.targetId)?.blocks._blocks[source.scriptId];
            if (top) {
                const group = incoming[kind].get(top) ?? [];
                group.push(relation);
                incoming[kind].set(top, group);
            }
        }
        if (source.targetId !== targetId || source.scriptId !== scriptId) continue;
        const site = sites.get(source.blockId) ?? {relation, destinations: []};
        if (destination) site.destinations.push(destination);
        sites.set(source.blockId, site);
    }
    const nameOf = (id: string) => byId.get(id)?.getName?.() || t('Stage', 'ステージ');
    const jump = (text: string, endpoint?: ScriptEndpoint, origin?: FlightOrigin) => ({
        text, enabled: Boolean(endpoint), callback: () => {if (endpoint) show(endpoint, origin);}
    });
    const select = (text: string, endpoints: ScriptEndpoint[], all = false) => {
        const ids = [...new Set(endpoints.filter(e => e.targetId === targetId).map(e => e.scriptId))];
        return {text, separator: true, enabled: ids.length > 0, callback: () => add(ids, all)};
    };
    function sourceTitle(top: RelationBlock, target: RelationTarget) {
        const name = nameOf(target.id);
        if (top.opcode === 'event_whenflagclicked') return t(`${name} · When green flag clicked`, `${name}・緑の旗が押されたとき`);
        const local = target.id === targetId && scriptTitle?.(top.id);
        const prototype = target.blocks._blocks[top.inputs?.custom_block?.block ?? ''];
        const message = top.fields?.BROADCAST_OPTION?.value;
        const title = local || prototype?.mutation?.proccode ||
            (message && t(`When I receive ${message}`, `「${message}」を受け取ったとき`)) ||
            `(${Math.round(top.x ?? 0)}, ${Math.round(top.y ?? 0)})`;
        return t(`${name} · ${title}`, `${name}・${title}`);
    }
    const menu = (text: string, calls: boolean, choices: SubmenuOption[]): RelationOption => ({
        text, enabled: true, callback() {}, _twPlusMenuRole: 'scriptRelations',
        twPlusMenuIcon: calls ? 'functions' : 'calls', twPlusSubmenu: choices
    });
    const menus: RelationOption[] = [];
    function shortcut(text: string, choices: SubmenuOption[]) {
        const direct = choices.length === 1;
        menus.push({text, enabled: true, _twPlusMenuRole: 'scriptRelations', twPlusMenuIcon: 'locate',
            callback: direct ? choices[0].callback : () => {}, twPlusSubmenu: direct ? undefined : choices});
    }
    const clicked = blockId && sites.get(blockId);
    if (clicked?.destinations.length) {
        const {relation, destinations} = clicked;
        const calls = relation.kind === 'function';
        const label = calls ? t('Jump to function definition', '関数の定義へジャンプ') :
            t('Jump to message receiver', 'メッセージの受信先へジャンプ');
        shortcut(label, destinations.map((endpoint, i) => {
            const name = nameOf(endpoint.targetId);
            const top = byId.get(endpoint.targetId)?.blocks._blocks[endpoint.scriptId];
            const position = top && Number.isFinite(top.x) && Number.isFinite(top.y) ?
                ` (${Math.round(top.x)}, ${Math.round(top.y)})` : '';
            return jump(`${i + 1}. ${name}${position}`, endpoint, {blockId});
        }));
    }
    const kinds = ['function', 'message'] as const;
    for (const kind of kinds) {
        if (!incoming[kind].size) continue;
        const calls = kind === 'function';
        const shortcuts: SubmenuOption[] = [];
        const sources: ScriptEndpoint[] = [];
        const choices: SubmenuOption[] = [];
        for (const [top, links] of incoming[kind]) {
            const {source} = links[0];
            sources.push(source);
            const target = byId.get(source.targetId);
            const title = sourceTitle(top, target);
            const children = orderedSources(target, links).map(({source: site, destination, wait}, index) => {
                const number = links.length > 1 ? ` ${index + 1}` : '';
                const suffix = !calls && wait ? t(' (send and wait)', '（送って待つ）') : '';
                const action = calls ? t('Show call', '呼び出し箇所を表示') : t('Show send', '送信箇所を表示');
                const origin = {blockId: destination.blockId, reverse: true};
                if (blockId === destination.blockId) {
                    const siteLabel = links.length > 1 ? t(` · site ${index + 1}`, `・${index + 1}か所目`) : '';
                    shortcuts.push(jump(`${shortcuts.length + 1}. ${title}${siteLabel}${suffix}`, site, origin));
                }
                return jump(action + number + suffix, site, origin);
            });
            children.push(select(calls ? t('Add this caller to selection', 'この呼び出し元を選択に追加') :
                t('Add this sender to selection', 'この送信元を選択に追加'), [source]));
            const count = links.length > 1 ? t(` (${links.length} sites)`, `（${links.length}か所）`) : '';
            choices.push({text: `${sources.length}. ${title}${count}`, enabled: true, callback() {}, children});
        }
        if (shortcuts.length) shortcut(calls ? t('Jump to function caller', '関数の呼び出し元へジャンプ') :
            t('Jump to message sender', 'メッセージの送信元へジャンプ'), shortcuts);
        choices.push(select(calls ? t('Add all callers to selection', 'この関数の呼び出し元をすべて選択に追加') :
            t('Add all senders to selection', 'このメッセージの送信元をすべて選択に追加'), sources, true));
        menus.push(menu(calls ? t('Function callers', '関数の呼び出し元一覧') : t('Message senders', 'メッセージの送信元一覧'),
            calls, choices));
    }
    for (const kind of kinds) {
        const calls = kind === 'function';
        const entries = order.map(id => sites.get(id)).filter(site => site?.relation.kind === kind);
        if (!entries.length) continue;
        const choices: SubmenuOption[] = entries.map(({relation, destinations}, i) => {
            const {source, label, unresolved, wait} = relation;
            const children: SubmenuOption[] = [jump(calls ? t('Show this function call', 'この関数の呼び出しを表示') :
                t('Show this send', 'このメッセージの送信箇所を表示'), source)];
            if (!destinations.length) {
                children.push(jump(unresolved === 'dynamic' ? t('Determined at runtime', '実行時に決定') :
                    unresolved === 'ambiguous' ? t('Multiple definitions match', '定義を特定できません') :
                    calls ? t('Definition not found', '定義が見つかりません') : t('No receivers', '受信先がありません')));
            } else if (calls) {
                children.push(jump(t('Show this function definition', 'この関数の定義を表示'), destinations[0], {blockId: source.blockId}));
            } else {
                for (const [index, endpoint] of destinations.entries()) {
                    const name = nameOf(endpoint.targetId);
                    children.push(jump(t(`Show receiver ${index + 1} · ${name}`, `受信先を表示 ${index + 1}・${name}`), endpoint, {blockId: source.blockId}));
                }
            }
            children.push(select(calls ? t('Add this function to selection', 'この関数を選択に追加') :
                t('Add receivers of this message to selection', 'このメッセージの受信スクリプトを選択に追加'), destinations));
            const name = label || (unresolved === 'dynamic' ? t('Determined at runtime', '実行時に決定') : t('Unknown', '不明'));
            const suffix = !calls && wait ? t(' (send and wait)', '（送って待つ）') : '';
            return {text: `${i + 1}. ${name}${suffix}`, enabled: true, callback() {}, children};
        });
        choices.push(select(calls ?
            t('Add all function definitions used by this script to selection', 'このスクリプトが利用する関数定義すべてを選択に追加') :
            t('Add all receivers of messages sent by this script to selection', 'このスクリプトが送信するメッセージ受信スクリプトをすべて選択に追加'),
        entries.flatMap(entry => entry.destinations), true));
        menus.push(menu(calls ? t('Function calls', '関数呼び出し一覧') : t('Message sends', 'メッセージ送信一覧'),
            calls, choices));
    }
    return menus;
}
