# TurboWarp Plus Editor Code Views

[English](README.md)

TurboWarp Plus Editor のコードの画面。1つの作品と1つの取り消し履歴を共有するタブと窓のコード、別窓に切り離したブロックパレット、スクリプトの整列とスクリプト表示、関数の編集、拡張が自分で描くブロックの入力欄の編集を持つ。どの関数も VM・Blockly のワークスペース・`ScratchBlocks` をホストから受け取り、GUI のモジュールを import しない。

## 選択したスクリプトの表示

関数・ハットなどを選んで開くと、そのスクリプトの描画範囲に合わせて倍率を調整し、先頭ブロックの左上をコードパネルの左上から右・下へ24px空けた位置に合わせる。自動ズームは50〜125%に制限し、ワークスペース固有の制限が厳しければそちらに従う。短いスクリプトや下限倍率でも同じ位置から表示し、後続の幅広いブロックの形には左右されない。通常の編集・手動ズームでは再フィットしない。

ホストが独立したワークスペースを表示する場合は、ルートまたは `./sprite-code-windows` の `fitScriptInWorkspace(workspace, scriptId, ScratchBlocks)` を使える。表示領域やブロックがまだない場合は `false` を返すので、レイアウト後に再試行する。

Z／N配置のミニマップは、表示中のスクリプトの並びとスクロール範囲を示す。スクリプトをクリックすると内容の編集画面を開き、閉じた後もZ／N配置を保つ。編集画面では先頭ブロックを固定し、作品に保存する自由配置の座標を動かさない。スクリプト間の余白は64単位以上、画面上で48px以上を確保する。背景の右クリックメニューで「すべて折りたたむ」「折りたたみをすべて解除」を利用できる。

Z／N配置内の矢印は、スクリプト群の右外側へ96px以上張り出し、経路を分けて上下に曲がる。左縁の▼／▶ボタンは各スクリプトの上端に並び、クリックやEnter／Spaceで個別に折りたたみを切り替えられる。横スクロール中も左縁に残り、縦スクロールとズームにはスクリプトと一緒に追従する。

これらの変更の切り戻しは、本変更を revert して再ビルドする。ホストのパッケージ固定を以前の版へ戻す場合は、機能移管で追加された API との互換性も確認する。自由配置へ切り替えるだけでも元の配置を表示できる。折りたたみは既存の作品内フラグを使用するため、「折りたたみをすべて解除」で解除できる。

## 複数のスクリプトの選択

自由配置では、複数のスクリプトを選んで、まとめて移動・削除できます。選択は画面上の状態で、作品には保存しません。

- Ctrl+クリック（macOS では ⌘+クリック）で、クリックしたスクリプト全体を選択に加えたり外したりします。スクリプトは実行しません。macOS の Ctrl+クリックは右クリックとして扱われるため使いません。
- 背景を Shift+ドラッグすると矩形を描き、重なったスクリプトを選択に加えます。Shift+Alt+ドラッグでは選択から外します。
- 選択中のスクリプトをドラッグすると、ほかの選択中のスクリプトも同じだけ動きます。パレットに落とすと、選択中のスクリプトをすべて削除します。どちらも1回の「元に戻す」で戻ります。
- 選択中のスクリプトをスプライト一覧のスプライトや背景に落とすと、選択中のスクリプトをすべてそこへコピーします。ドラッグしたスクリプトとの位置関係は保ちます。元のスクリプトは動きません。
- Delete・Backspace キー、またはブロックの右クリックメニューの「選択した N 個のスクリプトを削除」で、まとめて削除します。呼び出されている関数の定義が消える場合は、Scratch と同じく警告を出して削除全体を取り消します。
- Esc、背景のクリック、選択していないスクリプトを押すこと、スプライトやステージの切り替えで、選択を解除します。

`attachCodeWorkspace` が自動で組み込みます。単独で使うときは `@kubohiroya/turbowarp-plus-editor-code-views/script-selection` の `attachScriptSelection` を呼びます。

## ドラッグによる表示の移動

コード画面では、ブロックの上から始めたドラッグでも表示を移動できます。Adobe 系のアプリや Figma の手のひらツールと同じ操作です。Shift+ドラッグは矩形による選択のまま使えます。

- Space キーを押したままドラッグすると、ブロックを動かさずに表示を移動します。押している間はカーソルが手の形になります。ポインターがコード画面の上にあり、文字の入力欄にフォーカスがないときだけ Space を受け取り、その Space は作品の「スペースキーが押されたとき」に渡しません。それ以外の場所の Space は従来どおり作品に届きます。Ctrl・⌘・Alt との組み合わせは受け取りません。
- マウスの中ボタンでドラッグしても、修飾キーなしで同じように表示を移動します。

`attachCodeWorkspace` が自動で組み込みます。切り戻しは、この変更を revert して再ビルドするか、ホストの依存固定を以前の版へ戻します。作品データには影響しません。

## 純粋関数の印

純粋だと確かめられた関数（自作ブロック）には、定義のハットと、その関数を呼ぶすべてのブロックに、白い丸に緑のチェックの印を出す。ツールチップは「純粋関数」（英語では "Pure function"）。印は表示だけで、作品には保存せず、コードも変えない。

