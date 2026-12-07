/*---------------------------------------------------------------------------------------------
 *  Copyright (C) 2026 Posit Software, PBC. All rights reserved.
 *  Licensed under the Elastic License 2.0. See LICENSE.txt for license information.
 *--------------------------------------------------------------------------------------------*/

import { getRParser } from '../rParser';
import { rFunctionDefinitionRanges, rIdentifierAt } from './rSourceDefinitions';

describe('R source definitions', () => {
	it('returns exact function assignment names and UTF-16 ranges', async () => {
		const parser = await getRParser();
		const code = [
			'# foo <- function() 0',
			'foobar <- function() 1',
			'foo <- 1',
			'"🐈"; foo <- function() 2',
			'(function() 3) -> `foo`',
		].join('\n');
		expect(rFunctionDefinitionRanges(parser, code, 'foo')).toEqual([
			{ startPosition: { row: 3, column: 6 }, endPosition: { row: 3, column: 9 } },
			{ startPosition: { row: 4, column: 18 }, endPosition: { row: 4, column: 23 } },
		]);
	});

	it('resolves an unqualified identifier at its trailing edge', async () => {
		const parser = await getRParser();
		const code = 'foo()\npkg::foo()\nx$foo()\n"foo()"';
		expect([
			rIdentifierAt(parser, code, { row: 0, column: 3 }),
			rIdentifierAt(parser, code, { row: 1, column: 6 }),
			rIdentifierAt(parser, code, { row: 2, column: 3 }),
			rIdentifierAt(parser, code, { row: 3, column: 2 }),
		]).toEqual(['foo', undefined, undefined, undefined]);
	});
});
