/**
 * What a chunk is embedded as.
 *
 * all-MiniLM is a sentence model. It was trained on prose, and it reads at most
 * 512 tokens of whatever it is given, so a long function is embedded from its
 * first few dozen lines. Embedding the raw code means the vector rests on syntax
 * and on identifiers the tokenizer shreds into sub-word pieces.
 *
 * So the chunk goes in behind a short header: the file path and the symbol it
 * defines, with the symbol also spelled out as words. That puts the most
 * descriptive text the chunk has at the front, where truncation cannot reach it.
 *
 * Only the vector sees this. BM25, the grep tool and the context handed to the
 * LLM all keep using `chunk.code`.
 */

import type { CodeChunk } from "./chunker";

/**
 * Bump when the text format changes. Cached indexes are keyed on it alongside
 * the model id, because vectors built from a different text are a different
 * vector space even when the model is the same.
 */
export const EMBEDDING_TEXT_VERSION = 1;

/** Chunk kinds whose name is a counter we made up, not a symbol from the code. */
const UNNAMED_NODE_TYPES = new Set(["text_chunk", "file_summary", "directory_summary"]);

/** Names the chunker falls back to when a node has no identifier, e.g. `arrow_function_L12`. */
const SYNTHETIC_NAME = /_L\d+$/;

type EmbeddableChunk = Pick<CodeChunk, "filePath" | "nodeType" | "name" | "code">;

export function chunkEmbeddingText(chunk: EmbeddableChunk): string {
	const header = [chunk.filePath];
	const symbol = symbolLine(chunk);
	if (symbol) header.push(symbol);
	return `${header.join("\n")}\n\n${chunk.code}`;
}

function symbolLine({ nodeType, name }: EmbeddableChunk): string | null {
	if (!name || UNNAMED_NODE_TYPES.has(nodeType) || SYNTHETIC_NAME.test(name)) return null;

	const kind = nodeType.replace(/_/g, " ");
	const words = identifierWords(name);
	return words === name.toLowerCase() ? `${kind} ${name}` : `${kind} ${name} (${words})`;
}

/** `parseHTTPResponse` / `parse_http_response` -> `parse http response`. */
export function identifierWords(identifier: string): string {
	return identifier
		.replace(/([a-z0-9])([A-Z])/g, "$1 $2")
		.replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
		.replace(/[^A-Za-z0-9]+/g, " ")
		.trim()
		.toLowerCase();
}