関数が純粋なのは、本体が、定数・その関数自身の引数・算術・比較・論理・文字列の演算（`+ - × ÷`、あまり、四捨五入、数学関数、`< = >`、かつ、または、ではない、結合、文字目、長さ、含む）・「もし」・「もし／でなければ」・「繰り返す」・「返す」だけを使い、呼ぶのも別の純粋な関数だけのとき。自分自身を呼ぶ関数（直接でも循環でも）、自分の引数以外の引数レポーターを読む関数、そのほかのブロック（変数・リスト・調べる・動き・拡張のブロック・名前つき関数）を使う関数、アドオンのブロックには付かない。関数の呼び出しには、その関数が純粋で、入力も純粋なときに付く。調べるのはスプライトとステージ自身で、クローンは対象外。

`attachCodeWorkspace` と別窓のコードは、印を自分で描く。`attachScriptView` で自前の表示を作るホストは、`relations` に `vm` を渡すか、純粋なブロックの ID を返す `getPureFunctionBlocks()` を渡すと印が出る（`createCodeSession` はこれを `pureFunctionBlocks` として送る）。ワークスペースの外で作品が変わったあとは、`view.purity.update()` で描き直す。

## 関係に基づく再配置（Editor #727）

メニューバーの「コード」メニュー（Workbench の `./code-menu`）で「スクリプトを意味に応じて再配置する…」を選ぶと、現在のスプライト／ステージの再配置をプレビューする。メニューバーのない別窓では、自由配置の背景の右クリックメニューに出す。「再配置する」で確定し、取消では作品を変更しない。Undo／Redo各1回で座標と付属コメントを戻せる。別窓では編集権を持つ画面だけで実行でき、他スプライトの座標は動かさない。

既存の静的関係解析を再利用し、再帰・循環を強連結成分へまとめたDAGの最長経路で列を割り当て、重心法による4回の走査で列内の交差を減らす。関係のない群は別の帯に置く。今回必要な列・循環・群の制約を小さな純粋計算として検証できるため、ELKの追加導入は行わない。名前付き関数を含む関数呼び出し、通常の送信と送って待つを扱い、動的・未解決の名前には接続先を推測しない。外部接続と未解決の関係はプレビューで区別する。静的関係は実行順序を保証しない。

Matter.js 0.20.0（MIT）で、重力と回転を無効にしたコメント込みの矩形を目標位置へ引き寄せる。固定ステップとID順を使い、120ステップまたは速度の収束で終了する。8ステップごとにイベントループへ処理を戻し、取消や画面破棄で中止する。その後、列と順序を保つ決定的な間隔調整を行い、独立コメントとの衝突とスクリプト同士の重なりを検査する。ネイティブのブロック移動が付属コメントの取り消しを担い、コメントの通知は VM と別窓のプロトコルにも届く。キューに積んだ移動が失敗したときは、送る前に戻す。上限は1000スクリプト・10000関係・1000独立コメント。上限超過や測定失敗では適用せず、元の配置を保つ。プレビュー中の対象・内容・座標・コメントの変更は確定を拒否し、「再計算する」で作り直せる。

メニュー・プレビュー・移動処理は本パッケージが所有する。ホストは従来の `attachDockedScriptLayout` の接続を使用し、新しいGUI差分や起動フラグは不要。独自の編集可能ワークスペースで `attachScriptView` を使う場合は、`semanticLayout: {events, canArrange}` と `relations` を渡す。読み取り専用画面では渡さない。

限定検証: `npm run build`、`node --test test/semantic-script-layout.test.ts test/script-relations.test.ts`、`node --test test/semantic-layout.browser.ts`。ブラウザー検証はヘッドレスで行う。配布を切り戻す場合は本変更とホストの依存固定を導入前へ戻す。保存形式・専用メタデータの追加はなく、保存済みの座標は通常の作品データとして残る。


### 自由配置の背景メニュー

自由配置のコードエリアの背景を右クリックしたときのメニューを、次の順に並べ、まとまりの間に区切り線を入れる（`arrangeWorkspaceMenu`）。

1. ここに置く操作（Script Transfer の「貼り付け：…」「ファイルから読み込み…」）
2. 「コメントを追加」
3. このパッケージが知らない項目（アドオンの項目など）
4. 「コードの並びの見え方を変更する ▶」
5. 削除（「ハットにつながっていないブロックを削除（N個）」「N個のブロックを削除」）

「取り消し」「やり直し」は「編集」メニュー、「きれいにする」はメニューバーの「コード」メニューにあるので、背景メニューには出さない。

`./workspace-tidy` は、ハットにつながっていないスタック（先頭のブロックが上のブロックや入力につながる形のもの）と、このスプライトだけの使われていない変数・リストを数えて削除する。ほかのスプライトの「（スプライト）の（変数）」ブロックが読む変数は使われているものとして残す。どちらの削除も1回の取り消しで戻る。メインのコードエリアの `getDockedScriptLayout(vm)` が、これらと見え方の切り替え・折りたたみを「コード」メニュー向けにまとめて渡す。

## 入口

