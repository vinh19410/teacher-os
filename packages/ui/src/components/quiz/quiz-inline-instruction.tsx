import {
	QUIZ_ANSWER_VALUE_MAX,
	type QuizVerdict,
} from "@teacher-os/api/contracts";
import type { QuizPartQuestion } from "@teacher-os/api/lib/quiz-parts";
import {
	type QuizChoiceRow,
	questionAnchorId,
} from "@teacher-os/ui/components/quiz/quiz-question-item";
import {
	QuizReviewChip,
	type QuizReviewInfo,
	QuizReviewItem,
} from "@teacher-os/ui/components/quiz/quiz-review-item";
import {
	VERDICT_BLOCK_CLASSES,
	VERDICT_SOLID_CLASSES,
	VERDICT_TEXT_CLASSES,
	VerdictIcon,
} from "@teacher-os/ui/components/quiz/quiz-verdict";
import {
	type ActiveEvidenceFocus,
	type EvidenceHighlightTarget,
	evidenceSpanId,
	findEvidenceElements,
	type ResolvedEvidenceSpan,
	resolveEvidenceSpans,
	splitLeafWithAnnotationsAndEvidence,
} from "@teacher-os/ui/lib/evidence-highlights";
import {
	formatInlineBankOptionLabel,
	type InlineHtmlNode,
	type ParsedInlineInstruction,
} from "@teacher-os/ui/lib/inline-instruction";
import { RICH_TEXT_CONTENT_CLASSES } from "@teacher-os/ui/lib/rich-text-content-classes";
import { cn } from "@teacher-os/ui/lib/utils";
import { Fragment, type ReactNode, useEffect, useMemo, useRef } from "react";

const INLINE_BLOCK_TAGS = new Set([
	"p",
	"h2",
	"h3",
	"h4",
	"li",
	"blockquote",
	"pre",
	"tr",
	"th",
	"td",
]);
const EMPTY_ANNOTATION_ENDS = new Map<string, number>();
const EMPTY_EVIDENCE_ENDS = new Map<string, number>();

function buildInlineEvidenceModel(
	nodes: readonly InlineHtmlNode[],
	targets: readonly EvidenceHighlightTarget[],
): {
	spans: ResolvedEvidenceSpan[];
	leafRanges: WeakMap<InlineHtmlNode, { start: number; end: number }>;
} {
	const leafRanges = new WeakMap<
		InlineHtmlNode,
		{ start: number; end: number }
	>();
	if (targets.length === 0) {
		return { spans: [], leafRanges };
	}
	const chunks: string[] = [];
	const blockBreakOffsets = new Set<number>();
	let cursor = 0;
	let pendingBreak = false;

	const recordBreak = () => {
		if (cursor > 0) {
			pendingBreak = true;
		}
	};

	const walk = (list: readonly InlineHtmlNode[]) => {
		for (const node of list) {
			if (node.kind === "text") {
				if (node.text.length === 0) continue;
				if (pendingBreak) {
					blockBreakOffsets.add(cursor);
					pendingBreak = false;
				}
				const start = cursor;
				cursor += node.text.length;
				chunks.push(node.text);
				leafRanges.set(node, { start, end: cursor });
				continue;
			}
			if (node.kind === "slot" || node.tag === "br" || node.tag === "hr") {
				recordBreak();
				continue;
			}
			const isBlock = INLINE_BLOCK_TAGS.has(node.tag);
			if (isBlock) recordBreak();
			walk(node.children);
			if (isBlock) recordBreak();
		}
	};

	walk(nodes);
	const canonicalText = chunks.join("");
	const spans = resolveEvidenceSpans(canonicalText, targets, {
		blockBreakOffsets,
	});
	return { spans, leafRanges };
}

const MAX_INLINE_INPUT_WIDTH_CH = 36;

const VERDICT_CONTROL_CLASSES: Record<QuizVerdict, string> = {
	correct:
		"border-verdict-correct bg-verdict-correct-soft font-medium text-verdict-correct",
	wrong:
		"border-verdict-wrong bg-verdict-wrong-soft text-verdict-wrong line-through",
	skipped: "border-input border-dashed bg-muted text-muted-foreground",
};

interface InlineAnswerSlotProps {
	q: number;
	number: number;
	choiceRows: readonly QuizChoiceRow[];
	optionBank: readonly string[];
	value: string;
	onAnswer: (q: number, value: string) => void;
	isCurrent: boolean;
	reviewMode: boolean;
	info?: QuizReviewInfo;
}

