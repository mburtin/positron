/*---------------------------------------------------------------------------------------------
 *  Copyright (C) 2026 Posit Software, PBC. All rights reserved.
 *  Licensed under the Elastic License 2.0. See LICENSE.txt for license information.
 *--------------------------------------------------------------------------------------------*/

import { isHTMLElement } from '../../../../base/browser/dom.js';
import { Disposable, toDisposable } from '../../../../base/common/lifecycle.js';
import { ICodeEditor, IOverlayWidget } from '../../../../editor/browser/editorBrowser.js';
import { Range } from '../../../../editor/common/core/range.js';
import { IModelDeltaDecoration, TrackedRangeStickiness } from '../../../../editor/common/model.js';
import { getIconClassesForLanguageId } from '../../../../editor/common/services/getIconClasses.js';
import { GGSQL_ICON_BASE64, PYTHON_ICON_BASE64, R_ICON_BASE64 } from '../../../services/positronDataConnections/common/languageIcons.js';
import { IQuartoDocumentModel } from '../common/quartoTypes.js';
import './media/quartoSourceCells.css';

const frameInset = 6;
const overlayWidthProperty = '--quarto-cell-overlay-width';
const sourceCellClass = 'quarto-source-cells';

const languageLogos: ReadonlyMap<string, string> = new Map([
	['r', R_ICON_BASE64],
	['python', PYTHON_ICON_BASE64],
	['ggsql', GGSQL_ICON_BASE64],
]);

/** Draw viewport-width frames without changing the editable Markdown or its line wrapping. */
export class QuartoCellFrames extends Disposable implements IOverlayWidget {
	private readonly _editorContainer: HTMLElement;
	private readonly _node: HTMLElement;
	private readonly _fences;
	private readonly _hiddenLines = new Set<number>();

	constructor(
		private readonly _editor: ICodeEditor,
		private readonly _model: IQuartoDocumentModel,
	) {
		super();
		this._editorContainer = this._editor.getContainerDomNode();
		this._node = this._editorContainer.ownerDocument.createElement('div');
		this._fences = this._editor.createDecorationsCollection();
		this._node.className = 'quarto-cell-frames show-file-icons';
		this._node.setAttribute('aria-hidden', 'true');
		// Monaco replaces the class list of its inner view on focus and theme changes.
		this._editorContainer.classList.add(sourceCellClass);
		this._editor.addOverlayWidget(this);
		this._register(toDisposable(() => {
			this._fences.clear();
			this._editorContainer.style.removeProperty(overlayWidthProperty);
			this._editorContainer.classList.remove(sourceCellClass);
			this._editor.removeOverlayWidget(this);
		}));
		this._register(this._model.onDidParse(() => this._refreshFrames()));
		this._register(this._editor.onDidScrollChange(() => this._render()));
		this._register(this._editor.onDidLayoutChange(() => this._render()));
		this._register(this._editor.onDidChangeViewZones(() => this._render()));
		this._register(this._editor.onDidChangeHiddenAreas(() => this._render()));
		this._register(this._editor.onDidChangeCursorSelection(e => {
			const previous = e.oldSelections;
			const current = [e.selection, ...e.secondarySelections];
			if (previous && previous.length === current.length && current.every((s, i) =>
				s.startLineNumber === previous[i].startLineNumber && s.endLineNumber === previous[i].endLineNumber)) {
				return;
			}
			// Moving between code lines only changes the frame, not the decorations.
			const affected = previous ? [...previous, ...current] : current;
			const touches = (line: number) => affected.some(s => s.startLineNumber <= line && line <= s.endLineNumber);
			if (!previous || this._model.cells.some(cell => touches(cell.startLine) || touches(cell.endLine))) {
				this._updateFences();
			}
			this._render();
		}));
		this._refreshFrames();
	}

	getId(): string { return 'quarto-cell-frames'; }
	getDomNode(): HTMLElement { return this._node; }
	getPosition(): null { return null; }

	private _refreshFrames(): void {
		this._updateFences();
		this._render();
	}