| import | 内容 |
| --- | --- |
| `.` | `createCodeSession`（VM とほかの表示と同期する、対象の編集できる表示）、`refreshExternalBlockViews`、`attachDockedCodeExtensions`、`attachStageCodePrewarm` |
| `./sprite-code-windows` | スプライトのタブの中のコードの窓とペイン（`attachCodeWorkspace`・`useSpriteCodeWindows`・`SpriteCodeProvider`・コードのペインのアダプター） |
| `./script-layout` | スクリプトの整列とスクリプト表示（`attachDockedScriptLayout`・`attachScriptView`） |
| `./code-extensions` | コードの表示の拡張パレットと、入力欄の操作のダイアログ |
| `./procedure-editor` | 関数の編集ダイアログ |
| `./variable-references` | 編集中の対象に絞った変数の参照 |
| `./variable-merge` | 名前の変更で変数・リストを既存のものに統合し、パレットから「このスプライトのみ」と「すべてのスプライト用」を切り替える |
| `./target-combobox` | コードの窓の対象の選択 |
| `./detached-block-palette` | 別窓のブロックパレット。パレットの `grouping` を渡すと、パレットと同じくグループを子ブロックパレットで開き、固定できる |
| `./palette-category-reorder`・`./palette-category-search`・`./palette-dropdown-resize` | パレットのカテゴリの並べ替えと検索、パレットのドロップダウンの大きさの変更 |
| `./palette-category-groups` | ツールボックスで別の category を含む category をグループとして表示する。アイコンをクリックすると、要素を並べた子ブロックパレットを影つきで重ねて開く（横配置のパレットではアイコンの右に横並び、縦配置では下に縦並び）。外側をクリックすると閉じる。子パレットはパレット自身の範囲に収まり、ホストがパレットの横に置くもの（横型パレットの右の実行画面、縦型パレットの下の拡張機能ボタン）に隠れない。中で開いたままのブロック一覧が子パレットを広げたときは、置き直す。Scratch Blocks は入れ子の category を捨てるので、`flattenCategoryGroups(tree)` と `filterGroupedToolboxTree(tree, groups, filter)` で木を整え、`prepareGroupedToolboxTree(tree, {catalog, visible})` は、機能拡張が宣言したグループの入れ子化と表示するグループの絞り込みを含めて、これを一度に行う。`hasCategoryGroups(tree)` は木が category を入れ子にしているかを返す。`attachPaletteCategoryGroups(menu, options)` で子ブロックパレットを開く。その `selectionTarget(id)` は、自分のブロックを持たないグループの代わりに選ぶ category を返し、`syncButtons(openId)` はグループのアイコンの状態を付け直す。`reorder: true` では、グループの要素を長押しして、同じグループの要素の中で並べ替えられる（子ブロックパレットの中でも、固定したグループの要素を広げた場所でも）（別のグループや階層へは動かさない）。順番はパレットを描き直しても保ち（`order` を渡せば、プロジェクトと一緒に保存するパレットの設定に保つ）、`prepare(tree, options)` はツールボックスをその順番で描かせ、`arrange(categories, rank)` がツールボックスの category をそれに合わせて、グループの後にその要素が続くように並べる。子ブロックパレットの右上にはピンがあり、押すとグループの要素を、そのグループを表示していたパレットのそのグループの直後に広げて固定する。固定したグループのアイコンにはピンが付き、押すと元のようにたたむ。固定は同じ `order` に保つので、それを渡したパレット同士は揃う。`splitExtensionCategories(tree, catalog, {nested: true})` は、グループを宣言した機能拡張をこのグループにする |
| `./palette-category-visibility`・`./palette-visibility-dialog` | エディターの画面状態に保存するパレットの設定。パレットのレイアウト（`./block-palette-editor` を参照）と、パレットのカテゴリーと各グループの要素を並べ替えた順番（`createPaletteOrder`）。ダイアログのモジュールには、有効にした機能拡張が代わりを持つ標準のグループを、表示中のレイアウトから外すか尋ねる画面だけが残る |
| `./palette-layout`・`./block-palette-editor` | パレットのレイアウトと、それを作るブロックパレットエディタ。パレットの ▼ で開き、すべてのブロックグループを並べたソース、Dockview のタブとしてのレイアウト、選んだタブのプレビューを示す。グループを長押しでタブへドラッグし、並べ替え、フォルダに入れ（フォルダの中にもフォルダを入れられ、8段まで。フォルダのアイコンは iOS のように中身を3×3で縮小表示する）、区切り線で分け、「常に開かれる」か「自動で開閉する」かを選ぶ。プレビューでは、グループやフォルダから開く小窓の📌が、2番目のパネルの「表示」と同じ設定を示して切り替える（📌が「常に開かれる」、外すと「自動で開閉する」）。自動で開閉するフォルダの小窓の中のブロックグループも、それぞれ小窓を開き、📌で開閉の設定を切り替えられる。プレビューの右端を越えて開く小窓は、📌 と右下端に手が届くよう左へずれる。小窓は右下端のドラッグで大きさを変えられ、その大きさはタブごと・グループごとに作品のメタデータへ保存され、常に開かれるブロック一覧はパレットでもその大きさで出る。フォルダの中で常に開かれるにしたブロックグループは、パレットでそのフォルダを開いたとき、子パレットの項目の下にブロック一覧を開いたまま、保存した大きさで出る。選んだタブがパレットになり、タブが無いか空のときは、すべてのグループを出す |
| `./block-argument-text` | 長いテキストの引数を短く表示し、ダイアログで編集する。テキストの引数で Shift+Enter を押すと、改行を入れてダイアログで編集を続ける |
| `./block-number-input` | 数値の引数に入力した全角の数字・記号を半角にする |
| `./workspace-tidy` | ハットにつながっていないブロックと、このスプライトだけの使われていない変数・リストを数えて削除する（`unattachedStacks`・`deleteUnattachedBlocks`・`unusedLocalVariables`・`deleteUnusedLocalVariables`） |
| `./clean-up-comments` | 「きれいにする」でコメントをスクリプトについて動かす。ブロックのコメントはブロックとの相対位置を保ち、コメントを含めたスクリプト同士が重ならないようにし、スクリプトに重なるワークスペースのコメントはスクリプトの横へ移す。「きれいにする」は並べるだけにし、editor-devtools が途中で出す削除の確認には「いいえ」と答える（`installCleanUpComments(ScratchBlocks)`） |
| `./target-undo-history` | コードエリアの元に戻す・やり直しの履歴を、スプライト・ステージごとに保ち、切り替えて戻ったときに返す（`attachTargetUndoHistory({vm, getBlockly})`）。履歴を返すのは、離れたときからその対象のコードが変わっていない場合に限る |
| `./sprite-restore-history` | 「編集 → スプライトの復元」で、直前の1件だけでなく、削除した最近の10件まで順に戻せるようにする（`attachSpriteRestoreHistory({store, vm})`、GUI の Redux ストアを渡す） |
| `./sprite-copy-notice` | `attachSpriteCopyNotice`。スプライト一覧の上で離したスクリプトがスプライトや背景にコピーされたとき、そのタイルに印を付け、コピー先を示す通知を出す。通知の「元に戻す」でコピーを取り除く |
| `./asset-edit-session`・`./dockview-unsaved` | 素材の編集のセッションと、Dockview のタブの未保存の印。ホストが GUI のエディターとレイアウトにつなぐ |
| `./horizontal-block-palette` | `createHorizontalBlockPalette({getScratchBlocks, openExtensionLibrary, styles, showPaletteMenu})`。横並びのブロックパレット（カテゴリの並べ替えと検索、グループの子パレット、別窓のパレット、ブロックパレットエディタを含む）。スタイルシートは `./horizontal-block-palette.css` |
| `./context-menu-icons` | `createContextMenuIcons({enabled, addonMessages, styles, ...})`。エディターのメニューのアイコン（`renderMenuIcon`・`renderContextMenuIcon`・`attachAssetContextMenuIcons`）と、Blockly のブロックのメニューとその `twPlusSubmenu` のサブメニューを描く `installBlockContextMenuIcons(ScratchBlocks)`。スタイルシートは `./context-menu-icons.css` |
| `./palette-delete-preview` | `createPaletteDeletePreview(styles).installPaletteDeletePreview(ScratchBlocks)`。削除になるブロックをパレットの上までドラッグしている間、パレット（カテゴリのメニューとブロックの一覧）に影を重ね、離すと削除になることを示す。スタイルシートは `./palette-delete-preview.css` |
| `./code-popout` | `startCodePopout(...)`。別窓のコードのページ。`location.hash` のチケットを受け取り、その窓のコード表示・対象の選択・元に戻す／やり直しを動かす |
| `./desktop-code` | `createDesktopCode({host, layoutMenu})`。windows パッケージの surface を通して、対象のコードをデスクトップの別窓に開く（同時に2つまで）。`desktopCodeEnabled`・`openDesktopCode()`・`attachDesktopCode(context)` を返し、dispose すると窓をもとのドックに戻す |
| `./styles.css` | 上のすべてのスタイルシート |

