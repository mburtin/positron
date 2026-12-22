/*---------------------------------------------------------------------------------------------
 *  Copyright (C) 2026 Posit Software, PBC. All rights reserved.
 *  Licensed under the Elastic License 2.0. See LICENSE.txt for license information.
 *--------------------------------------------------------------------------------------------*/

import './media/quartoSourceFormattingToolbar.css';
import { ActionBar } from '../../../../base/browser/ui/actionbar/actionbar.js';
import { DropdownMenuActionViewItem } from '../../../../base/browser/ui/dropdown/dropdownActionViewItem.js';
import { Action, IAction, Separator, SubmenuAction } from '../../../../base/common/actions.js';
import { Codicon } from '../../../../base/common/codicons.js';
import { Disposable, DisposableStore, MutableDisposable } from '../../../../base/common/lifecycle.js';
import { ThemeIcon } from '../../../../base/common/themables.js';
import { ICodeEditor } from '../../../../editor/browser/editorBrowser.js';
import { EditorContributionInstantiation, registerEditorContribution } from '../../../../editor/browser/editorExtensions.js';
import { EditorOption } from '../../../../editor/common/config/editorOptions.js';
import { Range } from '../../../../editor/common/core/range.js';
import { SnippetController2 } from '../../../../editor/contrib/snippet/browser/snippetController2.js';
import { localize } from '../../../../nls.js';
import { ICommandService } from '../../../../platform/commands/common/commands.js';
import { IContextMenuService } from '../../../../platform/contextview/browser/contextView.js';
import { parseQuarto } from '../common/quartoParser.js';

const toolbarHeight = 28;
const headingPrefix = /^(?<indent>[ \t]*)(?:#{1,6}(?:[ \t]+|$))?/;
const listPrefix = /^(?<indent>[ \t]*)(?:(?<marker>[-+*]|\d+[.)])[ \t]+)?/;

/** Render the named dropdowns from the visual editor using workbench menus. */
class FormattingMenuViewItem extends DropdownMenuActionViewItem {
	protected override renderLabel(element: HTMLElement): null {
		const chevron = element.ownerDocument.createElement('span');
		chevron.className = ThemeIcon.asClassName(Codicon.chevronDown);
		chevron.setAttribute('aria-hidden', 'true');
		element.classList.add('quarto-formatting-menu');
		element.append(this.action.label, chevron);
		return null;
	}
}

/** Adapts the visual editor's document toolbar to the Quarto source editor. */
class QuartoSourceFormattingToolbar extends Disposable {
	static readonly ID = 'editor.contrib.quartoSourceFormattingToolbar';

	private readonly _toolbar = this._register(new MutableDisposable<DisposableStore>());

	constructor(
		private readonly _editor: ICodeEditor,
		@ICommandService private readonly _commandService: ICommandService,
		@IContextMenuService private readonly _contextMenuService: IContextMenuService,
	) {
		super();
		if (this._editor.isSimpleWidget || this._editor.getOption(EditorOption.inDiffEditor)) {
			return;
		}
		this._register(this._editor.onDidChangeModel(() => this._update()));
		this._register(this._editor.onDidChangeModelLanguage(() => this._update()));
		this._register(this._editor.onDidChangeConfiguration(event => {
			if (event.hasChanged(EditorOption.readOnly)) {
				this._update();
			}
		}));
		this._update();
	}

	private _update(): void {
		const visible = this._editor.getModel()?.getLanguageId() === 'quarto' && !this._editor.getOption(EditorOption.readOnly);
		if (visible === !!this._toolbar.value) {
			return;
		}
		if (visible) {
			const store = new DisposableStore();
			this._toolbar.value = store;
			const container = this._editor.getContainerDomNode();
			const row = container.ownerDocument.createElement('div');
			row.className = 'quarto-source-formatting-toolbar';
			row.style.height = `${toolbarHeight}px`;
			store.add(this._editor.addTopWidget(row, toolbarHeight));
			const bar = store.add(new ActionBar(row, {
				ariaLabel: localize('quarto.sourceToolbar', 'Quarto Formatting'),
				actionViewItemProvider: action => action instanceof SubmenuAction
					? new FormattingMenuViewItem(action, action.actions, this._contextMenuService)
					: undefined,
			}));
			bar.push(this._createActions(store), { icon: true, label: false });
		} else {
			this._toolbar.clear();
		}
	}

