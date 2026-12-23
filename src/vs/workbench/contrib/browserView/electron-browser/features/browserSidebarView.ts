/*---------------------------------------------------------------------------------------------
 *  Copyright (C) 2026 Posit Software, PBC. All rights reserved.
 *  Licensed under the Elastic License 2.0. See LICENSE.txt for license information.
 *--------------------------------------------------------------------------------------------*/

import '../media/browserSidebar.css';
import { localize, localize2 } from '../../../../../nls.js';
import { $, clearNode } from '../../../../../base/browser/dom.js';
import { ActionBar } from '../../../../../base/browser/ui/actionbar/actionbar.js';
import { IListRenderer, IListVirtualDelegate } from '../../../../../base/browser/ui/list/list.js';
import { IAction, toAction } from '../../../../../base/common/actions.js';
import { Codicon } from '../../../../../base/common/codicons.js';
import { Emitter } from '../../../../../base/common/event.js';
import { Disposable, DisposableStore } from '../../../../../base/common/lifecycle.js';
import { ThemeIcon } from '../../../../../base/common/themables.js';
import { URI } from '../../../../../base/common/uri.js';
import { Action2, MenuId, registerAction2 } from '../../../../../platform/actions/common/actions.js';
import { BrowserViewCommandId } from '../../../../../platform/browserView/common/browserView.js';
import { ICommandService } from '../../../../../platform/commands/common/commands.js';
import { IConfigurationService } from '../../../../../platform/configuration/common/configuration.js';
import { ContextKeyExpr, IContextKeyService } from '../../../../../platform/contextkey/common/contextkey.js';
import { IContextMenuService } from '../../../../../platform/contextview/browser/contextView.js';
import { IHoverService } from '../../../../../platform/hover/browser/hover.js';
import { SyncDescriptor } from '../../../../../platform/instantiation/common/descriptors.js';
import { IInstantiationService, ServicesAccessor } from '../../../../../platform/instantiation/common/instantiation.js';
import { IKeybindingService } from '../../../../../platform/keybinding/common/keybinding.js';
import { WorkbenchList } from '../../../../../platform/list/browser/listService.js';
import { IOpenerService } from '../../../../../platform/opener/common/opener.js';
import { IQuickInputService } from '../../../../../platform/quickinput/common/quickInput.js';
import { Registry } from '../../../../../platform/registry/common/platform.js';
import { IStorageService, StorageScope, StorageTarget } from '../../../../../platform/storage/common/storage.js';
import { IThemeService } from '../../../../../platform/theme/common/themeService.js';
import { IViewPaneOptions, ViewPane } from '../../../../browser/parts/views/viewPane.js';
import { ViewPaneContainer } from '../../../../browser/parts/views/viewPaneContainer.js';
import { Extensions as ViewContainerExtensions, IViewContainersRegistry, IViewDescriptorService, IViewsRegistry, ViewContainer, ViewContainerLocation } from '../../../../common/views.js';
import { GroupsOrder, IEditorGroup, IEditorGroupsService } from '../../../../services/editor/common/editorGroupsService.js';
import { IEditorService } from '../../../../services/editor/common/editorService.js';
import { BrowserEditorInput } from '../../common/browserEditorInput.js';
import { IBrowserViewWorkbenchService, normalizeBrowserViewUrl } from '../../common/browserView.js';
import { BROWSER_FAVORITES_STORAGE_KEY } from './browserFavoritesFeature.js';

export const BROWSER_VIEW_CONTAINER_ID = 'workbench.view.browser';
export const BROWSER_OPEN_PAGES_VIEW_ID = 'workbench.view.browser.openPages';
export const BROWSER_FAVORITES_VIEW_ID = 'workbench.view.browser.favorites';

const BROWSER_ROW_HEIGHT = 24;

interface IOpenPageItem {
	readonly editor: BrowserEditorInput;
	readonly group: IEditorGroup;
}

interface IFavoriteItem {
	readonly url: string;
	readonly matchingPage?: IOpenPageItem;
}

