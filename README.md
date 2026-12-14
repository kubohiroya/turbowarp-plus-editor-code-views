# TurboWarp Plus Editor Code Views

[日本語](README.ja.md)

The code views of TurboWarp Plus Editor: code in tabs and windows that share one project and one undo history, the block palette detached into its own window, script layout and script views, the function editor, and editing of block fields that extensions draw themselves. Every function takes the VM, the Blockly workspace and `ScratchBlocks` from the host; the package imports no GUI module.

## Opening a selected script

Opening a function or hat adjusts the zoom to its rendered script and places the first block's top left 24px right and down from the code pane's top left. Automatic zoom stays between 50% and 125%, respecting stricter workspace limits. Short scripts and scripts at the zoom floor start at the same position, regardless of wider blocks farther down the script. Ordinary edits and manual zoom do not refit it.

Hosts with a separate workspace can call `fitScriptInWorkspace(workspace, scriptId, ScratchBlocks)` from the root or `./sprite-code-windows` export. It returns `false` if the viewport or block is not ready, so the host can retry after layout.

The minimap of the Z/N layouts shows the order of the visible scripts and the scroll range. Clicking a script opens its editing view, and the Z/N layout is kept after it closes. The editing view pins the first block and does not move the free-layout coordinates saved with the project. The gap between scripts is at least 64 units, and at least 48px on screen. The background context menu offers "Collapse All" and "Expand All".

In the Z/N layouts, arrows extend at least 96px outside the right edge of the scripts and bend up or down on separate routes. The ▼/▶ buttons on the left edge sit at the top of each script, and a click or Enter/Space toggles that script's folding. They stay on the left edge while scrolling horizontally and follow the scripts when scrolling vertically and zooming.

To roll these changes back, revert this change and rebuild. If the host pins the package to an earlier version, also check compatibility with the APIs added by the feature migration. Switching to the free layout alone shows the original arrangement. Folding uses an existing flag in the project, so "Expand All" undoes it.

## Selecting several scripts

In the free layout, several scripts can be selected and then moved or deleted together. The selection is screen state and is not saved with the project.

- Ctrl+click (⌘+click on macOS) adds or removes the whole clicked script without running it. Ctrl+click is not used on macOS, where it opens the context menu.
- Shift+drag on the background draws a rectangle and adds the scripts it touches. Shift+Alt+drag removes them.
- Dragging a selected script moves the other selected scripts by the same distance; dropping it on the palette deletes them all. Either is undone in one step.
- Dropping a selected script on a sprite or the stage in the sprite list copies every selected script there, keeping their places relative to the dragged one. The selected scripts stay where they were.
- Delete or Backspace, or "Delete N selected scripts" in the block context menu, deletes them together. If that removes the definition of a function still in use, the whole deletion is undone with Scratch's warning.
- Escape, a click on the background, pressing an unselected script or switching sprites clears the selection.

## Locking changes to a script

In the free layout, a hat's context menu offers "Lock Changes to This Script" right below "Fold This Script". A locked script refuses deleting, pulling out and snapping in blocks (inside it or below it) and editing its fields. Dragging its hat, or any of its blocks, moves the whole script; it can still be folded and run. A lock mark shows beside the hat. The lock is saved with the project as `tw-plus-locked` in the hat's mutation, and "Unlock Changes to This Script" puts the mutation back as it was. To roll back, revert this change; versions that do not know the lock ignore a saved `tw-plus-locked`.

The items this package adds to a block's context menu name what they act on in `_twPlusMenuRole` (`scriptEditor`, `scriptRelations`, `showFunction`, `fold`, `lock`, `deleteSelection`, and `switchVariableChoice` for the variables or lists to switch to). `finalizeTransferMenu` in `@kubohiroya/turbowarp-script-transfer` orders and divides the menu. `installBlockContextMenuIcons` draws an item carrying `twPlusSubmenu` as a submenu with an arrow after its label, even when menu icons are off.

`attachCodeWorkspace` installs it. Import `attachScriptSelection` from `@kubohiroya/turbowarp-plus-editor-code-views/script-selection` to use it on its own.

## Scrolling by dragging

In the code area a drag can scroll the view even when it starts on a block, like the hand tool in Adobe's apps and Figma. Shift+drag stays the rectangle selection.

