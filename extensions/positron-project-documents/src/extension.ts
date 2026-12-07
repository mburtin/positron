/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { posix } from 'node:path';
import * as vscode from 'vscode';
import { chooseProjectFolder, descriptionFile, moveProjectFile, statIfExists, validateName } from './fileActions';
import { quartoConfigPattern, quartoExcludePattern, readQuartoBooks } from './quartoBooks';

const commandPrefix = 'positron.projectDocuments';
const quartoPattern = '**/*.[qQ][mM][dD]';
const imageExtensions = new Set([
	'.avif', '.bmp', '.gif', '.ico', '.jpe', '.jpeg', '.jpg', '.png', '.svg', '.tif', '.tiff', '.webp',
]);
const views = [
	{
		id: 'data',
		include: '[dD][aA][tT][aA]/**',
		watch: [`{[dD][aA][tT][aA],[dD][aA][tT][aA]/**,${descriptionFile}}`],
	},
	{
		id: 'results',
		include: '[rR][eE][sS][uU][lL][tT][sS]/**',
		watch: ['{[rR][eE][sS][uU][lL][tT][sS],[rR][eE][sS][uU][lL][tT][sS]/**}'],
	},
	{
		id: 'quarto',
		include: quartoPattern,
		watch: [quartoPattern, quartoConfigPattern],
		exclude: quartoExcludePattern,
	},
] as const;

type DocumentView = typeof views[number];

interface Section {
	readonly kind: 'section';
	readonly id: string;
	readonly label: string;
	readonly uri: vscode.Uri;
	readonly project: vscode.WorkspaceFolder;
	readonly children: DocumentNode[];
	readonly expanded: boolean;
	readonly book?: boolean;
}

interface DocumentFile {
	readonly kind: 'file';
	readonly id: string;
	readonly label: string;
	readonly uri: vscode.Uri;
	readonly project: vscode.WorkspaceFolder;
	readonly viewId: DocumentView['id'];
	readonly path: string;
	readonly description?: string;
}

type DocumentNode = Section | DocumentFile;

const collator = new Intl.Collator(undefined, { numeric: true });

export function activate(context: vscode.ExtensionContext): void {
	const providers = views.map(view => {
		const provider = new DocumentTree(view, context.workspaceState);
		context.subscriptions.push(
			provider,
			vscode.window.createTreeView(`positron-project-documents.${view.id}`, {
				treeDataProvider: provider,
				dragAndDropController: provider,
			}),
			vscode.commands.registerCommand(`${commandPrefix}.${view.id}.newSection`, (section?: Section) =>
				runFileAction(() => provider.createSection(section))),
		);
		return provider;
	});

	context.subscriptions.push(
		vscode.workspace.onDidChangeWorkspaceFolders(() => providers.forEach(provider => provider.workspaceFoldersChanged())),
		vscode.workspace.onDidChangeConfiguration(event => {
			if (event.affectsConfiguration('files.exclude')) {
				providers.forEach(provider => provider.refresh());
			}
		}),
		vscode.commands.registerCommand(`${commandPrefix}.refresh`, () => providers.forEach(provider => provider.refresh())),
		vscode.commands.registerCommand(`${commandPrefix}.editDescriptions`, editDescriptions),
		vscode.commands.registerCommand(`${commandPrefix}.rename`, (file?: DocumentFile) =>
			runFileAction(async () => {
				if (file?.kind === 'file') {
					await providers.find(provider => provider.id === file.viewId)?.rename(file);
				}
			})),
		vscode.commands.registerCommand(`${commandPrefix}.showDescription`, async (file: DocumentFile | undefined) => {
			if (file?.description) {
				await vscode.window.showInformationMessage(file.path, { modal: true, detail: file.description });
			}
		}),
	);
}

class DocumentTree implements vscode.TreeDataProvider<DocumentNode>, vscode.TreeDragAndDropController<DocumentNode>, vscode.Disposable {
	private readonly changes = new vscode.EventEmitter<void>();
	readonly onDidChangeTreeData = this.changes.event;
	readonly dragMimeTypes: readonly string[];
	readonly dropMimeTypes: readonly string[];

