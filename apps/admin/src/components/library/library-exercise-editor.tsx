import { useQueryClient } from "@tanstack/react-query";
import {
	ASSIGNMENT_BANDS,
	ASSIGNMENT_STANDARD_PART_TYPES,
	type AssignmentQuestion,
	isReadingExerciseIllustrationEligible,
	LIBRARY_EXERCISE_SKILLS,
	LIBRARY_OPTION_BANK_MAX,
	type LibraryExerciseSkill,
	type LibraryExerciseView,
	type LibraryQuestionGroup,
	libraryExerciseAllowedTypes,
	libraryExerciseCreateSchema,
	libraryExerciseUpdateSchema,
	quizTypeDisplay,
	STUDY_PACK_LEVELS,
} from "@teacher-os/api/contracts";
import {
	CLASSIFY_COLUMN_MAX,
	hasLeadingEmptyClassifyTitle,
	isClassifyType,
} from "@teacher-os/api/lib/classify";
import {
	hasShadowingVideo,
	parseYoutubeId,
} from "@teacher-os/api/lib/shadowing";
import { isEmptyRichText } from "@teacher-os/api/rich-text";
import {
	emptyItem,
	type QuestionItem,
} from "@teacher-os/ui/components/assignments/editor/assignment-presets";
import { QuestionKeyEditor } from "@teacher-os/ui/components/assignments/editor/question-key-editor";
import { Button } from "@teacher-os/ui/components/web-kit/button";
import { Field, Input, Select } from "@teacher-os/ui/components/web-kit/field";
import { RichTextEditor } from "@teacher-os/ui/components/web-kit/rich-text-editor";
import { Loader2, Save } from "lucide-react";
import {
	type FormEvent,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
} from "react";
import { toast } from "sonner";
import { isHttpError, reauth } from "@/lib/query-client";
import {
	ADMIN_LIBRARY_EXERCISES_QUERY_KEY,
	adminLibraryExerciseDetailQueryKey,
	createAdminLibraryExercise,
	updateAdminLibraryExercise,
	uploadAdminLibraryExerciseAudio,
} from "@/lib/repos/library";
import { ExerciseAudioPanel } from "./exercise-audio-panel";
import { ExerciseReadingImagePanel } from "./exercise-reading-image-panel";
import { libraryErrorMessage } from "./library-error";
import {
	findShadowingMediaProblem,
	normalizeShadowingQuestions,
	ShadowingQuestionsEditor,
} from "./shadowing-questions-editor";

const SKILL_LABELS: Record<LibraryExerciseSkill, string> = {
	reading: "Reading",
	listening: "Listening",
	grammar: "Grammar",
	vocabulary: "Vocabulary",
};

const PART_LABELS: Record<string, string> = {
	p1: "Passage 1 (p1)",
	p2: "Passage 2 (p2)",
	p3: "Passage 3 (p3)",
	s1: "Section 1 (s1)",
	s2: "Section 2 (s2)",
	s3: "Section 3 (s3)",
	s4: "Section 4 (s4)",
	g1: "Grammar (g1)",
	v1: "Vocabulary (v1)",
};

export interface ExerciseEditorDraft {
	title: string;
	skill: LibraryExerciseSkill;
	part: string;
	type: string;
	band: string;
	level: string;
	status: "draft" | "ready";
	intro: string;
	passage: string;
	transcript: string;
	audioUrl: string;
	/** Link YouTube như admin gõ; lúc lưu mới rút ra mã video. */
	youtubeLink: string;
	imageUrl: string;
	note: string;
	questions: QuestionItem[];
	optionBank: string[];
	groups: LibraryQuestionGroup[];
	sourceUrl: string | null;
	sourceChecksum: string | null;
	contentVersion: number;
}

function draftFromExercise(ex: LibraryExerciseView): ExerciseEditorDraft {
	return {
		title: ex.title,
		skill: ex.skill,
		part: ex.part,
		type: ex.type,
		band: ex.band,
		level: ex.level,
		status: ex.status,
		intro: ex.intro,
		passage: ex.passage,
		transcript: ex.transcript,
		audioUrl: ex.audioUrl,
		youtubeLink: ex.youtubeId ? `https://youtu.be/${ex.youtubeId}` : "",
		imageUrl: ex.imageUrl,
		note: ex.note,
		questions:
			ex.questions.length > 0
				? ex.questions.map((q) => ({ ...q }))
				: [emptyItem(ex.type)],
		optionBank: [...ex.optionBank],
		groups: (ex.groups ?? []).map((g) => ({
			...g,
			optionBank: [...g.optionBank],
		})),
		sourceUrl: ex.sourceUrl ?? null,
		sourceChecksum: ex.sourceChecksum ?? null,
		contentVersion: ex.contentVersion ?? 1,
	};
}