- Holding Space while dragging scrolls without moving blocks, and the cursor shows a hand while Space is held. Space is taken only while the pointer is over the code area and no text field has focus; that press does not reach the project's "when space key pressed". Space elsewhere reaches the project as before. Space with Ctrl, ⌘ or Alt is not taken.
- A middle-button drag scrolls the same way with no modifier.

`attachCodeWorkspace` installs it. To roll back, revert this change and rebuild, or pin the host to the previous version. Project data is not affected.

## Pure function marks

A custom block (function) that is proved pure gets a green check on a white circle, on its definition hat and on every call of it. The tooltip says "Pure function" (純粋関数 in Japanese). The marks are display only: they are not saved with the project and change nothing in the code.

A function is pure when its body uses only constants, its own arguments, arithmetic, comparison, logic and text operators (`+ - × ÷`, mod, round, math functions, `< = >`, and, or, not, join, letter of, length of, contains), `if`, `if else`, `repeat` and `return`, and calls only to other pure functions. A function that calls itself, directly or around a cycle, is not marked, and neither is one that reads an argument reporter outside its own signature, uses any other block (variables, lists, sensing, motion, extension blocks, named functions) or is an add-on block. A call is marked when its function is pure and its inputs are pure too. Only sprites and the stage themselves are checked, not clones.

`attachCodeWorkspace` and the popped-out code window draw the marks themselves. A host that builds its own view with `attachScriptView` gets them when it passes `relations` with a `vm`, or `getPureFunctionBlocks()` returning the IDs of the pure blocks (which `createCodeSession` sends as `pureFunctionBlocks`). `view.purity.update()` redraws after the project changed outside the workspace.

## Rearranging scripts by relationships (Editor #727)

Choose **Rearrange Scripts by Relationships…** in the menu bar's **Code** menu (Workbench's `./code-menu`); a popped-out code window, which has no menu bar, offers it in the free-layout background menu. Preview the current sprite or stage, then confirm with the rearrange button or cancel; cancelling leaves the project unchanged. One Undo/Redo restores the positions and attached comments. Other targets stay fixed. Editable popouts use their existing edit lease; read-only and serial views cannot run this operation.

The existing static relationship extractor supplies function calls, named functions and messages. An iterative SCC pass groups cycles; longest-path ranks and four barycentric sweeps arrange the resulting DAG. Disconnected components occupy separate bands. These bounded, testable rank constraints do not require an additional ELK dependency. Matter.js 0.20.0 (MIT) relaxes comment-inclusive rectangles with gravity and rotation disabled. Fixed steps and canonical ID order make repeated layouts stable. Simulation yields to the event loop every eight steps, stops on convergence or after 120 steps, and is aborted by cancelling or disposing the view. Deterministic packing and final collision checks preserve ranks and avoid loose comments. Limits are 1000 scripts, 10000 relations and 1000 loose comments; unsupported input, exceeding a limit or a failed measurement leaves the original arrangement unchanged.

External and unresolved links are identified in the preview. Dynamic names do not acquire invented destinations; static relationships do not guarantee execution order. Program, target or geometry changes invalidate the preview. Recalculate before applying. Native block moves own attached-comment undo; comment notifications still reach the VM and popout protocol. Failed queued moves are rolled back before dispatch.

Existing `attachDockedScriptLayout` integration enables the menu without GUI changes. Custom editable `attachScriptView` hosts pass `semanticLayout: {events, canArrange}` alongside `relations`; read-only hosts omit it. Run `npm run build`, `node --test test/semantic-script-layout.test.ts test/script-relations.test.ts` and `node --test test/semantic-layout.browser.ts` (headless) for focused verification. Roll back the package and host dependency pin together. No project-format migration or new metadata is needed.


### Free-layout background menu

The free-layout background menu is ordered, with a divider between groups (`arrangeWorkspaceMenu`): what to put here (Script Transfer's paste, which names what the clipboard holds, and load from file), add comment, items this package does not know (addons), the layout view submenu, then deletion ("Delete N blocks not under a hat", Blockly's "Delete N blocks"). Undo and redo are in the Edit menu and the clean-up is in the Code menu, so the background menu leaves them out.

`./workspace-tidy` counts and deletes the stacks no hat starts (their top block joins a stack or an input) and this sprite's unused local variables and lists. A variable another sprite reads through the "of" sensing block counts as used. Each deletion is one undo step. `getDockedScriptLayout(vm)` hands these, the view choice and folding to the Code menu.

## Arrows between scripts

