import {
	QUIZ_ANSWER_VALUE_MAX,
	type QuizVerdict,
} from "@teacher-os/api/contracts";
import { AnnotatableTextSurface } from "@teacher-os/ui/components/quiz/annotatable-text-surface";
import { useStudyAnnotationContext } from "@teacher-os/ui/components/quiz/study-annotation-context";
import {
	countBlanks,
	parseTableStem,
	splitStemByMarker,
	TABLECOMP_TYPE,
} from "@teacher-os/ui/lib/cloze";
import {
	type ActiveEvidenceFocus,
	type EvidenceHighlightTarget,
	resolveEvidenceSpans,
	splitPlainTextWithEvidence,
} from "@teacher-os/ui/lib/evidence-highlights";
import { cn } from "@teacher-os/ui/lib/utils";
import { Fragment } from "react";

/**
 * Shared student-facing stem renderer (phase-03 FR5). One implementation for
 * BOTH preview surfaces and the take screen — the marker regex lives only in
 * `@teacher-os/ui/lib/cloze` (`splitStemByMarker` / `countBlanks`), never
 * here.
 *
 *  - 1 marker → before-text + a sized blank input + after-text. Consecutive
 *    completion rows render in sequence and reconstruct the passage.
 *  - 0 markers → the stem verbatim (legacy prompts, FR7 backward compat).
 *  - tablecomp stems with the `[table] r{h} c{c}:` prefix → a labeled row
 *    "Hàng h — Cột c: <row> / <col>" plus the input (labeled list layout, no
 *    full grid reconstruction this phase).
 *
 * Two modes (RT#8 — take payloads carry NO answer key):
 *  - preview (teacher surfaces): `answer` sizes the blank
 *    (`max(trimmed.length, 2) + 4`ch). The key is used ONLY for that width —
 *    it must never leak into the student paper (the e2e leak-checks pin
 *    this).
 *  - interactive (take screen): pass `onChange` (+ `value`) to get a
 *    controlled, editable blank sized by the LEARNER value
 *    (`max(MIN_BLANK_WIDTH_CH, value.length + 2)`ch) — the answer key never
 *    sizes an interactive blank, so width is not a key-length oracle.
 */

/** Interactive width floor (ch) — equals the preview floor `max(len,2)+4`
 * so an empty learner blank sizes like the shortest preview blank. */
const MIN_BLANK_WIDTH_CH = 6;

/** Ô điền tô theo verdict khi soi bài (undefined = take/preview, không đổi). */
const VERDICT_INPUT_CLASSES: Record<QuizVerdict, string> = {
	correct: "border-b-verdict-correct text-verdict-correct",
	wrong: "border-b-verdict-wrong text-verdict-wrong line-through",
	skipped: "border-b-border border-dashed text-muted-foreground",
};

function blankInput({
	widthCh,
	number,
	value,
	onChange,
	verdict,
}: {
	widthCh: number;
	number?: number;
	value?: string;
	onChange?: (value: string) => void;
	verdict?: QuizVerdict;
}) {
	const ariaLabel =
		number === undefined ? "Chỗ điền đáp án" : `Điền đáp án câu ${number}`;
	const className = cn(
		// disabled:opacity-100 — fieldset review disabled không được làm mờ
		// màu verdict của ô điền (#351).
		"mx-[2px] rounded-sm border-b-2 bg-background px-1 align-baseline font-mono text-sm disabled:opacity-100",
		verdict ? VERDICT_INPUT_CLASSES[verdict] : "border-input",
	);
	const style = { width: `${widthCh}ch` };
	if (onChange) {
		return (
			<input
				aria-label={ariaLabel}
				className={className}
				style={style}
				// Cap bằng contract autosave (code-review F2) — paste dài không
				// sinh PATCH 400.
				maxLength={QUIZ_ANSWER_VALUE_MAX}
				value={value ?? ""}
				onChange={(event) => onChange(event.target.value)}
			/>
		);
	}
	return (
		<input
			readOnly
			aria-label={ariaLabel}
			className={className}
			style={style}
		/>
	);
}

