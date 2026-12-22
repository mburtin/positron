/*---------------------------------------------------------------------------------------------
 *  Copyright (C) 2026 Posit Software, PBC. All rights reserved.
 *  Licensed under the Elastic License 2.0. See LICENSE.txt for license information.
 *--------------------------------------------------------------------------------------------*/

import './media/quartoSourceOutline.css';
import { $, clearNode } from '../../../../base/browser/dom.js';
import { RunOnceScheduler } from '../../../../base/common/async.js';
import { Codicon } from '../../../../base/common/codicons.js';
import { Disposable, DisposableStore, MutableDisposable } from '../../../../base/common/lifecycle.js';
import { ThemeIcon } from '../../../../base/common/themables.js';
import { ICodeEditor } from '../../../../editor/browser/editorBrowser.js';
import { EditorContributionInstantiation, registerEditorContribution } from '../../../../editor/browser/editorExtensions.js';
import { EditorOption } from '../../../../editor/common/config/editorOptions.js';
import { ScrollType } from '../../../../editor/common/editorCommon.js';
import { localize } from '../../../../nls.js';
import { IStorageService, StorageScope, StorageTarget } from '../../../../platform/storage/common/storage.js';
import { parseQuarto } from '../common/quartoParser.js';

const OUTLINE_EXPANDED_WIDTH = 220;
const OUTLINE_COLLAPSED_WIDTH = 30;
const OUTLINE_COLLAPSED_STORAGE_KEY = 'quarto.sourceOutline.collapsed';
const HEADING_REGEX = /^(#{1,3})[ \t]+(.+?)(?:[ \t]+#*)?$/;

interface IOutlineNode {
	readonly id: string;
	readonly level: number;
	readonly label: string;
	readonly lineNumber: number; // 1-indexed
	readonly children: IOutlineNode[];
}

function buildQuartoOutline(text: string): IOutlineNode[] {
	const { frontmatter, blocks, lines } = parseQuarto(text);
	const ignoredLines = new Set<number>();

	if (frontmatter) {
		for (let l = frontmatter.location.begin.line; l <= frontmatter.location.end.line; l++) {
			ignoredLines.add(l);
		}
	}
	for (const block of blocks) {
		for (let l = block.location.begin.line; l <= block.location.end.line; l++) {
			ignoredLines.add(l);
		}
	}

	const roots: IOutlineNode[] = [];
	const stack: IOutlineNode[] = [];

	for (let i = 0; i < lines.length; i++) {
		if (ignoredLines.has(i)) {
			continue;
		}
		const match = lines[i].match(HEADING_REGEX);
		if (!match) {
			continue;
		}
		const level = match[1].length;
		const label = match[2].replace(/\s*\{[^}]*\}\s*$/, '').trim() || match[2].trim();
		const headingNode: IOutlineNode = {
			id: `heading:${i}:${level}:${label}`,
			level,
			label,
			lineNumber: i + 1,
			children: [],
		};
		while (stack.length > 0 && stack[stack.length - 1].level >= level) {
			stack.pop();
		}
		if (stack.length > 0) {
			stack[stack.length - 1].children.push(headingNode);
		} else {
			roots.push(headingNode);
		}
		stack.push(headingNode);
	}

	return roots;
}

function findActiveNodeId(nodes: readonly IOutlineNode[], lineNumber: number): string | undefined {
	let bestLine = -1;
	let bestId: string | undefined;
	const visit = (list: readonly IOutlineNode[]) => {
		for (const node of list) {
			if (node.lineNumber <= lineNumber && node.lineNumber >= bestLine) {
				bestLine = node.lineNumber;
				bestId = node.id;
			}
			if (node.children.length > 0) {
				visit(node.children);
			}
		}
	};
	visit(nodes);
	return bestId;
}

/**
 * Collapsible document outline docked on the left of the Quarto source editor,
 * mirroring the visual editor's Outline panel.
 */
class QuartoSourceOutline extends Disposable {
	static readonly ID = 'editor.contrib.quartoSourceOutline';

