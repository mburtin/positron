/*---------------------------------------------------------------------------------------------
 *  Copyright (C) 2026 Posit Software, PBC. All rights reserved.
 *  Licensed under the Elastic License 2.0. See LICENSE.txt for license information.
 *--------------------------------------------------------------------------------------------*/

/** The view type of the Quarto extension's visual editor. */
const QUARTO_VISUAL_EDITOR_VIEW_TYPE = 'quarto.visualEditor';

/** The largest `layout-ncol` value that is laid out; larger values stay stacked. */
const MAX_COLUMNS = 12;

// The visual editor renders a fenced div as a `.pm-div` element and copies its
// key/value pairs onto it as attributes (e.g. `layout-ncol="2"`), but ships no
// styles for the Quarto layout attributes. These rules supply them.
function layoutStyles(): string {
	const div = '.ProseMirror .pm-div[layout-ncol]';
	const columns = Array.from({ length: MAX_COLUMNS }, (_, i) =>
		`.ProseMirror .pm-div[layout-ncol="${i + 1}"] { grid-template-columns: repeat(${i + 1}, minmax(0, 1fr)); }`
	);
	return [
		`${div} { display: grid; column-gap: 1em; align-items: start; }`,
		...columns,
		`${div}[layout-valign="center"] { align-items: center; }`,
		`${div}[layout-valign="bottom"] { align-items: end; }`,
		`${div} > * { min-width: 0; }`,
		`${div} img { max-width: 100%; }`,
		// The attribute tag is absolutely positioned without a `top`, so in a grid
		// it would follow the vertical alignment. Keep it in the top corner.
		`${div} > .pm-attr-edit-decoration { top: 0; }`,
		// In a cross-referenced figure or table, the last paragraph is the caption.
		// The editor's own widgets don't count when looking for the last child.
		`${div}:is([id^="fig-"], [id^="tbl-"]) > p:nth-last-child(1 of :not(.pm-attr-edit-decoration, .ProseMirror-gapcursor)) { grid-column: 1 / -1; }`,
	].join('\n');
}

/**
 * Adds support for Quarto layout attributes to the HTML of the visual editor
 * webview. The HTML of any other webview is returned unchanged.
 *
 * @param html The webview's HTML.
 * @param viewType The view type the webview was created for.
 * @returns The HTML to load in the webview.
 */
export function addQuartoVisualEditorLayoutStyles(html: string, viewType: string | undefined): string {
	if (viewType !== QUARTO_VISUAL_EDITOR_VIEW_TYPE) {
		return html;
	}
	return html.replace('</head>', () => `<style>\n${layoutStyles()}\n</style>\n</head>`);
}
