/*---------------------------------------------------------------------------------------------
 *  Copyright (C) 2026 Posit Software, PBC. All rights reserved.
 *  Licensed under the Elastic License 2.0. See LICENSE.txt for license information.
 *--------------------------------------------------------------------------------------------*/

import { CancellationToken } from '../../../../base/common/cancellation.js';
import { IReadonlyVSDataTransfer, UriList } from '../../../../base/common/dataTransfer.js';
import { HierarchicalKind } from '../../../../base/common/hierarchicalKind.js';
import { Disposable } from '../../../../base/common/lifecycle.js';
import { Mimes } from '../../../../base/common/mime.js';
import { basename, dirname, extname, relativePath } from '../../../../base/common/resources.js';
import { URI } from '../../../../base/common/uri.js';
import { IRange } from '../../../../editor/common/core/range.js';
import { DocumentPasteContext, DocumentPasteEditProvider, DocumentPasteEditsSession } from '../../../../editor/common/languages.js';
import { ITextModel } from '../../../../editor/common/model.js';
import { ILanguageFeaturesService } from '../../../../editor/common/services/languageFeatures.js';
import { localize } from '../../../../nls.js';
import { IWorkbenchContribution, registerWorkbenchContribution2, WorkbenchPhase } from '../../../common/contributions.js';

const IMAGE_EXTENSIONS = new Set([
	'.png',
	'.jpg',
	'.jpeg',
	'.gif',
	'.svg',
	'.webp',
	'.avif',
	'.bmp',
	'.tif',
	'.tiff',
]);

function isImageUri(uri: URI): boolean {
	return IMAGE_EXTENSIONS.has(extname(uri).toLowerCase());
}

function defaultAltText(uri: URI): string {
	const name = basename(uri);
	const ext = extname(uri);
	const stem = ext ? name.slice(0, -ext.length) : name;
	return stem.replace(/[-_]+/g, ' ').trim() || name;
}

function formatImagePath(documentUri: URI, imageUri: URI): string {
	const rel = relativePath(dirname(documentUri), imageUri);
	if (rel !== undefined) {
		return rel;
	}
	return imageUri.path || imageUri.fsPath;
}

async function extractImageUris(dataTransfer: IReadonlyVSDataTransfer): Promise<URI[]> {
	const uriListItem = dataTransfer.get(Mimes.uriList);
	if (!uriListItem) {
		return [];
	}
	const raw = await uriListItem.asString();
	const uris: URI[] = [];
	for (const entry of UriList.parse(raw)) {
		try {
			const uri = URI.parse(entry);
			if (isImageUri(uri)) {
				uris.push(uri);
			}
		} catch {
			// Ignore malformed URI entries.
		}
	}
	return uris;
}

class QuartoImagePasteProvider implements DocumentPasteEditProvider {
	static readonly KIND = HierarchicalKind.Empty.append('quarto', 'image', 'link');

	readonly id = 'quarto.imageLink';
	readonly copyMimeTypes = [];
	readonly pasteMimeTypes = [Mimes.uriList];
	readonly providedPasteEditKinds = [QuartoImagePasteProvider.KIND];

	async provideDocumentPasteEdits(
		model: ITextModel,
		_ranges: readonly IRange[],
		dataTransfer: IReadonlyVSDataTransfer,
		_context: DocumentPasteContext,
		token: CancellationToken,
	): Promise<DocumentPasteEditsSession | undefined> {
		const imageUris = await extractImageUris(dataTransfer);
		if (!imageUris.length || token.isCancellationRequested) {
			return undefined;
		}

		const insertText = imageUris
			.map(uri => `![${defaultAltText(uri)}](${formatImagePath(model.uri, uri)})`)
			.join('\n');

		const title = imageUris.length > 1
			? localize('quarto.pasteImageLinks', "Insert Image Links")
			: localize('quarto.pasteImageLink', "Insert Image Link");

		return {
			edits: [{
				insertText,
				title,
				kind: QuartoImagePasteProvider.KIND,
				handledMimeType: Mimes.uriList,
			}],
			dispose() { },
		};
	}
}

class QuartoImagePasteContribution extends Disposable implements IWorkbenchContribution {
	static readonly ID = 'workbench.contrib.quartoImagePaste';

	constructor(
		@ILanguageFeaturesService languageFeaturesService: ILanguageFeaturesService,
	) {
		super();
		this._register(languageFeaturesService.documentPasteEditProvider.register(
			{ language: 'quarto' },
			new QuartoImagePasteProvider(),
		));
	}
}

registerWorkbenchContribution2(QuartoImagePasteContribution.ID, QuartoImagePasteContribution, WorkbenchPhase.AfterRestored);