	private readonly _panel = this._register(new MutableDisposable<DisposableStore>());
	private _leftWidget: { updateWidth(width: number): void; dispose(): void } | undefined;
	private _root: HTMLElement | undefined;
	private _treeContainer: HTMLElement | undefined;
	private _nodes: IOutlineNode[] = [];
	private readonly _collapsedHeadings = new Set<string>();
	private _collapsed = false;
	private _activeNodeId: string | undefined;

	private readonly _refreshScheduler = this._register(new RunOnceScheduler(() => this._refreshOutline(), 150));

	constructor(
		private readonly _editor: ICodeEditor,
		@IStorageService private readonly _storageService: IStorageService,
	) {
		super();
		if (this._editor.isSimpleWidget || this._editor.getOption(EditorOption.inDiffEditor)) {
			return;
		}
		this._collapsed = this._storageService.getBoolean(OUTLINE_COLLAPSED_STORAGE_KEY, StorageScope.PROFILE, false);

		this._register(this._editor.onDidChangeModel(() => this._updateVisibility()));
		this._register(this._editor.onDidChangeModelLanguage(() => this._updateVisibility()));
		this._register(this._editor.onDidChangeModelContent(() => {
			if (this._panel.value) {
				this._refreshScheduler.schedule();
			}
		}));
		this._register(this._editor.onDidChangeCursorPosition(() => {
			if (this._panel.value && !this._collapsed) {
				this._updateActiveHighlight();
			}
		}));

		this._updateVisibility();
	}

	private _updateVisibility(): void {
		const visible = this._editor.getModel()?.getLanguageId() === 'quarto';
		if (visible === !!this._panel.value) {
			if (visible) {
				this._refreshOutline();
			}
			return;
		}
		if (visible) {
			const store = new DisposableStore();
			this._panel.value = store;

			const root = $('.quarto-source-outline');
			this._root = root;
			this._leftWidget = this._editor.addLeftWidget(root, this._collapsed ? OUTLINE_COLLAPSED_WIDTH : OUTLINE_EXPANDED_WIDTH);
			store.add({
				dispose: () => {
					this._leftWidget?.dispose();
					this._leftWidget = undefined;
					this._root = undefined;
					this._treeContainer = undefined;
				}
			});
			this._renderChrome();
			this._refreshOutline();
		} else {
			this._panel.clear();
		}
	}

	private _toggleCollapsed(): void {
		this._collapsed = !this._collapsed;
		this._storageService.store(OUTLINE_COLLAPSED_STORAGE_KEY, this._collapsed, StorageScope.PROFILE, StorageTarget.USER);
		this._leftWidget?.updateWidth(this._collapsed ? OUTLINE_COLLAPSED_WIDTH : OUTLINE_EXPANDED_WIDTH);
		this._renderChrome();
		if (!this._collapsed) {
			this._renderTree();
			this._updateActiveHighlight();
		}
	}

	private _renderChrome(): void {
		const root = this._root;
		if (!root) {
			return;
		}
		clearNode(root);
		root.classList.toggle('collapsed', this._collapsed);

		if (this._collapsed) {
			const expandBtn = $('button.quarto-source-outline-toggle');
			expandBtn.setAttribute('type', 'button');
			expandBtn.title = localize('quarto.sourceOutline.expand', 'Show Outline');
			expandBtn.setAttribute('aria-label', expandBtn.title);
			expandBtn.appendChild($(ThemeIcon.asCSSSelector(Codicon.listFlat)));
			expandBtn.addEventListener('click', () => this._toggleCollapsed());
			root.appendChild(expandBtn);
			this._treeContainer = undefined;
			return;
		}

		const header = $('.quarto-source-outline-header');
		const titleGroup = $('.quarto-source-outline-title-group');
		titleGroup.appendChild($(ThemeIcon.asCSSSelector(Codicon.listFlat)));
		const title = $('span');
		title.textContent = localize('quarto.sourceOutline.title', 'Outline');
		titleGroup.appendChild(title);

		const collapseBtn = $('button.quarto-source-outline-toggle');
		collapseBtn.setAttribute('type', 'button');
		collapseBtn.title = localize('quarto.sourceOutline.collapse', 'Hide Outline');
		collapseBtn.setAttribute('aria-label', collapseBtn.title);
		collapseBtn.appendChild($(ThemeIcon.asCSSSelector(Codicon.chevronLeft)));
		collapseBtn.addEventListener('click', () => this._toggleCollapsed());

		header.append(titleGroup, collapseBtn);

		const treeContainer = $('.quarto-source-outline-tree');
		treeContainer.setAttribute('role', 'tree');
		treeContainer.setAttribute('aria-label', localize('quarto.sourceOutline.title', 'Outline'));
		this._treeContainer = treeContainer;

		root.append(header, treeContainer);
	}