function InlineAnswerSlot({
	q,
	number,
	choiceRows,
	optionBank,
	value,
	onAnswer,
	isCurrent,
	reviewMode,
	info,
}: InlineAnswerSlotProps) {
	const verdict = reviewMode && info ? info.verdict : null;
	const inlineKey = info ? info.answerSetKey?.trim() || info.key.trim() : "";
	const answered = value.trim().length > 0;
	const widthCh = Math.min(
		MAX_INLINE_INPUT_WIDTH_CH,
		Math.max(8, value.length + 2),
	);
	const hasUnmatchedValue =
		answered && !choiceRows.some((row) => row.value === value);

	const controlStateClass = verdict
		? VERDICT_CONTROL_CLASSES[verdict]
		: !reviewMode && isCurrent
			? "border-primary bg-background text-foreground ring-2 ring-primary/30"
			: "border-input bg-background text-foreground";

	return (
		<span
			id={reviewMode ? questionAnchorId(q) : undefined}
			tabIndex={reviewMode ? -1 : undefined}
			data-testid="quiz-inline-slot"
			data-question={q}
			data-verdict={verdict ?? undefined}
			className={cn(
				"mx-1 my-0.5 inline-flex max-w-full flex-wrap items-center gap-1 align-baseline font-normal not-italic no-underline",
				reviewMode && "scroll-mt-24 rounded-sm focus-visible:outline-none",
				reviewMode && isCurrent && "ring-2 ring-primary ring-offset-1",
			)}
		>
			<span
				data-testid="quiz-inline-badge"
				aria-hidden="true"
				className={cn(
					"inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full border px-1.5 font-mono font-semibold text-[11px] tabular-nums transition-colors",
					verdict
						? VERDICT_SOLID_CLASSES[verdict]
						: isCurrent || answered
							? "border-transparent bg-primary text-primary-foreground"
							: "border-border bg-muted text-foreground",
					!reviewMode && isCurrent && "ring-2 ring-primary ring-offset-1",
				)}
			>
				{number}
			</span>

			{choiceRows.length === 0 ? (
				<input
					type="text"
					id={!reviewMode ? questionAnchorId(q) : undefined}
					aria-label={`Điền đáp án câu ${number}`}
					autoComplete="off"
					spellCheck={false}
					maxLength={QUIZ_ANSWER_VALUE_MAX}
					disabled={reviewMode}
					value={value}
					placeholder={reviewMode && verdict === "skipped" ? "—" : undefined}
					onChange={(event) => onAnswer(q, event.target.value)}
					style={{ width: `${widthCh}ch` }}
					className={cn(
						"min-w-[8ch] max-w-full scroll-mt-24 rounded-md border px-2 py-0.5 font-mono text-base transition-colors focus-visible:border-primary focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-default disabled:opacity-100 md:text-sm",
						controlStateClass,
					)}
				/>
			) : (
				<select
					id={!reviewMode ? questionAnchorId(q) : undefined}
					aria-label={`Chọn đáp án câu ${number}`}
					disabled={reviewMode}
					value={value}
					onChange={(event) => onAnswer(q, event.target.value)}
					className={cn(
						"select-chevron max-w-[min(100%,13rem)] scroll-mt-24 truncate rounded-md border py-0.5 pr-9 pl-2 text-base transition-colors focus-visible:border-primary focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-default disabled:opacity-100 sm:max-w-[min(100%,16rem)] md:text-sm",
						controlStateClass,
					)}
				>
					<option value="">
						{reviewMode && verdict === "skipped" ? "—" : "— Chọn —"}
					</option>
					{choiceRows.map((row, idx) => {
						const bankEntry = optionBank[idx];
						const label =
							!row.label && bankEntry
								? formatInlineBankOptionLabel(row.value, bankEntry)
								: row.label
									? `${row.label} — ${row.text}`
									: row.text;
						return (
							<option key={row.value} value={row.value}>
								{label}
							</option>
						);
					})}
					{hasUnmatchedValue && <option value={value}>{value}</option>}
				</select>
			)}

			{reviewMode && verdict && info && (
				<>
					<VerdictIcon
						verdict={verdict}
						className={cn("size-3.5 shrink-0", VERDICT_TEXT_CLASSES[verdict])}
					/>
					{(verdict === "wrong" || verdict === "skipped") &&
						inlineKey.length > 0 && (
							<span
								data-testid="quiz-inline-key"
								className="inline-flex items-center rounded border border-verdict-correct/40 bg-verdict-correct-soft px-1.5 py-0.5 font-medium font-mono text-verdict-correct text-xs"
							>
								→ {inlineKey}
							</span>
						)}
				</>
			)}
		</span>
	);
}

