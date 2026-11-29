// Đọc thẳng context thay vì useQueryClient(): không có provider (test host
// bare-render) thì undefined — reconcile rơi vào nhánh "chưa xác nhận được
// lưu" an toàn thay vì crash. App luôn có provider (main.tsx).
import { QueryClientContext } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import {
	ASSIGNMENT_BANDS,
	type AssignmentBand,
	assignmentPromptUpdateSchema,
	DEFAULT_ASSIGNMENT_BAND,
	isAssignmentImageUrl,
	type KernelAssignmentPromptRow,
	type KernelSnapshot,
} from "@teacher-os/api/contracts";
import { isEmptyRichText } from "@teacher-os/api/rich-text";
import { type FormEvent, useContext, useEffect, useRef, useState } from "react";
import {
	bandFromClassLevel,
	emptyComposer,
	isAutoSkill,
	isImageBased,
	type QuestionItem,
} from "@/components/assignments/assignment-presets";
import {
	applyComposerFieldChange,
	clozeStemIssue,
	hasAuthoringContent,
	hasPrimaryAuthoringContent,
	imagePinIssue,
	invalidMcqChoiceIssue,
	optionBankIssue,
	structuralChangeKind,
} from "@/components/assignments/composer-transitions";
import { CreateSuccessCard } from "@/components/assignments/create-success-card";
import {
	type ComposerValue,
	PromptComposer,
} from "@/components/assignments/prompt-composer";
import { KernelSubmitNotice } from "@/components/modals/kernel-submit-notice";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ChipFilter } from "@/components/ui/chip-filter";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { PageHead } from "@/components/ui/page-head";
import {
	ASSIGNMENT_DRAFT_SCHEMA_VERSION,
	clearAssignmentDraft,
	composerDraftHasContent,
	readAssignmentDraft,
	type StoredAssignmentDraft,
	saveAssignmentDraft,
} from "@/lib/assignment-draft-store";
import {
	type PreviewDraft,
	savePreviewDraft,
	takePreviewDraft,
} from "@/lib/assignment-preview-draft";
import { canonicalJson } from "@/lib/canonical-json";
import { useData } from "@/lib/data-store";
import type { AssignmentPrompt } from "@/lib/mock-data";
import type { KernelCommandResult } from "@/lib/repos/kernel";
import { kernelQueryKey } from "@/lib/repos/kernel";
import {
	normalizeDraftItems,
	normalizeLegacyRichText,
} from "@/lib/rich-text-legacy";
import { useKernelFormSubmit } from "@/lib/use-kernel-form-submit";

export function NewAssignmentPage() {
	const { promptId } = Route.useSearch?.() ?? {};
	return <NewAssignmentRoute key={promptId ?? "new"} />;
}

export const Route = createFileRoute("/_auth/assignments/new")({
	validateSearch: (
		search: Record<string, unknown>,
	): { classId?: string; promptId?: string } => ({
		classId: typeof search.classId === "string" ? search.classId : undefined,
		promptId:
			typeof search.promptId === "string" && search.promptId.length > 0
				? search.promptId
				: undefined,
	}),
	component: NewAssignmentPage,
});

interface SavedPrompt {
	title: string;
	status: "draft" | "ready";
	skill: string;
	part: string;
	type: string;
	band: string;
	source: string;
	audioName: string;
	questions: QuestionItem[];
}
function freshComposer(
	initialBand: AssignmentBand = DEFAULT_ASSIGNMENT_BAND,
): ComposerValue {
	return {
		skill: "writing",
		part: "task2",
		type: "",
		band: initialBand,
		...emptyComposer("writing", ""),
		writing: null,
	};
}
function countAnswers(value: ComposerValue) {
	return value.items.filter((item) => item.answer.trim()).length;
}
function hasCoreContent(value: ComposerValue) {
	if (!value.title.trim()) return false;
	if (value.skill === "writing") return !isEmptyRichText(value.prompt);
	if (
		isAutoSkill(value.skill) &&
		value.writing != null &&
		isEmptyRichText(value.writing.prompt)
	)
		return false;
	if (value.skill === "reading")
		return (
			!isEmptyRichText(value.passage) &&
			value.items.some((item) => item.stem.trim())
		);
	if (
		value.skill === "listening" ||
		value.skill === "grammar" ||
		value.skill === "vocabulary"
	)
		return value.items.some((item) => item.stem.trim().length > 0);
	return value.part === "part2"
		? !!value.cueTopic.trim()
		: !isEmptyRichText(value.prompt);
}
export type MissingRequirement = {
	id: string;
	label: string;
	fieldId?: string;
};

