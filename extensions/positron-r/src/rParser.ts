/*---------------------------------------------------------------------------------------------
 *  Copyright (C) 2026 Posit Software, PBC. All rights reserved.
 *  Licensed under the Elastic License 2.0. See LICENSE.txt for license information.
 *--------------------------------------------------------------------------------------------*/

import * as path from 'path';
import Parser from 'web-tree-sitter';
import { EXTENSION_ROOT_DIR } from './constants';

let parser: Promise<Parser> | undefined;

/** Load the packaged R grammar on the first parse request, independently of Ark. */
export function getRParser(): Promise<Parser> {
	return parser ??= loadParser();
}

async function loadParser(): Promise<Parser> {
	await Parser.init();
	const language = await Parser.Language.load(path.join(EXTENSION_ROOT_DIR, 'resources', 'testing', 'tree-sitter-r.wasm'));
	const parser = new Parser();
	parser.setLanguage(language);
	return parser;
}
