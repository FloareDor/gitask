import { describe, expect, it } from "vitest";
import { chunkEmbeddingText, identifierWords } from "./embeddingText";

const chunk = (overrides: Partial<Parameters<typeof chunkEmbeddingText>[0]>) => ({
	filePath: "src/lib/session.ts",
	nodeType: "function_declaration",
	name: "refreshSession",
	code: "function refreshSession() {}",
	...overrides,
});

describe("chunkEmbeddingText", () => {
	it("puts the path and the symbol, spelled out, ahead of the code", () => {
		expect(chunkEmbeddingText(chunk({}))).toBe(
			"src/lib/session.ts\nfunction declaration refreshSession (refresh session)\n\nfunction refreshSession() {}"
		);
	});

	it("skips the spelled-out form when it adds nothing", () => {
		expect(chunkEmbeddingText(chunk({ name: "main" }))).toContain("\nfunction declaration main\n");
	});

	it("leaves out names the chunker invented", () => {
		for (const overrides of [
			{ nodeType: "text_chunk", name: "chunk_3" },
			{ nodeType: "file_summary", name: "large_file_summary" },
			{ nodeType: "directory_summary", name: "directory_summary" },
			{ nodeType: "arrow_function", name: "arrow_function_L12" },
		]) {
			expect(chunkEmbeddingText(chunk({ ...overrides, code: "x" }))).toBe("src/lib/session.ts\n\nx");
		}
	});
});

describe("identifierWords", () => {
	it("splits camelCase, PascalCase, acronyms and snake_case", () => {
		expect(identifierWords("parseHTTPResponse")).toBe("parse http response");
		expect(identifierWords("VectorStore")).toBe("vector store");
		expect(identifierWords("load_from_cache")).toBe("load from cache");
		expect(identifierWords("Store.insert")).toBe("store insert");
		expect(identifierWords("utf8Decode")).toBe("utf8 decode");
	});
});