function defaultDraft(skill: LibraryExerciseSkill): ExerciseEditorDraft {
	const parts = ASSIGNMENT_STANDARD_PART_TYPES[skill].parts;
	const firstPart = parts[0] ?? "p1";
	const allowed = libraryExerciseAllowedTypes(skill);
	const firstType = allowed[0] ?? "mcq";
	return {
		title: "",
		skill,
		part: firstPart,
		type: firstType,
		band: ASSIGNMENT_BANDS[0] ?? "6.0",
		level: STUDY_PACK_LEVELS[0] ?? "IELTS Foundation",
		status: "ready",
		intro: "",
		passage: "",
		transcript: "",
		audioUrl: "",
		youtubeLink: "",
		imageUrl: "",
		note: "",
		questions: [emptyItem(firstType)],
		optionBank: [],
		groups: [],
		sourceUrl: null,
		sourceChecksum: null,
		contentVersion: 1,
	};
}

function cleanQuestionsForSubmit(
	draft: ExerciseEditorDraft,
): AssignmentQuestion[] {
	if (draft.skill === "listening" && draft.type === "shadowing") {
		return normalizeShadowingQuestions(draft.questions).map((q) => {
			const trimmedTrans = q.translation?.trim() ?? "";
			return {
				stem: q.stem.trim(),
				opts: null,
				answer: "PASS",
				alts: "",
				type: "shadowing",
				pin: null,
				...(trimmedTrans.length > 0 ? { translation: trimmedTrans } : {}),
				...(q.startMs !== undefined ? { startMs: q.startMs } : {}),
				...(q.endMs !== undefined ? { endMs: q.endMs } : {}),
			};
		});
	}
	return draft.questions.map((q) => {
		const explanation =
			typeof q.explanation === "string" && !isEmptyRichText(q.explanation)
				? q.explanation
				: undefined;
		const answerSet =
			typeof q.answerSet === "string" && q.answerSet.trim().length > 0
				? q.answerSet.trim()
				: undefined;
		return {
			stem: q.stem,
			opts: q.opts ?? null,
			answer: q.answer,
			alts: q.alts ?? "",
			type: q.type === "shadowing" ? null : (q.type ?? null),
			pin: q.pin ?? null,
			...(explanation !== undefined ? { explanation } : {}),
			...(answerSet !== undefined ? { answerSet } : {}),
		};
	});
}

function snapshotDraft(draft: ExerciseEditorDraft): string {
	return JSON.stringify(draft);
}

