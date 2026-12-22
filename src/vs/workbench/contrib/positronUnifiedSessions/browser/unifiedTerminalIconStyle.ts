/*---------------------------------------------------------------------------------------------
 *  Copyright (C) 2026 Posit Software, PBC. All rights reserved.
 *  Licensed under the Elastic License 2.0. See LICENSE.txt for license information.
 *--------------------------------------------------------------------------------------------*/

import * as domStylesheetsJs from '../../../../base/browser/domStylesheets.js';
import { toDisposable } from '../../../../base/common/lifecycle.js';
import { IThemeService, Themable } from '../../../../platform/theme/common/themeService.js';
import { ITerminalGroupService, ITerminalService } from '../../terminal/browser/terminal.js';
import { getColorClass } from '../../terminal/browser/terminalIcon.js';

/**
 * Applies terminal profile colors to the unified list only. The native
 * Terminal view and editor tabs continue to own their own icon styling.
 */
export class UnifiedTerminalIconStyle extends Themable {
	private readonly _styleElement: HTMLElement;

	constructor(
		container: HTMLElement,
		@IThemeService private readonly _themeService: IThemeService,
		@ITerminalService private readonly _terminalService: ITerminalService,
		@ITerminalGroupService private readonly _terminalGroupService: ITerminalGroupService,
	) {
		super(_themeService);
		this._register(this._terminalService.onAnyInstanceIconChange(() => this.updateStyles()));
		this._register(this._terminalService.onDidChangeInstances(() => this.updateStyles()));
		this._register(this._terminalGroupService.onDidChangeGroups(() => this.updateStyles()));
		this._styleElement = domStylesheetsJs.createStyleSheet(container);
		this._register(toDisposable(() => this._styleElement.remove()));
		this.updateStyles();
	}

	override updateStyles(): void {
		super.updateStyles();
		const colorTheme = this._themeService.getColorTheme();
		let css = '';

		// Colors. The icon is the first codicon of the element that carries the class.
		for (const instance of this._terminalGroupService.instances) {
			const colorClass = getColorClass(instance);
			if (!colorClass || !instance.color) {
				continue;
			}
			const color = colorTheme.getColor(instance.color);
			if (color) {
				css += `.monaco-workbench .positron-unified-sessions .unified-terminal-tab .${colorClass} .session-icons > .codicon{ color: ${color} !important; }`;
			}
		}

		this._styleElement.textContent = css;
	}
}
