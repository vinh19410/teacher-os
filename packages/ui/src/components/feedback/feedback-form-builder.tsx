import {
	type AdminFeedbackFormCreateInput,
	type AdminFeedbackFormDetail,
	type AdminFeedbackFormUpdateInput,
	type AdminFeedbackTargetOrgItem,
	FEEDBACK_EMPTY_ACTIVE_FORM_MESSAGE,
	FEEDBACK_LIMITS,
	FEEDBACK_QUESTION_TYPES,
	type FeedbackFormStatus,
	type FeedbackQuestionInput,
	type FeedbackQuestionOption,
	type FeedbackQuestionType,
	type FeedbackQuestionView,
	hasDisallowedMultiLineControlChars,
	hasFeedbackControlOrBidiChars,
} from "@teacher-os/api/feedback-contracts";
import { useFeedbackWords } from "@teacher-os/ui/components/feedback/feedback-client";
import { FeedbackLivePreview } from "@teacher-os/ui/components/feedback/feedback-live-preview";
import {
	QUESTION_TYPE_LABELS,
	useMediaQuery,
} from "@teacher-os/ui/components/feedback/feedback-ui-utils";
import { Button } from "@teacher-os/ui/components/web-kit/button";
import { Card } from "@teacher-os/ui/components/web-kit/card";
import {
	Field,
	Input,
	Select,
	Textarea,
} from "@teacher-os/ui/components/web-kit/field";
import { cn } from "@teacher-os/ui/lib/utils";
import {
	AlertTriangle,
	ArrowDown,
	ArrowUp,
	Circle,
	Copy,
	Plus,
	Square,
	Star,
	Trash2,
	X,
} from "lucide-react";
import { useRef, useState } from "react";

export interface FeedbackDraftQuestion {
	id: string;
	type: FeedbackQuestionType;
	label: string;
	description: string;
	required: boolean;
	options: FeedbackQuestionOption[];
	minLabel: string;
	maxLabel: string;
	placeholder: string;
	maxLength: number;
}

export interface FeedbackDraftState {
	orgId: string | null;
	title: string;
	description: string;
	allowSkip: boolean;
	questions: FeedbackDraftQuestion[];
}

export interface FeedbackBuilderValidationErrors {
	title?: string;
	description?: string;
	questionsBanner?: string;
	byQuestionId: Record<
		string,
		{
			label?: string;
			options?: string;
			optionByIndex?: Record<number, string>;
			rating?: string;
			textarea?: string;
		}
	>;
}

const DEFAULT_OPTIONS_FACTORY = (): FeedbackQuestionOption[] => [
	{ id: crypto.randomUUID(), label: "" },
	{ id: crypto.randomUUID(), label: "" },
];

export function createBlankQuestion(
	type: FeedbackQuestionType,
): FeedbackDraftQuestion {
	return {
		id: crypto.randomUUID(),
		type,
		label: "",
		description: "",
		required: true,
		options:
			type === "single_choice" || type === "multiple_choice"
				? DEFAULT_OPTIONS_FACTORY()
				: [],
		minLabel: type === "rating" ? "Rất chưa hài lòng" : "",
		maxLabel: type === "rating" ? "Rất hài lòng" : "",
		placeholder: "",
		maxLength: FEEDBACK_LIMITS.TEXTAREA_DEFAULT_MAX,
	};
}

export function createEmptyDraft(
	orgId: string | null = null,
): FeedbackDraftState {
	return {
		orgId,
		title: "",
		description: "",
		allowSkip: true,
		questions: [],
	};
}

export function draftFromFormDetail(
	detail: AdminFeedbackFormDetail,
): FeedbackDraftState {
	return {
		orgId: detail.orgId,
		title: detail.title,
		description: detail.description,
		allowSkip: detail.allowSkip,
		questions: detail.questions.map((q) => ({
			id: q.id,
			type: q.type,
			label: q.label,
			description: q.description,
			required: q.required,
			options:
				q.type === "single_choice" || q.type === "multiple_choice"
					? q.options.map((opt) => ({ ...opt }))
					: [],
			minLabel: q.type === "rating" ? q.minLabel : "",
			maxLabel: q.type === "rating" ? q.maxLabel : "",
			placeholder: q.type === "textarea" ? q.placeholder : "",
			maxLength:
				q.type === "textarea"
					? q.maxLength
					: FEEDBACK_LIMITS.TEXTAREA_DEFAULT_MAX,
		})),
	};
}

export function draftQuestionToView(
	q: FeedbackDraftQuestion,
	position: number,
): FeedbackQuestionView {
	if (q.type === "single_choice" || q.type === "multiple_choice") {
		return {
			id: q.id,
			position,
			type: q.type,
			label: q.label,
			description: q.description,
			required: q.required,
			options: q.options,
		};
	}
	if (q.type === "rating") {
		return {
			id: q.id,
			position,
			type: "rating",
			label: q.label,
			description: q.description,
			required: q.required,
			minLabel: q.minLabel,
			maxLabel: q.maxLabel,
			ratingMin: FEEDBACK_LIMITS.RATING_MIN,
			ratingMax: FEEDBACK_LIMITS.RATING_MAX,
		};
	}
	return {
		id: q.id,
		position,
		type: "textarea",
		label: q.label,
		description: q.description,
		required: q.required,
		placeholder: q.placeholder,
		maxLength: q.maxLength,
	};
}

