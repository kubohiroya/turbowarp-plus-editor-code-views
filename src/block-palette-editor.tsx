import React from 'react';
import ReactDOM from 'react-dom';
import {createDockview, DefaultTab, themeLight} from 'dockview';
import {closeIcon, createPlusDialog, PlusDialogActions, PlusDialogFrame} from '@kubohiroya/turbowarp-plus-editor-windows';
import type {DockviewApi, TabPartInitParameters} from 'dockview';
import {appendLayoutItem, duplicatePaletteLayout, insertLayoutItem, itemAt, layoutUsage, materializePaletteLayout, moveLayoutItem,
    newLayoutKey, orderSourceGroups, pathOfKey, removeLayoutItem, resolvePaletteLayout, setLayoutWindow, updateLayoutItem,
    withDefaultLayout, paletteWindowSize}
    from './palette-layout.ts';
import type {PaletteLayout, PaletteLayoutDrop, PaletteLayoutFolder, PaletteLayoutGroup, PaletteLayoutItem, PaletteLayoutMember,
    PaletteLayoutMode, PaletteLayoutOmission, PaletteWindowState, SavedPaletteLayouts} from './palette-layout.ts';

import {SourceBrowser} from './palette-source-browser.tsx';
import {listSourceGroups, paletteSourceModes, paletteSourceSorts, paletteSourceTree} from './palette-source-tree.ts';
import type {PaletteExtensionCategory, PaletteSourceMode, PaletteSourceNode, PaletteSourceSort, PaletteSourceView} from './palette-source-tree.ts';

/**
 * The block palette editor: every block group the palette can show on the source panel, the person's palette layouts as
 * tabs, and a preview of the palette the chosen tab makes. Groups are dragged from the source onto a tab's grid, where
 * they are arranged, put into folders and separated, much as apps are arranged on a phone's home screen.
 */

/** A block group the palette can show, as the source panel offers it. */
export interface PaletteSourceGroup {
    /** The palette's category ID. */
    id: string;
    name: string;
    color?: string;
    iconURI?: string;
    /** A white picture to draw on the group's color, as the palette in the code does. */
    glyph?: string;
    /** The ID of the extension the group comes from, if any. */
    extensionId?: string;
    /** The name of the extension the group comes from, if any. */
    extensionName?: string;
    /** The group this one is nested in, which brings it along into a layout. */
    parent?: string;
    /** The blocks of the group, as text. */
    blocks: readonly string[];
}

/** The parts from top to bottom (`stack`) or from left to right (`columns`), and the share of each part in both. */
export interface PaletteEditorArrangement {
    direction: 'stack' | 'columns';
    sizes: Record<'stack' | 'columns', [number, number, number]>;
    /** How the available groups are shown: in one list by default. */
    source?: PaletteSourceView;
}

export const defaultArrangement: PaletteEditorArrangement = {
    direction: 'stack', sizes: {stack: [0.27, 0.24, 0.49], columns: [0.24, 0.3, 0.46]}
};

export interface BlockPaletteEditorProps {
    locale?: string;
    /** Whether the palette is laid out in a row, which lays the editor's panels out in rows too. */
    horizontal: boolean;
    groups: readonly PaletteSourceGroup[];
    initial?: SavedPaletteLayouts;
    onApply?(saved: SavedPaletteLayouts): void;
    onCancel?(): void;
    /**
     * Called with every change as it is made. The editor is then part of a panel: it has no buttons that save or cancel,
     * and it follows an `initial` that changes.
     */
    onChange?(saved: SavedPaletteLayouts): void;
    /** In a panel, whether the two parts that arrange the palettes are shown, or only the palette to use. */
    editing?: boolean;
    /** The switch for `editing` was pressed. */
    onEditing?(editing: boolean): void;
    /** Draws the palette to use in place of the preview. `onSize` keeps the size of a list that is always open. */
    renderResult?(onSize: (id: string, size: {width: number; height: number}) => void,
        direction: PaletteEditorArrangement['direction']): React.ReactNode;
    /** Whether the panel is too narrow for parts side by side. */
    narrow?: boolean;
    /** How the parts of a panel are laid out at first, and what is told when that changes. */
    arrangement?: PaletteEditorArrangement;
    onArrangement?(arrangement: PaletteEditorArrangement): void;
    /** Goes back by one change, or nothing while there is none, with the button beside the block groups. */
    onUndo?: (() => void) | null;
    /** What an extension says that it is for. Without an answer its blocks tell it. */
    describeExtension?(id: string): Promise<string | undefined>;
    /** The kinds of extensions, in order, which the available groups are sorted into. Those of no kind come last. */
    extensionCategories?(): Promise<readonly PaletteExtensionCategory[]>;
    /** Closes the editor, keeping the changes, and opens the host's screen that manages the project's extension set. */
    onManageExtensions?(saved: SavedPaletteLayouts): void;
}

const messages = {
    en: {
        title: 'Block palette editor', source: 'Available groups', chosen: 'Groups to use', layouts: 'Palettes', preview: 'Block palette',
        edit: 'Edit', stack: 'Vertical layout', columns: 'Horizontal layout', resizeParts: 'Resize the parts',
        undo: 'Undo the last change',
        views: {flat: 'As a list', folders: 'As folders', tree: 'As a tree', columns: 'As columns'} as Record<PaletteSourceMode, string>,
        sorts: {palette: 'Palette order', name: 'By name', kind: 'By kind', used: 'Most used'} as Record<PaletteSourceSort, string>,
        view: 'View', sort: 'Sort', filter: 'Filter', noMatch: 'No group matches.',
        browser: {all: 'All', open: (name: string) => `Open “${name}”`, blocks: 'Blocks', choose: 'Choose a group to see its blocks.'},
        kinds: {standard: 'Standard blocks', others: 'Other extensions'},
        describe: (name: string, blocks: readonly string[]) => blocks.length ? `Blocks of “${name}”, such as ${blocks.join(', ')}.` : `Blocks of “${name}”.`,
        newLayout: (n: number) => `Palette ${n}`, addTab: 'Add a palette', editLabel: 'Edit label…', editTabLabel: 'Edit label',
        locked: 'This palette cannot be changed',
        display: 'Display', alwaysOpen: 'Always open', autoOpen: 'Opens and closes automatically', remove: 'Remove',
        separator: 'Separator', openFolder: 'Always-open folder', autoFolder: 'Auto-opening folder', folder: 'Folder',
        add: 'Add', ok: 'OK', cancel: 'Cancel', apply: 'Save and close', close: 'Close', maximize: 'Maximize', restore: 'Restore',
        used: (n: number) => `Used ${n} times in this palette`, blocks: 'Blocks', nested: 'Groups inside',
        extension: 'Extension', missing: 'Not available', emptyLayout: 'Drag block groups here from the panel above.',
        emptyLayoutVertical: 'Drag block groups here from the panel on the left.',
        emptyPreview: 'An empty palette shows every block group.', noLayouts: 'Add a palette with ＋ to start arranging.',
        emptyFolder: 'Drop block groups or folders here', manageExtensions: 'Manage extension set', label: 'Label', resize: 'Drag to resize',
        omitted: {missing: 'Not in the palette: not available',
            empty: 'Not in the palette: the folder is empty', separator: 'Not in the palette: nothing to separate'} as Record<PaletteLayoutOmission, string>,
        savedAs: 'Saving makes this preview the block palette.', keptOpen: 'Blocks kept open',
        defaultName: 'Standard', duplicate: 'Duplicate', copyName: (name: string) => `${name} copy`,
        defaultNote: 'This "Standard" palette shows every block group of the first panel, in its order. The "Standard" palette is fixed and cannot be changed. Create a new palette to choose and arrange your own block groups. Right-click a tab to duplicate it.',
        defaultNoteShort: 'The "Standard" palette cannot be changed. Make your own with ＋.',
        pin: 'Keep this window open', unpin: 'Let this window close', resizeWindow: 'Drag to resize this window'
    },
    ja: {
        title: 'ブロックパレットエディタ', source: '使用可能なグループ', chosen: '使用するグループ', layouts: 'パレット', preview: 'ブロックパレット',
        edit: '編集', stack: '垂直レイアウト', columns: '水平レイアウト', resizeParts: '段の大きさを変える',
        undo: '変更を元に戻す',
        views: {flat: 'フラット表示', folders: 'フォルダ表示', tree: 'ツリー表示', columns: 'カラム表示'} as Record<PaletteSourceMode, string>,
        sorts: {palette: 'パレットの順', name: '名前順', kind: '種類順', used: '使用回数順'} as Record<PaletteSourceSort, string>,
        view: '表示方法', sort: '並べ替え', filter: '絞り込み', noMatch: '当てはまるグループはありません。',
        browser: {all: 'すべて', open: (name: string) => `「${name}」を開く`, blocks: 'ブロック', choose: 'グループを選ぶと、ブロックの一覧が出ます。'},
        kinds: {standard: '標準のブロック', others: 'そのほかの機能拡張'},
        describe: (name: string, blocks: readonly string[]) => blocks.length ?
            `「${name}」のブロックです。たとえば「${blocks.join('」「')}」があります。` : `「${name}」のブロックです。`,
        newLayout: (n: number) => `パレット ${n}`, addTab: 'パレットを追加', editLabel: 'ラベル編集…', editTabLabel: 'ラベルを編集する',
        locked: 'このパレットは変えられません',
        display: '表示', alwaysOpen: '常に開かれる', autoOpen: '自動で開閉する', remove: '削除',
        separator: '区切り線', openFolder: '常に開かれたフォルダ', autoFolder: '自動で開閉するフォルダ', folder: 'フォルダ',
        add: '追加', ok: 'OK', cancel: 'キャンセル', apply: '保存して閉じる', close: '閉じる', maximize: '最大化', restore: '元のサイズに戻す',
        used: (n: number) => `このパレットで ${n} 回使用`, blocks: 'ブロック', nested: '中のグループ',
        extension: '機能拡張', missing: '見つかりません', emptyLayout: '上のパネルからブロックグループをここへドラッグします。',
        emptyLayoutVertical: '左のパネルからブロックグループをここへドラッグします。',
        emptyPreview: '空のパレットでは、すべてのブロックグループを表示します。', noLayouts: '＋でパレットを追加して並べ始めます。',
        emptyFolder: 'ここへブロックグループやフォルダをドロップ', manageExtensions: '機能拡張セットの管理', label: 'ラベル', resize: 'ドラッグで大きさを変える',
        omitted: {missing: 'パレットには出ません：見つかりません',
            empty: 'パレットには出ません：フォルダが空です', separator: 'パレットには出ません：区切る相手がありません'} as Record<PaletteLayoutOmission, string>,
        savedAs: '保存すると、この形のブロックパレットになります。', keptOpen: '開いたままのブロック',
        defaultName: '標準', duplicate: '複製', copyName: (name: string) => `${name} のコピー`,
        defaultNote: 'この「標準」パレットでは、1番目のパネルのすべてのブロックグループを、その順番で並べています。この「標準」パレットは固定されていて、変えることはできません。新しいパレットを作成することで、独自のブロックグループの組み合わせ・並べ方のパレットを作成することができます。タブは右クリックして複製することができます。',
        defaultNoteShort: '「標準」パレットは変えられません。右の＋で、自分のパレットを作ります。',
        pin: 'この小窓を開いたままにする', unpin: 'この小窓を閉じられるようにする', resizeWindow: 'ドラッグで小窓の大きさを変える'
    }
};
/** What can be done with the blocks of the standard groups. */
const groupDescriptions: Record<'en' | 'ja', Record<string, string>> = {
    en: {
        motion: 'Moves the sprite: walk, turn, go to a place, or bounce at the edge.',
        looks: 'Changes how things look: speech bubbles, costumes, backdrops, size, color effects, showing and hiding.',
        sound: 'Plays sounds, and changes their volume and pitch.',
        events: 'Decides when a script starts: when the flag or a key is pressed, or when a message arrives.',
        control: 'Decides the order of things: wait, repeat, choose by a condition, and make clones.',
        sensing: 'Finds out what is going on: touching, keys, the mouse, distance, answers to questions, and time.',
        operators: 'Calculates and compares: arithmetic, random numbers, comparison, and joining text.',
        variables: 'Remembers one value at a time, such as a score or the time left.',
        lists: 'Remembers many values in order, such as belongings or records.',
        myBlocks: 'Makes blocks of your own: give a long set of steps a name, and use it again and again.'
    },
    ja: {
        motion: 'スプライトを動かします。歩かせる、向きを変える、好きな場所へ移す、端で跳ね返らせる、などができます。',
        looks: '見た目を変えます。セリフを出す、コスチュームや背景を切り替える、大きさや色を変える、隠す、などができます。',
        sound: '音を鳴らします。効果音や音楽を再生し、音量や高さを変えられます。',
        events: 'スクリプトを始めるきっかけを作ります。旗やキーが押されたとき、メッセージを受け取ったときなどに始められます。',
        control: '動く順番を決めます。待つ、くり返す、条件で分ける、クローンを作る、などができます。',
        sensing: 'まわりの様子を調べます。触れたか、キーやマウスの状態、距離、質問の答え、時間などが分かります。',
        operators: '計算したり比べたりします。足し算などの計算、乱数、大小の比較、文字をつなぐ、などができます。',
        variables: '変わる値を1つずつ覚えておきます。得点や残り時間を数えるときに使います。',
        lists: 'たくさんの値を順番に覚えておきます。持ち物や記録の一覧に使います。',
        myBlocks: '自分のブロックを作ります。長い手順に名前を付けて、何度でも使えます。'
    }
};
type Text = typeof messages.en;
const isJapanese = (locale?: string) => /^ja(?:-|$)/i.test(locale ?? '');

