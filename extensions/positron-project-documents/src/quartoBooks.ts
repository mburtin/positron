/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { JSON_SCHEMA, load } from 'js-yaml';
import { posix } from 'node:path';
import * as vscode from 'vscode';

export const quartoConfigPattern = '**/_quarto.{yml,yaml}';
export const quartoExcludePattern = '{**/.quarto/**,**/_book/**,**/_site/**,**/_freeze/**,**/node_modules/**,**/renv/library/**}';

function asRecord(value: unknown): Record<string, unknown> | undefined {
	return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

/** Finds books by their Quarto project directory, keyed by path relative to the workspace folder. */
export async function readQuartoBooks(folder: vscode.WorkspaceFolder): Promise<Map<string, string>> {
	const configs = await vscode.workspace.findFiles(new vscode.RelativePattern(folder, quartoConfigPattern), quartoExcludePattern);
	const titles = await Promise.all(configs.map(async uri => {
		try {
			const bytes = await vscode.workspace.fs.readFile(uri);
			const metadata = asRecord(load(new TextDecoder().decode(bytes), { schema: JSON_SCHEMA }));
			if (asRecord(metadata?.project)?.type !== 'book') {
				return undefined;
			}
			const directory = posix.dirname(uri.path);
			const title = asRecord(metadata?.book)?.title;
			return {
				path: posix.relative(folder.uri.path, directory),
				title: typeof title === 'string' && title.trim() ? title.trim() : posix.basename(directory) || folder.name,
				primary: uri.path.endsWith('.yml'),
			};
		} catch {
			// A missing or malformed configuration does not hide the project's documents.
			return undefined;
		}
	}));
	const books = new Map<string, string>();
	for (const book of titles) {
		if (book && (book.primary || !books.has(book.path))) {
			books.set(book.path, book.title);
		}
	}
	return books;
}
