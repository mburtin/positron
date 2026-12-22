/*---------------------------------------------------------------------------------------------
 *  Copyright (C) 2026 Posit Software, PBC. All rights reserved.
 *  Licensed under the Elastic License 2.0. See LICENSE.txt for license information.
 *--------------------------------------------------------------------------------------------*/

import { useEffect, useState } from 'react';
import { usePositronReactServicesContext } from '../../../../../base/browser/positronReactRendererContext.js';
import { usePositronConfiguration } from '../../../../../base/browser/positronReactHooks.js';
import { VerticalSplitterResizeParams } from '../../../../../base/browser/ui/positronComponents/splitters/verticalSplitter.js';
import { StorageScope, StorageTarget } from '../../../../../platform/storage/common/storage.js';
import { CONSOLE_TABS_LOCATION_SETTING_ID } from '../../../../services/positronConsole/browser/interfaces/positronConsoleService.js';

const COMPACT_TAB_LIST_WIDTH = 32;
const MINIMUM_DETAILED_TAB_LIST_WIDTH = 60;
const MINIMUM_PANE_WIDTH = 120;
const WIDTH_STORAGE_KEY = 'positron.console.tabListWidth';

function snapTabListWidth(width: number): number {
	return width < MINIMUM_DETAILED_TAB_LIST_WIDTH ? COMPACT_TAB_LIST_WIDTH : width;
}

/**
 * Use the existing compact mode for both session lists. Keep the preferred width
 * independently of temporary space constraints or visibility.
 */
export function getConsoleTabListLayout(width: number, preferredWidth: number | undefined, visible: boolean) {
	if (!visible || width <= 1) {
		return { tabListWidth: 0, paneWidth: Math.max(0, width), compact: false };
	}
	const preferred = snapTabListWidth(preferredWidth ?? Math.trunc(width / 5));
	const minimum = Math.min(preferred, MINIMUM_DETAILED_TAB_LIST_WIDTH);
	const tabListWidth = Math.min(width - 1, Math.max(minimum, Math.min(preferred, width - MINIMUM_PANE_WIDTH)));
	return { tabListWidth, paneWidth: width - tabListWidth, compact: tabListWidth < MINIMUM_DETAILED_TAB_LIST_WIDTH };
}

/**
 * Supplies the shared layout and sash handlers for the console and unified session lists.
 */
export function useConsoleTabListLayout(width: number, visible: boolean) {
	const { storageService } = usePositronReactServicesContext();
	const [preferredWidth, setPreferredWidth] = useState(() => storageService.getNumber(WIDTH_STORAGE_KEY, StorageScope.PROFILE));
	const tabListOnLeft = usePositronConfiguration<string>(CONSOLE_TABS_LOCATION_SETTING_ID) === 'left';
	const layout = getConsoleTabListLayout(width, preferredWidth, visible);

	useEffect(() => {
		if (visible && width > 1 && preferredWidth === undefined) {
			setPreferredWidth(snapTabListWidth(Math.trunc(width / 5)));
		}
	}, [visible, width, preferredWidth]);

	const splitterProps = {
		invert: tabListOnLeft,
		onBeginResize: (): VerticalSplitterResizeParams => ({
			minimumWidth: Math.min(MINIMUM_PANE_WIDTH, layout.paneWidth),
			maximumWidth: width - Math.min(COMPACT_TAB_LIST_WIDTH, width - 1),
			startingWidth: layout.paneWidth,
		}),
		onResize: (newPaneWidth: number) => {
			const preferred = snapTabListWidth(width - newPaneWidth);
			setPreferredWidth(preferred);
			storageService.store(WIDTH_STORAGE_KEY, preferred, StorageScope.PROFILE, StorageTarget.USER);
		},
	};
	return { ...layout, tabListOnLeft, splitterProps };
}
