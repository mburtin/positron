/*---------------------------------------------------------------------------------------------
 *  Copyright (C) 2026 Posit Software, PBC. All rights reserved.
 *  Licensed under the Elastic License 2.0. See LICENSE.txt for license information.
 *--------------------------------------------------------------------------------------------*/

// CSS.
import './topActionBarQuartoBooks.css';

// React.
import { useEffect, useRef, useState } from 'react';

// Other dependencies.
import { localize } from '../../../../../nls.js';
import { Separator, toAction } from '../../../../../base/common/actions.js';
import { RunOnceScheduler } from '../../../../../base/common/async.js';
import { CancellationTokenSource } from '../../../../../base/common/cancellation.js';
import { Codicon } from '../../../../../base/common/codicons.js';
import { toErrorMessage } from '../../../../../base/common/errorMessage.js';
import { DisposableStore } from '../../../../../base/common/lifecycle.js';
import { isEqualOrParent } from '../../../../../base/common/resources.js';
import { usePositronReactServicesContext } from '../../../../../base/browser/positronReactRendererContext.js';
import { BrowserViewCommandId } from '../../../../../platform/browserView/common/browserView.js';
import { AnchorAlignment, AnchorAxisAlignment } from '../../../../../base/browser/ui/contextview/contextview.js';
import { ThemeIcon } from '../../../../../base/common/themables.js';
import { useRegisterWithActionBar } from '../../../../../platform/positronActionBar/browser/useRegisterWithActionBar.js';
import { usePositronActionBarContext } from '../../../../../platform/positronActionBar/browser/positronActionBarContext.js';
import { Severity } from '../../../../../platform/notification/common/notification.js';
import { ITerminalInstance, ITerminalService } from '../../../../contrib/terminal/browser/terminal.js';
import { StorageScope, StorageTarget } from '../../../../../platform/storage/common/storage.js';
import { ISearchService } from '../../../../services/search/common/search.js';
import { findQuartoBooks, findRenderedBook, IQuartoBook, isQuartoConfig } from '../quartoBooks.js';

/** Storage key holding the selected book directory in this workspace. */
export const LAST_QUARTO_BOOK_STORAGE_KEY = 'positron.topActionBar.lastQuartoBook';

/** How long to wait for file changes to settle before searching for books again. */
const REFRESH_DELAY = 300;

// A job belongs to its book even if the toolbar is temporarily hidden or remounted.
const previews = new Map<string, Promise<ITerminalInstance>>();
const renders = new Map<string, Promise<ITerminalInstance>>();

const selectBook = localize('positron.topActionBar.selectQuartoBook', "Select Quarto Book");

/**
 * TopActionBarQuartoBooks component. A split button that shows the rendered output of the Quarto
 * selected book in the integrated browser and offers render and preview commands.
 * @returns The rendered component.
 */
