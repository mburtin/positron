/*---------------------------------------------------------------------------------------------
 *  Copyright (C) 2026 Posit Software, PBC. All rights reserved.
 *  Licensed under the Elastic License 2.0. See LICENSE.txt for license information.
 *--------------------------------------------------------------------------------------------*/

import { act, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { IContextMenuDelegate } from '../../../../../../base/browser/contextmenu.js';
import { IAction } from '../../../../../../base/common/actions.js';
import { VSBuffer } from '../../../../../../base/common/buffer.js';
import { Emitter, Event } from '../../../../../../base/common/event.js';
import { Schemas } from '../../../../../../base/common/network.js';
import { joinPath } from '../../../../../../base/common/resources.js';
import { URI } from '../../../../../../base/common/uri.js';
import { generateUuid } from '../../../../../../base/common/uuid.js';
import { ICommandService } from '../../../../../../platform/commands/common/commands.js';
import { IContextMenuService } from '../../../../../../platform/contextview/browser/contextView.js';
import { IFileService } from '../../../../../../platform/files/common/files.js';
import { FileService } from '../../../../../../platform/files/common/fileService.js';
import { InMemoryFileSystemProvider } from '../../../../../../platform/files/common/inMemoryFilesystemProvider.js';
import { NullLogService } from '../../../../../../platform/log/common/log.js';
import { INotificationService } from '../../../../../../platform/notification/common/notification.js';
import { PositronActionBarContextProvider } from '../../../../../../platform/positronActionBar/browser/positronActionBarContext.js';
import { InMemoryStorageService, IStorageService, StorageScope, StorageTarget } from '../../../../../../platform/storage/common/storage.js';
import { IWorkspaceContextService } from '../../../../../../platform/workspace/common/workspace.js';
import { testWorkspace } from '../../../../../../platform/workspace/test/common/testWorkspace.js';
import { setupRTLRenderer } from '../../../../../../test/vitest/reactTestingLibrary.js';
import { createTestContainer } from '../../../../../../test/vitest/positronTestContainer.js';
import { ITerminalService } from '../../../../../contrib/terminal/browser/terminal.js';
import { IFileQuery, ISearchService } from '../../../../../services/search/common/search.js';
import { LAST_QUARTO_BOOK_STORAGE_KEY, TopActionBarQuartoBooks } from '../../components/topActionBarQuartoBooks.js';

describe('TopActionBarQuartoBooks', () => {
	const root = URI.file('/work');
	const fileService = new FileService(new NullLogService());
	fileService.registerProvider(Schemas.file, new InMemoryFileSystemProvider());
	const storageService = new InMemoryStorageService();

	/** The configuration files that the stubbed search reports. */
	let configs: URI[] = [];
	let menuActions: readonly IAction[] = [];
	const executeCommand = vi.fn();
	const createTerminal = vi.fn();
	const prompt = vi.fn();
	const info = vi.fn();
	const error = vi.fn();

	const ctx = createTestContainer()
		.withReactServices()
		.stub(IFileService, fileService)
		.stub(IStorageService, storageService)
		.stub(ISearchService, {
			fileSearch: async (_query: IFileQuery) => ({ results: configs.map(resource => ({ resource })), messages: [] })
		})
		.stub(IWorkspaceContextService, {
			getWorkspace: () => testWorkspace(root),
			onDidChangeWorkspaceFolders: Event.None
		})
		.stub(ICommandService, { executeCommand })
		.stub(INotificationService, { info, error, prompt })
		.stub(ITerminalService, { createTerminal, setActiveInstance: vi.fn(), revealActiveTerminal: vi.fn() })
		.stub(IContextMenuService, {
			showContextMenu: (delegate: IContextMenuDelegate) => { menuActions = delegate.getActions(); }
		})
		.build();
	const rtl = setupRTLRenderer(() => ctx.reactServices);

	/** A directory that no other test uses. */
	let base: URI;
	beforeEach(() => {
		base = joinPath(root, generateUuid());
		configs = [];
		menuActions = [];
		executeCommand.mockReset().mockResolvedValue(undefined);
		info.mockReset();
		prompt.mockClear();
		createTerminal.mockReset();
		error.mockReset();
		storageService.remove(LAST_QUARTO_BOOK_STORAGE_KEY, StorageScope.WORKSPACE);
	});

	const write = (resource: URI, contents = '') => fileService.writeFile(resource, VSBuffer.fromString(contents));

	/** Creates a book, with the given files in its output directory. */
	const createBook = async (name: string, title: string, ...output: string[]) => {
		const directory = joinPath(base, name);
		const config = joinPath(directory, '_quarto.yml');
		await write(config, `project:\n  type: book\nbook:\n  title: ${title}\n`);
		for (const file of output) {
			await write(joinPath(directory, '_book', file));
		}
		configs.push(config);
		return directory;
	};

	const remember = (directory: URI) =>
		storageService.store(LAST_QUARTO_BOOK_STORAGE_KEY, directory.toString(), StorageScope.WORKSPACE, StorageTarget.MACHINE);

	const render = () => rtl.render(
		<PositronActionBarContextProvider>
			<TopActionBarQuartoBooks />
		</PositronActionBarContextProvider>
	);

	const openButton = (title: string) => screen.findByRole('button', { name: `Open Quarto Book: ${title}` });

	const openedUrl = (directory: URI, file: string) => [
		'workbench.action.browser.open',
		{
			url: joinPath(directory, '_book', file).toString(),
			reuseUrlFilter: `${joinPath(directory, '_book').toString()}/**`
		}
	];

	it('opens the book that was opened last', async () => {
		const user = userEvent.setup();
		await createBook('alpha', 'Alpha', 'index.html');
		const beta = await createBook('beta', 'Beta', 'index.html');
		remember(beta);
		render();

		await user.click(await openButton('Beta'));

		await waitFor(() => expect(executeCommand.mock.calls).toEqual([openedUrl(beta, 'index.html')]));
	});

	it('lists every book and makes the chosen one current', async () => {
		const user = userEvent.setup();
		await createBook('alpha', 'Alpha', 'index.html');
		const beta = await createBook('beta', 'Beta', 'Beta.pdf');
		render();
		await openButton('Alpha');

		await user.click(screen.getByRole('button', { name: 'Select Quarto Book' }));
		expect(menuActions.map(action => action.label)).toEqual([
			'Alpha', 'Start Preview', 'Render Book', '', 'Project Books', 'Alpha', 'Beta'
		]);
		await act(async () => { await menuActions.at(-1)!.run(); });

		expect(menuActions.at(-1)!.checked).toBe(true);
		expect(menuActions[0].label).toBe('Beta');
		expect(executeCommand).not.toHaveBeenCalled();
		expect(await openButton('Beta')).toBeInTheDocument();
		expect(storageService.get(LAST_QUARTO_BOOK_STORAGE_KEY, StorageScope.WORKSPACE)).toBe(beta.toString());
	});

	it('tells apart books that share a title', async () => {
		const user = userEvent.setup();
		await createBook('draft', 'Thesis');
		await createBook('final', 'Thesis');
		render();
		await openButton('Thesis');

		await user.click(screen.getByRole('button', { name: 'Select Quarto Book' }));

		expect(menuActions.slice(-2).map(action => action.label)).toEqual([
			expect.stringMatching(/^Thesis \(.*draft\)$/),
			expect.stringMatching(/^Thesis \(.*final\)$/)
		]);
	});

	it('renders the selected book and offers to open its output after success', async () => {
		const user = userEvent.setup();
		await createBook('alpha', 'Alpha');
		const beta = await createBook('beta', 'Beta');
		const exit = new Emitter<number>();
		createTerminal.mockResolvedValue({ onExit: exit.event, onDisposed: Event.None });
		render();
		await openButton('Alpha');
		await user.click(screen.getByRole('button', { name: 'Select Quarto Book' }));
		await act(async () => { await menuActions.at(-1)!.run(); });
		await menuActions.find(action => action.id === 'quartoBook.render')!.run();
		expect(createTerminal).toHaveBeenCalledWith(expect.objectContaining({
			cwd: expect.objectContaining({ scheme: beta.scheme, path: beta.path }),
			config: expect.objectContaining({ executable: 'quarto', args: ['render'] })
		}));
		await write(joinPath(beta, '_book', 'index.html'));
		exit.fire(0);
		await prompt.mock.calls[0][2][0].run();
		expect(executeCommand.mock.calls).toEqual([openedUrl(beta, 'index.html')]);
		exit.dispose();
	});

	it('opens a live preview once and stops the running preview', async () => {
		const user = userEvent.setup();
		const alpha = await createBook('alpha', 'Alpha');
		const line = new Emitter<string>();
		const disposed = new Emitter<void>();
		const dispose = vi.fn(() => disposed.fire());
		createTerminal.mockResolvedValue({ onExit: Event.None, onDisposed: disposed.event, onLineData: line.event, dispose });
		render();
		await openButton('Alpha');
		const menu = screen.getByRole('button', { name: 'Select Quarto Book' });
		await user.click(menu);
		await menuActions.find(action => action.label === 'Start Preview')!.run();
		expect(createTerminal).toHaveBeenCalledWith(expect.objectContaining({
			cwd: expect.objectContaining({ scheme: alpha.scheme, path: alpha.path }),
			config: expect.objectContaining({ executable: 'quarto', args: ['preview', '--no-browser'] })
		}));
		line.fire('Browse at http://localhost:4321/');
		line.fire('Browse at http://localhost:4321/');
		expect(executeCommand.mock.calls).toEqual([['workbench.action.browser.open', { url: 'http://localhost:4321/' }]]);
		await user.click(menu);
		await menuActions.find(action => action.label === 'Stop Preview')!.run();
		expect(dispose).toHaveBeenCalledOnce();
		await user.click(menu);
		expect(menuActions.some(action => action.label === 'Start Preview')).toBe(true);
		line.dispose();
		disposed.dispose();
	});

	it('explains how to render a book that has no output, without opening anything', async () => {
		const user = userEvent.setup();
		await createBook('alpha', 'Alpha');
		render();

		await user.click(await openButton('Alpha'));

		await waitFor(() => expect(info).toHaveBeenCalledWith(expect.stringContaining('quarto render')));
		expect(executeCommand).not.toHaveBeenCalled();
		expect(storageService.get(LAST_QUARTO_BOOK_STORAGE_KEY, StorageScope.WORKSPACE)).toBeUndefined();
	});

	it('reports a failure to open and does not remember the book', async () => {
		const user = userEvent.setup();
		await createBook('alpha', 'Alpha', 'index.html');
		executeCommand.mockRejectedValue(new Error('no browser'));
		render();

		await user.click(await openButton('Alpha'));

		await waitFor(() => expect(error).toHaveBeenCalledWith(expect.stringContaining('no browser')));
		expect(storageService.get(LAST_QUARTO_BOOK_STORAGE_KEY, StorageScope.WORKSPACE)).toBeUndefined();
	});

	it('falls back to the first book when the remembered one is gone', async () => {
		await createBook('alpha', 'Alpha');
		remember(joinPath(base, 'removed'));
		render();

		expect(await openButton('Alpha')).toBeInTheDocument();
	});

	it('appears when a book is created and disappears when its folder is deleted', async () => {
		render();
		expect(screen.queryByRole('button')).not.toBeInTheDocument();

		const alpha = await createBook('alpha', 'Alpha');
		expect(await openButton('Alpha')).toBeInTheDocument();

		configs = [];
		await fileService.del(alpha, { recursive: true });
		await waitFor(() => expect(screen.queryByRole('button')).not.toBeInTheDocument());
	});
});
