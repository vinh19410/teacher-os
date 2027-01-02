import { createHash } from "node:crypto";
import {
	SPEECH_MODEL_R2_PREFIX,
	SPEECH_MODELS,
	type SpeechModel,
} from "@teacher-os/api/lib/speech-models";
import { headR2Object, putR2ObjectBytes } from "./r2-audio";

/** Lớn hơn tệp to nhất trong danh sách, vẫn dưới trần 300 MB của API R2. */
export const MAX_SPEECH_MODEL_FILE_BYTES = 64 * 1024 * 1024;

/**
 * Đưa các tệp mô hình đã ghim lên R2. Tệp đã có đúng kích thước thì bỏ qua, nên
 * chạy lại nhiều lần không tải gì thêm. Tệp tải về sai sha256 thì dừng ngay,
 * không đưa lên.
 */
export async function syncSpeechModelsToR2(options: {
	accountId: string;
	apiToken: string;
	bucketName: string;
	dryRun: boolean;
	models?: readonly SpeechModel[];
	fetchImpl?: typeof fetch;
	log: (line: string) => void;
}): Promise<{ total: number; existing: number; uploaded: number }> {
	const { accountId, apiToken, bucketName, dryRun, fetchImpl, log } = options;
	const fetchFn = fetchImpl ?? fetch;
	const target = { accountId, apiToken, bucketName, fetchImpl };
	const result = { total: 0, existing: 0, uploaded: 0 };

	for (const model of options.models ?? SPEECH_MODELS) {
		for (const file of model.files) {
			result.total += 1;
			const objectKey = `${SPEECH_MODEL_R2_PREFIX}${model.dir}/${file.path}`;
			const current = await headR2Object({ ...target, objectKey });
			if (current.exists && current.size === file.bytes) {
				result.existing += 1;
				continue;
			}
			if (dryRun) {
				log(`missing ${objectKey} (${file.bytes} bytes)`);
				continue;
			}
			const res = await fetchFn(
				`https://huggingface.co/${model.repo}/resolve/${model.revision}/${file.path}`,
				{ signal: AbortSignal.timeout(180_000) },
			);
			if (!res.ok) {
				throw new Error(`Download "${objectKey}" failed (${res.status})`);
			}
			const bytes = new Uint8Array(await res.arrayBuffer());
			const sha256 = createHash("sha256").update(bytes).digest("hex");
			if (sha256 !== file.sha256 || bytes.byteLength !== file.bytes) {
				throw new Error(`Checksum mismatch for "${objectKey}"`);
			}
			await putR2ObjectBytes({
				...target,
				objectKey,
				bytes,
				contentType: file.path.endsWith(".json")
					? "application/json"
					: "application/octet-stream",
				maxBytes: MAX_SPEECH_MODEL_FILE_BYTES,
				timeoutMs: 180_000,
			});
			const after = await headR2Object({ ...target, objectKey });
			if (after.size !== file.bytes) {
				throw new Error(`Uploaded size mismatch for "${objectKey}"`);
			}
			result.uploaded += 1;
			log(`uploaded ${objectKey} (${file.bytes} bytes)`);
		}
	}
	return result;
}