interface RenderContext {
	questionsByQ: ReadonlyMap<number, Pick<QuizPartQuestion, "q" | "number">>;
	choiceRowsByQ: ReadonlyMap<number, readonly QuizChoiceRow[]>;
	optionBankByQ: ReadonlyMap<number, readonly string[]>;
	answers: Record<number, string>;
	onAnswer: (q: number, value: string) => void;
	currentQuestion: number | null;
	reviewMode: boolean;
	review?: Record<number, QuizReviewInfo>;
	resolvedSpans: readonly ResolvedEvidenceSpan[];
	leafRanges: WeakMap<InlineHtmlNode, { start: number; end: number }>;
	activeEvidence: ActiveEvidenceFocus | null;
}

function renderInlineNodes(
	nodes: readonly InlineHtmlNode[],
	parentKey: string,
	ctx: RenderContext,
): ReactNode[] {
	const rendered: ReactNode[] = [];
	let idx = 0;

	for (const node of nodes) {
		const key = `${parentKey}-${idx}`;
		idx += 1;

		if (node.kind === "text") {
			const leafRange = ctx.leafRanges.get(node);
			if (!leafRange || ctx.resolvedSpans.length === 0) {
				rendered.push(<Fragment key={key}>{node.text}</Fragment>);
				continue;
			}
			const slices = splitLeafWithAnnotationsAndEvidence(
				{ start: leafRange.start, end: leafRange.end, text: node.text },
				[],
				ctx.resolvedSpans,
				EMPTY_ANNOTATION_ENDS,
				EMPTY_EVIDENCE_ENDS,
			);
			rendered.push(
				<Fragment key={key}>
					{slices.map((slice) => {
						if (slice.evidences.length === 0) {
							return (
								<Fragment key={`${key}-t-${slice.start}`}>
									{slice.text}
								</Fragment>
							);
						}
						const idsAttr = slice.evidences.map((ev) => ev.id).join(" ");
						const isActive = Boolean(
							ctx.activeEvidence &&
								slice.evidences.some((ev) => ev.id === ctx.activeEvidence?.id),
						);
						return (
							<mark
								key={`${key}-ev-${slice.start}`}
								className="evidence-hl"
								data-evidence-ids={idsAttr}
								data-active={isActive ? "true" : undefined}
							>
								{slice.text}
							</mark>
						);
					})}
				</Fragment>,
			);
			continue;
		}

		if (node.kind === "slot") {
			const q = node.question.q;
			const question = ctx.questionsByQ.get(q) ?? {
				q,
				number: node.question.number,
			};
			rendered.push(
				<InlineAnswerSlot
					key={`slot-${q}`}
					q={q}
					number={question.number}
					choiceRows={ctx.choiceRowsByQ.get(q) ?? []}
					optionBank={ctx.optionBankByQ.get(q) ?? []}
					value={ctx.answers[q] ?? ""}
					onAnswer={ctx.onAnswer}
					isCurrent={ctx.currentQuestion === q}
					reviewMode={ctx.reviewMode}
					info={ctx.review?.[q]}
				/>,
			);
			continue;
		}

		if (node.tag === "br") {
			rendered.push(<br key={key} />);
			continue;
		}

		if (node.tag === "hr") {
			rendered.push(<hr key={key} />);
			continue;
		}

		const children = renderInlineNodes(node.children, key, ctx);

		if (node.tag === "table") {
			rendered.push(
				<div key={key} className="my-2 max-w-full overflow-x-auto">
					<table>{children}</table>
				</div>,
			);
			continue;
		}

		if (node.tag === "a") {
			if (node.attrs?.href) {
				rendered.push(
					<a
						key={key}
						href={node.attrs.href}
						target="_blank"
						rel="noopener noreferrer"
					>
						{children}
					</a>,
				);
			} else {
				rendered.push(<span key={key}>{children}</span>);
			}
			continue;
		}

		if (node.tag === "td") {
			rendered.push(
				<td
					key={key}
					colSpan={node.attrs?.colSpan}
					rowSpan={node.attrs?.rowSpan}
				>
					{children}
				</td>,
			);
			continue;
		}

		if (node.tag === "th") {
			rendered.push(
				<th
					key={key}
					colSpan={node.attrs?.colSpan}
					rowSpan={node.attrs?.rowSpan}
				>
					{children}
				</th>,
			);
			continue;
		}

		const Tag = node.tag;
		rendered.push(<Tag key={key}>{children}</Tag>);
	}

	return rendered;
}

export interface QuizInlineInstructionProps {
	parsed: ParsedInlineInstruction;
	questions: readonly QuizPartQuestion[];
	choiceRowsByQ: ReadonlyMap<number, readonly QuizChoiceRow[]>;
	optionBankByQ: ReadonlyMap<number, readonly string[]>;
	answers: Record<number, string>;
	onAnswer: (q: number, value: string) => void;
	currentQuestion: number | null;
	mode?: "take" | "review";
	review?: Record<number, QuizReviewInfo>;
}