	private watchers: vscode.Disposable;
	private pendingRefresh: ReturnType<typeof setTimeout> | undefined;
	private readonly sectionsKey: string;
	private readonly createdSections: Set<string>;

	constructor(private readonly view: DocumentView, private readonly state: vscode.Memento) {
		this.dragMimeTypes = this.dropMimeTypes = [`application/vnd.code.tree.positron-project-documents.${view.id}`];
		this.sectionsKey = `sections.${view.id}`;
		this.createdSections = new Set(state.get<string[]>(this.sectionsKey, []));
		this.watchers = this.watchWorkspaceFolders();
	}

	get id(): DocumentView['id'] {
		return this.view.id;
	}

	dispose(): void {
		clearTimeout(this.pendingRefresh);
		this.watchers.dispose();
		this.changes.dispose();
	}

	workspaceFoldersChanged(): void {
		this.watchers.dispose();
		this.watchers = this.watchWorkspaceFolders();
		this.refresh();
	}

	refresh(): void {
		clearTimeout(this.pendingRefresh);
		this.changes.fire();
	}

	async createSection(section?: Section): Promise<void> {
		const selectedSection = section?.kind === 'section' ? section : undefined;
		const project = selectedSection?.project ?? await chooseProjectFolder();
		if (!project) {
			return;
		}
		const parent = selectedSection && selectedSection.uri.toString() !== project.uri.toString()
			? selectedSection.uri
			: await this.chooseSectionRoot(project);
		if (!parent) {
			return;
		}
		const name = await vscode.window.showInputBox({
			title: vscode.l10n.t("New Section"),
			prompt: vscode.l10n.t("Enter a folder name"),
			validateInput: validateName,
		});
		if (!name) {
			return;
		}
		const uri = vscode.Uri.joinPath(parent, name);
		if (await statIfExists(uri)) {
			throw new Error(vscode.l10n.t("An item named {0} already exists in this folder.", name));
		}
		await vscode.workspace.fs.createDirectory(uri);
		this.createdSections.add(uri.toString());
		await this.state.update(this.sectionsKey, [...this.createdSections]);
		this.refresh();
	}

	async rename(file: DocumentFile): Promise<void> {
		const extension = posix.extname(file.label);
		const name = await vscode.window.showInputBox({
			title: vscode.l10n.t("Rename {0}", file.label),
			value: file.label,
			valueSelection: [0, file.label.length - extension.length],
			validateInput: name => validateName(name) ?? (this.acceptsFile(name)
				? undefined
				: vscode.l10n.t("Use a file extension supported by this view.")),
		});
		if (name && name !== file.label) {
			await this.relocate(file, vscode.Uri.joinPath(file.uri, '..', name));
		}
	}

	handleDrag(source: readonly DocumentNode[], dataTransfer: vscode.DataTransfer): void {
		const file = source[0];
		if (file?.kind === 'file') {
			dataTransfer.set(this.dragMimeTypes[0], new vscode.DataTransferItem(file));
		}
	}

	async handleDrop(target: DocumentNode | undefined, dataTransfer: vscode.DataTransfer, token: vscode.CancellationToken): Promise<void> {
		const file = dataTransfer.get(this.dropMimeTypes[0])?.value as DocumentFile | undefined;
		if (token.isCancellationRequested || file?.kind !== 'file' || file.viewId !== this.view.id || target?.kind === 'file') {
			return;
		}
		const projectUri = file.project.uri.toString();
		if (target && target.project.uri.toString() !== projectUri) {
			return;
		}
		const directory = target?.uri ?? file.project.uri;
		const destination = this.view.id !== 'quarto' && directory.toString() === projectUri
			? vscode.Uri.joinPath(directory, file.path.split('/')[0])
			: directory;
		await runFileAction(() => this.relocate(file, vscode.Uri.joinPath(destination, file.label)));
	}

	private async relocate(file: DocumentFile, target: vscode.Uri): Promise<void> {
		try {
			await moveProjectFile(file.project, file.uri, target);
		} finally {
			this.refresh();
		}
	}

	private acceptsFile(name: string): boolean {
		const extension = posix.extname(name).toLowerCase();
		switch (this.view.id) {
			case 'data': return true;
			case 'results': return imageExtensions.has(extension);
			case 'quarto': return name.toLowerCase().endsWith('.qmd');
		}
	}

