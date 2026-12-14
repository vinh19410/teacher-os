import type {
	QuizExplanationRef,
	QuizExplanationRefSource,
	QuizVerdict,
} from "@teacher-os/api/contracts";
import { isEmptyRichText } from "@teacher-os/api/rich-text";
import { RichTextBody } from "@teacher-os/ui/components/assignments/rich-text-body";
import {
	VERDICT_CHIP_CLASSES,
	VerdictIcon,
} from "@teacher-os/ui/components/quiz/quiz-verdict";
import {
	type ActiveEvidenceFocus,
	evidenceSpanId,
	splitExplanationWithRefHighlights,
} from "@teacher-os/ui/lib/evidence-highlights";
import { RICH_TEXT_ALLOWED_TAGS } from "@teacher-os/ui/lib/rich-text-sanitize";
import { cn } from "@teacher-os/ui/lib/utils";
import { Fragment } from "react";

export type { ActiveEvidenceFocus };

const REF_SOURCE_LABELS: Record<QuizExplanationRefSource, string> = {
	passage: "Bài đọc",
	transcript: "Transcript",
	question: "Đề bài",
};

/** Nhãn trung tính hiển thị khi phần giải thích đáp án đang tải ở nền. */
export const QUIZ_EXPLANATION_LOADING_LABEL = "Đang tải phần giải thích…";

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
	/** Dẫn chứng cụm từ tiếng Anh đã được server kiểm chứng (`?includeRefs=1`). */
	explanationRefs?: QuizExplanationRef[];
	/** Chỉ số 0-based của câu hỏi dùng làm prefix ID highlight. */
	questionIndex?: number;
	/** Số thứ tự 1-based hiển thị cho badge điều hướng. */
	questionNumber?: number;
	/** Trạng thái dẫn chứng đang được highlight ở bài đọc/transcript/đề. */
	activeEvidence?: ActiveEvidenceFocus | null;
	/** Handler bấm vào cụm tiếng Anh dẫn chứng để nhảy tới bài gốc. */
	onFocusEvidence?: (focus: Omit<ActiveEvidenceFocus, "scrollSeq">) => void;
	/** Đang tạo giải thích bằng AI ở nền cho câu hỏi này. */
	explanationGenerating?: boolean;
	/** Nhãn tập đáp án hợp lệ (UI-only) cho câu thuộc nhóm chấm không thứ tự. */
	answerSetKey?: string;
	/** Nhãn đứng trước đáp án đã chọn khi sai (mặc định: "Bạn trả lời"). */
	answerLabel?: string;
	/** Nhãn badge trên lựa chọn sai (mặc định: "Bạn chọn"). */
	selectedMarkLabel?: string;
}

const PAIRED_OR_SINGLE_HTML_TAG_RE = /<\/?[a-z][^>]*>/i;
const RICH_TEXT_TAG_RE = new RegExp(
	`</?(?:${[...RICH_TEXT_ALLOWED_TAGS, "b", "i", "span", "div", "img"].join("|")})\\b[^>]*>`,
	"i",
);

