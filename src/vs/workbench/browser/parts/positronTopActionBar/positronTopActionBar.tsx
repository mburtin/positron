/*---------------------------------------------------------------------------------------------
 *  Copyright (C) 2022-2026 Posit Software, PBC. All rights reserved.
 *  Licensed under the Elastic License 2.0. See LICENSE.txt for license information.
 *--------------------------------------------------------------------------------------------*/

// CSS.
import './positronTopActionBar.css';

// React.
import { useEffect, useState } from 'react';

// Other dependencies.
import { Codicon } from '../../../../base/common/codicons.js';
import { Event } from '../../../../base/common/event.js';
import { DisposableStore } from '../../../../base/common/lifecycle.js';
import { isNative } from '../../../../base/common/platform.js';
import { positronClassNames } from '../../../../base/common/positronUtilities.js';
import { BrowserViewCommandId } from '../../../../platform/browserView/common/browserView.js';
import { CommandCenter } from '../../../../platform/commandCenter/common/commandCenter.js';
import { MenuId, MenuRegistry } from '../../../../platform/actions/common/actions.js';
import { PositronActionBar } from '../../../../platform/positronActionBar/browser/positronActionBar.js';
// The menu hooks are shared with the Positron notebook action bars.
import { useMenu } from '../../../contrib/positronNotebook/browser/useMenu.js';
import { useMenuActions } from '../../../contrib/positronNotebook/browser/useMenuActions.js';
import { ActionBarRegion } from '../../../../platform/positronActionBar/browser/components/actionBarRegion.js';
import { ActionBarSeparator } from '../../../../platform/positronActionBar/browser/components/actionBarSeparator.js';
import { ActionBarCommandButton } from '../../../../platform/positronActionBar/browser/components/actionBarCommandButton.js';
import { PositronActionBarContextProvider } from '../../../../platform/positronActionBar/browser/positronActionBarContext.js';
import { TopActionBarNewMenu } from './components/topActionBarNewMenu.js';
import { TopActionBarOpenMenu } from './components/topActionBarOpenMenu.js';
import { TopActionBarCommandCenter } from './components/topActionBarCommandCenter.js';
import { PositronTopActionBarContextProvider } from './positronTopActionBarContext.js';
import { TopActionBarCustomFolderMenu } from './components/topActionBarCustomFolderMenu.js';
import { TopActionBarQuartoBooks } from './components/topActionBarQuartoBooks.js';
import { useTopActionBarVisibility } from './positronTopActionBarVisibility.js';
import { hasTopActionBarActions, TopActionBarContributedActions } from './components/topActionBarContributedActions.js';
import { SAVE_ALL_COMMAND_ID } from '../../../contrib/files/browser/fileConstants.js';
import { EXPLORER_VIEWLET_ID } from '../../../common/views.js';
import { VIEWLET_ID as SEARCH_VIEWLET_ID } from '../../../services/search/common/search.js';
import { ThemeIcon } from '../../../../base/common/themables.js';
import { LayoutSettings } from '../../../services/layout/browser/layoutService.js';
import { usePositronConfiguration } from '../../../../base/browser/positronReactHooks.js';
import { usePositronReactServicesContext } from '../../../../base/browser/positronReactRendererContext.js';
import { IExtensionService } from '../../../services/extensions/common/extensions.js';

// Constants.
const kHorizontalPadding = 4;
const kCenterUIBreak = 600;
const kFulllCenterUIBreak = 765;
const SAVE_ALL = SAVE_ALL_COMMAND_ID;
const PROJECT_HOME_COMMAND = 'positron.projectHome.open';

/**
 * IPositronTopActionBarContainer interface.
 */
export interface IPositronTopActionBarContainer {
	/**
	 * Gets the width.
	 */
	readonly width: number;

	/**
	 * onWidthChanged event.
	 */
	readonly onWidthChanged: Event<number>;
}

/**
 * PositronTopActionBarProps interface.
 */
interface PositronTopActionBarProps {
	positronTopActionBarContainer: IPositronTopActionBarContainer;
}

/**
 * PositronTopActionBar component.
 * @param props A PositronTopActionBarProps that contains the component properties.
 * @returns The rendered component.
 */