/** How long a press lasts before the pressed tile can be dragged. */
const longPress = 300;
/** How far the pointer may move during a press before it counts as scrolling instead. */
const slop = 6;

type DragPayload =
    | {kind: 'source'; id: string}
    | {kind: 'layout'; layoutId: string; key: string};

type DropHint =
    | {kind: 'tile'; key: string; position: 'before' | 'after' | 'into'}
    | {kind: 'area'; layoutId: string; folder?: string}
    | {kind: 'source'; id: string; position: 'before' | 'after'}
    | {kind: 'trash'};

interface DragState {
    payload: DragPayload;
    x: number;
    y: number;
    label: string;
    color?: string;
    hint: DropHint | null;
}

type Menu =
    | {kind: 'item'; x: number; y: number; layoutId: string; key: string; submenu?: boolean}
    | {kind: 'tab'; x: number; y: number; layoutId: string};

interface Prompt {
    title: string;
    value: string;
    submit(value: string): void;
}

interface EditorState {
    saved: SavedPaletteLayouts;
    direction: PaletteEditorArrangement['direction'];
    sizes: [number, number, number];
    popover: {id: string; x: number; y: number} | null;
    menu: Menu | null;
    prompt: Prompt | null;
    openFolders: Set<string>;
    dial: boolean;
    drag: DragState | null;
    mounts: Map<string, HTMLElement>;
    /** The upper parts that are closed to their headings, in a panel. */
    folded: {source: boolean; layouts: boolean};
    /** The group of the source panel whose description is on show, and where. */
    hint: {id: string; x: number; y: number} | null;
    descriptions: Map<string, string>;
    /** How the available groups are shown, and what they are narrowed down to in the list. */
    view: PaletteSourceView;
    query: string;
    kinds: readonly PaletteExtensionCategory[];
}

/** Rows of small items, a folder, an indented list, and columns. */
const sourceModeIcons: Record<PaletteSourceMode, string> = {
    flat: 'M2 3.5h3v3H2zM6.5 3.5h3v3h-3zM11 3.5h3v3h-3zM2 9.5h3v3H2zM6.5 9.5h3v3h-3zM11 9.5h3v3h-3z',
    folders: 'M2 4.5V13h12V5.5H8L6.5 3.5H2z',
    tree: 'M2 3h7M6 6.5h8M6 10h8M2 13.3h7M3.5 3v7H6',
    columns: 'M2 3h12v10H2zM6 3v10M10 3v10M3.3 6h1.4M7.3 6h1.4M7.3 8.5h1.4'
};

const groupColor = (group?: PaletteSourceGroup) => group?.color || '#9aa3b5';

function GroupIcon({group, size = 28}: {group?: PaletteSourceGroup; size?: number}) {
    const style = {width: size, height: size, background: groupColor(group), borderColor: groupColor(group)};
    if (group?.iconURI) {
        return <span className="tw-bpe-icon" style={{...style, background: '#fff'}} aria-hidden="true">
            <img src={group.iconURI} alt="" draggable={false} />
        </span>;
    }
    if (group?.glyph) {
        return <span className="tw-bpe-icon" aria-hidden="true"
            style={{...style, background: `${groupColor(group)} url("${group.glyph}") center / 80% no-repeat`}} />;
    }
    return <span className="tw-bpe-icon" style={style} aria-hidden="true" />;
}

function FolderIcon({folder, groupOf, size = 32, depth = 0}: {
    folder: PaletteLayoutFolder;
    groupOf(ref: string): PaletteSourceGroup | undefined;
    size?: number;
    depth?: number;
}) {
    // A frame of three by three, filled from the top left, as iOS fills a folder's icon.
    // Whole pixels, so each icon stays round, with the frame centred in what is left.
    const gap = Math.round(size * 0.05);
    const cell = Math.max(1, Math.floor((size * 0.8 - 2 * gap) / 3));
    const pad = (size - 3 * cell - 2 * gap) / 2;
    return <span className="tw-bpe-folder-icon" aria-hidden="true" data-depth={depth || undefined}
        style={{width: size, height: size, padding: pad, gap, gridTemplateColumns: `repeat(3, ${cell}px)`,
            gridTemplateRows: `repeat(3, ${cell}px)`}}>
        {folder.items.slice(0, 9).map(member => {
            if (member.kind === 'folder') {
                return depth < 1 ? <FolderIcon key={member.key} folder={member} groupOf={groupOf} size={cell} depth={depth + 1} /> :
                    <span key={member.key} className="tw-bpe-folder-cell" data-folder="" />;
            }
            const group = groupOf(member.ref);
            return <span key={member.key} className="tw-bpe-folder-cell" style={{background: groupColor(group)}}>
                {group?.iconURI && <img src={group.iconURI} alt="" draggable={false} />}
            </span>;
        })}
    </span>;
}

function LockIcon({size}: {size: number}) {
    return <svg viewBox="0 0 16 16" width={size} height={size} aria-hidden="true">
        <path d="M5 7.5V5a3 3 0 0 1 6 0v2.5" fill="none" stroke="currentColor" strokeWidth="1.7" />
        <rect x="3" y="7" width="10" height="7" rx="1.3" fill="currentColor" /></svg>;
}

/** A tab of the layouts panel, which opens the tab menu on a right click. */
class LayoutTab extends DefaultTab {
    constructor(private readonly onMenu: (id: string, x: number, y: number) => void, private readonly lockedLabel: string) {
        super();
    }
    init(params: TabPartInitParameters) {
        super.init(params);
        // The default palette cannot be removed.
        const builtin = Boolean((params.params as {builtin?: boolean} | undefined)?.builtin);
        this.element.toggleAttribute('data-builtin-layout', builtin);
        const close = this.element.querySelector<HTMLElement>('.dv-default-tab-action');
        if (close && builtin) close.style.display = 'none';
        if (builtin) {
            const lock = this.element.ownerDocument.createElement('span');
            lock.className = 'tw-bpe-tab-lock';
            lock.title = this.lockedLabel;
            lock.setAttribute('role', 'img');
            lock.setAttribute('aria-label', this.lockedLabel);
            ReactDOM.render(<LockIcon size={13} />, lock);
            this.element.append(lock);
        }
        this.element.addEventListener('contextmenu', event => {
            event.preventDefault();
            event.stopPropagation();
            this.onMenu(params.api.id, event.clientX, event.clientY);
        });
    }
}

export class BlockPaletteEditor extends React.Component<BlockPaletteEditorProps, EditorState> {
    private root = React.createRef<HTMLDivElement>();
    private tabsHost = React.createRef<HTMLDivElement>();
    private dockview: DockviewApi | null = null;
    private disposers: (() => void)[] = [];
    /** Whether dockview is being changed from the state, so its events are not taken as the person's. */
    private syncing = false;
    private suppressClick = false;

