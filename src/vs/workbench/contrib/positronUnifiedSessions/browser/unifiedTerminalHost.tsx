/*---------------------------------------------------------------------------------------------
 *  Copyright (C) 2026 Posit Software, PBC. All rights reserved.
 *  Licensed under the Elastic License 2.0. See LICENSE.txt for license information.
 *--------------------------------------------------------------------------------------------*/

// React.
import { useEffect, useLayoutEffect, useRef } from 'react';

// Other dependencies.
import { getWindow } from '../../../../base/browser/dom.js';
import { localize } from '../../../../nls.js';
import { ITerminalGroupService, ITerminalService } from '../../terminal/browser/terminal.js';
import { UNIFIED_TERMINAL_PANEL_ID } from './unifiedSessionsLayout.js';

/**
 * UnifiedTerminalHostProps interface.
 */
interface UnifiedTerminalHostProps {
	readonly terminalService: ITerminalService;
	readonly terminalGroupService: ITerminalGroupService;
	readonly visible: boolean;
}

/**
 * UnifiedTerminalHost component. Gives the terminal groups an element to live
 * in, and lays them out to fill it. It covers the console pane while a
 * terminal is selected and is hidden otherwise.
 * @param props The component properties.
 * @returns The rendered component.
 */
export const UnifiedTerminalHost = (props: UnifiedTerminalHostProps) => {
	const hostRef = useRef<HTMLDivElement>(null);
	const containerRef = useRef<HTMLDivElement>(null);

	const { terminalService, terminalGroupService, visible } = props;

	// The panel can be revealed without changing its React dimensions. Measure
	// again when its container becomes visible, even at the same size as before.
	useLayoutEffect(() => {
		const container = containerRef.current;
		if (!visible || !hostRef.current || !container) {
			return;
		}
		terminalService.setContainers(hostRef.current, container);
		terminalGroupService.updateVisibility();
		const window = getWindow(container);
		const observer = new window.ResizeObserver(() => terminalGroupService.updateVisibility());
		observer.observe(container);
		return () => observer.disconnect();
	}, [visible, terminalService, terminalGroupService]);

	// Focus the active terminal when the host is shown.
	useEffect(() => {
		if (visible) {
			terminalGroupService.activeInstance?.focusWhenReady(true);
		}
	}, [visible, terminalGroupService]);

	// Render. The `pane-body integrated-terminal` classes give the terminals
	// the styles they have in the Terminal view, which are all scoped to them.
	return (
		<div
			ref={hostRef}
			aria-label={localize('positron.unifiedSessions.terminalPanel', "Terminal")}
			className='unified-terminal-host pane-body integrated-terminal'
			id={UNIFIED_TERMINAL_PANEL_ID}
			role='tabpanel'
			style={{ display: visible ? 'block' : 'none' }}
		>
			<div ref={containerRef} className='terminal-outer-container' />
		</div>
	);
};
