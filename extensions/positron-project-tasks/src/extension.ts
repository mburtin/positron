/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { registerTaskCounter, showTasksPicker } from './tasksPicker';

/** Selects a folder when the workspace contains more than one project. */
async function pickProjectFolder(): Promise<vscode.WorkspaceFolder | undefined> {
	const folders = vscode.workspace.workspaceFolders;
	if (!folders?.length) {
		await vscode.commands.executeCommand('workbench.action.files.openFolder');
		return undefined;
	}
	const folder = folders.length === 1 ? folders[0] : (await vscode.window.showQuickPick(
		folders.map(folder => ({ label: folder.name, description: folder.uri.path, folder })),
		{ placeHolder: vscode.l10n.t("Select a Project") },
	))?.folder;
	return folder && vscode.workspace.workspaceFolders?.some(candidate => candidate.uri.toString() === folder.uri.toString())
		? folder : undefined;
}

export function activate(context: vscode.ExtensionContext): void {
	context.subscriptions.push(
		vscode.commands.registerCommand('positron.projectTasks.show', async () => {
			const folder = await pickProjectFolder();
			if (folder) {
				await showTasksPicker(folder);
			}
		}),
		registerTaskCounter(),
	);
}