Behind the code, function calls are drawn as purple solid lines and message sends as orange dashed lines. "Broadcast and wait" uses a dash of line width 7 and gap 5; "broadcast" uses a finer dash of half that (3.5 and 2.5), and no hourglass icon is shown. The normal layout, the Z/N layouts, folding, previews and popped-out windows use the same drawing. Recursion is shown as a line that loops outside the script. Selection and hover emphasis change thickness and opacity only, never the colour or line style of a relation kind.

Function calls and message sends always leave from the right of the caller or sender and enter the left of the callee or receiver. The sides are not swapped when the layout is reversed. A self-call also loops outside the script and returns to the left side.

Normal lines and arrowheads are drawn at 20% strength, and the lines related to a selection, hover or drag are emphasized. Starting a drag never makes only the unrelated lines suddenly fade.

Only arrows that certainly cannot appear on screen are omitted. An arrow whose start and end are both off screen is still shown if its route may cross the screen, so following an arrow while scrolling never loses it midway. The route's extent comes from the frames of the blocks at both ends and the width of the curve's bend (including recursion loops and detours around vertical stacks). An arrow to another sprite is drawn toward the edge of the screen, so it is shown only while the local block is on screen. A block off screen that native optimization hides keeps its connection point, and the arrow still points to the real one. This visibility check is also updated by scrolling and zooming.

Relations are read from the project data, and calls hidden from view by folding are kept. While expanded they connect from the calling block; while folded, from the visible hat. Overlapping calls to the same hat and destination show a count. A destination in another sprite or outside a single-script view can be followed from the guide at the edge of the screen. A call whose destination changes with a variable or the like is shown as "decided at run time", and an invisible default value is not taken as the destination.

An arrow whose source or destination cannot be drawn in the same panel is shown at 5% strength for its line, arrowhead, waiting mark and count. The same strength is kept while hover, selection or drag emphasis is active.

While a script is dragged, the arrows into and out of it become thicker and darker, and the whole of the related scripts on screen is highlighted with a light background colour (no bounding-box border). Unrelated arrows fade, and for a counterpart off screen the destination guide is emphasized. The colours and line styles of functions and messages are kept. It works the same while folded, and the temporary emphasis is cleared when the drag ends, the arrows are hidden or the view is disposed. It keeps following even if Blockly moves a block to another SVG during the move.

`attachDockedScriptLayout` and the preview and function editor of `attachCodeWorkspace` get it automatically. For a view without a VM, pass `relations: {getTarget, getRelations, getTargetName, navigate}` to `attachScriptView`. `getRelations` uses the `scriptRelations` that the parent `createCodeSession` passes, and `getTarget` uses the `blocks` of that target. `getTargetName` returns names from the existing list of targets, so the guide can tell apart other sprites that receive the same message. After receiving a projection, call `view.relations.update()`. A relations-only update goes through `relations`, and moving to a destination goes through `relation-navigate`/`relation-focus`, using the existing edit collection and target switching. A window being edited is not made to reload its XML for the history update.

The colours are defined in the shared CSS variables `--tw-script-function-stroke` and `--tw-script-message-stroke`. In light and dark themes the lightness changes but the kind stays the same, and the line style also tells them apart. The existing function-call diagram and the minimap also use the function variable.

At the bottom of the left-edge column of the free-layout panel are "Function" and "Message" display buttons, the same as in the call-relations panel. Both are on by default and switch independently. The choice is kept per code pane, and is reflected in saving and restoring the workspace, inactive previews and the Z/N views. A hidden kind is also removed from the destination guide and the drag emphasis, and hiding both stops the arrow coordinate calculation. The host connects the code pane adapter's `relations.getVisibility(paneId)`, `setVisibility(paneId, value)` and `subscribe(listener)` to its existing toolbar.

The arrow layer is separate from the block canvas, so changing a line does not regenerate every block of the minimap. The size of the visible area is read once per drawing, line coordinates are measured, and then the necessary DOM updates are batched. Scrolling reuses the internal lines and block connection points and updates only the lines that reach the screen edge. Lines that did not change are not rebuilt even when an unrelated script is edited.

The minimap's drawing and input belong to `attachWorkspaceOverview`; the host passes hooks for the workspace, layout and thumbnail retrieval. A native display change that hides off-screen blocks does not rescan shapes, and while scrolling only the frame of the visible range is updated. Block edits also keep the existing path and rewrite only the shape, position and colour that need it. Arrow outlines share the same path shape, combine a coarse scan with refinement of intersections, and use measured connection points while scrolling.

