/**
 * Mô hình Whisper (bản lượng tử hóa q8) chạy trên máy học viên. Tệp nằm ở bucket
 * R2 `LIBRARY_AUDIO`, do `packages/db/scripts/sync-speech-models.ts` đưa lên, và
 * được phục vụ ở `/public/speech-models/`. Giấy phép của cả hai kho: Apache-2.0.
 *
 * `dir` chứa revision nên tệp được cache vĩnh viễn; đổi mô hình thì đổi `dir`.
 */
export interface SpeechModelFile {
	path: string;
	bytes: number;
	sha256: string;
}

export interface SpeechModel {
	dir: string;
	/** Kho gốc trên Hugging Face, chỉ script đưa mô hình lên dùng tới. */
	repo: string;
	revision: string;
	/** `config.json` đứng cuối: có nó trên R2 nghĩa là đã đưa lên đủ bộ. */
	files: readonly SpeechModelFile[];
}

export const SPEECH_MODEL_R2_PREFIX = "speech-models/";
export const SPEECH_MODEL_PUBLIC_PATH = "/public/speech-models/";

export const WHISPER_BASE: SpeechModel = {
	dir: "whisper-base.en-95bf40a50853",
	repo: "Xenova/whisper-base.en",
	revision: "95bf40a508535962c6483ead40270b2e32267508",
	files: [
		{
			path: "generation_config.json",
			bytes: 1500,
			sha256:
				"1e57ed56ad1bd7f08a49ece7fe7daada674573805a35f8bdbbe68380aab5b1ee",
		},
		{
			path: "preprocessor_config.json",
			bytes: 339,
			sha256:
				"a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d",
		},
		{
			path: "tokenizer.json",
			bytes: 2128494,
			sha256:
				"c6ee8f089220a5b1188f6426456772572671c6141ae007eecb83c6a8349f5deb",
		},
		{
			path: "tokenizer_config.json",
			bytes: 835,
			sha256:
				"e082c1ad251541bf277967a703252cddd4bb37a71a43737e03d050c22ec08238",
		},
		{
			path: "onnx/encoder_model_quantized.onnx",
			bytes: 23200856,
			sha256:
				"d0d4e59e2842617b39787cece73d7e8f76f99b1697d3386c0e682eca2269f4a1",
		},
		{
			path: "onnx/decoder_model_merged_quantized.onnx",
			bytes: 53707027,
			sha256:
				"a25afc5858a20aabb7652cb2d555996ebe10691a69bbdb423d5073d52f060325",
		},
		{
			path: "config.json",
			bytes: 2202,
			sha256:
				"5c390f2c6ba84ddeb7e362cd8b2123832911407850174e64d7081ccc36df2d64",
		},
	],
};

export const WHISPER_TINY: SpeechModel = {
	dir: "whisper-tiny.en-794207fec276",
	repo: "onnx-community/whisper-tiny.en",
	revision: "794207fec2761281fe63a23a94b7e9f53a4efbc1",
	files: [
		{
			path: "generation_config.json",
			bytes: 1646,
			sha256:
				"7b2e8451ed5f118e75fdd991409d72119d21d2fef1eba9723f68fb9c57fe5dc9",
		},
		{
			path: "preprocessor_config.json",
			bytes: 339,
			sha256:
				"a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d",
		},
		{
			path: "tokenizer.json",
			bytes: 2405679,
			sha256:
				"5eb60cec1e77aeeb6869a2bb5a8e01a84c3fe5d072d75369343021fe6f5310d0",
		},
		{
			path: "tokenizer_config.json",
			bytes: 282662,
			sha256:
				"93879c3dccdd4b976f709acd85b44778873f30c275e67026f30ca1e4c975230c",
		},
		{
			path: "onnx/encoder_model_quantized.onnx",
			bytes: 10124993,
			sha256:
				"e93ec822f16a8fd264e7de972ad17d615ea7334b75a52d54c50c2e18dd503a25",
		},
		{
			path: "onnx/decoder_model_merged_quantized.onnx",
			bytes: 30718858,
			sha256:
				"c0592d0749413c960569e1c7fb806b060d5d18f3ebad4a95cbf9a77dc6e9be52",
		},
		{
			path: "config.json",
			bytes: 2197,
			sha256:
				"251ea843b5901a99efa58c0b99b8052c6019aa3e7d2baf46693a1128ff606233",
		},
	],
};

export const SPEECH_MODELS: readonly SpeechModel[] = [
	WHISPER_BASE,
	WHISPER_TINY,
];

export function speechModelBytes(model: SpeechModel): number {
	return model.files.reduce((total, file) => total + file.bytes, 0);
}

/** Tệp ứng với phần đường dẫn sau tiền tố; `undefined` khi không có trong danh sách. */
export function findSpeechModelFile(
	relativePath: string,
): SpeechModelFile | undefined {
	for (const model of SPEECH_MODELS) {
		if (!relativePath.startsWith(`${model.dir}/`)) continue;
		const path = relativePath.slice(model.dir.length + 1);
		return model.files.find((file) => file.path === path);
	}
	return undefined;
}