interface IBrowserRowTemplate {
	readonly root: HTMLElement;
	readonly icon: HTMLElement;
	readonly label: HTMLElement;
	readonly description: HTMLElement;
	readonly actionsContainer: HTMLElement;
	readonly actionBar: ActionBar;
	readonly disposables: DisposableStore;
}

function loadFavoriteUrls(storageService: IStorageService): string[] {
	const raw = storageService.get(BROWSER_FAVORITES_STORAGE_KEY, StorageScope.WORKSPACE);
	if (!raw) {
		return [];
	}
	try {
		const parsed: unknown = JSON.parse(raw);
		return Array.isArray(parsed) ? parsed.filter((u): u is string => typeof u === 'string') : [];
	} catch {
		return [];
	}
}

function saveFavoriteUrls(storageService: IStorageService, urls: Iterable<string>): void {
	storageService.store(
		BROWSER_FAVORITES_STORAGE_KEY,
		JSON.stringify([...urls]),
		StorageScope.WORKSPACE,
		StorageTarget.USER,
	);
}

function toggleFavoriteUrl(storageService: IStorageService, url: string): void {
	const urls = new Set(loadFavoriteUrls(storageService));
	if (urls.has(url)) {
		urls.delete(url);
	} else {
		urls.add(url);
	}
	saveFavoriteUrls(storageService, urls);
}

function removeFavoriteUrl(storageService: IStorageService, url: string): void {
	const urls = new Set(loadFavoriteUrls(storageService));
	if (urls.delete(url)) {
		saveFavoriteUrls(storageService, urls);
	}
}

function addFavoriteUrl(storageService: IStorageService, url: string): void {
	const urls = new Set(loadFavoriteUrls(storageService));
	urls.add(url);
	saveFavoriteUrls(storageService, urls);
}

function collectOpenBrowserPages(editorGroupsService: IEditorGroupsService): IOpenPageItem[] {
	const items: IOpenPageItem[] = [];
	for (const group of editorGroupsService.getGroups(GroupsOrder.GRID_APPEARANCE)) {
		for (const editor of group.editors) {
			if (editor instanceof BrowserEditorInput) {
				items.push({ editor, group });
			}
		}
	}
	return items;
}

function formatFavoriteLabel(url: string): string {
	try {
		const parsed = new URL(url);
		const path = parsed.pathname === '/' ? '' : parsed.pathname;
		return `${parsed.host}${path}`;
	} catch {
		return url;
	}
}

function renderIcon(container: HTMLElement, icon: URI | ThemeIcon | undefined, fallback: ThemeIcon): void {
	clearNode(container);
	if (icon instanceof URI) {
		const img = document.createElement('img');
		img.src = icon.toString(true);
		img.alt = '';
		img.addEventListener('error', () => {
			clearNode(container);
			const fallbackEl = $(ThemeIcon.asCSSSelector(fallback));
			container.appendChild(fallbackEl);
		}, { once: true });
		container.appendChild(img);
	} else {
		const el = $(ThemeIcon.asCSSSelector(icon ?? fallback));
		container.appendChild(el);
	}
}

class BrowserSidebarRowDelegate<T> implements IListVirtualDelegate<T> {
	getHeight(): number {
		return BROWSER_ROW_HEIGHT;
	}

	getTemplateId(): string {
		return 'browserSidebarRow';
	}
}

class BrowserOpenPagesRenderer implements IListRenderer<IOpenPageItem, IBrowserRowTemplate> {
	readonly templateId = 'browserSidebarRow';

	constructor(
		private readonly _storageService: IStorageService,
		private readonly _isFavorite: (url: string) => boolean,
	) { }