function serializeDraftQuestion(
	q: FeedbackDraftQuestion,
): FeedbackQuestionInput {
	if (q.type === "single_choice" || q.type === "multiple_choice") {
		return {
			id: q.id,
			type: q.type,
			label: q.label.trim(),
			description: q.description.trim(),
			required: q.required,
			options: q.options.map((opt) => ({
				id: opt.id,
				label: opt.label.trim(),
			})),
		};
	}
	if (q.type === "rating") {
		return {
			id: q.id,
			type: "rating",
			label: q.label.trim(),
			description: q.description.trim(),
			required: q.required,
			minLabel: q.minLabel.trim(),
			maxLabel: q.maxLabel.trim(),
		};
	}
	return {
		id: q.id,
		type: "textarea",
		label: q.label.trim(),
		description: q.description.trim(),
		required: q.required,
		placeholder: q.placeholder.trim(),
		maxLength: q.maxLength,
	};
}

export function draftToCreateInput(
	draft: FeedbackDraftState,
	status: "draft" | "active",
): AdminFeedbackFormCreateInput {
	return {
		orgId: draft.orgId,
		title: draft.title.trim(),
		description: draft.description.trim(),
		allowSkip: draft.allowSkip,
		status,
		questions: draft.questions.map(serializeDraftQuestion),
	};
}

export function draftToUpdateInput(
	draft: FeedbackDraftState,
	expectedVersion: number,
): AdminFeedbackFormUpdateInput {
	return {
		expectedVersion,
		orgId: draft.orgId,
		title: draft.title.trim(),
		description: draft.description.trim(),
		allowSkip: draft.allowSkip,
		questions: draft.questions.map(serializeDraftQuestion),
	};
}

export function areDraftsEqual(
	a: FeedbackDraftState,
	b: FeedbackDraftState,
): boolean {
	if (
		a.orgId !== b.orgId ||
		a.title !== b.title ||
		a.description !== b.description ||
		a.allowSkip !== b.allowSkip ||
		a.questions.length !== b.questions.length
	) {
		return false;
	}
	for (let i = 0; i < a.questions.length; i += 1) {
		const qa = a.questions[i];
		const qb = b.questions[i];
		if (!qa || !qb) return false;
		if (
			qa.id !== qb.id ||
			qa.type !== qb.type ||
			qa.label !== qb.label ||
			qa.description !== qb.description ||
			qa.required !== qb.required ||
			qa.minLabel !== qb.minLabel ||
			qa.maxLabel !== qb.maxLabel ||
			qa.placeholder !== qb.placeholder ||
			qa.maxLength !== qb.maxLength ||
			qa.options.length !== qb.options.length
		) {
			return false;
		}
		for (let j = 0; j < qa.options.length; j += 1) {
			const oa = qa.options[j];
			const ob = qb.options[j];
			if (!oa || !ob || oa.id !== ob.id || oa.label !== ob.label) {
				return false;
			}
		}
	}
	return true;
}

