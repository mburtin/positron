/*---------------------------------------------------------------------------------------------
 *  Copyright (C) 2026 Posit Software, PBC. All rights reserved.
 *  Licensed under the Elastic License 2.0. See LICENSE.txt for license information.
 *--------------------------------------------------------------------------------------------*/

import { ensureNoLeakedDisposables } from '../../../../../test/vitest/vitestUtils.js';
import { addQuartoVisualEditorLayoutStyles } from '../../common/quartoVisualEditorLayout.js';

describe('addQuartoVisualEditorLayoutStyles', () => {
	ensureNoLeakedDisposables();

	const html = '<html><head></head><body></body></html>';

	it('adds the layout styles to the head of the Quarto visual editor', () => {
		const result = addQuartoVisualEditorLayoutStyles(html, 'quarto.visualEditor');

		const head = result.slice(0, result.indexOf('</head>'));
		expect(head).toContain('.pm-div[layout-ncol="2"] { grid-template-columns: repeat(2, minmax(0, 1fr)); }');
		expect(head).toContain('.pm-div[layout-ncol][layout-valign="center"] { align-items: center; }');
	});

	it('leaves other webviews unchanged', () => {
		expect(addQuartoVisualEditorLayoutStyles(html, 'markdown.preview')).toBe(html);
		expect(addQuartoVisualEditorLayoutStyles(html, undefined)).toBe(html);
	});
});
