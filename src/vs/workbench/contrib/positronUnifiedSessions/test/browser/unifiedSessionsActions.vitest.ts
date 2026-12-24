/*---------------------------------------------------------------------------------------------
 *  Copyright (C) 2026 Posit Software, PBC. All rights reserved.
 *  Licensed under the Elastic License 2.0. See LICENSE.txt for license information.
 *--------------------------------------------------------------------------------------------*/

import { IConfigurationService } from '../../../../../platform/configuration/common/configuration.js';
import { TestConfigurationService } from '../../../../../platform/configuration/test/common/testConfigurationService.js';
import { createLightTestContainer } from '../../../../../test/vitest/lightTestContainer.js';
import { CONSOLE_TABS_LOCATION_SETTING_ID } from '../../../../services/positronConsole/browser/interfaces/positronConsoleService.js';
import { MoveUnifiedTabsLeftAction, MoveUnifiedTabsRightAction } from '../../browser/unifiedSessionsActions.js';

describe('Unified session tab actions', () => {
	const configurationService = new TestConfigurationService();
	const ctx = createLightTestContainer()
		.stub(IConfigurationService, configurationService)
		.build();

	it('Move Tabs Left and Move Tabs Right update console.tabs.location', async () => {
		const updateValue = vi.spyOn(configurationService, 'updateValue');

		await ctx.instantiationService.invokeFunction(accessor => new MoveUnifiedTabsLeftAction().run(accessor));
		await ctx.instantiationService.invokeFunction(accessor => new MoveUnifiedTabsRightAction().run(accessor));

		expect(updateValue).toHaveBeenCalledWith(CONSOLE_TABS_LOCATION_SETTING_ID, 'left');
		expect(updateValue).toHaveBeenCalledWith(CONSOLE_TABS_LOCATION_SETTING_ID, 'right');
	});
});
