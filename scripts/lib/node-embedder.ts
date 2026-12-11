/**
 * all-MiniLM-L12-v2 for the offline benchmarks, on onnxruntime-node.
 *
 * Mirrors embed_modal.py: the fp32 export, mean pooling over the attention mask,
 * L2 normalisation, 512-token truncation. The app runs q8 (WASM) or fp16
 * (WebGPU); bench.run.ts measures how closely those agree with fp32.
 *
 * Downloads the model from Hugging Face on first use. Node's fetch ignores
 * HTTPS_PROXY unless NODE_USE_ENV_PROXY=1 is set.
 */

const MODEL_ID = "Xenova/all-MiniLM-L12-v2";
const MAX_TOKENS = 512;
const BATCH_SIZE = 32;
export const DIMS = 384;

export type EmbedFn = (texts: string[], onProgress?: (done: number) => void) => Promise<Float32Array>;

export async function loadNodeEmbedder(): Promise<EmbedFn> {
	const { AutoModel, AutoTokenizer } = await import("@huggingface/transformers");
	const tokenizer = await AutoTokenizer.from_pretrained(MODEL_ID);
	const model = await AutoModel.from_pretrained(MODEL_ID, { dtype: "fp32" });

	return async (texts, onProgress) => {
		const out = new Float32Array(texts.length * DIMS);
		// Batches of similar length waste far less time on padding.
		const order = texts.map((_, i) => i).sort((a, b) => texts[a].length - texts[b].length);

		for (let start = 0; start < order.length; start += BATCH_SIZE) {
			const ids = order.slice(start, start + BATCH_SIZE);
			const inputs = tokenizer(ids.map((i) => texts[i]), {
				padding: true,
				truncation: true,
				max_length: MAX_TOKENS,
			});
			const { last_hidden_state: hidden } = await model(inputs);
			const [batch, seq] = hidden.dims as number[];
			const data = hidden.data as Float32Array;
			const mask = inputs.attention_mask.data as BigInt64Array;

			for (let b = 0; b < batch; b += 1) {
				const pooled = out.subarray(ids[b] * DIMS, (ids[b] + 1) * DIMS);
				let tokens = 0;
				for (let t = 0; t < seq; t += 1) {
					if (!mask[b * seq + t]) continue;
					tokens += 1;
					const offset = (b * seq + t) * DIMS;
					for (let j = 0; j < DIMS; j += 1) pooled[j] += data[offset + j];
				}
				let norm = 0;
				for (let j = 0; j < DIMS; j += 1) norm += (pooled[j] /= tokens) ** 2;
				norm = Math.sqrt(norm);
				for (let j = 0; j < DIMS; j += 1) pooled[j] /= norm;
			}
			onProgress?.(start + ids.length);
		}
		return out;
	};
}

/** Split a flat row-major buffer into one plain array per row. */
export function rows(vectors: Float32Array): number[][] {
	return Array.from({ length: vectors.length / DIMS }, (_, i) => Array.from(vectors.subarray(i * DIMS, (i + 1) * DIMS)));
}