export function validateFeedbackDraft(
	draft: FeedbackDraftState,
	requireQuestions: boolean,
): { ok: boolean; errors: FeedbackBuilderValidationErrors } {
	const errors: FeedbackBuilderValidationErrors = { byQuestionId: {} };
	let ok = true;

	const title = draft.title.trim();
	if (!title) {
		errors.title = "Vui lòng nhập tiêu đề biểu mẫu.";
		ok = false;
	} else if (title.length > FEEDBACK_LIMITS.TITLE_MAX) {
		errors.title = `Tiêu đề tối đa ${FEEDBACK_LIMITS.TITLE_MAX} ký tự.`;
		ok = false;
	} else if (hasFeedbackControlOrBidiChars(title)) {
		errors.title = "Tiêu đề chứa ký tự điều khiển không hợp lệ.";
		ok = false;
	}

	const desc = draft.description.trim();
	if (desc.length > FEEDBACK_LIMITS.DESCRIPTION_MAX) {
		errors.description = `Mô tả tối đa ${FEEDBACK_LIMITS.DESCRIPTION_MAX} ký tự.`;
		ok = false;
	} else if (hasDisallowedMultiLineControlChars(desc)) {
		errors.description = "Mô tả chứa ký tự điều khiển không hợp lệ.";
		ok = false;
	}

	if (
		requireQuestions &&
		draft.questions.length < FEEDBACK_LIMITS.QUESTIONS_MIN
	) {
		errors.questionsBanner = FEEDBACK_EMPTY_ACTIVE_FORM_MESSAGE;
		ok = false;
	} else if (draft.questions.length > FEEDBACK_LIMITS.QUESTIONS_MAX) {
		errors.questionsBanner = `Mỗi biểu mẫu tối đa ${FEEDBACK_LIMITS.QUESTIONS_MAX} câu hỏi.`;
		ok = false;
	}

	for (const q of draft.questions) {
		const qErr: FeedbackBuilderValidationErrors["byQuestionId"][string] = {};
		const qLabel = q.label.trim();
		if (!qLabel) {
			qErr.label = "Vui lòng nhập nội dung câu hỏi.";
			ok = false;
		} else if (qLabel.length > FEEDBACK_LIMITS.QUESTION_LABEL_MAX) {
			qErr.label = `Nội dung câu hỏi tối đa ${FEEDBACK_LIMITS.QUESTION_LABEL_MAX} ký tự.`;
			ok = false;
		} else if (hasFeedbackControlOrBidiChars(qLabel)) {
			qErr.label = "Nội dung câu hỏi chứa ký tự điều khiển không hợp lệ.";
			ok = false;
		}

		if (q.type === "single_choice" || q.type === "multiple_choice") {
			if (q.options.length < FEEDBACK_LIMITS.OPTIONS_MIN) {
				qErr.options = `Cần ít nhất ${FEEDBACK_LIMITS.OPTIONS_MIN} lựa chọn.`;
				ok = false;
			}
			const seen = new Map<string, number>();
			const optionByIndex: Record<number, string> = {};
			for (const [optIdx, opt] of q.options.entries()) {
				const optLabel = opt.label.trim();
				if (!optLabel) {
					optionByIndex[optIdx] = "Vui lòng nhập nội dung lựa chọn.";
					ok = false;
				} else if (optLabel.length > FEEDBACK_LIMITS.OPTION_LABEL_MAX) {
					optionByIndex[optIdx] =
						`Lựa chọn tối đa ${FEEDBACK_LIMITS.OPTION_LABEL_MAX} ký tự.`;
					ok = false;
				} else if (hasFeedbackControlOrBidiChars(optLabel)) {
					optionByIndex[optIdx] =
						"Lựa chọn chứa ký tự điều khiển không hợp lệ.";
					ok = false;
				} else {
					const norm = optLabel.toLowerCase();
					if (seen.has(norm)) {
						optionByIndex[optIdx] = "Nội dung lựa chọn bị trùng lặp.";
						ok = false;
					} else {
						seen.set(norm, optIdx);
					}
				}
			}
			if (Object.keys(optionByIndex).length > 0) {
				qErr.optionByIndex = optionByIndex;
			}
		} else if (q.type === "rating") {
			if (
				hasFeedbackControlOrBidiChars(q.minLabel.trim()) ||
				hasFeedbackControlOrBidiChars(q.maxLabel.trim())
			) {
				qErr.rating = "Nhãn đầu mút chứa ký tự điều khiển không hợp lệ.";
				ok = false;
			}
		} else if (hasFeedbackControlOrBidiChars(q.placeholder.trim())) {
			qErr.textarea = "Gợi ý ô trả lời chứa ký tự điều khiển không hợp lệ.";
			ok = false;
		}

		if (
			qErr.label ||
			qErr.options ||
			qErr.optionByIndex ||
			qErr.rating ||
			qErr.textarea
		) {
			errors.byQuestionId[q.id] = qErr;
		}
	}

	return { ok, errors };
}

function isQuestionBlank(q: FeedbackDraftQuestion): boolean {
	if (q.label.trim().length > 0 || q.description.trim().length > 0) {
		return false;
	}
	if (q.type === "single_choice" || q.type === "multiple_choice") {
		return q.options.every((opt) => opt.label.trim().length === 0);
	}
	return true;
}

export interface FeedbackFormBuilderProps {
	draft: FeedbackDraftState;
	onChange: (next: FeedbackDraftState) => void;
	orgs: AdminFeedbackTargetOrgItem[];
	formStatus?: FeedbackFormStatus;
	responseCount?: number;
	lockedQuestionIds?: ReadonlySet<string>;
	validationErrors?: FeedbackBuilderValidationErrors;
	onDuplicate?: () => void;
	duplicating?: boolean;
	mobilePreviewOpen?: boolean;
	onCloseMobilePreview?: () => void;
}