	renderTemplate(container: HTMLElement): IBrowserRowTemplate {
		const disposables = new DisposableStore();
		const root = $('.browser-sidebar-item');
		const icon = $('.browser-sidebar-item-icon');
		const text = $('.browser-sidebar-item-text');
		const label = $('span.browser-sidebar-item-label');
		const description = $('span.browser-sidebar-item-description');
		const actionsContainer = $('.browser-sidebar-item-actions');
		const actionBar = disposables.add(new ActionBar(actionsContainer));

		text.append(label, description);
		root.append(icon, text, actionsContainer);
		container.appendChild(root);

		return { root, icon, label, description, actionsContainer, actionBar, disposables };
	}

	renderElement(element: IOpenPageItem, _index: number, template: IBrowserRowTemplate): void {
		const { editor } = element;
		const url = editor.url;
		const favorited = !!url && this._isFavorite(url);

		renderIcon(template.icon, editor.getIcon(), Codicon.globe);
		template.label.textContent = editor.getName();
		template.description.textContent = editor.getDescription() ?? '';
		template.root.title = url || editor.getName();

		template.actionBar.clear();
		const actions: IAction[] = [];
		if (url) {
			actions.push(toAction({
				id: 'browser.sidebar.toggleFavorite',
				label: favorited
					? localize('browser.sidebar.removeFavorite', "Remove from Favorites")
					: localize('browser.sidebar.addFavorite', "Add to Favorites"),
				class: ThemeIcon.asClassName(favorited ? Codicon.starFull : Codicon.star),
				run: () => toggleFavoriteUrl(this._storageService, url),
			}));
		}
		actions.push(toAction({
			id: 'browser.sidebar.closeTab',
			label: localize('browser.sidebar.closePage', "Close"),
			class: ThemeIcon.asClassName(Codicon.close),
			run: () => {
				element.group.closeEditor(editor);
			},
		}));
		template.actionBar.push(actions, { icon: true, label: false });
		template.actionsContainer.classList.toggle('has-persistent-action', favorited);
	}

	disposeTemplate(template: IBrowserRowTemplate): void {
		template.disposables.dispose();
	}
}

class BrowserFavoritesRenderer implements IListRenderer<IFavoriteItem, IBrowserRowTemplate> {
	readonly templateId = 'browserSidebarRow';

	constructor(
		private readonly _storageService: IStorageService,
	) { }

	renderTemplate(container: HTMLElement): IBrowserRowTemplate {
		const disposables = new DisposableStore();
		const root = $('.browser-sidebar-item');
		const icon = $('.browser-sidebar-item-icon');
		const text = $('.browser-sidebar-item-text');
		const label = $('span.browser-sidebar-item-label');
		const description = $('span.browser-sidebar-item-description');
		const actionsContainer = $('.browser-sidebar-item-actions');
		const actionBar = disposables.add(new ActionBar(actionsContainer));

		text.append(label, description);
		root.append(icon, text, actionsContainer);
		container.appendChild(root);

		return { root, icon, label, description, actionsContainer, actionBar, disposables };
	}

	renderElement(element: IFavoriteItem, _index: number, template: IBrowserRowTemplate): void {
		const { url, matchingPage } = element;
		const icon = matchingPage?.editor.getIcon();

		renderIcon(template.icon, icon, Codicon.starFull);
		template.label.textContent = matchingPage ? matchingPage.editor.getName() : formatFavoriteLabel(url);
		template.description.textContent = url;
		template.root.title = url;

		template.actionBar.clear();
		template.actionBar.push([
			toAction({
				id: 'browser.sidebar.removeFavorite',
				label: localize('browser.sidebar.removeFavorite', "Remove from Favorites"),
				class: ThemeIcon.asClassName(Codicon.trash),
				run: () => removeFavoriteUrl(this._storageService, url),
			}),
		], { icon: true, label: false });
		template.actionsContainer.classList.remove('has-persistent-action');
	}

	disposeTemplate(template: IBrowserRowTemplate): void {
		template.disposables.dispose();
	}
}

/**
 * Shared reactive event source for the Browser sidebar's Open Pages and Favorites views.
 */
