/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { asRecord, asText, configPath, encodeSettings, legacyConfigPath, readOptionalFile } from './settings';

export interface ProjectTask {
	index: number;
	title: string;
	done: boolean;
	pinned: boolean;
	tag?: string;
	notes?: string;
}

function readTasks(value: unknown): ProjectTask[] {
	return Array.isArray(value) ? value.flatMap((entry: unknown, index) => {
		const item = asRecord(entry);
		const title = asText(item?.title);
		if (!item || !title) {
			return [];
		}
		return [{
			index,
			title,
			done: item.done === true,
			pinned: item.pinned === true,
			tag: asText(item.tag),
			notes: typeof item.notes === 'string' ? item.notes : undefined,
		}];
	}) : [];
}

/** Identifies the task data behind the current task list. */
function taskRevision(raw: Record<string, unknown>): string {
	return JSON.stringify(raw.tasks);
}

/** Reads current project settings, falling back to the legacy path if needed. */
async function readProjectDetails(folder: vscode.Uri, current?: Uint8Array): Promise<Record<string, unknown>> {
	const bytes = current ?? await readOptionalFile(vscode.Uri.joinPath(folder, legacyConfigPath));
	if (!bytes) {
		return {};
	}
	try {
		const raw = asRecord(JSON.parse(new TextDecoder().decode(bytes)));
		if (raw && (raw.tasks === undefined || Array.isArray(raw.tasks))) {
			return raw;
		}
	} catch {
		// Invalid JSON and an invalid root object have the same recovery path.
	}
	throw new ProjectDetailsError(vscode.l10n.t("Check the JSON in {0}, then try again.", configPath));
}

/** Reads the standalone task list without changing either settings file. */
export async function loadProjectTasks(folder: vscode.Uri): Promise<{ tasks: ProjectTask[]; taskRevision: string }> {
	const current = await readOptionalFile(vscode.Uri.joinPath(folder, configPath));
	const raw = await readProjectDetails(folder, current);
	return { tasks: readTasks(raw.tasks), taskRevision: taskRevision(raw) };
}

export type TaskEdit =
	| { type: 'add-task'; title: string }
	| { type: 'delete-task'; index: number }
	| { type: 'set-task-pinned'; index: number; pinned: boolean }
	| { type: 'set-task-notes'; index: number; notes: string };

/** Provides a localized explanation when project details cannot be updated safely. */
export class ProjectDetailsError extends Error { }

const pendingEdits = new Map<string, Promise<void>>();

/** Applies an edit only if the task list still matches the displayed tasks. */
export async function editProjectTasks(folder: vscode.Uri, revision: string, edit: TaskEdit): Promise<void> {
	const update = () => updateProjectDetails(folder, raw => {
		if (taskRevision(raw) !== revision) {
			throw new ProjectDetailsError(vscode.l10n.t("The task list changed. Reload the task list and try again."));
		}
		const items = projectItems(raw);
		if (edit.type === 'add-task') {
			items.push({ title: edit.title, done: false });
			return;
		}
		const task = asRecord(items[edit.index]);
		if (!task) {
			throw new Error('Invalid task');
		}
		if (edit.type === 'delete-task') {
			items.splice(edit.index, 1);
		} else if (edit.type === 'set-task-pinned') {
			if (edit.pinned) {
				task.pinned = true;
			} else {
				delete task.pinned;
			}
		} else if (edit.notes.trim()) {
			task.notes = edit.notes;
		} else {
			delete task.notes;
		}
	});
	// Serialize edits from different instances of the picker in the same window.
	const key = folder.toString();
	const previous = pendingEdits.get(key);
	const pending = previous ? previous.then(update, update) : update();
	pendingEdits.set(key, pending);
	try {
		await pending;
	} finally {
		if (pendingEdits.get(key) === pending) {
			pendingEdits.delete(key);
		}
	}
}

/** Gets an editable list without discarding malformed project data. */
function projectItems(raw: Record<string, unknown>): unknown[] {
	const value = raw.tasks === undefined ? raw.tasks = [] : raw.tasks;
	if (!Array.isArray(value)) {
		throw new Error('Invalid project details');
	}
	return value;
}

/** Applies a task edit while preserving the other project settings. */
async function updateProjectDetails(folder: vscode.Uri, update: (raw: Record<string, unknown>) => void): Promise<void> {
	const uri = vscode.Uri.joinPath(folder, configPath);
	const current = await readOptionalFile(uri);
	const document = current && await vscode.workspace.openTextDocument(uri);
	if (document?.isDirty) {
		throw new ProjectDetailsError(vscode.l10n.t("Save or revert the unsaved changes in {0}, then try again.", configPath));
	}
	if (document?.isClosed) {
		throw new ProjectDetailsError(vscode.l10n.t("The project details editor was closed. Try saving again."));
	}
	const version = document?.version;
	const raw = await readProjectDetails(folder, document ? await vscode.workspace.fs.readFile(uri) : current);
	const before = JSON.stringify(raw);
	update(raw);
	if (JSON.stringify(raw) === before) {
		return;
	}
	if (document?.isDirty || document?.isClosed || document?.version !== version) {
		throw new ProjectDetailsError(vscode.l10n.t("The project details changed while saving. Try again.", configPath));
	}
	const updated = encodeSettings(raw);
	const edit = new vscode.WorkspaceEdit();
	if (document) {
		edit.replace(uri, new vscode.Range(0, 0, document.lineCount - 1, document.lineAt(document.lineCount - 1).text.length),
			new TextDecoder().decode(updated));
	} else {
		edit.createFile(uri, { contents: updated });
	}
	if (!await vscode.workspace.applyEdit(edit)) {
		throw new ProjectDetailsError(vscode.l10n.t("The edit could not be applied to {0}. Check that the file is writable and try again.", configPath));
	}
	if (document && !await document.save()) {
		throw new ProjectDetailsError(vscode.l10n.t("The editor could not save {0}. Check the file for a save conflict or write error.", configPath));
	}
}
