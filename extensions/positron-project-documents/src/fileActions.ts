/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { posix } from 'node:path';
import { findNodeAtLocation, parseTree, type ParseError } from 'jsonc-parser';
import * as vscode from 'vscode';

export const descriptionFile = 'data-descriptions.json';

export async function chooseProjectFolder(): Promise<vscode.WorkspaceFolder | undefined> {
	const folders = vscode.workspace.workspaceFolders ?? [];
	if (folders.length <= 1) {
		return folders[0];
	}
	const selected = await vscode.window.showQuickPick(
		folders.map(folder => ({ label: folder.name, description: folder.uri.fsPath, folder })),
		{ placeHolder: vscode.l10n.t("Select a Project Folder") },
	);
	return selected?.folder;
}

export function validateName(name: string): string | undefined {
	if (!name.trim() || name.trim() !== name || /[<>:"/\\|?*]/.test(name) || name.endsWith('.')) {
		return vscode.l10n.t("Enter a valid name without path separators or surrounding spaces.");
	}
	return undefined;
}

export async function statIfExists(uri: vscode.Uri): Promise<vscode.FileStat | undefined> {
	try {
		return await vscode.workspace.fs.stat(uri);
	} catch (error) {
		if (!(error instanceof vscode.FileSystemError) || error.code !== 'FileNotFound') {
			throw error;
		}
		return undefined;
	}
}

export async function moveProjectFile(folder: vscode.WorkspaceFolder, source: vscode.Uri, target: vscode.Uri): Promise<void> {
	if (source.toString() === target.toString()) {
		return;
	}
	const edit = new vscode.WorkspaceEdit();
	edit.renameFile(source, target, { overwrite: false });
	const from = posix.relative(folder.uri.path, source.path);
	const to = posix.relative(folder.uri.path, target.path);
	const metadata = await addDescriptionEdit(edit, folder, from, to);
	if (!await vscode.workspace.applyEdit(edit)) {
		throw new Error(vscode.l10n.t("Could not move {0} to {1}. Check that the destination does not already exist.", from, to));
	}
	if (metadata && !await metadata.save()) {
		await vscode.window.showTextDocument(metadata);
		throw new Error(vscode.l10n.t("The file was moved. Save {0} to keep its description at the new path.", descriptionFile));
	}
}

async function addDescriptionEdit(
	edit: vscode.WorkspaceEdit,
	folder: vscode.WorkspaceFolder,
	from: string,
	to: string,
): Promise<vscode.TextDocument | undefined> {
	if (!/^data\//i.test(from)) {
		return undefined;
	}
	const uri = vscode.Uri.joinPath(folder.uri, descriptionFile);
	if (!await statIfExists(uri)) {
		return undefined;
	}
	const document = await vscode.workspace.openTextDocument(uri);
	const errors: ParseError[] = [];
	const root = parseTree(document.getText(), errors, { disallowComments: true });
	if (errors.length || root?.type !== 'object') {
		throw new Error(vscode.l10n.t("Fix the JSON in {0} before moving this file.", descriptionFile));
	}
	const keys = root.children?.filter(property => property.children?.[0]?.value === from) ?? [];
	if (keys.length === 0) {
		return undefined;
	}
	if (document.isDirty) {
		throw new Error(vscode.l10n.t("Save {0} before moving this file.", descriptionFile));
	}
	if (keys.length > 1 || findNodeAtLocation(root, [to])) {
		throw new Error(vscode.l10n.t("Resolve the conflicting entries in {0} before moving this file.", descriptionFile));
	}
	const key = keys[0].children![0];
	const start = document.positionAt(key.offset);
	const end = document.positionAt(key.offset + key.length);
	edit.replace(uri, new vscode.Range(start, end), JSON.stringify(to));
	return document;
}