	/** Preserve the source and hit targets. Reveal any fence being edited or selected. */
	private _updateFences(): void {
		const model = this._editor.getModel();
		if (!model) {
			return;
		}
		const selections = this._editor.getSelections() ?? [];
		const selected = (line: number) => selections.some(s => s.startLineNumber <= line && line <= s.endLineNumber);
		const decorations: IModelDeltaDecoration[] = [];
		this._hiddenLines.clear();
		const hide = (line: number, start: number, end: number) => decorations.push({
			range: new Range(line, start, line, end),
			options: {
				description: 'quarto-cell-fence',
				inlineClassName: 'quarto-cell-fence',
				stickiness: TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
			},
		});
		for (const cell of this._model.cells) {
			const { startLine, endLine, language, options } = cell;
			// Parsing is debounced. Never conceal ordinary text at a stale position.
			if (endLine > model.getLineCount()) {
				continue;
			}
			// Mark the corresponding Monaco overlay rows, including wrapped lines.
			decorations.push({
				range: new Range(startLine, 1, endLine, model.getLineMaxColumn(endLine)),
				options: { description: 'quarto-cell-line', className: 'quarto-cell-line', isWholeLine: true },
			});
			const header = model.getLineContent(startLine).trimEnd();
			const prefix = '```{' + language;
			if (!selected(startLine) && header.toLowerCase().startsWith(prefix) && header.endsWith('}') &&
				header.slice(prefix.length, -1).trim() === options) {
				hide(startLine, 1, header.length + 1);
				this._hiddenLines.add(startLine);
			}
			if (!selected(endLine) && model.getLineContent(endLine).trimEnd() === '```') {
				hide(endLine, 1, 4);
				this._hiddenLines.add(endLine);
			}
		}
		this._fences.set(decorations);
	}

	private _render(): void {
		const layout = this._editor.getLayoutInfo();
		const scrollTop = this._editor.getScrollTop();
		const cursorLine = this._editor.getPosition()?.lineNumber;
		const ranges = this._editor.getVisibleRangesPlusViewportAboveBelow();
		const frameWidth = Math.max(0, layout.contentWidth - layout.verticalScrollbarWidth);
		this._node.style.left = `${layout.contentLeft - frameInset}px`;
		this._node.style.width = `${frameWidth}px`;

		// Overlay rows scroll with the text and start at contentLeft, whereas
		// the frame stays fixed and extends into the gutter. Leave its 1px border clear.
		const overlayWidth = frameWidth - frameInset - 1 + this._editor.getScrollLeft();
		this._editorContainer.style.setProperty(overlayWidthProperty, `${Math.max(0, overlayWidth)}px`);

		// Reuse only the visible frames. Measure the actual fences so wrapped
		// lines contribute to the height and inline outputs below stay outside.
		let count = 0;
		for (const cell of this._model.cells) {
			if (cell.endLine > (this._editor.getModel()?.getLineCount() ?? 0) ||
				!ranges.some(range => range.startLineNumber <= cell.endLine && range.endLineNumber >= cell.startLine)) {
				continue;
			}
			// A hidden fence contributes half a line of padding. Expand the
			// frame around visible source when editing or selecting a fence.
			let top = this._editor.getTopForLineNumber(cell.startLine);
			let bottom = this._editor.getBottomForLineNumber(cell.endLine);
			if (this._hiddenLines.has(cell.startLine)) {
				top = Math.round((top + this._editor.getBottomForLineNumber(cell.startLine)) / 2);
			}
			if (this._hiddenLines.has(cell.endLine)) {
				bottom = Math.round((bottom + this._editor.getTopForLineNumber(cell.endLine)) / 2);
			}
			top -= scrollTop;
			bottom -= scrollTop;
			if (bottom <= 0 || top >= layout.height || bottom <= top) {
				continue;
			}
			const frame = this._node.children[count++] ?? this._node.appendChild(this._node.ownerDocument.createElement('div'));
			if (isHTMLElement(frame)) {
				frame.classList.add('quarto-cell-frame');
				if (frame.dataset.language !== cell.language) {
					frame.dataset.language = cell.language;
					const logo = languageLogos.get(cell.language);
					const icon = this._node.ownerDocument.createElement('span');
					icon.className = 'quarto-cell-language';
					if (logo) {
						icon.style.backgroundImage = `url(data:image/svg+xml;base64,${logo})`;
					} else {
						icon.classList.add(...getIconClassesForLanguageId(cell.language));
					}
					frame.replaceChildren(icon);
				}
				frame.classList.toggle('active', cursorLine !== undefined && cursorLine >= cell.startLine && cursorLine <= cell.endLine);
				frame.style.top = `${top}px`;
				frame.style.height = `${bottom - top}px`;
			}
		}
		while (this._node.childElementCount > count) {
			this._node.lastElementChild?.remove();
		}
	}
}
