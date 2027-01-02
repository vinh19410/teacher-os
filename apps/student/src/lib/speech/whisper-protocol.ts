/** Kho Cache Storage giữ mô hình đã tải, dùng lại ở lần sau. */
export const SPEECH_MODEL_CACHE = "teacher-os-speech-models";

export interface WhisperRequest {
	/** Kết thúc bằng `/`; tệp nằm ở `<baseUrl><model>/<path>`. */
	baseUrl: string;
	model: string;
	samples: Float32Array;
}

export type WhisperReply =
	| { type: "download"; loaded: number; total: number }
	| { type: "prepare" }
	| { type: "transcribe" }
	| { type: "result"; text: string }
	| { type: "error"; code: "download" | "device"; message: string };
