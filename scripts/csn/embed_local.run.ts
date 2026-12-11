/**
 * Step 3 of the CodeSearchNet benchmark, on the local CPU instead of Modal.
 *
 * Same model, pooling and truncation as embed_modal.py (see node-embedder.ts).
 * What it adds is a choice of chunk text, so the two ways of embedding a chunk
 * can be scored against the same queries:
 *
 *   CSN_EMBED_TEXT=code    the raw chunk code   -> chunk_embeddings.f32
 *   CSN_EMBED_TEXT=header  chunkEmbeddingText() -> chunk_embeddings.header.f32
 *
 * The header uses the function's path inside its repository, which is what the
 * indexer would see, not the synthetic path chunk.run.ts builds to keep ids
 * unique. Query vectors don't depend on the chunk text and are written once.
 *
 *   NODE_USE_ENV_PROXY=1 CSN_LANGUAGES=javascript CSN_EMBED_TEXT=header \
 *     npx vitest run --config scripts/csn/vitest.config.mts scripts/csn/embed_local.run.ts
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { it } from "vitest";
import type { CodeChunk } from "../../src/lib/chunker";
import { chunkEmbeddingText } from "../../src/lib/embeddingText";
import { loadNodeEmbedder } from "../lib/node-embedder";

const ROOT = resolve(__dirname, "../..");
const LANGUAGES = (process.env.CSN_LANGUAGES ?? "python,javascript").split(",");
const EMBED_TEXT = process.env.CSN_EMBED_TEXT ?? "code";

if (EMBED_TEXT !== "code" && EMBED_TEXT !== "header") {
	throw new Error(`CSN_EMBED_TEXT must be "code" or "header", got "${EMBED_TEXT}"`);
}

function readJsonl<T>(path: string): T[] {
	return readFileSync(path, "utf-8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as T);
}

it("embeds the CodeSearchNet corpus", async () => {
	const embed = await loadNodeEmbedder();

	for (const lang of LANGUAGES) {
		const dir = resolve(ROOT, ".context/csn", lang);
		const repoPaths = new Map(
			readJsonl<{ id: string; path: string }>(resolve(dir, "functions.jsonl")).map((f) => [f.id, f.path])
		);
		const chunks = readJsonl<CodeChunk & { functionId: string }>(resolve(dir, "chunks.jsonl"));

		const texts = chunks.map((chunk) =>
			EMBED_TEXT === "code"
				? chunk.code
				: chunkEmbeddingText({ ...chunk, filePath: repoPaths.get(chunk.functionId) ?? chunk.filePath })
		);
		console.log(`${lang}: embedding ${texts.length} chunks as ${EMBED_TEXT}`);
		const started = performance.now();
		const vectors = await embed(texts);
		const file = EMBED_TEXT === "code" ? "chunk_embeddings.f32" : `chunk_embeddings.${EMBED_TEXT}.f32`;
		writeFileSync(resolve(dir, file), vectors);
		console.log(`${lang}: done in ${((performance.now() - started) / 1000).toFixed(0)}s`);

		const queryFile = resolve(dir, "query_embeddings.f32");
		if (!existsSync(queryFile)) {
			const queries = readJsonl<{ query: string }>(resolve(dir, "queries.jsonl"));
			writeFileSync(queryFile, await embed(queries.map((q) => q.query)));
			console.log(`${lang}: ${queries.length} query vectors`);
		}
	}
});