    constructor(props: BlockPaletteEditorProps) {
        super(props);
        const saved = withDefaultLayout(props.initial && structuredClone(props.initial),
            (isJapanese(props.locale) ? messages.ja : messages.en).defaultName);
        const arrangement = props.arrangement ?? defaultArrangement;
        this.state = {
            saved, direction: props.onChange ? arrangement.direction : props.horizontal ? 'stack' : 'columns',
            sizes: props.onChange ? arrangement.sizes[arrangement.direction] : [0.34, 0.4, 0.26], popover: null, menu: null, prompt: null,
            openFolders: new Set(), dial: false, drag: null, mounts: new Map(),
            folded: {source: false, layouts: false},
            hint: null, descriptions: new Map(),
            view: arrangement.source ?? {mode: 'flat', sort: 'palette'}, query: '', kinds: []
        };
    }

    get text(): Text {
        return isJapanese(this.props.locale) ? messages.ja : messages.en;
    }
    get layouts() {
        return this.state.saved.layouts;
    }
    get active(): PaletteLayout | undefined {
        return this.layouts.find(layout => layout.id === this.state.saved.active);
    }
    group(id: string) {
        return this.props.groups.find(group => group.id === id);
    }
    /** The groups in the order the source panel was arranged into. */
    sourceGroups(): PaletteSourceGroup[] {
        return orderSourceGroups(this.props.groups, this.state.saved.sourceOrder);
    }
    /** The layout with its items, the default one holding every source group in order. */
    view(layout: PaletteLayout | undefined): PaletteLayout | undefined {
        return layout && materializePaletteLayout(layout, this.props.groups.map(group => group.id), this.state.saved.sourceOrder);
    }
    /** The palette that items are added to: the chosen one, or a new one when that is the default. */
    editable(): PaletteLayout {
        const active = this.active;
        return active && !active.builtin ? active : this.addLayout();
    }
    /** The result the editor gives back. */
    result(): SavedPaletteLayouts {
        return structuredClone(this.state.saved);
    }

    /* Changing the layouts. */

    setLayouts(change: (saved: SavedPaletteLayouts) => SavedPaletteLayouts) {
        this.setState(state => ({saved: change(state.saved)}), () => this.props.onChange?.(this.result()));
    }
    updateLayout(layoutId: string, change: (layout: PaletteLayout) => PaletteLayout) {
        this.setLayouts(saved => ({...saved, layouts: saved.layouts.map(layout => layout.id === layoutId ? change(layout) : layout)}));
    }
    addLayout() {
        const used = new Set(this.layouts.map(layout => layout.name));
        let n = this.layouts.length + 1;
        while (used.has(this.text.newLayout(n))) n++;
        const layout: PaletteLayout = {id: newLayoutKey('l'), name: this.text.newLayout(n), items: []};
        this.setLayouts(saved => ({...saved, layouts: [...saved.layouts, layout], active: layout.id}));
        return layout;
    }
    removeLayout(layoutId: string) {
        if (this.layouts.find(layout => layout.id === layoutId)?.builtin) return;
        this.setLayouts(saved => {
            const layouts = saved.layouts.filter(layout => layout.id !== layoutId);
            const active = saved.active === layoutId ? layouts[0]?.id : saved.active;
            return {...saved, layouts, active};
        });
    }
    /** Adds a copy of a palette after it and chooses it. */
    duplicateLayout(layoutId: string) {
        const source = this.view(this.layouts.find(layout => layout.id === layoutId));
        if (!source) return;
        const used = new Set(this.layouts.map(layout => layout.name));
        let name = this.text.copyName(source.name);
        for (let n = 2; used.has(name); n++) name = `${this.text.copyName(source.name)} ${n}`;
        const copy = duplicatePaletteLayout(source, name);
        this.setLayouts(saved => {
            const layouts = [...saved.layouts];
            layouts.splice(layouts.findIndex(layout => layout.id === layoutId) + 1, 0, copy);
            return {...saved, layouts, active: copy.id};
        });
    }
    renameLayout(layoutId: string, name: string) {
        this.updateLayout(layoutId, layout => ({...layout, name}));
        this.syncing = true;
        try {
            this.dockview?.getPanel(layoutId)?.api.setTitle(name);
        } finally {
            this.syncing = false;
        }
    }
    /** Adds an item at the end of the chosen palette, adding a palette first when there is none. */
    addItem(item: PaletteLayoutItem) {
        const target = this.editable();
        this.updateLayout(target.id, layout => appendLayoutItem(layout, item));
        if (item.kind === 'folder') this.setState(({openFolders}) => ({openFolders: new Set(openFolders).add(item.key)}));
    }

    /* Dockview: one tab per layout. */

    componentDidMount() {
        // Until they are known, or without them, the extensions are in one folder.
        if (this.props.onChange) this.props.extensionCategories?.().then(kinds => this.root.current && this.setState({kinds})).catch(() => {});
        const host = this.tabsHost.current;
        if (!host) return;
        const dockview = createDockview(host, {
            theme: themeLight,
            disableFloatingGroups: true,
            defaultTabComponent: 'layout',
            createTabComponent: () => new LayoutTab((id, x, y) => this.setState({menu: {kind: 'tab', x, y, layoutId: id}}),
                this.text.locked),
            createRightHeaderActionComponent: () => {
                const element = host.ownerDocument.createElement('div');
                element.className = 'tw-bpe-tab-actions';
                const button = host.ownerDocument.createElement('button');
                button.type = 'button';
                button.className = 'tw-bpe-add-tab';
                button.textContent = '＋';
                button.title = this.text.addTab;
                button.setAttribute('aria-label', this.text.addTab);
                button.addEventListener('click', () => this.addLayout());
                element.append(button);
                return {element, init() {}, dispose() {}};
            },
            createComponent: ({id}) => {
                const element = host.ownerDocument.createElement('div');
                element.className = 'tw-bpe-tab-content';
                return {
                    element,
                    init: () => this.setState(({mounts}) => ({mounts: new Map(mounts).set(id, element)})),
                    dispose: () => this.setState(({mounts}) => {
                        const next = new Map(mounts);
                        next.delete(id);
                        return {mounts: next};
                    })
                };
            }
        });
        this.dockview = dockview;
        // Tabs are reordered, never split into other groups.
        const preventSplit = (event: {kind: string; position: string; preventDefault(): void}) => {
            if (event.kind === 'edge' || (event.kind === 'content' && event.position !== 'center')) event.preventDefault();
        };
        const subscriptions = [
            dockview.onWillShowOverlay(preventSplit),
            dockview.onWillDrop(preventSplit),
            dockview.onDidActivePanelChange(event => {
                const id = (event as {panel?: {id: string}})?.panel?.id ?? (event as {id?: string})?.id;
                if (this.syncing || !id || id === this.state.saved.active) return;
                this.setLayouts(saved => ({...saved, active: id}));
            }),
            dockview.onDidRemovePanel(panel => {
                if (this.syncing) return;
                // The default palette comes back if it was closed some other way.
                if (this.layouts.find(layout => layout.id === panel.id)?.builtin) setTimeout(() => this.syncDockview(), 0);
                else this.removeLayout(panel.id);
            }),
            dockview.onDidLayoutChange(() => {
                if (this.syncing) return;
                const order = dockview.groups.flatMap(group => group.panels.map(panel => panel.id));
                const current = this.layouts.map(layout => layout.id);
                if (order.length !== current.length || order.every((id, index) => id === current[index])) return;
                this.setLayouts(saved => ({...saved, layouts: order.map(id => saved.layouts.find(layout => layout.id === id))
                    .filter((layout): layout is PaletteLayout => !!layout)}));
            })
        ];
        this.disposers.push(() => subscriptions.forEach(subscription => subscription.dispose()));
        this.syncDockview();
        const resize = new (host.ownerDocument.defaultView!.ResizeObserver)(() => {
            dockview.layout(host.clientWidth, host.clientHeight);
        });
        resize.observe(host);
        this.disposers.push(() => resize.disconnect());
        const keys = (event: KeyboardEvent) => this.onKeyDown(event);
        host.ownerDocument.addEventListener('keydown', keys, true);
        this.disposers.push(() => host.ownerDocument.removeEventListener('keydown', keys, true));
    }
    componentDidUpdate(previous: BlockPaletteEditorProps) {
        // In a panel the layouts also change elsewhere, such as by choosing another code tab or opening a project.
        if (this.props.onChange && this.props.initial !== previous.initial) {
            const saved = withDefaultLayout(this.props.initial && structuredClone(this.props.initial), this.text.defaultName);
            if (JSON.stringify(saved) !== JSON.stringify(this.state.saved)) {
                this.setState({saved, menu: null, popover: null, drag: null});
                return;
            }
        }
        this.syncDockview();
    }
    componentWillUnmount() {
        clearTimeout(this.hintTimer);
        for (const dispose of this.disposers.splice(0)) dispose();
        this.syncing = true;
        this.dockview?.dispose();
        this.dockview = null;
    }
    /** Makes dockview's tabs follow the layouts: added, removed, renamed and chosen. */
    syncDockview() {
        const dockview = this.dockview;
        if (!dockview) return;
        this.syncing = true;
        try {
            const ids = new Set(this.layouts.map(layout => layout.id));
            for (const panel of [...dockview.panels]) if (!ids.has(panel.id)) panel.api.close();
            for (const layout of this.layouts) {
                const panel = dockview.getPanel(layout.id);
                // Every tab goes into the one group, never a new one beside it.
                const group = dockview.groups[0];
                if (!panel) dockview.addPanel({id: layout.id, component: 'layout', title: layout.name, inactive: true,
                    params: {builtin: Boolean(layout.builtin)}, ...(group && {position: {referenceGroup: group}})});
                else if (panel.title !== layout.name) panel.api.setTitle(layout.name);
            }
            const active = this.state.saved.active && dockview.getPanel(this.state.saved.active);
            if (active && dockview.activePanel !== active) active.api.setActive();
        } finally {
            this.syncing = false;
        }
    }

    onKeyDown(event: KeyboardEvent) {
        if (event.key !== 'Escape') return;
        const {menu, popover, prompt, dial, drag} = this.state;
        if (!menu && !popover && !prompt && !dial && !drag) return;
        event.preventDefault();
        event.stopPropagation();
        if (prompt) this.setState({prompt: null});
        else this.setState({menu: null, popover: null, dial: false, drag: null});
    }

    /* Dragging with a long press. */