export const PositronTopActionBar = (props: PositronTopActionBarProps) => {
	// Context hooks.
	const services = usePositronReactServicesContext();
	const contextKeyService = services.contextKeyService;
	const extensionService = services.get(IExtensionService);

	// State hooks.
	const [showCenterUI, setShowCenterUI] = useState(
		props.positronTopActionBarContainer.width > kCenterUIBreak
	);
	const [showFullCenterUI, setShowFullCenterUI] = useState(
		props.positronTopActionBarContainer.width > kFulllCenterUIBreak
	);
	const [extensionsRegistered, setExtensionsRegistered] = useState(false);

	useEffect(() => {
		void extensionService.whenInstalledExtensionsRegistered().then(setExtensionsRegistered);
	}, [extensionService]);

	// Elements of the top action bar that can be hidden by an extension.
	const visibility = useTopActionBarVisibility();

	// Extension-contributed actions for each region of the top action bar.
	const leftMenu = useMenu(MenuId.PositronTopActionBarLeft, contextKeyService);
	const leftActions = useMenuActions(leftMenu);
	const centerMenu = useMenu(MenuId.PositronTopActionBarCenter, contextKeyService);
	const centerActions = useMenuActions(centerMenu);
	const rightMenu = useMenu(MenuId.PositronTopActionBarRight, contextKeyService);
	const rightActions = useMenuActions(rightMenu);

	// Defer the search box until we know whether Home is contributed.
	// Read the registry directly because the React menu snapshot updates asynchronously.
	const showCommandCenter = visibility.commandCenter && extensionsRegistered && !MenuRegistry.getCommand(PROJECT_HOME_COMMAND);

	// When the title bar hosts the command center, suppress the center region here to avoid duplication.
	const commandCenterInTitleBar = usePositronConfiguration<boolean>(LayoutSettings.COMMAND_CENTER) === true;
	const showBrowserButton = isNative && showFullCenterUI && visibility.navigation;
	const showCenterBuiltins = showCenterUI && !commandCenterInTitleBar && (showBrowserButton || showCommandCenter);
	const hasCenterActions = hasTopActionBarActions(centerActions);
	const showCenterRegion = showCenterBuiltins || hasCenterActions;
	// Keep the browser button next to the contributed actions when they replace the command center.
	const replaceCommandCenter = showCenterBuiltins && !showCommandCenter && hasCenterActions;
	const browserButton = showBrowserButton && (
		<ActionBarCommandButton
			ariaLabel={CommandCenter.title(BrowserViewCommandId.Open)}
			commandId={BrowserViewCommandId.Open}
			icon={Codicon.globe}
		/>
	);
	const contributedCenterActions = (
		<TopActionBarContributedActions
			actionGroups={centerActions}
			contextKeyService={contextKeyService}
		/>
	);

	// Main useEffect.
	useEffect(() => {
		// Create the disposable store for cleanup.
		const disposableStore = new DisposableStore();

		// Add the width changed event handler.
		disposableStore.add(props.positronTopActionBarContainer.onWidthChanged(width => {
			setShowCenterUI(width > kCenterUIBreak);
			setShowFullCenterUI(width > kFulllCenterUIBreak);
		}));

		// Return the cleanup function that will dispose of the disposables.
		return () => disposableStore.dispose();
	}, [props.positronTopActionBarContainer]);

	// Render.
	return (
		<PositronTopActionBarContextProvider {...props}>
			<PositronActionBarContextProvider {...props}>
				<div className={positronClassNames('top-action-bar-container', { 'replace-command-center': replaceCommandCenter })}>
					<PositronActionBar
						borderBottom={false}
						paddingLeft={kHorizontalPadding}
						paddingRight={kHorizontalPadding}
					>
						<ActionBarRegion location='left'>
							{visibility.newMenu && <TopActionBarNewMenu />}
							{visibility.newMenu && visibility.openMenu && <ActionBarSeparator />}
							{visibility.openMenu && <TopActionBarOpenMenu />}
							{(visibility.newMenu || visibility.openMenu) && visibility.saveAll && <ActionBarSeparator />}
							{visibility.saveAll && (
								<ActionBarCommandButton
									ariaLabel={CommandCenter.title(SAVE_ALL)}
									commandId={SAVE_ALL}
									icon={ThemeIcon.fromId('positron-save-all')}
								/>
							)}
							<ActionBarCommandButton
								ariaLabel={CommandCenter.title(SEARCH_VIEWLET_ID)}
								commandId={SEARCH_VIEWLET_ID}
								icon={ThemeIcon.fromId('search-view-icon')}
							/>
							<ActionBarSeparator />
							<ActionBarCommandButton
								ariaLabel={CommandCenter.title(EXPLORER_VIEWLET_ID)}
								commandId={EXPLORER_VIEWLET_ID}
								icon={ThemeIcon.fromId('explorer-view-icon')}
							/>
							<TopActionBarContributedActions
								showLeadingSeparator
								actionGroups={leftActions}
								contextKeyService={contextKeyService}
							/>
						</ActionBarRegion>
						{showCenterRegion && (
							<ActionBarRegion gap={6} location='center'>
								{showCenterBuiltins && !replaceCommandCenter && (
									<PositronActionBar nestedActionBar={true}>
										{showFullCenterUI && (
											<ActionBarRegion justify='right' location='left' width={60}>
												{browserButton}
											</ActionBarRegion>
										)}
										{showCommandCenter && (
											<ActionBarRegion location='center'>
												<TopActionBarCommandCenter />
											</ActionBarRegion>
										)}
										{showFullCenterUI && (
											<ActionBarRegion justify='left' location='right' width={60} />
										)}
									</PositronActionBar>
								)}
								{replaceCommandCenter && browserButton}
								{contributedCenterActions}
							</ActionBarRegion>
						)}
						<ActionBarRegion gap={6} location='right'>
							{showCenterBuiltins && showBrowserButton && <TopActionBarQuartoBooks />}
							{showCenterUI && visibility.customFolderMenu && <TopActionBarCustomFolderMenu />}
							<TopActionBarContributedActions
								actionGroups={rightActions}
								contextKeyService={contextKeyService}
							/>
						</ActionBarRegion>
					</PositronActionBar>
				</div>
			</PositronActionBarContextProvider>
		</PositronTopActionBarContextProvider>
	);
};
