/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { editProjectTasks, loadProjectTasks, ProjectDetailsError, ProjectTask, TaskEdit } from './projectTasks';
import { configPath, legacyConfigPath } from './settings';

/** Context key holding the number of open tasks, shown as a badge on the Tasks button. */
const openTaskCountKey = 'positronProjectTasks.openTaskCount';

/**
 * Keeps the open task count of all workspace folders in a context key. The count is refreshed
 * when a project details file changes or when the workspace folders change.
 */
export function registerTaskCounter(): vscode.Disposable {
	let disposed = false;
	let generation = 0;
	const update = async () => {
		const run = ++generation;
		const counts = await Promise.all((vscode.workspace.workspaceFolders ?? []).map(async folder => {
			try {
				return (await loadProjectTasks(folder.uri)).tasks.filter(task => !task.done).length;
			} catch {
				return 0;
			}
		}));
		if (disposed || run !== generation) {
			return;
		}
		const count = counts.reduce((total, value) => total + value, 0);
		await vscode.commands.executeCommand('setContext', openTaskCountKey, count);
	};

	const watcher = vscode.workspace.createFileSystemWatcher(`**/{${configPath},${legacyConfigPath}}`);
	const disposable = vscode.Disposable.from(
		watcher,
		watcher.onDidCreate(() => void update()),
		watcher.onDidChange(() => void update()),
		watcher.onDidDelete(() => void update()),
		vscode.workspace.onDidChangeWorkspaceFolders(() => void update()),
	);
	void update();
	return new vscode.Disposable(() => {
		disposed = true;
		disposable.dispose();
	});
}

interface TaskItem extends vscode.QuickPickItem {
	readonly task?: ProjectTask;
	/** The title of the task to create when the item is selected. */
	readonly newTitle?: string;
}

/** Shows the first non-empty line of the notes of a task. */
function notesPreview(notes: string | undefined): string | undefined {
	return notes?.split('\n').map(line => line.trim()).find(line => line);
}

/**
 * Lists the open tasks of a project, with pinned tasks first. The input box creates a new task
 * rather than filtering the list. Selecting a task removes it; the list stays open so that
 * several tasks can be added or completed in a row.
 */
export async function showTasksPicker(folder: vscode.WorkspaceFolder): Promise<void> {
	const picker = vscode.window.createQuickPick<TaskItem>();
	const pinButton: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon('pin'), tooltip: vscode.l10n.t("Pin Task") };
	const unpinButton: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon('pinned'), tooltip: vscode.l10n.t("Unpin Task") };
	const notesButton: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon('note'), tooltip: vscode.l10n.t("Edit Notes") };
	const deleteButton: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon('trash'), tooltip: vscode.l10n.t("Delete Task") };
	picker.title = vscode.l10n.t("Project Tasks: {0}", folder.name);
	// The input is the title of a new task, so the tasks must keep their order and sections.
	picker.sortByLabel = false;

	let taskItems: TaskItem[] = [];
	let revision = '';
	let editing = false;
	let prompting = false;

	const taskItem = (task: ProjectTask): TaskItem => ({
		label: `$(circle-large-outline) ${task.title}`,
		description: task.tag,
		detail: notesPreview(task.notes),
		buttons: [task.pinned ? unpinButton : pinButton, notesButton, deleteButton],
		alwaysShow: true,
		task,
	});

	/** Shows the tasks, preceded by an item that creates the typed task. */
	const render = () => {
		const title = picker.value.trim();
		if (title) {
			picker.items = [{ label: `$(add) ${vscode.l10n.t("Add Task: {0}", title)}`, alwaysShow: true, newTitle: title }, ...taskItems];
		} else {
			picker.items = taskItems;
			// Pressing Enter on an empty input must not remove the first task.
			picker.activeItems = [];
		}
		// Accepting without an active item must not repeat the previous selection.
		picker.selectedItems = [];
	};

	const load = async () => {
		picker.busy = true;
		try {
			const { tasks, taskRevision } = await loadProjectTasks(folder.uri);
			const open = tasks.filter(task => !task.done);
			const pinned = open.filter(task => task.pinned);
			const unpinned = open.filter(task => !task.pinned);
			revision = taskRevision;
			if (pinned.length) {
				const sections = [
					{ label: vscode.l10n.t("Pinned"), tasks: pinned },
					{ label: vscode.l10n.t("Tasks"), tasks: unpinned },
				];
				taskItems = sections.filter(section => section.tasks.length).flatMap(section => [
					{ label: section.label, kind: vscode.QuickPickItemKind.Separator },
					...section.tasks.map(taskItem),
				]);
			} else {
				taskItems = unpinned.map(taskItem);
			}
			picker.placeholder = taskItems.length
				? vscode.l10n.t("Type a new task and press Enter, or select a task to complete and remove it")
				: vscode.l10n.t("Type a new task and press Enter");
		} catch {
			taskItems = [];
			picker.placeholder = vscode.l10n.t("The tasks could not be loaded. Check the project details in {0}.", configPath);
		} finally {
			render();
			picker.busy = false;
		}
	};

	/** Runs an input box over the picker, which hides it, and shows the picker again afterwards. */
	const prompt = async <T>(input: () => Thenable<T>): Promise<T> => {
		prompting = true;
		try {
			return await input();
		} finally {
			prompting = false;
			picker.show();
			// Showing the picker again activates the first item.
			render();
		}
	};

	const apply = async (edit: TaskEdit) => {
		editing = true;
		picker.enabled = false;
		try {
			await editProjectTasks(folder.uri, revision, edit);
			if (edit.type === 'add-task') {
				picker.value = '';
			}
		} catch (error) {
			void vscode.window.showWarningMessage(error instanceof ProjectDetailsError ? error.message
				: vscode.l10n.t("The task update could not be saved. Check the project details in {0} and try again.", configPath));
		} finally {
			editing = false;
			picker.enabled = true;
			await load();
		}
	};

	const disposables: vscode.Disposable[] = [
		picker,
		picker.onDidChangeValue(() => render()),
		picker.onDidAccept(async () => {
			const [item] = picker.selectedItems;
			if (!item || picker.busy || editing || prompting) {
				return;
			}
			if (item.newTitle) {
				await apply({ type: 'add-task', title: item.newTitle });
			} else if (item.task) {
				await apply({ type: 'delete-task', index: item.task.index });
			}
		}),
		picker.onDidTriggerItemButton(async ({ item, button }) => {
			const task = item.task;
			if (!task || picker.busy || editing || prompting) {
				return;
			}
			if (button === pinButton || button === unpinButton) {
				await apply({ type: 'set-task-pinned', index: task.index, pinned: !task.pinned });
				return;
			}
			if (button === deleteButton) {
				const deleteLabel = vscode.l10n.t("Delete Task");
				const confirmed = await prompt(() => vscode.window.showWarningMessage(
					vscode.l10n.t("Delete the task “{0}”?", task.title), { modal: true }, deleteLabel));
				if (confirmed === deleteLabel) {
					await apply({ type: 'delete-task', index: task.index });
				}
				return;
			}
			const notes = await prompt(() => vscode.window.showInputBox({
				title: vscode.l10n.t("Notes for {0}", task.title),
				value: task.notes ?? '',
			}));
			if (notes !== undefined) {
				await apply({ type: 'set-task-notes', index: task.index, notes });
			}
		}),
		picker.onDidHide(() => {
			if (!prompting) {
				vscode.Disposable.from(...disposables).dispose();
			}
		}),
	];

	picker.show();
	await load();
}
