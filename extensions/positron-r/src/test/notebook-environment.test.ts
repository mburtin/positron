/*---------------------------------------------------------------------------------------------
 *  Copyright (C) 2026 Posit Software, PBC. All rights reserved.
 *  Licensed under the Elastic License 2.0. See LICENSE.txt for license information.
 *--------------------------------------------------------------------------------------------*/

import './mocha-setup';

import * as positron from 'positron';
import * as vscode from 'vscode';
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
import * as testKit from './kit';
import { RSession } from '../session';

/**
 * A notebook (or Quarto document) in a subfolder starts in that folder, and
 * still gets the environment of the enclosing project.
 */
suite('Notebook session environment', () => {
	let root: string;
	let documentDir: string;
	let session: RSession | undefined;

	suiteSetup(async () => {
		root = await fs.promises.mkdtemp(path.join(vscode.workspace.workspaceFolders![0].uri.fsPath, 'r-project-'));
		documentDir = path.join(root, 'documents', 'analysis');

		await fs.promises.mkdir(documentDir, { recursive: true });
		await fs.promises.mkdir(path.join(root, 'renv'), { recursive: true });
		// A relative source(), just as in an renv project's .Rprofile.
		await fs.promises.writeFile(path.join(root, 'renv.lock'), '{}');
		await fs.promises.writeFile(path.join(root, '.Rprofile'), 'source("renv/activate.R")\n');
		await fs.promises.writeFile(path.join(root, 'renv', 'activate.R'),
			'Sys.setenv(POSITRON_TEST_PROFILE_DIR = getwd())\n');
		await fs.promises.writeFile(path.join(root, '.Renviron'),
			'POSITRON_TEST_PROJECT_ENV=loaded\n');
	});

	suiteTeardown(async () => {
		// A notebook session is shut down, not deleted, like its notebook does.
		await session?.shutdown();
		if (root) {
			await fs.promises.rm(root, { recursive: true, force: true });
		}
	});

	/**
	 * Check what the session has loaded and where it runs code
	 *
	 * @returns The process ID of the R that answered
	 */
	async function assertEnvironment(target: RSession): Promise<string> {
		const output = path.join(documentDir, 'output.txt');
		await fs.promises.rm(output, { force: true });
		await target.execute(
			`writeLines(c(
				normalizePath(c(Sys.getenv("POSITRON_TEST_PROFILE_DIR"), getwd()), "/", FALSE),
				Sys.getenv("POSITRON_TEST_PROJECT_ENV"),
				paste0("[", Sys.getenv("R_PROFILE_USER"), Sys.getenv("R_ENVIRON_USER"),
					Sys.getenv("POSITRON_R_PROJECT_PROFILE"), Sys.getenv("POSITRON_R_PROJECT_ENVIRON"),
					Sys.getenv("POSITRON_R_PROJECT_PROFILE_SCRIPT"), "]"),
				Sys.getpid()
			), "output.txt")`,
			randomUUID(),
			positron.RuntimeCodeExecutionMode.Interactive,
			positron.RuntimeErrorBehavior.Continue);

		const directories = await Promise.all([root, documentDir]
			.map(async dir => (await fs.promises.realpath(dir)).replace(/\\/g, '/')));
		let pid = '';
		await testKit.pollForSuccess(async () => {
			const contents = await fs.promises.readFile(output, 'utf8').catch(() => '');
			const lines = contents.split(/\r?\n/).filter(Boolean);
			assert.deepStrictEqual(lines.slice(0, 4), [...directories, 'loaded', '[]']);
			assert.ok(lines[4]);
			pid = lines[4];
		}, 50, 20_000);
		return pid;
	}

	test('loads the project environment while running in the document folder', async () => {
		let runtimeId: string | undefined;
		await testKit.pollForSuccess(async () => {
			const runtime = await Promise.resolve(positron.runtime.getPreferredRuntime('r')).catch(() => undefined);
			runtimeId = runtime?.runtimeId;
			assert.ok(runtimeId);
		}, 50, 30_000);

		session = await positron.runtime.startLanguageRuntime(
			runtimeId!,
			'Test: notebook environment',
			vscode.Uri.file(path.join(documentDir, 'analysis.ipynb'))) as RSession;

		const firstPid = await assertEnvironment(session);

		await positron.runtime.restartSession(session.metadata.sessionId);

		assert.notStrictEqual(await assertEnvironment(session), firstPid);
	});
});