`@kubohiroya/turbowarp-plus-editor-code-views/styles.css` をグローバルなスタイルシートとして読み込む。アイコンのメニュー、ダイアログの枠と操作ボタンに使う `@kubohiroya/turbowarp-plus-editor-windows`（0.3.0 以上）の `styles.css` もあわせて読み込む。このパッケージのダイアログは、すべてその共通の枠（`createPlusDialog`／`PlusDialogFrame`）で開く。閉じる操作は見出し帯の右端の丸い×だけで、Esc は×と同じ動きをし、背景のクリックでは閉じない。下部の操作列は、キャンセルを左、主操作を右に置く。`window.alert`・`confirm`・`prompt` は使わない。

### ホストが渡すもの

`createHorizontalBlockPalette` の `showPaletteMenu` は既定で `true`。ホストが `false` を渡すと、パレット末尾の▼とそのメニューを作らない。カテゴリの選択・並べ替え・縦横配置の切り替えは引き続き使える。

`attachCodeWorkspace` と `attachDockedScriptLayout` は `presentationElements(injection)` を受け取る。これはワークスペースのまわりのホストの要素（`wrapper`・`extensionButton`・`watermark`）を返す。ドックしたスクリプトの整列は、透かしに `data-code-watermark`、拡張ボタンに `data-code-extension-button` の印を付け、スタイルシートはこの印で、ホバーで出す面と非アクティブな分割表示の中でそれらを隠す。

### 保存するコードエリア

コードのペインのアダプター（`createCodePaneAdapter`）は、workbench が保存する作業領域のために `serialize(pane, presentation?)` と `deserialize(pane, value)` を持つ。Editor はこの作業領域を SB3 に保存する。タブは、コードエリアのズーム・スクロール位置・スクリプト表示を `{scale, x, y, scriptView?}` として保存する。presentation がないとき、`serialize` は画面のコードエリアを変えずに読む。`deserialize` は `readSavedCodePane` で形を確かめ、コードエリアの操作部品の写しを含まない presentation を返す。プレビューは写しなしで描く。

