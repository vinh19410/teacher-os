import type { AssignmentQuestion } from "@teacher-os/api/contracts";
import { QUESTION_MAX_COUNT } from "@teacher-os/ui/components/assignments/editor/answer-key-grid";
import { Button } from "@teacher-os/ui/components/web-kit/button";
import { Field, Input } from "@teacher-os/ui/components/web-kit/field";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";

const SHADOWING_MAX_LENGTH = 500;

function normalizeShadowingItem(
	item: Partial<AssignmentQuestion>,
): AssignmentQuestion {
	const translation =
		typeof item.translation === "string" && item.translation.trim().length > 0
			? item.translation
			: undefined;
	return {
		stem: item.stem ?? "",
		opts: null,
		answer: "PASS",
		alts: "",
		type: "shadowing",
		pin: null,
		...(translation !== undefined ? { translation } : {}),
	};
}

/** Tạo một câu shadowing trống chuẩn schema để khởi tạo hoặc chuyển dạng đề. */
export function emptyShadowingItem(): AssignmentQuestion {
	return normalizeShadowingItem({ stem: "" });
}

/** Chuẩn hoá toàn bộ danh sách câu hỏi về định dạng shadowing hợp lệ. */
export function normalizeShadowingQuestions(
	items: readonly AssignmentQuestion[],
): AssignmentQuestion[] {
	if (items.length === 0) return [emptyShadowingItem()];
	return items.map((item) => normalizeShadowingItem(item));
}

export function ShadowingQuestionsEditor({
	questions,
	onChange,
	showErrors = false,
	status = "draft",
}: {
	questions: AssignmentQuestion[];
	onChange: (next: AssignmentQuestion[]) => void;
	showErrors?: boolean;
	status?: "draft" | "ready";
}) {
	const atMax = questions.length >= QUESTION_MAX_COUNT;
	const canRemove = questions.length > 1;

	function updateRow(
		index: number,
		patch: { stem?: string; translation?: string },
	) {
		onChange(
			questions.map((item, idx) =>
				idx === index
					? normalizeShadowingItem({ ...item, ...patch })
					: normalizeShadowingItem(item),
			),
		);
	}

	function moveRow(index: number, delta: -1 | 1) {
		const target = index + delta;
		if (target < 0 || target >= questions.length) return;
		const next = questions.map((item) => normalizeShadowingItem(item));
		const current = next[index];
		const swapped = next[target];
		if (!current || !swapped) return;
		next[index] = swapped;
		next[target] = current;
		onChange(next);
	}

	function addRow() {
		if (atMax) return;
		onChange([
			...questions.map((item) => normalizeShadowingItem(item)),
			emptyShadowingItem(),
		]);
	}

	function removeRow(index: number) {
		if (!canRemove) return;
		onChange(
			questions
				.filter((_, idx) => idx !== index)
				.map((item) => normalizeShadowingItem(item)),
		);
	}

	const hasAnyStem = questions.some((q) => q.stem.trim().length > 0);

	return (
		<div className="flex flex-col gap-3">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div>
					<h3 className="font-medium text-sm">Danh sách câu Shadowing</h3>
					<p className="text-muted-foreground text-xs">
						Mỗi câu gồm lời thoại tiếng Anh để học viên đọc theo và bản dịch
						tiếng Việt tuỳ chọn ({questions.length}/{QUESTION_MAX_COUNT} câu).
					</p>
				</div>
				<Button
					type="button"
					size="sm"
					variant="secondary"
					onClick={addRow}
					disabled={atMax}
				>
					<Plus aria-hidden="true" className="mr-1.5 size-4" />
					Thêm câu shadowing
				</Button>
			</div>

			{showErrors && !hasAnyStem && (
				<p role="alert" className="text-destructive text-xs">
					Cần ít nhất 1 câu shadowing có nội dung lời thoại.
				</p>
			)}

			<div className="flex flex-col gap-3">
				{questions.map((item, index) => {
					const num = index + 1;
					const stemError = showErrors
						? status === "ready" && item.stem.trim().length === 0
							? "Câu shadowing chưa có lời thoại."
							: item.stem.length > SHADOWING_MAX_LENGTH
								? `Lời thoại tối đa ${SHADOWING_MAX_LENGTH} ký tự.`
								: undefined
						: undefined;
					const translationVal = item.translation ?? "";
					const translationError =
						showErrors && translationVal.length > SHADOWING_MAX_LENGTH
							? `Bản dịch tối đa ${SHADOWING_MAX_LENGTH} ký tự.`
							: undefined;

					return (
						<div
							key={index}
							className="flex flex-col gap-2.5 rounded-lg border bg-muted/30 p-3"
						>
							<div className="flex items-center justify-between gap-2">
								<span className="font-mono font-semibold text-sm">
									Câu {num}
								</span>
								<div className="flex items-center gap-1">
									<Button
										type="button"
										size="sm"
										variant="ghost"
										aria-label={`Di chuyển câu ${num} lên`}
										disabled={index === 0}
										onClick={() => moveRow(index, -1)}
									>
										<ArrowUp aria-hidden="true" className="size-4" />
									</Button>
									<Button
										type="button"
										size="sm"
										variant="ghost"
										aria-label={`Di chuyển câu ${num} xuống`}
										disabled={index === questions.length - 1}
										onClick={() => moveRow(index, 1)}
									>
										<ArrowDown aria-hidden="true" className="size-4" />
									</Button>
									<Button
										type="button"
										size="sm"
										variant="ghost"
										aria-label={`Xoá câu ${num}`}
										disabled={!canRemove}
										onClick={() => removeRow(index)}
										className="text-destructive hover:text-destructive"
									>
										<Trash2 aria-hidden="true" className="size-4" />
									</Button>
								</div>
							</div>

							<Field
								label={`Lời thoại câu ${num}`}
								required={status === "ready"}
								htmlFor={`shadowing-stem-${index}`}
								error={stemError}
							>
								<Input
									id={`shadowing-stem-${index}`}
									value={item.stem}
									maxLength={SHADOWING_MAX_LENGTH}
									placeholder="Ví dụ: Good morning, how can I help you today?"
									onChange={(event) =>
										updateRow(index, { stem: event.target.value })
									}
								/>
							</Field>

							<Field
								label={`Dịch nghĩa tiếng Việt câu ${num} (tuỳ chọn)`}
								htmlFor={`shadowing-translation-${index}`}
								error={translationError}
							>
								<Input
									id={`shadowing-translation-${index}`}
									value={translationVal}
									maxLength={SHADOWING_MAX_LENGTH}
									placeholder="Ví dụ: Chào buổi sáng, hôm nay tôi có thể giúp gì cho bạn?"
									onChange={(event) =>
										updateRow(index, { translation: event.target.value })
									}
								/>
							</Field>
						</div>
					);
				})}
			</div>
		</div>
	);
}
