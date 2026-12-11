import { RichTextBody } from "@teacher-os/ui/components/assignments/rich-text-body";
import { AnnotatableTextSurface } from "@teacher-os/ui/components/quiz/annotatable-text-surface";
import { EvidencePassageBody } from "@teacher-os/ui/components/quiz/evidence-passage-body";
import { useStudyAnnotationContext } from "@teacher-os/ui/components/quiz/study-annotation-context";
import {
	type ActiveEvidenceFocus,
	computeLastEvidenceEndByIdForRanges,
	type EvidenceHighlightTarget,
	findEvidenceElements,
	type ResolvedEvidenceSpan,
	resolveEvidenceSpans,
	splitPlainTextWithEvidence,
} from "@teacher-os/ui/lib/evidence-highlights";
import {
	classifyTranscriptInput,
	parseTranscript,
} from "@teacher-os/ui/lib/transcript";
import { cn } from "@teacher-os/ui/lib/utils";
import { Sparkles } from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";

interface FlatTranscriptParagraph {
	turnIdx: number;
	pIdx: number;
	text: string;
	start: number;
	end: number;
}

interface ParagraphEvidenceSlice {
	spans: readonly ResolvedEvidenceSpan[];
	lastEnds: ReadonlyMap<string, number>;
}

const EMPTY_PARAGRAPH_EVIDENCE: ParagraphEvidenceSlice = {
	spans: [],
	lastEnds: new Map(),
};

function sliceEvidenceSpansForParagraph(
	meta: FlatTranscriptParagraph,
	spans: readonly ResolvedEvidenceSpan[],
	globalLastEnds: ReadonlyMap<string, number>,
): ParagraphEvidenceSlice {
	const localSpans: ResolvedEvidenceSpan[] = [];
	const localLastEnds = new Map<string, number>();
	for (const span of spans) {
		if (span.end <= meta.start || span.start >= meta.end) continue;
		const localStart = Math.max(meta.start, span.start) - meta.start;
		const localEnd = Math.min(meta.end, span.end) - meta.start;
		if (localEnd <= localStart) continue;
		localSpans.push({
			...span,
			start: localStart,
			end: localEnd,
		});
		const globalEnd = globalLastEnds.get(span.id);
		if (
			globalEnd !== undefined &&
			globalEnd > meta.start &&
			globalEnd <= meta.end
		) {
			localLastEnds.set(span.id, globalEnd - meta.start);
		}
	}
	if (localSpans.length === 0) return EMPTY_PARAGRAPH_EVIDENCE;
	return { spans: localSpans, lastEnds: localLastEnds };
}

/**
 * Renders a listening transcript cleanly across review surfaces (`QuizPaper`
 * and `StudyPackItemViewer`):
 *
 * - Rich HTML transcripts delegate to `EvidencePassageBody` (hoặc `RichTextBody` khi
 *   không có dẫn chứng/DOM).
 * - Plain-text and flat `<p>`/`<br>` transcripts are parsed deterministically
 *   into speaker turns and support multi-paragraph / speaker-prefix-stripped
 *   evidence highlights + bidirectional question jump badges.
 */
