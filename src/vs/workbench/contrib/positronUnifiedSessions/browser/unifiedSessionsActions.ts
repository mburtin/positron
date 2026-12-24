/*---------------------------------------------------------------------------------------------
 *  Copyright (C) 2026 Posit Software, PBC. All rights reserved.
 *  Licensed under the Elastic License 2.0. See LICENSE.txt for license information.
 *--------------------------------------------------------------------------------------------*/

import { localize, localize2 } from '../../../../nls.js';
import { Codicon } from '../../../../base/common/codicons.js';
import { Action2, MenuId, registerAction2 } from '../../../../platform/actions/common/actions.js';
import { IConfigurationService } from '../../../../platform/configuration/common/configuration.js';
import { ContextKeyExpr } from '../../../../platform/contextkey/common/contextkey.js';
import { ServicesAccessor } from '../../../../platform/instantiation/common/instantiation.js';
import { CONSOLE_TABS_LOCATION_SETTING_ID, POSITRON_CONSOLE_VIEW_ID } from '../../../services/positronConsole/browser/interfaces/positronConsoleService.js';
import { ITerminalGroupService, ITerminalService } from '../../terminal/browser/terminal.js';
import { UNIFIED_SESSIONS_ENABLED_KEY, UnifiedSessionsCommandId, UnifiedTerminalSelectedContext } from '../common/unifiedSessions.js';

const category = localize2('positron.console.category', "Console");
const unifiedSessionsEnabled = ContextKeyExpr.has(`config.${UNIFIED_SESSIONS_ENABLED_KEY}`);
const consoleTabsOnLeft = ContextKeyExpr.equals(`config.${CONSOLE_TABS_LOCATION_SETTING_ID}`, 'left');

/**
 * Splits the terminal the unified view is showing. It is in the title bar of
 * the view while a terminal is showing, as the Terminal view's own split
 * button is in the title bar of that view.
 */
registerAction2(class SplitUnifiedTerminalAction extends Action2 {
	constructor() {
		super({
			id: 'positron.unifiedSessions.splitTerminal',
			title: localize2('positron.unifiedSessions.splitTerminal', "Split Terminal"),
			icon: Codicon.splitHorizontal,
			f1: false,
			precondition: UnifiedTerminalSelectedContext,
			menu: {
				id: MenuId.ViewTitle,
				group: 'navigation',
				order: 5,
				when: ContextKeyExpr.and(
					ContextKeyExpr.equals('view', POSITRON_CONSOLE_VIEW_ID),
					UnifiedTerminalSelectedContext
				),
			},
		});
	}

	async run(accessor: ServicesAccessor): Promise<void> {
		const activeInstance = accessor.get(ITerminalGroupService).activeInstance;
		if (activeInstance) {
			await accessor.get(ITerminalService).createTerminal({ location: { parentTerminal: activeInstance } });
		}
	}
});

/**
 * Moves the unified session tab list to the left side of the view.
 */
export class MoveUnifiedTabsLeftAction extends Action2 {
	constructor() {
		super({
			id: UnifiedSessionsCommandId.MoveTabsLeft,
			title: localize2('positron.unifiedSessions.moveTabsLeft.title', "Move Tabs Left"),
			category,
			f1: true,
			precondition: ContextKeyExpr.and(unifiedSessionsEnabled, consoleTabsOnLeft.negate()),
			metadata: {
				description: localize('positron.unifiedSessions.moveTabsLeft.description', "Move the session tab list to the left side of the view."),
			},
		});
	}

	async run(accessor: ServicesAccessor): Promise<void> {
		await accessor.get(IConfigurationService).updateValue(CONSOLE_TABS_LOCATION_SETTING_ID, 'left');
	}
}

/**
 * Moves the unified session tab list to the right side of the view.
 */
export class MoveUnifiedTabsRightAction extends Action2 {
	constructor() {
		super({
			id: UnifiedSessionsCommandId.MoveTabsRight,
			title: localize2('positron.unifiedSessions.moveTabsRight.title', "Move Tabs Right"),
			category,
			f1: true,
			precondition: ContextKeyExpr.and(unifiedSessionsEnabled, consoleTabsOnLeft),
			metadata: {
				description: localize('positron.unifiedSessions.moveTabsRight.description', "Move the session tab list to the right side of the view."),
			},
		});
	}

	async run(accessor: ServicesAccessor): Promise<void> {
		await accessor.get(IConfigurationService).updateValue(CONSOLE_TABS_LOCATION_SETTING_ID, 'right');
	}
}

registerAction2(MoveUnifiedTabsLeftAction);
registerAction2(MoveUnifiedTabsRightAction);
