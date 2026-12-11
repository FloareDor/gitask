import { describe, it, expect, beforeEach } from "vitest";
import { isCompatibleIndex, VectorStore } from "./vectorStore";
import type { EmbeddedChunk } from "./embedder";
import { EMBEDDING_MODEL_ID } from "./embedder";
import { EMBEDDING_TEXT_VERSION } from "./embeddingText";

describe("VectorStore", () => {
	let store: VectorStore;

	beforeEach(() => {
		store = new VectorStore();
	});

	it("indexes chunks by file", () => {
		const chunk: EmbeddedChunk = {
			id: "a",
			filePath: "file1.ts",
			code: "code",
			embedding: [0.1, 0.2],
			startLine: 1,
			endLine: 10,
			language: "typescript",
			nodeType: "function",
			name: "test"
		};

		store.insert([chunk]);

		expect(store.getChunksByFile("file1.ts")).toHaveLength(1);
		expect(store.getChunksByFile("file1.ts")[0]).toBe(chunk);
		expect(store.getChunksByFile("other.ts")).toHaveLength(0);
		expect(store.getAllBinaries()).toHaveLength(1);
		expect(store.getAllBinaries()[0]).toBeInstanceOf(Uint32Array);
		const resolveData = store.getResolveFileData();
		expect(resolveData.allFiles).toContain("file1.ts");
		expect(resolveData.exactIndex.get("file1.ts")).toBe(0);
	});

	it("stores and retrieves dependency graph", () => {
		const graph = {
			"file1.ts": { imports: ["file2.ts"], definitions: ["foo"] },
		};
		store.setGraph(graph);
		expect(store.getGraph()).toEqual(graph);
	});

	it("clears everything", () => {
		const chunk: EmbeddedChunk = {
			id: "a",
			filePath: "file1.ts",
			code: "code",
			embedding: [],
			startLine: 1,
			endLine: 10,
			language: "typescript",
			nodeType: "function",
			name: "test"
		};

		store.insert([chunk]);
		store.setGraph({ "file1.ts": { imports: [], definitions: [] } });

		store.clear();
		expect(store.size).toBe(0);
		expect(store.getChunksByFile("file1.ts")).toHaveLength(0);
		expect(store.getGraph()).toEqual({});
		expect(store.getAllBinaries()).toHaveLength(0);
	});

	it("stores and removes raw file text alongside chunks", () => {
		store.setFile("a.ts", "export const a = 1;");
		store.setFiles({ "b.ts": "export const b = 2;" });

		expect(store.getFile("a.ts")).toBe("export const a = 1;");
		expect(store.getFile("b.ts")).toBe("export const b = 2;");
		expect(store.getFile("missing.ts")).toBeUndefined();

		store.removeChunksByFilePaths(["a.ts"]);
		expect(store.getFile("a.ts")).toBeUndefined();
		expect(store.getFile("b.ts")).toBe("export const b = 2;");

		store.clear();
		expect(store.getFiles()).toEqual({});
	});

	it("loads file text from a blob and tolerates blobs without it", () => {
		store.setFromBlob({ chunks: [], graph: {}, files: { "a.ts": "x" } });
		expect(store.getFile("a.ts")).toBe("x");

		store.setFromBlob({ chunks: [], graph: {} });
		expect(store.getFile("a.ts")).toBeUndefined();
	});

	it("accepts a cached index only for the active model and embedding text", () => {
		const current = { embeddingModel: EMBEDDING_MODEL_ID, embeddingText: EMBEDDING_TEXT_VERSION };
		expect(isCompatibleIndex(current)).toBe(true);
		expect(isCompatibleIndex({ ...current, embeddingModel: "Xenova/all-MiniLM-L6-v2" })).toBe(false);
		expect(isCompatibleIndex({ ...current, embeddingModel: undefined })).toBe(false);
		expect(isCompatibleIndex({ ...current, embeddingText: EMBEDDING_TEXT_VERSION + 1 })).toBe(false);
		// Indexes from before the text version existed embedded raw code.
		expect(isCompatibleIndex({ embeddingModel: EMBEDDING_MODEL_ID })).toBe(false);
	});
});