	private async chooseSectionRoot(project: vscode.WorkspaceFolder): Promise<vscode.Uri | undefined> {
		if (this.view.id === 'quarto') {
			return project.uri;
		}
		const entries = await vscode.workspace.fs.readDirectory(project.uri);
		const names = entries
			.filter(([name, type]) => name.toLowerCase() === this.view.id && (type & vscode.FileType.Directory))
			.map(([name]) => name);
		const name = names.length > 1
			? await vscode.window.showQuickPick(names, { placeHolder: vscode.l10n.t("Select a Section Folder") })
			: names[0] ?? this.view.id;
		return name ? vscode.Uri.joinPath(project.uri, name) : undefined;
	}

	private scheduleRefresh(): void {
		clearTimeout(this.pendingRefresh);
		this.pendingRefresh = setTimeout(() => this.refresh(), 150);
	}

	private watchWorkspaceFolders(): vscode.Disposable {
		const folders = vscode.workspace.workspaceFolders ?? [];
		return vscode.Disposable.from(...folders.flatMap(folder => this.view.watch.map(pattern => {
			const watchesBookConfig = pattern === quartoConfigPattern;
			const watcher = vscode.workspace.createFileSystemWatcher(
				new vscode.RelativePattern(folder, pattern), false, this.view.id !== 'data' && !watchesBookConfig, false,
			);
			watcher.onDidCreate(() => this.scheduleRefresh());
			watcher.onDidDelete(() => this.scheduleRefresh());
			watcher.onDidChange(uri => {
				if (watchesBookConfig || posix.relative(folder.uri.path, uri.path) === descriptionFile) {
					this.scheduleRefresh();
				}
			});
			return watcher;
		})));
	}

	async getChildren(node?: DocumentNode): Promise<DocumentNode[]> {
		if (node) {
			return node.kind === 'section' ? sortNodes(node.children) : [];
		}

		const folders = vscode.workspace.workspaceFolders ?? [];
		const sections = await Promise.all(folders.map(folder => this.readFolder(folder)));
		if (folders.length === 1) {
			return sortNodes(sections[0].children);
		}
		return sections.filter(section => section.children.length > 0);
	}