export const TopActionBarQuartoBooks = () => {
	// Context hooks.
	const services = usePositronReactServicesContext();
	const openButtonRef = useRef<HTMLButtonElement>(undefined!);
	const buttonRef = useRef<HTMLButtonElement>(undefined!);
	const { menuShowing, setMenuShowing } = usePositronActionBarContext();
	const searchService = services.get(ISearchService);

	// State hooks.
	const [books, setBooks] = useState<readonly IQuartoBook[]>([]);
	const [selectedDirectory, setSelectedDirectory] = useState(() =>
		services.storageService.get(LAST_QUARTO_BOOK_STORAGE_KEY, StorageScope.WORKSPACE));

	// Keep the list of books up to date.
	useEffect(() => {
		const disposableStore = new DisposableStore();
		let found: readonly IQuartoBook[] = [];
		let search: CancellationTokenSource | undefined;

		const refresh = async () => {
			// A newer search replaces the one in flight.
			search?.dispose(true);
			const current = search = new CancellationTokenSource();
			try {
				const result = await findQuartoBooks(
					searchService,
					services.fileService,
					services.workspaceContextService.getWorkspace().folders,
					current.token
				);
				if (!current.token.isCancellationRequested) {
					found = result;
					setBooks(result);
				}
			} catch (error) {
				if (!current.token.isCancellationRequested) {
					services.logService.warn(`Could not search for Quarto books: ${toErrorMessage(error)}`);
				}
			}
		};
		const scheduler = disposableStore.add(new RunOnceScheduler(() => void refresh(), REFRESH_DELAY));

		disposableStore.add(services.workspaceContextService.onDidChangeWorkspaceFolders(() => scheduler.schedule()));
		disposableStore.add(services.fileService.onDidFilesChange(event => {
			const changed = [...event.rawAdded, ...event.rawUpdated, ...event.rawDeleted];
			// Deleting or renaming a folder only reports the folder, not the files inside it.
			if (changed.some(isQuartoConfig) ||
				event.rawDeleted.some(deleted => found.some(book => isEqualOrParent(book.directory, deleted)))) {
				scheduler.schedule();
			}
		}));
		void refresh();

		return () => {
			search?.dispose(true);
			disposableStore.dispose();
		};
	}, [searchService, services.fileService, services.logService, services.workspaceContextService]);

	const currentBook = books.find(book => book.directory.toString() === selectedDirectory) ?? books.at(0);
	useRegisterWithActionBar(currentBook ? [openButtonRef, buttonRef] : []);
	if (!currentBook) {
		return null;
	}

	/** Shows the rendered output of the specified book. */
	const openBook = async (book: IQuartoBook) => {
		try {
			const rendered = await findRenderedBook(services.fileService, book);
			if (!rendered) {
				services.notificationService.info(localize(
					'positron.topActionBar.quartoBookNotRendered',
					"The Quarto book '{0}' has not been rendered yet. Run 'quarto render' in {1}, then try again.",
					book.title,
					book.directory.fsPath
				));
				return;
			}
			await services.commandService.executeCommand(BrowserViewCommandId.Open, {
				url: rendered.toString(),
				// Reuse the tab already showing a page of this book.
				reuseUrlFilter: `${book.outputDirectory.toString().replace(/\/$/, '')}/**`
			});
		} catch (error) {
			services.notificationService.error(localize(
				'positron.topActionBar.quartoBookOpenFailed',
				"The Quarto book '{0}' could not be opened: {1}",
				book.title,
				toErrorMessage(error)
			));
		}
	};

	/** Runs Quarto directly so paths and titles never need shell quoting. */
	const runQuarto = async (book: IQuartoBook, command: 'render' | 'preview') => {
		const directory = book.directory.toString();
		const jobs = command === 'preview' ? previews : renders;
		const terminals = services.get(ITerminalService);
		try {
			if (jobs.has(directory)) {
				return;
			}
			const job = terminals.createTerminal({
				cwd: book.directory,
				config: {
					name: `quarto ${command} — ${book.title}`,
					executable: 'quarto',
					args: command === 'preview' ? ['preview', '--no-browser'] : ['render'],
					isTransient: true,
					waitOnExit: true
				}
			});
			jobs.set(directory, job);
			let terminal: ITerminalInstance;
			try {
				terminal = await job;
			} catch (error) {
				jobs.delete(directory);
				throw error;
			}
			const listeners = new DisposableStore();
			const finish = () => {
				jobs.delete(directory);
				listeners.dispose();
			};
			listeners.add(terminal.onDisposed(finish));
			listeners.add(terminal.onExit(code => {
				finish();
				if (command === 'render' && code === 0) {
					services.notificationService.prompt(Severity.Info,
						localize('quartoBook.rendered', "Rendered '{0}'.", book.title),
						[{ label: localize('quartoBook.openOutput', "Open Rendered Book"), run: () => openBook(book) }]);
				}
			}));
			if (command === 'preview') {
				const ready = listeners.add(terminal.onLineData(line => {
					const url = /^\s*(?:Browse at\s+)?(http:\/\/(?:localhost|127\.0\.0\.1):\d+\/\S*)\s*$/.exec(line)?.[1];
					if (url) {
						ready.dispose();
						void services.commandService.executeCommand(BrowserViewCommandId.Open, { url })
							.catch(error => services.notificationService.error(toErrorMessage(error)));
					}
				}));
			}
			terminals.setActiveInstance(terminal);
			await terminals.revealActiveTerminal(true);
		} catch (error) {
			services.notificationService.error(toErrorMessage(error));
		}
	};

	const showMenu = (selected: IQuartoBook) => {
		const directory = selected.directory.toString();
		const preview = previews.get(directory);
		const bookActions = books.map(book => toAction({
			id: `positron.topActionBar.quartoBook:${book.directory.toString()}`,
			label: books.some(other => other !== book && other.title === book.title) ?
				localize('positron.topActionBar.quartoBookWithLocation', "{0} ({1})", book.title, book.location) :
				book.title,
			checked: book === selected,
			run: () => {
				const key = book.directory.toString();
				services.storageService.store(LAST_QUARTO_BOOK_STORAGE_KEY, key, StorageScope.WORKSPACE, StorageTarget.MACHINE);
				setSelectedDirectory(key);
				showMenu(book);
			}
		}));
		setMenuShowing(true);
		services.contextMenuService.showContextMenu({
			getAnchor: () => buttonRef.current,
			anchorAlignment: AnchorAlignment.RIGHT,
			anchorAxisAlignment: AnchorAxisAlignment.VERTICAL,
			getActions: () => [
				toAction({ id: 'quartoBook.current', label: selected.title, enabled: false, run: () => {} }),
				toAction({
					id: 'quartoBook.preview',
					label: preview ? localize('quartoBook.stop', "Stop Preview") : localize('quartoBook.preview', "Start Preview"),
					run: preview ? async () => (await preview).dispose() : () => runQuarto(selected, 'preview')
				}),
				toAction({
					id: 'quartoBook.render', label: localize('quartoBook.render', "Render Book"),
					enabled: !renders.has(directory), run: () => runQuarto(selected, 'render')
				}),
				new Separator(),
				toAction({ id: 'quartoBook.books', label: localize('quartoBook.books', "Project Books"), enabled: false, run: () => {} }),
				...bookActions
			],
			onHide: () => setMenuShowing(false)
		});
	};

	const openCurrentBook = localize('positron.topActionBar.openQuartoBook', "Open Quarto Book: {0}", currentBook.title);

	// Render.
	return (
		<div className='top-action-bar-quarto-books'>
			<button
				ref={openButtonRef}
				aria-label={openCurrentBook}
				className='quarto-book-open-button'
				title={openCurrentBook}
				type='button'
				onClick={() => openBook(currentBook)}
			>
				<span aria-hidden='true' className={ThemeIcon.asClassName(Codicon.book)} />
			</button>
			<button
				ref={buttonRef}
				aria-expanded={menuShowing}
				aria-haspopup='menu'
				aria-label={selectBook}
				className='quarto-book-menu-button'
				title={selectBook}
				type='button'
				onClick={() => showMenu(currentBook)}
			>
				<span className='quarto-book-menu-label'>{currentBook.title}</span>
				<span aria-hidden='true' className={`quarto-book-menu-chevron ${ThemeIcon.asClassName(Codicon.chevronDown)}`} />
			</button>
		</div>
	);
};
