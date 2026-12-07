/*---------------------------------------------------------------------------------------------
 *  Copyright (C) 2026 Posit Software, PBC. All rights reserved.
 *  Licensed under the Elastic License 2.0. See LICENSE.txt for license information.
 *--------------------------------------------------------------------------------------------*/

import { parseQuartoBook } from '../../quartoBooks.js';

describe('parseQuartoBook', () => {
	it('reads the title and output directory of a book with a rich configuration', () => {
		const source = [
			'# My thesis',
			'project:',
			'  type: book',
			'  output-dir: ../docs',
			'  pre-render:',
			'  - scripts/prepare.R',
			'',
			'book:',
			'  chapters:',
			'  - index.qmd',
			'  - part: "Methods"',
			'    chapters:',
			'    - methods.qmd',
			'  appendices:',
			'    - annex.qmd',
			'  description: |',
			'    Two lines',
			'    of text.',
			'  title: "Thesis: a study" # shown on the button',
			'  author:',
			'    - name: A. Author',
			'      affiliations:',
			'        - University',
			'',
			'format:',
			'  html:',
			'    theme: [cosmo, brand]',
			'  pdf:',
			'    documentclass: scrreprt',
		].join('\n');

		expect(parseQuartoBook(source)).toEqual({ title: 'Thesis: a study', outputDirectory: '../docs' });
	});

	it('defaults to the _book output directory and no title', () => {
		expect(parseQuartoBook('project:\r\n  type: book\r\n')).toEqual({ title: undefined, outputDirectory: '_book' });
	});

	it.each([
		['a website', 'project:\n  type: website\n'],
		['a project without a type', 'format: html\n'],
		['an empty file', ''],
	])('ignores %s', (_name, source) => {
		expect(parseQuartoBook(source)).toBeUndefined();
	});
});
