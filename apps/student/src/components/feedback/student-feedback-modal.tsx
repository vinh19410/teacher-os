import {
	FEEDBACK_LIMITS,
	type FeedbackQuestionView,
	hasDisallowedMultiLineControlChars,
	type StudentFeedbackAnswerInput,
	type StudentFeedbackPendingItem,
} from "@teacher-os/api/feedback-contracts";
import { Button } from "@teacher-os/ui/components/button";
import { Textarea } from "@teacher-os/ui/components/textarea";
import { Check, CheckCircle2, MessageSquareText, Star, X } from "lucide-react";
import {
	type KeyboardEvent,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
} from "react";
import { cn } from "@/lib/cn";

export type StudentFeedbackAnswerDraft =
	| { type: "single_choice"; optionId: string }
	| { type: "multiple_choice"; optionIds: string[] }
	| { type: "rating"; rating: number }
	| { type: "textarea"; text: string };

export interface StudentFeedbackModalProps {
	open: boolean;
	item: StudentFeedbackPendingItem | null;
	queuePosition: number;
	queueTotal: number;
	remainingAfterCurrent: number;
	multiOrg: boolean;
	modalState: "form" | "thank_you";
	initialAnswers?: Record<string, StudentFeedbackAnswerDraft>;
	versionUpdatedNotice?: string | null;
	submitError?: string | null;
	isSubmitting: boolean;
	isDismissing: boolean;
	onAnswersSnapshot?: (
		answers: Record<string, StudentFeedbackAnswerDraft>,
	) => void;
	onSubmit: (answers: StudentFeedbackAnswerInput[]) => void;
	onDefer: () => void;
	onSkip: () => void;
	onContinueNext: () => void;
	onDoneThankYou: () => void;
}

const FOCUSABLE_SELECTOR =
	"button:not([disabled]), [href], input:not([disabled]):not([type='hidden']), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])";

function isElementVisibleForFocus(el: HTMLElement, root: HTMLElement): boolean {
	if (el === document.activeElement) return true;
	if (el.hidden) return false;
	let cur: HTMLElement | null = el;
	while (cur && cur !== root) {
		if (cur.hidden || cur.hasAttribute("inert")) return false;
		if (
			typeof window !== "undefined" &&
			typeof window.getComputedStyle === "function"
		) {
			const style = window.getComputedStyle(cur);
			if (style.display === "none" || style.visibility === "hidden") {
				return false;
			}
		}
		cur = cur.parentElement;
	}
	return true;
}

export function formatStudentFeedbackContext(
	item: StudentFeedbackPendingItem,
	multiOrg: boolean,
): string {
	const className = item.className ?? item.triggerContext.className ?? null;
	const orgName = item.orgName || item.triggerContext.orgName || "trung tâm";

	if (item.source === "auto") {
		if (item.triggerContext.triggerType === "course_end") {
			const base = className
				? `Lớp ${className} · Cuối khóa học`
				: "Cuối khóa học";
			return multiOrg && orgName ? `${base} · ${orgName}` : base;
		}
		const n = item.triggerContext.milestoneSessionNumber;
		const milestoneText =
			typeof n === "number" ? `Sau buổi học thứ ${n}` : "Theo buổi học";
		const base = className
			? `Lớp ${className} · ${milestoneText}`
			: milestoneText;
		return multiOrg && orgName ? `${base} · ${orgName}` : base;
	}

	if (className) {
		return `Lớp ${className} · Khảo sát từ ${multiOrg ? orgName : "trung tâm"}`;
	}
	return `Khảo sát từ ${orgName}`;
}

function hasAnyDraftAnswer(
	answers: Record<string, StudentFeedbackAnswerDraft>,
): boolean {
	for (const ans of Object.values(answers)) {
		if (ans.type === "single_choice" && ans.optionId) return true;
		if (ans.type === "multiple_choice" && ans.optionIds.length > 0) return true;
		if (ans.type === "rating" && ans.rating > 0) return true;
		if (ans.type === "textarea" && ans.text.trim().length > 0) return true;
	}
	return false;
}

