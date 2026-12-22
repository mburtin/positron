/*---------------------------------------------------------------------------------------------
 *  Copyright (C) 2026 Posit Software, PBC. All rights reserved.
 *  Licensed under the Elastic License 2.0. See LICENSE.txt for license information.
 *--------------------------------------------------------------------------------------------*/

import './media/quartoDivToolbar.css';
import { ActionBar } from '../../../../base/browser/ui/actionbar/actionbar.js';
import { DropdownMenuActionViewItem } from '../../../../base/browser/ui/dropdown/dropdownActionViewItem.js';
import { Action, IAction, Separator, SubmenuAction } from '../../../../base/common/actions.js';
import { Codicon } from '../../../../base/common/codicons.js';
import { Disposable, DisposableStore } from '../../../../base/common/lifecycle.js';
import { ThemeIcon } from '../../../../base/common/themables.js';
import { ContentWidgetPositionPreference, ICodeEditor, IContentWidget, IContentWidgetPosition } from '../../../../editor/browser/editorBrowser.js';
import { EditorContributionInstantiation, registerEditorContribution } from '../../../../editor/browser/editorExtensions.js';
import { EditorOption } from '../../../../editor/common/config/editorOptions.js';
import { Range } from '../../../../editor/common/core/range.js';
import { localize } from '../../../../nls.js';
import { IContextMenuService } from '../../../../platform/contextview/browser/contextView.js';
import { parseQuarto } from '../common/quartoParser.js';

const DIV_LINE_REGEX = /^(?<indent>[ \t]*)(?<fence>:{3,})(?:[ \t]*\{(?<attrs>[^}]*)\}|[ \t]+(?<bareClass>[a-zA-Z0-9._-]+))?[ \t]*$/;
const CALLOUT_TYPES = ['note', 'tip', 'warning', 'important', 'caution'] as const;
const LAYOUT_NCOL_OPTIONS = ['1', '2', '3', '4'] as const;
const LAYOUT_NROW_OPTIONS = ['1', '2', '3'] as const;
const LAYOUT_VALIGN_OPTIONS = ['top', 'center', 'bottom'] as const;
const CALLOUT_APPEARANCE_OPTIONS = ['simple', 'minimal'] as const;
const COLUMN_WIDTH_OPTIONS = ['25%', '33%', '40%', '50%', '60%', '67%', '75%', '100%'] as const;

interface IParsedDivAttributes {
	ids: string[];
	classes: string[];
	attrs: Map<string, string>;
}

interface IParsedDivLine {
	lineNumber: number;
	indent: string;
	fence: string;
	parsed: IParsedDivAttributes;
}