Editor は GUI の React 16 にこれらを描画するので、React 16.14 以降に対応する。

自由配置のブロックの右クリックメニューに「このスクリプトを個別の画面で編集する」と「このスクリプトの呼び出し関係を開く」を追加する。途中のブロックや関数呼び出しを選んだ場合も、そのブロックを含むスクリプト全体を開く。ホストは `attachFunctionCallMenu` の `scriptEditor: {vm, locale, open(scriptId, blockId, section)}` を既存の個別編集ペインへ接続する。`section` は「個別の画面で編集する」では `functions`、「呼び出し関係を開く」では `calls`。左側をハット・関数一覧または中央フォーカスした呼び出し関係にし、右側で編集する。Z/N表示、パレット、読み取り専用、個別編集中の画面には追加しない。関数を呼ぶブロックには呼び出し先を開く項目も追加する。切り戻す場合は `scriptEditor` の接続を外す。

### スクリプトの変更をロックする

自由配置のハットの右クリックメニューで、「このスクリプトを折りたたむ」の下に「このスクリプトの変更をロックする」を出す。ロックしたスクリプトは、ブロックの削除・取り出し・入力値の編集・ブロックのつなぎ込み（中・下とも）を受け付けない。ハットをドラッグするとスクリプト全体が動き、途中のブロックをドラッグしてもスクリプト全体を動かす。折りたたみと実行はそのままできる。ハットの右に錠のマークを出す。ロックはハットの mutation の `tw-plus-locked` として作品に保存し、「このスクリプトの変更のロックを解除」で外すと mutation を元の形に戻す。切り戻す場合は本変更を revert する。保存済みの `tw-plus-locked` は、ロックを知らない版では無視される。

本パッケージがブロックのメニューに加える項目は、`_twPlusMenuRole` で何に対する操作かを示す（`scriptEditor`・`scriptRelations`・`showFunction`・`fold`・`lock`・`deleteSelection`、変数・リストの切り替え先は `switchVariableChoice`）。並べ方と区切りは `@kubohiroya/turbowarp-script-transfer` の `finalizeTransferMenu` が決める。`installBlockContextMenuIcons` は、アイコンの表示が無効でも、`twPlusSubmenu` を持つ項目を、ラベルの後ろに矢印を付けたサブメニューとして描く。

## スクリプト間の矢印

コードの背面に、関数呼び出しを紫系の実線、メッセージ送信を橙系の破線で表示する。「送って待つ」は線7・間隔5の破線、「送る」はその半分の線3.5・間隔2.5の細かい破線で区別し、砂時計アイコンは表示しない。通常配置、Z/N 配置、折り畳み、プレビュー、別窓で同じ表現を使う。関数の再帰はスクリプトの外へ回る線で示す。選択・ホバーによる強調は太さと不透明度で行い、関係種別の色・線種は変えない。

関数呼び出しとメッセージ送受信は、常に呼び出し元・送信元の右から出て、呼び出し先・受信先の左へ入る。左右の配置が逆でも接続する側を入れ替えない。自己呼び出しもスクリプトの外を回って左側へ戻る。

通常の線と矢印の先端は20%の濃さにし、選択・ホバー・ドラッグに関連する線を強調する。ドラッグ開始時に無関係な線だけが急に薄くなることはない。

矢印は、画面に確実に映らないものだけを省き、それ以外は表示する。始点と終点の両方が画面外でも、矢印の経路が画面を横切りうるなら表示するので、スクロールしながら矢印をたどっても途中で消えない。経路の範囲は、両端のブロックの枠と曲線の曲がり幅（再帰の輪や縦並びの迂回路を含む）から求める。別のスプライトにつながる矢印は画面の端に向けて描くため、手元のブロックが画面内にある場合だけ表示する。画面外のブロックがネイティブの軽量化で非表示になっても接続位置を保持し、実際の接続位置へ向かう矢印を描く。スクロール・ズームでもこの表示判定を更新する。

関係は作品データから読み、折り畳みによって表示から消えた呼び出しも保持する。展開中は呼び出しブロックから、折り畳み中は見えているハットから結ぶ。同じハットと宛先へ重なる呼び出しは件数を表示する。別スプライトや一スクリプト表示の外にある接続先は、画面端の案内から辿れる。変数などで呼び出し先が変わるものは「実行時に決定」と示し、見えていない既定値を宛先とみなさない。

接続元または接続先を同じパネル内に描けない矢印は、線・矢印の先端・待機の印・件数を5%の濃さで表示する。ホバー・選択・ドラッグによる強調中も同じ濃さを維持する。

スクリプトをドラッグしている間は、そこへ入る・そこから出る矢印を太く濃くし、画面にある相手のスクリプト全体を薄い背景色で強調する。バウンディングボックスのボーダーは表示しない。関係しない矢印は薄くし、画面外の相手は接続先の案内を強調する。関数とメッセージの色・線種は維持する。折り畳み中も同じように働き、ドラッグの終了・矢印の非表示・画面の破棄で一時的な強調を解除する。移動中に Blockly がブロックを別の SVG へ移しても追従する。