class BrowserSidebarRefreshSignal extends Disposable {
	private readonly _onDidChange = this._register(new Emitter<void>());
	readonly onDidChange = this._onDidChange.event;

	private readonly _editorListeners = this._register(new DisposableStore());
	private readonly _groupListeners = this._register(new DisposableStore());

	constructor(
		@IBrowserViewWorkbenchService browserViewService: IBrowserViewWorkbenchService,
		@IEditorGroupsService private readonly _editorGroupsService: IEditorGroupsService,
		@IStorageService storageService: IStorageService,
	) {
		super();

		this._register(browserViewService.onDidChangeBrowserViews(() => {
			this._trackOpenEditors();
			this._onDidChange.fire();
		}));

		const storageListenerStore = this._register(new DisposableStore());
		this._register(storageService.onDidChangeValue(StorageScope.WORKSPACE, BROWSER_FAVORITES_STORAGE_KEY, storageListenerStore)(() => {
			this._onDidChange.fire();
		}));

		this._register(this._editorGroupsService.onDidAddGroup(() => {
			this._trackGroups();
			this._trackOpenEditors();
			this._onDidChange.fire();
		}));
		this._register(this._editorGroupsService.onDidRemoveGroup(() => {
			this._trackGroups();
			this._trackOpenEditors();
			this._onDidChange.fire();
		}));

		this._trackGroups();
		this._trackOpenEditors();
	}

	private _trackGroups(): void {
		this._groupListeners.clear();
		for (const group of this._editorGroupsService.getGroups(GroupsOrder.GRID_APPEARANCE)) {
			this._groupListeners.add(group.onDidModelChange(() => {
				this._trackOpenEditors();
				this._onDidChange.fire();
			}));
		}
	}

	private _trackOpenEditors(): void {
		this._editorListeners.clear();
		for (const { editor } of collectOpenBrowserPages(this._editorGroupsService)) {
			this._editorListeners.add(editor.onDidChangeLabel(() => this._onDidChange.fire()));
		}
	}
}

export class BrowserOpenPagesViewPane extends ViewPane {
	private _list: WorkbenchList<IOpenPageItem> | undefined;
	private _favorites = new Set<string>();
	private _refreshSignal: BrowserSidebarRefreshSignal | undefined;

	constructor(
		options: IViewPaneOptions,
		@IKeybindingService keybindingService: IKeybindingService,
		@IContextMenuService contextMenuService: IContextMenuService,
		@IConfigurationService configurationService: IConfigurationService,
		@IContextKeyService contextKeyService: IContextKeyService,
		@IViewDescriptorService viewDescriptorService: IViewDescriptorService,
		@IInstantiationService instantiationService: IInstantiationService,
		@IOpenerService openerService: IOpenerService,
		@IThemeService themeService: IThemeService,
		@IHoverService hoverService: IHoverService,
		@IEditorGroupsService private readonly _editorGroupsService: IEditorGroupsService,
		@IStorageService private readonly _storageService: IStorageService,
	) {
		super(options, keybindingService, contextMenuService, configurationService, contextKeyService, viewDescriptorService, instantiationService, openerService, themeService, hoverService);
	}

	protected override renderBody(container: HTMLElement): void {
		super.renderBody(container);
		container.classList.add('browser-sidebar-list');

		this._favorites = new Set(loadFavoriteUrls(this._storageService));
		const renderer = new BrowserOpenPagesRenderer(this._storageService, url => this._favorites.has(url));
		this._list = this.instantiationService.createInstance(
			WorkbenchList,
			'BrowserOpenPages',
			container,
			new BrowserSidebarRowDelegate<IOpenPageItem>(),
			[renderer],
			{
				identityProvider: { getId: (item: IOpenPageItem) => item.editor.id },
				overrideStyles: this.getLocationBasedColors().listOverrideStyles,
				openOnSingleClick: true,
			},
		) as WorkbenchList<IOpenPageItem>;
		this._register(this._list);

		this._register(this._list.onDidOpen(e => {
			if (e.element) {
				void e.element.group.openEditor(e.element.editor);
			}
		}));

		this._refreshSignal = this._register(this.instantiationService.createInstance(BrowserSidebarRefreshSignal));
		this._register(this._refreshSignal.onDidChange(() => this.refresh()));
		this.refresh();
	}

