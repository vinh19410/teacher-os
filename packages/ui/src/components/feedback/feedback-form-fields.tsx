import type {
	FeedbackQuestionView,
	StudentFeedbackAnswerInput,
} from "@teacher-os/api/feedback-contracts";
import { Textarea } from "@teacher-os/ui/components/web-kit/field";
import { cn } from "@teacher-os/ui/lib/utils";
import { Check, Star } from "lucide-react";
import type { KeyboardEvent } from "react";

export type PreviewAnswerDraft =
	| { type: "single_choice"; optionId: string }
	| { type: "multiple_choice"; optionIds: string[] }
	| { type: "rating"; rating: number }
	| { type: "textarea"; text: string };

export function validatePreviewAnswers(
	questions: readonly FeedbackQuestionView[],
	answers: Record<string, PreviewAnswerDraft>,
): {
	errors: Record<string, string>;
	payload: StudentFeedbackAnswerInput[];
} {
	const errors: Record<string, string> = {};
	const payload: StudentFeedbackAnswerInput[] = [];

	for (const q of questions) {
		const ans = answers[q.id];
		if (q.type === "single_choice") {
			const optId = ans?.type === "single_choice" ? ans.optionId : "";
			if (!optId) {
				if (q.required) {
					errors[q.id] = "Vui lòng chọn một đáp án cho câu hỏi này.";
				}
			} else {
				payload.push({
					questionId: q.id,
					type: "single_choice",
					optionId: optId,
				});
			}
		} else if (q.type === "multiple_choice") {
			const optIds = ans?.type === "multiple_choice" ? ans.optionIds : [];
			if (optIds.length === 0) {
				if (q.required) {
					errors[q.id] = "Vui lòng chọn ít nhất một đáp án cho câu hỏi này.";
				}
			} else {
				payload.push({
					questionId: q.id,
					type: "multiple_choice",
					optionIds: optIds,
				});
			}
		} else if (q.type === "rating") {
			const rating = ans?.type === "rating" ? ans.rating : 0;
			if (!rating || rating < q.ratingMin || rating > q.ratingMax) {
				if (q.required) {
					errors[q.id] = "Vui lòng chọn mức đánh giá từ 1 đến 5 sao.";
				}
			} else {
				payload.push({ questionId: q.id, type: "rating", rating });
			}
		} else {
			const text = ans?.type === "textarea" ? ans.text.trim() : "";
			if (!text) {
				if (q.required) {
					errors[q.id] = "Vui lòng nhập nội dung trả lời cho câu hỏi này.";
				}
			} else {
				payload.push({ questionId: q.id, type: "textarea", text });
			}
		}
	}

	return { errors, payload };
}