export function missingRequirementsFor(
	value: ComposerValue,
	status: "draft" | "ready",
): MissingRequirement[] {
	const missing: MissingRequirement[] = [];

	// 1. Dạng đề (chỉ bắt buộc khi status === "ready")
	if (status === "ready" && !value.type.trim()) {
		missing.push({
			id: "type",
			label: "Chọn dạng đề trước khi lưu sẵn sàng giao.",
			fieldId: "assignment-field-type",
		});
	}

	// 2. Tiêu đề bài tập
	if (!value.title.trim()) {
		missing.push({
			id: "title",
			label: "Nhập tiêu đề bài tập.",
			fieldId: "assignment-field-title",
		});
	}

	// 3. Nội dung đề / bài đọc / cueTopic
	if (value.skill === "writing") {
		if (isEmptyRichText(value.prompt)) {
			missing.push({
				id: "prompt",
				label: "Dán hoặc soạn đề trước khi lưu.",
				fieldId: "assignment-field-prompt",
			});
		}
	} else if (value.skill === "reading") {
		if (isEmptyRichText(value.passage)) {
			missing.push({
				id: "passage",
				label: "Nhập đoạn đọc.",
				fieldId: "assignment-field-passage",
			});
		}
		if (!value.items.some((item) => item.stem.trim())) {
			missing.push({
				id: "reading-questions",
				label: "Thêm ít nhất 1 câu hỏi có nội dung.",
				fieldId: "assignment-field-questions",
			});
		}
	} else if (
		value.skill === "listening" ||
		value.skill === "grammar" ||
		value.skill === "vocabulary"
	) {
		if (!value.items.some((item) => item.stem.trim().length > 0)) {
			missing.push({
				id: "auto-questions",
				label: "Thêm ít nhất 1 câu hỏi có nội dung.",
				fieldId: "assignment-field-questions",
			});
		}
	} else if (value.skill === "speaking") {
		if (value.part === "part2") {
			if (!value.cueTopic.trim()) {
				missing.push({
					id: "cueTopic",
					label: "Nhập chủ đề cue card.",
					fieldId: "assignment-field-cueTopic",
				});
			}
		} else if (isEmptyRichText(value.prompt)) {
			missing.push({
				id: "prompt",
				label: "Dán hoặc soạn đề trước khi lưu.",
				fieldId: "assignment-field-prompt",
			});
		}
	}

	// Phần Writing đi kèm trong bài gộp (isAutoSkill)
	if (
		isAutoSkill(value.skill) &&
		value.writing != null &&
		isEmptyRichText(value.writing.prompt)
	) {
		missing.push({
			id: "writingPrompt",
			label: "Dán hoặc soạn đề phần Writing trước khi lưu.",
			fieldId: "assignment-field-writing-prompt",
		});
	}

	// 4. File nghe
	if (
		value.skill === "listening" &&
		status === "ready" &&
		!value.audioName.trim()
	) {
		missing.push({
			id: "audioName",
			label: "Đính file nghe (MP3 hoặc WAV).",
			fieldId: "assignment-field-audio",
		});
	}

	// 5. Ảnh minh họa
	if (isImageBased(value.skill, value.type)) {
		const trimmedImageUrl = value.imageUrl.trim();
		if (trimmedImageUrl && !isAssignmentImageUrl(trimmedImageUrl)) {
			missing.push({
				id: "imageUrl",
				label: "Chỉ nhận link ảnh https (tối đa 500 ký tự).",
				fieldId: "assignment-field-image",
			});
		} else if (status === "ready" && !trimmedImageUrl) {
			missing.push({
				id: "imageUrl",
				label: "Dán link ảnh (https) trước khi lưu.",
				fieldId: "assignment-field-image",
			});
		}
	}

	// 6. Ngân hàng từ / Lỗi cú pháp câu hỏi / Ghim nhãn ảnh
	const bankIssue = optionBankIssue(value, status);
	if (bankIssue) {
		missing.push({
			id: "optionBank",
			label: bankIssue,
			fieldId: "assignment-field-questions",
		});
	}

	const stemIssue = clozeStemIssue(value, status);
	if (stemIssue) {
		missing.push({
			id: "questions-stem",
			label: stemIssue,
			fieldId: "assignment-field-questions",
		});
	}

	const pinIssue = value.imageUrl.trim() ? imagePinIssue(value, status) : null;
	if (pinIssue && !stemIssue) {
		missing.push({
			id: "questions-pin",
			label: pinIssue,
			fieldId: "assignment-field-questions",
		});
	}

	// 7. Đáp án chấm tự động
	const choiceIssue = invalidMcqChoiceIssue(value);
	if (choiceIssue) {
		missing.push({
			id: "answers-choice",
			label: choiceIssue,
			fieldId: "assignment-field-questions",
		});
	}
	if (
		isAutoSkill(value.skill) &&
		status === "ready" &&
		countAnswers(value) !== value.items.length
	) {
		missing.push({
			id: "answers",
			label: "Khóa đáp án đúng cho mọi câu trước khi lưu sẵn sàng giao.",
			fieldId: "assignment-field-questions",
		});
	}

	return missing;
}

export function actionCopyFor(value: ComposerValue, status: "draft" | "ready") {
	const auto = isAutoSkill(value.skill);
	if (!value.title.trim())
		return {
			title: "Đặt tên đề rồi lưu vào ngân hàng.",
			sub: "Chưa giao lớp.",
		};
	if (status === "ready" && !value.type.trim())
		return {
			title: "Chưa chọn dạng đề",
			sub: "Chọn dạng đề trước khi lưu sẵn sàng giao.",
		};
	if (
		value.skill === "listening" &&
		status === "ready" &&
		!value.audioName.trim()
	)
		return {
			title: "Thiếu file nghe",
			sub: "Đính file nghe trước khi lưu sẵn sàng giao.",
		};
	if (
		value.skill === "reading" &&
		value.imageUrl.trim() &&
		!isAssignmentImageUrl(value.imageUrl)
	)
		return {
			title: "Link ảnh chưa hợp lệ",
			sub: "Ảnh chỉ nhận link https (tối đa 500 ký tự). Sửa link trước khi lưu.",
		};
	// Phase-04 FR2 mirror: image-based pairs (reading diagram + listening map,
	// skill-qualified) gate ready on the image AND per-question pins.
	const pinIssue = imagePinIssue(value, status);
	if (pinIssue)
		return {
			title: "Thiếu ảnh hoặc ghim nhãn",
			sub: pinIssue,
		};
	// Phase-02 FR2/FR3 mirror: the option-bank rules surface as one message —
	// the same text the bank panel and the save gate show.
	const bankIssue = optionBankIssue(value, status);
	if (bankIssue)
		return {
			title: "Ngân hàng lựa chọn chưa đạt",
			sub: bankIssue,
		};
	// Phase-03 FR7 mirror: marker count + caps block with the row message.
	const stemIssue = clozeStemIssue(value, status);
	if (stemIssue)
		return {
			title: "Câu hỏi chưa hợp lệ",
			sub: stemIssue,
		};
	const choiceIssue = invalidMcqChoiceIssue(value);
	if (choiceIssue)
		return {
			title: "Đáp án trắc nghiệm chưa hợp lệ",
			sub: choiceIssue,
		};
	if (auto && status === "ready" && countAnswers(value) !== value.items.length)
		return {
			title: "Thiếu đáp án chấm tự động",
			sub: "Khóa đáp án đúng cho mọi câu trước khi lưu sẵn sàng giao.",
		};
	if (auto && value.writing != null && isEmptyRichText(value.writing.prompt))
		return {
			title: "Thiếu đề phần Writing",
			sub: "Nhập nội dung đề cho phần Writing đi kèm hoặc bỏ phần Writing.",
		};
	if (!hasCoreContent(value))
		return {
			title: "Thiếu nội dung đề",
			sub: "Soạn xong rồi lưu vào ngân hàng. Chưa giao lớp.",
		};
	if (status === "draft")
		return {
			title: "Lưu bản nháp",
			sub:
				auto && countAnswers(value) !== value.items.length
					? "Bản nháp chưa đủ đáp án — chưa chấm tự động được."
					: "Bản nháp chưa hiện khi giao từ trang Lớp học.",
		};
	return {
		title: "Sẵn sàng lưu vào ngân hàng",
		sub: auto
			? `${countAnswers(value)}/${value.items.length} đáp án đã khóa. Chưa giao lớp.`
			: "Chưa giao lớp. Giao sau ở trang Lớp học.",
	};
}

