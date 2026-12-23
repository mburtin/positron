/*---------------------------------------------------------------------------------------------
 *  Copyright (C) 2026 Posit Software, PBC. All rights reserved.
 *  Licensed under the Elastic License 2.0. See LICENSE.txt for license information.
 *--------------------------------------------------------------------------------------------*/

import './topActionBarProjectTasks.css';
import { useRef } from 'react';
import { useContextKey } from '../../../../../base/browser/positronReactHooks.js';
import { usePositronReactServicesContext } from '../../../../../base/browser/positronReactRendererContext.js';
import { Codicon } from '../../../../../base/common/codicons.js';
import { localize } from '../../../../../nls.js';
import { RawContextKey } from '../../../../../platform/contextkey/common/contextkey.js';
import { ActionBarButton } from '../../../../../platform/positronActionBar/browser/components/actionBarButton.js';
import { useRegisterWithActionBar } from '../../../../../platform/positronActionBar/browser/useRegisterWithActionBar.js';
import { WorkspaceFolderCountContext } from '../../../../common/contextkeys.js';

const openTaskCount = new RawContextKey<number>('positronProjectTasks.openTaskCount', undefined);

/** Opens project tasks and reflects the task count published by the built-in extension. */
export function TopActionBarProjectTasks() {
	const { commandService } = usePositronReactServicesContext();
	const ref = useRef<HTMLButtonElement>(undefined!);
	useRegisterWithActionBar([ref]);
	const folderCount = useContextKey(WorkspaceFolderCountContext) ?? 0;
	const count = useContextKey(openTaskCount);
	if (!folderCount || count === undefined) {
		return null;
	}
	const label = count
		? localize('projectTasksOpen', "Project Tasks ({0} open)", count)
		: localize('projectTasks', "Project Tasks");
	return (
		<ActionBarButton
			ref={ref}
			ariaLabel={label}
			icon={Codicon.checklist}
			tooltip={label}
			onPressed={() => commandService.executeCommand<void>('positron.projectTasks.show')}
		>
			{count > 0 && <span className='project-tasks-count'>{count}</span>}
		</ActionBarButton>
	);
}
