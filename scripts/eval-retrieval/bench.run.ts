/**
 * The eval page's retrieval ablation, headless, with raw-code and header
 * embeddings side by side.
 *
 * CodeSearchNet scores isolated functions with made-up file paths. This runs on
 * the 45 authored questions instead: real repositories at the refs their gold
 * spans were written against, chunked the way the indexer chunks them, scored
 * by the same `runAblationForRepo` the eval page uses. Each repo is embedded
 * twice, once as raw code and once through `chunkEmbeddingText`; the query
 * vectors are shared.
 *
 * Differences from the browser index, both small: directory summary chunks are
 * built as the indexer builds them, but the per-repo file cap and partial
 * progress don't apply. Python goes straight to text chunking because the
 * shipped grammar fails to load (see scripts/csn/chunk.run.ts), which is where
 * the indexer ends up too.
 *
 *   NODE_USE_ENV_PROXY=1 npx vitest run --config scripts/csn/vitest.config.mts scripts/eval-retrieval/bench.run.ts
 */

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { it } from "vitest";
import { Language, Parser } from "web-tree-sitter";
import { CHUNKING_LIMITS, chunkCode, chunkFromTree, detectLanguage, type CodeChunk } from "../../src/lib/chunker";
import { createDirectorySummaryChunks, updateDirectoryStats, type DirectoryStatsMap } from "../../src/lib/directorySummary";
import { chunkEmbeddingText } from "../../src/lib/embeddingText";
import { runAblationForRepo, type AblationRow } from "../../src/lib/eval/ablation";
import { questionsForRepo, refForRepo } from "../../src/lib/eval/questions";
import { isIndexable } from "../../src/lib/github";
import { collectGraphMetadataFromNode } from "../../src/lib/graph";
import { VectorStore } from "../../src/lib/vectorStore";
import { loadNodeEmbedder, rows } from "../lib/node-embedder";

const ROOT = resolve(__dirname, "../..");
const CLONE_DIR = resolve(ROOT, ".context/eval-repos");
const OUT_DIR = resolve(ROOT, "context/eval-retrieval");
const REPOS = (process.env.EVAL_REPOS ?? "pallets/flask,psf/requests,FloareDor/gitask").split(",");
const AST_LANGUAGES = new Set(["javascript", "typescript", "tsx", "rust", "go", "java", "c", "cpp"]);
// Same limits as the indexer's DIRECTORY_SUMMARY_LIMITS.
const DIRECTORY_SUMMARY_LIMITS = { maxFilesPerDir: 120, maxCharsPerDir: 400_000, maxSummaryChars: CHUNKING_LIMITS.MAX_CHUNK_CHARS };

function checkout(repo: string, ref: string): string {
	const dir = resolve(CLONE_DIR, repo.replace("/", "__"));
	if (!existsSync(dir)) {
		mkdirSync(CLONE_DIR, { recursive: true });
		execFileSync("git", ["clone", "--quiet", "--filter=blob:none", `https://github.com/${repo}.git`, dir]);
	}
	try {
		execFileSync("git", ["-C", dir, "checkout", "--quiet", "--detach", ref], { stdio: "pipe" });
	} catch {
		// Some eval refs aren't reachable from any branch, so a clone doesn't have
		// them, and git won't fetch an abbreviated sha.
		throw new Error(`${repo}: ${ref} is not in the clone. Fetch it by full sha: git -C ${dir} fetch origin <sha>`);
	}
	return dir;
}