export function FeedbackFormBuilder({
	draft,
	onChange,
	orgs,
	formStatus,
	responseCount = 0,
	lockedQuestionIds,
	validationErrors,
	onDuplicate,
	duplicating = false,
	mobilePreviewOpen = false,
	onCloseMobilePreview,
}: FeedbackFormBuilderProps) {
	const words = useFeedbackWords();
	const isXl = useMediaQuery("(min-width: 1280px)", true);
	const [pendingDeleteQuestionId, setPendingDeleteQuestionId] = useState<
		string | null
	>(null);
	const [liveAnnouncement, setLiveAnnouncement] = useState("");
	const cachedOptionsByQuestionRef = useRef(
		new Map<string, FeedbackQuestionOption[]>(),
	);
	const promptInputRefs = useRef(new Map<string, HTMLInputElement | null>());
	const optionInputRefs = useRef(new Map<string, HTMLInputElement | null>());
	const addQuestionBarRef = useRef<HTMLButtonElement | null>(null);

	const showOrgSelector = orgs.length > 1;
	const previewQuestions = draft.questions.map((q, idx) =>
		draftQuestionToView(q, idx),
	);

	const updateQuestion = (
		index: number,
		updater: (q: FeedbackDraftQuestion) => FeedbackDraftQuestion,
	) => {
		const nextQuestions = draft.questions.map((q, i) =>
			i === index ? updater(q) : q,
		);
		onChange({ ...draft, questions: nextQuestions });
	};

	const handleChangeType = (index: number, nextType: FeedbackQuestionType) => {
		const current = draft.questions[index];
		if (!current || current.type === nextType) return;
		if (
			current.type === "single_choice" ||
			current.type === "multiple_choice"
		) {
			cachedOptionsByQuestionRef.current.set(current.id, current.options);
		}
		const restoredOptions =
			nextType === "single_choice" || nextType === "multiple_choice"
				? current.options.length >= FEEDBACK_LIMITS.OPTIONS_MIN
					? current.options
					: (cachedOptionsByQuestionRef.current.get(current.id) ??
						DEFAULT_OPTIONS_FACTORY())
				: [];
		updateQuestion(index, (q) => ({
			...q,
			type: nextType,
			options: restoredOptions,
			minLabel:
				nextType === "rating" ? q.minLabel || "Rất chưa hài lòng" : q.minLabel,
			maxLabel:
				nextType === "rating" ? q.maxLabel || "Rất hài lòng" : q.maxLabel,
			maxLength:
				nextType === "textarea"
					? q.maxLength || FEEDBACK_LIMITS.TEXTAREA_DEFAULT_MAX
					: q.maxLength,
		}));
	};

	const handleAddQuestion = (type: FeedbackQuestionType) => {
		if (draft.questions.length >= FEEDBACK_LIMITS.QUESTIONS_MAX) return;
		const nextQ = createBlankQuestion(type);
		const nextQuestions = [...draft.questions, nextQ];
		onChange({ ...draft, questions: nextQuestions });
		setLiveAnnouncement(
			`Đã thêm câu hỏi ${nextQuestions.length}: ${QUESTION_TYPE_LABELS[type]}.`,
		);
		queueMicrotask(() => {
			promptInputRefs.current.get(nextQ.id)?.focus();
		});
	};

	const handleMoveQuestion = (index: number, direction: -1 | 1) => {
		const targetIndex = index + direction;
		if (targetIndex < 0 || targetIndex >= draft.questions.length) return;
		const nextQuestions = [...draft.questions];
		const moved = nextQuestions[index];
		const swapped = nextQuestions[targetIndex];
		if (!moved || !swapped) return;
		nextQuestions[index] = swapped;
		nextQuestions[targetIndex] = moved;
		onChange({ ...draft, questions: nextQuestions });
		setLiveAnnouncement(
			`Đã di chuyển câu ${index + 1} sang vị trí câu ${targetIndex + 1}.`,
		);
	};

	const handleDuplicateQuestion = (index: number) => {
		if (draft.questions.length >= FEEDBACK_LIMITS.QUESTIONS_MAX) return;
		const source = draft.questions[index];
		if (!source) return;
		const cloned: FeedbackDraftQuestion = {
			...source,
			id: crypto.randomUUID(),
			options: source.options.map((opt) => ({
				...opt,
				id: crypto.randomUUID(),
			})),
		};
		const nextQuestions = [
			...draft.questions.slice(0, index + 1),
			cloned,
			...draft.questions.slice(index + 1),
		];
		onChange({ ...draft, questions: nextQuestions });
		setLiveAnnouncement(`Đã nhân bản câu ${index + 1}.`);
		queueMicrotask(() => {
			promptInputRefs.current.get(cloned.id)?.focus();
		});
	};

	const performDeleteQuestion = (index: number) => {
		const target = draft.questions[index];
		if (!target) return;
		const nextQuestions = draft.questions.filter((_, i) => i !== index);
		setPendingDeleteQuestionId(null);
		onChange({ ...draft, questions: nextQuestions });
		setLiveAnnouncement(`Đã xóa câu hỏi ${index + 1}.`);
		queueMicrotask(() => {
			const neighbor = nextQuestions[Math.min(index, nextQuestions.length - 1)];
			if (neighbor) {
				promptInputRefs.current.get(neighbor.id)?.focus();
			} else {
				addQuestionBarRef.current?.focus();
			}
		});
	};

	const handleAddOption = (qIndex: number) => {
		const q = draft.questions[qIndex];
		if (!q || q.options.length >= FEEDBACK_LIMITS.OPTIONS_MAX) return;
		const newOpt: FeedbackQuestionOption = {
			id: crypto.randomUUID(),
			label: "",
		};
		updateQuestion(qIndex, (prev) => ({
			...prev,
			options: [...prev.options, newOpt],
		}));
		queueMicrotask(() => {
			optionInputRefs.current.get(newOpt.id)?.focus();
		});
	};

	const handleRemoveOption = (qIndex: number, optIndex: number) => {
		const q = draft.questions[qIndex];
		if (!q || q.options.length <= FEEDBACK_LIMITS.OPTIONS_MIN) return;
		updateQuestion(qIndex, (prev) => ({
			...prev,
			options: prev.options.filter((_, idx) => idx !== optIndex),
		}));
	};

	const atQuestionLimit =
		draft.questions.length >= FEEDBACK_LIMITS.QUESTIONS_MAX;

	return (
		<div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_400px] xl:items-start 2xl:grid-cols-[minmax(0,1fr)_440px]">
			<div className="flex min-w-0 flex-col gap-5">
				<p className="sr-only" aria-live="polite">
					{liveAnnouncement}
				</p>

				{responseCount > 0 && (
					<div
						role="status"
						data-testid="feedback-builder-guardrail-banner"
						className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warn/60 bg-warn-soft px-4 py-3 text-foreground text-sm"
					>
						<div className="flex min-w-0 flex-1 items-start gap-2.5">
							<AlertTriangle
								aria-hidden="true"
								className="mt-0.5 size-4 shrink-0 text-warn"
							/>
							<p className="leading-relaxed">
								{words.formCapitalized} này{" "}
								{formStatus === "active" ? "đang hoạt động và " : ""}
								đã có <strong className="tabular-nums">{responseCount}</strong>{" "}
								phản hồi. Việc thêm, xóa hoặc đổi lựa chọn sẽ áp dụng cho các
								lượt hiển thị mới; dữ liệu đã nộp trước đó vẫn giữ nguyên và các
								câu hỏi cũ được khóa đổi loại câu.
							</p>
						</div>
						{onDuplicate && (
							<Button
								type="button"
								variant="outline"
								size="sm"
								disabled={duplicating}
								onClick={onDuplicate}
							>
								<Copy aria-hidden="true" className="size-3.5" />
								{duplicating ? "Đang nhân bản…" : "Nhân bản thành bản nháp"}
							</Button>
						)}
					</div>
				)}

				<Card className="flex flex-col gap-4 p-5">
					<h2 className="font-semibold text-base text-foreground">
						Thông tin chung
					</h2>

					<Field
						label={`Tiêu đề ${words.form} *`}
						required
						error={validationErrors?.title}
						help={`${draft.title.length}/${FEEDBACK_LIMITS.TITLE_MAX} ký tự`}
					>
						<Input
							data-testid="feedback-title-input"
							value={draft.title}
							maxLength={FEEDBACK_LIMITS.TITLE_MAX}
							placeholder="Ví dụ: Khảo sát chất lượng sau buổi học thứ 3"
							onChange={(event) =>
								onChange({ ...draft, title: event.target.value })
							}
						/>
					</Field>

					<Field
						label="Mô tả mở đầu"
						error={validationErrors?.description}
						help={`${draft.description.length}/${FEEDBACK_LIMITS.DESCRIPTION_MAX} ký tự`}
					>
						<Textarea
							data-testid="feedback-description-input"
							value={draft.description}
							maxLength={FEEDBACK_LIMITS.DESCRIPTION_MAX}
							placeholder="Lời nhắn ngắn gửi học viên trước khi trả lời các câu hỏi (tuỳ chọn)…"
							onChange={(event) =>
								onChange({ ...draft, description: event.target.value })
							}
						/>
					</Field>

					{showOrgSelector && (
						<Field
							label="Tổ chức áp dụng"
							help="Chọn “Toàn hệ thống” nếu muốn dùng chung cho tất cả cơ sở."
						>
							<Select
								data-testid="feedback-org-select"
								value={draft.orgId ?? ""}
								onChange={(event) =>
									onChange({
										...draft,
										orgId: event.target.value || null,
									})
								}
							>
								<option value="">Toàn hệ thống (Tất cả tổ chức)</option>
								{orgs.map((org) => (
									<option key={org.id} value={org.id}>
										{org.name}
									</option>
								))}
							</Select>
						</Field>
					)}

					<div className="flex items-start justify-between gap-4 rounded-lg border bg-muted/30 p-3.5">
						<div className="min-w-0 flex-1 space-y-1">
							<label
								htmlFor="feedback-allow-skip-switch"
								className="block font-medium text-foreground text-sm"
							>
								Cho phép học viên bỏ qua hoàn toàn
							</label>
							<p className="text-muted-foreground text-xs leading-relaxed">
								Khi bật: ngoài nút “Để sau” (nhắc lại vào lần đăng nhập kế
								tiếp), {words.popup} sẽ có thêm nút “Bỏ qua” để học viên đóng
								hẳn đợt khảo sát này.
							</p>
						</div>
						<button
							id="feedback-allow-skip-switch"
							type="button"
							role="switch"
							aria-checked={draft.allowSkip}
							data-testid="feedback-allow-skip-switch"
							onClick={() =>
								onChange({ ...draft, allowSkip: !draft.allowSkip })
							}
							className={cn(
								"relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors duration-150 focus-visible:shadow-[var(--focus-ring)]",
								draft.allowSkip
									? "border-primary bg-primary"
									: "border-input bg-muted",
							)}
						>
							<span
								aria-hidden="true"
								className={cn(
									"inline-block size-4 rounded-full bg-background shadow-xs transition-transform duration-150",
									draft.allowSkip ? "translate-x-5" : "translate-x-1",
								)}
							/>
						</button>
					</div>
				</Card>

				<section aria-label="Danh sách câu hỏi" className="flex flex-col gap-4">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<h2 className="font-semibold text-base text-foreground">
							Câu hỏi ({draft.questions.length}/{FEEDBACK_LIMITS.QUESTIONS_MAX})
						</h2>
						<span className="text-muted-foreground text-xs">
							{draft.questions.length === 0
								? "Có thể lưu bản nháp khi chưa có câu hỏi; cần ít nhất 1 câu để kích hoạt."
								: "Sắp xếp thứ tự hiển thị bằng nút lên / xuống."}
						</span>
					</div>

					{validationErrors?.questionsBanner && (
						<div
							role="alert"
							className="rounded-xl border border-destructive/40 bg-destructive-soft px-4 py-3 text-foreground text-sm"
						>
							{validationErrors.questionsBanner ===
							FEEDBACK_EMPTY_ACTIVE_FORM_MESSAGE
								? `${words.formCapitalized} cần ít nhất 1 câu hỏi hợp lệ trước khi kích hoạt.`
								: validationErrors.questionsBanner}
						</div>
					)}

					{draft.questions.map((q, index) => {
						const qErr = validationErrors?.byQuestionId[q.id];
						const isTypeLocked =
							responseCount > 0 && Boolean(lockedQuestionIds?.has(q.id));
						const isConfirmingDelete = pendingDeleteQuestionId === q.id;

						return (
							<Card
								key={q.id}
								data-testid={`feedback-builder-question-${index}`}
								data-question-type={q.type}
								className="flex flex-col gap-4 p-5"
							>
								<div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
									<div className="flex flex-wrap items-center gap-2">
										<span className="rounded-md bg-muted px-2 py-1 font-mono text-foreground text-xs">
											Câu {index + 1}
										</span>
										<Select
											aria-label={`Loại câu hỏi ${index + 1}`}
											data-testid={`feedback-question-type-${index}`}
											value={q.type}
											disabled={isTypeLocked}
											title={
												isTypeLocked
													? "Không thể đổi loại câu hỏi đã có dữ liệu phản hồi"
													: undefined
											}
											onChange={(event) =>
												handleChangeType(
													index,
													event.target.value as FeedbackQuestionType,
												)
											}
											className="h-9 w-auto min-w-[11rem]"
										>
											{FEEDBACK_QUESTION_TYPES.map((t) => (
												<option key={t} value={t}>
													{QUESTION_TYPE_LABELS[t]}
												</option>
											))}
										</Select>
										{isTypeLocked && (
											<span className="text-muted-foreground text-xs">
												Đã khóa loại câu
											</span>
										)}
									</div>

									<div className="flex flex-wrap items-center gap-1.5">
										<label className="mr-1 inline-flex min-h-9 cursor-pointer items-center gap-1.5 text-foreground text-xs">
											<input
												type="checkbox"
												checked={q.required}
												aria-label={`Câu ${index + 1} bắt buộc`}
												data-testid={`feedback-question-required-${index}`}
												onChange={(event) =>
													updateQuestion(index, (prev) => ({
														...prev,
														required: event.target.checked,
													}))
												}
												className="size-4 rounded border-input accent-primary"
											/>
											<span>Bắt buộc</span>
										</label>

										<Button
											type="button"
											variant="outline"
											size="sm"
											aria-label={`Di chuyển câu ${index + 1} lên`}
											data-testid={`feedback-question-move-up-${index}`}
											disabled={index === 0}
											onClick={() => handleMoveQuestion(index, -1)}
											className="min-h-11 min-w-11 px-2 sm:min-h-8 sm:min-w-8"
										>
											<ArrowUp aria-hidden="true" className="size-3.5" />
										</Button>
										<Button
											type="button"
											variant="outline"
											size="sm"
											aria-label={`Di chuyển câu ${index + 1} xuống`}
											data-testid={`feedback-question-move-down-${index}`}
											disabled={index === draft.questions.length - 1}
											onClick={() => handleMoveQuestion(index, 1)}
											className="min-h-11 min-w-11 px-2 sm:min-h-8 sm:min-w-8"
										>
											<ArrowDown aria-hidden="true" className="size-3.5" />
										</Button>
										<Button
											type="button"
											variant="outline"
											size="sm"
											aria-label={`Nhân bản câu ${index + 1}`}
											disabled={atQuestionLimit}
											onClick={() => handleDuplicateQuestion(index)}
											className="min-h-11 min-w-11 px-2 sm:min-h-8 sm:min-w-8"
										>
											<Copy aria-hidden="true" className="size-3.5" />
										</Button>
										<Button
											type="button"
											variant="ghost"
											size="sm"
											aria-label={`Xóa câu ${index + 1}`}
											data-testid={`feedback-question-delete-${index}`}
											onClick={() => {
												if (isQuestionBlank(q)) {
													performDeleteQuestion(index);
												} else {
													setPendingDeleteQuestionId(q.id);
												}
											}}
											className="min-h-11 min-w-11 px-2 text-destructive hover:bg-destructive-soft hover:text-foreground sm:min-h-8 sm:min-w-8"
										>
											<Trash2 aria-hidden="true" className="size-3.5" />
										</Button>
									</div>
								</div>

								{isConfirmingDelete && (
									<div
										role="alertdialog"
										aria-label={`Xác nhận xóa câu hỏi ${index + 1}`}
										className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive-soft px-3 py-2.5 text-foreground text-sm"
									>
										<span>Xóa câu hỏi {index + 1}?</span>
										<div className="flex items-center gap-2">
											<Button
												type="button"
												variant="outline"
												size="sm"
												onClick={() => setPendingDeleteQuestionId(null)}
											>
												Giữ lại
											</Button>
											<Button
												type="button"
												variant="destructive"
												size="sm"
												onClick={() => performDeleteQuestion(index)}
											>
												Xóa câu
											</Button>
										</div>
									</div>
								)}

								<Field label="Nội dung câu hỏi *" required error={qErr?.label}>
									<Input
										ref={(node) => {
											promptInputRefs.current.set(q.id, node);
										}}
										data-testid={`feedback-question-prompt-${index}`}
										value={q.label}
										maxLength={FEEDBACK_LIMITS.QUESTION_LABEL_MAX}
										placeholder="Nhập câu hỏi dành cho học viên…"
										onChange={(event) =>
											updateQuestion(index, (prev) => ({
												...prev,
												label: event.target.value,
											}))
										}
									/>
								</Field>

								<Field label="Ghi chú câu hỏi (tuỳ chọn)">
									<Input
										value={q.description}
										maxLength={FEEDBACK_LIMITS.QUESTION_DESC_MAX}
										placeholder="Gợi ý ngắn giúp học viên hiểu rõ hơn…"
										onChange={(event) =>
											updateQuestion(index, (prev) => ({
												...prev,
												description: event.target.value,
											}))
										}
									/>
								</Field>

								{(q.type === "single_choice" ||
									q.type === "multiple_choice") && (
									<div className="space-y-2.5">
										<div className="flex items-center justify-between gap-2">
											<span className="font-medium text-foreground text-xs">
												Các lựa chọn ({q.options.length}/
												{FEEDBACK_LIMITS.OPTIONS_MAX})
											</span>
											{q.type === "multiple_choice" && (
												<span className="text-muted-foreground text-xs">
													Học viên được chọn nhiều hơn một đáp án.
												</span>
											)}
										</div>
										{qErr?.options && (
											<p role="alert" className="text-destructive text-xs">
												{qErr.options}
											</p>
										)}
										<div className="space-y-2">
											{q.options.map((opt, optIdx) => {
												const optErr = qErr?.optionByIndex?.[optIdx];
												const isLast = optIdx === q.options.length - 1;
												return (
													<div key={opt.id} className="space-y-1">
														<div className="flex items-center gap-2">
															<span
																aria-hidden="true"
																className="shrink-0 text-muted-foreground"
															>
																{q.type === "single_choice" ? (
																	<Circle className="size-4" />
																) : (
																	<Square className="size-4" />
																)}
															</span>
															<Input
																ref={(node) => {
																	optionInputRefs.current.set(opt.id, node);
																}}
																aria-label={`Câu ${index + 1} lựa chọn ${optIdx + 1}`}
																data-testid={`feedback-question-${index}-option-${optIdx}`}
																value={opt.label}
																maxLength={FEEDBACK_LIMITS.OPTION_LABEL_MAX}
																placeholder={`Lựa chọn ${optIdx + 1}`}
																aria-invalid={optErr ? true : undefined}
																onKeyDown={(event) => {
																	if (
																		event.key === "Enter" &&
																		isLast &&
																		q.options.length <
																			FEEDBACK_LIMITS.OPTIONS_MAX
																	) {
																		event.preventDefault();
																		handleAddOption(index);
																	}
																}}
																onChange={(event) => {
																	const nextVal = event.target.value;
																	updateQuestion(index, (prev) => ({
																		...prev,
																		options: prev.options.map((o, i) =>
																			i === optIdx
																				? { ...o, label: nextVal }
																				: o,
																		),
																	}));
																}}
															/>
															<Button
																type="button"
																variant="ghost"
																size="sm"
																aria-label={`Xóa lựa chọn ${optIdx + 1}`}
																disabled={
																	q.options.length <=
																	FEEDBACK_LIMITS.OPTIONS_MIN
																}
																onClick={() =>
																	handleRemoveOption(index, optIdx)
																}
																className="min-h-11 min-w-11 shrink-0 px-2 text-muted-foreground hover:bg-destructive-soft hover:text-foreground sm:min-h-8 sm:min-w-8"
															>
																<X aria-hidden="true" className="size-4" />
															</Button>
														</div>
														{optErr && (
															<p
																role="alert"
																className="pl-6 text-destructive text-xs"
															>
																{optErr}
															</p>
														)}
													</div>
												);
											})}
										</div>
										{q.options.length < FEEDBACK_LIMITS.OPTIONS_MAX && (
											<Button
												type="button"
												variant="outline"
												size="sm"
												data-testid={`feedback-question-${index}-add-option`}
												onClick={() => handleAddOption(index)}
											>
												<Plus aria-hidden="true" className="size-3.5" />
												Thêm lựa chọn
											</Button>
										)}
									</div>
								)}

								{q.type === "rating" && (
									<div className="space-y-3">
										<div
											aria-hidden="true"
											className="flex items-center gap-1.5 text-warn"
										>
											{[1, 2, 3, 4, 5].map((star) => (
												<Star key={star} className="size-5 fill-warn" />
											))}
										</div>
										<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
											<Field label="Nhãn mức 1 sao (tuỳ chọn)">
												<Input
													value={q.minLabel}
													maxLength={FEEDBACK_LIMITS.RATING_LABEL_MAX}
													placeholder="Rất chưa hài lòng"
													onChange={(event) =>
														updateQuestion(index, (prev) => ({
															...prev,
															minLabel: event.target.value,
														}))
													}
												/>
											</Field>
											<Field label="Nhãn mức 5 sao (tuỳ chọn)">
												<Input
													value={q.maxLabel}
													maxLength={FEEDBACK_LIMITS.RATING_LABEL_MAX}
													placeholder="Rất hài lòng"
													onChange={(event) =>
														updateQuestion(index, (prev) => ({
															...prev,
															maxLabel: event.target.value,
														}))
													}
												/>
											</Field>
										</div>
										{qErr?.rating && (
											<p role="alert" className="text-destructive text-xs">
												{qErr.rating}
											</p>
										)}
									</div>
								)}

								{q.type === "textarea" && (
									<div className="space-y-2">
										<div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_160px]">
											<Field label="Gợi ý trong ô trả lời (placeholder)">
												<Input
													value={q.placeholder}
													maxLength={FEEDBACK_LIMITS.TEXTAREA_PLACEHOLDER_MAX}
													placeholder="Chia sẻ thêm cảm nhận hoặc góp ý của bạn…"
													onChange={(event) =>
														updateQuestion(index, (prev) => ({
															...prev,
															placeholder: event.target.value,
														}))
													}
												/>
											</Field>
											<Field label="Giới hạn ký tự">
												<Select
													value={String(q.maxLength)}
													onChange={(event) =>
														updateQuestion(index, (prev) => ({
															...prev,
															maxLength: Number.parseInt(
																event.target.value,
																10,
															),
														}))
													}
												>
													<option value="500">500 ký tự</option>
													<option value="1000">1.000 ký tự</option>
													<option value="2000">2.000 ký tự</option>
												</Select>
											</Field>
										</div>
										{qErr?.textarea && (
											<p role="alert" className="text-destructive text-xs">
												{qErr.textarea}
											</p>
										)}
									</div>
								)}
							</Card>
						);
					})}

					<div className="flex flex-col gap-3 rounded-xl border border-input border-dashed bg-muted/20 p-4">
						<span className="font-medium text-foreground text-sm">
							Thêm câu hỏi mới:
						</span>
						<div className="flex flex-wrap gap-2">
							<Button
								ref={addQuestionBarRef}
								type="button"
								variant="outline"
								size="sm"
								disabled={atQuestionLimit}
								data-testid="feedback-add-question-single_choice"
								onClick={() => handleAddQuestion("single_choice")}
								className="min-h-11 sm:min-h-9"
							>
								+ Chọn 1 đáp án
							</Button>
							<Button
								type="button"
								variant="outline"
								size="sm"
								disabled={atQuestionLimit}
								data-testid="feedback-add-question-multiple_choice"
								onClick={() => handleAddQuestion("multiple_choice")}
								className="min-h-11 sm:min-h-9"
							>
								+ Chọn nhiều
							</Button>
							<Button
								type="button"
								variant="outline"
								size="sm"
								disabled={atQuestionLimit}
								data-testid="feedback-add-question-rating"
								onClick={() => handleAddQuestion("rating")}
								className="min-h-11 sm:min-h-9"
							>
								+ Đánh giá 1–5 sao
							</Button>
							<Button
								type="button"
								variant="outline"
								size="sm"
								disabled={atQuestionLimit}
								data-testid="feedback-add-question-textarea"
								onClick={() => handleAddQuestion("textarea")}
								className="min-h-11 sm:min-h-9"
							>
								+ Tự luận
							</Button>
						</div>
					</div>
				</section>
			</div>

			{isXl ? (
				<aside
					aria-label={`Xem trước ${words.popup} học viên`}
					className="xl:sticky xl:top-6"
				>
					<FeedbackLivePreview
						title={draft.title}
						description={draft.description}
						allowSkip={draft.allowSkip}
						questions={previewQuestions}
						mode="inline"
					/>
				</aside>
			) : (
				<FeedbackLivePreview
					title={draft.title}
					description={draft.description}
					allowSkip={draft.allowSkip}
					questions={previewQuestions}
					mode="modal"
					open={mobilePreviewOpen}
					onCloseModal={onCloseMobilePreview}
				/>
			)}
		</div>
	);
}