The minimap's context menu chooses its position (top left, top right, bottom right, bottom left) and its size (1x, 1.5x, 2x, 3x, 4x). The choice is saved in the browser, and when unset the previous placement and 1x are used. On the top side, the minimap, the zoom buttons and the thumbnail of the current icon are stacked in that order from the top; on the bottom side the previous order is kept. If the visible area is narrow, the size is limited to fit. The host passes `zoomWidth`, `zoomHeight` and `placeZoom` to move the buttons along with it. `placeZoom(null)` restores the host's default placement. To roll back, revert the Code Views and Workbench changes together, return the Editor's dependency pin to the earlier version and rebuild. No project data migration is needed.

In the Z layout, the script bodies and the entry to editing are shown first. A bundled JavaScript Worker computes the arrow intersections in a batch, and the arrows and the minimap are drawn afterwards. Outlines and the intersections per height are cached, and results are not applied to a stale screen when the projection switches. The earlier SVG calculation is used for seams of outlines that have several horizontal steps in the middle, for paths that cannot be interpreted, and where the Worker is unavailable. The free layout and the N layout also use the earlier SVG calculation. The Worker is bundled with Code Views, so the host needs no Worker delivery setting. To roll back, revert this change or return the host's dependency pin to the verified version before it, and rebuild. No project data migration is needed.

The free layout and code previews can shrink to 2%. Use the normal zoom buttons or the wheel; reset returns to the earlier initial zoom. The minimum zoom is changed only while a code view is connected, and Blockly's defaults for other uses are not changed.

Only the destinations needed for the relation being selected, hovered or dragged are drawn short. `readScriptRelationGraph(targets, ScratchBlocks)`, which feeds the call-relations diagram, returns the same relation data plus the hat text, target name and position of each destination script. The direction of the diagram is operated at the bottom of the left-edge column of the call-relations panel.

To roll back, return the pinned code-views and workbench dependencies to the version before the change and rebuild. The added `relationVisibility` is an optional workspace setting, and does not change the project's code, coordinates or edit history.

It is shown by default, and the project's save format does not change. For a complete rollback, return to the package pins and wiring from before the introduction. Related: [Editor #683](https://github.com/kubohiroya/turbowarp-plus-editor/issues/683).

## Entry points

