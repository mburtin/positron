/*---------------------------------------------------------------------------------------------
 *  Copyright (C) 2026 Posit Software, PBC. All rights reserved.
 *  Licensed under the Elastic License 2.0. See LICENSE.txt for license information.
 *--------------------------------------------------------------------------------------------*/

import { CancellationToken } from '../../../../base/common/cancellation.js';
import { Schemas } from '../../../../base/common/network.js';
import { basename, joinPath, relativePath, resolvePath } from '../../../../base/common/resources.js';
import { URI } from '../../../../base/common/uri.js';
import { parse, YamlNode } from '../../../../base/common/yaml.js';
import { IFileService } from '../../../../platform/files/common/files.js';
import { IWorkspaceFolder } from '../../../../platform/workspace/common/workspace.js';
import { IFileQuery, ISearchService, QueryType } from '../../../services/search/common/search.js';

const CONFIG_NAME = /^_quarto\.ya?ml$/;
const CONFIG_GLOB = '**/_quarto.{yml,yaml}';
const EXCLUDE_GLOB = '**/{node_modules,renv,.venv,.git,.quarto,_book,_site,_freeze}/**';
const DEFAULT_OUTPUT_DIRECTORY = '_book';

/** A Quarto book project found in the workspace. */
export interface IQuartoBook {
	/** The directory holding the book's `_quarto.yml`. */
	readonly directory: URI;
	/** The book title, or the directory name when the book has none. */
	readonly title: string;
	/** Where the book is within the workspace, to tell apart books with the same title. */
	readonly location: string;
	/** Where `quarto render` writes the book. */
	readonly outputDirectory: URI;
}

/** Determines whether a resource is a Quarto project configuration file. */
export function isQuartoConfig(resource: URI): boolean {
	return CONFIG_NAME.test(basename(resource));
}

function property(node: YamlNode | undefined, key: string): YamlNode | undefined {
	return node?.type === 'map' ? node.properties.find(candidate => candidate.key.value === key)?.value : undefined;
}

function text(node: YamlNode | undefined): string | undefined {
	return node?.type === 'scalar' && node.value.trim() ? node.value.trim() : undefined;
}

/**
 * Reads a Quarto project configuration.
 * @param source The contents of a `_quarto.yml` file.
 * @returns The book settings, or undefined when the project is not a book.
 */
export function parseQuartoBook(source: string): { title: string | undefined; outputDirectory: string } | undefined {
	const config = parse(source, [], { allowDuplicateKeys: true });
	const project = property(config, 'project');
	if (text(property(project, 'type')) !== 'book') {
		return undefined;
	}
	return {
		title: text(property(property(config, 'book'), 'title')),
		outputDirectory: text(property(project, 'output-dir')) ?? DEFAULT_OUTPUT_DIRECTORY
	};
}

/**
 * Finds the Quarto books of the workspace. Only local folders are searched, because the rendered
 * books are opened with `file:` URLs.
 * @returns The books, ordered by location.
 */
export async function findQuartoBooks(
	searchService: ISearchService,
	fileService: IFileService,
	workspaceFolders: readonly IWorkspaceFolder[],
	token: CancellationToken
): Promise<IQuartoBook[]> {
	const folders = workspaceFolders.filter(folder => folder.uri.scheme === Schemas.file);
	if (!folders.length) {
		return [];
	}

	const query: IFileQuery = {
		type: QueryType.File,
		folderQueries: folders.map(folder => ({ folder: folder.uri })),
		includePattern: { [CONFIG_GLOB]: true },
		excludePattern: { [EXCLUDE_GLOB]: true }
	};
	const { results } = await searchService.fileSearch(query, token);

	const books = await Promise.all(results.map(async ({ resource }): Promise<IQuartoBook | undefined> => {
		let source: string;
		try {
			source = (await fileService.readFile(resource)).value.toString();
		} catch {
			return undefined;
		}
		const config = parseQuartoBook(source);
		const folder = folders.find(folder => relativePath(folder.uri, resource) !== undefined);
		if (!config || !folder) {
			return undefined;
		}
		const directory = joinPath(resource, '..');
		const path = relativePath(folder.uri, directory);
		return {
			directory,
			title: config.title ?? basename(directory),
			location: [folders.length > 1 || !path ? folder.name : undefined, path].filter(Boolean).join('/'),
			outputDirectory: resolvePath(directory, config.outputDirectory)
		};
	}));

	return books
		.filter(book => book !== undefined)
		.sort((a, b) => a.location.localeCompare(b.location));
}

/**
 * Finds the rendered file that shows a book: the HTML home page, or else the most recent PDF.
 * @returns The file, or undefined when the book has not been rendered.
 */
export async function findRenderedBook(fileService: IFileService, book: IQuartoBook): Promise<URI | undefined> {
	const index = joinPath(book.outputDirectory, 'index.html');
	if (await fileService.exists(index)) {
		return index;
	}
	if (!await fileService.exists(book.outputDirectory)) {
		return undefined;
	}
	const output = await fileService.resolve(book.outputDirectory, { resolveMetadata: true });
	const pdfs = (output.children ?? []).filter(child => child.isFile && child.name.toLowerCase().endsWith('.pdf'));
	return pdfs.sort((a, b) => b.mtime - a.mtime)[0]?.resource;
}