	private _refreshOutline(): void {
		const model = this._editor.getModel();
		if (!model || model.getLanguageId() !== 'quarto') {
			return;
		}
		this._nodes = buildQuartoOutline(model.getValue());
		if (!this._collapsed) {
			this._renderTree();
			this._updateActiveHighlight();
		}
	}

	private _renderTree(): void {
		const container = this._treeContainer;
		if (!container) {
			return;
		}
		clearNode(container);

		if (this._nodes.length === 0) {
			const empty = $('.quarto-source-outline-empty');
			empty.textContent = localize('quarto.sourceOutline.empty', 'No headings');
			container.appendChild(empty);
			return;
		}

		const renderList = (nodes: readonly IOutlineNode[], depth: number) => {
			for (const node of nodes) {
				const row = $('.quarto-source-outline-item');
				row.setAttribute('role', 'treeitem');
				row.setAttribute('aria-level', String(depth + 1));
				row.dataset.nodeId = node.id;
				row.style.paddingLeft = `${6 + depth * 12}px`;
				if (node.id === this._activeNodeId) {
					row.classList.add('active');
				}

				const hasChildren = node.children.length > 0;
				const isCollapsed = hasChildren && this._collapsedHeadings.has(node.id);
				if (hasChildren) {
					row.setAttribute('aria-expanded', String(!isCollapsed));
					const chevron = $('span.quarto-source-outline-chevron');
					if (isCollapsed) {
						chevron.classList.add('collapsed');
					}
					chevron.appendChild($(ThemeIcon.asCSSSelector(Codicon.chevronDown)));
					chevron.addEventListener('click', e => {
						e.stopPropagation();
						if (this._collapsedHeadings.has(node.id)) {
							this._collapsedHeadings.delete(node.id);
						} else {
							this._collapsedHeadings.add(node.id);
						}
						this._renderTree();
					});
					row.appendChild(chevron);
				} else {
					row.appendChild($('span.quarto-source-outline-chevron-spacer'));
				}

				const label = $('span.quarto-source-outline-label');
				label.textContent = node.label;
				row.appendChild(label);
				row.title = `${node.label} (line ${node.lineNumber})`;

				row.addEventListener('click', () => {
					this._editor.revealLineInCenter(node.lineNumber, ScrollType.Smooth);
					this._editor.setPosition({ lineNumber: node.lineNumber, column: 1 });
					this._editor.focus();
				});

				container.appendChild(row);
				if (hasChildren && !isCollapsed) {
					renderList(node.children, depth + 1);
				}
			}
		};

		renderList(this._nodes, 0);
	}

	private _updateActiveHighlight(): void {
		const line = this._editor.getPosition()?.lineNumber ?? 1;
		const nextActive = findActiveNodeId(this._nodes, line);
		if (nextActive === this._activeNodeId) {
			return;
		}
		this._activeNodeId = nextActive;
		if (!this._treeContainer) {
			return;
		}
		for (const el of this._treeContainer.querySelectorAll<HTMLElement>('.quarto-source-outline-item')) {
			el.classList.toggle('active', el.dataset.nodeId === nextActive);
		}
	}
}

registerEditorContribution(QuartoSourceOutline.ID, QuartoSourceOutline, EditorContributionInstantiation.AfterFirstRender);