export function renderHighlightedQuestionText(
	text: string,
	evidenceHighlights?: readonly EvidenceHighlightTarget[],
	activeEvidence?: ActiveEvidenceFocus | null,
) {
	if (!text || !evidenceHighlights || evidenceHighlights.length === 0) {
		return text;
	}
	const spans = resolveEvidenceSpans(text, evidenceHighlights);
	if (spans.length === 0) return text;
	const slices = splitPlainTextWithEvidence(text, spans);
	return slices.map((slice) => {
		if (slice.evidences.length === 0) {
			return <Fragment key={`t-${slice.start}`}>{slice.text}</Fragment>;
		}
		const idsAttr = slice.evidences.map((ev) => ev.id).join(" ");
		const isActive = Boolean(
			activeEvidence &&
				slice.evidences.some((ev) => ev.id === activeEvidence.id),
		);
		return (
			<mark
				key={`ev-${slice.start}`}
				className="evidence-hl"
				data-evidence-ids={idsAttr}
				data-active={isActive ? "true" : undefined}
			>
				{slice.text}
			</mark>
		);
	});
}

export function ClozeStemText({
	stem,
	answer,
	value,
	onChange,
	typeId,
	number,
	verdict,
	evidenceHighlights,
	activeEvidence,
	surfaceIdPrefix,
}: {
	stem: string;
	/** Auto-grading key — preview-mode input width only, never rendered. */
	answer?: string;
	/** Learner's current answer (interactive mode). */
	value?: string;
	/** Interactive mode: report edits. Its presence switches the blank to an
	 * editable controlled input sized by `value`, never by `answer`. */
	onChange?: (value: string) => void;
	/** Type id when known — tablecomp stems get the labeled-row layout. */
	typeId?: string;
	number?: number;
	/** Verdict chấm của câu — chỉ review truyền; tô viền dưới + chữ ô điền. */
	verdict?: QuizVerdict;
	/** Dẫn chứng cụm từ trong đề câu hỏi để highlight khi xem lại. */
	evidenceHighlights?: readonly EvidenceHighlightTarget[];
	/** Dẫn chứng đang được focus từ lời giải thích. */
	activeEvidence?: ActiveEvidenceFocus | null;
	/** Prefix cho surfaceId khi bọc text stem bằng AnnotatableTextSurface (LMS-FB-26). */
	surfaceIdPrefix?: string;
}) {
	const studyCtx = useStudyAnnotationContext();
	const renderSegment = (segText: string, suffix: string) => {
		if (!segText) return null;
		if (studyCtx && surfaceIdPrefix) {
			return (
				<AnnotatableTextSurface
					variant="compact"
					as="span"
					surfaceId={`${surfaceIdPrefix}-${suffix}`}
					text={segText}
					evidenceHighlights={evidenceHighlights}
					activeEvidence={activeEvidence}
				/>
			);
		}
		return renderHighlightedQuestionText(
			segText,
			evidenceHighlights,
			activeEvidence,
		);
	};
	const interactive = onChange !== undefined;
	const widthCh = interactive
		? Math.max(MIN_BLANK_WIDTH_CH, (value ?? "").length + 2)
		: Math.max((answer ?? "").trim().length, 2) + 4;
	const isTableStemType =
		typeId === TABLECOMP_TYPE ||
		typeId === "summary" ||
		typeId === "fill_blank";
	if (isTableStemType) {
		const ref = parseTableStem(stem);
		if (ref) {
			const titles =
				ref.rowTitle || ref.colTitle ? (
					<>
						{" "}
						{renderSegment(`${ref.rowTitle} / ${ref.colTitle}`, "table-title")}
					</>
				) : (
					""
				);
			return (
				<>
					<span>
						Hàng {ref.row} — Cột {ref.col}:{titles}
					</span>
					{blankInput({ widthCh, number, value, onChange, verdict })}
				</>
			);
		}
		// A hand-typed tablecomp stem: fall through to the marker layout.
	}
	if (countBlanks(stem) === 0) {
		const highlighted = renderSegment(stem, "stem");
		if (interactive) {
			return (
				<>
					{highlighted}{" "}
					{blankInput({ widthCh, number, value, onChange, verdict })}
				</>
			);
		}
		return <>{highlighted}</>;
	}
	const [before, after] = splitStemByMarker(stem);
	return (
		<>
			{renderSegment(before, "before")}
			{blankInput({ widthCh, number, value, onChange, verdict })}
			{renderSegment(after, "after")}
		</>
	);
}
