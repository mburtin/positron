/*---------------------------------------------------------------------------------------------
 *  Copyright (C) 2026 Posit Software, PBC. All rights reserved.
 *  Licensed under the Elastic License 2.0. See LICENSE.txt for license information.
 *--------------------------------------------------------------------------------------------*/

import { getConsoleTabListLayout } from '../../../positronConsole/browser/components/consoleTabListLayout.js';

describe('getConsoleTabListLayout', () => {
	test('defaults to one fifth of the view', () => {
		expect(getConsoleTabListLayout(1000, undefined, true).tabListWidth).toBe(200);
	});

	test('uses the detailed width the user chose', () => {
		expect(getConsoleTabListLayout(1000, 300, true).tabListWidth).toBe(300);
	});

	test('snaps below the 60px threshold to the existing 32px compact width', () => {
		expect(getConsoleTabListLayout(600, 59, true)).toEqual({ compact: true, tabListWidth: 32, paneWidth: 568 });
		expect(getConsoleTabListLayout(600, 60, true)).toEqual({ compact: false, tabListWidth: 60, paneWidth: 540 });
	});

	test('keeps a detailed list detailed when space is constrained and restores its preferred width when space grows', () => {
		expect([170, 300].map(width => getConsoleTabListLayout(width, 150, true)))
			.toMatchObject([{ compact: false, tabListWidth: 60 }, { compact: false, tabListWidth: 150 }]);
	});

	test('leaves room for the pane', () => {
		expect(getConsoleTabListLayout(1000, 990, true))
			.toMatchObject({ tabListWidth: 880, paneWidth: 120 });
	});

	test('keeps room for the pane when the entire view is narrower than the compact list', () => {
		expect(getConsoleTabListLayout(28, undefined, true))
			.toMatchObject({ tabListWidth: 27, paneWidth: 1 });
	});

	test('uses the entire view for the pane when the list is hidden', () => {
		expect(getConsoleTabListLayout(1000, 150, false))
			.toMatchObject({ tabListWidth: 0, paneWidth: 1000 });
	});
});
