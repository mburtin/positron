/*---------------------------------------------------------------------------------------------
 *  Copyright (C) 2026 Posit Software, PBC. All rights reserved.
 *  Licensed under the Elastic License 2.0. See LICENSE.txt for license information.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'fs';
import * as path from 'path';

export interface ProjectEnvironmentOptions {
	/** The directory R starts in */
	directory: string;
	/** The paths of the open workspace folders */
	workspaceFolders: readonly string[];
	/** The environment variables the user has already set for R */
	userEnvironment: Record<string, string | undefined>;
	/** The extra command line arguments the user passes to R */
	userArguments: readonly string[];
	/** The R script that sources a project profile */
	profileScript: string;
}

/**
 * Form the environment variables that make R, started in a subfolder of a
 * project, load the project's `.Rprofile` and `.Renviron`. R only looks for
 * them in the folder it starts in, so a notebook (or Quarto document) in a
 * subfolder would otherwise miss them.
 *
 * The files come from the nearest folder, from `directory` up to its workspace
 * folder, that holds either one. This is the criterion Ark uses to anchor
 * `source()` calls (posit-dev/ark#1429).
 *
 * @returns The variables to add to the kernel's environment. Empty when R finds
 *  the files by itself, when there are none, or when `directory` is outside the
 *  workspace.
 */
export async function getProjectEnvironmentVariables(
	options: ProjectEnvironmentOptions
): Promise<Record<string, string>> {
	const { directory, userEnvironment, userArguments } = options;
	const variables: Record<string, string> = {};

	const project = await findEnvironmentDirectory(directory, options.workspaceFolders);
	if (project === undefined || path.relative(project, directory) === '') {
		return variables;
	}

	// Leave alone whatever the user has already decided
	const isUserControlled = (variable: string, ...disablingArguments: string[]) =>
		userEnvironment[variable] !== undefined ||
		userArguments.some(arg => arg === '--vanilla' || disablingArguments.includes(arg));

	const profile = path.join(project, '.Rprofile');
	if (await isFile(profile) && !isUserControlled('R_PROFILE_USER', '--no-init-file')) {
		variables.R_PROFILE_USER = options.profileScript;
		variables.POSITRON_R_PROJECT_PROFILE = profile;
	}

	const environ = path.join(project, '.Renviron');
	if (await isFile(environ) && !isUserControlled('R_ENVIRON_USER', '--no-environ')) {
		variables.R_ENVIRON_USER = environ;
		variables.POSITRON_R_PROJECT_ENVIRON = environ;

		// rig's `.Renviron` names its library with a relative path unless this
		// variable provides one
		const rigLibrary = path.join(project, '.rvenvlib');
		if (userEnvironment.RVENV_CHILD_R_LIBS_USER === undefined && await isDirectory(rigLibrary)) {
			variables.RVENV_CHILD_R_LIBS_USER = rigLibrary;
		}
	}

	return variables;
}

async function findEnvironmentDirectory(
	directory: string,
	workspaceFolders: readonly string[]
): Promise<string | undefined> {
	// With nested workspace folders, the outermost one bounds the search
	const root = workspaceFolders
		.filter(folder => isWithin(directory, folder))
		.sort((a, b) => a.length - b.length)[0];
	if (root === undefined) {
		return undefined;
	}

	for (let current = path.resolve(directory); ; current = path.dirname(current)) {
		const found = await Promise.all(
			['.Rprofile', '.Renviron'].map(file => isFile(path.join(current, file))));
		if (found.includes(true)) {
			return current;
		}
		if (path.relative(root, current) === '') {
			return undefined;
		}
	}
}

async function isFile(file: string): Promise<boolean> {
	try {
		return (await fs.promises.stat(file)).isFile();
	} catch {
		return false;
	}
}

async function isDirectory(directory: string): Promise<boolean> {
	try {
		return (await fs.promises.stat(directory)).isDirectory();
	} catch {
		return false;
	}
}

function isWithin(directory: string, folder: string): boolean {
	const relative = path.relative(folder, directory);
	return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}
