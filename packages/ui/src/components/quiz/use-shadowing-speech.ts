import { scoreShadowingAttempt } from "@teacher-os/api/lib/shadowing";
import {
	claimAudioPlayback,
	stopAllAppAudio,
} from "@teacher-os/ui/lib/audio-playback-coordinator";
import {
	selectBestSpeechVoice,
	warmSpeechVoices,
} from "@teacher-os/ui/lib/speech-voice";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export type ShadowingRecordingPhase =
	| "idle"
	| "starting"
	| "recording"
	| "scoring";

interface SpeechRecognitionAlternativeLike {
	transcript: string;
}

interface SpeechRecognitionResultLike {
	isFinal: boolean;
	length: number;
	0?: SpeechRecognitionAlternativeLike;
	[index: number]: SpeechRecognitionAlternativeLike | undefined;
}

interface SpeechRecognitionEventLike {
	results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionErrorEventLike {
	error?: string;
}

interface SpeechRecognitionLike {
	lang: string;
	interimResults: boolean;
	continuous: boolean;
	maxAlternatives: number;
	onresult: ((event: SpeechRecognitionEventLike) => void) | null;
	onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
	onend: (() => void) | null;
	start: () => void;
	stop: () => void;
	abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

const MAX_RECORDING_MS = 20_000;
const STOP_SETTLE_TIMEOUT_MS = 1_500;
const LOOP_GAP_MS = 450;
const VOICE_STOPPED = {
	message: "Giọng máy đã dừng. Bấm «Nghe mẫu» để nghe lại.",
};
const UNREADABLE = { message: "Trình duyệt chưa đọc được câu này." };
/** Giọng máy đọc hơi chậm hơn con số trên màn hình để dễ nghe. */
const SPEECH_RATE_SCALE = 0.95;
/** Dưới tốc độ này, một câu dài đọc quá 15 giây. */
const LONG_SPEECH_RATE = 0.75;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
	if (typeof window === "undefined") return null;
	const w = window as unknown as {
		SpeechRecognition?: SpeechRecognitionCtor;
		webkitSpeechRecognition?: SpeechRecognitionCtor;
	};
	return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function hasSpeechSynthesisSupport(): boolean {
	return (
		typeof window !== "undefined" &&
		"speechSynthesis" in window &&
		typeof window.SpeechSynthesisUtterance === "function"
	);
}

function pickEnglishVoice(): SpeechSynthesisVoice | null {
	if (!hasSpeechSynthesisSupport()) return null;
	const voices = window.speechSynthesis.getVoices?.() ?? [];
	return selectBestSpeechVoice(voices, "en-US");
}

/**
 * Chrome cắt giọng mạng của Google sau khoảng 15 giây mà không báo gì. Đọc chậm
 * thì dùng giọng khác nếu máy có.
 */
function pickSlowEnglishVoice(): SpeechSynthesisVoice | null {
	if (!hasSpeechSynthesisSupport()) return null;
	const voices = window.speechSynthesis.getVoices?.() ?? [];
	return selectBestSpeechVoice(
		voices.filter(
			(voice) => voice.localService !== false || !/^google\b/i.test(voice.name),
		),
		"en-US",
	);
}

function wordIndexAtCharOffset(
	offsets: readonly number[],
	charIndex: number,
): number {
	let matched = 0;
	for (let i = 0; i < offsets.length; i += 1) {
		if ((offsets[i] ?? 0) <= charIndex) matched = i;
	}
	return matched;
}

function computeWordOffsets(text: string): number[] {
	const words = text.trim().split(/\s+/).filter(Boolean);
	const offsets: number[] = [];
	let cursor = 0;
	for (const word of words) {
		const idx = text.indexOf(word, cursor);
		offsets.push(idx >= 0 ? idx : cursor);
		cursor = (idx >= 0 ? idx : cursor) + word.length;
	}
	return offsets;
}

export interface ShadowingSpeechScorePayload {
	sentenceIndex: number;
	text: string;
	score: number;
}

interface RecordingSession {
	seq: number;
	sentenceIndex: number;
	stream: MediaStream | null;
	recorder: MediaRecorder | null;
	chunks: Blob[];
	recog: SpeechRecognitionLike | null;
	finalText: string;
	interimText: string;
	segmentAlternatives: string[][];
	srError: string | null;
	srDone: boolean;
	recDone: boolean;
	stopping: boolean;
	discard: boolean;
	finished: boolean;
	timeoutId: ReturnType<typeof setTimeout> | null;
	settleTimeoutId: ReturnType<typeof setTimeout> | null;
	audioUrl: string | null;
	hasSr: boolean;
}

export interface UseShadowingSpeechOptions {
	disabled?: boolean;
	disableMicrophone?: boolean;
	onBeforeAudioStart?: () => void;
	onScored: (payload: ShadowingSpeechScorePayload) => void;
}

export function useShadowingSpeech({
	disabled = false,
	disableMicrophone = false,
	onBeforeAudioStart,
	onScored,
}: UseShadowingSpeechOptions) {
	const [speaking, setSpeaking] = useState(false);
	const [activeWordIndex, setActiveWordIndex] = useState(-1);
	const [recPhase, setRecPhase] = useState<ShadowingRecordingPhase>("idle");
	const [liveTranscript, setLiveTranscript] = useState("");
	const [micNotice, setMicNotice] = useState<{
		message: string;
		openTyped?: boolean;
	} | null>(null);
	const [needsSelfAssess, setNeedsSelfAssess] = useState(false);
	const [audioUrls, setAudioUrls] = useState<Record<number, string>>({});

	const mountedRef = useRef(true);
	const disabledRef = useRef(disabled);
	disabledRef.current = disabled;
	const onBeforeAudioStartRef = useRef(onBeforeAudioStart);
	onBeforeAudioStartRef.current = onBeforeAudioStart;
	const onScoredRef = useRef(onScored);
	onScoredRef.current = onScored;

	const speakTokenRef = useRef(0);
	const speakLoopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const speakWatchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
	const voiceRef = useRef<SpeechSynthesisVoice | null>(null);
	const releaseSpeakClaimRef = useRef<(() => void) | null>(null);

	const recSeqRef = useRef(0);
	const recPhaseRef = useRef<ShadowingRecordingPhase>("idle");
	const speechRateRef = useRef(1);
	const speakingRef = useRef(false);
	speakingRef.current = speaking;
	const sessionRef = useRef<RecordingSession | null>(null);
	const audioUrlsRef = useRef<Record<number, string>>({});
	const playbackAudioRef = useRef<HTMLAudioElement | null>(null);
	const releasePlaybackClaimRef = useRef<(() => void) | null>(null);

	const updateRecPhase = useCallback((phase: ShadowingRecordingPhase) => {
		recPhaseRef.current = phase;
		setRecPhase(phase);
	}, []);

	const [hasTTS] = useState(() => hasSpeechSynthesisSupport());
	const [hasSpeechRecognition] = useState(
		() => getSpeechRecognitionCtor() !== null,
	);

	useEffect(() => {
		if (!hasTTS) return;
		warmSpeechVoices();
		voiceRef.current = pickEnglishVoice();
		const onVoicesChanged = () => {
			voiceRef.current = pickEnglishVoice();
		};
		window.speechSynthesis.addEventListener?.("voiceschanged", onVoicesChanged);
		return () => {
			window.speechSynthesis.removeEventListener?.(
				"voiceschanged",
				onVoicesChanged,
			);
		};
	}, [hasTTS]);

	const clearSpeakTimers = useCallback(() => {
		if (speakLoopTimerRef.current !== null) {
			clearTimeout(speakLoopTimerRef.current);
			speakLoopTimerRef.current = null;
		}
		if (speakWatchdogRef.current !== null) {
			clearTimeout(speakWatchdogRef.current);
			speakWatchdogRef.current = null;
		}
	}, []);

	const stopSpeaking = useCallback(() => {
		const releaseSpeak = releaseSpeakClaimRef.current;
		releaseSpeakClaimRef.current = null;
		releaseSpeak?.();
		speakTokenRef.current += 1;
		// Dừng rồi đọc câu khác ngay trong cùng một lượt bấm thì chưa kịp render lại.
		speakingRef.current = false;
		clearSpeakTimers();
		utteranceRef.current = null;
		if (hasSpeechSynthesisSupport()) {
			window.speechSynthesis.cancel();
		}
		if (mountedRef.current) {
			setSpeaking(false);
			setActiveWordIndex(-1);
		}
	}, [clearSpeakTimers]);

	const stopPlaybackAudio = useCallback(() => {
		const releasePlayback = releasePlaybackClaimRef.current;
		releasePlaybackClaimRef.current = null;
		releasePlayback?.();
		const el = playbackAudioRef.current;
		if (el) {
			el.onended = null;
			el.onerror = null;
			el.pause();
			if (el.currentTime !== 0) {
				el.currentTime = 0;
			}
		}
	}, []);

	const revokeAllAudioUrls = useCallback(() => {
		stopPlaybackAudio();
		if (playbackAudioRef.current) {
			playbackAudioRef.current.removeAttribute("src");
			playbackAudioRef.current.load?.();
		}
		for (const url of Object.values(audioUrlsRef.current)) {
			if (url && typeof URL.revokeObjectURL === "function") {
				URL.revokeObjectURL(url);
			}
		}
		audioUrlsRef.current = {};
		if (mountedRef.current) {
			setAudioUrls({});
		}
	}, [stopPlaybackAudio]);

	const maybeFinishSession = useCallback(
		(s: RecordingSession, targetSentence: string) => {
			if (s.finished || !s.srDone || !s.recDone) return;
			s.finished = true;
			if (s.timeoutId !== null) {
				clearTimeout(s.timeoutId);
				s.timeoutId = null;
			}
			if (s.settleTimeoutId !== null) {
				clearTimeout(s.settleTimeoutId);
				s.settleTimeoutId = null;
			}
			if (s.discard || !mountedRef.current) {
				if (s.audioUrl && typeof URL.revokeObjectURL === "function") {
					URL.revokeObjectURL(s.audioUrl);
				}
				return;
			}
			if (sessionRef.current === s) {
				sessionRef.current = null;
			}
			updateRecPhase("idle");

			const hasNewAudio = Boolean(s.audioUrl);
			if (s.audioUrl) {
				const prevUrl = audioUrlsRef.current[s.sentenceIndex];
				if (prevUrl && typeof URL.revokeObjectURL === "function") {
					URL.revokeObjectURL(prevUrl);
				}
				audioUrlsRef.current = {
					...audioUrlsRef.current,
					[s.sentenceIndex]: s.audioUrl,
				};
				setAudioUrls(audioUrlsRef.current);
			}

			if (
				s.hasSr &&
				(s.srError === "not-allowed" || s.srError === "service-not-allowed")
			) {
				setMicNotice({
					message:
						"Trình duyệt chặn nhận dạng giọng nói. Bạn có thể tự đánh giá hoặc gõ lại câu để chấm điểm.",
					openTyped: true,
				});
				if (hasNewAudio) setNeedsSelfAssess(true);
				return;
			}

			const candidates: string[] = [];
			if (s.segmentAlternatives.length > 0) {
				// Tích lũy tối đa phương án ghép qua từng segment isFinal thay vì ghi đè bằng segment cuối.
				let combined = [""];
				for (const segAlts of s.segmentAlternatives) {
					const next: string[] = [];
					for (const prefix of combined) {
						for (const alt of segAlts) {
							next.push(`${prefix} ${alt}`.trim());
							if (next.length >= 12) break;
						}
						if (next.length >= 12) break;
					}
					if (next.length > 0) combined = next;
				}
				for (const item of combined) {
					if (item && !candidates.includes(item)) candidates.push(item);
				}
			}
			if (s.finalText && !candidates.includes(s.finalText)) {
				candidates.push(s.finalText);
			}
			if (
				!s.finalText &&
				s.interimText &&
				!candidates.includes(s.interimText)
			) {
				candidates.push(s.interimText);
			}
			if (s.hasSr && candidates.length > 0) {
				let bestScore = -1;
				let bestText = "";
				for (const candidate of candidates) {
					const scored = scoreShadowingAttempt(targetSentence, candidate);
					if (scored.score > bestScore) {
						bestScore = scored.score;
						bestText = candidate;
					}
				}
				setMicNotice(null);
				setNeedsSelfAssess(false);
				onScoredRef.current({
					sentenceIndex: s.sentenceIndex,
					text: bestText.trim(),
					score: Math.max(0, bestScore),
				});
				return;
			}

			if (hasNewAudio) {
				setNeedsSelfAssess(true);
				setMicNotice(
					s.hasSr
						? {
								message:
									"Chưa nhận ra lời bạn nói. Hãy nghe lại bản ghi và tự đánh giá, hoặc nói lại rõ hơn.",
							}
						: null,
				);
				return;
			}

			setMicNotice({
				message:
					"Chưa thu được giọng nói. Hãy thử lại hoặc gõ câu để kiểm tra.",
			});
		},
		[updateRecPhase],
	);

	const finalizeStop = useCallback(
		(s: RecordingSession, targetSentence: string, discard: boolean) => {
			if (s.stopping) return;
			s.stopping = true;
			s.discard = s.discard || discard;
			if (!s.discard && mountedRef.current) {
				updateRecPhase("scoring");
			}
			if (s.timeoutId !== null) {
				clearTimeout(s.timeoutId);
				s.timeoutId = null;
			}
			if (s.recog && !s.srDone) {
				try {
					s.recog.stop();
				} catch {
					s.srDone = true;
				}
			}
			if (s.recorder && s.recorder.state !== "inactive") {
				try {
					s.recorder.stop();
				} catch {
					if (s.stream) {
						for (const track of s.stream.getTracks()) track.stop();
					}
					s.recDone = true;
				}
			} else {
				if (s.stream) {
					for (const track of s.stream.getTracks()) track.stop();
				}
				s.recDone = true;
			}
			maybeFinishSession(s, targetSentence);
			if (!s.finished && (!s.srDone || !s.recDone)) {
				// Chặn kẹt "scoring" vĩnh viễn khi Safari/WebKit hoặc mic bị ngắt bỏ qua onend/onstop.
				s.settleTimeoutId = setTimeout(() => {
					s.srDone = true;
					s.recDone = true;
					if (s.stream) {
						for (const track of s.stream.getTracks()) track.stop();
					}
					maybeFinishSession(s, targetSentence);
				}, STOP_SETTLE_TIMEOUT_MS);
			}
		},
		[maybeFinishSession, updateRecPhase],
	);

	const abortRecording = useCallback(() => {
		recSeqRef.current += 1;
		const active = sessionRef.current;
		sessionRef.current = null;
		if (active) {
			finalizeStop(active, "", true);
		}
		if (mountedRef.current) {
			updateRecPhase("idle");
			setLiveTranscript("");
		}
	}, [finalizeStop, updateRecPhase]);

	const speakSentence = useCallback(
		(text: string, rate: number, loops: number, onEnd?: () => void) => {
			if (disabledRef.current || recPhaseRef.current !== "idle") return;
			if (!hasSpeechSynthesisSupport()) {
				setMicNotice({
					message: "Trình duyệt này không hỗ trợ đọc mẫu tự động.",
				});
				return;
			}
			if (speakingRef.current) {
				stopSpeaking();
				return;
			}
			onBeforeAudioStartRef.current?.();
			stopPlaybackAudio();
			clearSpeakTimers();
			releaseSpeakClaimRef.current?.();
			releaseSpeakClaimRef.current = null;

			const myToken = speakTokenRef.current + 1;
			speakTokenRef.current = myToken;
			const releaseSpeak = claimAudioPlayback({
				stop: () => {
					if (speakTokenRef.current === myToken) {
						stopSpeaking();
					}
				},
			});
			releaseSpeakClaimRef.current = releaseSpeak;
			window.speechSynthesis.cancel();

			const offsets = computeWordOffsets(text);
			speechRateRef.current = rate;
			const maxLoops = Math.max(1, Math.min(3, loops));
			let completedLoops = 0;

			setSpeaking(true);
			setActiveWordIndex(-1);

			const runLoop = () => {
				if (speakTokenRef.current !== myToken || !mountedRef.current) return;
				const utterance = new window.SpeechSynthesisUtterance(text);
				utteranceRef.current = utterance;
				voiceRef.current ??= pickEnglishVoice();
				const passRate = speechRateRef.current;
				const latestVoice =
					(passRate < LONG_SPEECH_RATE ? pickSlowEnglishVoice() : null) ??
					voiceRef.current;
				const safeRate = Math.max(
					0.1,
					Math.min(2, passRate * SPEECH_RATE_SCALE),
				);
				utterance.lang = latestVoice?.lang || "en-US";
				if (latestVoice) utterance.voice = latestVoice;
				utterance.rate = safeRate;

				let settled = false;
				let heard = false;
				const finishLoop = (outcome: "spoken" | "failed" | "stuck") => {
					if (settled) return;
					settled = true;
					if (speakWatchdogRef.current !== null) {
						clearTimeout(speakWatchdogRef.current);
						speakWatchdogRef.current = null;
					}
					if (!mountedRef.current || speakTokenRef.current !== myToken) return;
					setActiveWordIndex(-1);
					// Câu kẹt còn nằm trong hàng đợi thì lượt sau không đọc được.
					if (outcome === "stuck") window.speechSynthesis.cancel();
					completedLoops += 1;
					if (completedLoops < maxLoops && outcome !== "failed") {
						speakLoopTimerRef.current = setTimeout(runLoop, LOOP_GAP_MS);
					} else {
						utteranceRef.current = null;
						if (releaseSpeakClaimRef.current === releaseSpeak) {
							releaseSpeakClaimRef.current = null;
						}
						releaseSpeak();
						// `onEnd` có thể cho đọc ngay câu sau, trước khi kịp render lại.
						speakingRef.current = false;
						setSpeaking(false);
						if (outcome === "spoken") onEnd?.();
						// Có trình duyệt đọc xong mà không báo kết thúc: đừng nói là chưa đọc.
						if (outcome === "stuck") {
							setMicNotice(heard ? VOICE_STOPPED : UNREADABLE);
						}
					}
				};

				utterance.onboundary = (event) => {
					if (
						speakTokenRef.current !== myToken ||
						!mountedRef.current ||
						(event.name && event.name !== "word")
					) {
						return;
					}
					setActiveWordIndex(
						wordIndexAtCharOffset(offsets, event.charIndex ?? 0),
					);
				};
				utterance.onstart = () => {
					heard = true;
					setMicNotice((notice) =>
						notice === UNREADABLE || notice === VOICE_STOPPED ? null : notice,
					);
				};
				utterance.onend = () => finishLoop("spoken");
				utterance.onerror = (event) => {
					if (settled || speakTokenRef.current !== myToken) return;
					finishLoop("failed");
					if (event?.error !== "interrupted" && event?.error !== "canceled") {
						setMicNotice(UNREADABLE);
					}
				};

				// Watchdog phòng Chrome SpeechSynthesis bị treo không bắn onend
				const watchdogMs = Math.max(
					4_000,
					Math.round((text.length * 140) / safeRate) + 2_500,
				);
				speakWatchdogRef.current = setTimeout(
					() => finishLoop("stuck"),
					watchdogMs,
				);
				window.speechSynthesis.speak(utterance);
			};

			runLoop();
		},
		[clearSpeakTimers, stopPlaybackAudio, stopSpeaking],
	);

	/** Đổi tốc độ khi đang đọc: có hiệu lực từ lượt đọc kế tiếp. */
	const setSpeechRate = useCallback((rate: number) => {
		speechRateRef.current = rate;
	}, []);

	const startRecording = useCallback(
		async (sentenceIndex: number, targetSentence: string) => {
			if (
				disableMicrophone ||
				disabledRef.current ||
				recPhaseRef.current !== "idle"
			) {
				return;
			}
			stopSpeaking();
			stopPlaybackAudio();
			stopAllAppAudio();
			onBeforeAudioStartRef.current?.();
			setMicNotice(null);
			setNeedsSelfAssess(false);
			setLiveTranscript("");
			updateRecPhase("starting");

			const mySeq = ++recSeqRef.current;
			const SR = getSpeechRecognitionCtor();

			let stream: MediaStream | null = null;
			if (
				typeof navigator !== "undefined" &&
				navigator.mediaDevices &&
				typeof navigator.mediaDevices.getUserMedia === "function"
			) {
				try {
					stream = await navigator.mediaDevices.getUserMedia({ audio: true });
				} catch {
					if (mountedRef.current && recSeqRef.current === mySeq) {
						updateRecPhase("idle");
						setMicNotice({
							message:
								"Không truy cập được micro. Hãy cấp quyền micro hoặc gõ lại câu để kiểm tra.",
							openTyped: true,
						});
					}
					return;
				}
			}

			// Invariant #3: nếu user đã đổi câu, đóng dialog, hoặc unmount trong lúc chờ getUserMedia → dừng stream ngay
			if (
				!mountedRef.current ||
				recSeqRef.current !== mySeq ||
				disabledRef.current
			) {
				if (stream) {
					for (const track of stream.getTracks()) track.stop();
				}
				updateRecPhase("idle");
				return;
			}

			if (!stream && !SR) {
				updateRecPhase("idle");
				setMicNotice({
					message:
						"Trình duyệt này chưa hỗ trợ ghi âm. Hãy gõ câu hoặc tự đánh giá.",
					openTyped: true,
				});
				return;
			}

			const session: RecordingSession = {
				seq: mySeq,
				sentenceIndex,
				stream,
				recorder: null,
				chunks: [],
				recog: null,
				finalText: "",
				interimText: "",
				segmentAlternatives: [],
				srError: null,
				srDone: SR === null,
				recDone: true,
				stopping: false,
				discard: false,
				finished: false,
				timeoutId: null,
				settleTimeoutId: null,
				audioUrl: null,
				hasSr: SR !== null,
			};
			sessionRef.current = session;

			if (stream && typeof MediaRecorder !== "undefined") {
				try {
					const recorder = new MediaRecorder(stream);
					session.recorder = recorder;
					session.recDone = false;
					recorder.ondataavailable = (event) => {
						if (event.data && event.data.size > 0) {
							session.chunks.push(event.data);
						}
					};
					recorder.onstop = () => {
						for (const track of stream.getTracks()) track.stop();
						if (session.chunks.length > 0 && !session.discard) {
							// Safari trả mimeType "" — KHÔNG ép "audio/webm"
							const mimeType =
								recorder.mimeType || session.chunks[0]?.type || undefined;
							const blob = new Blob(
								session.chunks,
								mimeType ? { type: mimeType } : undefined,
							);
							if (typeof URL.createObjectURL === "function") {
								session.audioUrl = URL.createObjectURL(blob);
							}
						}
						session.recDone = true;
						maybeFinishSession(session, targetSentence);
					};
					(
						recorder as MediaRecorder & { onerror?: (() => void) | null }
					).onerror = () => {
						for (const track of stream.getTracks()) track.stop();
						session.recDone = true;
						maybeFinishSession(session, targetSentence);
					};
					recorder.start();
				} catch {
					session.recorder = null;
					session.recDone = true;
				}
			}

			if (SR) {
				try {
					const recog = new SR();
					recog.lang = "en-US";
					recog.interimResults = true;
					recog.continuous = false;
					recog.maxAlternatives = 3;
					recog.onresult = (event) => {
						let finalAcc = "";
						let interimAcc = "";
						const segAlts: string[][] = [];
						for (let i = 0; i < event.results.length; i += 1) {
							const result = event.results[i];
							if (!result) continue;
							const first = result[0]?.transcript ?? "";
							if (result.isFinal) {
								finalAcc += `${first} `;
								const alts: string[] = [];
								for (let k = 0; k < result.length; k += 1) {
									const item = result[k];
									if (item?.transcript) alts.push(item.transcript);
								}
								if (alts.length > 0) segAlts.push(alts);
							} else {
								interimAcc += first;
							}
						}
						session.finalText = finalAcc.trim();
						session.interimText = interimAcc.trim();
						session.segmentAlternatives = segAlts;
						if (sessionRef.current === session && mountedRef.current) {
							setLiveTranscript((finalAcc + interimAcc).trim());
						}
					};
					recog.onerror = (event) => {
						session.srError = event.error || "error";
					};
					recog.onend = () => {
						session.srDone = true;
						if (session.stopping) {
							maybeFinishSession(session, targetSentence);
						} else {
							finalizeStop(session, targetSentence, false);
						}
					};
					recog.start();
					session.recog = recog;
				} catch {
					session.srDone = true;
					session.hasSr = false;
				}
			}

			if (!session.recorder && !session.recog) {
				if (stream) {
					for (const track of stream.getTracks()) track.stop();
				}
				sessionRef.current = null;
				updateRecPhase("idle");
				setMicNotice({
					message:
						"Không khởi tạo được trình ghi âm trên trình duyệt này. Bạn có thể gõ câu hoặc tự đánh giá.",
					openTyped: true,
				});
				return;
			}

			updateRecPhase("recording");
			session.timeoutId = setTimeout(() => {
				finalizeStop(session, targetSentence, false);
			}, MAX_RECORDING_MS);
		},
		[
			disableMicrophone,
			finalizeStop,
			maybeFinishSession,
			stopPlaybackAudio,
			stopSpeaking,
			updateRecPhase,
		],
	);

	const stopRecording = useCallback(
		(targetSentence: string) => {
			const active = sessionRef.current;
			if (!active) return;
			finalizeStop(active, targetSentence, false);
		},
		[finalizeStop],
	);

	const playRecording = useCallback(
		(sentenceIndex: number) => {
			const url = audioUrlsRef.current[sentenceIndex];
			if (!url || recPhaseRef.current !== "idle") return;
			stopSpeaking();
			onBeforeAudioStartRef.current?.();
			if (typeof Audio === "undefined") return;
			if (!playbackAudioRef.current) {
				playbackAudioRef.current = new Audio();
			}
			const audio = playbackAudioRef.current;
			releasePlaybackClaimRef.current?.();
			releasePlaybackClaimRef.current = null;
			const releasePlayback = claimAudioPlayback({
				element: audio,
				stop: () => {
					stopPlaybackAudio();
				},
			});
			releasePlaybackClaimRef.current = releasePlayback;
			const clearPlaybackClaim = () => {
				if (releasePlaybackClaimRef.current === releasePlayback) {
					releasePlaybackClaimRef.current = null;
				}
				releasePlayback();
			};
			audio.pause();
			audio.preload = "auto";
			audio.src = url;
			audio.onended = clearPlaybackClaim;
			audio.onerror = clearPlaybackClaim;
			audio.play?.().catch(() => {
				clearPlaybackClaim();
				if (mountedRef.current) {
					setMicNotice({
						message: "Không phát được bản ghi âm trên thiết bị này.",
					});
				}
			});
		},
		[stopPlaybackAudio, stopSpeaking],
	);

	const resetSentenceTransient = useCallback(() => {
		stopSpeaking();
		abortRecording();
		stopPlaybackAudio();
		if (mountedRef.current) {
			setMicNotice(null);
			setNeedsSelfAssess(false);
			setLiveTranscript("");
		}
	}, [abortRecording, stopPlaybackAudio, stopSpeaking]);

	const canPlayModel = useCallback(
		() => !disabledRef.current && recPhaseRef.current === "idle",
		[],
	);

	useEffect(() => {
		if (disabled) {
			stopSpeaking();
			abortRecording();
			stopPlaybackAudio();
		}
	}, [abortRecording, disabled, stopPlaybackAudio, stopSpeaking]);

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
			stopSpeaking();
			abortRecording();
			stopPlaybackAudio();
			for (const url of Object.values(audioUrlsRef.current)) {
				if (url && typeof URL.revokeObjectURL === "function") {
					URL.revokeObjectURL(url);
				}
			}
			audioUrlsRef.current = {};
		};
	}, [abortRecording, stopPlaybackAudio, stopSpeaking]);

	return useMemo(
		() => ({
			hasTTS,
			hasSpeechRecognition,
			speaking,
			activeWordIndex,
			recPhase,
			liveTranscript,
			micNotice,
			setMicNotice,
			needsSelfAssess,
			setNeedsSelfAssess,
			audioUrls,
			speakSentence,
			setSpeechRate,
			stopSpeaking,
			canPlayModel,
			startRecording,
			stopRecording,
			abortRecording,
			playRecording,
			resetSentenceTransient,
			revokeAllAudioUrls,
		}),
		[
			hasTTS,
			hasSpeechRecognition,
			speaking,
			activeWordIndex,
			recPhase,
			liveTranscript,
			micNotice,
			needsSelfAssess,
			audioUrls,
			speakSentence,
			setSpeechRate,
			stopSpeaking,
			canPlayModel,
			startRecording,
			stopRecording,
			abortRecording,
			playRecording,
			resetSentenceTransient,
			revokeAllAudioUrls,
		],
	);
}
