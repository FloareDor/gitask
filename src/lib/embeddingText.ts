/**
 * An alternative text to embed a chunk as: its file path and symbol name ahead
 * of the code. Benchmark-only — the app embeds raw `chunk.code`.
 *
 * The idea (from Greptile's write-ups) is that all-MiniLM is a sentence model
 * that reads at most 512 tokens, so leading with the most prose-like text a
 * chunk has should help. Measured with scripts/csn/embed_local.run.ts and
 * scripts/eval-retrieval/bench.run.ts, full pipeline, Recall@5 change:
 *
 *   CodeSearchNet JavaScript (2000 q)   +0.7 pts  (95% CI -0.8 to +2.1)
 *   CodeSearchNet Python (2000 q)       -1.4 pts  (95% CI -2.9 to +0.1)
 *   authored eval, 45 q                 +2.9 pts  (all of it from gitask's
 *                                                  15; flask, requests flat)
 *
 * Dropping the path-only header on symbol-less chunks removes the Python loss
 * and the gitask gain with it. Nothing here beat raw code consistently, so it
 * stays out of the indexer.
 */

import type { CodeChunk } from "./chunker";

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
