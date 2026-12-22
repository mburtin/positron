/*---------------------------------------------------------------------------------------------
 *  Copyright (C) 2026 Posit Software, PBC. All rights reserved.
 *  Licensed under the Elastic License 2.0. See LICENSE.txt for license information.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { getProjectEnvironmentVariables } from './r-project-environment';

describe('getProjectEnvironmentVariables', () => {
	let temp: string;
	let workspace: string;
	let analysis: string;
	let documents: string;

	beforeEach(async () => {
		temp = await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'r-project-environment-')));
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

	const getVariables = (options?: Partial<Parameters<typeof getProjectEnvironmentVariables>[0]>) =>
		getProjectEnvironmentVariables({
			directory: documents,
			workspaceFolders: [workspace],
			userEnvironment: {},
			userArguments: [],
			profileScript: path.join(temp, 'project-profile.R'),
			...options,
		});

	const profileVariables = (directory: string) => ({
		R_PROFILE_USER: path.join(temp, 'project-profile.R'),
		POSITRON_R_PROJECT_PROFILE: path.join(directory, '.Rprofile'),
		POSITRON_R_PROJECT_PROFILE_SCRIPT: path.join(temp, 'project-profile.R'),
	});

	const environVariables = (directory: string) => ({
		R_ENVIRON_USER: path.join(directory, '.Renviron'),
		POSITRON_R_PROJECT_ENVIRON: path.join(directory, '.Renviron'),
	});

	it('finds both project startup files several directories above R', async () => {
		await addFile(workspace, '.Rprofile');
		await addFile(workspace, '.Renviron');
		expect(await getVariables()).toEqual({ ...profileVariables(workspace), ...environVariables(workspace) });
	});

	it('selects the nearest file of each kind independently', async () => {
		await addFile(workspace, '.Rprofile');
		await addFile(workspace, '.Renviron');
		await addFile(analysis, '.Renviron');
		expect(await getVariables()).toEqual({ ...profileVariables(workspace), ...environVariables(analysis) });
	});

	it('prefers the nearest profile, not a chain of profiles', async () => {
		await addFile(workspace, '.Rprofile');
		await addFile(analysis, '.Rprofile');
		expect(await getVariables()).toEqual(profileVariables(analysis));
	});

	it('does not replace a profile R already finds in its working directory', async () => {
		await addFile(workspace, '.Rprofile');
		await addFile(workspace, '.Renviron');
		await addFile(documents, '.Rprofile');
		expect(await getVariables()).toEqual(environVariables(workspace));
	});

	it('does not replace a local environment file', async () => {
		await addFile(workspace, '.Rprofile');
		await addFile(workspace, '.Renviron');
		await addFile(documents, '.Renviron');
		expect(await getVariables()).toEqual(profileVariables(workspace));
	});

	it.each(['renv.lock', 'rproj.toml', 'nested.Rproj'])('does not cross an independent project with %s', async marker => {
		await addFile(workspace, '.Rprofile');
		await addFile(workspace, '.Renviron');
		await addFile(analysis, marker);
		await addFile(analysis, '.Rprofile');
		expect(await getVariables()).toEqual(profileVariables(analysis));
	});

	it('stops at the innermost matching workspace folder', async () => {
		await addFile(workspace, '.Rprofile');
		expect(await getVariables({ workspaceFolders: [workspace, analysis] })).toEqual({});
	});

	it('does not look above the workspace or use a profile from another workspace', async () => {
		await addFile(temp, '.Rprofile');
		await addFile(workspace, '.Rprofile');
		const elsewhere = path.join(temp, 'elsewhere');
		await fs.promises.mkdir(elsewhere);
		expect(await getVariables({ directory: elsewhere, workspaceFolders: [workspace] })).toEqual({});
		expect(await getVariables({ directory: elsewhere, workspaceFolders: [workspace, elsewhere] })).toEqual({});
		expect(await getVariables({ workspaceFolders: [] })).toEqual({});
	});

	it('does not traverse a symbolic link to a directory outside the workspace', async () => {
		const elsewhere = path.join(temp, 'external-project');
		await fs.promises.mkdir(elsewhere);
		await addFile(elsewhere, '.Rprofile');
		await fs.promises.symlink(elsewhere, path.join(workspace, 'linked'), 'junction');
		expect(await getVariables({ directory: path.join(workspace, 'linked') })).toEqual({});
	});

	it.skipIf(process.platform === 'win32')('does not follow a parent profile symlink outside the workspace', async () => {
		await addFile(temp, '.Rprofile');
		await fs.promises.symlink(path.join(temp, '.Rprofile'), path.join(workspace, '.Rprofile'));
		expect(await getVariables()).toEqual({});
	});

	it.each([
		{ userArguments: ['--vanilla'] },
		{ userArguments: ['--no-init-file', '--no-environ'] },
		{ userEnvironment: { R_PROFILE_USER: 'mine', R_ENVIRON_USER: 'mine' } },
		{ userEnvironment: { R_PROFILE_USER: '', R_ENVIRON_USER: '' } },
	])('respects explicit user settings %j', async options => {
		await addFile(workspace, '.Rprofile');
		await addFile(workspace, '.Renviron');
		expect(await getVariables(options)).toEqual({});
	});

	it('respects per-file startup flags independently', async () => {
		await addFile(workspace, '.Rprofile');
		await addFile(workspace, '.Renviron');
		expect(await getVariables({ userArguments: ['--no-init-file'] })).toEqual(environVariables(workspace));
		expect(await getVariables({ userArguments: ['--no-environ'] })).toEqual(profileVariables(workspace));
	});

	it('keeps explicit profile settings without disabling the parent environment', async () => {
		await addFile(workspace, '.Rprofile');
		await addFile(workspace, '.Renviron');
		expect(await getVariables({ userEnvironment: { R_PROFILE_USER: 'mine' } })).toEqual(environVariables(workspace));
	});

	it.skipIf(process.platform !== 'win32')('respects case-insensitive Windows environment variable names', async () => {
		await addFile(workspace, '.Rprofile');
		await addFile(workspace, '.Renviron');
		expect(await getVariables({ userEnvironment: { r_profile_user: 'mine', r_environ_user: 'mine' } })).toEqual({});
	});
});