async function indexRepo(dir: string) {
	const files = execFileSync("git", ["-C", dir, "ls-files"], { encoding: "utf-8" }).split("\n").filter(isIndexable);
	const parsers = new Map<string, Parser>();
	const chunks: CodeChunk[] = [];
	const graph: Record<string, { imports: string[]; definitions: string[] }> = {};
	const directoryStats: DirectoryStatsMap = {};

	for (const path of files) {
		const content = readFileSync(resolve(dir, path), "utf-8");
		const lang = detectLanguage(path);
		let fileChunks: CodeChunk[];

		if (lang && AST_LANGUAGES.has(lang)) {
			if (!parsers.has(lang)) {
				const parser = new Parser();
				parser.setLanguage(await Language.load(resolve(ROOT, `public/wasms/tree-sitter-${lang}.wasm`)));
				parsers.set(lang, parser);
			}
			const tree = parsers.get(lang)!.parse(content)!;
			const imports = new Set<string>();
			const definitions = new Set<string>();
			try {
				fileChunks = chunkFromTree(path, content, tree, lang, (node) =>
					collectGraphMetadataFromNode(node, lang, imports, definitions, [])
				);
			} finally {
				tree.delete();
			}
			graph[path] = { imports: [...imports], definitions: [...definitions] };
		} else {
			fileChunks = chunkCode(path, content);
		}

		chunks.push(...fileChunks);
		updateDirectoryStats(directoryStats, path, content.length, fileChunks.length,
			fileChunks.some((chunk) => chunk.nodeType === "file_summary"));
	}

	for (const parser of parsers.values()) parser.delete();
	chunks.push(...createDirectorySummaryChunks(directoryStats, DIRECTORY_SUMMARY_LIMITS));
	return { chunks, graph };
}

function buildStore(chunks: CodeChunk[], vectors: number[][], graph: Record<string, { imports: string[]; definitions: string[] }>) {
	const store = new VectorStore();
	store.insert(chunks.map((chunk, i) => ({ ...chunk, embedding: vectors[i] })));
	store.setGraph(graph);
	return store;
}

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;

it("compares raw-code and header embeddings on the authored eval questions", async () => {
	await Parser.init();
	const embed = await loadNodeEmbedder();
	mkdirSync(OUT_DIR, { recursive: true });
	const results: (AblationRow & { embedText: string })[] = [];

	for (const repo of REPOS) {
		const ref = refForRepo(repo);
		if (!ref) throw new Error(`No eval questions for ${repo}`);
		const { chunks, graph } = await indexRepo(checkout(repo, ref));
		console.log(`${repo}@${ref}: ${chunks.length} chunks, ${questionsForRepo(repo).length} questions`);

		const queryCache = new Map<string, number[]>();
		const embedQuery = async (text: string) => {
			if (!queryCache.has(text)) queryCache.set(text, rows(await embed([text]))[0]);
			return queryCache.get(text)!;
		};

		for (const [embedText, toText] of [
			["code", (chunk: CodeChunk) => chunk.code],
			["header", chunkEmbeddingText],
		] as const) {
			const vectors = rows(await embed(chunks.map(toText)));
			const ablation = await runAblationForRepo(buildStore(chunks, vectors, graph), repo, { embedQuery });
			for (const row of ablation) results.push({ ...row, embedText });
		}
	}

	const lines = [
		"| Repo | Questions | Config | Type | R@5 code | R@5 header | MRR code | MRR header | NDCG@10 code | NDCG@10 header |",
		"| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
	];
	for (const row of results.filter((r) => r.embedText === "code")) {
		const other = results.find((r) => r.embedText === "header" && r.repo === row.repo && r.config === row.config && r.questionType === row.questionType)!;
		lines.push(`| ${row.repo} | ${row.questions} | ${row.config} | ${row.questionType} | ${pct(row.avgRecallAt5)} | ${pct(other.avgRecallAt5)} | ${row.avgMRR.toFixed(3)} | ${other.avgMRR.toFixed(3)} | ${row.avgNdcgAt10.toFixed(3)} | ${other.avgNdcgAt10.toFixed(3)} |`);
	}
	console.log(lines.join("\n"));
	writeFileSync(resolve(OUT_DIR, "results.json"), JSON.stringify(results, null, 2));
	writeFileSync(resolve(OUT_DIR, "results.generated.md"), lines.join("\n") + "\n");
});