function filterValidDraftsForQuestions(
	questions: readonly FeedbackQuestionView[],
	drafts: Record<string, StudentFeedbackAnswerDraft> | undefined,
): Record<string, StudentFeedbackAnswerDraft> {
	if (!drafts) return {};
	const next: Record<string, StudentFeedbackAnswerDraft> = {};
	for (const q of questions) {
		const prev = drafts[q.id];
		if (!prev || prev.type !== q.type) continue;
		if (q.type === "single_choice" && prev.type === "single_choice") {
			if (q.options.some((o) => o.id === prev.optionId)) {
				next[q.id] = prev;
			}
		} else if (
			q.type === "multiple_choice" &&
			prev.type === "multiple_choice"
		) {
			const validIds = new Set(q.options.map((o) => o.id));
			const filtered = prev.optionIds.filter((id) => validIds.has(id));
			if (filtered.length > 0) {
				next[q.id] = { type: "multiple_choice", optionIds: filtered };
			}
		} else if (q.type === "rating" && prev.type === "rating") {
			if (prev.rating >= q.ratingMin && prev.rating <= q.ratingMax) {
				next[q.id] = prev;
			}
		} else if (q.type === "textarea" && prev.type === "textarea") {
			next[q.id] = {
				type: "textarea",
				text: prev.text.slice(0, q.maxLength),
			};
		}
	}
	return next;
}