export function QuizInlineInstruction({
	parsed,
	questions,
	choiceRowsByQ,
	optionBankByQ,
	answers,
	onAnswer,
	currentQuestion,
	mode = "take",
	review,
}: QuizInlineInstructionProps) {
	const reviewMode = mode === "review";
	const inlineContainerRef = useRef<HTMLDivElement>(null);
	const questionsByQ = new Map<
		number,
		Pick<QuizPartQuestion, "q" | "number">
	>();
	for (const question of questions) {
		questionsByQ.set(question.q, question);
	}

	const reviewedBound =
		reviewMode && review
			? questions.filter(
					(question) =>
						parsed.boundQuestionQs.has(question.q) &&
						review[question.q] !== undefined,
				)
			: [];

	const { inlineQuestionHighlights, activeEvidence } = useMemo(() => {
		const targets: EvidenceHighlightTarget[] = [];
		let active: ActiveEvidenceFocus | null = null;
		if (reviewMode && review) {
			for (const question of questions) {
				if (!parsed.boundQuestionQs.has(question.q)) continue;
				const info = review[question.q];
				if (!info) continue;
				if (!active && info.activeEvidence) {
					active = info.activeEvidence;
				}
				info.explanationRefs?.forEach((ref, refIndex) => {
					if (ref.source !== "question") return;
					targets.push({
						id: evidenceSpanId("question", question.q, refIndex),
						questionIndex: question.q,
						questionNumber: question.number,
						quote: ref.quote,
						source: "question",
					});
				});
			}
		}
		return { inlineQuestionHighlights: targets, activeEvidence: active };
	}, [reviewMode, review, questions, parsed.boundQuestionQs]);

	const inlineEvidence = useMemo(
		() => buildInlineEvidenceModel(parsed.nodes, inlineQuestionHighlights),
		[parsed.nodes, inlineQuestionHighlights],
	);
	const lastHandledSeqRef = useRef<number | null>(null);

	useEffect(() => {
		if (
			!reviewMode ||
			!activeEvidence ||
			activeEvidence.source !== "question" ||
			!parsed.boundQuestionQs.has(activeEvidence.questionIndex) ||
			activeEvidence.scrollSeq <= 0
		) {
			return;
		}
		if (activeEvidence.scrollSeq === lastHandledSeqRef.current) return;
		lastHandledSeqRef.current = activeEvidence.scrollSeq;
		const target = findEvidenceElements(
			inlineContainerRef.current,
			activeEvidence.id,
		)[0];
		target?.scrollIntoView?.({ behavior: "smooth", block: "center" });
	}, [reviewMode, activeEvidence, parsed.boundQuestionQs]);

	return (
		<>
			<div
				ref={inlineContainerRef}
				data-testid="quiz-inline-instruction"
				className={cn(
					parsed.isHtml ? RICH_TEXT_CONTENT_CLASSES : "whitespace-pre-line",
					"text-foreground text-sm leading-[2]",
				)}
			>
				{renderInlineNodes(parsed.nodes, "root", {
					questionsByQ,
					choiceRowsByQ,
					optionBankByQ,
					answers,
					onAnswer,
					currentQuestion,
					reviewMode,
					review,
					resolvedSpans: inlineEvidence.spans,
					leafRanges: inlineEvidence.leafRanges,
					activeEvidence,
				})}
			</div>

			{reviewedBound.length > 0 && review && (
				<details
					data-testid="quiz-inline-review-details"
					className="mt-3 rounded-lg border border-border bg-muted/30 p-3 text-sm"
				>
					<summary className="cursor-pointer select-none rounded-sm font-medium text-foreground focus-visible:outline-2 focus-visible:outline-ring">
						Đáp án &amp; Giải thích ({reviewedBound.length} câu)
					</summary>
					<div className="mt-3 flex flex-col gap-2.5">
						{reviewedBound.map((question) => {
							const info = review[question.q];
							if (!info) return null;
							return (
								<div
									key={question.q}
									tabIndex={-1}
									data-inline-review-q={question.q}
									className={cn(
										"scroll-mt-24 rounded-md px-3 py-2 text-sm focus-visible:outline-none",
										VERDICT_BLOCK_CLASSES[info.verdict],
									)}
								>
									<div className="flex flex-wrap items-center gap-2">
										<strong className="font-semibold">
											{question.number}.
										</strong>
										<QuizReviewChip info={info} />
									</div>
									<QuizReviewItem
										info={
											info.questionIndex === undefined
												? {
														...info,
														questionIndex: question.q,
														questionNumber: question.number,
													}
												: info
										}
									/>
								</div>
							);
						})}
					</div>
				</details>
			)}
		</>
	);
}
