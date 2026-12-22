/*---------------------------------------------------------------------------------------------
 *  Copyright (C) 2026 Posit Software, PBC. All rights reserved.
 *  Licensed under the Elastic License 2.0. See LICENSE.txt for license information.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'fs';
import * as path from 'path';

interface ProjectEnvironmentOptions {
	/** The actual directory the R process starts in, not the active console's. */
	directory: string;
	/** Local, trusted workspace folders. */
	workspaceFolders: readonly string[];
	/** Explicit environment variables already present for this process. */
	userEnvironment: NodeJS.ProcessEnv;
	/** Arguments passed to R, not to the kernel executable. */
	userArguments: readonly string[];
	/** Absolute path to the bundled profile that sources the project profile. */
	profileScript: string;
}

/**
 * Let R started below a project find its startup files without changing its
 * working directory. This is a fallback: local files and explicit R startup
 * settings keep their native behavior. Never search outside the workspace or
 * across an independent nested R project.
 */
export async function getProjectEnvironmentVariables(
	options: ProjectEnvironmentOptions
): Promise<Record<string, string>> {
	const { directory, workspaceFolders, userEnvironment, userArguments, profileScript } = options;
	const variables: Record<string, string> = {};
	const userControls = (name: string, disablingArgument: string) =>
		Object.keys(userEnvironment).some(key =>
			(key === name || (process.platform === 'win32' && key.toUpperCase() === name)) &&
			userEnvironment[key] !== undefined) ||
		userArguments.includes('--vanilla') || userArguments.includes(disablingArgument);

	let findProfile = !userControls('R_PROFILE_USER', '--no-init-file');
	let findEnviron = !userControls('R_ENVIRON_USER', '--no-environ');
	if ((!findProfile && !findEnviron) || !path.isAbsolute(directory)) {
		return variables;
	}

	// Choose the innermost matching workspace, not the first folder in a
	// multi-root workspace. Resolve symlinks before searching so a directory
	// linked to a different project cannot pull in that project's profile.
	const root = workspaceFolders
		.filter(folder => isWithin(directory, folder))
		.sort((a, b) => b.length - a.length)[0];
	if (!root) {
		return variables;
	}
	const [realRoot, start] = await Promise.all([realPath(root), realPath(directory)]);
	if (!realRoot || !start || !isWithin(start, realRoot)) {
		return variables;
	}

	for (let current = start; ; current = path.dirname(current)) {
		const profile = path.join(current, '.Rprofile');
		const environ = path.join(current, '.Renviron');
		const [hasProfile, hasEnviron] = await Promise.all([
			findProfile && isFile(profile),
			findEnviron && isFile(environ),
		]);
		// Find the two files independently, as R does. A local file is never
		// wrapped, and a nearer file shadows a more distant one.
		if (hasProfile) {
			findProfile = false;
			if (current !== start && await isWithinWorkspaceFile(profile, realRoot)) {
				variables.R_PROFILE_USER = profileScript;
				variables.POSITRON_R_PROJECT_PROFILE = profile;
				variables.POSITRON_R_PROJECT_PROFILE_SCRIPT = profileScript;
			}
		}
		if (hasEnviron) {
			findEnviron = false;
			if (current !== start && await isWithinWorkspaceFile(environ, realRoot)) {
				variables.R_ENVIRON_USER = environ;
				variables.POSITRON_R_PROJECT_ENVIRON = environ;
			}
		}

		if ((!findProfile && !findEnviron) || current === realRoot || await isProjectRoot(current)) {
			break;
		}
	}

	return variables;
}

/** Recognize independent R projects even when their startup files are missing. */
async function isProjectRoot(directory: string): Promise<boolean> {
	try {
		const entries = await fs.promises.readdir(directory, { withFileTypes: true });
		return entries.some(entry =>
			(entry.isFile() || entry.isSymbolicLink()) &&
			(entry.name === 'renv.lock' || entry.name === 'rproj.toml' ||
				entry.name.toLowerCase().endsWith('.rproj')));
	} catch {
		// An unreadable folder must not cause us to pick a more distant project.
		return true;
	}
}

async function realPath(file: string): Promise<string | undefined> {
	try {
		return await fs.promises.realpath(file);
	} catch {
		return undefined;
	}
}

async function isFile(file: string): Promise<boolean> {
	try {
		return (await fs.promises.stat(file)).isFile();
	} catch {
		return false;
	}
}

async function isWithinWorkspaceFile(file: string, root: string): Promise<boolean> {
	const target = await realPath(file);
	return target !== undefined && isWithin(target, root);
}

function isWithin(directory: string, folder: string): boolean {
	const relative = path.relative(folder, directory);
	return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}