| Import | Contents |
| --- | --- |
| `.` | `createCodeSession` (an editable view of a target, kept in step with the VM and the other views), `refreshExternalBlockViews`, `attachDockedCodeExtensions`, `attachStageCodePrewarm` |
| `./sprite-code-windows` | Code windows and panes inside a sprite tab (`attachCodeWorkspace`, `useSpriteCodeWindows`, `SpriteCodeProvider` and the code pane adapter) |
| `./script-layout` | Script layout and script views (`attachDockedScriptLayout`, `attachScriptView`) |
| `./code-extensions` | The extension palette and field action dialog of a code view |
| `./procedure-editor` | The function editor dialog |
| `./variable-references` | Variable references scoped to the edited target |
| `./variable-merge` | Merges a variable or list into another one on rename, and moves one between this sprite and all sprites from the palette |
| `./target-combobox` | The target picker of a code window |
| `./detached-block-palette` | The block palette in its own window. Given the palette's `grouping`, it opens groups in child palettes and pins them as the palette does |
| `./palette-category-visibility`, `./palette-visibility-dialog` | The palette settings saved with the editor's screen state: the palette layouts (see `./block-palette-editor`) and the order the palette's categories and each group's members were dragged into (`createPaletteOrder`). The dialog module keeps only the prompt that offers to remove standard groups an enabled extension replaces from the shown layout |
| `./palette-layout`, `./block-palette-editor` | Palette layouts and the block palette editor that makes them. The palette's ▼ button opens the editor: every block group on a source panel, the layouts as Dockview tabs, and a preview of the chosen tab. Groups are long-pressed and dragged onto a tab, ordered, put into folders (which hold folders too, up to `maxFolderDepth`, 8, deep; a folder's icon, in the grid and the preview, shows what is in it three by three, as iOS does), separated, and set to be always open or to open and close automatically. The chosen tab is the palette; with none, or an empty one, the palette shows every group |
| `./palette-category-reorder`, `./palette-category-search`, `./palette-dropdown-resize` | Reordering and searching palette categories, and resizing palette dropdowns |
| `./palette-category-groups` | Shows a category of the toolbox that holds other categories as a group: clicking its icon opens a child palette of its members, floating with a shadow — a row to the right of the icon in a horizontal palette, a column below it in a vertical one — and a click outside closes it. It stays within the palette's own area, clear of what the host puts beside the palette (the stage to the right of a horizontal palette, the extension button under a vertical one), and is placed again when a block list kept open in it widens it. `flattenCategoryGroups(tree)` and `filterGroupedToolboxTree(tree, groups, filter)` prepare the tree, which Scratch Blocks would otherwise drop nested categories from; `prepareGroupedToolboxTree(tree, {catalog, visible})` does both in one step, also nesting the groups extensions declare and keeping only the groups to show, and `hasCategoryGroups(tree)` tells whether a tree nests categories. `attachPaletteCategoryGroups(menu, options)` opens the child palettes; its `selectionTarget(id)` gives the category to select for a group without blocks of its own, and `syncButtons(openId)` marks the groups' icons. With `reorder: true`, a long press on a member of a group drags it among the members of the same group, in the group's child palette or where a pinned group shows its members (not to another group or level); the order is kept while the palette is drawn again (in the `order` given, such as the palette settings saved with the project), `prepare(tree, options)` draws the toolbox in it, and `arrange(categories, rank)` orders the toolbox's categories to match, each group followed by its members. A child palette has a pin at its top right: pinning the group shows its members in the palette that showed the group, right after it, and the pinned group's icon shows a pin that folds them back. The pins are kept in the same `order`, so palettes given it follow each other. `splitExtensionCategories(tree, catalog, {nested: true})` makes an extension that declares groups such a group |
| `./block-argument-text` | Shortens long text arguments and edits them in a dialog. Shift+Enter in a text argument continues in the dialog with a line break |
| `./block-number-input` | Converts full-width digits and signs typed into number arguments to half-width |
| `./workspace-tidy` | Counts and deletes the blocks no hat starts and this sprite's unused variables and lists (`unattachedStacks`, `deleteUnattachedBlocks`, `unusedLocalVariables`, `deleteUnusedLocalVariables`) |
| `./clean-up-comments` | Keeps comments with their scripts in "Clean up blocks": block comments keep their offset from the block, scripts with their comments do not cover one another, and workspace comments that cover a script move beside the scripts. The clean-up only lays out: the deletion questions editor-devtools asks during it are answered no (`installCleanUpComments(ScratchBlocks)`) |
| `./target-undo-history` | Keeps the code area's undo and redo history for each sprite and the stage across target switches (`attachTargetUndoHistory({vm, getBlockly})`). A history comes back only while the target's code is unchanged since it was put aside |
| `./sprite-restore-history` | Lets Edit → Restore Sprite go back through the last 10 deleted sprites, not only the last one (`attachSpriteRestoreHistory({store, vm})`, with the GUI's Redux store) |
| `./sprite-copy-notice` | `attachSpriteCopyNotice`: when a script dropped on the sprite list is copied into a sprite or the stage, marks its tile and shows a notice naming it, with Undo to remove the copy |
| `./asset-edit-session`, `./dockview-unsaved` | The asset edit session and the unsaved marks on Dockview tabs, which the host connects to the GUI's editors and layout |
| `./horizontal-block-palette` | `createHorizontalBlockPalette({getScratchBlocks, openExtensionLibrary, styles, showPaletteMenu})`: the horizontal block palette, with category reordering and search, child palettes for groups, the detached palette and the block palette editor. `./horizontal-block-palette.css` is its stylesheet |
| `./context-menu-icons` | `createContextMenuIcons({enabled, addonMessages, styles, ...})`: icons in the editor's menus (`renderMenuIcon`, `renderContextMenuIcon`, `attachAssetContextMenuIcons`) and `installBlockContextMenuIcons(ScratchBlocks)` for Blockly's block menus and their `twPlusSubmenu` submenus. `./context-menu-icons.css` is its stylesheet |
| `./palette-delete-preview` | `createPaletteDeletePreview(styles).installPaletteDeletePreview(ScratchBlocks)`: while a block that would be deleted is dragged over the palette, shades the palette (the category menu and the block list) so the drop is seen to delete. `./palette-delete-preview.css` is its stylesheet |
| `./code-popout` | `startCodePopout(...)`: the page of a popped-out code window. It takes the ticket from `location.hash` and runs the window's code view, target picker and undo and redo |
| `./desktop-code` | `createDesktopCode({host, layoutMenu})`: opens the code of a target in separate desktop windows (up to two at once) through the windows package's surfaces. It returns `desktopCodeEnabled`, `openDesktopCode()` and `attachDesktopCode(context)`; disposing it docks the windows again |
| `./styles.css` | The stylesheet for all of the above |

Load `@kubohiroya/turbowarp-plus-editor-code-views/styles.css` as a global stylesheet, together with the `styles.css` of `@kubohiroya/turbowarp-plus-editor-windows` (0.3.0 or later), whose icon menu, dialog frame and dialog actions these views use. Every dialog of this package opens in that common frame (`createPlusDialog` / `PlusDialogFrame`): the round × in the header is its only close control, Esc does what the × does, a backdrop click does nothing, and the action row puts Cancel on the left and the main action on the right. No view uses `window.alert`, `confirm` or `prompt`.

### What the host passes

`attachCodeWorkspace` and `attachDockedScriptLayout` take `presentationElements(injection)`, which returns the host's elements around the workspace: `wrapper`, `extensionButton` and `watermark`. The docked script layout marks the watermark with `data-code-watermark` and the extension button with `data-code-extension-button`, and the stylesheet hides them by those marks on a hover surface and in an inactive split view.

The free-layout block context menu gets "Edit This Script in a Separate View" and "Open This Script's Call Relations". Choosing an intermediate block or a function call also opens the whole script that contains it. The host connects `scriptEditor: {vm, locale, open(scriptId, blockId, section)}` of `attachFunctionCallMenu` to its existing separate editing pane. `section` is `functions` for "Edit in a separate view" and `calls` for "Open call relations". The left side shows the hat and function list or the call relations focused on the center, and editing happens on the right. The items are not added in the Z/N views, the palette, read-only views or views already being edited separately. A block that calls a function also gets an item that opens the callee. To roll back, disconnect `scriptEditor`.

### Saved code areas

The code pane adapter (`createCodePaneAdapter`) has `serialize(pane, presentation?)` and `deserialize(pane, value)` for the workbench's saved workspace, which the Editor keeps in the SB3. A tab keeps the zoom, scroll position and script view of its code area as `{scale, x, y, scriptView?}`. Without a presentation, `serialize` reads the code area on screen without changing it. `deserialize` checks the shape with `readSavedCodePane` and returns a presentation without the copied controls of the code area, which the preview then draws without them.

React 16.14 or later is supported, because the Editor mounts these views in the GUI's React 16.

`createHorizontalBlockPalette` accepts `showPaletteMenu` (default `true`). Passing `false` omits the trailing ▼ button and its menu while keeping category selection, reordering, and horizontal/vertical layout switching available.

## Verification

Run `npm test` to build the package, run the unit tests, and check that the sources use no React API newer than 16.14.

Run `npm run test:browser` to drive the palette's groups in Chromium with the Editor's own VM and Scratch Blocks, through the minimal editor runtime (`@kubohiroya/turbowarp-plus-editor-test-runtime`): child palettes, pins, reordering, the detached palette and the arrows between scripts. It also drives the arrows between scripts. The arrows can be run on their own with `node --test test/script-arrows.browser.ts`, which verifies folding, the real function editor, the Z/N layouts, themes, moving to another sprite and the isolation of key input, all headless. `TWPE_CHROME_EXECUTABLE` names a Chromium to use instead of Playwright's own.

## License

MPL-2.0. This code moved here from `packages/editor-views` and `packages/editor-ui` in turbowarp-plus-editor. The same author wrote it, and it changed from GPL-3.0 to MPL-2.0 in the move. The provenance audit is in the "Provenance audit (7b)" section (titled 由来の監査（7b） in the Japanese original) of the [migration plan in turbowarp-plus-packages](https://github.com/kubohiroya/turbowarp-plus-packages/blob/main/docs/editor-migration-plan.ja.md).

## Block groups in the palette

Each sprite and the stage can choose which block groups the palette shows: the standard groups and the groups of extensions. In TypeScript terms, the project's `extensions` are package.json and each sprite's setting is a file's import statements.

- The setting belongs to the editor, not to the project's code, and is saved with the same screen state as the tab layout: the `blockPalette` slice of `tw-plus/workspace.json` in an SB3, or `.tw-plus/workspace.json` in a project folder. Sprites are recorded by name, as the tab layout records them, and the stage as `stage`.
- A sprite or stage without a setting shows the standard groups and the groups of the extensions its code uses.
- Hiding a group never hides blocks already in the code; they stay visible and editable.

`./palette-category-visibility`

| Function | What it does |
| --- | --- |
| `createPaletteVisibilityStore({catalog})` | One project's settings, by runtime target ID, so a renamed sprite keeps its setting: `visible`, `set`, `copy` (for a duplicate), `sets`, `addSets`, `capture(targets)` and `apply(value, targets)` for the screen-state slice, and `reset` |
| `paletteScreenStateKey` | The name of the screen-state slice (`blockPalette`) |
| `filterToolboxTree(tree, visible, catalog)` | Removes the categories a target does not show from the parsed toolbox before the palette is drawn. With a catalog, an extension that declares groups is first split into one category per group (`splitExtensionCategories`) |
| `installExtensionPaletteGroups(runtime)`, `extensionPaletteCatalog(runtime._blockInfo)` | Keep the groups each extension declares on the VM's category info, and list the groups of the loaded extensions with the group of each block |
| `usedGroups(target, catalog)`, `groupOfOpcode(opcode, catalog)`, `defaultVisibleGroups(target, extensionGroups, catalog)` | The groups the code uses and how many blocks of each, and the groups shown for a target without a setting |
| `paletteGroupSets(locale, projectSets)` | Standard, Expression, Variables and lists, Basic control, and the project's own sets |
| `attachPaletteMenuButton(menu, getLocale, getItems, onPress?)` | Puts a ▼ button at the end of the category menu (the right end of a horizontal palette, the bottom of a vertical one). Pressing it lists the items the host gives, or with `onPress` calls that instead; the horizontal palette uses it to open the block palette editor (labelled by `blockPaletteEditorLabel`) |

`openBlockPaletteEditor(document, props)` from `./block-palette-editor` opens the block palette editor in the common dialog frame; the maximize button left of the × switches the frame between its large and full sizes. Its three panels are stacked for a horizontal palette and side by side for a vertical one, with splitters between them. The source panel shows each block group with a badge counting its uses in the chosen tab; a click shows its blocks, and a long press drags it to reorder the source or onto a tab. A tab's grid is arranged the same way, with folders opened in place; right-click an item for “Edit label…”, “Display” (always open / opens and closes automatically) and “Remove”, and a tab for “Edit label” and “Remove”. The ＋ speed dial adds a separator, an always-open folder or an auto-opening folder. `applyPaletteLayoutToTree` rearranges the toolbox tree into a layout, and `layoutPaletteOrder` makes reordering and pinning in the palette edit the shown layout. The per-sprite visibility screen was removed in 0.28.0. In a horizontal palette, each group set to be always open gets a block list of its own under its icon (`./kept-open-flyouts`), and space is added after the icon so no two lists overlap. A group placed more than once is drawn once per placement. The first tab, “Standard”, cannot be removed and always holds every block group of the first panel in its order; right-click a tab and choose “Duplicate” to make an editable copy. “Manage extension set”, at the end of the first panel, opens the host's extension library (`onManageExtensions`). In the preview, the 📌 of the drop-down window a group or folder opens is the item's “Display” setting from the grid: pinned is always open, unpinned opens and closes automatically, and each changes the other. The groups inside an auto-opening folder's window open windows of their own, with their own 📌, while the folder stays open. A window that would open past the preview's right edge moves left to fit, so its 📌 and corner stay in reach. A window is resized from its bottom-right corner; each tab keeps the sizes per group (`PaletteLayout.windows`, set with `setLayoutWindow`), so they are saved with the project's metadata, and an always-open group's block list in the palette takes the size it was given. A group set to be always open inside a folder opens its block list under its entry in the folder's child palette, at its saved size, whenever the folder is opened; `attachPaletteCategoryGroups` reports the open child palettes' entries (`entries()`) and takes `inside(node)` for presses that keep them open.

The host installs `@kubohiroya/turbowarp-extension-security-dialog` (0.9.0 or later) and loads its `styles.css`, and registers the store as a screen-state slice.

### Groups inside one extension

An extension can split its blocks into groups that are shown and hidden on their own. It declares them in `getInfo()` and marks each block with `paletteGroup`:

```js
getInfo() {
    return {
        id: 'shapes', name: 'Shapes', color1: '#0fbd8c',
        groups: [{id: 'geometry', name: 'Geometry', color1: '#ff8c1a', color2: '#db6e00', color3: '#c26200'}, {id: 'text', name: 'Text'}],
        blocks: [
            {opcode: 'circle', blockType: 'command', text: 'circle', paletteGroup: 'geometry'},
            {opcode: 'write', blockType: 'command', text: 'write [TEXT]', paletteGroup: 'text', arguments: {/* ... */}},
            {opcode: 'reset', blockType: 'command', text: 'reset'}
        ]
    };
}
```

- Each group is the palette category `shapes/geometry`, named after the group, and the settings name it by that ID. Blocks without `paletteGroup` (or naming a group not declared) stay in the category `shapes`.
- A group's `id` names it in the settings and stays the same in every language; its `name` is what people read. `name` is one text or one per locale, such as `{en: 'Speech\nand text', ja: 'セリフと\n文字'}`: the editor shows the one for its locale, then for its language, then English, then the first. A `\n` starts a new line in the category menu and the settings screen (`resolveGroupName(name, locale)`; pass the locale to `extensionPaletteCatalog`).
- `color1`, `color2`, `color3` and `menuIconURI` of a group are optional, and default to the extension's. A block's own colour wins over its group's.
- A label, separator or button goes with the block after it. The opcodes stay `shapes_circle` and so on, so the SB3 does not change: standard TurboWarp and Scratch ignore `groups` and `paletteGroup` and show one category.
- The host calls `installExtensionPaletteGroups(vm.runtime)` before extensions load, and passes `extensionPaletteCatalog(vm.runtime._blockInfo)` to the store, `filterToolboxTree` and `usedGroups`. The dialog takes the groups of such an extension as `groups` of its entry and shows a checkbox for each inside the extension's row.

A group can be nested in another group of the same extension with `parent`, the `id` of that group. A parent needs no blocks of its own, so a bundle can gather the groups of the extensions it carries under one group:

```js
groups: [
    {id: 'library', name: {en: 'Libraries', ja: 'ライブラリ'}},
    {id: 'assetcache', name: 'Asset Cache', parent: 'library'},
    {id: 'asyncinput', name: 'Async Input', parent: 'library'}
]
```

- For an extension with the ID `kami`, in the palette prepared with `prepareGroupedToolboxTree` (or the groups controller's `prepare`), `kami/library` becomes a category inside the extension's category, holding `kami/assetcache` and `kami/asyncinput`, and opens them as a child palette like any group; groups can be nested more than one level deep. A parent without blocks of its own gets a category as long as a group nested in it has blocks, and it stays in the palette while one of them is shown, even when the parent itself is not chosen.
- `extensionPaletteCatalog` lists each parent before the groups nested in it, gives the nested ones `parent` (the parent's palette ID, such as `kami/library`), and marks a parent without blocks of its own `empty`. A parent with no blocks anywhere under it is left out. `usedGroups` counts the blocks of the nested groups for their parents too, so `defaultVisibleGroups` shows a parent whenever a group nested in it is in use; `paletteGroupLineage(id, catalog)` gives a group and the groups it is nested in.
- The dialog takes `parent` and `empty` with each of the extension's `groups` and indents the nested ones under their parent. The checkbox of an `empty` parent shows or hides all the groups nested in it (half checked when only some are shown), and the parent is chosen exactly when one of them is.
- A `parent` that names no other group of the extension, names the group itself or leads back to it in a cycle is ignored, and the group stays at the top level. `filterToolboxTree` without the grouped palette shows every group with blocks at the top level and leaves out a parent without blocks of its own.

An extension can offer to hide the standard groups it replaces by giving `replacesPaletteGroups: ['variables', 'lists']` in its `getInfo()`: only variables, only lists, or both. It proposes only the standard groups currently shown, when the palette settings show the extension's groups or when the host calls `suggestPaletteReplacements(vm, extensionIds)` after an explicit, successful addition. An approved change is saved in the palette settings of the selected sprite or stage. Opening a project never calls this.

## Division of responsibility with the Editor

The origin of the code migrated from the Editor's own implementation and the licence checks are recorded in [EDITOR-MIGRATION.md](EDITOR-MIGRATION.md).
The public APIs added here import no GUI module; they receive the values, data and callbacks they need from the host.