export function TranscriptBody({
	text,
	className,
	evidenceHighlights = [],
	activeEvidence = null,
	onSelectEvidenceQuestion,
	showToggle = true,
	transcriptOpen = true,
}: {
	text: string;
	className?: string;
	evidenceHighlights?: readonly EvidenceHighlightTarget[];
	activeEvidence?: ActiveEvidenceFocus | null;
	onSelectEvidenceQuestion?: (questionIndex: number) => void;
	showToggle?: boolean;
	transcriptOpen?: boolean;
}) {
	const studyCtx = useStudyAnnotationContext();
	const containerRef = useRef<HTMLDivElement>(null);
	const pendingScrollSeqRef = useRef<number | null>(null);
	const lastHandledSeqRef = useRef(0);
	const [evidenceVisible, setEvidenceVisible] = useState(true);

	const model = useMemo(() => {
		const classified = classifyTranscriptInput(text);
		if (classified.kind === "html") {
			return { kind: "html" as const };
		}
		return {
			kind: "plain" as const,
			turns: parseTranscript(classified.text),
		};
	}, [text]);

	const flatPlain = useMemo(() => {
		if (model.kind !== "plain" || model.turns.length === 0) {
			return null;
		}
		const paragraphs: FlatTranscriptParagraph[] = [];
		const blockBreakOffsets = new Set<number>();
		let flatText = "";
		model.turns.forEach((turn, turnIdx) => {
			turn.paragraphs.forEach((p, pIdx) => {
				if (flatText.length > 0) {
					blockBreakOffsets.add(flatText.length);
				}
				const start = flatText.length;
				flatText += p;
				const end = flatText.length;
				paragraphs.push({ turnIdx, pIdx, text: p, start, end });
			});
		});
		return { flatText, blockBreakOffsets, paragraphs };
	}, [model]);

	const plainSpans = useMemo(() => {
		if (!flatPlain || evidenceHighlights.length === 0) return [];
		return resolveEvidenceSpans(flatPlain.flatText, evidenceHighlights, {
			blockBreakOffsets: flatPlain.blockBreakOffsets,
			allowSpeakerPrefixStrip: true,
		});
	}, [flatPlain, evidenceHighlights]);

	const lastPlainEvidenceEnds = useMemo(() => {
		if (!flatPlain || !evidenceVisible || plainSpans.length === 0) {
			return new Map<string, number>();
		}
		return computeLastEvidenceEndByIdForRanges(
			flatPlain.paragraphs,
			plainSpans,
		);
	}, [flatPlain, evidenceVisible, plainSpans]);

	const paragraphEvidenceByKey = useMemo(() => {
		const map = new Map<string, ParagraphEvidenceSlice>();
		if (!flatPlain || !evidenceVisible || plainSpans.length === 0) {
			return map;
		}
		for (const p of flatPlain.paragraphs) {
			const sliced = sliceEvidenceSpansForParagraph(
				p,
				plainSpans,
				lastPlainEvidenceEnds,
			);
			if (sliced.spans.length > 0) {
				map.set(`${p.turnIdx}:${p.pIdx}`, sliced);
			}
		}
		return map;
	}, [flatPlain, evidenceVisible, plainSpans, lastPlainEvidenceEnds]);

	useEffect(() => {
		if (
			model.kind !== "plain" ||
			!activeEvidence ||
			activeEvidence.source !== "transcript" ||
			activeEvidence.scrollSeq <= 0
		) {
			return;
		}
		if (activeEvidence.scrollSeq !== lastHandledSeqRef.current) {
			pendingScrollSeqRef.current = activeEvidence.scrollSeq;
			lastHandledSeqRef.current = activeEvidence.scrollSeq;
			if (!evidenceVisible) {
				setEvidenceVisible(true);
				return;
			}
		}
		if (!evidenceVisible || !transcriptOpen) return;
		if (pendingScrollSeqRef.current === null) return;
		const target = findEvidenceElements(
			containerRef.current,
			activeEvidence.id,
		)[0];
		pendingScrollSeqRef.current = null;
		target?.scrollIntoView?.({ behavior: "smooth", block: "center" });
	}, [model.kind, activeEvidence, evidenceVisible, transcriptOpen]);

	if (model.kind === "html") {
		if (studyCtx) {
			return (
				<AnnotatableTextSurface
					variant="compact"
					as="div"
					surfaceId="transcript"
					text={text}
					evidenceSource="transcript"
					allowSpeakerPrefixStrip
					showEvidenceBadges
					showEvidenceToggle={showToggle}
					scrollContainerOpen={transcriptOpen}
					evidenceHighlights={evidenceHighlights}
					activeEvidence={activeEvidence}
					onSelectEvidenceQuestion={onSelectEvidenceQuestion}
					className={cn(
						"min-w-0 break-words text-foreground/90 leading-[1.7] [&_ol]:my-2 [&_p+p]:mt-2.5 [&_table]:block [&_table]:overflow-x-auto [&_ul]:my-2",
						className,
					)}
				/>
			);
		}
		if (evidenceHighlights.length > 0) {
			return (
				<EvidencePassageBody
					text={text}
					source="transcript"
					allowSpeakerPrefixStrip
					showToggle={showToggle}
					scrollContainerOpen={transcriptOpen}
					evidenceHighlights={evidenceHighlights}
					activeEvidence={activeEvidence}
					onSelectEvidenceQuestion={onSelectEvidenceQuestion}
					className={cn(
						"min-w-0 break-words text-foreground/90 leading-[1.7] [&_ol]:my-2 [&_p+p]:mt-2.5 [&_table]:block [&_table]:overflow-x-auto [&_ul]:my-2",
						className,
					)}
				/>
			);
		}
		return (
			<RichTextBody
				text={text}
				className={cn(
					"min-w-0 break-words text-foreground/90 leading-[1.7] [&_ol]:my-2 [&_p+p]:mt-2.5 [&_table]:block [&_table]:overflow-x-auto [&_ul]:my-2",
					className,
				)}
			/>
		);
	}

	if (model.turns.length === 0 || !flatPlain) {
		return null;
	}

	const visibleSpans = evidenceVisible ? plainSpans : [];
	const paragraphLookup = new Map<string, FlatTranscriptParagraph>();
	for (const p of flatPlain.paragraphs) {
		paragraphLookup.set(`${p.turnIdx}:${p.pIdx}`, p);
	}

	const renderParagraphText = (
		turnIdx: number,
		pIdx: number,
		content: string,
	) => {
		if (studyCtx) {
			const sliced =
				paragraphEvidenceByKey.get(`${turnIdx}:${pIdx}`) ??
				EMPTY_PARAGRAPH_EVIDENCE;
			return (
				<AnnotatableTextSurface
					variant="compact"
					as="span"
					surfaceId={`transcript-t${turnIdx}-p${pIdx}`}
					text={content}
					plainText
					evidenceSource="transcript"
					allowSpeakerPrefixStrip
					showEvidenceBadges
					scrollOnActiveEvidence={false}
					preResolvedEvidenceSpans={sliced.spans}
					preResolvedLastEvidenceEnds={sliced.lastEnds}
					activeEvidence={activeEvidence}
					onSelectEvidenceQuestion={onSelectEvidenceQuestion}
				/>
			);
		}
		if (visibleSpans.length === 0) return content;
		const meta = paragraphLookup.get(`${turnIdx}:${pIdx}`);
		if (!meta) return content;
		const slices = splitPlainTextWithEvidence(
			content,
			visibleSpans,
			meta.start,
			lastPlainEvidenceEnds,
		);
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
				<Fragment key={`ev-${slice.start}`}>
					<mark
						className="evidence-hl"
						data-evidence-ids={idsAttr}
						data-active={isActive ? "true" : undefined}
					>
						{slice.text}
					</mark>
					{slice.endingEvidences.map((ev) => (
						<button
							key={`${ev.id}-badge`}
							type="button"
							data-reading-ui="true"
							data-testid="evidence-question-badge"
							data-question={ev.questionIndex}
							aria-label={`Đi tới giải thích Câu ${ev.questionNumber}`}
							onClick={() => onSelectEvidenceQuestion?.(ev.questionIndex)}
							className="ml-1 inline-flex select-none items-center rounded-full border border-evidence-highlight-border bg-background px-1.5 py-0.5 align-middle font-mono font-semibold text-[10px] text-foreground hover:bg-accent focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
						>
							Câu {ev.questionNumber}
						</button>
					))}
				</Fragment>
			);
		});
	};

	return (
		<div
			ref={containerRef}
			className={cn(
				"min-w-0 space-y-3 break-words text-foreground/90 leading-[1.7]",
				className,
			)}
			data-testid="transcript-body"
		>
			{showToggle && plainSpans.length > 0 && (
				<div className="flex justify-end">
					<button
						type="button"
						data-testid="toggle-evidence-highlights"
						aria-pressed={evidenceVisible}
						onClick={() => setEvidenceVisible((prev) => !prev)}
						className={cn(
							"inline-flex items-center gap-1.5 rounded-md border px-2 py-1 font-medium text-xs transition-colors focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
							evidenceVisible
								? "border-evidence-highlight-border bg-evidence-highlight text-foreground"
								: "border-input bg-background text-muted-foreground hover:bg-accent hover:text-foreground",
						)}
					>
						<Sparkles aria-hidden="true" className="size-3.5" />
						<span>Dẫn chứng đáp án</span>
					</button>
				</div>
			)}
			{model.turns.map((turn, turnIdx) => {
				const firstParagraph = turn.paragraphs[0] ?? "";
				const turnKey = `turn-${turnIdx}-${turn.speaker ?? "anon"}-${firstParagraph.slice(0, 24)}`;
				return (
					<div
						key={turnKey}
						className="space-y-2"
						data-testid="transcript-turn"
					>
						<p>
							{turn.speaker ? (
								<>
									<span
										className="font-semibold text-foreground"
										data-testid="transcript-speaker"
									>
										{turn.speaker}:
									</span>{" "}
								</>
							) : null}
							{renderParagraphText(turnIdx, 0, firstParagraph)}
						</p>
						{turn.paragraphs.slice(1).map((paragraph, pIdx) => (
							<p key={`${turnKey}-p-${pIdx + 1}-${paragraph.slice(0, 24)}`}>
								{renderParagraphText(turnIdx, pIdx + 1, paragraph)}
							</p>
						))}
					</div>
				);
			})}
		</div>
	);
}