/** Snapshot for the preview page (sessionStorage handoff). Includes
 * `transcript` — the preview round trip must never drop it (phase-01 FR6) —
 * and `optionBank` (phase-02 FR7, same rule). */
export function previewDraftFrom(
	value: ComposerValue,
	status: "draft" | "ready",
): PreviewDraft {
	return {
		task: value.part,
		genre: value.type,
		skill: value.skill,
		part: value.part,
		type: value.type,
		title: value.title,
		band: value.band,
		source: value.source,
		prompt: value.prompt,
		passage: value.passage,
		intro: value.intro,
		transcript: value.transcript,
		cueTopic: value.cueTopic,
		cuePoints: value.cuePoints,
		audioName: value.audioName,
		imageUrl: value.imageUrl,
		optionBank: value.optionBank,
		items: value.items,
		note: value.note,
		status,
		writing: value.writing ?? null,
	};
}

const STRUCTURAL_LABELS = {
	skill: "kỹ năng",
	part: "phần thi",
	type: "dạng đề",
} as const;

/**
 * Server-state baseline for edit-mode field diff (#630): locked content
 * fields (type/prompt/intro/passage/transcript/cueTopic/cuePoints/audioName/
 * imageUrl/note/questions/optionBank/writing) are only sent when the
 * submitted value differs from what the prompt already stores. Resaving an
 * untouched old prompt must not re-send its content — the server answers 409
 * PROMPT_CONTENT_LOCKED when a locked field changes on an attempted prompt.
 * The baseline uses the SAME normalization as the payload: restoreRich for
 * rich fields, type resolution `type ?? genre ?? ""`, items through
 * normalizeDraftItems; compare-time trims both sides.
 */
interface EditBaseline {
	type: string;
	prompt: string;
	passage: string;
	intro: string;
	transcript: string;
	cueTopic: string;
	cuePoints: string;
	audioName: string;
	imageUrl: string;
	note: string;
	questions: QuestionItem[];
	optionBank: string[];
}

function captureEditBaseline(prompt: AssignmentPrompt): EditBaseline {
	const restore = (text: string | undefined) =>
		normalizeLegacyRichText(text ?? "");
	return {
		type: prompt.type ?? prompt.genre ?? "",
		prompt: restore(prompt.prompt),
		passage: restore(prompt.passage),
		intro: restore(prompt.intro),
		transcript: restore(prompt.transcript),
		cueTopic: prompt.cueTopic ?? "",
		cuePoints: prompt.cuePoints ?? "",
		audioName: prompt.audioName ?? "",
		imageUrl: prompt.imageUrl ?? "",
		note: restore(prompt.note),
		questions: normalizeDraftItems(prompt.questions ?? []),
		optionBank: prompt.optionBank ?? [],
	};
}

/** Trim-both-sides text compare (null/undefined collapses to ""). */
function trimmedNotEqual(next: string | null | undefined, base: string) {
	return (next ?? "").trim() !== base.trim();
}

/** One edit-mode submission, captured at submit time so reconcile can prove
 * the server actually persisted THIS payload (#630 phase 3). */
interface EditSubmission {
	promptId: string;
	payload: Record<string, unknown>;
}

/** Does the fresh snapshot row really contain what we PATCHed? Mirrors the
 * server-side normalization: text trims with null↔"" equivalence,
 * questions/optionBank compare structurally, writing section compares
 * part/type/trim(prompt). Only fields present in the payload are checked —
 * omitted fields were intentionally not sent. */
function editSubmissionPersisted(
	row: KernelAssignmentPromptRow,
	payload: Record<string, unknown>,
): boolean {
	for (const [key, sent] of Object.entries(payload)) {
		if (key === "writing") {
			const next = sent as {
				part: string;
				type: string;
				prompt: string;
			} | null;
			const current = row.writing ?? null;
			if (next === null) {
				if (current !== null) return false;
				continue;
			}
			if (
				current === null ||
				current.part !== next.part ||
				(current.type ?? "") !== next.type ||
				(current.prompt ?? "").trim() !== next.prompt.trim()
			)
				return false;
			continue;
		}
		const stored = (row as unknown as Record<string, unknown>)[key];
		if (key === "questions" || key === "optionBank") {
			if (canonicalJson(sent) !== canonicalJson(stored)) return false;
			continue;
		}
		if (
			typeof sent === "string"
				? trimmedNotEqual(sent, typeof stored === "string" ? stored : "")
				: sent !== (stored ?? "")
		)
			return false;
	}
	return true;
}