	protected override layoutBody(height: number, width: number): void {
		super.layoutBody(height, width);
		this._list?.layout(height, width);
	}

	refresh(): void {
		if (!this._list) {
			return;
		}
		this._favorites = new Set(loadFavoriteUrls(this._storageService));
		const pages = collectOpenBrowserPages(this._editorGroupsService);
		this._list.splice(0, this._list.length, pages);
	}
}

export class BrowserFavoritesViewPane extends ViewPane {
	private _list: WorkbenchList<IFavoriteItem> | undefined;
	private _refreshSignal: BrowserSidebarRefreshSignal | undefined;

	constructor(
		options: IViewPaneOptions,
		@IKeybindingService keybindingService: IKeybindingService,
		@IContextMenuService contextMenuService: IContextMenuService,
		@IConfigurationService configurationService: IConfigurationService,
		@IContextKeyService contextKeyService: IContextKeyService,
		@IViewDescriptorService viewDescriptorService: IViewDescriptorService,
		@IInstantiationService instantiationService: IInstantiationService,
		@IOpenerService openerService: IOpenerService,
		@IThemeService themeService: IThemeService,
		@IHoverService hoverService: IHoverService,
		@IEditorGroupsService private readonly _editorGroupsService: IEditorGroupsService,
		@IStorageService private readonly _storageService: IStorageService,
		@ICommandService private readonly _commandService: ICommandService,
	) {
		super(options, keybindingService, contextMenuService, configurationService, contextKeyService, viewDescriptorService, instantiationService, openerService, themeService, hoverService);
	}

	protected override renderBody(container: HTMLElement): void {
		super.renderBody(container);
		container.classList.add('browser-sidebar-list');

		const renderer = new BrowserFavoritesRenderer(this._storageService);
		this._list = this.instantiationService.createInstance(
			WorkbenchList,
			'BrowserFavorites',
			container,
			new BrowserSidebarRowDelegate<IFavoriteItem>(),
			[renderer],
			{
				identityProvider: { getId: (item: IFavoriteItem) => item.url },
				overrideStyles: this.getLocationBasedColors().listOverrideStyles,
				openOnSingleClick: true,
			},
		) as WorkbenchList<IFavoriteItem>;
		this._register(this._list);

		this._register(this._list.onDidOpen(e => {
			if (!e.element) {
				return;
			}
			if (e.element.matchingPage) {
				void e.element.matchingPage.group.openEditor(e.element.matchingPage.editor);
			} else {
				void this._commandService.executeCommand(BrowserViewCommandId.Open, e.element.url);
			}
		}));

		this._refreshSignal = this._register(this.instantiationService.createInstance(BrowserSidebarRefreshSignal));
		this._register(this._refreshSignal.onDidChange(() => this.refresh()));
		this.refresh();
	}

	protected override layoutBody(height: number, width: number): void {
		super.layoutBody(height, width);
		this._list?.layout(height, width);
	}

	refresh(): void {
		if (!this._list) {
			return;
		}
		const openPages = collectOpenBrowserPages(this._editorGroupsService);
		const byUrl = new Map<string, IOpenPageItem>();
		for (const page of openPages) {
			if (page.editor.url && !byUrl.has(page.editor.url)) {
				byUrl.set(page.editor.url, page);
			}
		}
		const favorites: IFavoriteItem[] = loadFavoriteUrls(this._storageService).map(url => ({
			url,
			matchingPage: byUrl.get(url),
		}));
		this._list.splice(0, this._list.length, favorites);
	}
}

