/*---------------------------------------------------------------------------------------------
 *  Copyright (C) 2026 Posit Software, PBC. All rights reserved.
 *  Licensed under the Elastic License 2.0. See LICENSE.txt for license information.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { getProjectEnvironmentVariables, ProjectEnvironmentOptions } from './project-environment';

describe('getProjectEnvironmentVariables', () => {
	let temp: string;
	let workspace: string;
	let analysis: string;
	let documents: string;

	beforeEach(async () => {
		temp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'project-environment-'));
		workspace = path.join(temp, 'workspace');
		analysis = path.join(workspace, 'analysis');
		documents = path.join(analysis, 'documents');
		await fs.promises.mkdir(documents, { recursive: true });
	});

	afterEach(async () => {
		await fs.promises.rm(temp, { recursive: true, force: true });
	});

	const addFile = (directory: string, file: string) =>
		fs.promises.writeFile(path.join(directory, file), '');

	const getVariables = (options?: Partial<ProjectEnvironmentOptions>) =>
		getProjectEnvironmentVariables({
			directory: documents,
			workspaceFolders: [workspace],
			userEnvironment: {},
			userArguments: [],
			profileScript: 'project-profile.R',
			...options,
		});

	const profileVariables = (directory: string) => ({
		R_PROFILE_USER: 'project-profile.R',
		POSITRON_R_PROJECT_PROFILE: path.join(directory, '.Rprofile'),
	});

	const environVariables = (directory: string) => ({
		R_ENVIRON_USER: path.join(directory, '.Renviron'),
		POSITRON_R_PROJECT_ENVIRON: path.join(directory, '.Renviron'),
	});

	it('loads the profile of a parent folder', async () => {
		await addFile(workspace, '.Rprofile');

		expect(await getVariables()).toEqual(profileVariables(workspace));
	});

	it('loads the environment file of a parent folder', async () => {
		await addFile(workspace, '.Renviron');

		expect(await getVariables()).toEqual(environVariables(workspace));
	});

	it('takes both files from the nearest folder that has either', async () => {
		await addFile(workspace, '.Rprofile');
		await addFile(analysis, '.Renviron');

		expect(await getVariables()).toEqual(environVariables(analysis));
	});

	it('gives rig an absolute path to its library', async () => {
		await addFile(workspace, '.Renviron');
		await fs.promises.mkdir(path.join(workspace, '.rvenvlib'));

		expect(await getVariables()).toEqual({
			...environVariables(workspace),
			RVENV_CHILD_R_LIBS_USER: path.join(workspace, '.rvenvlib'),
		});
	});

	it('leaves R to find the files in the folder it starts in', async () => {
		await addFile(workspace, '.Rprofile');
		await addFile(documents, '.Renviron');

		expect(await getVariables()).toEqual({});
	});

	it('does not search above the workspace folder', async () => {
		await addFile(temp, '.Rprofile');

		expect(await getVariables()).toEqual({});
	});

	it('searches up to the outermost of nested workspace folders', async () => {
		await addFile(workspace, '.Rprofile');

		expect(await getVariables({ workspaceFolders: [analysis, workspace] }))
			.toEqual(profileVariables(workspace));
	});

	it('ignores folders outside the workspace', async () => {
		await addFile(analysis, '.Rprofile');

		expect(await getVariables({ workspaceFolders: [path.join(temp, 'elsewhere')] })).toEqual({});
		expect(await getVariables({ workspaceFolders: [] })).toEqual({});
	});

	it.each([
		{ userArguments: ['--vanilla'] },
		{ userArguments: ['--no-init-file', '--no-environ'] },
		{ userEnvironment: { R_PROFILE_USER: 'mine', R_ENVIRON_USER: 'mine' } },
	])('respects the user choice $userArguments $userEnvironment', async options => {
		await addFile(workspace, '.Rprofile');
		await addFile(workspace, '.Renviron');

		expect(await getVariables(options)).toEqual({});
	});
});