export function FeedbackFormFields({
	questions,
	answers,
	errors,
	onChange,
	idPrefix = "preview-fb",
}: {
	questions: readonly FeedbackQuestionView[];
	answers: Record<string, PreviewAnswerDraft>;
	errors: Record<string, string>;
	onChange: (questionId: string, value: PreviewAnswerDraft | undefined) => void;
	idPrefix?: string;
}) {
	if (questions.length === 0) {
		return (
			<div className="rounded-lg border border-input border-dashed bg-muted/30 p-5 text-center text-muted-foreground text-sm">
				Chưa có câu hỏi nào. Hãy thêm câu hỏi ở cột bên trái để xem trước giao
				diện học viên.
			</div>
		);
	}

	return (
		<div className="space-y-5">
			{questions.map((q, index) => {
				const error = errors[q.id];
				const draft = answers[q.id];
				const fieldTitle = q.label.trim() || `Câu hỏi ${index + 1}`;

				if (q.type === "single_choice") {
					const selectedId =
						draft?.type === "single_choice" ? draft.optionId : "";
					return (
						<fieldset key={q.id} className="space-y-2">
							<legend className="font-medium text-foreground text-sm">
								{index + 1}. {fieldTitle}{" "}
								{q.required && (
									<span className="text-destructive" aria-hidden="true">
										*
									</span>
								)}
							</legend>
							{q.description && (
								<p className="text-muted-foreground text-xs">{q.description}</p>
							)}
							<div className="space-y-2">
								{q.options.map((opt, optIdx) => {
									const checked = selectedId === opt.id;
									const optText = opt.label.trim() || `Lựa chọn ${optIdx + 1}`;
									return (
										<label
											key={opt.id}
											className={cn(
												"relative flex min-h-11 cursor-pointer items-center justify-between gap-2 rounded-lg border px-3.5 py-2.5 text-sm transition-colors duration-150 has-[:focus-visible]:shadow-[var(--focus-ring)]",
												checked
													? "border-primary bg-muted text-foreground ring-1 ring-primary"
													: "border-input bg-background text-foreground hover:bg-accent dark:bg-input-surface",
											)}
										>
											<span className="flex min-w-0 items-center gap-2.5">
												<input
													type="radio"
													name={`${idPrefix}-q-${q.id}`}
													value={opt.id}
													checked={checked}
													onChange={() =>
														onChange(q.id, {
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
												<span className="break-words">{optText}</span>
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
								<p role="alert" className="text-destructive text-xs">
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
						<fieldset key={q.id} className="space-y-2">
							<legend className="font-medium text-foreground text-sm">
								{index + 1}. {fieldTitle}{" "}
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
									const optText = opt.label.trim() || `Lựa chọn ${optIdx + 1}`;
									return (
										<label
											key={opt.id}
											className={cn(
												"relative flex min-h-11 cursor-pointer items-center justify-between gap-2 rounded-lg border px-3.5 py-2.5 text-sm transition-colors duration-150 has-[:focus-visible]:shadow-[var(--focus-ring)]",
												checked
													? "border-primary bg-muted text-foreground ring-1 ring-primary"
													: "border-input bg-background text-foreground hover:bg-accent dark:bg-input-surface",
											)}
										>
											<span className="flex min-w-0 items-center gap-2.5">
												<input
													type="checkbox"
													checked={checked}
													onChange={(event) => {
														const next = event.target.checked
															? [...selectedIds, opt.id]
															: selectedIds.filter((id) => id !== opt.id);
														onChange(
															q.id,
															next.length > 0
																? { type: "multiple_choice", optionIds: next }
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
												<span className="break-words">{optText}</span>
											</span>
										</label>
									);
								})}
							</div>
							{error && (
								<p role="alert" className="text-destructive text-xs">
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
						} else if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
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
							onChange(q.id, { type: "rating", rating: next });
						}
					};

					return (
						<fieldset key={q.id} className="space-y-2">
							<legend className="font-medium text-foreground text-sm">
								{index + 1}. {fieldTitle}{" "}
								{q.required && (
									<span className="text-destructive" aria-hidden="true">
										*
									</span>
								)}
							</legend>
							{q.description && (
								<p className="text-muted-foreground text-xs">{q.description}</p>
							)}
							<div className="flex flex-wrap items-center gap-2">
								<div
									role="radiogroup"
									aria-label={fieldTitle}
									className="grid flex-1 grid-cols-5 gap-1.5"
								>
									{stars.map((star) => {
										const active = ratingVal > 0 && star <= ratingVal;
										const exact = star === ratingVal;
										return (
											// biome-ignore lint/a11y/useSemanticElements: custom star rating button follows WAI-ARIA radio + radiogroup pattern
											<button
												key={star}
												type="button"
												role="radio"
												aria-checked={exact}
												aria-label={`${star} sao`}
												tabIndex={
													exact || (ratingVal === 0 && star === 1) ? 0 : -1
												}
												onClick={() =>
													onChange(q.id, { type: "rating", rating: star })
												}
												onKeyDown={(e) => handleStarKeyDown(e, star)}
												className={cn(
													"inline-flex min-h-11 min-w-10 items-center justify-center gap-1 rounded-lg border font-medium text-xs transition-colors duration-150 focus-visible:shadow-[var(--focus-ring)]",
													active
														? "border-primary/40 bg-warn-soft text-foreground"
														: "border-input bg-background text-muted-foreground hover:bg-accent dark:bg-input-surface",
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
								<p role="alert" className="text-destructive text-xs">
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
				const inputId = `${idPrefix}-q-${q.id}`;
				return (
					<div key={q.id} className="space-y-2">
						<label
							htmlFor={inputId}
							className="block font-medium text-foreground text-sm"
						>
							{index + 1}. {fieldTitle}{" "}
							{q.required && (
								<span className="text-destructive" aria-hidden="true">
									*
								</span>
							)}
						</label>
						{q.description && (
							<p className="text-muted-foreground text-xs">{q.description}</p>
						)}
						<Textarea
							id={inputId}
							value={textVal}
							maxLength={q.maxLength}
							placeholder={q.placeholder || "Nhập câu trả lời của bạn…"}
							aria-invalid={error ? true : undefined}
							onChange={(event) => {
								const nextText = event.target.value;
								onChange(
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
									<p role="alert" className="text-destructive text-xs">
										{error}
									</p>
								)}
							</div>
							<span className="shrink-0 text-muted-foreground text-xs tabular-nums">
								{textVal.length}/{q.maxLength}
							</span>
						</div>
					</div>
				);
			})}
		</div>
	);
}