	getTreeItem(node: DocumentNode): vscode.TreeItem {
		if (node.kind === 'section') {
			const item = new vscode.TreeItem(node.label, node.expanded
				? vscode.TreeItemCollapsibleState.Expanded
				: vscode.TreeItemCollapsibleState.Collapsed);
			item.id = node.id;
			item.resourceUri = node.uri;
			item.contextValue = 'documentSection';
			if (node.book) {
				item.iconPath = new vscode.ThemeIcon('library');
			}
			return item;
		}

		const item = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.None);
		item.id = node.id;
		item.resourceUri = node.uri;
		item.command = { command: 'vscode.open', title: vscode.l10n.t("Open"), arguments: [node.uri] };
		item.contextValue = node.description ? 'describedDataset' : 'documentFile';
		if (node.description) {
			item.description = node.description.replace(/\s+/g, ' ');
			item.tooltip = `${node.path}\n\n${node.description}`;
		}
		return item;
	}

	private async readFolder(folder: vscode.WorkspaceFolder): Promise<Section> {
		const [files, descriptions, createdSections, bookTitles] = await Promise.all([
			vscode.workspace.findFiles(
				new vscode.RelativePattern(folder, this.view.include),
				this.view.id === 'quarto' ? this.view.exclude : undefined,
			),
			this.view.id === 'data' ? readDescriptions(folder) : undefined,
			this.readCreatedSections(folder),
			this.view.id === 'quarto' ? readQuartoBooks(folder) : undefined,
		]);

		const root: Section = {
			kind: 'section',
			id: `project:${folder.uri.toString()}`,
			label: folder.name,
			uri: folder.uri,
			project: folder,
			children: [],
			expanded: true,
		};
		const books: Section[] = [];
		const sections = new Map<string, Section>([['', root]]);
		for (const [path, title] of bookTitles ?? []) {
			const book: Section = {
				...root,
				id: `${root.id}:book:${path}`,
				label: title,
				uri: vscode.Uri.joinPath(folder.uri, path),
				children: [],
				book: true,
			};
			books.push(book);
			sections.set(path, book);
		}
		const ensureSection = (path: string): Section => {
			const existing = sections.get(path);
			if (existing) {
				return existing;
			}
			const directory = posix.dirname(path);
			const parent = ensureSection(directory === '.' ? '' : directory);
			const section: Section = {
				...root,
				id: `${root.id}:${path}/`,
				label: posix.basename(path),
				uri: vscode.Uri.joinPath(folder.uri, path),
				children: [],
				expanded: parent === root,
			};
			parent.children.push(section);
			sections.set(path, section);
			return section;
		};
		for (const path of createdSections) {
			ensureSection(path);
		}
		for (const uri of files) {
			const label = posix.basename(uri.path);
			if (!this.acceptsFile(label)) {
				continue;
			}
			// Resolve against the folder being indexed, even when workspace folders overlap.
			const path = posix.relative(folder.uri.path, uri.path);
			const directory = posix.dirname(path);
			const parent = ensureSection(directory === '.' ? '' : directory);
			parent.children.push({
				kind: 'file',
				id: `${root.id}:${path}`,
				label,
				uri,
				project: folder,
				viewId: this.view.id,
				path,
				description: descriptions?.get(path),
			});
		}
		if (books.length > 0) {
			const otherDocuments = root.children.splice(0);
			root.children.push(...books);
			if (otherDocuments.length > 0) {
				root.children.push({
					...root,
					id: `${root.id}:other-quarto-documents`,
					label: vscode.l10n.t("Other Quarto Documents"),
					children: otherDocuments,
				});
			}
		}
		if (this.view.id !== 'quarto') {
			const scope = root.children.splice(0);
			for (const section of scope) {
				if (section.kind === 'section') {
					root.children.push(...section.children);
				}
			}
		}
		return root;
	}

	private async readCreatedSections(folder: vscode.WorkspaceFolder): Promise<string[]> {
		const sections = await Promise.all([...this.createdSections].map(async value => {
			const uri = vscode.Uri.parse(value);
			const path = posix.relative(folder.uri.path, uri.path);
			if (uri.scheme !== folder.uri.scheme || uri.authority !== folder.uri.authority ||
				!path || path === '..' || path.startsWith('../')) {
				return undefined;
			}
			const stat = await statIfExists(uri);
			return stat && (stat.type & vscode.FileType.Directory) ? path : undefined;
		}));
		return sections.filter(section => section !== undefined);
	}
}

function sortNodes(nodes: DocumentNode[]): DocumentNode[] {
	return nodes.sort((left, right) => {
		if (left.kind === 'section' && right.kind === 'section' && Boolean(left.book) !== Boolean(right.book)) {
			return left.book ? -1 : 1;
		}
		return left.kind === right.kind ? collator.compare(left.label, right.label) : left.kind === 'section' ? -1 : 1;
	});
}

async function readDescriptions(folder: vscode.WorkspaceFolder): Promise<Map<string, string>> {
	const descriptions = new Map<string, string>();
	try {
		const bytes = await vscode.workspace.fs.readFile(vscode.Uri.joinPath(folder.uri, descriptionFile));
		const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
		if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
			for (const [path, description] of Object.entries(parsed)) {
				if (typeof description === 'string' && description.trim()) {
					descriptions.set(path, description.trim());
				}
			}
		}
	} catch {
		// Missing or invalid metadata should not hide any files.
	}
	return descriptions;
}

async function editDescriptions(): Promise<void> {
	const folder = await chooseProjectFolder();
	if (!folder) {
		return;
	}

	const uri = vscode.Uri.joinPath(folder.uri, descriptionFile);
	if (!await statIfExists(uri)) {
		const edit = new vscode.WorkspaceEdit();
		edit.createFile(uri, { ignoreIfExists: true, contents: new TextEncoder().encode('{}\n') });
		if (!await vscode.workspace.applyEdit(edit)) {
			throw new Error(vscode.l10n.t("Could not create {0}.", descriptionFile));
		}
	}
	await vscode.window.showTextDocument(uri);
}

async function runFileAction(action: () => Promise<void>): Promise<void> {
	try {
		await action();
	} catch (error) {
		await vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
	}
}