const BROWSER_VIEW_CONTAINER: ViewContainer = Registry.as<IViewContainersRegistry>(
	ViewContainerExtensions.ViewContainersRegistry
).registerViewContainer(
	{
		id: BROWSER_VIEW_CONTAINER_ID,
		title: localize2('browser.sidebar.title', "Browser"),
		icon: Codicon.globe,
		ctorDescriptor: new SyncDescriptor(ViewPaneContainer, [BROWSER_VIEW_CONTAINER_ID, { mergeViewWithContainerWhenSingleView: false }]),
		storageId: BROWSER_VIEW_CONTAINER_ID,
		hideIfEmpty: false,
	},
	ViewContainerLocation.Sidebar,
	{
		isDefault: false,
	}
);

const viewsRegistry = Registry.as<IViewsRegistry>(ViewContainerExtensions.ViewsRegistry);

viewsRegistry.registerViews([
	{
		id: BROWSER_OPEN_PAGES_VIEW_ID,
		name: localize2('browser.sidebar.openPages', "Open Pages"),
		ctorDescriptor: new SyncDescriptor(BrowserOpenPagesViewPane),
		canToggleVisibility: true,
		canMoveView: true,
		containerIcon: Codicon.globe,
		order: 1,
	},
	{
		id: BROWSER_FAVORITES_VIEW_ID,
		name: localize2('browser.sidebar.favorites', "Favorites"),
		ctorDescriptor: new SyncDescriptor(BrowserFavoritesViewPane),
		canToggleVisibility: true,
		canMoveView: true,
		containerIcon: Codicon.starFull,
		order: 2,
	},
], BROWSER_VIEW_CONTAINER);

// -- View title actions -------------------------------------------------------

class NewBrowserTabFromSidebarAction extends Action2 {
	constructor() {
		super({
			id: 'browser.sidebar.newTab',
			title: localize2('browser.sidebar.newTab', "New Browser Tab"),
			icon: Codicon.add,
			menu: {
				id: MenuId.ViewTitle,
				when: ContextKeyExpr.equals('view', BROWSER_OPEN_PAGES_VIEW_ID),
				group: 'navigation',
				order: 1,
			},
		});
	}

	async run(accessor: ServicesAccessor): Promise<void> {
		await accessor.get(ICommandService).executeCommand(BrowserViewCommandId.Open);
	}
}

class AddBrowserFavoriteAction extends Action2 {
	constructor() {
		super({
			id: 'browser.sidebar.addFavorite',
			title: localize2('browser.sidebar.addFavoriteTitle', "Add Favorite"),
			icon: Codicon.add,
			menu: {
				id: MenuId.ViewTitle,
				when: ContextKeyExpr.equals('view', BROWSER_FAVORITES_VIEW_ID),
				group: 'navigation',
				order: 1,
			},
		});
	}

	async run(accessor: ServicesAccessor): Promise<void> {
		const quickInputService = accessor.get(IQuickInputService);
		const storageService = accessor.get(IStorageService);
		const editorService = accessor.get(IEditorService);

		const activeUrl = editorService.activeEditor instanceof BrowserEditorInput
			? editorService.activeEditor.url ?? ''
			: '';

		const input = await quickInputService.input({
			title: localize('browser.sidebar.addFavoritePromptTitle', "Add Browser Favorite"),
			prompt: localize('browser.sidebar.addFavoritePrompt', "Enter a URL to add to Favorites"),
			placeHolder: 'https://example.com',
			value: activeUrl,
			validateInput: async value => {
				const trimmed = value.trim();
				if (!trimmed) {
					return localize('browser.sidebar.emptyUrl', "URL cannot be empty");
				}
				return normalizeBrowserViewUrl(trimmed) ? undefined : localize('browser.sidebar.invalidUrl', "Enter a valid URL");
			},
		});
		if (!input) {
			return;
		}
		const normalized = normalizeBrowserViewUrl(input.trim());
		if (normalized) {
			addFavoriteUrl(storageService, normalized);
		}
	}
}

registerAction2(NewBrowserTabFromSidebarAction);
registerAction2(AddBrowserFavoriteAction);