`attachDockedScriptLayout` と `attachCodeWorkspace` のプレビュー・関数エディタには自動で付く。VM を持たない表示では、`attachScriptView` に `relations: {getTarget, getRelations, getTargetName, navigate}` を渡す。`getRelations` は親の `createCodeSession` が渡す `scriptRelations`、`getTarget` はその対象の `blocks` を使う。`getTargetName` は既存の対象一覧から名前を返し、同じメッセージを受信する別スプライトを案内で識別できるようにする。投影の受信後は `view.relations.update()` を呼ぶ。関係だけの更新は `relations`、接続先への移動は `relation-navigate`／`relation-focus` で既存の編集回収・対象切り替えを経由する。編集中の窓には履歴の更新のために XML を再読み込みさせない。

色は共通の CSS 変数 `--tw-script-function-stroke` と `--tw-script-message-stroke` に定義する。明暗テーマでは同じ種別のまま明度を変え、線種でも区別できる。既存の関数呼び出し図とミニマップも関数用の変数を使う。

自由配置パネルの左端カラム下端に、呼び出し関係パネルと同じ「関数」「メッセージ」の表示ボタンを置く。両方とも既定で有効で、独立して切り替えられる。選択はコードペインごとに保持し、作業領域の保存・復元、非アクティブなプレビュー、Z/N表示にも反映する。非表示の種類は接続先の案内とドラッグ中の強調からも外し、両方を非表示にすると矢印の座標計算を止める。ホストはコードペインアダプターの `relations.getVisibility(paneId)`・`setVisibility(paneId, value)`・`subscribe(listener)` を既存のツールバーへ接続する。

矢印の描画層はブロックのキャンバスと分け、線の変更でミニマップの全ブロックを再生成しない。表示領域の寸法は1描画につき1回だけ読み、線の座標を測ってから必要なDOM更新をまとめる。スクロールでは内部の線とブロックの接続点を再利用し、画面端へ伸びる線だけを更新する。無関係なスクリプトの編集でも変化しない線は作り直さない。

ミニマップの描画と入力は `attachWorkspaceOverview` が所有し、ホストは workspace・配置・サムネイル取得の口を渡す。画面外のブロックを隠すネイティブの表示変更では形状を再走査せず、スクロール中は表示範囲の枠だけを更新する。ブロック編集時も既存のパスを保ち、必要な形・位置・色だけを書き換える。矢印の輪郭は同じパス形状で共有し、粗い走査と交点の精密化を組み合わせ、スクロール中は測定済みの接続点を使う。

ミニマップの右クリックメニューでは、表示位置を左上・右上・右下・左下、サイズを1倍・1.5倍・2倍・3倍・4倍から選べる。選択はブラウザーに保存し、未設定なら従来の配置と1倍を使う。上側では上からミニマップ、拡大縮小ボタン、現在のアイコンのサムネイルを並べ、下側では従来の順序を保つ。表示領域が狭い場合は収まる大きさに制限する。ホストは `zoomWidth`・`zoomHeight` と `placeZoom` を渡してボタンの位置を連動する。`placeZoom(null)` はホストの既定配置への復元を表す。切り戻しはCode ViewsとWorkbenchの変更を組で取り消し、Editorの依存固定を導入前の版へ戻して再ビルドする。作品データの移行は不要。

Z配置では、スクリプト本体と編集の入口を先に表示する。同梱のJavaScript Workerで矢印の交点をまとめて求め、矢印とミニマップを後から描く。輪郭と高さごとの交点をキャッシュし、投影が切り替わっても古い画面に結果を適用しない。途中に複数の水平な段がある輪郭の継ぎ目、解釈できないパス、Workerを利用できない環境では、従来のSVG計算を使う。自由配置とN配置でも従来のSVG計算を使う。WorkerはCode Viewsに同梱しているため、ホスト側のWorker配信設定は不要。切り戻しはこの変更をrevertするか、ホストの依存固定を導入前の検証済み版へ戻して再ビルドする。作品データの移行は不要。

自由配置とコードのプレビューは2%まで縮小できる。通常の拡大・縮小ボタンやホイールを使い、リセットでは従来の初期倍率へ戻る。最小倍率はコード画面の接続中だけ変更し、Blockly の他の用途の既定値は変えない。

選択・ホバー・ドラッグ中の関係に必要な接続先だけを短く表示する。呼び出し関係の図へ渡す `readScriptRelationGraph(targets, ScratchBlocks)` は、同じ関係データと、接続先スクリプトのハットの文言・対象名・位置を返す。図の向きは呼び出し関係パネルの左端カラム下端で操作する。

切り戻す場合は、code-views と workbench の固定依存を導入前の版へ戻して再ビルドする。追加した `relationVisibility` は作業領域の任意設定であり、作品のコード・座標・編集履歴は変更しない。

