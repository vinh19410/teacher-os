import type { QuizExplanationRefSource } from "@teacher-os/api/contracts";
import { isEmptyRichText } from "@teacher-os/api/rich-text";
import { RichTextBody } from "@teacher-os/ui/components/assignments/rich-text-body";
import {
	type ActiveEvidenceFocus,
	computeLastEvidenceEndById,
	type EvidenceHighlightTarget,
	findEvidenceElements,
	resolveEvidenceSpans,
	splitLeafWithAnnotationsAndEvidence,
} from "@teacher-os/ui/lib/evidence-highlights";
import {
	buildPassageModel,
	type PassageAstNode,
} from "@teacher-os/ui/lib/reading-annotations";
import { RICH_TEXT_CONTENT_CLASSES } from "@teacher-os/ui/lib/rich-text-content-classes";
import { cn } from "@teacher-os/ui/lib/utils";
import { Sparkles } from "lucide-react";
import {
	createElement,
	Fragment,
	type KeyboardEvent as ReactKeyboardEvent,
	type ReactNode,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";

const EMPTY_ANNOTATION_ENDS = new Map<string, number>();

export interface EvidencePassageBodyProps {
	text: string;
	className?: string;
	evidenceHighlights?: readonly EvidenceHighlightTarget[];
	activeEvidence?: ActiveEvidenceFocus | null;
	onSelectEvidenceQuestion?: (questionIndex: number) => void;
	showToggle?: boolean;
	allowSpeakerPrefixStrip?: boolean;
	source?: QuizExplanationRefSource;
	scrollContainerOpen?: boolean;
}

export function EvidencePassageBody({
	text,
	className,
	evidenceHighlights = [],
	activeEvidence = null,
	onSelectEvidenceQuestion,
	showToggle = false,
	allowSpeakerPrefixStrip = false,
	source = "passage",
	scrollContainerOpen = true,
}: EvidencePassageBodyProps) {
	const isBrowserDom =
		typeof document !== "undefined" && typeof DOMParser !== "undefined";
	const containerRef = useRef<HTMLDivElement>(null);
	const pendingScrollSeqRef = useRef<number | null>(null);
	const lastHandledSeqRef = useRef(0);
	const [evidenceVisible, setEvidenceVisible] = useState(true);

	const model = useMemo(() => {
		if (
			!isBrowserDom ||
			evidenceHighlights.length === 0 ||
			isEmptyRichText(text)
		) {
			return null;
		}
		return buildPassageModel(text);
	}, [isBrowserDom, evidenceHighlights.length, text]);

	const spans = useMemo(() => {
		if (!model) return [];
		return resolveEvidenceSpans(model.canonicalText, evidenceHighlights, {
			blockBreakOffsets: model.blockBreakOffsets,
			allowSpeakerPrefixStrip,
		});
	}, [model, evidenceHighlights, allowSpeakerPrefixStrip]);

	const lastEvidenceEnds = useMemo(() => {
		if (!model || !evidenceVisible || spans.length === 0) {
			return EMPTY_ANNOTATION_ENDS;
		}
		return computeLastEvidenceEndById(model.nodes, spans);
	}, [model, evidenceVisible, spans]);

	useEffect(() => {
		if (
			!activeEvidence ||
			activeEvidence.source !== source ||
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
		if (!evidenceVisible || !scrollContainerOpen) return;
		if (pendingScrollSeqRef.current === null) return;
		const target = findEvidenceElements(
			containerRef.current,
			activeEvidence.id,
		)[0];
		pendingScrollSeqRef.current = null;
		target?.scrollIntoView?.({ behavior: "smooth", block: "center" });
	}, [activeEvidence, source, evidenceVisible, scrollContainerOpen]);

	if (!model || spans.length === 0) {
		return <RichTextBody text={text} className={className} />;
	}

	const visibleSpans = evidenceVisible ? spans : [];

	const handleBadgeKeyDown = (
		event: ReactKeyboardEvent<HTMLSpanElement>,
		questionIndex: number,
	) => {
		if (event.key === "Enter" || event.key === " ") {
			event.preventDefault();
			event.stopPropagation();
			onSelectEvidenceQuestion?.(questionIndex);
		}
	};

	const renderNodes = (
		nodes: readonly PassageAstNode[],
		insideAnchor: boolean,
		keyPrefix: string,
	): ReactNode[] => {
		return nodes.map((node, idx) => {
			const key = `${keyPrefix}-${idx}`;
			if (node.kind === "text") {
				const slices = splitLeafWithAnnotationsAndEvidence(
					node,
					[],
					visibleSpans,
					EMPTY_ANNOTATION_ENDS,
					lastEvidenceEnds,
				);
				return (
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
								activeEvidence &&
									slice.evidences.some((ev) => ev.id === activeEvidence.id),
							);
							return (
								<Fragment key={`${key}-ev-${slice.start}`}>
									<mark
										className="evidence-hl"
										data-evidence-ids={idsAttr}
										data-active={isActive ? "true" : undefined}
									>
										{slice.text}
									</mark>
									{slice.endingEvidences.map((ev) =>
										insideAnchor ? (
											// biome-ignore lint/a11y/useSemanticElements: interactive <button> cannot be nested inside <a>
											<span
												key={`${ev.id}-badge`}
												role="button"
												tabIndex={0}
												data-reading-ui="true"
												data-testid="evidence-question-badge"
												data-question={ev.questionIndex}
												aria-label={`Đi tới giải thích Câu ${ev.questionNumber}`}
												onClick={(e) => {
													e.preventDefault();
													e.stopPropagation();
													onSelectEvidenceQuestion?.(ev.questionIndex);
												}}
												onKeyDown={(e) =>
													handleBadgeKeyDown(e, ev.questionIndex)
												}
												className="ml-1 inline-flex cursor-pointer select-none items-center rounded-full border border-evidence-highlight-border bg-background px-1.5 py-0.5 align-middle font-mono font-semibold text-[10px] text-foreground hover:bg-accent focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
											>
												Câu {ev.questionNumber}
											</span>
										) : (
											<button
												key={`${ev.id}-badge`}
												type="button"
												data-reading-ui="true"
												data-testid="evidence-question-badge"
												data-question={ev.questionIndex}
												aria-label={`Đi tới giải thích Câu ${ev.questionNumber}`}
												onClick={(e) => {
													e.preventDefault();
													e.stopPropagation();
													onSelectEvidenceQuestion?.(ev.questionIndex);
												}}
												className="ml-1 inline-flex select-none items-center rounded-full border border-evidence-highlight-border bg-background px-1.5 py-0.5 align-middle font-mono font-semibold text-[10px] text-foreground hover:bg-accent focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
											>
												Câu {ev.questionNumber}
											</button>
										),
									)}
								</Fragment>
							);
						})}
					</Fragment>
				);
			}

			if (node.tag === "br") return <br key={key} />;
			if (node.tag === "hr") return <hr key={key} />;

			if (node.tag === "a") {
				const href = node.attrs?.href;
				if (!href) {
					return (
						<span key={key}>
							{renderNodes(node.children, insideAnchor, key)}
						</span>
					);
				}
				return (
					<a key={key} href={href} target="_blank" rel="noopener noreferrer">
						{renderNodes(node.children, true, key)}
					</a>
				);
			}

			if (node.tag === "table") {
				return (
					<div key={key} className="my-2 max-w-full overflow-x-auto">
						<table>{renderNodes(node.children, insideAnchor, key)}</table>
					</div>
				);
			}

			const props: Record<string, unknown> = { key };
			if (node.tag === "td" || node.tag === "th") {
				if (node.attrs?.colSpan !== undefined) {
					props.colSpan = node.attrs.colSpan;
				}
				if (node.attrs?.rowSpan !== undefined) {
					props.rowSpan = node.attrs.rowSpan;
				}
			}

			return createElement(
				node.tag,
				props,
				...renderNodes(node.children, insideAnchor, key),
			);
		});
	};

	return (
		<div ref={containerRef} className="min-w-0">
			{showToggle && (
				<div className="mb-2 flex justify-end">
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
			<div
				className={cn(
					"min-w-0 text-foreground text-sm leading-relaxed",
					model.isHtml
						? RICH_TEXT_CONTENT_CLASSES
						: "whitespace-pre-line break-words",
					className,
				)}
			>
				{renderNodes(model.nodes, false, "ev")}
			</div>
		</div>
	);
}
