/*---------------------------------------------------------------------------------------------
 *  Copyright (C) 2026 Posit Software, PBC. All rights reserved.
 *  Licensed under the Elastic License 2.0. See LICENSE.txt for license information.
 *--------------------------------------------------------------------------------------------*/

import { render } from '@testing-library/react';
import { Event } from '../../../../../base/common/event.js';
import { IInstantiationService } from '../../../../../platform/instantiation/common/instantiation.js';
import { MockContextKeyService } from '../../../../../platform/keybinding/test/common/mockKeybindingService.js';
import { IQuickInputService } from '../../../../../platform/quickinput/common/quickInput.js';
import { stubInterface } from '../../../../../test/vitest/stubInterface.js';
import { IViewDescriptorService } from '../../../../common/views.js';
import { IViewsService } from '../../../../services/views/common/viewsService.js';
import { ITerminalGroup, ITerminalService } from '../../../terminal/browser/terminal.js';
import { UnifiedTerminalGroupService } from '../../browser/unifiedTerminalGroupService.js';
import { UnifiedTerminalHost } from '../../browser/unifiedTerminalHost.js';
import { IUnifiedSessionsState } from '../../common/unifiedSessions.js';

vi.mock('../../../terminal/browser/terminal.contribution.js', () => ({}));

describe('UnifiedTerminalHost', () => {
	test('waits for a measurable host and sizes each newly selected terminal', () => {
		const service = new UnifiedTerminalGroupService(
			new MockContextKeyService(),
			stubInterface<IInstantiationService>(),
			stubInterface<IViewsService>({ isViewVisible: () => true }),
			stubInterface<IViewDescriptorService>(),
			stubInterface<IQuickInputService>({ onShow: Event.None, onHide: Event.None }),
			stubInterface<IUnifiedSessionsState>({ enabled: true, selectedTerminalId: 1 })
		);
		let resize!: () => void;
		let container!: HTMLElement;
		let width = 963;
		let height = 910;
		const disconnect = vi.fn();
		vi.stubGlobal('ResizeObserver', class {
			constructor(callback: () => void) { resize = callback; }
			observe() { }
			disconnect = disconnect;
		});
		const terminalService = stubInterface<ITerminalService>({
			setContainers: (_, element) => {
				container = element;
				service.setContainer(element);
			}
		});
		try {
			const host = render(<UnifiedTerminalHost visible terminalGroupService={service} terminalService={terminalService} />);
			const first = stubInterface<ITerminalGroup>({ setVisible: vi.fn(), layout: vi.fn(), activeInstance: undefined });
			const second = stubInterface<ITerminalGroup>({ setVisible: vi.fn(), layout: vi.fn(), activeInstance: undefined });
			service.groups.push(first, second);
			service.setActiveGroupByIndex(0);
			expect(first.setVisible).toHaveBeenLastCalledWith(false);
			expect(first.layout).not.toHaveBeenCalled();

			Object.defineProperties(container, { clientWidth: { get: () => width }, clientHeight: { get: () => height } });
			resize();
			expect(first.setVisible).toHaveBeenLastCalledWith(true);
			expect(first.layout).toHaveBeenCalledWith(963, 910);

			service.setActiveGroupByIndex(1);
			expect(first.setVisible).toHaveBeenLastCalledWith(false);
			expect(second.setVisible).toHaveBeenLastCalledWith(true);
			expect(second.layout).toHaveBeenCalledWith(963, 910);
			// Hiding and showing the pane at the same size must lay out the active group again.
			width = height = 0;
			resize();
			expect(second.setVisible).toHaveBeenLastCalledWith(false);
			vi.mocked(second.layout).mockClear();
			width = 963;
			height = 910;
			resize();
			expect(second.setVisible).toHaveBeenLastCalledWith(true);
			expect(second.layout).toHaveBeenCalledWith(963, 910);
			host.unmount();
			expect(disconnect).toHaveBeenCalled();
		} finally {
			vi.unstubAllGlobals();
			service.dispose();
		}
	});
});
