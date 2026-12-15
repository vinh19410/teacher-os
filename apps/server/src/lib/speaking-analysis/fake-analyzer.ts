import {
	SPEAKING_ANALYSIS_ERROR_CODES,
	type SpeakingAnalysisErrorCode,
} from "@teacher-os/api/contracts";
import {
	normalizeSpeakingAnalysisOutput,
	SpeakingAnalysisError,
	type SpeakingAnalysisPollResult,
	type SpeakingTranscriptAnalyzer,
} from "./analyzer";

/** Transcript mẫu cố định của fake analyzer (27 từ >= 15 từ). */
export const FAKE_SPEAKING_TRANSCRIPT =
	"In my free time, I really enjoy go to the coffee shop with my friends. Yesterday we talk about our favorite travel plans and share many stories.";

export interface FakeSpeakingAnalyzerOptions {
	transcript?: string;
	transcribeError?: SpeakingAnalysisErrorCode;
	failStart?: boolean;
	failPoll?: boolean;
	transientPoll?: boolean;
	pendingPolls?: number;
	delayMs?: number;
	signals?: Array<AbortSignal | undefined>;
	calls?: { transcribe: number; start: number; poll: number };
}

export interface FakeSpeakingTranscriptAnalyzer
	extends SpeakingTranscriptAnalyzer {
	setRuntimeConfig(patch: Partial<FakeSpeakingAnalyzerOptions>): void;
	resetRuntimeConfig(): void;
}

interface FakeJob {
	transcript: string;
	pollsLeft: number;
}

/**
 * Adapter deterministic 100% offline cho unit tests và `apps/e2e/src/boot.ts`.
 * Hỗ trợ `setRuntimeConfig(patch)` để E2E giả lập các kịch bản pending/lỗi.
 */
export function createFakeSpeakingAnalyzer(
	initialOptions: FakeSpeakingAnalyzerOptions = {},
): FakeSpeakingTranscriptAnalyzer {
	let options: FakeSpeakingAnalyzerOptions = { ...initialOptions };
	const jobs = new Map<string, FakeJob>();
	let seq = 0;

	async function gate() {
		if (options.delayMs && options.delayMs > 0) {
			await new Promise((resolve) => setTimeout(resolve, options.delayMs));
		}
	}

	return {
		transcribeModel: "fake-transcribe-v1",
		analysisModel: "fake-analysis-v1",

		setRuntimeConfig(patch) {
			options = { ...options, ...patch };
		},

		resetRuntimeConfig() {
			options = { ...initialOptions };
			jobs.clear();
		},

		async transcribe(_audio, signal) {
			options.signals?.push(signal);
			if (options.calls) options.calls.transcribe += 1;
			await gate();
			if (options.transcribeError) {
				throw new SpeakingAnalysisError(
					options.transcribeError,
					`fake transcribe error: ${options.transcribeError}`,
				);
			}
			const text = options.transcript ?? FAKE_SPEAKING_TRANSCRIPT;
			if (text.trim().length === 0) {
				throw new SpeakingAnalysisError(
					SPEAKING_ANALYSIS_ERROR_CODES.NO_TRANSCRIPT,
					"fake empty transcript",
				);
			}
			return text;
		},

		async startAnalysis(input, signal) {
			options.signals?.push(signal);
			if (options.calls) options.calls.start += 1;
			await gate();
			if (options.failStart) {
				throw new SpeakingAnalysisError(
					SPEAKING_ANALYSIS_ERROR_CODES.FAILED,
					"fake start failure",
				);
			}
			seq += 1;
			const id = `fake-spk-${seq}`;
			jobs.set(id, {
				transcript: input.transcript,
				pollsLeft: options.pendingPolls ?? 0,
			});
			return id;
		},

		async poll(id, transcript, signal): Promise<SpeakingAnalysisPollResult> {
			options.signals?.push(signal);
			if (options.calls) options.calls.poll += 1;
			if (options.transientPoll) {
				return { state: "pending", transient: true };
			}
			if (options.failPoll) {
				jobs.delete(id);
				return { state: "error", code: SPEAKING_ANALYSIS_ERROR_CODES.FAILED };
			}
			const job = jobs.get(id);
			if (!job) {
				return { state: "error", code: SPEAKING_ANALYSIS_ERROR_CODES.FAILED };
			}
			if (job.pollsLeft > 0) {
				job.pollsLeft -= 1;
				return { state: "pending" };
			}
			jobs.delete(id);

			const targetText = transcript || job.transcript;
			const hasGo = targetText.includes("go");
			const hasTalk = targetText.includes("talk");
			const hasTravelPlans = targetText.includes("our favorite travel plans");

			const raw = {
				grammarIssues: [
					...(hasGo
						? [
								{
									category: "grammar",
									quote: "go",
									correction: "going",
									explanation:
										"Sau động từ 'enjoy' cần dùng danh động từ (V-ing).",
								},
							]
						: []),
					...(hasTalk
						? [
								{
									category: "grammar",
									quote: "talk",
									correction: "talked",
									explanation:
										"Câu có trạng từ 'Yesterday' nên động từ cần chia ở thì quá khứ đơn.",
								},
							]
						: []),
				],
				ideaSuggestions: [
					{
						category: "expand",
						title: "Thêm lý do và cảm xúc cá nhân",
						currentGap:
							"Học viên mới nêu hoạt động đi cà phê, chưa giải thích vì sao thích hoạt động này.",
						suggestion:
							"Nêu rõ cảm giác thư giãn hoặc kỷ niệm cụ thể khi trò chuyện cùng bạn bè để câu trả lời có chiều sâu hơn.",
						samplePhrase:
							"It helps me unwind after a busy week and catch up with my closest friends.",
						targetQuote: hasTravelPlans ? "our favorite travel plans" : null,
					},
					{
						category: "vocabulary",
						title: "Nâng cấp cụm từ miêu tả hoạt động",
						currentGap: "Từ vựng hiện tại còn phổ thông ('many stories').",
						suggestion:
							"Dùng các cụm tự nhiên hơn như 'swap stories' hoặc 'share memorable experiences'.",
						samplePhrase:
							"We spent hours swapping stories about places we dream of visiting.",
						targetQuote: null,
					},
				],
			};

			return {
				state: "ready",
				result: normalizeSpeakingAnalysisOutput(raw, targetText),
			};
		},
	};
}