export function LibraryExerciseEditor({
	mode,
	exerciseId,
	initialExercise = null,
	skillLocked = false,
	defaultSkill = "reading",
	onSaved,
	onDirtyChange,
	onCancel,
}: {
	mode: "create" | "edit";
	exerciseId?: string;
	initialExercise?: LibraryExerciseView | null;
	skillLocked?: boolean;
	defaultSkill?: LibraryExerciseSkill;
	onSaved?: (res: {
		exercise: LibraryExerciseView;
		propagatedCount?: number;
	}) => void;
	onDirtyChange?: (dirty: boolean) => void;
	onCancel?: () => void;
}) {
	const uid = useId();
	const queryClient = useQueryClient();

	// Khi tạo mới Listening kèm file R2 (3 bước), nếu Bước 2 hoặc Bước 3 lỗi,
	// editor tự chuyển sang chế độ `edit` của bản ghi vừa tạo để lần Lưu tiếp theo
	// gọi `PUT /exercises/:id` — tuyệt đối không POST tạo bản nháp trùng.
	const [activeMode, setActiveMode] = useState<"create" | "edit">(mode);
	const [activeExerciseId, setActiveExerciseId] = useState<string | undefined>(
		exerciseId ?? initialExercise?.id,
	);
	const [syncedExercise, setSyncedExercise] =
		useState<LibraryExerciseView | null>(initialExercise);

	const [draft, setDraft] = useState<ExerciseEditorDraft>(() =>
		initialExercise
			? draftFromExercise(initialExercise)
			: defaultDraft(defaultSkill),
	);
	const [baselineSnapshot, setBaselineSnapshot] = useState<string>(() =>
		snapshotDraft(
			initialExercise
				? draftFromExercise(initialExercise)
				: defaultDraft(defaultSkill),
		),
	);

	const [pendingAudioFile, setPendingAudioFile] = useState<File | null>(null);
	const [audioCacheBust, setAudioCacheBust] = useState<string>(
		initialExercise?.updatedAt ?? "",
	);
	const [openRow, setOpenRow] = useState<number | null>(0);
	const [showErrors, setShowErrors] = useState(false);
	const [saving, setSaving] = useState(false);
	const [submitError, setSubmitError] = useState<string | null>(null);

	const isDirty = useMemo(
		() =>
			snapshotDraft(draft) !== baselineSnapshot || pendingAudioFile !== null,
		[draft, baselineSnapshot, pendingAudioFile],
	);
	const isDirtyRef = useRef(isDirty);
	isDirtyRef.current = isDirty;
	const syncedExerciseRef = useRef(syncedExercise);
	syncedExerciseRef.current = syncedExercise;

	// Chỉ reset draft khi đổi bài mục tiêu, vừa nhận initialExercise lần đầu,
	// hoặc refetch từ server khi form đang sạch (không đè mất nội dung đang gõ).
	const lastSyncedPropsRef = useRef<{
		mode: "create" | "edit";
		id: string | undefined;
		updatedAt: string | undefined;
	}>({
		mode,
		id: exerciseId ?? initialExercise?.id,
		updatedAt: initialExercise?.updatedAt,
	});
	useEffect(() => {
		const nextId = exerciseId ?? initialExercise?.id;
		const prev = lastSyncedPropsRef.current;
		const targetChanged = mode !== prev.mode || nextId !== prev.id;
		const arrivedInitial =
			!targetChanged && !syncedExerciseRef.current && initialExercise !== null;
		const cleanServerRefresh =
			!targetChanged &&
			!isDirtyRef.current &&
			initialExercise !== null &&
			initialExercise.updatedAt !== prev.updatedAt &&
			initialExercise.updatedAt !== syncedExerciseRef.current?.updatedAt;

		if (!targetChanged && !arrivedInitial && !cleanServerRefresh) {
			return;
		}

		setActiveMode(mode);
		setActiveExerciseId(nextId);
		setSyncedExercise(initialExercise);
		const nextDraft = initialExercise
			? draftFromExercise(initialExercise)
			: defaultDraft(defaultSkill);
		setDraft(nextDraft);
		setBaselineSnapshot(snapshotDraft(nextDraft));
		setPendingAudioFile(null);
		setAudioCacheBust(initialExercise?.updatedAt ?? "");
		setOpenRow(0);
		setShowErrors(false);
		setSubmitError(null);
		lastSyncedPropsRef.current = {
			mode,
			id: nextId,
			updatedAt: initialExercise?.updatedAt,
		};
	}, [mode, exerciseId, initialExercise, defaultSkill]);

	useEffect(() => {
		onDirtyChange?.(isDirty);
	}, [isDirty, onDirtyChange]);

	const allowedTypes = useMemo(
		() => libraryExerciseAllowedTypes(draft.skill),
		[draft.skill],
	);
	const allowedTypesForGrid = useMemo(
		() =>
			allowedTypes.filter(
				(typeId) =>
					typeId !== "mcq_many" &&
					typeId !== "shadowing" &&
					typeId !== "classify",
			),
		[allowedTypes],
	);
	const partOptions = ASSIGNMENT_STANDARD_PART_TYPES[draft.skill].parts;
	const levelOptions = useMemo(() => {
		const trimmed = draft.level.trim();
		if (
			trimmed.length === 0 ||
			(STUDY_PACK_LEVELS as readonly string[]).includes(trimmed)
		) {
			return STUDY_PACK_LEVELS;
		}
		return [trimmed, ...STUDY_PACK_LEVELS];
	}, [draft.level]);

	const isShadowing = draft.skill === "listening" && draft.type === "shadowing";

	const isIllustrationEligible = useMemo(
		() =>
			isReadingExerciseIllustrationEligible({
				skill: draft.skill,
				type: draft.type,
				questions: draft.questions,
				groups: draft.groups,
			}),
		[draft.skill, draft.type, draft.questions, draft.groups],
	);

	function patchDraft(patch: Partial<ExerciseEditorDraft>) {
		setDraft((prev) => ({ ...prev, ...patch }));
	}

	function handleSkillChange(nextSkill: LibraryExerciseSkill) {
		if (nextSkill === draft.skill) return;
		const parts = ASSIGNMENT_STANDARD_PART_TYPES[nextSkill].parts;
		const nextTypes = libraryExerciseAllowedTypes(nextSkill);
		const nextType = nextTypes[0] ?? "mcq";
		const cleanedQuestions = draft.questions.map(
			({ startMs: _startMs, endMs: _endMs, ...q }) => ({
				...q,
				type: null,
				...(q.answer === "PASS" ? { answer: "" } : {}),
			}),
		);
		setOpenRow(0);
		setPendingAudioFile(null);
		setDraft((prev) => ({
			...prev,
			skill: nextSkill,
			part: parts[0] ?? "p1",
			type: nextType,
			audioUrl: nextSkill === "listening" ? prev.audioUrl : "",
			youtubeLink: "",
			optionBank: [],
			groups: [],
			questions: cleanedQuestions,
		}));
	}

	function handleTypeChange(nextType: string) {
		if (nextType === draft.type) return;
		setOpenRow(0);
		if (draft.skill === "listening" && nextType === "shadowing") {
			setDraft((prev) => ({
				...prev,
				type: "shadowing",
				optionBank: [],
				questions: normalizeShadowingQuestions(prev.questions),
			}));
			return;
		}
		const prevType = draft.type;
		const crossingClassify =
			isClassifyType(prevType) !== isClassifyType(nextType);
		const nextTemplate = emptyItem(nextType);
		const isNextMcq =
			nextType === "mcq" ||
			nextType === "mcq1" ||
			nextType === "mcq3" ||
			nextType === "mcq_many";
		setDraft((prev) => ({
			...prev,
			type: nextType,
			youtubeLink: "",
			optionBank: crossingClassify ? [] : prev.optionBank,
			questions: prev.questions.map((q) => {
				// Chuyển từ shadowing sang dạng khác -> xoá type: "shadowing" trên từng câu.
				if (prevType === "shadowing" || q.type === "shadowing") {
					return {
						stem: q.stem,
						opts: nextTemplate.opts ? [...nextTemplate.opts] : null,
						answer: q.answer === "PASS" ? "" : q.answer,
						alts: q.alts ?? "",
						type: null,
						pin: null,
						...(q.explanation ? { explanation: q.explanation } : {}),
					};
				}
				// Chỉ chuẩn hoá các câu đang kế thừa `prevType` (không đụng câu trộn dạng).
				if (q.type !== null && q.type !== undefined && q.type !== prevType) {
					return q;
				}
				const opts = isNextMcq
					? q.opts && q.opts.length >= 2
						? [...q.opts]
						: nextTemplate.opts
							? [...nextTemplate.opts]
							: null
					: null;
				const keepAnswer =
					!crossingClassify &&
					((isNextMcq &&
						["mcq", "mcq1", "mcq3"].includes(prevType) &&
						nextType !== "mcq_many") ||
						(!isNextMcq &&
							prevType !== "mcq_many" &&
							prevType !== "tfng" &&
							prevType !== "ynng"));
				return {
					stem: q.stem,
					opts,
					answer: keepAnswer ? q.answer : "",
					alts: isNextMcq ? "" : (q.alts ?? ""),
					type: null,
					pin: q.pin ?? null,
					...(q.explanation ? { explanation: q.explanation } : {}),
					...(nextType === "mcq_many" && q.answerSet
						? { answerSet: q.answerSet }
						: {}),
				};
			}),
		}));
	}

	function normalizeOptionBankForSubmit(
		optionBank: readonly string[],
		typeId: string,
	): string[] {
		const isClassify = isClassifyType(typeId);
		return optionBank
			.map((item) =>
				isClassify && hasLeadingEmptyClassifyTitle(item) ? item : item.trim(),
			)
			.filter((item) => item.length > 0);
	}

	function buildPayload(
		statusOverride?: "draft" | "ready",
		audioUrlOverride?: string,
	) {
		const cleanedQuestions = cleanQuestionsForSubmit(draft);
		const cleanedBank = normalizeOptionBankForSubmit(
			draft.optionBank,
			draft.type,
		);
		const normalizedPassage = isEmptyRichText(draft.passage)
			? ""
			: draft.passage;
		const normalizedIntro = isEmptyRichText(draft.intro) ? "" : draft.intro;
		const normalizedTranscript = isEmptyRichText(draft.transcript)
			? ""
			: draft.transcript;
		const normalizedNote = isEmptyRichText(draft.note) ? "" : draft.note;

		const changedFromReading =
			activeMode === "edit" &&
			syncedExercise?.skill === "reading" &&
			draft.skill !== "reading" &&
			draft.type !== "diagram" &&
			draft.type !== "map";

		let imageUrlField: { imageUrl?: string } = {};
		if (activeMode === "edit" && isIllustrationEligible) {
			// Tuyệt đối không gửi `imageUrl` khi sửa bài Reading non-diagram để
			// bảo toàn ảnh minh hoạ #1241 (R2/AI/gói sẵn).
			imageUrlField = {};
		} else if (changedFromReading) {
			// Đổi từ reading sang grammar/vocabulary -> xoá imageUrl cũ.
			imageUrlField = { imageUrl: "" };
		} else if (draft.imageUrl.trim().length > 0 || activeMode === "edit") {
			imageUrlField = { imageUrl: draft.imageUrl.trim() };
		}

		return {
			skill: draft.skill,
			part: draft.part,
			type: draft.type,
			title: draft.title.trim(),
			band: draft.band,
			level: draft.level.trim(),
			intro: normalizedIntro,
			passage: normalizedPassage,
			transcript: normalizedTranscript,
			audioUrl:
				audioUrlOverride !== undefined
					? audioUrlOverride
					: draft.skill === "listening"
						? draft.audioUrl.trim()
						: "",
			// Luôn gửi, kể cả `null`: server coi thiếu trường này là tab bản cũ.
			youtubeId: isShadowing ? parseYoutubeId(draft.youtubeLink) : null,
			...imageUrlField,
			questions: cleanedQuestions,
			optionBank: draft.groups.length > 0 ? [] : cleanedBank,
			groups: draft.groups.map((group) => ({
				...group,
				optionBank: normalizeOptionBankForSubmit(group.optionBank, group.type),
			})),
			sourceUrl: draft.sourceUrl?.trim() || null,
			sourceChecksum: draft.sourceChecksum?.trim() || null,
			contentVersion: draft.contentVersion,
			note: normalizedNote,
			status: statusOverride ?? draft.status,
		};
	}

	function syncCaches(exercise: LibraryExerciseView) {
		queryClient.setQueryData<{ exercises: LibraryExerciseView[] }>(
			ADMIN_LIBRARY_EXERCISES_QUERY_KEY,
			(prev) => {
				if (!prev) return prev;
				const exists = prev.exercises.some((item) => item.id === exercise.id);
				return {
					...prev,
					exercises: exists
						? prev.exercises.map((item) =>
								item.id === exercise.id ? exercise : item,
							)
						: [exercise, ...prev.exercises],
				};
			},
		);
		queryClient.setQueryData<{ exercise: LibraryExerciseView }>(
			adminLibraryExerciseDetailQueryKey(exercise.id),
			{ exercise },
		);
		void queryClient.invalidateQueries({
			queryKey: ADMIN_LIBRARY_EXERCISES_QUERY_KEY,
			refetchType: "none",
		});
	}

	async function handleSubmit(event: FormEvent) {
		event.preventDefault();
		if (saving) return;
		setShowErrors(true);
		setSubmitError(null);

		if (isShadowing) {
			const problem = findShadowingMediaProblem(
				draft.youtubeLink,
				draft.questions,
			);
			if (problem) {
				setSubmitError(problem);
				return;
			}
		}

		const isCreateWithPendingAudio =
			activeMode === "create" &&
			draft.skill === "listening" &&
			pendingAudioFile !== null;

		const validationPayload = buildPayload(
			draft.status,
			isCreateWithPendingAudio ? "" : undefined,
		);
		const validationSchema =
			activeMode === "create" && !isCreateWithPendingAudio
				? libraryExerciseCreateSchema
				: libraryExerciseUpdateSchema;

		const parsed = validationSchema.safeParse(validationPayload);
		if (!parsed.success) {
			const firstIssue = parsed.error.issues[0];
			const pathLabel = firstIssue?.path.join(".");
			setSubmitError(
				firstIssue
					? `Dữ liệu chưa hợp lệ (${pathLabel || "form"}): ${firstIssue.message}`
					: "Vui lòng kiểm tra lại các trường bắt buộc.",
			);
			return;
		}

		// Check thêm khi đang edit bài Listening ở trạng thái ready mà chưa có R2 và cũng chưa nhập audioUrl.
		if (
			activeMode === "edit" &&
			draft.skill === "listening" &&
			draft.status === "ready" &&
			syncedExercise?.audioSource !== "r2" &&
			draft.audioUrl.trim().length === 0 &&
			!hasShadowingVideo(validationPayload)
		) {
			setSubmitError(
				isShadowing
					? "Bài Shadowing ở trạng thái Sẵn sàng cần có audio, hoặc video YouTube kèm mốc của ít nhất một câu."
					: "Bài Listening ở trạng thái Sẵn sàng cần có file audio R2 hoặc link audio hợp lệ.",
			);
			return;
		}

		setSaving(true);
		try {
			if (isCreateWithPendingAudio && pendingAudioFile) {
				// Bước 1: Tạo bản nháp trước (không cần audioUrl).
				const draftPayload = buildPayload("draft", "");
				const step1 = await createAdminLibraryExercise(draftPayload);
				let latestExercise = step1.exercise;
				setActiveMode("edit");
				setActiveExerciseId(latestExercise.id);
				setSyncedExercise(latestExercise);
				syncCaches(latestExercise);

				// Bước 2: Upload file audio lên R2.
				try {
					const step2 = await uploadAdminLibraryExerciseAudio(
						latestExercise.id,
						pendingAudioFile,
					);
					latestExercise = step2.exercise;
					setSyncedExercise(latestExercise);
					setPendingAudioFile(null);
					setAudioCacheBust(latestExercise.updatedAt || String(Date.now()));
					patchDraft({ audioUrl: "" });
					syncCaches(latestExercise);
				} catch (audioErr) {
					if (isHttpError(audioErr) && audioErr.status === 401) {
						reauth();
						return;
					}
					setPendingAudioFile(null);
					const msg = extractSaveErrorMessage(audioErr);
					setSubmitError(
						`Đã tạo bản nháp bài tập, nhưng tải file audio lên R2 thất bại: ${msg}`,
					);
					toast.error(msg);
					return;
				}

				// Bước 3: Nếu admin chọn Sẵn sàng, nâng trạng thái sang `ready`.
				if (draft.status === "ready") {
					try {
						const readyPayload = buildPayload("ready", "");
						const step3 = await updateAdminLibraryExercise(
							latestExercise.id,
							readyPayload,
						);
						latestExercise = step3.exercise;
						const nextDraft = draftFromExercise(latestExercise);
						setSyncedExercise(latestExercise);
						setDraft(nextDraft);
						setBaselineSnapshot(snapshotDraft(nextDraft));
						setAudioCacheBust(latestExercise.updatedAt);
						syncCaches(latestExercise);
						toast.success("Đã tạo bài tập Listening cùng file audio R2.");
						onSaved?.(step3);
						return;
					} catch (readyErr) {
						if (isHttpError(readyErr) && readyErr.status === 401) {
							reauth();
							return;
						}
						// Chuyển thẳng sang baseline của bản nháp đã có audio R2 để không re-upload khi bấm Lưu lại.
						const draftWithR2 = draftFromExercise({
							...latestExercise,
							status: draft.status,
						});
						setDraft(draftWithR2);
						setBaselineSnapshot(
							snapshotDraft(draftFromExercise(latestExercise)),
						);
						const msg = extractSaveErrorMessage(readyErr);
						setSubmitError(
							`Đã tải xong audio lên R2 nhưng chưa đặt Sẵn sàng được: ${msg}`,
						);
						toast.error(msg);
						return;
					}
				}

				const syncedDraft = draftFromExercise(latestExercise);
				setDraft(syncedDraft);
				setBaselineSnapshot(snapshotDraft(syncedDraft));
				toast.success("Đã tạo bài tập nháp cùng file audio R2.");
				onSaved?.({ exercise: latestExercise, propagatedCount: 0 });
				return;
			}

			if (activeMode === "create") {
				const created = await createAdminLibraryExercise(validationPayload);
				const nextDraft = draftFromExercise(created.exercise);
				setActiveMode("edit");
				setActiveExerciseId(created.exercise.id);
				setSyncedExercise(created.exercise);
				setDraft(nextDraft);
				setBaselineSnapshot(snapshotDraft(nextDraft));
				setAudioCacheBust(created.exercise.updatedAt);
				syncCaches(created.exercise);
				toast.success("Đã tạo bài tập mới.");
				onSaved?.({ exercise: created.exercise, propagatedCount: 0 });
				return;
			}

			if (!activeExerciseId) {
				throw new Error("Thiếu exerciseId để cập nhật bài tập.");
			}

			const updated = await updateAdminLibraryExercise(
				activeExerciseId,
				validationPayload,
			);
			const nextDraft = draftFromExercise(updated.exercise);
			setSyncedExercise(updated.exercise);
			lastSyncedPropsRef.current = {
				mode: "edit",
				id: updated.exercise.id,
				updatedAt: updated.exercise.updatedAt,
			};
			setDraft(nextDraft);
			setBaselineSnapshot(snapshotDraft(nextDraft));
			setAudioCacheBust(updated.exercise.updatedAt);
			syncCaches(updated.exercise);
			const syncSuffix =
				updated.propagatedCount > 0
					? ` · đã đồng bộ ${updated.propagatedCount} bài đã giao`
					: "";
			toast.success(`Đã lưu bài tập${syncSuffix}.`);
			onSaved?.(updated);
		} catch (error) {
			if (isHttpError(error) && error.status === 401) {
				reauth();
				return;
			}
			const msg = extractSaveErrorMessage(error);
			setSubmitError(msg);
			toast.error(msg);
		} finally {
			setSaving(false);
		}
	}

	const titleError =
		showErrors && draft.title.trim().length === 0
			? "Tiêu đề bài tập không được để trống."
			: undefined;
	const passageError =
		showErrors && draft.skill === "reading" && isEmptyRichText(draft.passage)
			? "Bài Reading bắt buộc có nội dung bài đọc."
			: undefined;

	return (
		<form onSubmit={handleSubmit} className="flex flex-col gap-5" noValidate>
			<div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
				<div className="sm:col-span-2 lg:col-span-3">
					<Field
						label="Tiêu đề bài tập"
						required
						htmlFor={`${uid}-title`}
						error={titleError}
					>
						<Input
							id={`${uid}-title`}
							value={draft.title}
							maxLength={200}
							placeholder="Ví dụ: Passage 1 — Marine Biology"
							onChange={(event) => patchDraft({ title: event.target.value })}
						/>
					</Field>
				</div>

				<Field label="Kỹ năng" required htmlFor={`${uid}-skill`}>
					<Select
						id={`${uid}-skill`}
						value={draft.skill}
						disabled={skillLocked}
						onChange={(event) =>
							handleSkillChange(event.target.value as LibraryExerciseSkill)
						}
					>
						{LIBRARY_EXERCISE_SKILLS.map((skill) => (
							<option key={skill} value={skill}>
								{SKILL_LABELS[skill]}
							</option>
						))}
					</Select>
				</Field>

				<Field label="Part / Section" required htmlFor={`${uid}-part`}>
					<Select
						id={`${uid}-part`}
						value={draft.part}
						onChange={(event) => patchDraft({ part: event.target.value })}
					>
						{partOptions.map((part) => (
							<option key={part} value={part}>
								{PART_LABELS[part] ?? part}
							</option>
						))}
					</Select>
				</Field>

				<Field label="Dạng bài chính" required htmlFor={`${uid}-type`}>
					<Select
						id={`${uid}-type`}
						value={draft.type}
						onChange={(event) => handleTypeChange(event.target.value)}
					>
						{allowedTypes.map((typeId) => (
							<option key={typeId} value={typeId}>
								{quizTypeDisplay(typeId).label}
							</option>
						))}
					</Select>
				</Field>

				<Field label="Band mục tiêu" required htmlFor={`${uid}-band`}>
					<Select
						id={`${uid}-band`}
						value={draft.band}
						onChange={(event) => patchDraft({ band: event.target.value })}
					>
						{ASSIGNMENT_BANDS.map((band) => (
							<option key={band} value={band}>
								Band {band}
							</option>
						))}
					</Select>
				</Field>

				<Field label="Trình độ (Level)" required htmlFor={`${uid}-level`}>
					<Select
						id={`${uid}-level`}
						value={draft.level}
						onChange={(event) => patchDraft({ level: event.target.value })}
					>
						{levelOptions.map((lvl) => (
							<option key={lvl} value={lvl}>
								{lvl}
							</option>
						))}
					</Select>
				</Field>

				<Field label="Trạng thái" required htmlFor={`${uid}-status`}>
					<Select
						id={`${uid}-status`}
						value={draft.status}
						onChange={(event) =>
							patchDraft({
								status: event.target.value === "draft" ? "draft" : "ready",
							})
						}
					>
						<option value="ready">Sẵn sàng (Ready)</option>
						<option value="draft">Bản nháp (Draft)</option>
					</Select>
				</Field>
			</div>

			{draft.skill === "reading" && (
				<Field
					label="Nội dung bài đọc (Passage)"
					required
					htmlFor={`${uid}-passage`}
					error={passageError}
				>
					<RichTextEditor
						id={`${uid}-passage`}
						value={draft.passage}
						onChange={(html) => patchDraft({ passage: html })}
						placeholder="Nhập hoặc dán đoạn văn đọc hiểu..."
						contentClassName="min-h-40"
					/>
				</Field>
			)}

			{draft.skill === "listening" && (
				<>
					<ExerciseAudioPanel
						mode={activeMode}
						exerciseId={activeExerciseId}
						status={draft.status}
						hasAudio={syncedExercise?.hasAudio ?? false}
						audioName={syncedExercise?.audioName ?? ""}
						audioSource={syncedExercise?.audioSource ?? "none"}
						cacheBust={audioCacheBust}
						audioUrl={draft.audioUrl}
						onAudioUrlChange={(url) => patchDraft({ audioUrl: url })}
						pendingAudioFile={pendingAudioFile}
						onPendingFileChange={setPendingAudioFile}
						showErrors={showErrors}
						onExerciseAudioUpdated={(res) => {
							setPendingAudioFile(null);
							setSyncedExercise(res.exercise);
							lastSyncedPropsRef.current = {
								...lastSyncedPropsRef.current,
								updatedAt: res.exercise.updatedAt,
							};
							setAudioCacheBust(res.exercise.updatedAt || String(Date.now()));
							// Reset audioUrl đồng thời trong baseline lẫn draft để không báo dirty giả.
							setDraft((prev) => ({
								...prev,
								audioUrl: res.exercise.audioUrl,
							}));
							setBaselineSnapshot((prevSnapshot) => {
								try {
									const parsedPrev = JSON.parse(
										prevSnapshot,
									) as ExerciseEditorDraft;
									return snapshotDraft({
										...parsedPrev,
										audioUrl: res.exercise.audioUrl,
									});
								} catch {
									return prevSnapshot;
								}
							});
							syncCaches(res.exercise);
						}}
					/>

					<Field
						label="Transcript bài nghe (tuỳ chọn)"
						htmlFor={`${uid}-transcript`}
					>
						<RichTextEditor
							id={`${uid}-transcript`}
							value={draft.transcript}
							onChange={(html) => patchDraft({ transcript: html })}
							placeholder="Nhập transcript để học viên xem lại hoặc tra cứu..."
							contentClassName="min-h-28"
						/>
					</Field>
				</>
			)}

			{activeMode === "edit" && syncedExercise && isIllustrationEligible && (
				<ExerciseReadingImagePanel
					exercise={syncedExercise}
					onExerciseUpdated={(updatedEx) => {
						setSyncedExercise(updatedEx);
						lastSyncedPropsRef.current = {
							...lastSyncedPropsRef.current,
							updatedAt: updatedEx.updatedAt,
						};
						patchDraft({ imageUrl: updatedEx.imageUrl });
						setBaselineSnapshot((prevSnapshot) => {
							try {
								const parsedPrev = JSON.parse(
									prevSnapshot,
								) as ExerciseEditorDraft;
								return snapshotDraft({
									...parsedPrev,
									imageUrl: updatedEx.imageUrl,
								});
							} catch {
								return prevSnapshot;
							}
						});
					}}
				/>
			)}

			{draft.groups.length > 0 && (
				<div
					data-testid="exercise-groups-summary"
					className="flex flex-col gap-2 rounded-lg border bg-muted/30 p-3 text-sm"
				>
					<div className="flex flex-wrap items-center justify-between gap-2">
						<span className="font-medium">
							Cấu trúc nhóm câu hỏi IELTS ({draft.groups.length} nhóm ·{" "}
							{draft.questions.length} câu)
						</span>
						<span className="text-muted-foreground text-xs">
							v{draft.contentVersion}
							{draft.sourceUrl ? ` · Nguồn: ${draft.sourceUrl}` : ""}
						</span>
					</div>
					<ul className="flex flex-wrap gap-1.5">
						{draft.groups.map((group, idx) => (
							<li
								key={group.id}
								className="rounded border bg-background px-2 py-0.5 text-xs"
							>
								Nhóm {idx + 1}: Q{group.startIndex + 1}–
								{group.startIndex + group.count} ·{" "}
								{quizTypeDisplay(group.type).label}
								{isClassifyType(group.type)
									? ` (${group.optionBank.length} cột · ${group.count} từ)`
									: group.optionBank.length > 0
										? ` (${group.optionBank.length} lựa chọn)`
										: ""}
							</li>
						))}
					</ul>
				</div>
			)}

			{isShadowing ? (
				<div className="flex flex-col gap-4 rounded-lg border bg-card p-4">
					<Field
						label="Hướng dẫn làm bài Shadowing (tuỳ chọn)"
						htmlFor={`${uid}-intro`}
					>
						<RichTextEditor
							id={`${uid}-intro`}
							value={draft.intro}
							onChange={(html) => patchDraft({ intro: html })}
							placeholder="Ví dụ: Nghe và lặp lại từng câu theo ngữ điệu bản xứ."
						/>
					</Field>
					<ShadowingQuestionsEditor
						questions={draft.questions}
						status={draft.status}
						showErrors={showErrors}
						onChange={(nextQuestions) =>
							patchDraft({ questions: nextQuestions })
						}
						youtubeLink={draft.youtubeLink}
						onYoutubeLinkChange={(youtubeLink) => patchDraft({ youtubeLink })}
					/>
				</div>
			) : (
				<QuestionKeyEditor
					skill={draft.skill}
					partId={draft.part}
					typeId={draft.type}
					intro={draft.intro}
					items={draft.questions}
					showErrors={showErrors}
					status={draft.status}
					imageUrl={draft.imageUrl}
					optionBank={draft.optionBank}
					onIntroChange={(value) => patchDraft({ intro: value })}
					onImageUrlChange={(value) => patchDraft({ imageUrl: value })}
					onItemsChange={(nextItems) => patchDraft({ questions: nextItems })}
					onBankChange={(nextBank) => patchDraft({ optionBank: nextBank })}
					qStartOverride={1}
					showExplanation
					collapsibleRows
					openRow={openRow}
					onOpenRowChange={setOpenRow}
					maxBank={
						isClassifyType(draft.type)
							? CLASSIFY_COLUMN_MAX
							: LIBRARY_OPTION_BANK_MAX
					}
					libraryMode={draft.skill === "reading" || draft.skill === "listening"}
					allowedTypesOverride={allowedTypesForGrid}
				/>
			)}

			<Field label="Ghi chú nội bộ (tuỳ chọn)" htmlFor={`${uid}-note`}>
				<RichTextEditor
					id={`${uid}-note`}
					value={draft.note}
					onChange={(html) => patchDraft({ note: html })}
					placeholder="Ghi chú cho giáo viên / biên tập viên..."
				/>
			</Field>

			{submitError && (
				<p
					role="alert"
					className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-destructive text-sm"
				>
					{submitError}
				</p>
			)}

			<div className="flex flex-wrap items-center justify-end gap-2 border-t pt-4">
				{onCancel && (
					<Button
						type="button"
						variant="ghost"
						disabled={saving}
						onClick={onCancel}
					>
						Đóng
					</Button>
				)}
				<Button type="submit" disabled={saving}>
					{saving ? (
						<Loader2
							aria-hidden="true"
							className="mr-1.5 size-4 animate-spin"
						/>
					) : (
						<Save aria-hidden="true" className="mr-1.5 size-4" />
					)}
					{activeMode === "create" ? "Tạo bài tập" : "Lưu bài tập"}
				</Button>
			</div>
		</form>
	);
}

function extractSaveErrorMessage(error: unknown): string {
	if (isHttpError(error)) {
		if (error.status === 409 && !error.code) {
			return "Không thể chuyển sang Bản nháp khi bài tập đang nằm trong bộ đề (hoặc dữ liệu vừa bị thay đổi).";
		}
		if (error.code) {
			return libraryErrorMessage(error);
		}
		if (error.serverMessage) {
			return error.serverMessage;
		}
	}
	return libraryErrorMessage(error);
}