export function QuizExplanationDisclosure({
	explanation,
	explanationRefs = [],
	resolvedRefs,
	questionIndex = 0,
	activeEvidence = null,
	onFocusEvidence,
	dataExplanationQuestions,
}: {
	explanation: string;
	explanationRefs?: readonly QuizExplanationRef[];
	resolvedRefs?: ReadonlyArray<{
		ref: QuizExplanationRef;
		id: string;
		questionIndex: number;
	}>;
	questionIndex?: number;
	activeEvidence?: ActiveEvidenceFocus | null;
	onFocusEvidence?: (focus: Omit<ActiveEvidenceFocus, "scrollSeq">) => void;
	dataExplanationQuestions?: string;
}) {
	const effectiveRefs =
		resolvedRefs ??
		explanationRefs.map((ref, idx) => ({
			ref,
			id: evidenceSpanId(ref.source, questionIndex, idx),
			questionIndex,
		}));
	const refsForMatch = effectiveRefs.map((item) => item.ref);
	// Giải thích AI (hoặc plain text) luôn đi qua React text node an toàn, không qua DOMPurify/HTML sink.
	// Server đã gỡ mọi thẻ khỏi text AI, nên khi có refs thì một thẻ thuộc danh sách của sanitizer
	// nghĩa là rich text soạn sẵn: render qua RichTextBody, chip bên dưới vẫn dẫn tới bài gốc.
	const renderManualRichHtml = (
		effectiveRefs.length > 0 ? RICH_TEXT_TAG_RE : PAIRED_OR_SINGLE_HTML_TAG_RE
	).test(explanation);
	const segments = renderManualRichHtml
		? []
		: splitExplanationWithRefHighlights(explanation, refsForMatch);

	return (
		<details
			className="mt-1.5"
			data-testid="quiz-review-explanation"
			data-source="question"
			data-explanation-questions={dataExplanationQuestions}
		>
			<summary className="cursor-pointer select-none rounded-sm font-medium text-primary focus-visible:outline-2 focus-visible:outline-ring">
				Giải thích
			</summary>
			{renderManualRichHtml ? (
				<RichTextBody
					text={explanation}
					legacyWhitespace="pre-wrap"
					className="mt-1 text-muted-foreground leading-[1.55]"
				/>
			) : (
				<p className="mt-1 whitespace-pre-line text-muted-foreground leading-[1.55]">
					{segments.map((seg, idx) => {
						if (!seg.ref) {
							return <Fragment key={`t-${idx}`}>{seg.text}</Fragment>;
						}
						const currentRef = seg.ref;
						const matchedItem = effectiveRefs[seg.refIndex ?? 0];
						const evId =
							matchedItem?.id ??
							evidenceSpanId(
								currentRef.source,
								questionIndex,
								seg.refIndex ?? 0,
							);
						const targetQuestionIndex =
							matchedItem?.questionIndex ?? questionIndex;
						const isActive = activeEvidence?.id === evId;
						if (onFocusEvidence) {
							return (
								<button
									key={`r-${idx}-${evId}`}
									type="button"
									onClick={() =>
										onFocusEvidence({
											id: evId,
											source: currentRef.source,
											questionIndex: targetQuestionIndex,
											quote: currentRef.quote,
										})
									}
									className="inline cursor-pointer rounded-sm text-left focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
								>
									<mark
										className="evidence-hl"
										data-active={isActive ? "true" : undefined}
									>
										{seg.text}
									</mark>
								</button>
							);
						}
						return (
							<mark
								key={`r-${idx}-${evId}`}
								className="evidence-hl"
								data-active={isActive ? "true" : undefined}
							>
								{seg.text}
							</mark>
						);
					})}
				</p>
			)}
			{effectiveRefs.length > 0 && (
				<div
					data-testid="quiz-review-evidence-list"
					className="mt-2 flex flex-wrap items-center gap-1.5"
				>
					<span className="font-medium text-muted-foreground text-xs">
						Dẫn chứng:
					</span>
					{effectiveRefs.map((item) => {
						const isActive = activeEvidence?.id === item.id;
						return (
							<button
								key={`${item.id}-${item.ref.quote}`}
								type="button"
								data-testid="quiz-review-evidence-ref"
								data-ref-source={item.ref.source}
								data-evidence-id={item.id}
								aria-pressed={isActive}
								onClick={() =>
									onFocusEvidence?.({
										id: item.id,
										source: item.ref.source,
										questionIndex: item.questionIndex,
										quote: item.ref.quote,
									})
								}
								className={cn(
									"inline-flex max-w-full cursor-pointer flex-wrap items-center gap-1.5 rounded-md border px-2 py-0.5 text-left text-xs transition-colors focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
									isActive
										? "border-evidence-highlight-border bg-evidence-highlight-active text-foreground ring-1 ring-evidence-highlight-border"
										: "border-evidence-highlight-border/60 bg-evidence-highlight text-foreground hover:bg-evidence-highlight-active",
								)}
							>
								<span className="min-w-0 break-words font-medium">
									“{item.ref.quote}”
								</span>
								<span className="shrink-0 rounded bg-background/80 px-1 py-0.25 font-mono text-[10px] text-muted-foreground">
									{REF_SOURCE_LABELS[item.ref.source]}
								</span>
							</button>
						);
					})}
				</div>
			)}
		</details>
	);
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
				<QuizExplanationDisclosure
					explanation={explanation}
					explanationRefs={info.explanationRefs}
					questionIndex={info.questionIndex}
					activeEvidence={info.activeEvidence}
					onFocusEvidence={info.onFocusEvidence}
					dataExplanationQuestions={
						info.questionIndex !== undefined
							? String(info.questionIndex)
							: undefined
					}
				/>
			) : info.explanationGenerating ? (
				<p
					data-testid="quiz-review-explanation-pending"
					className="mt-1.5 text-muted-foreground text-xs"
				>
					{QUIZ_EXPLANATION_LOADING_LABEL}
				</p>
			) : null}
		</div>
	);
}
