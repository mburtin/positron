/*---------------------------------------------------------------------------------------------
 *  Copyright (C) 2026 Posit Software, PBC. All rights reserved.
 *  Licensed under the Elastic License 2.0. See LICENSE.txt for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { getRParser } from '../rParser';
import { rFunctionDefinitionRanges, rIdentifierAt } from './rSourceDefinitions';

const workspaceSources = '**/*.{[rR],[qQ][mM][dD],[rR][mM][dD]}';
const quartoSource = /\.(?:qmd|rmd)$/i;
const batchSize = 16;
const decoder = new TextDecoder();

interface RCodeBlock {
	readonly firstLine: number;
	readonly code: string;
}

/** Navigates to function assignments in the workspace without executing R. */
export class RDefinitionProvider implements vscode.DefinitionProvider {
	async provideDefinition(document: vscode.TextDocument, position: vscode.Position, token: vscode.CancellationToken): Promise<vscode.Location[] | undefined> {
		const documentText = document.getText();
		const isQuarto = document.languageId === 'quarto' || document.languageId === 'rmd';
		const blocks = await codeBlocks(documentText, isQuarto);
		const block = blocks.find(block => position.line >= block.firstLine &&
			position.line < block.firstLine + block.code.split('\n').length);
		if (!block || token.isCancellationRequested) {
			return undefined;
		}

		const parser = await getRParser();
		const name = rIdentifierAt(parser, block.code, { row: position.line - block.firstLine, column: position.character });
		if (!name || token.isCancellationRequested) {
			return undefined;
		}

		const uris = await vscode.workspace.findFiles(workspaceSources, undefined, undefined, token);
		const workspaceDocuments = new Map(uris.map(uri => [uri.toString(), uri]));
		const documentKey = document.uri.toString();
		workspaceDocuments.set(documentKey, document.uri);
		const openDocuments = new Map(vscode.workspace.textDocuments.map(doc => [doc.uri.toString(), doc]));
		const candidates = [...workspaceDocuments];
		const locations: vscode.Location[] = [];

		// Bound concurrent file reads and Quarto parsing requests for large workspaces.
		for (let index = 0; index < candidates.length && !token.isCancellationRequested; index += batchSize) {
			const matches = await Promise.all(candidates.slice(index, index + batchSize).map(async ([key, uri]) => {
				const currentDocument = key === documentKey;
				const text = currentDocument ? documentText : await readSource(uri, openDocuments.get(key));
				if (!text?.includes(name) || token.isCancellationRequested) {
					return [];
				}
				const sourceBlocks = currentDocument ? blocks : await codeBlocks(text, quartoSource.test(uri.path));
				return sourceBlocks.filter(block => block.code.includes(name)).flatMap(({ firstLine, code }) =>
					rFunctionDefinitionRanges(parser, code, name).map(({ startPosition, endPosition }) =>
						new vscode.Location(uri, new vscode.Range(
							firstLine + startPosition.row, startPosition.column,
							firstLine + endPosition.row, endPosition.column,
						))));
			}));
			locations.push(...matches.flat());
		}
		return token.isCancellationRequested ? undefined : locations;
	}
}

async function codeBlocks(code: string, isQuarto: boolean): Promise<readonly RCodeBlock[]> {
	return isQuarto
		? await vscode.commands.executeCommand<RCodeBlock[]>('_quartoRCodeBlocks', code)
		: [{ firstLine: 0, code }];
}

async function readSource(uri: vscode.Uri, document: vscode.TextDocument | undefined): Promise<string | undefined> {
	if (document) {
		return document.getText();
	}
	try {
		return decoder.decode(await vscode.workspace.fs.readFile(uri));
	} catch {
		// A workspace file can disappear or become unreadable after findFiles.
		return undefined;
	}
}