    press(event: React.PointerEvent, payload: DragPayload, label: string, color?: string) {
        if (event.button !== 0) return;
        const doc = event.currentTarget.ownerDocument;
        const startX = event.clientX;
        const startY = event.clientY;
        const tile = event.currentTarget as HTMLElement;
        let dragging = false;
        const stop = () => {
            clearTimeout(timer);
            tile.removeAttribute('data-pressed');
            doc.removeEventListener('pointermove', move, true);
            doc.removeEventListener('pointerup', up, true);
            doc.removeEventListener('pointercancel', cancel, true);
        };
        const cancel = () => {
            stop();
            if (dragging) this.setState({drag: null});
        };
        const move = (moveEvent: PointerEvent) => {
            if (!dragging) {
                if (Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) > slop) stop();
                return;
            }
            moveEvent.preventDefault();
            const hint = this.hintAt(doc, moveEvent.clientX, moveEvent.clientY, payload);
            this.setState(({drag}) => drag && {drag: {...drag, x: moveEvent.clientX, y: moveEvent.clientY, hint}});
        };
        const up = (upEvent: PointerEvent) => {
            stop();
            if (!dragging) return;
            upEvent.preventDefault();
            this.suppressClick = true;
            setTimeout(() => { this.suppressClick = false; }, 0);
            const hint = this.hintAt(doc, upEvent.clientX, upEvent.clientY, payload);
            this.setState({drag: null});
            if (hint) this.drop(payload, hint);
        };
        const timer = setTimeout(() => {
            dragging = true;
            tile.removeAttribute('data-pressed');
            this.setState({drag: {payload, x: startX, y: startY, label, color, hint: null}, popover: null, menu: null, dial: false});
        }, longPress);
        tile.setAttribute('data-pressed', '');
        doc.addEventListener('pointermove', move, true);
        doc.addEventListener('pointerup', up, true);
        doc.addEventListener('pointercancel', cancel, true);
    }

    /** Where a drop at the point would land. */
    hintAt(doc: Document, x: number, y: number, payload: DragPayload): DropHint | null {
        const element = doc.elementFromPoint(x, y) as HTMLElement | null;
        const target = element?.closest<HTMLElement>('[data-bpe-drop]');
        if (!target) return null;
        const zone = target.dataset.bpeDrop;
        const rect = target.getBoundingClientRect();
        const horizontalFlow = (x - rect.left) / Math.max(1, rect.width);
        if (zone === 'source-tile') {
            if (payload.kind === 'layout') return {kind: 'trash'};
            if (payload.id === target.dataset.groupId) return null;
            return {kind: 'source', id: target.dataset.groupId!, position: horizontalFlow < 0.5 ? 'before' : 'after'};
        }
        if (zone === 'source') return payload.kind === 'layout' ? {kind: 'trash'} : null;
        if (zone === 'tile') {
            const key = target.dataset.key!;
            if (payload.kind === 'layout' && payload.key === key) return null;
            const isFolder = target.dataset.folder === 'true';
            const vertical = (y - rect.top) / Math.max(1, rect.height);
            if (isFolder && horizontalFlow > 0.25 && horizontalFlow < 0.75 && vertical > 0.15 && vertical < 0.85) {
                return {kind: 'tile', key, position: 'into'};
            }
            return {kind: 'tile', key, position: horizontalFlow < 0.5 ? 'before' : 'after'};
        }
        if (zone === 'area') return {kind: 'area', layoutId: target.dataset.layoutId!, folder: target.dataset.folderKey};
        return null;
    }

    /** The layout whose grid shows the item with the key. */
    layoutOfKey(key: string) {
        return this.layouts.find(layout => pathOfKey(layout, key));
    }
    /** The drop for a hint on a layout's grid. */
    layoutDrop(layout: PaletteLayout, hint: DropHint): PaletteLayoutDrop | null {
        if (hint.kind === 'area') return hint.folder ? {end: true, folder: hint.folder} : {end: true};
        if (hint.kind !== 'tile') return null;
        if (hint.position === 'into') return {into: hint.key};
        if (hint.position === 'before') return {before: hint.key};
        // After an item is before the next one at the same level, or at the end of that level.
        const path = pathOfKey(layout, hint.key);
        if (!path) return {end: true};
        const children = path.children ?? [];
        const folder = children.length ?
            itemAt(layout, {index: path.index, children: children.slice(0, -1)}) as PaletteLayoutFolder : undefined;
        const next = (folder ? folder.items : layout.items)[(children.length ? children.at(-1)! : path.index) + 1];
        return next ? {before: next.key} : folder ? {end: true, folder: folder.key} : {end: true};
    }

    drop(payload: DragPayload, hint: DropHint) {
        if (hint.kind === 'source') {
            if (payload.kind !== 'source') return;
            const ids = this.sourceGroups().map(group => group.id).filter(id => id !== payload.id);
            const index = ids.indexOf(hint.id);
            ids.splice(hint.position === 'before' ? index : index + 1, 0, payload.id);
            this.setLayouts(saved => ({...saved, sourceOrder: ids}));
            return;
        }
        if (hint.kind === 'trash') {
            if (payload.kind === 'layout') this.removeItem(payload.layoutId, payload.key);
            return;
        }
        const layout = hint.kind === 'area' ? this.layouts.find(item => item.id === hint.layoutId) : this.layoutOfKey(hint.key);
        if (!layout) return;
        const drop = this.layoutDrop(layout, hint);
        if (!drop) return;
        if (payload.kind === 'source') {
            const item: PaletteLayoutGroup = {kind: 'group', key: newLayoutKey(), ref: payload.id, mode: 'auto'};
            this.updateLayout(layout.id, current => insertLayoutItem(current, item, drop));
            return;
        }
        if (payload.layoutId === layout.id) {
            this.updateLayout(layout.id, current => moveLayoutItem(current, payload.key, drop));
            if ('into' in drop) this.setState(({openFolders}) => ({openFolders: new Set(openFolders).add(drop.into)}));
        }
    }

    removeItem(layoutId: string, key: string) {
        this.updateLayout(layoutId, layout => {
            const path = pathOfKey(layout, key);
            return path ? removeLayoutItem(layout, path) : layout;
        });
    }
    changeItem(layoutId: string, key: string, change: {label?: string; mode?: PaletteLayoutMode}) {
        this.updateLayout(layoutId, layout => {
            const path = pathOfKey(layout, key);
            return path ? updateLayoutItem(layout, path, change) : layout;
        });
    }
    itemLabel(item: PaletteLayoutItem) {
        if (item.kind === 'separator') return this.text.separator;
        if (item.kind === 'folder') return item.label || this.text.folder;
        return item.label || this.group(item.ref)?.name || item.ref;
    }

    /* The arrangement of the parts. */

    /** The parts stand side by side only where there is room for them. */
    get stacked() {
        return this.direction === 'stack' || Boolean(this.props.narrow);
    }
    get direction() {
        return this.state.direction;
    }
    private arrangement: PaletteEditorArrangement = this.props.arrangement ?? defaultArrangement;
    arrange(change: Partial<Pick<EditorState, 'direction' | 'sizes' | 'view'>>) {
        const direction = change.direction ?? this.state.direction;
        const sizes = change.sizes ?? this.arrangement.sizes[direction];
        const view = change.view ?? this.state.view;
        this.arrangement = {direction, sizes: {...this.arrangement.sizes, [direction]: sizes}, source: view};
        this.setState({direction, sizes, view});
        this.props.onArrangement?.(this.arrangement);
    }
    /** Moves the border between two open parts by a share of the whole. */
    resized(from: readonly [number, number, number], first: number, second: number, delta: number) {
        const pair = from[first] + from[second];
        const least = Math.min(0.08, pair / 2);
        const next = [...from] as [number, number, number];
        next[first] = Math.min(pair - least, Math.max(least, from[first] + delta));
        next[second] = pair - next[first];
        return next;
    }

    /* Splitters. */

    startSplit(event: React.PointerEvent<HTMLElement>, first: number, second: number) {
        if (event.button !== 0) return;
        event.preventDefault();
        const root = this.root.current?.querySelector<HTMLElement>('.tw-bpe-panels');
        if (!root) return;
        const splitter = event.currentTarget;
        const {stacked} = this;
        const at = (pointer: {clientX: number; clientY: number}) => stacked ? pointer.clientY : pointer.clientX;
        const start = at(event);
        const from = this.state.sizes;
        // The shares are of the space of the open parts; a closed one keeps the size of its heading.
        const panes = Array.from(root.children).filter(pane => pane.matches('.tw-bpe-pane:not([data-folded])'));
        const space = panes.reduce((sum, pane) => sum + (stacked ? pane.clientHeight : pane.clientWidth), 0);
        const shares = from.reduce((sum, size, index) => sum + (this.isFolded(index) ? 0 : size), 0);
        const events = new AbortController();
        const {signal} = events;
        splitter.setPointerCapture?.(event.pointerId);
        splitter.addEventListener('pointermove', (move: PointerEvent) => this.setState({
            sizes: this.resized(from, first, second, (at(move) - start) / Math.max(1, space) * shares)
        }), {signal});
        for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
            splitter.addEventListener(type, () => {
                events.abort();
                this.arrange({sizes: this.state.sizes});
            }, {signal});
        }
    }
    isFolded(index: number) {
        const {source, layouts} = this.state.folded;
        return index === 0 ? source : index === 1 && layouts;
    }

    /* What a group is for. */

    describe(group: PaletteSourceGroup): string {
        const known = groupDescriptions[isJapanese(this.props.locale) ? 'ja' : 'en'][group.id];
        if (known) return known;
        const own = this.state.descriptions.get(group.extensionId ?? group.id);
        if (own) return own;
        const nested = this.props.groups.filter(item => item.parent === group.id);
        const blocks = [group, ...nested].flatMap(item => item.blocks);
        return this.text.describe(group.name, blocks.slice(0, 3));
    }
    private hintTimer?: ReturnType<typeof setTimeout>;
    showHint(group: PaletteSourceGroup, tile: HTMLElement, delay: number) {
        clearTimeout(this.hintTimer);
        const {left, bottom} = tile.getBoundingClientRect();
        this.hintTimer = setTimeout(() => this.setState({hint: {id: group.id, x: left, y: bottom + 6}}), delay);
        const id = group.extensionId;
        if (!id || this.state.descriptions.has(id)) return;
        this.props.describeExtension?.(id).then(text => {
            if (text && this.root.current) this.setState(({descriptions}) => ({descriptions: new Map(descriptions).set(id, text)}));
        }).catch(() => {});
    }
    hideHint() {
        clearTimeout(this.hintTimer);
        if (this.state.hint) this.setState({hint: null});
    }
    /** The left edge of something `width` wide that opens at `x`. The page can be wider than a phone's screen. */
    onScreen(x: number, width: number) {
        const screen = this.root.current?.ownerDocument.documentElement.clientWidth || Infinity;
        return Math.max(8, Math.min(x, screen - width - 8));
    }
    renderHint() {
        const {hint, drag, popover} = this.state;
        const group = hint && this.group(hint.id);
        if (!hint || !group || drag || popover) return null;
        const width = 260;
        const left = this.onScreen(hint.x, width);
        return <div className="tw-bpe-hint" role="tooltip" style={{left, top: hint.y, maxWidth: width}}>
            <strong>{group.name}</strong>
            {this.describe(group)}
        </div>;
    }

    /* Rendering. */

    toggle(part: 'source' | 'layouts') {
        const folded = {...this.state.folded, [part]: !this.state.folded[part]};
        this.setState({folded, menu: null, popover: null, dial: false});
    }
    /** The heading of an upper part, which opens and closes it in a panel. */
    heading(part: 'source' | 'layouts', name: string) {
        if (!this.props.onChange) return name;
        const open = !this.state.folded[part];
        return <button type="button" className="tw-bpe-part-toggle" aria-expanded={open} onClick={() => this.toggle(part)}>
            <span aria-hidden="true">{open ? '▼' : '▶'}</span>{name}</button>;
    }

    /** A block group of the source panel. `own` is what the view that it is in adds. */
    renderSourceTile(group: PaletteSourceGroup, usage: ReadonlyMap<string, number>, {onClick, onFocus, ...own}: React.HTMLAttributes<HTMLElement> = {}) {
        const text = this.text;
        const drag = this.state.drag;
        const panel = Boolean(this.props.onChange);
        const {mode, sort} = this.state.view;
        // The groups are put in another order where that order shows.
        const reorders = !panel || mode === 'flat' && sort === 'palette' && !this.state.query;
        const count = usage.get(group.id) ?? 0;
        const hint = drag?.hint?.kind === 'source' && drag.hint.id === group.id ? drag.hint.position : undefined;
        const parent = mode === 'flat' && group.parent && this.group(group.parent);
        return (
            <div key={group.id} role="listitem" className="tw-bpe-tile tw-bpe-source-tile" data-bpe-drop={reorders ? 'source-tile' : undefined}
                data-group-id={group.id} data-drop-hint={hint} tabIndex={0} title={panel ? undefined : group.name}
                aria-description={panel ? this.describe(group) : undefined} {...own}
                onPointerEnter={event => panel && event.pointerType === 'mouse' && this.showHint(group, event.currentTarget, 250)}
                onPointerLeave={() => this.hideHint()}
                onFocus={event => {
                    if (!panel || !event.currentTarget.matches(':focus-visible')) return;
                    // A press chooses it with its click instead, as it may become a drag.
                    onFocus?.(event);
                    if (!onFocus) this.showHint(group, event.currentTarget, 0);
                }}
                onBlur={() => this.hideHint()}
                data-dragging={drag?.payload.kind === 'source' && drag.payload.id === group.id ? 'true' : undefined}
                onPointerDown={event => {
                    this.hideHint();
                    this.press(event, {kind: 'source', id: group.id}, group.name, groupColor(group));
                }}
                onClick={event => {
                    if (this.suppressClick) return;
                    if (onClick) {
                        onClick(event);
                        return;
                    }
                    const rect = event.currentTarget.getBoundingClientRect();
                    this.setState(({popover}) => ({popover: popover?.id === group.id ? null :
                        {id: group.id, x: rect.left, y: rect.bottom + 4}}));
                }}
                onKeyDown={event => {
                    if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        this.addItem({kind: 'group', key: newLayoutKey(), ref: group.id, mode: 'auto'});
                    }
                }}>
                <GroupIcon group={group} size={panel ? 20 : 28} />
                <span className="tw-bpe-tile-label">{group.name}</span>
                {parent && <span className="tw-bpe-tile-caption">{parent.name}</span>}
                {count > 0 && <span className="tw-bpe-badge" title={text.used(count)} aria-label={text.used(count)}>{count}</span>}
            </div>
        );
    }

    renderSource() {
        const text = this.text;
        const usage = layoutUsage(this.view(this.active));
        const drag = this.state.drag;
        const panel = Boolean(this.props.onChange);
        const {view, query, kinds} = this.state;
        const all = this.sourceGroups();
        const tree = panel ? paletteSourceTree(all, kinds, text.kinds) : [];
        const listed = panel ? listSourceGroups(all, tree, {query, sort: view.sort, used: id => usage.get(id) ?? 0, locale: this.props.locale}) : all;
        const manage = this.props.onManageExtensions && (
            <button type="button" className="tw-bpe-manage-extensions" title={text.manageExtensions} aria-label={text.manageExtensions}
                onClick={() => this.props.onManageExtensions!(this.result())}>
                <span aria-hidden="true">⚙️</span>
            </button>
        );
        return (
            <section className="tw-bpe-panel tw-bpe-source" aria-label={text.source} data-bpe-drop="source"
                data-trash={drag?.hint?.kind === 'trash' ? 'true' : undefined}>
                <h3 className="tw-bpe-panel-title">{this.heading('source', text.source)}
                    {this.props.onUndo !== undefined && <button type="button" className="tw-bpe-panel-button tw-bpe-undo" title={text.undo}
                        aria-label={text.undo} disabled={!this.props.onUndo} onClick={this.props.onUndo ?? undefined}>↶</button>}
                    {panel && <span className="tw-bpe-source-tools">
                        <span className="tw-bpe-direction" role="group" aria-label={text.view}>
                            {paletteSourceModes.map(mode => <button key={mode} type="button" title={text.views[mode]} aria-label={text.views[mode]}
                                aria-pressed={view.mode === mode} onClick={() => {
                                    this.setState({popover: null});
                                    this.arrange({view: {...view, mode}});
                                }}>
                                <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor"
                                    strokeWidth="1.4" strokeLinejoin="round"><path d={sourceModeIcons[mode]} /></svg>
                            </button>)}
                        </span>
                        {manage}
                    </span>}</h3>
                {panel && view.mode === 'flat' && <div className="tw-bpe-source-filter">
                    <input type="search" placeholder={text.filter} aria-label={text.filter} value={query}
                        onChange={event => this.setState({query: event.currentTarget.value})} />
                    <select aria-label={text.sort} title={text.sort} value={view.sort}
                        onChange={event => this.arrange({view: {...view, sort: event.currentTarget.value as PaletteSourceSort}})}>
                        {paletteSourceSorts.map(sort => <option key={sort} value={sort}>{text.sorts[sort]}</option>)}
                    </select>
                </div>}
                {panel && view.mode !== 'flat' ? <SourceBrowser mode={view.mode} tree={tree} text={text.browser}
                    tile={(node, own) => this.renderSourceTile(node.group!, usage, own)}
                    describe={(node: PaletteSourceNode) => this.describe(node.group!)} color={node => groupColor(node.group)} /> :
                    <div className="tw-bpe-grid tw-bpe-source-grid" role="list">
                        {listed.map(group => this.renderSourceTile(group, usage))}
                        {!listed.length && query && <p className="tw-bpe-empty">{text.noMatch}</p>}
                    </div>}
                {!panel && manage && <div className="tw-bpe-source-end">{manage}</div>}
            </section>
        );
    }

    renderTile(layout: PaletteLayout, item: PaletteLayoutItem, inFolder: boolean) {
        const text = this.text;
        const drag = this.state.drag;
        const hint = drag?.hint?.kind === 'tile' && drag.hint.key === item.key ? drag.hint.position : undefined;
        const label = this.itemLabel(item);
        const dragging = drag?.payload.kind === 'layout' && drag.payload.key === item.key;
        const common = {
            role: 'listitem',
            tabIndex: 0,
            'data-bpe-drop': 'tile',
            'data-key': item.key,
            'data-kind': item.kind,
            'data-drop-hint': hint,
            'data-dragging': dragging ? 'true' : undefined,
            'data-mode': item.kind === 'separator' ? undefined : item.mode,
            title: label,
            onContextMenu: (event: React.MouseEvent) => {
                event.preventDefault();
                this.setState({menu: {kind: 'item', x: event.clientX, y: event.clientY, layoutId: layout.id, key: item.key}, popover: null});
            }
        };
        const modeMark = (mode: PaletteLayoutMode) => (
            <span className="tw-bpe-mode" title={mode === 'open' ? text.alwaysOpen : text.autoOpen}
                aria-label={mode === 'open' ? text.alwaysOpen : text.autoOpen}>{mode === 'open' ? '◧' : '▾'}</span>
        );
        if (item.kind === 'separator') {
            return (
                <div key={item.key} {...common} className="tw-bpe-tile tw-bpe-separator-tile"
                    onPointerDown={event => this.press(event, {kind: 'layout', layoutId: layout.id, key: item.key}, label)}>
                    <span className="tw-bpe-icon tw-bpe-icon-separator" aria-hidden="true"><span /></span>
                    <span className="tw-bpe-tile-label">{label}</span>
                </div>
            );
        }
        if (item.kind === 'folder') {
            const open = this.state.openFolders.has(item.key);
            return (
                <div key={item.key} {...common} data-folder="true" aria-expanded={open}
                    className="tw-bpe-tile tw-bpe-folder-tile"
                    onPointerDown={event => this.press(event, {kind: 'layout', layoutId: layout.id, key: item.key}, label)}
                    onClick={() => {
                        if (this.suppressClick) return;
                        this.setState(({openFolders}) => {
                            const next = new Set(openFolders);
                            if (next.has(item.key)) next.delete(item.key);
                            else next.add(item.key);
                            return {openFolders: next};
                        });
                    }}>
                    <FolderIcon folder={item} groupOf={ref => this.group(ref)} />
                    <span className="tw-bpe-tile-label">{label}</span>
                    {modeMark(item.mode)}
                    {item.items.length > 0 && <span className="tw-bpe-badge tw-bpe-badge-muted">{item.items.length}</span>}
                </div>
            );
        }
        const group = this.group(item.ref);
        return (
            <div key={item.key} {...common} className="tw-bpe-tile tw-bpe-layout-tile" data-missing={group ? undefined : 'true'}
                data-in-folder={inFolder ? 'true' : undefined}
                onPointerDown={event => this.press(event, {kind: 'layout', layoutId: layout.id, key: item.key}, label, groupColor(group))}>
                <GroupIcon group={group} />
                <span className="tw-bpe-tile-label">{label}</span>
                {!group && <span className="tw-bpe-tile-caption">{text.missing}</span>}
                {item.label && group && <span className="tw-bpe-tile-caption">{group.name}</span>}
                {modeMark(item.mode)}
            </div>
        );
    }

    renderLayoutGrid(layout: PaletteLayout) {
        const text = this.text;
        if (layout.builtin) {
            // The default palette follows the first panel and is not edited; its copies are.
            return (
                <div className="tw-bpe-layout" data-layout-id={layout.id} data-builtin-layout="">
                    <p className="tw-bpe-layout-note">{this.props.onChange ? text.defaultNoteShort : text.defaultNote}</p>
                    <div className="tw-bpe-grid" role="list" aria-label={layout.name}>
                        {this.view(layout)!.items.map(item => {
                            const group = item.kind === 'group' ? this.group(item.ref) : undefined;
                            return (
                                <div key={item.key} role="listitem" className="tw-bpe-tile tw-bpe-layout-tile" data-key={item.key}
                                    data-readonly="" title={group?.name}>
                                    <GroupIcon group={group} />
                                    <span className="tw-bpe-locked" title={text.locked}><LockIcon size={11} /></span>
                                    <span className="tw-bpe-tile-label">{group?.name}</span>
                                </div>
                            );
                        })}
                    </div>
                </div>
            );
        }
        const drag = this.state.drag;
        const areaHint = (folder?: string) => drag?.hint?.kind === 'area' && drag.hint.layoutId === layout.id &&
            drag.hint.folder === folder ? 'true' : undefined;
        // Each open folder shows what is in it right after its tile, a folder in it opening there in turn.
        const tilesOf = (items: readonly PaletteLayoutItem[], inFolder: boolean): React.ReactNode[] => items.flatMap(item => {
            const tile = this.renderTile(layout, item, inFolder);
            if (item.kind !== 'folder' || !this.state.openFolders.has(item.key)) return [tile];
            return [tile,
                <div key={`${item.key}-open`} className="tw-bpe-folder-open" data-bpe-drop="area" data-layout-id={layout.id}
                    data-folder-key={item.key} data-drop-target={areaHint(item.key)} data-mode={item.mode}>
                    <div className="tw-bpe-folder-open-title">{this.itemLabel(item)}</div>
                    <div className="tw-bpe-grid" role="list">
                        {tilesOf(item.items, true)}
                        {!item.items.length && <div className="tw-bpe-empty">{text.emptyFolder}</div>}
                    </div>
                </div>];
        });
        const tiles = tilesOf(layout.items, false);
        return (
            <div className="tw-bpe-layout" data-bpe-drop="area" data-layout-id={layout.id} data-drop-target={areaHint(undefined)}>
                <div className="tw-bpe-grid" role="list" aria-label={layout.name}>{tiles}</div>
                {!layout.items.length && (
                    <div className="tw-bpe-empty">{this.props.horizontal ? text.emptyLayout : text.emptyLayoutVertical}</div>
                )}
            </div>
        );
    }

    renderLayouts() {
        const text = this.text;
        const {dial} = this.state;
        const sep = this.props.horizontal ? '│' : '―';
        return (
            <section className="tw-bpe-panel tw-bpe-layouts" aria-label={text.layouts}>
                <div className="tw-bpe-tabs" ref={this.tabsHost} />
                {!this.layouts.length && (
                    <div className="tw-bpe-no-layouts">
                        <div className="tw-bpe-tabs-placeholder">
                            <button type="button" className="tw-bpe-add-tab" aria-label={text.addTab} title={text.addTab}
                                onClick={() => this.addLayout()}>＋</button>
                        </div>
                        <div className="tw-bpe-empty">{text.noLayouts}</div>
                    </div>
                )}
                {[...this.state.mounts].map(([id, element]) => {
                    const layout = this.layouts.find(item => item.id === id);
                    return layout ? ReactDOM.createPortal(this.renderLayoutGrid(layout), element, id) : null;
                })}
                {!this.active?.builtin && <div className="tw-bpe-dial" data-open={dial ? 'true' : undefined}>
                    {dial && (
                        <div className="tw-bpe-dial-actions" role="menu">
                            <button type="button" role="menuitem" data-action="separator" onClick={() => {
                                this.setState({dial: false});
                                this.addItem({kind: 'separator', key: newLayoutKey()});
                            }}><span aria-hidden="true">{sep}</span>{text.separator}</button>
                            <button type="button" role="menuitem" data-action="open-folder" onClick={() => {
                                this.setState({dial: false});
                                this.addItem({kind: 'folder', key: newLayoutKey(), label: text.folder, mode: 'open', items: []});
                            }}><span aria-hidden="true">📂</span>{text.openFolder}</button>
                            <button type="button" role="menuitem" data-action="auto-folder" onClick={() => {
                                this.setState({dial: false});
                                this.addItem({kind: 'folder', key: newLayoutKey(), label: text.folder, mode: 'auto', items: []});
                            }}><span aria-hidden="true">📁</span>{text.autoFolder}</button>
                        </div>
                    )}
                    <button type="button" className="tw-bpe-dial-button" aria-label={text.add} title={text.add}
                        aria-expanded={dial} onClick={() => this.setState({dial: !dial, menu: null})}>＋</button>
                </div>}
            </section>
        );
    }

    renderPreview() {
        const text = this.text;
        const layout = this.view(this.active);
        const panel = Boolean(this.props.onChange);
        return (
            <section className="tw-bpe-panel tw-bpe-preview" aria-label={text.preview}>
                <h3 className="tw-bpe-panel-title">{text.preview}{layout && !panel ? ` — ${layout.name}` : ''}
                    {panel && <select aria-label={text.layouts} value={layout?.id} onChange={event => {
                        const {value} = event.currentTarget;
                        this.setLayouts(saved => ({...saved, active: value}));
                    }}>{this.layouts.map(({id, name}) => <option key={id} value={id}>{name}</option>)}</select>}
                    {panel ? <><span className="tw-bpe-direction" role="group">
                        {(['stack', 'columns'] as const).map(direction => <button key={direction} type="button"
                            title={text[direction]} aria-label={text[direction]} aria-pressed={this.direction === direction}
                            onClick={() => this.arrange({direction})}>
                            <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor"
                                strokeWidth="1.4"><path d={direction === 'stack' ? 'M2 2.5h12v11H2zM2 6h12M2 9.7h12' :
                                    'M2 2.5h12v11H2zM6 2.5v11M10 2.5v11'} /></svg>
                        </button>)}
                    </span>
                    <button type="button" role="switch" className="tw-bpe-edit" title={text.edit} aria-label={text.edit}
                        aria-checked={this.props.editing !== false}
                        onClick={() => this.props.onEditing?.(this.props.editing === false)}>
                        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor"
                            strokeWidth="1.4" strokeLinejoin="round"><path d="M2.5 13.5l.8-3.4 7.6-7.6 2.6 2.6-7.6 7.6zM9.3 4.1l2.6 2.6" /></svg>
                    </button></> : <span className="tw-bpe-panel-note">{text.savedAs}</span>}
                </h3>
                {this.props.renderResult ? <div className="tw-bpe-result">{this.props.renderResult((id, size) => {
                    const find = (items: readonly PaletteLayoutItem[]): string | undefined => {
                        for (const item of items) {
                            if ('ref' in item && item.ref === id) return item.key;
                            const inner = 'items' in item ? find(item.items) : undefined;
                            if (inner) return inner;
                        }
                        return undefined;
                    };
                    const key = layout && find(layout.items);
                    if (key) this.updateLayout(layout.id, current => setLayoutWindow(current, key, size));
                }, this.direction)}</div> :
                <div className="tw-bpe-preview-canvas">
                    <PalettePreview layout={layout} groups={this.props.groups} horizontal={this.props.horizontal}
                        text={text} label={item => this.itemLabel(item)}
                        onWindow={(key, change) => layout && this.updateLayout(layout.id, current => setLayoutWindow(current, key, change))}
                        onMode={layout && !layout.builtin ? (key, mode) => this.changeItem(layout.id, key, {mode}) : undefined} />
                </div>}
            </section>
        );
    }

    renderPopover() {
        const {popover} = this.state;
        const group = popover && this.group(popover.id);
        if (!popover || !group) return null;
        const text = this.text;
        const nested = this.props.groups.filter(item => item.parent === group.id);
        return (
            <div className="tw-bpe-popover" role="dialog" aria-label={group.name}
                style={{left: this.onScreen(popover.x, 300), top: popover.y}}>
                <div className="tw-bpe-popover-header">
                    <GroupIcon group={group} size={22} />
                    <strong>{group.name}</strong>
                    <button type="button" className="tw-bpe-close" aria-label={text.close} title={text.close}
                        ref={appendCloseIcon} onClick={() => this.setState({popover: null})} />
                </div>
                {this.props.onChange && <p className="tw-bpe-popover-description">{this.describe(group)}</p>}
                {group.extensionName && <p className="tw-bpe-popover-meta">{text.extension}: {group.extensionName}</p>}
                {nested.length > 0 && (
                    <>
                        <h4>{text.nested}</h4>
                        <ul className="tw-bpe-popover-nested">
                            {nested.map(item => <li key={item.id}><GroupIcon group={item} size={14} />{item.name}</li>)}
                        </ul>
                    </>
                )}
                <h4>{text.blocks} ({group.blocks.length})</h4>
                <ul className="tw-bpe-popover-blocks">
                    {group.blocks.map((block, index) => (
                        <li key={index} style={{borderLeftColor: groupColor(group)}}>{block}</li>
                    ))}
                </ul>
            </div>
        );
    }

    renderMenu() {
        const {menu} = this.state;
        if (!menu) return null;
        const text = this.text;
        const close = () => this.setState({menu: null});
        if (menu.kind === 'tab') {
            const layout = this.layouts.find(item => item.id === menu.layoutId);
            if (!layout) return null;
            return (
                <div className="tw-bpe-menu" role="menu" style={{left: menu.x, top: menu.y}}>
                    <button type="button" role="menuitem" onClick={() => {
                        close();
                        this.setState({prompt: {title: text.editTabLabel, value: layout.name,
                            submit: value => value.trim() && this.renameLayout(layout.id, value.trim())}});
                    }}>{text.editTabLabel}</button>
                    <button type="button" role="menuitem" onClick={() => {
                        close();
                        this.duplicateLayout(layout.id);
                    }}>{text.duplicate}</button>
                    {!layout.builtin && (
                        <button type="button" role="menuitem" onClick={() => {
                            close();
                            this.removeLayout(layout.id);
                        }}>{text.remove}</button>
                    )}
                </div>
            );
        }
        const layout = this.layouts.find(item => item.id === menu.layoutId);
        const path = layout && pathOfKey(layout, menu.key);
        const item = path && itemAt(layout, path);
        if (!item) return null;
        return (
            <div className="tw-bpe-menu" role="menu" style={{left: menu.x, top: menu.y}}>
                {item.kind !== 'separator' && (
                    <>
                        <button type="button" role="menuitem" onClick={() => {
                            close();
                            const value = item.kind === 'folder' ? item.label : item.label ?? this.group(item.ref)?.name ?? '';
                            this.setState({prompt: {title: text.editLabel.replace(/…$/, ''), value,
                                submit: next => this.changeItem(layout.id, item.key, {label: next})}});
                        }}>{text.editLabel}</button>
                        <div className="tw-bpe-submenu-host" onMouseEnter={() => this.setState({menu: {...menu, submenu: true}})}
                            onMouseLeave={() => this.setState({menu: {...menu, submenu: false}})}>
                            <button type="button" role="menuitem" aria-haspopup="menu" aria-expanded={!!menu.submenu}
                                onClick={() => this.setState({menu: {...menu, submenu: !menu.submenu}})}>{text.display}<span aria-hidden="true">▸</span></button>
                            {menu.submenu && (
                                <div className="tw-bpe-menu tw-bpe-submenu" role="menu">
                                    {(['open', 'auto'] as const).map(mode => (
                                        <button key={mode} type="button" role="menuitemradio" aria-checked={item.mode === mode}
                                            onClick={() => {
                                                close();
                                                this.changeItem(layout.id, item.key, {mode});
                                            }}>
                                            <span className="tw-bpe-check" aria-hidden="true">{item.mode === mode ? '✓' : ''}</span>
                                            {mode === 'open' ? text.alwaysOpen : text.autoOpen}
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>
                    </>
                )}
                <button type="button" role="menuitem" onClick={() => {
                    close();
                    this.removeItem(layout.id, item.key);
                }}>{text.remove}</button>
            </div>
        );
    }

    renderPrompt() {
        const {prompt} = this.state;
        if (!prompt) return null;
        const text = this.text;
        const submit = () => {
            prompt.submit(prompt.value);
            this.setState({prompt: null});
        };
        return (
            <PlusDialogFrame title={prompt.title} closeLabel={text.close} size="small" className="tw-bpe-prompt"
                onRequestClose={() => this.setState({prompt: null})}>
                <form onSubmit={event => {
                    event.preventDefault();
                    submit();
                }}>
                    <input type="text" aria-label={text.label} value={prompt.value} autoFocus
                        onFocus={event => event.currentTarget.select()}
                        onChange={event => {
                            const value = event.currentTarget.value;
                            this.setState(state => state.prompt && {prompt: {...state.prompt, value}});
                        }} />
                    <PlusDialogActions>
                        <button type="button" data-dialog-action="cancel" onClick={() => this.setState({prompt: null})}>{text.cancel}</button>
                        <button type="submit" data-dialog-action="confirm">{text.ok}</button>
                    </PlusDialogActions>
                </form>
            </PlusDialogFrame>
        );
    }

    render() {
        const text = this.text;
        const {onCancel, onApply, onChange} = this.props;
        const {sizes, drag, folded} = this.state;
        const {stacked} = this;
        // The border after an open part moves between it and the next open one, past a closed part.
        const using = onChange && this.props.editing === false;
        const splitter = (first: 0 | 1) => {
            if (this.isFolded(first)) return null;
            const second = first === 0 && !this.isFolded(1) ? 1 : 2;
            return <div className="tw-bpe-splitter" role="separator" tabIndex={0} title={text.resizeParts} aria-label={text.resizeParts}
                aria-orientation={stacked ? 'horizontal' : 'vertical'}
                onPointerDown={event => this.startSplit(event, first, second)}
                onKeyDown={event => {
                    const step = {[stacked ? 'ArrowUp' : 'ArrowLeft']: -0.03, [stacked ? 'ArrowDown' : 'ArrowRight']: 0.03}[event.key];
                    if (!step) return;
                    event.preventDefault();
                    this.arrange({sizes: this.resized(sizes, first, second, step)});
                }} />;
        };
        // A tab of the workspace is the origin of what is fixed inside it, so a panel draws these in the page itself.
        const layer = <>
            {this.renderPopover()}
            {this.renderHint()}
            {this.renderMenu()}
            {this.renderPrompt()}
            {drag && (
                <div className="tw-bpe-ghost" style={{left: drag.x, top: drag.y}} aria-hidden="true">
                    <span className="tw-bpe-icon" style={{background: drag.color ?? '#9aa3b5', borderColor: drag.color ?? '#9aa3b5'}} />
                    <span>{drag.label}</span>
                </div>
            )}
        </>;
        return (
            <div className="tw-bpe" ref={this.root} data-panel={onChange ? '' : undefined} data-orientation={stacked ? 'horizontal' : 'vertical'}
                data-dragging={drag ? 'true' : undefined}
                onPointerDown={event => {
                    const target = event.target as HTMLElement;
                    if (this.state.menu && !target.closest('.tw-bpe-menu')) this.setState({menu: null});
                    if (this.state.popover && !target.closest('.tw-bpe-popover, .tw-bpe-source-tile')) this.setState({popover: null});
                    if (this.state.dial && !target.closest('.tw-bpe-dial')) this.setState({dial: false});
                }}>
                <div className="tw-bpe-panels">
                    <div className="tw-bpe-pane" hidden={using} data-folded={folded.source || undefined}
                        style={{flex: folded.source ? 'none' : `${sizes[0] * 100} 1 0`}}>{this.renderSource()}</div>
                    {!using && splitter(0)}
                    <div className="tw-bpe-pane" hidden={using} data-folded={folded.layouts || undefined}
                        style={{flex: folded.layouts ? 'none' : `${sizes[1] * 100} 1 0`}}>
                        {onChange && <h3 className="tw-bpe-panel-title">{this.heading('layouts', text.chosen)}</h3>}
                        {this.renderLayouts()}</div>
                    {!using && splitter(1)}
                    <div className="tw-bpe-pane" style={{flex: `${sizes[2] * 100} 1 0`}}>{this.renderPreview()}</div>
                </div>
                {!onChange && <PlusDialogActions>
                    <button type="button" data-dialog-action="cancel" onClick={onCancel}>{text.cancel}</button>
                    <button type="button" data-dialog-action="confirm" onClick={() => onApply?.(this.result())}>{text.apply}</button>
                </PlusDialogActions>}
                {onChange && this.root.current ? ReactDOM.createPortal(<div className="tw-bpe tw-bpe-layer">{layer}</div>,
                    this.root.current.ownerDocument.body) : layer}
            </div>
        );
    }
}

/** The 📌 of an item: pressed while it is always open; pressing it switches between always open and opening by itself. */
function PinButton({pinned, text, onPin}: {pinned: boolean; text: Text; onPin(): void}) {
    return <button type="button" className="tw-bpe-window-pin" aria-pressed={pinned} title={pinned ? text.unpin : text.pin}
        aria-label={pinned ? text.unpin : text.pin} onClick={event => {
            event.stopPropagation();
            onPin();
        }}>📌</button>;
}

/**
 * A drop-down window of the preview: what a group or folder opens. Its 📌 is the item's display, pinned while always
 * open, and dragging its bottom-right corner resizes it; the size is kept in the layout.
 */
function PreviewWindow({className, state, pinned, onPin, text, onChange, children}: {
    className: string;
    state?: PaletteWindowState;
    pinned: boolean;
    onPin?(): void;
    text: Text;
    onChange?(change: Partial<Record<keyof PaletteWindowState, unknown>>): void;
    children: React.ReactNode;
}) {
    const [live, setLive] = React.useState<{width: number; height: number} | null>(null);
    const ref = React.useRef<HTMLSpanElement>(null);
    const width = live?.width ?? state?.width;
    const height = live?.height ?? state?.height;
    const popup = className.split(' ').includes('tw-bpe-preview-popup');
    // A drop-down window opening past the preview's right edge moves left until it fits, so its 📌 and its corner stay
    // in reach. It stays put while it is being resized, so the corner stays under the pointer.
    React.useLayoutEffect(() => {
        const node = ref.current;
        const canvas = node?.closest<HTMLElement>('.tw-bpe-preview-canvas');
        if (!node || !canvas || !popup || live) return;
        const fit = () => {
            node.style.removeProperty('translate');
            const area = canvas.getBoundingClientRect();
            const box = node.getBoundingClientRect();
            const start = area.left + canvas.clientLeft;
            const over = box.right - (start + canvas.clientWidth);
            const shift = over > 0 ? Math.min(over, Math.max(0, box.left - start)) : 0;
            if (shift > 0) node.style.translate = `${-Math.ceil(shift)}px 0`;
        };
        fit();
        const Observer = node.ownerDocument.defaultView?.ResizeObserver;
        if (!Observer) return;
        const observer = new Observer(fit);
        observer.observe(canvas);
        return () => observer.disconnect();
    });
    const clamp = (value: number) => Math.round(Math.min(paletteWindowSize.max, Math.max(paletteWindowSize.min, value)));
    const startResize = (event: React.PointerEvent<HTMLSpanElement>) => {
        const box = ref.current?.getBoundingClientRect();
        if (!box || event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        const handle = event.currentTarget;
        const {clientX, clientY, pointerId} = event;
        let size = {width: clamp(box.width), height: clamp(box.height)};
        handle.setPointerCapture?.(pointerId);
        const move = (next: PointerEvent) => {
            size = {width: clamp(box.width + next.clientX - clientX), height: clamp(box.height + next.clientY - clientY)};
            setLive(size);
        };
        const end = () => {
            handle.removeEventListener('pointermove', move);
            handle.removeEventListener('pointerup', end);
            handle.removeEventListener('pointercancel', end);
            setLive(null);
            onChange?.(size);
        };
        handle.addEventListener('pointermove', move);
        handle.addEventListener('pointerup', end);
        handle.addEventListener('pointercancel', end);
    };
    return <span ref={ref} className={`tw-bpe-preview-window ${className}`} role="group" data-pinned={pinned || undefined}
        data-sized={width !== undefined || undefined} style={{width, height}}>
        {onPin && <PinButton pinned={pinned} text={text} onPin={onPin} />}
        <span className="tw-bpe-window-body">{children}</span>
        <span className="tw-bpe-window-resize" aria-label={text.resizeWindow} title={text.resizeWindow}
            onPointerDown={startResize} onClick={event => event.stopPropagation()} />
    </span>;
}

/**
 * The palette a layout makes, drawn like the block palette: a row (or column) of group icons, always-open groups and
 * folders with their members beside them, separators, and the drop-down windows that open from the other groups and
 * folders. A window's 📌 makes its item always open, as the grid's “Display” menu does, and its corner resizes it.
 * The palette's frame can be resized to see how it wraps.
 */
export function PalettePreview({layout, groups, horizontal, text, label, onWindow, onMode}: {
    layout?: PaletteLayout;
    groups: readonly PaletteSourceGroup[];
    horizontal: boolean;
    text: Text;
    label(item: PaletteLayoutItem): string;
    onWindow?(key: string, change: Partial<Record<keyof PaletteWindowState, unknown>>): void;
    /** Sets an item's display; without it, as for the default palette, the 📌 is not offered. */
    onMode?(key: string, mode: PaletteLayoutMode): void;
}) {
    // The windows opened by a click, outermost first: a folder's, then a group's inside it.
    const [opened, setOpened] = React.useState<string[]>([]);
    if (!layout || !layout.items.some(item => item.kind !== 'separator')) {
        return <div className="tw-bpe-preview-palette" data-orientation={horizontal ? 'horizontal' : 'vertical'}
            data-empty="true" title={text.resize}><div className="tw-bpe-empty">{text.emptyPreview}</div></div>;
    }
    const byId = (id: string) => groups.find(group => group.id === id);
    // Drawn as the palette draws it: what it leaves out is shown faded, with the reason.
    const {omitted, nested: nestedOf} = resolvePaletteLayout(layout, groups);
    const faded = (key: string) => {
        const reason = omitted.get(key);
        return reason ? {'data-omitted': reason, title: text.omitted[reason]} : {};
    };
    const entry = (group: PaletteSourceGroup | undefined, name: string, key: string, extra?: React.ReactNode, own = {}) => (
        <span key={key} className="tw-bpe-preview-item" title={name} {...own}>
            <GroupIcon group={group} size={20} />
            <span className="tw-bpe-preview-name">{name}</span>
            {extra}
        </span>
    );
    /** Opens or closes a window; opening one closes the others at its depth and inside them. */
    const toggle = (key: string, depth: number) => setOpened(current =>
        current[depth] === key ? current.slice(0, depth) : [...current.slice(0, depth), key]);
    const pin = (item: PaletteLayoutGroup | PaletteLayoutFolder) => onMode && (() => {
        if (item.mode === 'open') setOpened(current => current.filter(key => key !== item.key));
        onMode(item.key, item.mode === 'open' ? 'auto' : 'open');
    });
    const windowNode = (item: PaletteLayoutGroup | PaletteLayoutFolder, className: string, content: React.ReactNode) => (
        <PreviewWindow key={`${item.key}-window`} className={className} state={layout.windows?.[item.key]}
            pinned={item.mode === 'open'} onPin={pin(item)} text={text}
            onChange={onWindow && (change => onWindow(item.key, change))}>{content}</PreviewWindow>
    );
    const blockList = (group: PaletteSourceGroup | undefined) => (group?.blocks ?? []).map((block, index) => (
        <span key={index} className="tw-bpe-preview-block" style={{background: groupColor(group)}}>{block}</span>
    ));
    /** An icon that opens a drop-down window, open while chosen or while the item is always open. */
    const dropdown = (item: PaletteLayoutGroup | PaletteLayoutFolder, depth: number, button: React.ReactNode,
        content: React.ReactNode, className = 'tw-bpe-preview-popup') => {
        const open = opened.includes(item.key) || item.mode === 'open';
        return <span key={item.key} className="tw-bpe-preview-auto" data-key={item.key}>
            <button type="button" className="tw-bpe-preview-button" aria-expanded={open}
                onClick={() => item.mode !== 'open' && toggle(item.key, depth)}>{button}</button>
            {open && windowNode(item, className, content)}
        </span>;
    };
    /** An always-open group or folder with its members beside it, as the palette draws it, and its 📌 to fold it. */
    const inPlace = (item: PaletteLayoutGroup | PaletteLayoutFolder, kind: string, content: React.ReactNode) => {
        const onPin = pin(item);
        return <span key={item.key} className="tw-bpe-preview-open" data-kind={kind} data-key={item.key} data-pinned="true">
            {content}{onPin && <PinButton pinned text={text} onPin={onPin} />}
        </span>;
    };
    /** A group in the palette, or at `depth` 1 in an auto-opening folder's window. */
    const groupNode = (item: PaletteLayoutGroup, depth = 0) => {
        const group = byId(item.ref);
        const name = label(item);
        const nested = omitted.has(item.key) ? [] : nestedOf(item.ref).map(byId);
        if (!nested.length) {
            if (omitted.has(item.key)) return entry(group, name, item.key, undefined, faded(item.key));
            // A group kept open in a horizontal palette, or in a folder's window, has its own block list under its
            // icon, which takes its width.
            if (item.mode === 'open' && (horizontal || depth > 0)) {
                return <span key={item.key} className="tw-bpe-preview-kept" data-key={item.key}>
                    {entry(group, name, 'self')}
                    {windowNode(item, 'tw-bpe-preview-kept-blocks', blockList(group))}
                </span>;
            }
            return dropdown(item, depth, entry(group, name, 'self', <span className="tw-bpe-mode">▾</span>), blockList(group),
                'tw-bpe-preview-popup tw-bpe-preview-blocks');
        }
        const members = nested.map(member => entry(member, member.name, `${item.key}-${member.id}`));
        if (item.mode === 'open') return inPlace(item, 'group', <>{entry(group, name, 'self')}{members}</>);
        return dropdown(item, depth, entry(group, name, 'self', <span className="tw-bpe-mode">▸</span>), members);
    };
    /**
     * A folder at `depth` (0 in the palette, 1 in a folder's window, and so on). An always-open folder shows its
     * members beside it, at its own depth; another opens them in a window, one deeper.
     */
    const folderNode = (item: PaletteLayoutFolder, depth = 0): React.ReactNode => {
        const inner = item.mode === 'open' ? depth : depth + 1;
        const members = item.items.map(member => memberNode(member, inner));
        if (omitted.has(item.key)) {
            return <span key={item.key} className="tw-bpe-preview-item" {...faded(item.key)}>
                <FolderIcon folder={item} groupOf={byId} size={20} />
                <span className="tw-bpe-preview-name">{label(item)}</span>
            </span>;
        }
        if (item.mode === 'open') {
            return inPlace(item, 'folder', <><span className="tw-bpe-preview-folder-label"><FolderIcon folder={item} groupOf={byId} size={20} />{label(item)}</span>{members}</>);
        }
        return dropdown(item, depth, <span className="tw-bpe-preview-item"><FolderIcon folder={item} groupOf={byId} size={20} />
            <span className="tw-bpe-preview-name">{label(item)}</span><span className="tw-bpe-mode">▸</span></span>, members);
    };
    const memberNode = (member: PaletteLayoutMember, depth: number) =>
        member.kind === 'folder' ? folderNode(member, depth) : groupNode(member, depth);
    const nodes = layout.items.map(item => {
        if (item.kind === 'separator') {
            return <span key={item.key} className="tw-bpe-preview-separator" role="separator" {...faded(item.key)} />;
        }
        return memberNode(item, 0);
    });
    return <div className="tw-bpe-preview-palette" data-orientation={horizontal ? 'horizontal' : 'vertical'} title={text.resize}>
        {nodes}
    </div>;
}

/** Draws the common × into a close button that React renders empty. */
const appendCloseIcon = (button: HTMLButtonElement | null) => {
    if (button && !button.firstChild) button.append(closeIcon(button.ownerDocument));
};

const SVG = 'http://www.w3.org/2000/svg';

/** The maximize button's square, or two overlapping squares when it restores. */
const maximizeIcon = (document: Document, maximized: boolean) => {
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('d', maximized ? 'M5.5 3.5h7v7M3.5 5.5h7v7h-7z' : 'M3.5 3.5h9v9h-9z');
    svg.append(path);
    return svg;
};

/**
 * Opens the editor in the common dialog frame in `document`. Returns the function that closes it.
 * The maximize button sits in the frame's header, left of the ×, and switches the frame between its large and full sizes.
 */
export function openBlockPaletteEditor(document: Document, props: BlockPaletteEditorProps): () => void {
    const text = isJapanese(props.locale) ? messages.ja : messages.en;
    let open = true;
    const close = () => {
        if (!open) return;
        open = false;
        ReactDOM.unmountComponentAtNode(frame.body);
        frame.close();
        frame.dialog.remove();
    };
    const frame = createPlusDialog(document, {
        title: text.title, closeLabel: text.close, size: 'large', className: 'tw-block-palette-editor-dialog',
        onRequestClose: () => {
            close();
            props.onCancel?.();
        }
    });
    const maximize = document.createElement('button');
    maximize.type = 'button';
    maximize.className = 'tw-bpe-maximize';
    const showMaximized = (maximized: boolean) => {
        frame.dialog.dataset.size = maximized ? 'full' : 'large';
        const label = maximized ? text.restore : text.maximize;
        maximize.title = label;
        maximize.setAttribute('aria-label', label);
        maximize.setAttribute('aria-pressed', String(maximized));
        maximize.replaceChildren(maximizeIcon(document, maximized));
    };
    showMaximized(false);
    maximize.addEventListener('click', () => showMaximized(frame.dialog.dataset.size !== 'full'));
    frame.dialog.querySelector('.tw-plus-dialog__close')!.before(maximize);
    frame.showModal();
    ReactDOM.render(React.createElement(BlockPaletteEditor, {
        ...props,
        onApply: saved => {
            close();
            props.onApply?.(saved);
        },
        onCancel: () => {
            close();
            props.onCancel?.();
        },
        onManageExtensions: props.onManageExtensions && (saved => {
            close();
            props.onManageExtensions!(saved);
        })
    }), frame.body);
    return close;
}