function parseDivAttributes(raw: string): IParsedDivAttributes {
	const ids: string[] = [];
	const classes: string[] = [];
	const attrs = new Map<string, string>();
	const tokenRegex = /([a-zA-Z_][a-zA-Z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s]+))|([#.][a-zA-Z0-9_-]+)/g;
	let match: RegExpExecArray | null;
	while ((match = tokenRegex.exec(raw)) !== null) {
		if (match[1]) {
			const value = match[2] ?? match[3] ?? match[4] ?? '';
			attrs.set(match[1], value);
		} else if (match[5]) {
			const token = match[5];
			if (token.startsWith('#')) {
				ids.push(token);
			} else {
				classes.push(token);
			}
		}
	}
	return { ids, classes, attrs };
}

function serializeDivAttributes(parsed: IParsedDivAttributes): string {
	const parts: string[] = [...parsed.ids, ...parsed.classes];
	for (const [key, value] of parsed.attrs.entries()) {
		const isNumeric = /^-?\d+(\.\d+)?$/.test(value);
		parts.push(isNumeric ? `${key}=${value}` : `${key}="${value}"`);
	}
	return parts.join(' ');
}

function isInsideCodeOrFrontmatter(text: string, lineIndex: number): boolean {
	const { frontmatter, blocks } = parseQuarto(text);
	if (frontmatter && lineIndex >= frontmatter.location.begin.line && lineIndex <= frontmatter.location.end.line) {
		return true;
	}
	return blocks.some(block => lineIndex >= block.location.begin.line && lineIndex <= block.location.end.line);
}

function parseDivOpeningLine(editor: ICodeEditor, lineNumber: number): IParsedDivLine | undefined {
	const model = editor.getModel();
	if (!model) {
		return undefined;
	}
	const lineText = model.getLineContent(lineNumber);
	const match = lineText.match(DIV_LINE_REGEX);
	if (!match?.groups) {
		return undefined;
	}
	const { indent, fence, attrs, bareClass } = match.groups;

	if (isInsideCodeOrFrontmatter(model.getValue(), lineNumber - 1)) {
		return undefined;
	}

	// A bare `:::` without attributes is only an opening div when there is no open div to close.
	if (attrs === undefined && !bareClass) {
		let depth = 0;
		for (let i = 1; i < lineNumber; i++) {
			const prev = model.getLineContent(i).match(DIV_LINE_REGEX);
			if (!prev?.groups) {
				continue;
			}
			if (prev.groups.attrs !== undefined || prev.groups.bareClass) {
				depth++;
			} else if (depth > 0) {
				depth--;
			}
		}
		if (depth > 0) {
			return undefined;
		}
	}

	const parsed = attrs !== undefined
		? parseDivAttributes(attrs)
		: bareClass
			? { ids: [], classes: [bareClass.startsWith('.') ? bareClass : `.${bareClass}`], attrs: new Map<string, string>() }
			: { ids: [], classes: [], attrs: new Map<string, string>() };

	return { lineNumber, indent, fence, parsed };
}

function getDivKindLabel(parsed: IParsedDivAttributes): { kind: 'layout' | 'callout' | 'columns' | 'column' | 'tabset' | 'div'; label: string } {
	const calloutClass = parsed.classes.find(c => c.startsWith('.callout-'));
	if (calloutClass) {
		return { kind: 'callout', label: localize('quarto.div.callout', 'Callout') };
	}
	if (parsed.classes.includes('.panel-tabset')) {
		return { kind: 'tabset', label: localize('quarto.div.tabset', 'Tabset') };
	}
	if (parsed.classes.includes('.columns')) {
		return { kind: 'columns', label: localize('quarto.div.columns', 'Columns') };
	}
	if (parsed.classes.includes('.column')) {
		return { kind: 'column', label: localize('quarto.div.column', 'Column') };
	}
	if (parsed.attrs.has('layout-ncol') || parsed.attrs.has('layout-nrow') || parsed.attrs.has('layout-valign') || parsed.attrs.has('layout')) {
		return { kind: 'layout', label: localize('quarto.div.layout', 'Layout') };
	}
	return { kind: 'div', label: localize('quarto.div.generic', 'Div') };
}

class DivMenuViewItem extends DropdownMenuActionViewItem {
	protected override renderLabel(element: HTMLElement): null {
		const chevron = element.ownerDocument.createElement('span');
		chevron.className = ThemeIcon.asClassName(Codicon.chevronDown);
		chevron.setAttribute('aria-hidden', 'true');
		element.classList.add('quarto-div-toolbar-menu');
		element.append(this.action.label, chevron);
		return null;
	}
}

class QuartoDivToolbarWidget extends Disposable implements IContentWidget {
	private readonly _domNode: HTMLElement;
	private readonly _bar: ActionBar;
	private readonly _actionDisposables = this._register(new DisposableStore());
	private _lineNumber = 1;
	private _visible = false;

	constructor(
		private readonly _editor: ICodeEditor,
		private readonly _contextMenuService: IContextMenuService,
	) {
		super();
		this._domNode = _editor.getContainerDomNode().ownerDocument.createElement('div');
		this._domNode.className = 'quarto-div-toolbar';
		this._domNode.style.display = 'none';
		this._bar = this._register(new ActionBar(this._domNode, {
			ariaLabel: localize('quarto.divToolbar.ariaLabel', 'Quarto Div Block Options'),
			actionViewItemProvider: action => action instanceof SubmenuAction
				? new DivMenuViewItem(action, action.actions, this._contextMenuService)
				: undefined,
		}));
	}

	getId(): string {
		return 'quarto.divToolbar.widget';
	}

	getDomNode(): HTMLElement {
		return this._domNode;
	}

	getPosition(): IContentWidgetPosition | null {
		if (!this._visible) {
			return null;
		}
		return {
			position: { lineNumber: this._lineNumber, column: 1 },
			preference: [ContentWidgetPositionPreference.ABOVE, ContentWidgetPositionPreference.BELOW],
		};
	}

	hide(): void {
		if (!this._visible) {
			return;
		}
		this._visible = false;
		this._domNode.style.display = 'none';
		this._bar.clear();
		this._actionDisposables.clear();
		this._editor.layoutContentWidget(this);
	}

	show(divLine: IParsedDivLine): void {
		this._lineNumber = divLine.lineNumber;
		this._visible = true;
		this._domNode.style.display = 'inline-flex';
		this._bar.clear();
		this._actionDisposables.clear();
		this._bar.push(this._buildActions(divLine), { icon: false, label: true });
		this._editor.layoutContentWidget(this);
	}

	private _applyEdit(divLine: IParsedDivLine, updater: (parsed: IParsedDivAttributes) => void): void {
		const model = this._editor.getModel();
		if (!model) {
			return;
		}
		const nextParsed: IParsedDivAttributes = {
			ids: [...divLine.parsed.ids],
			classes: [...divLine.parsed.classes],
			attrs: new Map(divLine.parsed.attrs),
		};
		updater(nextParsed);
		const serialized = serializeDivAttributes(nextParsed);
		const nextLineText = serialized
			? `${divLine.indent}${divLine.fence} {${serialized}}`
			: `${divLine.indent}${divLine.fence}`;
		const maxCol = model.getLineMaxColumn(divLine.lineNumber);
		this._editor.pushUndoStop();
		this._editor.executeEdits('quarto.divToolbar', [{
			range: new Range(divLine.lineNumber, 1, divLine.lineNumber, maxCol),
			text: nextLineText,
		}]);
		this._editor.pushUndoStop();
		this._editor.focus();
	}

	private _makeAction(id: string, label: string, run: () => void, cssClass?: string): IAction {
		const act = this._actionDisposables.add(new Action(id, label, cssClass, true, run));
		return act;
	}

	private _makeOptionMenu(id: string, label: string, currentValue: string | undefined, values: readonly string[], onSelect: (value: string | undefined) => void): SubmenuAction {
		const items: IAction[] = [
			this._makeAction(`${id}.none`, currentValue === undefined ? `✓ ${localize('quarto.div.none', 'None')}` : localize('quarto.div.none', 'None'), () => onSelect(undefined)),
			...values.map(val => this._makeAction(`${id}.${val}`, currentValue === val ? `✓ ${val}` : val, () => onSelect(val))),
		];
		return new SubmenuAction(id, label, items);
	}

	private _buildActions(divLine: IParsedDivLine): IAction[] {
		const { parsed } = divLine;
		const { kind, label: kindLabel } = getDivKindLabel(parsed);
		const actions: IAction[] = [];

		// Block type selector.
		const typeMenu = new SubmenuAction('quarto.div.type', kindLabel, [
			this._makeAction('quarto.div.type.layout', localize('quarto.div.layout', 'Layout'), () => this._applyEdit(divLine, p => {
				p.classes = p.classes.filter(c => !c.startsWith('.callout-') && c !== '.columns' && c !== '.column' && c !== '.panel-tabset');
				p.attrs.delete('collapse');
				p.attrs.delete('appearance');
				if (!p.attrs.has('layout-ncol') && !p.attrs.has('layout-nrow')) {
					p.attrs.set('layout-ncol', '2');
				}
			})),
			this._makeAction('quarto.div.type.callout', localize('quarto.div.callout', 'Callout'), () => this._applyEdit(divLine, p => {
				p.classes = p.classes.filter(c => !c.startsWith('.callout-') && c !== '.columns' && c !== '.column' && c !== '.panel-tabset');
				p.classes.push('.callout-note');
				p.attrs.delete('layout-ncol');
				p.attrs.delete('layout-nrow');
				p.attrs.delete('layout-valign');
			})),
			this._makeAction('quarto.div.type.columns', localize('quarto.div.columns', 'Columns'), () => this._applyEdit(divLine, p => {
				p.classes = p.classes.filter(c => !c.startsWith('.callout-') && c !== '.column' && c !== '.panel-tabset');
				if (!p.classes.includes('.columns')) {
					p.classes.push('.columns');
				}
			})),
			this._makeAction('quarto.div.type.column', localize('quarto.div.column', 'Column'), () => this._applyEdit(divLine, p => {
				p.classes = p.classes.filter(c => !c.startsWith('.callout-') && c !== '.columns' && c !== '.panel-tabset');
				if (!p.classes.includes('.column')) {
					p.classes.push('.column');
				}
				if (!p.attrs.has('width')) {
					p.attrs.set('width', '50%');
				}
			})),
			this._makeAction('quarto.div.type.tabset', localize('quarto.div.tabset', 'Tabset'), () => this._applyEdit(divLine, p => {
				p.classes = p.classes.filter(c => !c.startsWith('.callout-') && c !== '.columns' && c !== '.column');
				if (!p.classes.includes('.panel-tabset')) {
					p.classes.push('.panel-tabset');
				}
			})),
		]);
		actions.push(typeMenu);

		const optionActions: IAction[] = [];

		// Contextual options for the active block type.
		if (kind === 'layout' || kind === 'div') {
			const ncol = parsed.attrs.get('layout-ncol');
			const nrow = parsed.attrs.get('layout-nrow');
			const valign = parsed.attrs.get('layout-valign');
			optionActions.push(this._makeOptionMenu(
				'quarto.div.ncol',
				ncol ? `ncol: ${ncol}` : 'ncol',
				ncol,
				LAYOUT_NCOL_OPTIONS,
				val => this._applyEdit(divLine, p => val ? p.attrs.set('layout-ncol', val) : p.attrs.delete('layout-ncol')),
			));
			optionActions.push(this._makeOptionMenu(
				'quarto.div.valign',
				valign ? `valign: ${valign}` : 'valign',
				valign,
				LAYOUT_VALIGN_OPTIONS,
				val => this._applyEdit(divLine, p => val ? p.attrs.set('layout-valign', val) : p.attrs.delete('layout-valign')),
			));
			optionActions.push(this._makeOptionMenu(
				'quarto.div.nrow',
				nrow ? `nrow: ${nrow}` : 'nrow',
				nrow,
				LAYOUT_NROW_OPTIONS,
				val => this._applyEdit(divLine, p => val ? p.attrs.set('layout-nrow', val) : p.attrs.delete('layout-nrow')),
			));
		} else if (kind === 'callout') {
			const currentCallout = parsed.classes.find(c => c.startsWith('.callout-'))?.slice('.callout-'.length) ?? 'note';
			optionActions.push(this._makeOptionMenu(
				'quarto.div.calloutType',
				currentCallout,
				currentCallout,
				CALLOUT_TYPES,
				val => this._applyEdit(divLine, p => {
					p.classes = p.classes.filter(c => !c.startsWith('.callout-'));
					p.classes.push(`.callout-${val ?? 'note'}`);
				}),
			));
			const appearance = parsed.attrs.get('appearance');
			optionActions.push(this._makeOptionMenu(
				'quarto.div.appearance',
				appearance ? `appearance: ${appearance}` : 'appearance',
				appearance,
				CALLOUT_APPEARANCE_OPTIONS,
				val => this._applyEdit(divLine, p => val ? p.attrs.set('appearance', val) : p.attrs.delete('appearance')),
			));
			const collapsed = parsed.attrs.get('collapse') === 'true';
			const collapseAction = this._actionDisposables.add(new Action(
				'quarto.div.collapse',
				collapsed ? '✓ collapse' : 'collapse',
				collapsed ? 'quarto-div-toolbar-toggle checked' : 'quarto-div-toolbar-toggle',
				true,
				() => this._applyEdit(divLine, p => collapsed ? p.attrs.delete('collapse') : p.attrs.set('collapse', 'true')),
			));
			collapseAction.checked = collapsed;
			optionActions.push(collapseAction);
		} else if (kind === 'column') {
			const width = parsed.attrs.get('width');
			optionActions.push(this._makeOptionMenu(
				'quarto.div.width',
				width ? `width: ${width}` : 'width',
				width,
				COLUMN_WIDTH_OPTIONS,
				val => this._applyEdit(divLine, p => val ? p.attrs.set('width', val) : p.attrs.delete('width')),
			));
		}

		if (optionActions.length > 0) {
			actions.push(new Separator(), ...optionActions);
		}

		return actions;
	}
}

/**
 * Floating options bubble shown above a Quarto fenced div opening line (`::: ...`)
 * when the cursor is on that line.
 */
class QuartoDivToolbarController extends Disposable {
	static readonly ID = 'editor.contrib.quartoDivToolbar';

	private readonly _widget: QuartoDivToolbarWidget;

	constructor(
		private readonly _editor: ICodeEditor,
		@IContextMenuService contextMenuService: IContextMenuService,
	) {
		super();
		if (this._editor.isSimpleWidget || this._editor.getOption(EditorOption.inDiffEditor)) {
			this._widget = undefined!;
			return;
		}
		this._widget = this._register(new QuartoDivToolbarWidget(this._editor, contextMenuService));
		this._editor.addContentWidget(this._widget);
		this._register({ dispose: () => this._editor.removeContentWidget(this._widget) });

		this._register(this._editor.onDidChangeCursorPosition(() => this._update()));
		this._register(this._editor.onDidChangeModel(() => this._update()));
		this._register(this._editor.onDidChangeModelLanguage(() => this._update()));
		this._register(this._editor.onDidChangeModelContent(() => this._update()));
		this._register(this._editor.onDidChangeConfiguration(e => {
			if (e.hasChanged(EditorOption.readOnly)) {
				this._update();
			}
		}));
		this._update();
	}

	private _update(): void {
		if (this._editor.getModel()?.getLanguageId() !== 'quarto' || this._editor.getOption(EditorOption.readOnly)) {
			this._widget.hide();
			return;
		}
		const position = this._editor.getPosition();
		if (!position) {
			this._widget.hide();
			return;
		}
		const divLine = parseDivOpeningLine(this._editor, position.lineNumber);
		if (divLine) {
			this._widget.show(divLine);
		} else {
			this._widget.hide();
		}
	}
}

registerEditorContribution(QuartoDivToolbarController.ID, QuartoDivToolbarController, EditorContributionInstantiation.AfterFirstRender);