export function StudentFeedbackModal({
	open,
	item,
	queuePosition,
	queueTotal,
	remainingAfterCurrent,
	multiOrg,
	modalState,
	initialAnswers,
	versionUpdatedNotice,
	submitError,
	isSubmitting,
	isDismissing,
	onAnswersSnapshot,
	onSubmit,
	onDefer,
	onSkip,
	onContinueNext,
	onDoneThankYou,
}: StudentFeedbackModalProps) {
	const titleId = useId();
	const descId = useId();
	const panelRef = useRef<HTMLDivElement>(null);
	const previousFocusRef = useRef<HTMLElement | null>(null);
	const nextBtnRef = useRef<HTMLButtonElement>(null);
	const doneBtnRef = useRef<HTMLButtonElement>(null);
	const questionFirstControlRefs = useRef(
		new Map<string, HTMLElement | null>(),
	);
	const ratingStarRefs = useRef(new Map<string, HTMLButtonElement | null>());

	const [answers, setAnswers] = useState<
		Record<string, StudentFeedbackAnswerDraft>
	>({});
	const [errors, setErrors] = useState<Record<string, string>>({});
	const [missingCount, setMissingCount] = useState(0);
	const [skipConfirmOpen, setSkipConfirmOpen] = useState(false);

	const busy = isSubmitting || isDismissing;
	const itemKey = item ? `${item.dispatchId}:${item.form.version}` : "";
	const prevItemKeyRef = useRef("");

	useEffect(() => {
		if (!open || !item) return;
		if (prevItemKeyRef.current !== itemKey) {
			prevItemKeyRef.current = itemKey;
			const filtered = filterValidDraftsForQuestions(
				item.form.questions,
				initialAnswers,
			);
			setAnswers(filtered);
			setErrors({});
			setMissingCount(0);
			setSkipConfirmOpen(false);
		}
	}, [open, item, itemKey, initialAnswers]);

	useEffect(() => {
		if (!open) {
			prevItemKeyRef.current = "";
			return;
		}
		previousFocusRef.current =
			document.activeElement instanceof HTMLElement
				? document.activeElement
				: null;
		panelRef.current?.focus();
		return () => {
			const prev = previousFocusRef.current;
			previousFocusRef.current = null;
			if (prev?.isConnected) {
				prev.focus();
			}
		};
	}, [open]);

	useEffect(() => {
		if (!open || modalState !== "thank_you") return;
		if (remainingAfterCurrent > 0) {
			queueMicrotask(() => nextBtnRef.current?.focus());
			return;
		}
		queueMicrotask(() => doneBtnRef.current?.focus());
		const timer = setTimeout(() => {
			onDoneThankYou();
		}, 2500);
		return () => clearTimeout(timer);
	}, [open, modalState, remainingAfterCurrent, onDoneThankYou]);

	const hasRequired = useMemo(
		() => item?.form.questions.some((q) => q.required) ?? false,
		[item],
	);

	if (!open || !item) return null;

	const updateAnswer = (
		questionId: string,
		value: StudentFeedbackAnswerDraft | undefined,
	) => {
		const nextAnswers = { ...answers };
		if (value === undefined) delete nextAnswers[questionId];
		else nextAnswers[questionId] = value;
		setAnswers(nextAnswers);
		onAnswersSnapshot?.(nextAnswers);

		if (errors[questionId]) {
			const nextErrors = { ...errors };
			delete nextErrors[questionId];
			setErrors(nextErrors);
			setMissingCount(Object.keys(nextErrors).length);
		}
		setSkipConfirmOpen(false);
	};

	const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
		if (event.key === "Escape") {
			if (busy) return;
			event.preventDefault();
			if (modalState === "thank_you" && remainingAfterCurrent === 0) {
				onDoneThankYou();
			} else {
				onDefer();
			}
			return;
		}
		if (event.key !== "Tab" || panelRef.current === null) return;
		const panel = panelRef.current;
		const focusables = Array.from(
			panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
		).filter((el) => isElementVisibleForFocus(el, panel));
		if (focusables.length === 0) {
			event.preventDefault();
			panel.focus();
			return;
		}
		const first = focusables[0];
		const last = focusables[focusables.length - 1];
		if (!first || !last) return;
		const active = document.activeElement;
		if (
			event.shiftKey &&
			(active === first || active === panel || !panel.contains(active))
		) {
			event.preventDefault();
			last.focus();
		} else if (
			!event.shiftKey &&
			(active === last || !panel.contains(active))
		) {
			event.preventDefault();
			first.focus();
		}
	};

	const handleSubmit = () => {
		if (busy) return;
		const nextErrors: Record<string, string> = {};
		const payloadAnswers: StudentFeedbackAnswerInput[] = [];
		let firstInvalidQuestionId: string | null = null;

		for (const q of item.form.questions) {
			const draft = answers[q.id];
			if (q.type === "single_choice") {
				const optId = draft?.type === "single_choice" ? draft.optionId : "";
				if (!optId) {
					if (q.required) {
						nextErrors[q.id] = "Vui lòng chọn một đáp án cho câu hỏi này.";
						firstInvalidQuestionId ??= q.id;
					}
				} else {
					payloadAnswers.push({
						questionId: q.id,
						type: "single_choice",
						optionId: optId,
					});
				}
			} else if (q.type === "multiple_choice") {
				const optIds = draft?.type === "multiple_choice" ? draft.optionIds : [];
				if (optIds.length === 0) {
					if (q.required) {
						nextErrors[q.id] =
							"Vui lòng chọn ít nhất một đáp án cho câu hỏi này.";
						firstInvalidQuestionId ??= q.id;
					}
				} else {
					payloadAnswers.push({
						questionId: q.id,
						type: "multiple_choice",
						optionIds: optIds,
					});
				}
			} else if (q.type === "rating") {
				const rating = draft?.type === "rating" ? draft.rating : 0;
				if (!rating || rating < q.ratingMin || rating > q.ratingMax) {
					if (q.required) {
						nextErrors[q.id] = "Vui lòng chọn mức đánh giá từ 1 đến 5 sao.";
						firstInvalidQuestionId ??= q.id;
					}
				} else {
					payloadAnswers.push({
						questionId: q.id,
						type: "rating",
						rating,
					});
				}
			} else if (q.type === "textarea") {
				const text = draft?.type === "textarea" ? draft.text.trim() : "";
				if (!text) {
					if (q.required) {
						nextErrors[q.id] =
							"Vui lòng nhập nội dung trả lời cho câu hỏi này.";
						firstInvalidQuestionId ??= q.id;
					}
				} else if (hasDisallowedMultiLineControlChars(text)) {
					nextErrors[q.id] = "Nội dung chứa ký tự điều khiển không hợp lệ.";
					firstInvalidQuestionId ??= q.id;
				} else if (text.length > q.maxLength) {
					nextErrors[q.id] = `Nội dung vượt quá giới hạn ${q.maxLength} ký tự.`;
					firstInvalidQuestionId ??= q.id;
				} else {
					payloadAnswers.push({
						questionId: q.id,
						type: "textarea",
						text,
					});
				}
			}
		}

		const count = Object.keys(nextErrors).length;
		if (count > 0) {
			setErrors(nextErrors);
			setMissingCount(count);
			if (firstInvalidQuestionId) {
				const targetEl = questionFirstControlRefs.current.get(
					firstInvalidQuestionId,
				);
				targetEl?.scrollIntoView?.({ block: "center" });
				targetEl?.focus();
			}
			return;
		}

		setErrors({});
		setMissingCount(0);
		onSubmit(payloadAnswers);
	};

	const handleSkipClick = () => {
		if (busy || !item.form.allowSkip) return;
		if (hasAnyDraftAnswer(answers) && !skipConfirmOpen) {
			setSkipConfirmOpen(true);
			return;
		}
		setSkipConfirmOpen(false);
		onSkip();
	};

	const contextText = formatStudentFeedbackContext(item, multiOrg);

	return (
		<div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4">
			<button
				type="button"
				tabIndex={-1}
				aria-label="Để sau và đóng hộp thoại"
				data-testid="student-feedback-backdrop"
				onClick={() => {
					if (busy) return;
					if (modalState === "thank_you" && remainingAfterCurrent === 0) {
						onDoneThankYou();
					} else {
						onDefer();
					}
				}}
				className="fixed inset-0 bg-black/50"
			/>
			<div
				ref={panelRef}
				role="dialog"
				aria-modal="true"
				aria-labelledby={titleId}
				aria-describedby={descId}
				tabIndex={-1}
				data-testid="student-feedback-modal"
				data-state={modalState}
				onKeyDown={handleKeyDown}
				className="relative z-10 flex max-h-[90svh] w-full max-w-lg flex-col rounded-xl border bg-card text-card-foreground shadow-lg focus-visible:outline-none"
			>
				{modalState === "thank_you" ? (
					<div
						data-testid="student-feedback-thank-you"
						className="flex flex-col items-center gap-4 px-6 py-8 text-center"
					>
						<button
							type="button"
							data-testid="student-feedback-close-btn"
							aria-label={
								remainingAfterCurrent > 0
									? "Để sau và đóng hộp thoại"
									: "Đóng hộp thoại"
							}
							onClick={() =>
								remainingAfterCurrent > 0 ? onDefer() : onDoneThankYou()
							}
							className="absolute top-3 right-3 inline-flex min-h-11 min-w-11 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground focus-visible:shadow-[var(--focus-ring)] sm:min-h-8 sm:min-w-8"
						>
							<X aria-hidden="true" className="size-4" />
						</button>

						<div className="flex size-12 items-center justify-center rounded-full bg-success-soft">
							<CheckCircle2
								aria-hidden="true"
								className="size-6 text-success"
							/>
						</div>
						<div className="space-y-1.5">
							<h2
								id={titleId}
								className="font-semibold text-foreground text-lg tracking-tight"
							>
								Cảm ơn bạn đã chia sẻ!
							</h2>
							<p
								id={descId}
								className="text-muted-foreground text-sm leading-relaxed"
							>
								Ý kiến của bạn đã được ghi nhận để trung tâm và giáo viên cải
								thiện chất lượng buổi học tốt hơn.
							</p>
						</div>

						{remainingAfterCurrent > 0 ? (
							<>
								<p className="text-foreground text-sm">
									Bạn còn{" "}
									<strong className="tabular-nums">
										{remainingAfterCurrent}
									</strong>{" "}
									khảo sát ngắn khác đang chờ.
								</p>
								<div className="mt-2 flex w-full flex-col-reverse gap-2 sm:w-auto sm:flex-row">
									<Button
										type="button"
										variant="outline"
										data-testid="student-feedback-defer-btn"
										onClick={onDefer}
										className="min-h-11 sm:min-h-9"
									>
										Để sau
									</Button>
									<Button
										ref={nextBtnRef}
										type="button"
										data-testid="student-feedback-next-btn"
										onClick={onContinueNext}
										className="min-h-11 sm:min-h-9"
									>
										Tiếp tục khảo sát
									</Button>
								</div>
							</>
						) : (
							<div className="mt-2 flex flex-col items-center gap-2">
								<Button
									ref={doneBtnRef}
									type="button"
									data-testid="student-feedback-done-btn"
									onClick={onDoneThankYou}
									className="min-h-11 min-w-28 sm:min-h-9"
								>
									Đóng
								</Button>
								<span className="text-muted-foreground text-xs">
									Tự động đóng sau giây lát…
								</span>
							</div>
						)}
					</div>
				) : (
					<>
						<div className="shrink-0 border-b px-5 py-4 sm:px-6">
							<div className="flex items-start justify-between gap-2">
								<div className="flex items-center gap-2.5">
									<div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
										<MessageSquareText aria-hidden="true" className="size-4" />
									</div>
									{queueTotal > 1 && (
										<span
											data-testid="student-feedback-queue-badge"
											className="rounded-full border border-border bg-muted px-2.5 py-0.5 font-medium text-foreground text-xs tabular-nums"
										>
											Khảo sát {queuePosition}/{queueTotal}
										</span>
									)}
								</div>
								<button
									type="button"
									disabled={busy}
									data-testid="student-feedback-close-btn"
									aria-label="Để sau và đóng hộp thoại"
									onClick={onDefer}
									className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground focus-visible:shadow-[var(--focus-ring)] disabled:opacity-50 sm:min-h-8 sm:min-w-8"
								>
									<X aria-hidden="true" className="size-4" />
								</button>
							</div>

							<div
								data-testid="student-feedback-context"
								className="mt-2 inline-flex flex-wrap items-center gap-1.5 rounded-md bg-muted/60 px-2.5 py-1 text-muted-foreground text-xs"
							>
								{contextText}
							</div>

							<h2
								id={titleId}
								className="mt-2.5 pr-6 font-semibold text-foreground text-lg tracking-tight"
							>
								{item.form.title}
							</h2>
							{item.form.description ? (
								<p
									id={descId}
									className="mt-1 whitespace-pre-wrap break-words text-muted-foreground text-sm leading-relaxed"
								>
									{item.form.description}
								</p>
							) : (
								<p id={descId} className="sr-only">
									Biểu mẫu khảo sát ý kiến học viên
								</p>
							)}
							{hasRequired && (
								<p className="mt-1.5 text-muted-foreground text-xs">
									<span className="text-destructive">*</span> Câu hỏi bắt buộc
								</p>
							)}
						</div>

						<div className="flex-1 space-y-5 overflow-y-auto px-5 py-4 sm:px-6">
							{versionUpdatedNotice && (
								<div
									role="status"
									className="rounded-md border border-warn/50 bg-warn-soft px-3 py-2 text-foreground text-xs"
								>
									{versionUpdatedNotice}
								</div>
							)}

							{missingCount > 0 && (
								<div
									role="alert"
									data-testid="student-feedback-validation-summary"
									className="rounded-md border border-destructive/40 bg-destructive-soft px-3 py-2 text-foreground text-xs"
								>
									Vui lòng hoàn thành {missingCount} câu hỏi bắt buộc còn thiếu.
								</div>
							)}

							{item.form.questions.map((q, qIdx) => {
								const draft = answers[q.id];
								const error = errors[q.id];

								if (q.type === "single_choice") {
									const selectedId =
										draft?.type === "single_choice" ? draft.optionId : "";
									return (
										<fieldset
											key={q.id}
											data-testid={`student-feedback-question-${q.id}`}
											data-question-type="single_choice"
											className="space-y-2"
										>
											<legend className="font-medium text-foreground text-sm">
												{qIdx + 1}. {q.label}{" "}
												{q.required && (
													<span className="text-destructive" aria-hidden="true">
														*
													</span>
												)}
											</legend>
											{q.description && (
												<p className="text-muted-foreground text-xs">
													{q.description}
												</p>
											)}
											<div className="space-y-2">
												{q.options.map((opt, optIdx) => {
													const checked = selectedId === opt.id;
													return (
														<label
															key={opt.id}
															data-testid={`student-feedback-option-${q.id}-${optIdx}`}
															className={cn(
																"flex min-h-11 cursor-pointer items-center justify-between gap-2 rounded-lg border px-3.5 py-2.5 text-sm transition-colors duration-150 has-[:focus-visible]:shadow-[var(--focus-ring)]",
																checked
																	? "border-primary bg-muted text-foreground ring-1 ring-primary"
																	: "border-input bg-background text-foreground hover:bg-accent dark:bg-input/30",
															)}
														>
															<span className="flex min-w-0 items-center gap-2.5">
																<input
																	ref={
																		optIdx === 0
																			? (node) => {
																					questionFirstControlRefs.current.set(
																						q.id,
																						node,
																					);
																				}
																			: undefined
																	}
																	type="radio"
																	name={`student-feedback-q-${q.id}`}
																	value={opt.id}
																	checked={checked}
																	aria-invalid={error ? true : undefined}
																	onChange={() =>
																		updateAnswer(q.id, {
																			type: "single_choice",
																			optionId: opt.id,
																		})
																	}
																	className="sr-only"
																/>
																<span
																	aria-hidden="true"
																	className={cn(
																		"flex size-4 shrink-0 items-center justify-center rounded-full border",
																		checked
																			? "border-primary bg-primary text-primary-foreground"
																			: "border-input bg-background",
																	)}
																>
																	{checked && (
																		<span className="size-1.5 rounded-full bg-primary-foreground" />
																	)}
																</span>
																<span className="break-words">{opt.label}</span>
															</span>
															{checked && (
																<Check
																	aria-hidden="true"
																	className="size-4 shrink-0 text-primary"
																/>
															)}
														</label>
													);
												})}
											</div>
											{error && (
												<p
													role="alert"
													data-testid={`student-feedback-question-error-${q.id}`}
													className="text-destructive text-xs"
												>
													{error}
												</p>
											)}
										</fieldset>
									);
								}

								if (q.type === "multiple_choice") {
									const selectedIds =
										draft?.type === "multiple_choice" ? draft.optionIds : [];
									return (
										<fieldset
											key={q.id}
											data-testid={`student-feedback-question-${q.id}`}
											data-question-type="multiple_choice"
											className="space-y-2"
										>
											<legend className="font-medium text-foreground text-sm">
												{qIdx + 1}. {q.label}{" "}
												{q.required && (
													<span className="text-destructive" aria-hidden="true">
														*
													</span>
												)}
											</legend>
											<p className="text-muted-foreground text-xs">
												{q.description || "Chọn một hoặc nhiều đáp án"}
											</p>
											<div className="space-y-2">
												{q.options.map((opt, optIdx) => {
													const checked = selectedIds.includes(opt.id);
													return (
														<label
															key={opt.id}
															data-testid={`student-feedback-option-${q.id}-${optIdx}`}
															className={cn(
																"flex min-h-11 cursor-pointer items-center justify-between gap-2 rounded-lg border px-3.5 py-2.5 text-sm transition-colors duration-150 has-[:focus-visible]:shadow-[var(--focus-ring)]",
																checked
																	? "border-primary bg-muted text-foreground ring-1 ring-primary"
																	: "border-input bg-background text-foreground hover:bg-accent dark:bg-input/30",
															)}
														>
															<span className="flex min-w-0 items-center gap-2.5">
																<input
																	ref={
																		optIdx === 0
																			? (node) => {
																					questionFirstControlRefs.current.set(
																						q.id,
																						node,
																					);
																				}
																			: undefined
																	}
																	type="checkbox"
																	checked={checked}
																	aria-invalid={error ? true : undefined}
																	onChange={(event) => {
																		const next = event.target.checked
																			? [...selectedIds, opt.id]
																			: selectedIds.filter(
																					(id) => id !== opt.id,
																				);
																		updateAnswer(
																			q.id,
																			next.length > 0
																				? {
																						type: "multiple_choice",
																						optionIds: next,
																					}
																				: undefined,
																		);
																	}}
																	className="sr-only"
																/>
																<span
																	aria-hidden="true"
																	className={cn(
																		"flex size-4 shrink-0 items-center justify-center rounded border",
																		checked
																			? "border-primary bg-primary text-primary-foreground"
																			: "border-input bg-background",
																	)}
																>
																	{checked && <Check className="size-3" />}
																</span>
																<span className="break-words">{opt.label}</span>
															</span>
														</label>
													);
												})}
											</div>
											{error && (
												<p
													role="alert"
													data-testid={`student-feedback-question-error-${q.id}`}
													className="text-destructive text-xs"
												>
													{error}
												</p>
											)}
										</fieldset>
									);
								}

								if (q.type === "rating") {
									const ratingVal = draft?.type === "rating" ? draft.rating : 0;
									const stars = [1, 2, 3, 4, 5];
									const handleStarKeyDown = (
										event: KeyboardEvent<HTMLButtonElement>,
										star: number,
									) => {
										let next: number | null = null;
										if (event.key === "ArrowRight" || event.key === "ArrowUp") {
											next = Math.min(5, (ratingVal || star) + 1);
										} else if (
											event.key === "ArrowLeft" ||
											event.key === "ArrowDown"
										) {
											next = Math.max(1, (ratingVal || star) - 1);
										} else if (event.key === "Home") {
											next = 1;
										} else if (event.key === "End") {
											next = 5;
										} else if (/^[1-5]$/.test(event.key)) {
											next = Number.parseInt(event.key, 10);
										}
										if (next !== null) {
											event.preventDefault();
											updateAnswer(q.id, { type: "rating", rating: next });
											ratingStarRefs.current.get(`${q.id}:${next}`)?.focus();
										}
									};

									return (
										<fieldset
											key={q.id}
											data-testid={`student-feedback-question-${q.id}`}
											data-question-type="rating"
											className="space-y-2"
										>
											<legend className="font-medium text-foreground text-sm">
												{qIdx + 1}. {q.label}{" "}
												{q.required && (
													<span className="text-destructive" aria-hidden="true">
														*
													</span>
												)}
											</legend>
											{q.description && (
												<p className="text-muted-foreground text-xs">
													{q.description}
												</p>
											)}
											<div className="flex flex-wrap items-center gap-2">
												<div
													role="radiogroup"
													aria-label={q.label}
													className="grid flex-1 grid-cols-5 gap-1.5 sm:gap-2"
												>
													{stars.map((star) => {
														const active = ratingVal > 0 && star <= ratingVal;
														const exact = star === ratingVal;
														return (
															// biome-ignore lint/a11y/useSemanticElements: custom star rating button follows WAI-ARIA radio + radiogroup pattern
															<button
																key={star}
																ref={(node) => {
																	ratingStarRefs.current.set(
																		`${q.id}:${star}`,
																		node,
																	);
																	if (star === 1) {
																		questionFirstControlRefs.current.set(
																			q.id,
																			node,
																		);
																	}
																}}
																type="button"
																role="radio"
																aria-checked={exact}
																aria-label={`${star} sao`}
																tabIndex={
																	exact || (ratingVal === 0 && star === 1)
																		? 0
																		: -1
																}
																data-testid={`student-feedback-rating-${q.id}-${star}`}
																onClick={() =>
																	updateAnswer(q.id, {
																		type: "rating",
																		rating: star,
																	})
																}
																onKeyDown={(e) => handleStarKeyDown(e, star)}
																className={cn(
																	"inline-flex min-h-11 min-w-10 flex-1 items-center justify-center gap-1 rounded-lg border font-medium text-xs transition-colors duration-150 focus-visible:shadow-[var(--focus-ring)]",
																	active
																		? "border-primary/40 bg-warn-soft text-foreground"
																		: "border-input bg-background text-muted-foreground hover:bg-accent dark:bg-input/30",
																	exact && "border-primary ring-1 ring-primary",
																)}
															>
																<Star
																	aria-hidden="true"
																	className={cn(
																		"size-4",
																		active
																			? "fill-warn text-warn"
																			: "text-muted-foreground",
																	)}
																/>
																<span className="tabular-nums">{star}</span>
															</button>
														);
													})}
												</div>
												<span className="font-medium text-foreground text-xs tabular-nums">
													{ratingVal > 0 ? `${ratingVal}/5 sao` : "Chưa chọn"}
												</span>
											</div>
											{(q.minLabel || q.maxLabel) && (
												<div className="flex justify-between gap-2 text-muted-foreground text-xs">
													<span>{q.minLabel || "Rất chưa hài lòng"}</span>
													<span className="text-right">
														{q.maxLabel || "Rất hài lòng"}
													</span>
												</div>
											)}
											{error && (
												<p
													role="alert"
													data-testid={`student-feedback-question-error-${q.id}`}
													className="text-destructive text-xs"
												>
													{error}
												</p>
											)}
										</fieldset>
									);
								}

								if (q.type !== "textarea") {
									return null;
								}
								const textVal = draft?.type === "textarea" ? draft.text : "";
								const maxLen =
									q.maxLength || FEEDBACK_LIMITS.TEXTAREA_DEFAULT_MAX;
								const inputId = `student-feedback-textarea-${q.id}`;
								return (
									<div
										key={q.id}
										data-testid={`student-feedback-question-${q.id}`}
										data-question-type="textarea"
										className="space-y-2"
									>
										<label
											htmlFor={inputId}
											className="block font-medium text-foreground text-sm"
										>
											{qIdx + 1}. {q.label}{" "}
											{q.required && (
												<span className="text-destructive" aria-hidden="true">
													*
												</span>
											)}
										</label>
										{q.description && (
											<p className="text-muted-foreground text-xs">
												{q.description}
											</p>
										)}
										<Textarea
											ref={(node) => {
												questionFirstControlRefs.current.set(q.id, node);
											}}
											id={inputId}
											data-testid={`student-feedback-textarea-${q.id}`}
											value={textVal}
											maxLength={maxLen}
											placeholder={q.placeholder || "Nhập câu trả lời của bạn…"}
											aria-invalid={error ? true : undefined}
											onChange={(event) => {
												const nextText = event.target.value;
												updateAnswer(
													q.id,
													nextText.length > 0
														? { type: "textarea", text: nextText }
														: undefined,
												);
											}}
											className="min-h-24 text-base md:text-sm"
										/>
										<div className="flex items-start justify-between gap-2">
											<div className="min-w-0 flex-1">
												{error && (
													<p
														role="alert"
														data-testid={`student-feedback-question-error-${q.id}`}
														className="text-destructive text-xs"
													>
														{error}
													</p>
												)}
											</div>
											<span className="shrink-0 text-muted-foreground text-xs tabular-nums">
												{textVal.length}/{maxLen}
											</span>
										</div>
									</div>
								);
							})}
						</div>

						<div className="shrink-0 space-y-2.5 border-t px-5 py-3.5 sm:px-6">
							{submitError && (
								<div
									role="alert"
									data-testid="student-feedback-submit-error"
									className="rounded-md border border-destructive/40 bg-destructive-soft px-3 py-2 text-foreground text-xs"
								>
									{submitError}
								</div>
							)}

							{skipConfirmOpen && item.form.allowSkip && (
								<div
									role="alertdialog"
									aria-label="Xác nhận bỏ qua khảo sát"
									data-testid="student-feedback-skip-confirm"
									className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-warn/50 bg-warn-soft px-3 py-2 text-foreground text-xs"
								>
									<span>
										Bạn đã nhập một số câu trả lời. Xác nhận bỏ qua khảo sát
										này?
									</span>
									<div className="flex items-center gap-2">
										<Button
											type="button"
											variant="outline"
											size="sm"
											disabled={busy}
											onClick={() => setSkipConfirmOpen(false)}
										>
											Quay lại
										</Button>
										<Button
											type="button"
											variant="destructive"
											size="sm"
											disabled={busy}
											onClick={() => {
												setSkipConfirmOpen(false);
												onSkip();
											}}
										>
											Xác nhận bỏ qua
										</Button>
									</div>
								</div>
							)}

							<p className="text-muted-foreground text-xs">
								Câu trả lời được gửi kèm tên của bạn.
							</p>
							<div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
								<Button
									type="button"
									disabled={busy}
									data-testid="student-feedback-submit-btn"
									onClick={handleSubmit}
									className="col-span-2 min-h-11 sm:order-3 sm:min-h-9"
								>
									{isSubmitting ? "Đang gửi…" : "Gửi phản hồi"}
								</Button>
								<Button
									type="button"
									variant="outline"
									disabled={busy}
									data-testid="student-feedback-defer-btn"
									onClick={onDefer}
									className={cn(
										"min-h-11 sm:order-2 sm:min-h-9",
										item.form.allowSkip ? "col-span-1" : "col-span-2",
									)}
								>
									Để sau
								</Button>
								{item.form.allowSkip && (
									<Button
										type="button"
										variant="ghost"
										size="sm"
										disabled={busy}
										data-testid="student-feedback-skip-btn"
										onClick={handleSkipClick}
										className="col-span-1 min-h-11 text-muted-foreground sm:order-1 sm:mr-auto sm:min-h-9"
									>
										Bỏ qua
									</Button>
								)}
							</div>
						</div>
					</>
				)}
			</div>
		</div>
	);
}
