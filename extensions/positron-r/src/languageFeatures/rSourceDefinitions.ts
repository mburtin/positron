/*---------------------------------------------------------------------------------------------
 *  Copyright (C) 2026 Posit Software, PBC. All rights reserved.
 *  Licensed under the Elastic License 2.0. See LICENSE.txt for license information.
 *--------------------------------------------------------------------------------------------*/

import type Parser from 'web-tree-sitter';

const functionAssignments = `[
	(binary_operator
		lhs: (identifier) @name
		operator: ["<-" "<<-" "="]
		rhs: [(function_definition) (parenthesized_expression body: (function_definition))])
	(binary_operator
		lhs: [(function_definition) (parenthesized_expression body: (function_definition))]
		operator: ["->" "->>"]
		rhs: (identifier) @name)
]`;

let functionQuery: Parser.Query | undefined;

/** Read the unqualified identifier under the cursor in an R source block. */
export function rIdentifierAt(parser: Parser, code: string, point: Parser.Point): string | undefined {
	const tree = parser.parse(code);
	try {
		const root = tree.rootNode;
		let node = root.namedDescendantForPosition(point);
		// Also accept the trailing edge of an identifier, including the opening
		// parenthesis immediately after a function name.
		if (node.type !== 'identifier' && point.column > 0) {
			const previous = root.namedDescendantForPosition({ row: point.row, column: point.column - 1 });
			if (previous.endPosition.row === point.row && previous.endPosition.column === point.column) {
				node = previous;
			}
		}
		if (node.type !== 'identifier' || node.parent?.type === 'namespace_operator' ||
			(node.parent?.type === 'extract_operator' && node.parent.childForFieldName('rhs')?.equals(node))) {
			return undefined;
		}
		return identifierName(node.text);
	} finally {
		tree.delete();
	}
}

/** Find the names of function assignments matching the requested identifier. */
export function rFunctionDefinitionRanges(parser: Parser, code: string, name: string): Pick<Parser.Range, 'startPosition' | 'endPosition'>[] {
	const query = functionQuery ??= parser.getLanguage().query(functionAssignments);
	const tree = parser.parse(code);
	try {
		return query.captures(tree.rootNode)
			.filter(({ node }) => identifierName(node.text) === name)
			.map(({ node }) => ({
				startPosition: node.startPosition,
				endPosition: node.endPosition,
			}));
	} finally {
		tree.delete();
	}
}

function identifierName(text: string): string {
	return text.startsWith('`') && text.endsWith('`') ? text.slice(1, -1) : text;
}
