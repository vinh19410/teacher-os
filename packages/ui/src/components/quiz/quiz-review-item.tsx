import type { QuizVerdict } from "@teacher-os/api/contracts";
import { isEmptyRichText } from "@teacher-os/api/rich-text";
import { RichTextBody } from "@teacher-os/ui/components/assignments/rich-text-body";
import {
	VERDICT_CHIP_CLASSES,
	VerdictIcon,
} from "@teacher-os/ui/components/quiz/quiz-verdict";
import { cn } from "@teacher-os/ui/lib/utils";

/** Dữ liệu review 1 câu (từ detail payload — key/verdict chỉ có sau nộp). */
export interface QuizReviewInfo {
	verdict: QuizVerdict;
	/** Đáp án đúng (canonical — grader so normalize với đáp án học viên). */
	key: string;
	/** Các đáp án thay thế, phân tách " / " (ALT_SEPARATOR của grader). */
	alts: string;
	/** Đáp án học viên — null = bỏ qua. */
	answer: string | null;
	/** Ghi chú nội bộ/hướng dẫn thêm của đề (không dùng làm fallback Giải thích
	 * để tránh lộ link nguồn ngoài cho học viên). */
	note: string;
	/** Giải thích đáp án riêng của câu (rich text, #358 hoặc GPT-6 Luna) —
	 * chỉ có ở detail sau nộp. */
	explanation?: string;
	/** Đang tạo giải thích bằng AI ở nền cho câu hỏi này. */
	explanationGenerating?: boolean;
	/** Nhãn tập đáp án hợp lệ (UI-only) cho câu thuộc nhóm chấm không thứ tự. */
	answerSetKey?: string;
	/** Nhãn đứng trước đáp án đã chọn khi sai (mặc định: "Bạn trả lời"). */
	answerLabel?: string;
	/** Nhãn badge trên lựa chọn sai (mặc định: "Bạn chọn"). */
	selectedMarkLabel?: string;
}

/** Nội dung disclosure "Giải thích": chỉ dùng giải thích riêng của câu
 * (giáo viên soạn hoặc AI tạo); tuyệt đối không fallback `note` đề;
 * rỗng → null (ẩn disclosure). */
export function quizReviewExplanation(
	info: Pick<QuizReviewInfo, "explanation"> & { note?: string },
): string | null {
	const explanation = info.explanation?.trim() ?? "";
	return explanation.length > 0 && !isEmptyRichText(explanation)
		? explanation
		: null;
}

/**
 * Nội dung chip theo verdict: đúng → nhãn "Đúng"; sai → đáp án học viên
 * (tại sao sai, nhìn ngay); bỏ qua → "Chưa trả lời".
 */
export function quizReviewChipText(
	info: Pick<QuizReviewInfo, "verdict" | "answer">,
): string {
	if (info.verdict === "correct") return "Đúng";
	if (info.verdict === "wrong") return info.answer ?? "Sai";
	return "Chưa trả lời";
}

/**
 * Chip verdict (issue #351): to hơn mức 12px cũ, kèm icon ✓/✗/–, render cạnh
 * số câu trong QuizQuestionItem (review). Token theo VERDICT_CHIP_CLASSES —
 * ngoại lệ chấm điểm của hệ đơn sắc + cam (DESIGN.md).
 */
export function QuizReviewChip({ info }: { info: QuizReviewInfo }) {
	return (
		<span
			data-testid="quiz-review-chip"
			className={cn(
				"inline-flex max-w-full items-center gap-1 truncate rounded-full border px-2.5 py-1 align-middle font-[590] text-[13px] tracking-tight",
				VERDICT_CHIP_CLASSES[info.verdict],
			)}
		>
			<VerdictIcon verdict={info.verdict} className="size-3.5" />
			{/* truncate phải nằm trên text node — flex item ẩn danh không có
				ellipsis (cùng pattern với attempt-compact-list). */}
			<span className="truncate">{quizReviewChipText(info)}</span>
		</span>
	);
}

/**
 * Khối review chèn dưới mỗi câu ở detail screen: dòng "Đáp án: X — thay thế:
 * a / b" (+ "Bạn trả lời" khi sai) + disclosure "Giải thích" (native
 * <details>, không cần JS — giải thích riêng của câu, hoặc trạng thái chờ AI
 * nếu đang tạo). Chip verdict render ở dòng số câu — khối này chỉ giữ metadata.
 * Render trong fieldset disabled của câu nên không cần tự khóa input.
 */
export function QuizReviewItem({ info }: { info: QuizReviewInfo }) {
	const alts = info.alts
		.split(" / ")
		.map((alt) => alt.trim())
		.filter(Boolean);
	const explanation = quizReviewExplanation(info);
	const answerSetKey = info.answerSetKey?.trim() ?? "";
	const displayKey = answerSetKey || info.key;
	return (
		<div
			data-testid="quiz-review-item"
			data-verdict={info.verdict}
			className="mt-2 border-border border-t pt-2 text-[13px]"
		>
			<p className="text-muted-foreground">
				Đáp án:{" "}
				<span className="font-medium font-mono text-verdict-correct">
					{displayKey}
				</span>
				{answerSetKey.length > 0 && (
					<span className="ml-1 text-muted-foreground text-xs">
						(không tính thứ tự)
					</span>
				)}
				{alts.length > 0 && (
					<>
						{" — thay thế: "}
						<span className="font-mono text-foreground">
							{alts.join(" / ")}
						</span>
					</>
				)}
			</p>
			{info.verdict === "wrong" && info.answer !== null && (
				<p className="mt-1 text-muted-foreground">
					{info.answerLabel ?? "Bạn trả lời"}:{" "}
					<span className="font-mono text-verdict-wrong line-through">
						{info.answer}
					</span>
				</p>
			)}
			{explanation !== null ? (
				<details
					className="mt-1.5"
					data-testid="quiz-review-explanation"
					data-source="question"
				>
					<summary className="cursor-pointer select-none rounded-sm font-medium text-primary focus-visible:outline-2 focus-visible:outline-ring">
						Giải thích
					</summary>
					{/* Rich text (#423 soạn bằng editor hoặc AI) — RichTextBody sanitize
						HTML, dữ liệu plain cũ giữ pre-wrap như trước. */}
					<RichTextBody
						text={explanation}
						legacyWhitespace="pre-wrap"
						className="mt-1 text-muted-foreground leading-[1.55]"
					/>
				</details>
			) : info.explanationGenerating ? (
				<p
					data-testid="quiz-review-explanation-pending"
					className="mt-1.5 text-muted-foreground text-xs"
				>
					Đang tạo giải thích bằng AI…
				</p>
			) : null}
		</div>
	);
}