export function NewAssignmentRoute() {
	const navigate = useNavigate();
	const submit = useKernelFormSubmit();
	const queryClient = useContext(QueryClientContext);
	const { classId, promptId } = Route.useSearch?.() ?? {};
	const { data } = useData();
	const existingPrompt = promptId
		? (data.assignmentPrompts?.find((p) => p.id === promptId) ?? null)
		: null;
	const isEditing = Boolean(promptId && existingPrompt);
	// Field-diff baseline (#630): pinned to the server state at mount — a
	// background refresh must not move it mid-session.
	const editBaselineRef = useRef<EditBaseline | null>(null);
	if (isEditing && existingPrompt && editBaselineRef.current === null) {
		editBaselineRef.current = captureEditBaseline(existingPrompt);
	}
	// Exact edit payload captured at submit time — reconcile (phase 3) proves
	// the fresh snapshot actually contains it before showing "Đã cập nhật".
	const lastSubmittedRef = useRef<EditSubmission | null>(null);
	const targetClass = classId
		? data.classes?.find((c) => c.id === classId)
		: null;
	const classBand = targetClass
		? bandFromClassLevel(targetClass.level, targetClass.type)
		: null;
	const resolvedDefaultBand = classBand ?? DEFAULT_ASSIGNMENT_BAND;
	// Restore precedence (FR6): the destructive preview-draft take wins over
	// the autosave banner — the teacher deliberately handed off to /preview.
	const [rawRestored] = useState(() => takePreviewDraft());
	const restored =
		rawRestored &&
		(promptId ? rawRestored.promptId === promptId : !rawRestored.promptId)
			? rawRestored
			: null;
	const [bannerDraft] = useState<StoredAssignmentDraft | null>(() =>
		restored || promptId ? null : readAssignmentDraft(),
	);
	const userChangedBandRef = useRef(Boolean(bannerDraft?.bandTouched));
	// Legacy adapter (plan decision 9): stored values may be plain text with
	// \n — loading them raw into the editor would collapse the newlines and
	// destroy them on the next save. normalizeLegacyRichText escapes and
	// converts to <br> only when the string has no markup yet.
	const restoreRich = (text: string | undefined) =>
		normalizeLegacyRichText(text ?? "");
	const [value, setValue] = useState<ComposerValue>(() => {
		if (restored) {
			return {
				...freshComposer(resolvedDefaultBand),
				...restored,
				skill: restored.skill ?? "writing",
				part: restored.part ?? restored.task,
				type: restored.type ?? restored.genre,
				prompt: restoreRich(restored.prompt),
				passage: restoreRich(restored.passage),
				intro: restoreRich(restored.intro),
				transcript: restoreRich(restored.transcript),
				note: restoreRich(restored.note),
				cueTopic: restored.cueTopic ?? "",
				cuePoints: restored.cuePoints ?? "",
				audioName: restored.audioName ?? "",
				imageUrl: restored.imageUrl ?? "",
				optionBank: restored.optionBank ?? [],
				items: normalizeDraftItems(restored.items ?? []),
				writing: restored.writing
					? {
							...restored.writing,
							prompt: restoreRich(restored.writing.prompt),
						}
					: null,
			};
		}
		if (existingPrompt) {
			const skill = existingPrompt.skill ?? "writing";
			const part = existingPrompt.part ?? existingPrompt.task ?? "task2";
			const type = existingPrompt.type ?? existingPrompt.genre ?? "";
			return {
				...freshComposer(resolvedDefaultBand),
				skill,
				part,
				type,
				title: existingPrompt.title ?? "",
				band: (ASSIGNMENT_BANDS as readonly string[]).includes(
					existingPrompt.band,
				)
					? (existingPrompt.band as AssignmentBand)
					: resolvedDefaultBand,
				source: existingPrompt.source ?? "",
				prompt: restoreRich(existingPrompt.prompt),
				passage: restoreRich(existingPrompt.passage),
				intro: restoreRich(existingPrompt.intro),
				transcript: restoreRich(existingPrompt.transcript),
				note: restoreRich(existingPrompt.note),
				cueTopic: existingPrompt.cueTopic ?? "",
				cuePoints: existingPrompt.cuePoints ?? "",
				audioName: existingPrompt.audioName ?? "",
				imageUrl: existingPrompt.imageUrl ?? "",
				optionBank: existingPrompt.optionBank ?? [],
				items: normalizeDraftItems(existingPrompt.questions ?? []),
				writing: existingPrompt.writing
					? {
							...existingPrompt.writing,
							prompt: restoreRich(existingPrompt.writing.prompt),
						}
					: null,
			};
		}
		if (bannerDraft) {
			return {
				...freshComposer(resolvedDefaultBand),
				...bannerDraft.value,
				prompt: restoreRich(bannerDraft.value.prompt),
				passage: restoreRich(bannerDraft.value.passage),
				intro: restoreRich(bannerDraft.value.intro),
				transcript: restoreRich(bannerDraft.value.transcript),
				note: restoreRich(bannerDraft.value.note),
				writing: bannerDraft.value.writing
					? {
							...bannerDraft.value.writing,
							prompt: restoreRich(bannerDraft.value.writing.prompt),
						}
					: null,
				items: normalizeDraftItems(bannerDraft.value.items ?? []),
			};
		}
		return freshComposer(resolvedDefaultBand);
	});
	const [status, setStatus] = useState<"draft" | "ready">(
		restored?.status ??
			existingPrompt?.status ??
			bannerDraft?.status ??
			"ready",
	);
	const [bannerOpen, setBannerOpen] = useState(
		() => !promptId && bannerDraft !== null,
	);
	const [showErrors, setShowErrors] = useState(false);
	const [saved, setSaved] = useState<SavedPrompt | null>(null);
	const draftSuspendedRef = useRef(false);
	const [pendingConfirm, setPendingConfirm] = useState<
		| { kind: "discard" }
		| { kind: "structural"; message: string; patch: Partial<ComposerValue> }
		| null
	>(null);
	// Debounced autosave (FR6): skip the success card (the draft was cleared
	// on purpose) and skip an untouched composer (an empty draft must never
	// resurrect the restore banner). A restored draft keeps an explicit band
	// the teacher chose; an untouched 7.0 still follows the class band (#980).
	useEffect(() => {
		if (isEditing) return;
		if (!classBand) return;
		if (userChangedBandRef.current) return;
		if (restored || bannerDraft?.bandTouched) return;
		setValue((current) => {
			if (
				current.band === DEFAULT_ASSIGNMENT_BAND &&
				current.band !== classBand
			) {
				return { ...current, band: classBand };
			}
			return current;
		});
	}, [classBand, restored, bannerDraft, isEditing]);

	useEffect(() => {
		if (saved || isEditing || draftSuspendedRef.current) return;
		if (!composerDraftHasContent(value)) return;
		const timer = setTimeout(() => {
			if (draftSuspendedRef.current) return;
			saveAssignmentDraft({
				schemaVersion: ASSIGNMENT_DRAFT_SCHEMA_VERSION,
				savedAt: Date.now(),
				status,
				value,
				bandTouched: userChangedBandRef.current,
			});
		}, 1000);
		return () => clearTimeout(timer);
	}, [value, status, saved, isEditing]);
	const fieldErrors: Record<string, string | undefined> = {};
	if (!value.title.trim()) fieldErrors.title = "Nhập tiêu đề bài tập.";
	if (status === "ready" && !value.type.trim())
		fieldErrors.type = "Chọn dạng đề trước khi lưu sẵn sàng giao.";
	if (value.skill === "writing" && isEmptyRichText(value.prompt))
		fieldErrors.prompt = "Dán hoặc soạn đề trước khi lưu.";
	if (
		isAutoSkill(value.skill) &&
		value.writing != null &&
		isEmptyRichText(value.writing.prompt)
	)
		fieldErrors.writingPrompt = "Dán hoặc soạn đề phần Writing trước khi lưu.";
	if (value.skill === "reading" && isEmptyRichText(value.passage))
		fieldErrors.passage = "Nhập đoạn đọc.";
	if (
		value.skill === "listening" &&
		status === "ready" &&
		!value.audioName.trim()
	)
		fieldErrors.audioName = "Đính file nghe (MP3 hoặc WAV).";
	const trimmedImageUrl = value.imageUrl.trim();
	if (isImageBased(value.skill, value.type)) {
		if (trimmedImageUrl && !isAssignmentImageUrl(trimmedImageUrl))
			fieldErrors.imageUrl = "Chỉ nhận link ảnh https (tối đa 500 ký tự).";
		else if (status === "ready" && !trimmedImageUrl)
			fieldErrors.imageUrl = "Dán link ảnh (https) trước khi lưu.";
	}
	if (
		value.skill === "speaking" &&
		value.part === "part2" &&
		!value.cueTopic.trim()
	)
		fieldErrors.cueTopic = "Nhập chủ đề cue card.";
	// Phase-02 FR2 mirror — the bank panel shows this inline (via
	// errors.optionBank) and the save gate below mirrors the contract.
	const bankIssue = optionBankIssue(value, status);
	if (bankIssue) fieldErrors.optionBank = bankIssue;
	// Phase-03 FR7 mirror — marker count + stem/answer/alts caps block both
	// statuses (contract parse-time); shown at the key editor and the gate.
	const stemIssue = clozeStemIssue(value, status);
	if (stemIssue) fieldErrors.questions = stemIssue;
	// Phase-04 FR2 mirror — image-based pairs gate ready on image + pins.
	const pinIssue = imagePinIssue(value, status);
	if (pinIssue && !stemIssue) fieldErrors.questions = pinIssue;
	const choiceIssue = invalidMcqChoiceIssue(value);
	if (choiceIssue && !stemIssue && !pinIssue) {
		fieldErrors.questions = choiceIssue;
	}
	const missingRequirements = missingRequirementsFor(value, status);
	const canSave = missingRequirements.length === 0;
	const actionCopy = actionCopyFor(value, status);
	function handleFieldChange(patch: Partial<ComposerValue>) {
		if (patch.band !== undefined) {
			userChangedBandRef.current = true;
		}
		// Confirm decision happens HERE, outside the state updater — React
		// StrictMode double-fires updaters, so a confirm inside one would fire
		// twice (red-team #8). The updater stays pure.
		const change = structuralChangeKind(value, patch);
		const losesContent =
			change === "skill"
				? isAutoSkill(value.skill) &&
					patch.skill !== undefined &&
					isAutoSkill(patch.skill)
					? hasPrimaryAuthoringContent(value)
					: hasAuthoringContent(value)
				: change !== null && hasPrimaryAuthoringContent(value);
		if (change && losesContent) {
			const message =
				change === "skill"
					? "Đổi kỹ năng sẽ xóa toàn bộ nội dung đã soạn của đề hiện tại. Tiếp tục?"
					: `Đổi ${STRUCTURAL_LABELS[change]} sẽ xóa câu hỏi, đáp án và câu lệnh đã soạn của dạng hiện tại. Tiếp tục?`;
			setPendingConfirm({ kind: "structural", message, patch });
			return;
		}
		setValue((current) => applyComposerFieldChange(current, patch));
	}
	function acceptDraftBanner() {
		// The restored content is now the live form state — drop the stored
		// copy so the next mount never resurrects the banner.
		clearAssignmentDraft();
		setBannerOpen(false);
	}
	function discardDraftBanner() {
		clearAssignmentDraft();
		setBannerOpen(false);
		setValue(freshComposer(resolvedDefaultBand));
		setStatus("ready");
	}
	function resetAll() {
		if (!isEditing) {
			draftSuspendedRef.current = false;
			clearAssignmentDraft();
			userChangedBandRef.current = false;
			setValue(freshComposer(resolvedDefaultBand));
			setStatus("ready");
		} else {
			navigate({ to: "/assignments/new" });
		}
		// Ref baseline/payload của phiên edit cũ không được rò vào phiên mới
		// (S-3 review #631): reconcile phải chứng minh payload của lần submit
		// HIỆN tại, không phải của phiên trước.
		editBaselineRef.current = null;
		lastSubmittedRef.current = null;
		setBannerOpen(false);
		setShowErrors(false);
		setSaved(null);
		submit.reset();
	}
	function focusField(fieldId: string) {
		if (typeof document === "undefined") return;
		const target = document.getElementById(fieldId);
		if (!target) return;

		const tag = target.tagName.toUpperCase();
		const isNativeControl =
			tag === "INPUT" ||
			tag === "TEXTAREA" ||
			tag === "SELECT" ||
			tag === "BUTTON" ||
			target.isContentEditable;

		const focusable = isNativeControl
			? target
			: (target.querySelector<HTMLElement>(
					"[contenteditable='true'], .ProseMirror, input:not([type='hidden']), textarea, select, button",
				) ?? (target.hasAttribute("tabindex") ? target : null));

		const scrollTarget = focusable ?? target;
		scrollTarget.scrollIntoView?.({ behavior: "smooth", block: "center" });
		focusable?.focus({ preventScroll: true });
	}

	async function handleSubmit(event: FormEvent) {
		event.preventDefault();
		if (submit.saving) return;
		// Notice (committed/unknown) chưa clear: run() sẽ no-op và payload của
		// lượt bấm này không được gửi — không được ghi đè lastSubmittedRef
		// (reconcile phải chứng minh đúng payload thật sự đã submit, #630).
		if (submit.submitBlocked) return;
		setShowErrors(true);
		if (!isEditing && composerDraftHasContent(value)) {
			saveAssignmentDraft({
				schemaVersion: ASSIGNMENT_DRAFT_SCHEMA_VERSION,
				savedAt: Date.now(),
				status,
				value,
				bandTouched: userChangedBandRef.current,
			});
		}
		const missing = missingRequirementsFor(value, status);
		if (missing.length > 0) {
			const firstWithField = missing.find((m) => m.fieldId);
			if (firstWithField?.fieldId) {
				focusField(firstWithField.fieldId);
			}
			return;
		}
		let result: KernelCommandResult | null;
		if (isEditing && existingPrompt) {
			const curW = existingPrompt.writing
				? {
						part: existingPrompt.writing.part,
						type: existingPrompt.writing.type ?? "",
						prompt: restoreRich(existingPrompt.writing.prompt).trim(),
					}
				: null;
			const nextW = value.writing
				? {
						part: value.writing.part,
						type: value.writing.type,
						prompt: value.writing.prompt.trim(),
					}
				: null;
			const writingChanged =
				curW === null || nextW === null
					? curW !== nextW
					: curW.part !== nextW.part ||
						curW.type !== nextW.type ||
						curW.prompt !== nextW.prompt;

			// Field diff (#630): locked content fields ride the payload only
			// when they actually differ from the mount-time baseline. title/
			// band/source/status stay unconditional (always editable).
			const baseline =
				editBaselineRef.current ?? captureEditBaseline(existingPrompt);
			editBaselineRef.current = baseline;
			const payload: Record<string, unknown> = {
				title: value.title.trim(),
				band: (ASSIGNMENT_BANDS as readonly string[]).includes(value.band)
					? (value.band as AssignmentBand)
					: DEFAULT_ASSIGNMENT_BAND,
				source: value.source.trim(),
				status,
			};
			if (trimmedNotEqual(value.type, baseline.type)) payload.type = value.type;
			if (trimmedNotEqual(value.prompt, baseline.prompt))
				payload.prompt = value.prompt.trim();
			if (trimmedNotEqual(value.passage, baseline.passage))
				payload.passage = value.passage.trim();
			if (trimmedNotEqual(value.intro, baseline.intro))
				payload.intro = value.intro;
			if (trimmedNotEqual(value.transcript, baseline.transcript))
				payload.transcript = value.transcript;
			if (trimmedNotEqual(value.cueTopic, baseline.cueTopic))
				payload.cueTopic = value.cueTopic.trim();
			if (trimmedNotEqual(value.cuePoints, baseline.cuePoints))
				payload.cuePoints = value.cuePoints;
			if (trimmedNotEqual(value.audioName, baseline.audioName))
				payload.audioName = value.audioName.trim();
			if (trimmedNotEqual(value.imageUrl, baseline.imageUrl))
				payload.imageUrl = value.imageUrl.trim();
			if (trimmedNotEqual(value.note, baseline.note))
				payload.note = value.note.trim();
			if (canonicalJson(value.items) !== canonicalJson(baseline.questions))
				payload.questions = value.items;
			if (
				canonicalJson(value.optionBank) !== canonicalJson(baseline.optionBank)
			)
				payload.optionBank = value.optionBank;
			if (writingChanged) payload.writing = nextW;

			// Capture payload cho reconcile (phase 3) TRƯỚC run: đầu hàm đã
			// early-return khi submitBlocked nên lượt bấm bị chặn không bao
			// giờ chạm ref. Payload chuẩn hoá qua cùng schema server dùng lúc
			// ghi (trim câu/đáp án, fill alts mặc định) để đối chiếu snapshot
			// sau reconcile không lệch do chuẩn hoá (#630 I-1).
			const parsed = assignmentPromptUpdateSchema.safeParse(payload);
			lastSubmittedRef.current = {
				promptId: existingPrompt.id,
				payload: (parsed.success ? parsed.data : payload) as Record<
					string,
					unknown
				>,
			};
			result = await submit.run({
				type: "update-assignment-prompt",
				promptId: existingPrompt.id,
				payload,
			});
		} else {
			result = await submit.run({
				type: "create-assignment-prompt",
				payload: {
					skill: value.skill as
						| "writing"
						| "reading"
						| "listening"
						| "speaking"
						| "grammar"
						| "vocabulary",
					part: value.part,
					type: value.type,
					title: value.title.trim(),
					band: (ASSIGNMENT_BANDS as readonly string[]).includes(value.band)
						? (value.band as AssignmentBand)
						: DEFAULT_ASSIGNMENT_BAND,
					source: value.source.trim(),
					prompt: value.prompt.trim(),
					passage: value.passage.trim(),
					intro: value.intro,
					transcript: value.transcript,
					cueTopic: value.cueTopic.trim(),
					cuePoints: value.cuePoints,
					audioName: value.audioName.trim(),
					imageUrl: value.imageUrl.trim(),
					questions: value.items,
					optionBank: value.optionBank,
					note: value.note.trim(),
					status,
					...(value.writing
						? {
								writing: {
									part: value.writing.part,
									type: value.writing.type,
									prompt: value.writing.prompt.trim(),
								},
							}
						: {}),
				},
			});
		}
		// The write may be saved on refreshed/committed and may-or-may-not on
		// outcome-unknown — the draft must not resurrect in any of those. A
		// definite-failure (4xx) provably did NOT save: keep the draft.
		// Suspend autosave first so a timer already queued cannot rewrite a
		// stale draft after the clear (#980).
		const saveAccepted =
			!isEditing &&
			(result?.kind === "refreshed" ||
				result?.kind === "committed" ||
				result?.kind === "outcome-unknown");
		if (saveAccepted) {
			draftSuspendedRef.current = true;
			clearAssignmentDraft();
		}
		if (
			result?.kind === "refreshed" ||
			(!isEditing && result?.kind === "committed")
		)
			setSaved({
				title: value.title.trim(),
				status,
				skill: value.skill,
				part: value.part,
				type: value.type,
				band: value.band,
				source: value.source,
				audioName: value.audioName,
				questions: value.items,
			});
	}
	async function handleReconcile() {
		const applied = await submit.reconcile();
		if (!applied) return;
		if (saved) return;
		if (!isEditing) {
			draftSuspendedRef.current = true;
			clearAssignmentDraft();
			const snapshot = queryClient?.getQueryData(kernelQueryKey) as
				| KernelSnapshot
				| undefined;
			const prompts = snapshot?.assignmentPrompts ?? data.assignmentPrompts;
			const row = prompts.find(
				(prompt) =>
					prompt.title === value.title.trim() && prompt.skill === value.skill,
			);
			if (!row) {
				submit.setError(
					"Đã tải lại dữ liệu nhưng chưa xác nhận được đề mới trong ngân hàng.",
				);
				return;
			}
			setSaved({
				title: row.title,
				status: row.status === "ready" ? "ready" : "draft",
				skill: row.skill ?? "writing",
				part: row.part ?? row.task,
				type: row.type ?? row.genre,
				band: row.band,
				source: row.source,
				audioName: row.audioName ?? "",
				questions: row.questions ?? [],
			});
			return;
		}
		// Edit mode (#630): "Đã cập nhật" chỉ khi snapshot mới thực sự chứa
		// đúng payload đã submit — snapshot stale (ghi chưa xuống server)
		// phải giữ form và báo teacher lưu lại, không flip sang màn thành công.
		const submitted = lastSubmittedRef.current;
		const snapshot = queryClient?.getQueryData(kernelQueryKey) as
			| KernelSnapshot
			| undefined;
		const row = submitted
			? snapshot?.assignmentPrompts.find((p) => p.id === submitted.promptId)
			: undefined;
		if (
			!submitted ||
			!row ||
			!editSubmissionPersisted(row, submitted.payload)
		) {
			submit.setError(
				"Đã tải lại dữ liệu nhưng thay đổi của bạn chưa được lưu. Vui lòng lưu lại.",
			);
			return;
		}
		setSaved({
			title: row.title,
			status: row.status === "ready" ? "ready" : "draft",
			skill: row.skill ?? "writing",
			part: row.part ?? row.task,
			type: row.type ?? row.genre,
			band: row.band,
			source: row.source,
			audioName: row.audioName ?? "",
			questions: row.questions ?? [],
		});
	}
	if (promptId && !existingPrompt) {
		return (
			<div>
				<PageHead
					title="Chỉnh sửa đề bài"
					lead="Không tìm thấy đề bài được yêu cầu trong ngân hàng đề."
				/>
				<Card variant="white" className="mx-auto max-w-xl p-8 text-center">
					<h2 className="font-semibold text-lg">Không tìm thấy đề này.</h2>
					<p className="mx-auto mt-2 max-w-md text-muted-foreground text-sm">
						Đề có thể đã bị xóa khỏi ngân hàng. Quay lại danh sách để chọn đề
						khác.
					</p>
					<div className="mt-6 flex justify-center">
						<Button
							variant="secondary"
							onClick={() => navigate({ to: "/assignments" })}
						>
							Quay lại danh sách
						</Button>
					</div>
				</Card>
			</div>
		);
	}

	return (
		<div>
			<nav
				aria-label="Breadcrumb"
				className="mb-3 flex items-center gap-2 text-muted-foreground text-xs"
			>
				<Link
					to="/assignments"
					className="underline-offset-[3px] transition-colors hover:text-primary hover:underline"
				>
					Bài tập
				</Link>
				<span aria-hidden="true">›</span>
				<span>{isEditing ? "Chỉnh sửa" : "Tạo mới"}</span>
			</nav>
			<PageHead
				title={isEditing ? "Chỉnh sửa đề bài" : "Thêm đề vào ngân hàng"}
				lead={
					isEditing
						? "Sửa nội dung đề Writing, Reading, Listening hoặc Speaking. Lưu thay đổi vào ngân hàng đề."
						: "Soạn đề Writing, Reading, Listening hoặc Speaking theo phần thi IELTS. Reading và Listening khóa đáp án để chấm tự động. Đề lưu ngân hàng; giao lớp ở trang Lớp học."
				}
			/>
			{bannerOpen && !saved && (
				<div
					role="status"
					className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-md rounded-md bg-muted px-3 py-2"
				>
					<span className="text-xs">
						Đã phục hồi bản nháp — kiểm tra rồi tiếp tục, hoặc Hủy để soạn mới.
					</span>
					<span className="flex gap-2">
						<Button
							type="button"
							size="sm"
							variant="ghost"
							onClick={discardDraftBanner}
						>
							Hủy
						</Button>
						<Button type="button" size="sm" onClick={acceptDraftBanner}>
							Tiếp tục
						</Button>
					</span>
				</div>
			)}
			{saved ? (
				<>
					{submit.notice && (
						<KernelSubmitNotice
							notice={submit.notice}
							onReconcile={handleReconcile}
							disabled={submit.saving}
							className="mb-3 max-w-2xl"
						/>
					)}
					<CreateSuccessCard
						{...saved}
						isEditing={isEditing}
						onCreateAnother={resetAll}
					/>
				</>
			) : (
				<form onSubmit={handleSubmit} noValidate>
					<PromptComposer
						value={value}
						errors={fieldErrors}
						showErrors={showErrors}
						status={status}
						lockPart={isEditing}
						allowWriting={true}
						onFieldChange={handleFieldChange}
					/>
					<div className="sticky bottom-0 z-20 mt-5 border-border border-t bg-background/95 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-sm backdrop-blur">
						{showErrors && !canSave && (
							<div
								role="alert"
								data-testid="assignment-save-missing-alert"
								className="mb-2.5 max-h-36 overflow-y-auto rounded-md border border-destructive/30 bg-destructive/10 p-2.5 text-destructive text-xs"
							>
								<p className="font-semibold">
									Cần hoàn thiện trước khi lưu ({missingRequirements.length}{" "}
									mục):
								</p>
								<ul className="mt-1 list-inside list-disc space-y-0.5">
									{missingRequirements.map((req) => (
										<li key={req.id}>
											{req.fieldId ? (
												<button
													type="button"
													className="text-left underline hover:opacity-80"
													onClick={() => {
														if (req.fieldId) focusField(req.fieldId);
													}}
												>
													{req.label}
												</button>
											) : (
												req.label
											)}
										</li>
									))}
								</ul>
							</div>
						)}
						{submit.notice && (
							<KernelSubmitNotice
								notice={submit.notice}
								onReconcile={handleReconcile}
								disabled={submit.saving}
								className="mb-2"
							/>
						)}
						{submit.error && (
							<p role="alert" className="mb-2 text-destructive text-xs">
								{submit.error}
							</p>
						)}
						<div className="flex flex-wrap items-center justify-between gap-3">
							<div className="flex flex-col">
								<strong className="text-sm">{actionCopy.title}</strong>
								<span className="text-muted-foreground text-xs">
									{actionCopy.sub}
								</span>
							</div>
							<div className="flex flex-col gap-1.5">
								<span className="text-muted-foreground text-xs">
									Trạng thái
								</span>
								<ChipFilter
									options={["Bản nháp", "Sẵn sàng giao"]}
									value={status === "draft" ? "Bản nháp" : "Sẵn sàng giao"}
									onChange={(label) =>
										setStatus(label === "Bản nháp" ? "draft" : "ready")
									}
								/>
							</div>
							<div className="flex flex-wrap gap-2">
								<Button
									type="button"
									variant="secondary"
									disabled={submit.saving}
									onClick={() => {
										savePreviewDraft({
											...previewDraftFrom(value, status),
											promptId:
												isEditing && existingPrompt
													? existingPrompt.id
													: undefined,
										});
										navigate({ to: "/assignments/preview" });
									}}
								>
									Xem trước
								</Button>
								<Button
									type="button"
									variant="secondary"
									onClick={() => {
										if (isEditing) {
											navigate({ to: "/assignments" });
											return;
										}
										if (composerDraftHasContent(value) || bannerOpen) {
											setPendingConfirm({ kind: "discard" });
											return;
										}
										resetAll();
									}}
									disabled={submit.saving}
								>
									Hủy
								</Button>
								<Button type="submit" disabled={submit.saving}>
									{submit.saving
										? "Đang lưu…"
										: status === "draft"
											? "Lưu bản nháp"
											: isEditing
												? "Lưu thay đổi"
												: "Lưu vào ngân hàng"}
								</Button>
							</div>
						</div>
					</div>
				</form>
			)}
			<ConfirmDialog
				open={pendingConfirm !== null}
				title={
					pendingConfirm?.kind === "structural"
						? "Đổi nội dung đã soạn?"
						: "Hủy bài đang soạn?"
				}
				description={
					pendingConfirm?.kind === "structural"
						? pendingConfirm.message
						: "Nội dung chưa lưu vào ngân hàng sẽ mất."
				}
				confirmLabel={
					pendingConfirm?.kind === "structural" ? "Tiếp tục" : "Hủy bài"
				}
				tone={pendingConfirm?.kind === "discard" ? "danger" : "primary"}
				onClose={() => setPendingConfirm(null)}
				onConfirm={() => {
					const pending = pendingConfirm;
					setPendingConfirm(null);
					if (!pending) return;
					if (pending.kind === "discard") {
						resetAll();
						return;
					}
					setValue((current) =>
						applyComposerFieldChange(current, pending.patch),
					);
				}}
			/>
		</div>
	);
}
