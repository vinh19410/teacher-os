import {
	cleanVocabParaphraseText,
	isSelfParaphrasePair,
	normalizeVocabParaphrasePairs,
	QUIZ_MEDIA_MAX_BYTES,
	splitVocabSynonymsText,
	VOCAB_PARAPHRASE_NOTE_MAX_LENGTH,
	VOCAB_PARAPHRASE_PAIRS_MAX_COUNT,
	VOCAB_PARAPHRASE_SIDE_MAX_LENGTH,
	VOCAB_SYNONYM_MAX_LENGTH,
	VOCAB_SYNONYMS_MAX_COUNT,
	type VocabEntryType,
	type VocabParaphrasePair,
	type VocabTeacherWord,
} from "@teacher-os/api/contracts";
import {
	type QuizMediaRejectReason,
	sanitizeMediaFileName,
} from "@teacher-os/api/lib/quiz-media";
import {
	resolveVocabImageMimeType,
	VOCAB_IMAGE_MAX_BYTES,
	VOCAB_IMAGE_MIME,
} from "@teacher-os/api/lib/vocab-media";
import { LIBRARY_AUDIO_MIME } from "@teacher-os/api/library-contracts";
import { MediaDropzone } from "@teacher-os/ui/components/quiz/media-dropzone";
import { claimAudioPlayback } from "@teacher-os/ui/lib/audio-playback-coordinator";
import {
	ImagePlusIcon,
	Loader2Icon,
	PlusIcon,
	SparklesIcon,
	SquareIcon,
	Trash2Icon,
	Volume2Icon,
	XIcon,
} from "lucide-react";
import {
	type DragEvent,
	type KeyboardEvent,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/field";
import { getApiBaseUrl } from "@/lib/repos/api-base-url";

const VOCAB_AUDIO_ACCEPT = [
	...Object.keys(LIBRARY_AUDIO_MIME),
	".mp3",
	".m4a",
	".aac",
	".wav",
	".wave",
	".ogg",
	".oga",
	".opus",
	".webm",
	".weba",
].join(",");

const VOCAB_IMAGE_ACCEPT = [
	...Object.keys(VOCAB_IMAGE_MIME),
	".png",
	".jpg",
	".jpeg",
	".webp",
].join(",");

export function vocabAudioRejectMessage(
	reason: QuizMediaRejectReason,
): string | null {
	switch (reason) {
		case "none":
			return null;
		case "multiple":
			return "Chỉ tải lên được 1 file âm thanh mỗi lần.";
		case "size":
			return "Dung lượng file âm thanh vượt quá 50 MB.";
		case "empty":
			return "File âm thanh rỗng.";
		case "name":
			return "Tên file âm thanh không hợp lệ (tối đa 200 ký tự).";
		case "type":
			return "Định dạng âm thanh không hỗ trợ (chỉ nhận MP3, M4A, WAV, AAC, OGG, WEBM).";
	}
}

export function vocabImageRejectMessage(
	reason: QuizMediaRejectReason,
): string | null {
	switch (reason) {
		case "none":
			return null;
		case "multiple":
			return "Chỉ tải lên được 1 file ảnh mỗi lần.";
		case "size":
			return "Dung lượng file ảnh vượt quá 5 MB.";
		case "empty":
			return "File ảnh rỗng.";
		case "name":
			return "Tên file ảnh không hợp lệ (tối đa 200 ký tự).";
		case "type":
			return "Định dạng ảnh không hỗ trợ (chỉ nhận PNG, JPG, JPEG, WEBP).";
	}
}

function validateVocabImageFiles(
	files: ArrayLike<File>,
): { ok: true; file: File } | { ok: false; reason: QuizMediaRejectReason } {
	if (files.length === 0) return { ok: false, reason: "none" };
	const file = files.length === 1 ? files[0] : undefined;
	if (!file) return { ok: false, reason: "multiple" };
	if (sanitizeMediaFileName(file.name) === null) {
		return { ok: false, reason: "name" };
	}
	if (resolveVocabImageMimeType(file.name, file.type) === null) {
		return { ok: false, reason: "type" };
	}
	if (file.size === 0) return { ok: false, reason: "empty" };
	if (file.size > VOCAB_IMAGE_MAX_BYTES) return { ok: false, reason: "size" };
	return { ok: true, file };
}

function synonymsEqual(a: readonly string[], b: readonly string[]): boolean {
	if (a.length !== b.length) return false;
	return a.every((val, idx) => val === b[idx]);
}

interface ParaphrasePairDraft {
	key: string;
	source: string;
	target: string;
	note: string;
}

function paraphrasePairsEqual(
	a: readonly VocabParaphrasePair[],
	b: readonly VocabParaphrasePair[],
): boolean {
	if (a.length !== b.length) return false;
	return a.every((pair, idx) => {
		const other = b[idx];
		if (!other) return false;
		return (
			pair.source === other.source &&
			pair.target === other.target &&
			(pair.note ?? "") === (other.note ?? "")
		);
	});
}

function getParaphraseDraftError(draft: ParaphrasePairDraft): string | null {
	const source = cleanVocabParaphraseText(draft.source);
	const target = cleanVocabParaphraseText(draft.target);
	const note = cleanVocabParaphraseText(draft.note);
	if (source.length === 0 && target.length === 0 && note.length === 0) {
		return null;
	}
	if (source.length === 0 || target.length === 0) {
		return "Cần nhập đủ cả vế nguồn và vế đích.";
	}
	if (
		source.length > VOCAB_PARAPHRASE_SIDE_MAX_LENGTH ||
		target.length > VOCAB_PARAPHRASE_SIDE_MAX_LENGTH
	) {
		return `Mỗi vế tối đa ${VOCAB_PARAPHRASE_SIDE_MAX_LENGTH} ký tự.`;
	}
	if (isSelfParaphrasePair(source, target)) {
		return "Hai vế paraphrase không được giống nhau.";
	}
	if (note.length > VOCAB_PARAPHRASE_NOTE_MAX_LENGTH) {
		return `Ghi chú tối đa ${VOCAB_PARAPHRASE_NOTE_MAX_LENGTH} ký tự.`;
	}
	return null;
}

function extractParaphrasePairsFromDrafts(
	drafts: readonly ParaphrasePairDraft[],
): {
	pairs: VocabParaphrasePair[];
	errorsByKey: Record<string, string>;
	firstError: string | null;
} {
	const errorsByKey: Record<string, string> = {};
	let firstError: string | null = null;
	const nonEmpty: VocabParaphrasePair[] = [];

	for (const draft of drafts) {
		const err = getParaphraseDraftError(draft);
		if (err) {
			errorsByKey[draft.key] = err;
			if (!firstError) firstError = err;
			continue;
		}
		const source = cleanVocabParaphraseText(draft.source);
		const target = cleanVocabParaphraseText(draft.target);
		if (source.length === 0 && target.length === 0) continue;
		const note = cleanVocabParaphraseText(draft.note);
		nonEmpty.push(
			note.length > 0 ? { source, target, note } : { source, target },
		);
	}

	return {
		pairs: normalizeVocabParaphrasePairs(nonEmpty),
		errorsByKey,
		firstError,
	};
}

function mergeSynonymDraft(
	current: readonly string[],
	draft: string,
): { next: string[]; error: string | null } {
	const incoming = splitVocabSynonymsText(draft);
	if (incoming.length === 0) return { next: [...current], error: null };
	const seen = new Set(current.map((s) => s.toLocaleLowerCase("en")));
	const next = [...current];
	for (const item of incoming) {
		if (item.length > VOCAB_SYNONYM_MAX_LENGTH) {
			return {
				next: [...current],
				error: `Mỗi từ đồng nghĩa tối đa ${VOCAB_SYNONYM_MAX_LENGTH} ký tự.`,
			};
		}
		const key = item.toLocaleLowerCase("en");
		if (seen.has(key)) continue;
		if (next.length >= VOCAB_SYNONYMS_MAX_COUNT) {
			return {
				next,
				error: `Mỗi từ chỉ lưu tối đa ${VOCAB_SYNONYMS_MAX_COUNT} từ đồng nghĩa.`,
			};
		}
		seen.add(key);
		next.push(item);
	}
	return { next, error: null };
}

/**
 * Một hàng từ vựng trong editor deck (#359, #1149): word / IPA / pos /
 * translation / example / synonyms editable inline + nghe thử/upload/xoá audio
 * + xem trước/upload/xoá ảnh minh họa.
 */
export function VocabWordRow({
	row,
	saving,
	generatingImage = false,
	generatingAudio = false,
	bulkGenerating = false,
	isEnglishDeck = true,
	onSave,
	onRemove,
	onUploadAudio,
	onDeleteAudio,
	onUploadImage,
	onDeleteImage,
	onGenerateImage,
	onGenerateAudio,
}: {
	row: VocabTeacherWord;
	saving: boolean;
	generatingImage?: boolean;
	generatingAudio?: boolean;
	bulkGenerating?: boolean;
	isEnglishDeck?: boolean;
	onSave: (row: VocabTeacherWord) => Promise<void>;
	onRemove: (wordId: string) => Promise<void>;
	onUploadAudio: (wordId: string, file: File) => Promise<"ok" | "error">;
	onDeleteAudio?: (wordId: string) => Promise<"ok" | "error">;
	onUploadImage?: (wordId: string, file: File) => Promise<"ok" | "error">;
	onDeleteImage?: (wordId: string) => Promise<"ok" | "error">;
	onGenerateImage?: (
		wordId: string,
		opts: { force: boolean },
	) => Promise<"ok" | "error">;
	onGenerateAudio?: (
		wordId: string,
		opts: { force: boolean },
	) => Promise<"ok" | "error">;
}) {
	const initialEntryType: VocabEntryType = row.entryType ?? "word";
	const initialSynonyms = row.synonyms ?? [];
	const initialParaphrasePairs = row.paraphrasePairs ?? [];
	const paraphraseKeySeqRef = useRef(0);
	const makeParaphraseDrafts = (
		pairs: readonly VocabParaphrasePair[],
	): ParaphrasePairDraft[] =>
		pairs.map((pair) => {
			paraphraseKeySeqRef.current += 1;
			return {
				key: `pp-${paraphraseKeySeqRef.current}`,
				source: pair.source,
				target: pair.target,
				note: pair.note ?? "",
			};
		});
	const [prevRow, setPrevRow] = useState(row);
	const [entryType, setEntryType] = useState<VocabEntryType>(initialEntryType);
	const [word, setWord] = useState(row.word);
	const [ipa, setIpa] = useState(row.ipa ?? "");
	const [pos, setPos] = useState(row.pos ?? "");
	const [translation, setTranslation] = useState(row.translation);
	const [example, setExample] = useState(row.example ?? "");
	const [synonyms, setSynonyms] = useState<string[]>(initialSynonyms);
	const [synonymDraft, setSynonymDraft] = useState("");
	const [paraphraseDrafts, setParaphraseDrafts] = useState<
		ParaphrasePairDraft[]
	>(() => makeParaphraseDrafts(initialParaphrasePairs));

	const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);
	const [imageDragging, setImageDragging] = useState(false);
	const imageDragDepth = useRef(0);
	const imageInputRef = useRef<HTMLInputElement>(null);

	const [playingAudio, setPlayingAudio] = useState(false);
	const [loadingAudio, setLoadingAudio] = useState(false);
	const mountedRef = useRef(true);
	const audioElementRef = useRef<HTMLAudioElement | null>(null);
	const audioObjectUrlRef = useRef<string | null>(null);
	const audioAbortRef = useRef<AbortController | null>(null);
	const releaseAudioClaimRef = useRef<(() => void) | null>(null);

	if (
		row.entryType !== prevRow.entryType ||
		row.word !== prevRow.word ||
		row.ipa !== prevRow.ipa ||
		row.pos !== prevRow.pos ||
		row.translation !== prevRow.translation ||
		row.example !== prevRow.example ||
		!synonymsEqual(row.synonyms ?? [], prevRow.synonyms ?? []) ||
		!paraphrasePairsEqual(
			row.paraphrasePairs ?? [],
			prevRow.paraphrasePairs ?? [],
		)
	) {
		setPrevRow(row);
		setEntryType(row.entryType ?? "word");
		setWord(row.word);
		setIpa(row.ipa ?? "");
		setPos(row.pos ?? "");
		setTranslation(row.translation);
		setExample(row.example ?? "");
		setSynonyms(row.synonyms ?? []);
		setSynonymDraft("");
		setParaphraseDrafts(makeParaphraseDrafts(row.paraphrasePairs ?? []));
	}

	const isDraft = row.id.startsWith("draft-");
	const hasAudio = Boolean(row.audioKey || row.audioUrl);
	const hasImage = Boolean(row.imageKey || row.imageUrl);
	const rowBusy =
		saving || generatingImage || generatingAudio || bulkGenerating;
	const imageDisabled = isDraft || rowBusy || !onUploadImage;
	const generateDisabled = isDraft || rowBusy || !onGenerateImage;
	const generateAudioDisabled =
		isDraft || rowBusy || !onGenerateAudio || !isEnglishDeck;
	const generateAudioTitle = isDraft
		? "Lưu từ trước khi tạo audio AI"
		: !isEnglishDeck
			? "Giọng đọc Michael hiện chỉ hỗ trợ bộ từ tiếng Anh"
			: hasAudio
				? "Tạo lại phát âm giọng Michael (thay thế audio hiện tại)"
				: "Tạo phát âm giọng Michael (VieNeu Cloud TTS)";

	// Tải thumbnail xem trước ảnh khi row có imageKey hoặc imageUrl (gắn ?v= để tận dụng HTTP cache có phiên bản).
	// biome-ignore lint/correctness/useExhaustiveDependencies: reload preview image when server imageKey/imageUrl changes
	useEffect(() => {
		if (isDraft || !hasImage) {
			setPreviewImageUrl(null);
			return;
		}
		const controller = new AbortController();
		let createdUrl: string | null = null;
		const imageVersion = row.imageKey?.trim() || row.imageUrl?.trim() || "";
		const imageEndpoint = imageVersion
			? `${getApiBaseUrl()}/api/kernel/vocab/words/${encodeURIComponent(row.id)}/image?v=${encodeURIComponent(imageVersion)}`
			: `${getApiBaseUrl()}/api/kernel/vocab/words/${encodeURIComponent(row.id)}/image`;
		fetch(imageEndpoint, {
			credentials: "include",
			...(imageVersion ? {} : { cache: "no-store" as const }),
			headers: { Accept: "image/*" },
			signal: controller.signal,
		})
			.then(async (res) => {
				if (!res.ok) throw new Error(`HTTP ${res.status}`);
				const blob = await res.blob();
				if (controller.signal.aborted) return;
				createdUrl = URL.createObjectURL(blob);
				setPreviewImageUrl(createdUrl);
			})
			.catch(() => {
				if (!controller.signal.aborted) {
					setPreviewImageUrl(null);
				}
			});
		return () => {
			controller.abort();
			if (createdUrl) {
				URL.revokeObjectURL(createdUrl);
			}
		};
	}, [hasImage, isDraft, row.id, row.imageKey, row.imageUrl]);

	// Dọn audio playback + blob URL khi unmount hoặc khi audioKey/audioUrl đổi.
	const stopAudioPreview = useCallback(() => {
		const release = releaseAudioClaimRef.current;
		releaseAudioClaimRef.current = null;
		release?.();
		audioAbortRef.current?.abort();
		audioAbortRef.current = null;
		if (audioElementRef.current) {
			audioElementRef.current.onended = null;
			audioElementRef.current.onerror = null;
			audioElementRef.current.pause();
			audioElementRef.current = null;
		}
		if (audioObjectUrlRef.current) {
			URL.revokeObjectURL(audioObjectUrlRef.current);
			audioObjectUrlRef.current = null;
		}
		if (mountedRef.current) {
			setLoadingAudio(false);
			setPlayingAudio(false);
		}
	}, []);

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
			stopAudioPreview();
		};
	}, [stopAudioPreview]);

	// biome-ignore lint/correctness/useExhaustiveDependencies: reset cached blob audio when server audio changes or unmounts
	useEffect(() => {
		return () => {
			stopAudioPreview();
		};
	}, [row.audioKey, row.audioUrl, row.id, stopAudioPreview]);

	const handleTogglePreviewAudio = async () => {
		if (playingAudio || loadingAudio) {
			stopAudioPreview();
			return;
		}
		// Đăng ký độc quyền trước khi fetch để bấm dòng khác lập tức huỷ request dòng này.
		const release = claimAudioPlayback({
			stop: () => {
				stopAudioPreview();
			},
		});
		releaseAudioClaimRef.current = release;
		const controller = new AbortController();
		audioAbortRef.current = controller;
		setLoadingAudio(true);
		try {
			const res = await fetch(
				`${getApiBaseUrl()}/api/kernel/vocab/words/${encodeURIComponent(row.id)}/audio`,
				{
					credentials: "include",
					cache: "no-store",
					headers: { Accept: "audio/*" },
					signal: controller.signal,
				},
			);
			if (!res.ok) {
				if (releaseAudioClaimRef.current === release) {
					releaseAudioClaimRef.current = null;
				}
				release();
				if (!controller.signal.aborted && mountedRef.current) {
					toast.error("Không phát được file âm thanh.");
				}
				return;
			}
			const blob = await res.blob();
			if (
				controller.signal.aborted ||
				!mountedRef.current ||
				releaseAudioClaimRef.current !== release
			) {
				return;
			}
			const objectUrl = URL.createObjectURL(blob);
			if (
				controller.signal.aborted ||
				!mountedRef.current ||
				releaseAudioClaimRef.current !== release
			) {
				URL.revokeObjectURL(objectUrl);
				return;
			}
			audioObjectUrlRef.current = objectUrl;
			const audio = new Audio(objectUrl);
			audio.preload = "auto";
			audioElementRef.current = audio;
			const onAudioDone = () => {
				if (audioElementRef.current === audio) {
					stopAudioPreview();
				}
			};
			audio.addEventListener("ended", onAudioDone);
			audio.addEventListener("error", onAudioDone);
			setLoadingAudio(false);
			setPlayingAudio(true);
			await audio.play();
		} catch {
			if (
				controller.signal.aborted ||
				!mountedRef.current ||
				releaseAudioClaimRef.current !== release
			) {
				return;
			}
			stopAudioPreview();
			toast.error("Không phát được file âm thanh.");
		} finally {
			if (audioAbortRef.current === controller) {
				audioAbortRef.current = null;
				if (mountedRef.current) {
					setLoadingAudio(false);
				}
			}
		}
	};

	const handlePickedImageFiles = (files: ArrayLike<File>) => {
		const validated = validateVocabImageFiles(files);
		if (validated.ok) {
			if (onUploadImage) {
				void onUploadImage(row.id, validated.file);
			}
			return;
		}
		const msg = vocabImageRejectMessage(validated.reason);
		if (msg) toast.error(msg);
	};

	const handleImageDrop = (event: DragEvent<HTMLDivElement>) => {
		event.preventDefault();
		imageDragDepth.current = 0;
		setImageDragging(false);
		if (imageDisabled) return;
		handlePickedImageFiles(event.dataTransfer.files);
	};

	const handleImageKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		if (event.key === "Enter" || event.key === " ") {
			event.preventDefault();
			if (!imageDisabled) imageInputRef.current?.click();
		}
	};

	const commitSynonymDraft = (overrideText?: string): string[] => {
		const raw = overrideText ?? synonymDraft;
		if (raw.trim().length === 0) return synonyms;
		const merged = mergeSynonymDraft(synonyms, raw);
		if (merged.error) {
			toast.error(merged.error);
		}
		setSynonyms(merged.next);
		setSynonymDraft("");
		return merged.next;
	};

	const handleRemoveSynonym = (target: string) => {
		setSynonyms((prev) => prev.filter((item) => item !== target));
	};

	const handleAddParaphraseDraft = () => {
		if (paraphraseDrafts.length >= VOCAB_PARAPHRASE_PAIRS_MAX_COUNT) return;
		paraphraseKeySeqRef.current += 1;
		setParaphraseDrafts((prev) => [
			...prev,
			{
				key: `pp-${paraphraseKeySeqRef.current}`,
				source: "",
				target: "",
				note: "",
			},
		]);
	};

	const handleUpdateParaphraseDraft = (
		key: string,
		field: "source" | "target" | "note",
		value: string,
	) => {
		setParaphraseDrafts((prev) =>
			prev.map((item) =>
				item.key === key ? { ...item, [field]: value } : item,
			),
		);
	};

	const handleRemoveParaphraseDraft = (key: string) => {
		setParaphraseDrafts((prev) => prev.filter((item) => item.key !== key));
	};

	const evaluatedParaphrases =
		extractParaphrasePairsFromDrafts(paraphraseDrafts);
	const paraphraseChanged =
		!paraphrasePairsEqual(evaluatedParaphrases.pairs, initialParaphrasePairs) ||
		evaluatedParaphrases.firstError !== null;

	const dirty =
		entryType !== initialEntryType ||
		word !== row.word ||
		ipa !== (row.ipa ?? "") ||
		pos !== (row.pos ?? "") ||
		translation !== row.translation ||
		example !== (row.example ?? "") ||
		!synonymsEqual(synonyms, initialSynonyms) ||
		synonymDraft.trim().length > 0 ||
		paraphraseChanged;

	return (
		<div
			data-testid={`vocab-word-row-${row.id}`}
			className="space-y-3 rounded-md border border-border bg-card p-3"
		>
			<div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
				<div className="sm:col-span-3">
					<label
						htmlFor={`vocab-type-${row.id}`}
						className="block font-medium text-muted-foreground text-xs"
					>
						Loại
					</label>
					<Select
						id={`vocab-type-${row.id}`}
						data-testid={`vocab-type-${row.id}`}
						value={entryType}
						onChange={(e) => setEntryType(e.target.value as VocabEntryType)}
						className="mt-1"
					>
						<option value="word">Từ đơn (Word)</option>
						<option value="chunk">Cụm từ (Chunk)</option>
					</Select>
				</div>
				<div className="sm:col-span-5">
					<label
						htmlFor={`vocab-word-${row.id}`}
						className="block font-medium text-muted-foreground text-xs"
					>
						Từ vựng
					</label>
					<Input
						id={`vocab-word-${row.id}`}
						maxLength={200}
						value={word}
						onChange={(e) => setWord(e.target.value)}
						placeholder="resilient"
						className="mt-1"
					/>
				</div>
				<div className="sm:col-span-4">
					<label
						htmlFor={`vocab-ipa-${row.id}`}
						className="block font-medium text-muted-foreground text-xs"
					>
						IPA
					</label>
					<Input
						id={`vocab-ipa-${row.id}`}
						maxLength={200}
						value={ipa}
						onChange={(e) => setIpa(e.target.value)}
						placeholder="/rɪˈzɪl.i.ənt/"
						className="mt-1 font-mono"
					/>
				</div>
			</div>

			<div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
				<div className="sm:col-span-3">
					<label
						htmlFor={`vocab-pos-${row.id}`}
						className="block font-medium text-muted-foreground text-xs"
					>
						Từ loại
					</label>
					<Input
						id={`vocab-pos-${row.id}`}
						data-testid={`vocab-pos-${row.id}`}
						maxLength={100}
						value={pos}
						onChange={(e) => setPos(e.target.value)}
						placeholder="n., v., phr. v."
						className="mt-1"
					/>
				</div>
				<div className="sm:col-span-4">
					<label
						htmlFor={`vocab-translation-${row.id}`}
						className="block font-medium text-muted-foreground text-xs"
					>
						Nghĩa tiếng Việt
					</label>
					<Input
						id={`vocab-translation-${row.id}`}
						maxLength={500}
						value={translation}
						onChange={(e) => setTranslation(e.target.value)}
						placeholder="kiên cường"
						className="mt-1"
					/>
				</div>
				<div className="sm:col-span-5">
					<label
						htmlFor={`vocab-example-${row.id}`}
						className="block font-medium text-muted-foreground text-xs"
					>
						Ví dụ
					</label>
					<Input
						id={`vocab-example-${row.id}`}
						data-testid={`vocab-example-${row.id}`}
						maxLength={1000}
						value={example}
						onChange={(e) => setExample(e.target.value)}
						placeholder="Can I introduce my friend Nam?"
						className="mt-1"
					/>
				</div>
			</div>

			<div className="space-y-1.5">
				<label
					htmlFor={`vocab-synonyms-${row.id}`}
					className="block font-medium text-muted-foreground text-xs"
				>
					Từ đồng nghĩa ({synonyms.length}/{VOCAB_SYNONYMS_MAX_COUNT})
				</label>
				{synonyms.length > 0 ? (
					<div
						data-testid={`vocab-synonyms-chips-${row.id}`}
						className="flex flex-wrap gap-1.5"
					>
						{synonyms.map((syn) => (
							<Badge
								key={syn}
								variant="secondary"
								className="gap-1 pr-1 font-normal"
							>
								<span>{syn}</span>
								<button
									type="button"
									aria-label={`Xoá từ đồng nghĩa ${syn}`}
									data-testid={`vocab-remove-synonym-${row.id}-${syn}`}
									onClick={() => handleRemoveSynonym(syn)}
									className="rounded-sm p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
								>
									<XIcon className="size-3" aria-hidden="true" />
								</button>
							</Badge>
						))}
					</div>
				) : null}
				<Input
					id={`vocab-synonyms-${row.id}`}
					data-testid={`vocab-synonyms-${row.id}`}
					maxLength={VOCAB_SYNONYM_MAX_LENGTH * 3}
					value={synonymDraft}
					onChange={(e) => {
						const val = e.target.value;
						if (val.includes(",") || val.includes(";")) {
							commitSynonymDraft(val);
						} else {
							setSynonymDraft(val);
						}
					}}
					onKeyDown={(e) => {
						if (e.key === "Enter") {
							e.preventDefault();
							commitSynonymDraft();
						}
					}}
					onBlur={() => {
						commitSynonymDraft();
					}}
					placeholder="Nhập từ đồng nghĩa, nhấn Enter hoặc dấu phẩy (VD: tough, adaptable)"
					className="mt-1"
				/>
			</div>

			<div
				data-testid={`vocab-paraphrase-section-${row.id}`}
				className="space-y-2 border-border border-t pt-3"
			>
				<div className="flex flex-wrap items-center justify-between gap-2">
					<span className="font-medium text-muted-foreground text-xs">
						Cặp paraphrase IELTS ({paraphraseDrafts.length}/
						{VOCAB_PARAPHRASE_PAIRS_MAX_COUNT})
					</span>
					<Button
						type="button"
						size="sm"
						variant="outline"
						data-testid={`vocab-add-paraphrase-${row.id}`}
						disabled={
							rowBusy ||
							paraphraseDrafts.length >= VOCAB_PARAPHRASE_PAIRS_MAX_COUNT
						}
						onClick={handleAddParaphraseDraft}
					>
						<PlusIcon className="size-3" aria-hidden="true" />
						Thêm cặp
					</Button>
				</div>
				{paraphraseDrafts.length > 0 ? (
					<div className="space-y-2">
						{paraphraseDrafts.map((pair, idx) => {
							const rowError = evaluatedParaphrases.errorsByKey[pair.key];
							return (
								<div
									key={pair.key}
									data-testid={`vocab-paraphrase-row-${row.id}-${idx}`}
									className="space-y-1 rounded-md border border-border bg-muted/30 p-2"
								>
									<div className="grid grid-cols-1 items-center gap-2 sm:grid-cols-12">
										<div className="sm:col-span-4">
											<Input
												aria-label={`Vế nguồn cặp paraphrase ${idx + 1}`}
												data-testid={`vocab-paraphrase-source-${row.id}-${idx}`}
												maxLength={VOCAB_PARAPHRASE_SIDE_MAX_LENGTH}
												value={pair.source}
												onChange={(e) =>
													handleUpdateParaphraseDraft(
														pair.key,
														"source",
														e.target.value,
													)
												}
												placeholder="Vế nguồn (VD: increase sharply)"
											/>
										</div>
										<div className="hidden text-center font-medium text-muted-foreground text-xs sm:col-span-1 sm:block">
											<span aria-hidden="true">⇄</span>
										</div>
										<div className="sm:col-span-4">
											<Input
												aria-label={`Vế đích cặp paraphrase ${idx + 1}`}
												data-testid={`vocab-paraphrase-target-${row.id}-${idx}`}
												maxLength={VOCAB_PARAPHRASE_SIDE_MAX_LENGTH}
												value={pair.target}
												onChange={(e) =>
													handleUpdateParaphraseDraft(
														pair.key,
														"target",
														e.target.value,
													)
												}
												placeholder="Vế đích (VD: surge)"
											/>
										</div>
										<div className="flex items-center gap-1 sm:col-span-3">
											<Input
												aria-label={`Ghi chú cặp paraphrase ${idx + 1}`}
												data-testid={`vocab-paraphrase-note-${row.id}-${idx}`}
												maxLength={VOCAB_PARAPHRASE_NOTE_MAX_LENGTH}
												value={pair.note}
												onChange={(e) =>
													handleUpdateParaphraseDraft(
														pair.key,
														"note",
														e.target.value,
													)
												}
												placeholder="Ghi chú (VD: Task 1)"
											/>
											<Button
												type="button"
												size="icon-sm"
												variant="ghost"
												aria-label={`Xoá cặp paraphrase ${idx + 1}`}
												data-testid={`vocab-remove-paraphrase-${row.id}-${idx}`}
												disabled={rowBusy}
												onClick={() => handleRemoveParaphraseDraft(pair.key)}
											>
												<XIcon className="size-3.5" aria-hidden="true" />
											</Button>
										</div>
									</div>
									{rowError ? (
										<p
											role="alert"
											data-testid={`vocab-paraphrase-error-${row.id}-${idx}`}
											className="text-destructive text-xs"
										>
											{rowError}
										</p>
									) : null}
								</div>
							);
						})}
					</div>
				) : null}
			</div>

			<div className="grid grid-cols-1 gap-3 border-border border-t pt-3 sm:grid-cols-2">
				<div className="flex flex-col gap-1.5">
					<div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
						<div className="flex items-center gap-1.5">
							<span className="font-medium text-muted-foreground text-xs">
								Âm thanh
							</span>
							{hasAudio ? (
								<span className="font-medium text-primary text-xs">
									Đã có audio
								</span>
							) : null}
						</div>
						<div className="flex flex-wrap items-center gap-1.5">
							{onGenerateAudio ? (
								<Button
									type="button"
									size="sm"
									variant="outline"
									data-testid={`vocab-generate-audio-${row.id}`}
									disabled={generateAudioDisabled}
									aria-busy={generatingAudio || undefined}
									title={generateAudioTitle}
									onClick={() => {
										if (playingAudio || loadingAudio) {
											stopAudioPreview();
										}
										void onGenerateAudio(row.id, { force: hasAudio });
									}}
								>
									{generatingAudio ? (
										<>
											<Loader2Icon
												className="size-3 animate-spin"
												aria-hidden="true"
											/>
											Đang tạo...
										</>
									) : (
										<>
											<SparklesIcon className="size-3" aria-hidden="true" />
											{hasAudio ? "Tạo lại audio" : "Tạo audio AI"}
										</>
									)}
								</Button>
							) : null}
							{hasAudio ? (
								<>
									<Button
										type="button"
										size="sm"
										variant="outline"
										data-testid={`vocab-preview-audio-${row.id}`}
										disabled={rowBusy}
										aria-pressed={playingAudio}
										aria-busy={loadingAudio || undefined}
										onClick={() => void handleTogglePreviewAudio()}
										className="aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground aria-pressed:hover:bg-primary/90 dark:aria-pressed:border-primary dark:aria-pressed:bg-primary dark:aria-pressed:text-primary-foreground dark:aria-pressed:hover:bg-primary/90"
									>
										{loadingAudio ? (
											<>
												<Loader2Icon
													className="size-3 animate-spin"
													aria-hidden="true"
												/>
												Đang tải...
											</>
										) : playingAudio ? (
											<>
												<SquareIcon className="size-3" aria-hidden="true" />
												Dừng
											</>
										) : (
											<>
												<Volume2Icon className="size-3" aria-hidden="true" />
												Nghe thử
											</>
										)}
									</Button>
									{onDeleteAudio ? (
										<Button
											type="button"
											size="icon-sm"
											variant="ghost"
											aria-label="Xoá audio"
											data-testid={`vocab-delete-audio-${row.id}`}
											disabled={rowBusy}
											onClick={() => void onDeleteAudio(row.id)}
										>
											<Trash2Icon className="size-3.5" aria-hidden="true" />
										</Button>
									) : null}
								</>
							) : null}
						</div>
					</div>
					<MediaDropzone
						accept={VOCAB_AUDIO_ACCEPT}
						maxBytes={QUIZ_MEDIA_MAX_BYTES}
						variant="compact"
						disabled={isDraft || rowBusy}
						hint={
							isDraft
								? "Lưu từ trước khi tải audio"
								: "MP3/M4A/WAV · tối đa 50 MB"
						}
						onFile={(file) => void onUploadAudio(row.id, file)}
						onReject={(reason) => {
							const message = vocabAudioRejectMessage(reason);
							if (message) toast.error(message);
						}}
					/>
				</div>

				<div className="flex flex-col gap-1.5">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<span className="font-medium text-muted-foreground text-xs">
							Hình ảnh minh họa
						</span>
						<div className="flex flex-wrap items-center gap-1.5">
							{onGenerateImage ? (
								<Button
									type="button"
									size="sm"
									variant="outline"
									data-testid={`vocab-generate-image-${row.id}`}
									disabled={generateDisabled}
									title={isDraft ? "Lưu từ trước khi tạo ảnh AI" : undefined}
									onClick={() =>
										void onGenerateImage(row.id, { force: hasImage })
									}
								>
									{generatingImage ? (
										<>
											<Loader2Icon
												className="size-3 animate-spin"
												aria-hidden="true"
											/>
											Đang tạo...
										</>
									) : (
										<>
											<SparklesIcon className="size-3" aria-hidden="true" />
											{hasImage ? "Tạo lại AI" : "Tạo ảnh AI"}
										</>
									)}
								</Button>
							) : null}
							{hasImage ? (
								<>
									<span className="font-medium text-primary text-xs">
										Đã có ảnh
									</span>
									{onDeleteImage ? (
										<Button
											type="button"
											size="icon-sm"
											variant="ghost"
											aria-label="Xoá ảnh minh họa"
											data-testid={`vocab-delete-image-${row.id}`}
											disabled={rowBusy}
											onClick={() => void onDeleteImage(row.id)}
										>
											<Trash2Icon className="size-3.5" aria-hidden="true" />
										</Button>
									) : null}
								</>
							) : null}
						</div>
					</div>
					<div className="flex items-start gap-2.5">
						{previewImageUrl ? (
							<img
								src={previewImageUrl}
								alt={row.word || "Ảnh minh họa"}
								data-testid={`vocab-image-preview-${row.id}`}
								className="size-16 shrink-0 rounded-md border border-border bg-muted object-cover"
							/>
						) : null}
						{/* biome-ignore lint/a11y/useSemanticElements: dropzone chứa nút chọn ảnh và nhận kéo-thả */}
						<div
							role="button"
							tabIndex={imageDisabled ? -1 : 0}
							aria-disabled={imageDisabled || undefined}
							aria-label="Tải ảnh minh họa (PNG, JPG, WEBP)"
							data-testid={`vocab-image-dropzone-${row.id}`}
							onClick={() => {
								if (!imageDisabled) imageInputRef.current?.click();
							}}
							onKeyDown={handleImageKeyDown}
							onDragEnter={(e) => {
								e.preventDefault();
								if (imageDisabled) return;
								imageDragDepth.current += 1;
								setImageDragging(true);
							}}
							onDragOver={(e) => e.preventDefault()}
							onDragLeave={() => {
								imageDragDepth.current = Math.max(
									0,
									imageDragDepth.current - 1,
								);
								if (imageDragDepth.current === 0) setImageDragging(false);
							}}
							onDrop={handleImageDrop}
							className={`flex min-w-0 flex-1 flex-col items-center justify-center gap-1.5 rounded-[var(--radius-lg)] border-2 border-dashed px-4 py-5 text-center transition-colors focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none ${
								imageDragging
									? "border-primary border-solid bg-primary/5"
									: "border-border bg-muted hover:border-primary/60"
							} ${
								imageDisabled
									? "cursor-not-allowed opacity-60"
									: "cursor-pointer"
							}`}
						>
							<ImagePlusIcon
								aria-hidden="true"
								className="size-5 text-muted-foreground"
							/>
							<p className="text-foreground text-xs">
								{imageDragging ? "Thả ảnh vào đây" : "Chọn hoặc kéo thả ảnh"}
							</p>
							<p className="text-[11px] text-muted-foreground">
								{isDraft
									? "Lưu từ trước khi tải ảnh"
									: "PNG/JPG/WEBP · tối đa 5 MB"}
							</p>
							<input
								ref={imageInputRef}
								type="file"
								accept={VOCAB_IMAGE_ACCEPT}
								disabled={imageDisabled}
								hidden
								tabIndex={-1}
								data-testid={`vocab-image-input-${row.id}`}
								onClick={(e) => e.stopPropagation()}
								onChange={(e) => {
									const files = e.target.files;
									if (files && files.length > 0) {
										handlePickedImageFiles(files);
									}
									e.target.value = "";
								}}
							/>
						</div>
					</div>
				</div>
			</div>

			<div className="flex justify-end gap-2">
				<Button
					size="sm"
					data-testid={`vocab-save-word-${row.id}`}
					disabled={
						!dirty ||
						rowBusy ||
						word.trim().length === 0 ||
						evaluatedParaphrases.firstError !== null
					}
					onClick={() => {
						if (evaluatedParaphrases.firstError) {
							toast.error(evaluatedParaphrases.firstError);
							return;
						}
						const finalSynonyms = commitSynonymDraft();
						void onSave({
							...row,
							entryType,
							word,
							ipa: ipa.trim() ? ipa.trim() : null,
							pos: pos.trim() ? pos.trim() : null,
							translation,
							example: example.trim() ? example.trim() : null,
							synonyms: finalSynonyms,
							paraphrasePairs: evaluatedParaphrases.pairs,
						});
					}}
				>
					{saving ? "Đang lưu..." : isDraft ? "Thêm" : "Lưu"}
				</Button>
				<Button
					size="sm"
					variant="ghost"
					data-testid={`vocab-remove-word-${row.id}`}
					disabled={rowBusy}
					onClick={() => void onRemove(row.id)}
				>
					Xoá
				</Button>
			</div>
		</div>
	);
}