	private _createActions(store: DisposableStore): IAction[] {
		const action = (id: string, label: string, icon: ThemeIcon | undefined, run: () => void | Promise<void>) =>
			store.add(new Action(id, label, icon && ThemeIcon.asClassName(icon), true, async () => {
				if (this._isProseSelection()) {
					this._editor.focus();
					await run();
				}
			}));
		const extensionAction = (id: string, label: string, icon: ThemeIcon) =>
			action(id, label, icon, () => this._commandService.executeCommand<void>(id));
		const snippetAction = (id: string, label: string, snippet: string, icon?: ThemeIcon) =>
			action(id, label, icon, () => SnippetController2.get(this._editor)?.insert(snippet));

		const bold = extensionAction('quarto.toggleBold', localize('quarto.sourceToolbar.bold', 'Bold'), Codicon.bold);
		const italic = extensionAction('quarto.toggleItalic', localize('quarto.sourceToolbar.italic', 'Italic'), Codicon.italic);
		const code = extensionAction('quarto.toggleCode', localize('quarto.sourceToolbar.code', 'Inline Code'), Codicon.code);
		const bullets = action('quarto.sourceToolbar.bullets', localize('quarto.sourceToolbar.bullets', 'Bulleted List'), Codicon.listUnordered, () => this._formatList(false));
		const numbering = action('quarto.sourceToolbar.numbering', localize('quarto.sourceToolbar.numbering', 'Numbered List'), Codicon.listOrdered, () => this._formatList(true));
		const link = snippetAction('quarto.sourceToolbar.link', localize('quarto.sourceToolbar.link', 'Insert Link'), '[${1:${TM_SELECTED_TEXT}}](${2})$0', Codicon.link);
		const image = snippetAction('quarto.sourceToolbar.image', localize('quarto.sourceToolbar.image', 'Insert Image'), '![${1:${TM_SELECTED_TEXT}}](${2})$0', Codicon.fileMedia);
		const codeBlock = snippetAction('quarto.sourceToolbar.codeBlock', localize('quarto.sourceToolbar.codeBlock', 'Code Block'), '```\n${TM_SELECTED_TEXT}$0\n```');
		const table = snippetAction('quarto.sourceToolbar.table', localize('quarto.sourceToolbar.insertTable', 'Insert Table'), '\n| ${1} | ${2} |\n| --- | --- |\n| ${3} | ${4} |\n$0');
		const normal = action('quarto.sourceToolbar.paragraph', localize('quarto.sourceToolbar.paragraph', 'Normal'), undefined, () => this._formatHeading(0));
		const headings = Array.from({ length: 6 }, (_, index) => {
			const level = index + 1;
			return action(`quarto.sourceToolbar.heading${level}`, localize('quarto.sourceToolbar.heading', 'Heading {0}', level), undefined, () => this._formatHeading(level));
		});

		return Separator.join(
			[new SubmenuAction('quarto.sourceToolbar.style', normal.label, Separator.join([normal, ...headings], [codeBlock]))],
			[bold, italic, code],
			[bullets, numbering],
			[link, image],
			[
				new SubmenuAction('quarto.sourceToolbar.format', localize('quarto.sourceToolbar.format', 'Format'), Separator.join([bold, italic, code], [bullets, numbering])),
				new SubmenuAction('quarto.sourceToolbar.insert', localize('quarto.sourceToolbar.insert', 'Insert'), [link, image, codeBlock, table]),
				new SubmenuAction('quarto.sourceToolbar.tableMenu', localize('quarto.sourceToolbar.table', 'Table'), [table]),
			],
		);
	}

	private _isProseSelection(): boolean {
		const model = this._editor.getModel();
		if (model?.getLanguageId() !== 'quarto' || this._editor.getOption(EditorOption.readOnly)) {
			return false;
		}
		const { frontmatter, blocks } = parseQuarto(model.getValue());
		const locations = frontmatter ? [frontmatter.location, ...blocks.map(block => block.location)] : blocks.map(block => block.location);
		return !!this._editor.getSelections()?.every(selection => !locations.some(location =>
			selection.startLineNumber <= location.end.line + 1 && selection.endLineNumber >= location.begin.line + 1));
	}

	private _formatHeading(level: number): void {
		const lineNumbers = new Set(this._editor.getSelections()?.map(selection => selection.startLineNumber));
		this._replaceLinePrefixes(lineNumbers, headingPrefix, () => level ? '#'.repeat(level) + ' ' : '');
	}

	private _formatList(ordered: boolean): void {
		const lineNumbers = new Set<number>();
		for (const selection of this._editor.getSelections() ?? []) {
			const endLine = !selection.isEmpty() && selection.endColumn === 1 ? selection.endLineNumber - 1 : selection.endLineNumber;
			for (let line = selection.startLineNumber; line <= endLine; line++) {
				lineNumbers.add(line);
			}
		}
		const model = this._editor.getModel();
		const alreadyList = [...lineNumbers].every(line => {
			const marker = model?.getLineContent(line).match(listPrefix)?.groups?.marker;
			return marker && (/^\d/.test(marker) === ordered);
		});
		this._replaceLinePrefixes(lineNumbers, listPrefix, index => alreadyList ? '' : ordered ? `${index + 1}. ` : '- ');
	}

	private _replaceLinePrefixes(lineNumbers: ReadonlySet<number>, pattern: RegExp, prefix: (index: number) => string): void {
		const model = this._editor.getModel();
		if (!model || !lineNumbers.size) {
			return;
		}
		const edits = [...lineNumbers].sort((a, b) => a - b).map((line, index) => {
			const previous = model.getLineContent(line).match(pattern)!;
			return {
				range: new Range(line, 1, line, previous[0].length + 1),
				text: previous.groups!.indent + prefix(index),
			};
		});
		this._editor.pushUndoStop();
		this._editor.executeEdits('quarto.sourceToolbar', edits);
		this._editor.pushUndoStop();
	}
}

registerEditorContribution(QuartoSourceFormattingToolbar.ID, QuartoSourceFormattingToolbar, EditorContributionInstantiation.AfterFirstRender);
