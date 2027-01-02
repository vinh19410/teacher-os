import { scoreShadowingPhonetic } from "@teacher-os/api/lib/shadowing-phonetic";
import {
	type EnglishIpaLookup,
	loadEnglishIpa,
} from "@teacher-os/ui/lib/english-ipa";
import {
	type ShadowingRecognizer,
	ShadowingRecognizerError,
	type ShadowingRecognizerProgress,
} from "@teacher-os/ui/lib/shadowing-recognizer";
import {
	type RefObject,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";

/** Chờ phiên âm tối đa chừng này rồi chấm theo chữ, để học viên luôn có điểm. */
const IPA_WAIT_MS = 8_000;

export interface ShadowingNotice {
	message: string;
	openTyped?: boolean;
	/** Nói về một câu khác câu đang mở, và đã ghi rõ số câu. */
	elsewhere?: boolean;
}

export interface ShadowingAttemptTarget {
	sentenceIndex: number;
	targetSentence: string;
	mode: "speech" | "typed";
}

export interface ShadowingScorePayload {
	sentenceIndex: number;
	mode: "speech" | "typed";
	text: string;
	score: number;
	verdicts: string;
}

/** Lượt đang chấm. Mỗi lúc chỉ có một lượt, kể cả khi học viên đã sang câu khác. */
export type ShadowingScoringJob = { sentenceIndex: number } & (
	| { stage: "score" | "check" }
	| ShadowingRecognizerProgress
);

export interface ShadowingModelOffer {
	bytes: number;
	/** Trình duyệt có nhận dạng nhưng lượt này không ra chữ (mất mạng, bị treo). */
	transient: boolean;
}

export interface UseShadowingScoringOptions {
	ipa: { lookup: EnglishIpaLookup | null; load: () => void };
	recognizer: ShadowingRecognizer | null;
	/** Đổi mỗi khi học viên rời câu hoặc bắt đầu lượt ghi mới. */
	viewSeqRef: RefObject<number>;
	onScored: (payload: ShadowingScorePayload) => void;
	onNotice: (notice: ShadowingNotice | null) => void;
	onSelfAssess: (needed: boolean) => void;
}

function pickBest(
	target: string,
	candidates: readonly string[],
	lookup: EnglishIpaLookup | null,
): Pick<ShadowingScorePayload, "text" | "score" | "verdicts"> {
	let best = { text: "", score: -1, verdicts: "" };
	for (const candidate of candidates) {
		const { score, verdicts } = scoreShadowingPhonetic(
			target,
			candidate,
			lookup,
		);
		if (score > best.score) best = { text: candidate.trim(), score, verdicts };
	}
	return { ...best, score: Math.max(0, best.score) };
}

/**
 * Chấm chữ nhận diện được, và nhận diện bản ghi bằng `recognizer` khi trình duyệt
 * không tự làm được. Kết quả về muộn vẫn lưu vào đúng câu đã ghi; chỉ bấm hủy,
 * làm lại từ đầu hoặc rời bài mới bỏ nó.
 */
export function useShadowingScoring({
	ipa,
	recognizer,
	viewSeqRef,
	onScored,
	onNotice,
	onSelfAssess,
}: UseShadowingScoringOptions) {
	const [job, setJob] = useState<ShadowingScoringJob | null>(null);
	const [offer, setOffer] = useState<ShadowingModelOffer | null>(null);

	const latestRef = useRef({
		ipa,
		recognizer,
		onScored,
		onNotice,
		onSelfAssess,
	});
	latestRef.current = { ipa, recognizer, onScored, onNotice, onSelfAssess };

	// Mã của lượt đang chấm; 0 là rảnh. Kết quả mang mã khác bị bỏ.
	const activeTokenRef = useRef(0);
	const lastTokenRef = useRef(0);
	const controllerRef = useRef<AbortController | null>(null);
	const offeredRef = useRef<{
		target: ShadowingAttemptTarget;
		clip: Blob;
	} | null>(null);

	// Lượt tới trong lúc đang bận, ví dụ gõ câu rồi bấm dừng ghi: chờ chứ không bỏ.
	const queueRef = useRef<(() => void)[]>([]);

	const begin = useCallback((next: ShadowingScoringJob) => {
		lastTokenRef.current += 1;
		activeTokenRef.current = lastTokenRef.current;
		setJob(next);
		return lastTokenRef.current;
	}, []);

	const end = useCallback(() => {
		activeTokenRef.current = 0;
		controllerRef.current = null;
		setJob(null);
		queueRef.current.shift()?.();
	}, []);

	const dismissOffer = useCallback(() => {
		offeredRef.current = null;
		setOffer(null);
	}, []);

	const isBusy = useCallback(() => activeTokenRef.current !== 0, []);

	/**
	 * Báo một lượt không có điểm. Học viên đã sang câu khác thì nói rõ là câu nào
	 * và không đổi gì khác trên màn hình của câu đang mở.
	 */
	const reportFailure = useCallback(
		(target: ShadowingAttemptTarget, viewSeq: number, message: string) => {
			if (viewSeqRef.current === viewSeq) {
				latestRef.current.onNotice({ message });
				latestRef.current.onSelfAssess(true);
				return;
			}
			latestRef.current.onNotice({
				message: `Câu ${target.sentenceIndex + 1} chưa có điểm. Hãy mở lại câu đó để ghi lại hoặc tự đánh giá.`,
				elsewhere: true,
			});
		},
		[viewSeqRef],
	);

	const scoreFrom = useCallback(
		(
			target: ShadowingAttemptTarget,
			candidates: readonly string[],
			viewSeq: number,
		) => {
			const commit = (lookup: EnglishIpaLookup | null) => {
				const best = pickBest(target.targetSentence, candidates, lookup);
				if (offeredRef.current?.target.sentenceIndex === target.sentenceIndex) {
					dismissOffer();
				}
				if (viewSeqRef.current === viewSeq) {
					latestRef.current.onNotice(null);
					latestRef.current.onSelfAssess(false);
				}
				latestRef.current.onScored({
					sentenceIndex: target.sentenceIndex,
					mode: target.mode,
					...best,
				});
				end();
			};
			const loaded = latestRef.current.ipa.lookup;
			if (loaded) {
				commit(loaded);
				return;
			}
			const token = begin({
				sentenceIndex: target.sentenceIndex,
				stage: "score",
			});
			latestRef.current.ipa.load();
			let timer: ReturnType<typeof setTimeout> | undefined;
			void Promise.race([
				loadEnglishIpa().catch(() => null),
				new Promise<null>((resolve) => {
					timer = setTimeout(() => resolve(null), IPA_WAIT_MS);
				}),
			]).then((lookup) => {
				clearTimeout(timer);
				if (activeTokenRef.current === token) commit(lookup);
			});
		},
		[begin, dismissOffer, end, viewSeqRef],
	);

	/** `viewSeq` là mã màn hình lúc lượt này bắt đầu, không phải lúc nó kết thúc. */
	const submit = useCallback(
		(
			target: ShadowingAttemptTarget,
			candidates: readonly string[],
			viewSeq = viewSeqRef.current,
		) => {
			const start = () => scoreFrom(target, candidates, viewSeq);
			if (isBusy()) queueRef.current.push(start);
			else start();
		},
		[isBusy, scoreFrom, viewSeqRef],
	);

	const transcribe = useCallback(
		async (target: ShadowingAttemptTarget, clip: Blob, viewSeq: number) => {
			const active = latestRef.current.recognizer;
			if (!active) return;
			const { sentenceIndex } = target;
			const token = begin({ sentenceIndex, stage: "check" });
			const controller = new AbortController();
			controllerRef.current = controller;
			let text: string;
			try {
				text = await active.transcribe(clip, {
					signal: controller.signal,
					onProgress: (progress) => {
						if (activeTokenRef.current === token) {
							setJob({ sentenceIndex, ...progress });
						}
					},
				});
			} catch (error) {
				if (activeTokenRef.current !== token) return;
				reportFailure(
					target,
					viewSeq,
					error instanceof ShadowingRecognizerError && error.code === "download"
						? "Chưa tải được bộ nhận diện giọng nói. Hãy kiểm tra mạng rồi ghi lại, hoặc tự đánh giá."
						: "Máy này không chạy được bộ nhận diện giọng nói. Bạn có thể gõ câu hoặc tự đánh giá.",
				);
				end();
				return;
			}
			if (activeTokenRef.current !== token) return;
			if (!text.trim()) {
				reportFailure(
					target,
					viewSeq,
					"Chưa nhận ra lời bạn nói. Hãy nghe lại bản ghi và tự đánh giá, hoặc nói lại rõ hơn.",
				);
				end();
				return;
			}
			scoreFrom(target, [text], viewSeq);
		},
		[begin, end, reportFailure, scoreFrom],
	);

	/**
	 * Nhận diện bản ghi rồi chấm. `onUnavailable` chạy khi không dùng được
	 * recognizer, để nơi gọi giữ thông báo sẵn có của nó.
	 */
	const recognize = useCallback(
		(
			target: ShadowingAttemptTarget,
			clip: Blob,
			options: {
				viewSeq: number;
				/** Trình duyệt vẫn có thể tự nhận dạng ở lượt sau: hỏi trước khi tải. */
				transient: boolean;
				onUsable: () => void;
				onUnavailable: () => void;
			},
		) => {
			const { viewSeq, transient } = options;
			const start = async () => {
				const active = latestRef.current.recognizer;
				if (!active) {
					options.onUnavailable();
					end();
					return;
				}
				const token = begin({
					sentenceIndex: target.sentenceIndex,
					stage: "check",
				});
				const availability = await active
					.check()
					.catch(() => "unavailable" as const);
				if (activeTokenRef.current !== token) return;
				if (availability === "unavailable") {
					options.onUnavailable();
					end();
					return;
				}
				options.onUsable();
				if (
					availability === "download" &&
					(transient || active.askBeforeDownload)
				) {
					if (viewSeqRef.current === viewSeq) {
						offeredRef.current = { target, clip };
						setOffer({ bytes: active.downloadBytes, transient });
						latestRef.current.onSelfAssess(true);
					} else {
						reportFailure(target, viewSeq, "");
					}
					end();
					return;
				}
				await transcribe(target, clip, viewSeq);
			};
			if (isBusy()) queueRef.current.push(() => void start());
			else void start();
		},
		[begin, end, isBusy, reportFailure, transcribe, viewSeqRef],
	);

	const acceptOffer = useCallback(() => {
		const offered = offeredRef.current;
		if (!offered || isBusy()) return;
		dismissOffer();
		void transcribe(offered.target, offered.clip, viewSeqRef.current);
	}, [dismissOffer, isBusy, transcribe, viewSeqRef]);

	/** Bỏ lượt đang chấm và dừng việc tải; lượt đang chờ thì chấm tiếp. */
	const cancel = useCallback(() => {
		controllerRef.current?.abort();
		end();
	}, [end]);

	/** Bỏ mọi lượt, kể cả lượt đang chờ và lời mời tải. */
	const reset = useCallback(() => {
		queueRef.current = [];
		cancel();
		dismissOffer();
	}, [cancel, dismissOffer]);

	useEffect(
		() => () => {
			controllerRef.current?.abort();
			queueRef.current = [];
			activeTokenRef.current = 0;
		},
		[],
	);

	return useMemo(
		() => ({
			job,
			offer,
			isBusy,
			reportFailure,
			submit,
			recognize,
			acceptOffer,
			dismissOffer,
			cancel,
			reset,
		}),
		[
			job,
			offer,
			isBusy,
			reportFailure,
			submit,
			recognize,
			acceptOffer,
			dismissOffer,
			cancel,
			reset,
		],
	);
}