既定は表示する。作品の保存形式は変えない。完全に切り戻す場合は導入前のパッケージ固定と結線へ戻す。関連: [Editor #683](https://github.com/kubohiroya/turbowarp-plus-editor/issues/683)。

## 検証

`npm test` でビルドし、単体テストを実行し、React 16.14 より新しい API を使っていないことを確かめる。

`npm run test:browser` は、最小のエディター実行環境（`@kubohiroya/turbowarp-plus-editor-test-runtime`）で、Editor と同じ VM と Scratch Blocks を使い、パレットのグループとスクリプト間の矢印を Chromium で操作して確かめる。矢印は `node --test test/script-arrows.browser.ts` で限定実行でき、折り畳み・実際の関数エディタ・Z/N 配置・テーマ・別スプライトへの移動・キー入力の隔離をヘッドレスで検証する。`TWPE_CHROME_EXECUTABLE` を指定すると、Playwright のものの代わりにその Chromium を使う。

## ライセンス

MPL-2.0。turbowarp-plus-editor の `packages/editor-views` と `packages/editor-ui` から移したコードで、同じ作者が書いたもの。移すときに GPL-3.0 から MPL-2.0 にした。由来の監査は [turbowarp-plus-packages の移行計画](https://github.com/kubohiroya/turbowarp-plus-packages/blob/main/docs/editor-migration-plan.ja.md)の「由来の監査（7b）」にある。

## パレットに出すブロックグループ

スプライト・背景ごとに、パレットに出すブロックグループ（標準のグループと、機能拡張のグループ）を選べる。TypeScript で言えば、作品の `extensions` が package.json、スプライトごとの設定が各ファイルの import 文にあたる。

- 設定は作品のコードではなくエディターのもので、タブの配置と同じ画面状態に入る。SB3 では `tw-plus/workspace.json`、作品フォルダでは `.tw-plus/workspace.json` の `blockPalette` のスライスになる。スプライトはタブの配置と同じく名前で、背景は `stage` で記録する。
- 設定のないスプライト・背景は、標準のグループと、そのコードが使っている機能拡張のグループを出す。
- 非表示にしても、コード領域のブロックはそのまま見えて編集できる。

`./palette-category-visibility`

| 関数 | 内容 |
| --- | --- |
| `createPaletteVisibilityStore({catalog})` | 1つの作品の設定を、実行時の対象の ID ごとに持つ。名前を変えたスプライトも設定を保つ。`visible`・`set`・`copy`（複製）・`sets`・`addSets`、画面状態のスライスへの `capture(targets)` と `apply(value, targets)`、`reset` |
| `paletteScreenStateKey` | 画面状態のスライスの名前（`blockPalette`） |
| `filterToolboxTree(tree, visible, catalog)` | パレットを描く前のツールボックスの木から、出さないカテゴリを外す。カタログを渡すと、グループを宣言した機能拡張を先にグループごとのカテゴリに分ける（`splitExtensionCategories`） |
| `installExtensionPaletteGroups(runtime)`・`extensionPaletteCatalog(runtime._blockInfo)` | 機能拡張が宣言したグループを VM のカテゴリ情報に残し、読み込み済みの機能拡張のグループと、各ブロックの属するグループを一覧にする |
| `usedGroups(target, catalog)`・`groupOfOpcode(opcode, catalog)`・`defaultVisibleGroups(target, extensionGroups, catalog)` | コードが使っているグループとその数、設定のない対象に出すグループ |
| `paletteGroupSets(locale, projectSets)` | 「標準」「表現」「変数・リスト」「基本の制御」と、作品のセット |
| `attachPaletteMenuButton(menu, getLocale, getItems, onPress?)` | カテゴリの一覧の末尾（横配置では右端、縦配置では下端）に ▼ のボタンを置く。押すと、ホストが渡す項目のメニューを出す。`onPress` を渡すとメニューの代わりにそれを呼ぶ。横向きパレットはこれでブロックパレットエディタを開く（ラベルは `blockPaletteEditorLabel`） |

`./block-palette-editor` の `openBlockPaletteEditor(document, props)` は、共通のダイアログの枠でブロックパレットエディタを開く。×の左の最大化ボタンで、枠を大きいサイズと全画面とで切り替える。3つのパネルは、横向きのパレットでは上下に、縦向きでは左右に並び、間のスプリッターで割合を変えられる。ソースのパネルは各ブロックグループを、選んだタブで使っている回数のバッジとともに出す。クリックで中のブロックを小窓に出し、長押しでドラッグして、ソースの順番を変えるか、タブへ置く。タブのグリッドも同じく長押しで並べ替え、フォルダはその場で開く。要素の右クリックで「ラベル編集…」「表示」（常に開かれる／自動で開閉する）「削除」、タブの右クリックで「ラベルを編集する」「削除」を出す。右下の＋のスピードダイヤルは、区切り線・常に開かれたフォルダ・自動で開閉するフォルダを末尾に足す。`applyPaletteLayoutToTree` はツールボックスの木をレイアウトに組み替え、`layoutPaletteOrder` はパレットでの並べ替えとピン留めを表示中のレイアウトの編集にする。スプライトごとの表示・非表示の画面は 0.28.0 で廃止した。横向きのパレットでは、「常に開かれる」にしたグループごとに、アイコンの真下にそのグループのブロック一覧を出し（`./kept-open-flyouts`）、一覧どうしが重ならないようアイコンの後ろに間隔を空ける。同じグループを何度置いても、置いた数だけ出す。最初のタブ「標準」は削除できず、1番目のパネルのすべてのブロックグループを常にその順番で並べる。タブの右クリックの「複製」で、編集できるコピーを作る。1番目のパネルの末尾の「機能拡張セットの管理」は、ホストの機能拡張ライブラリを開く（`onManageExtensions`）。

ホストは `@kubohiroya/turbowarp-extension-security-dialog`（0.9.0 以上）を入れ、その `styles.css` も読み込む。設定を画面状態のスライスとして登録するのはホストの役目である。

### 1つの機能拡張の中のグループ

機能拡張は、ブロックをいくつかのグループに分け、グループごとに表示・非表示を選べるようにできる。`getInfo()` にグループを宣言し、各ブロックに `paletteGroup` を付ける。

```js
getInfo() {
    return {
        id: 'shapes', name: 'Shapes', color1: '#0fbd8c',
        groups: [{id: 'geometry', name: '図形', color1: '#ff8c1a', color2: '#db6e00', color3: '#c26200'}, {id: 'text', name: '文字'}],
        blocks: [
            {opcode: 'circle', blockType: 'command', text: 'circle', paletteGroup: 'geometry'},
            {opcode: 'write', blockType: 'command', text: 'write [TEXT]', paletteGroup: 'text', arguments: {/* ... */}},
            {opcode: 'reset', blockType: 'command', text: 'reset'}
        ]
    };
}
```

- 各グループはパレットのカテゴリ `shapes/geometry` になり、名前はグループの名前になる。設定もこの ID で記録する。`paletteGroup` のないブロック（宣言していないグループを指すものを含む）は、カテゴリ `shapes` に残る。
- グループの `id` は設定に記録する名前で、言語によって変わらない。`name` は利用者が読む表示名で、1つの文字列か、`{en: 'Speech\nand text', ja: 'セリフと\n文字'}` のような言語ごとの文字列を書く。エディターは、その言語の名前、同じ言語の名前、英語、最初の名前の順に選ぶ。`\n` は、カテゴリの一覧と設定の画面で改行になる（`resolveGroupName(name, locale)`。`extensionPaletteCatalog` に言語を渡す）。
- グループの `color1`・`color2`・`color3`・`menuIconURI` は省略でき、省略すると機能拡張のものを使う。ブロック自身の色はグループの色より優先する。
- 見出し・区切り・ボタンは、その次のブロックと同じグループに入る。オペコードは `shapes_circle` などのまま変わらないので、SB3 は変わらない。標準の TurboWarp と Scratch は `groups` と `paletteGroup` を無視し、1つのカテゴリとして表示する。
- ホストは、機能拡張を読み込む前に `installExtensionPaletteGroups(vm.runtime)` を呼び、`extensionPaletteCatalog(vm.runtime._blockInfo)` をストア、`filterToolboxTree`、`usedGroups` に渡す。設定の画面には、そのような機能拡張の項目の `groups` としてグループを渡す。画面は機能拡張の行の中に、グループごとのチェックを出す。

グループは、`parent` に同じ機能拡張の別のグループの `id` を書くと、そのグループの中に入れられる。親のグループは自分のブロックを持たなくてよいので、束ねた機能拡張のグループを1つのグループにまとめられる。

```js
groups: [
    {id: 'library', name: {en: 'Libraries', ja: 'ライブラリ'}},
    {id: 'assetcache', name: 'Asset Cache', parent: 'library'},
    {id: 'asyncinput', name: 'Async Input', parent: 'library'}
]
```

- `prepareGroupedToolboxTree`（またはグループのコントローラーの `prepare`）で用意したパレットでは、ID が `kami` の機能拡張の `kami/library` は機能拡張のカテゴリの中のカテゴリになり、`kami/assetcache` と `kami/asyncinput` を収める。ほかのグループと同じく、押すと子パレットで中のグループを開く。入れ子は何段でもよい。自分のブロックを持たない親も、中のグループにブロックがあればカテゴリになり、中のグループのどれかを表示している間は、親自身を選んでいなくてもパレットに残る。
- `extensionPaletteCatalog` は、親をその中のグループより前に並べ、中のグループに `parent`（`kami/library` のような親のパレット ID）を付け、自分のブロックを持たない親に `empty` を付ける。中のどこにもブロックがない親は一覧に入れない。`usedGroups` は中のグループのブロックを親の数にも入れるので、`defaultVisibleGroups` は中のグループが使われていれば親も表示する。`paletteGroupLineage(id, catalog)` は、グループとそれを収めるグループを内側から順に返す。
- 設定の画面は、機能拡張の `groups` の各項目の `parent` と `empty` を受け取り、中のグループを親の下に字下げして並べる。`empty` の親のチェックは、中のグループをまとめて表示・非表示にし（一部だけ表示中なら中間の状態になる）、親は中のグループのどれかを表示しているときだけ選ばれる。
- 機能拡張のほかのグループを指さない `parent`、自分自身を指す `parent`、たどると自分に戻る `parent` は無視し、そのグループは最上位に置く。グループ化したパレットを使わない `filterToolboxTree` は、ブロックを持つグループをすべて最上位に並べ、自分のブロックを持たない親は出さない。

拡張の `getInfo()` に `replacesPaletteGroups: ['variables', 'lists']` を指定すると、該当する標準グループを隠す提案ができます。変数だけ、リストだけ、両方を宣言できます。パレット設定で拡張のグループを表示するか、ホストが明示的な追加の成功後に `suggestPaletteReplacements(vm, extensionIds)` を呼んだとき、表示中の標準グループだけを提案します。承認した変更は選択中のスプライトまたはステージのパレット設定に保存されます。作品を開く処理からはこの口を呼びません。


## Editor の実装との責務分担

Editor 独自実装の移管元とライセンス確認は [EDITOR-MIGRATION.md](EDITOR-MIGRATION.md) に記録しています。
追加した公開 API は GUI モジュールを import せず、ホストから必要な値・データ・コールバックを受け取ります。
