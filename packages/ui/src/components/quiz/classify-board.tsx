import type {
	QuizExplanationRef,
	QuizVerdict,
} from "@teacher-os/api/contracts";
import {
	type ClassifyColumn,
	formatClassifyAnswerDisplay,
	shuffleClassifyIndices,
} from "@teacher-os/api/lib/classify";
import { isEmptyRichText } from "@teacher-os/api/rich-text";
import { questionAnchorId } from "@teacher-os/ui/components/quiz/quiz-question-item";
import {
	QUIZ_EXPLANATION_LOADING_LABEL,
	QuizExplanationDisclosure,
	QuizReviewChip,
} from "@teacher-os/ui/components/quiz/quiz-review-item";
import {
	VERDICT_BLOCK_CLASSES,
	VERDICT_TEXT_CLASSES,
	VerdictIcon,
} from "@teacher-os/ui/components/quiz/quiz-verdict";
import { Button } from "@teacher-os/ui/components/web-kit/button";
import type { ActiveEvidenceFocus } from "@teacher-os/ui/lib/evidence-highlights";
import { cn } from "@teacher-os/ui/lib/utils";
import { CheckCircle2, GripVertical, RotateCcw, X } from "lucide-react";
import {
	type DragEvent,
	type KeyboardEvent,
	useCallback,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
} from "react";

const DRAG_MIME_TYPE = "application/x-classify-q";

export interface ClassifyBoardQuestion {
	/** Chỉ số câu gốc 0-based trên toàn đề (dùng cho autosave, navigator, anchor). */
	q: number;
	/** Số câu 1-based hiển thị trên navigator / review (mặc định `q + 1`). */
	number?: number;
	/** Văn bản từ / cụm từ cần phân loại (render text node thuần, an toàn XSS). */
	stem: string;
	/** Nhãn cột đáp án đúng `"A".."H"` — chỉ dùng ở `mode="review"`. */
	key?: string;
	/** Các nhãn cột chấp nhận thêm phân cách `" / "` — chỉ dùng ở `mode="review"`. */
	alts?: string;
	/** Kết quả chấm câu — chỉ dùng ở `mode="review"`. */
	verdict?: QuizVerdict;
	/** Giải thích rich-text / plain-text sau khi nộp. */
	explanation?: string;
	/** Dẫn chứng gắn với giải thích (`#1244`). */
	explanationRefs?: readonly QuizExplanationRef[];
	/** Đang tạo giải thích AI ở nền cho câu này. */
	explanationGenerating?: boolean;
	activeEvidence?: ActiveEvidenceFocus | null;
	onFocusEvidence?: (focus: Omit<ActiveEvidenceFocus, "scrollSeq">) => void;
	/** Nhãn đáp án của caller (vd `"Học viên trả lời"` để suy luận perspective). */
	answerLabel?: string;
	selectedMarkLabel?: string;
}

export interface QuizClassifyBoardProps {
	mode: "take" | "review";
	perspective?: "student" | "teacher";
	columns: readonly ClassifyColumn[];
	questions: readonly ClassifyBoardQuestion[];
	answers: Readonly<Record<number, string>> | Readonly<Record<string, string>>;
	shuffleSeed: string;
	disabled?: boolean;
	currentQuestion?: number | null;
	onFocusQuestion?: (q: number) => void;
	onAnswer?: (q: number, value: string) => void;
	onResetPart?: () => void;
	explanationGenerating?: boolean;
	onEvidenceClick?: (focus: Omit<ActiveEvidenceFocus, "scrollSeq">) => void;
	activeEvidence?: ActiveEvidenceFocus | null;
	compact?: boolean;
}

export type ClassifyBoardProps = QuizClassifyBoardProps;

export function isClassifyLongContent(
	columns: readonly Pick<ClassifyColumn, "title">[],
	words: readonly string[],
): boolean {
	const maxColumnLabelLength = columns.reduce(
		(max, col) => Math.max(max, col.title.trim().length),
		0,
	);
	const maxWordLength = words.reduce(
		(max, word) => Math.max(max, word.trim().length),
		0,
	);
	return maxColumnLabelLength > 20 || maxWordLength > 22;
}

export function classifyGridClassName(
	columnCount: number,
	isLongContent: boolean,
): string {
	const count = Math.max(1, columnCount);
	const base = "grid grid-cols-1 items-stretch gap-2.5 sm:gap-3";
	const at330 = !isLongContent && count >= 2 ? "@[330px]:grid-cols-2" : "";
	const at480 =
		count <= 2 || count === 4 || isLongContent
			? "@[480px]:grid-cols-2"
			: "@[480px]:grid-cols-3";
	const at700 =
		count <= 2
			? "@[700px]:grid-cols-2"
			: count === 3 || count === 5 || count === 6
				? "@[700px]:grid-cols-3"
				: "@[700px]:grid-cols-4";
	return cn(base, at330, at480, at700);
}

function readAnswerCode(
	answers: Readonly<Record<number, string>> | Readonly<Record<string, string>>,
	q: number,
): string {
	const direct = (answers as Readonly<Record<number, string>>)[q];
	const byKey = (answers as Readonly<Record<string, string>>)[String(q)];
	return (direct ?? byKey ?? "").trim().toUpperCase();
}

function isTypingTarget(target: EventTarget | null): boolean {
	if (!(target instanceof Element)) return false;
	const tag = target.tagName;
	if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
	if (target instanceof HTMLElement && target.isContentEditable) return true;
	return Boolean(target.closest('[contenteditable="true"]'));
}

function acceptedCodesForQuestion(question: ClassifyBoardQuestion): string[] {
	const out: string[] = [];
	const seen = new Set<string>();
	const pushCode = (raw: string | undefined) => {
		const normalized = raw?.trim().toUpperCase() ?? "";
		if (!normalized || seen.has(normalized)) return;
		seen.add(normalized);
		out.push(normalized);
	};
	pushCode(question.key);
	if (question.alts) {
		for (const token of question.alts.split(/\s*\/\s*/)) {
			pushCode(token);
		}
	}
	return out;
}

export function QuizClassifyBoard({
	mode,
	perspective,
	columns,
	questions,
	answers,
	shuffleSeed,
	disabled = false,
	currentQuestion = null,
	onFocusQuestion,
	onAnswer,
	onResetPart,
	explanationGenerating = false,
	onEvidenceClick,
	activeEvidence = null,
}: QuizClassifyBoardProps) {
	const boardId = useId();
	const boardRef = useRef<HTMLDivElement>(null);
	const chipRefs = useRef(new Map<number, HTMLButtonElement>());
	const draggingQRef = useRef<number | null>(null);
	const dragEnterCountsRef = useRef(new Map<string, number>());

	const [selectedWordQ, setSelectedWordQ] = useState<number | null>(null);
	const [draggingQ, setDraggingQ] = useState<number | null>(null);
	const [dragOverTarget, setDragOverTarget] = useState<string | null>(null);
	const [liveMessage, setLiveMessage] = useState("");
	const [reviewTab, setReviewTab] = useState<"submission" | "key">(
		"submission",
	);
	const [pendingFocus, setPendingFocus] = useState<{
		q: number;
		seq: number;
	} | null>(null);
	const [localReviewFocusQ, setLocalReviewFocusQ] = useState<number | null>(
		null,
	);

	const prevCurrentQuestionRef = useRef(currentQuestion);
	useEffect(() => {
		if (prevCurrentQuestionRef.current !== currentQuestion) {
			prevCurrentQuestionRef.current = currentQuestion;
			setLocalReviewFocusQ(null);
		}
	}, [currentQuestion]);

	const isTakeMode = mode === "take";
	const isInteractive = isTakeMode && !disabled;
	const effectiveCurrentQuestion =
		currentQuestion ?? (mode === "review" ? localReviewFocusQ : null);

	const resolvedPerspective: "student" | "teacher" =
		perspective ??
		(questions.some(
			(item) =>
				item.answerLabel === "Học viên trả lời" ||
				item.selectedMarkLabel === "Học viên chọn",
		)
			? "teacher"
			: "student");

	const setChipRef = useCallback(
		(q: number, element: HTMLButtonElement | null) => {
			if (element) {
				chipRefs.current.set(q, element);
			} else {
				chipRefs.current.delete(q);
			}
		},
		[],
	);

	const requestChipFocus = useCallback((q: number) => {
		setPendingFocus((prev) => ({ q, seq: (prev?.seq ?? 0) + 1 }));
	}, []);

	useEffect(() => {
		if (!pendingFocus) return;
		const targetEl = chipRefs.current.get(pendingFocus.q);
		targetEl?.focus();
	}, [pendingFocus]);

	const colByLabel = useMemo(
		() => new Map(columns.map((col) => [col.label.toUpperCase(), col])),
		[columns],
	);

	const rawBankForDisplay = useMemo(
		() => columns.map((col) => col.title),
		[columns],
	);

	const orderedQuestions = useMemo(() => {
		const stems = questions.map((item) => item.stem);
		const indices = shuffleClassifyIndices(stems, shuffleSeed);
		const list: ClassifyBoardQuestion[] = [];
		for (const idx of indices) {
			const item = questions[idx];
			if (item) list.push(item);
		}
		return list;
	}, [questions, shuffleSeed]);

	const ascendingQuestions = useMemo(
		() =>
			[...questions].sort(
				(a, b) => (a.number ?? a.q + 1) - (b.number ?? b.q + 1),
			),
		[questions],
	);

	const questionByQ = useMemo(
		() => new Map(questions.map((item) => [item.q, item])),
		[questions],
	);

	const unplacedItems = useMemo(
		() =>
			orderedQuestions.filter(
				(item) => !colByLabel.has(readAnswerCode(answers, item.q)),
			),
		[orderedQuestions, colByLabel, answers],
	);

	const placedByCol = useMemo(() => {
		const map = new Map<string, ClassifyBoardQuestion[]>();
		for (const col of columns) {
			map.set(col.label, []);
		}
		for (const item of orderedQuestions) {
			const code = readAnswerCode(answers, item.q);
			if (!code) continue;
			const targetCol = colByLabel.get(code);
			if (!targetCol) continue;
			map.get(targetCol.label)?.push(item);
		}
		return map;
	}, [columns, orderedQuestions, answers, colByLabel]);

	const placedCount = questions.length - unplacedItems.length;
	const stickyMobileWordBank =
		isInteractive && unplacedItems.length > 0 && questions.length >= 4;

	useEffect(() => {
		if (
			selectedWordQ !== null &&
			(!isInteractive || !questionByQ.has(selectedWordQ))
		) {
			setSelectedWordQ(null);
		}
	}, [selectedWordQ, isInteractive, questionByQ]);

	const selectedItem =
		selectedWordQ !== null ? (questionByQ.get(selectedWordQ) ?? null) : null;
	const selectedCol =
		selectedItem !== null
			? (colByLabel.get(readAnswerCode(answers, selectedItem.q)) ?? null)
			: null;

	const isLongContent = useMemo(
		() =>
			isClassifyLongContent(
				columns,
				questions.map((item) => item.stem),
			),
		[columns, questions],
	);

	const gridClass = useMemo(
		() => classifyGridClassName(columns.length, isLongContent),
		[columns.length, isLongContent],
	);

	const handlePlace = useCallback(
		(item: ClassifyBoardQuestion, targetCol: ClassifyColumn) => {
			if (!isInteractive) return;
			const currentCode = readAnswerCode(answers, item.q);
			const fromCol = currentCode
				? (colByLabel.get(currentCode) ?? null)
				: null;

			if (fromCol?.label === targetCol.label) {
				setSelectedWordQ(null);
				return;
			}

			const unplacedIdx = unplacedItems.findIndex(
				(candidate) => candidate.q === item.q,
			);
			const nextUnplaced =
				fromCol === null
					? (unplacedItems[unplacedIdx + 1] ??
						unplacedItems[unplacedIdx - 1] ??
						null)
					: null;

			onAnswer?.(item.q, targetCol.label);
			setSelectedWordQ(null);

			if (fromCol) {
				setLiveMessage(
					`Đã chuyển ${item.stem} từ cột ${fromCol.title} sang cột ${targetCol.title}.`,
				);
				requestChipFocus(item.q);
			} else {
				const remaining = Math.max(0, unplacedItems.length - 1);
				if (remaining === 0) {
					setLiveMessage(
						`Đã đặt ${item.stem} vào cột ${targetCol.title}. Đã xếp hết ${questions.length} từ.`,
					);
				} else {
					setLiveMessage(
						`Đã đặt ${item.stem} vào cột ${targetCol.title}. Còn ${remaining} từ chưa xếp.`,
					);
				}
				requestChipFocus(nextUnplaced ? nextUnplaced.q : item.q);
			}
		},
		[
			isInteractive,
			answers,
			colByLabel,
			unplacedItems,
			onAnswer,
			questions.length,
			requestChipFocus,
		],
	);

	const handleRemove = useCallback(
		(
			item: ClassifyBoardQuestion,
			fromCol: ClassifyColumn,
			colItems?: readonly ClassifyBoardQuestion[],
		) => {
			if (!isInteractive) return;
			const currentList = colItems ?? placedByCol.get(fromCol.label) ?? [];
			const idx = currentList.findIndex((candidate) => candidate.q === item.q);
			const nextSibling =
				idx !== -1
					? (currentList[idx + 1] ?? currentList[idx - 1] ?? null)
					: null;

			onAnswer?.(item.q, "");
			if (selectedWordQ === item.q) {
				setSelectedWordQ(null);
			} else if (selectedWordQ !== null) {
				setSelectedWordQ(null);
			}
			setLiveMessage(
				`Đã gỡ ${item.stem} khỏi cột ${fromCol.title}, đưa về ngân hàng từ.`,
			);
			requestChipFocus(nextSibling ? nextSibling.q : item.q);
		},
		[isInteractive, placedByCol, onAnswer, selectedWordQ, requestChipFocus],
	);

	const handleReset = useCallback(() => {
		if (!isInteractive || placedCount === 0) return;
		if (
			placedCount >= 3 &&
			typeof window !== "undefined" &&
			!window.confirm("Trả toàn bộ các từ đã xếp về ngân hàng từ?")
		) {
			return;
		}
		setSelectedWordQ(null);
		if (onResetPart) {
			onResetPart();
		} else {
			for (const item of questions) {
				if (readAnswerCode(answers, item.q)) {
					onAnswer?.(item.q, "");
				}
			}
		}
		setLiveMessage(`Đã đưa toàn bộ ${questions.length} từ về ngân hàng từ.`);
		const firstTarget = orderedQuestions[0] ?? questions[0];
		if (firstTarget) {
			requestChipFocus(firstTarget.q);
		}
	}, [
		isInteractive,
		placedCount,
		onResetPart,
		questions,
		answers,
		onAnswer,
		orderedQuestions,
		requestChipFocus,
	]);

	const handleChipClick = useCallback(
		(item: ClassifyBoardQuestion, col: ClassifyColumn | null) => {
			if (!isInteractive) return;
			onFocusQuestion?.(item.q);
			if (selectedWordQ === item.q) {
				setSelectedWordQ(null);
				setLiveMessage(`Đã bỏ chọn ${item.stem}.`);
				return;
			}
			setSelectedWordQ(item.q);
			const colInfo = col ? ` (đang ở cột ${col.title})` : "";
			setLiveMessage(
				`Đã chọn từ ${item.stem}${colInfo}. Dùng phím 1 đến ${columns.length} hoặc Tab tới cột đích để đặt, nhấn Escape để hủy.`,
			);
		},
		[isInteractive, onFocusQuestion, selectedWordQ, columns.length],
	);

	const handleChipKeyDown = useCallback(
		(
			event: KeyboardEvent<HTMLButtonElement>,
			item: ClassifyBoardQuestion,
			siblings: readonly ClassifyBoardQuestion[],
			col: ClassifyColumn | null,
		) => {
			if (!isInteractive) return;
			if (event.key === "Enter" || event.key === " ") {
				event.preventDefault();
				handleChipClick(item, col);
				return;
			}
			if (
				col !== null &&
				(event.key === "Backspace" || event.key === "Delete")
			) {
				event.preventDefault();
				handleRemove(item, col, siblings);
				return;
			}
			const isBankMove =
				col === null &&
				(event.key === "ArrowLeft" || event.key === "ArrowRight");
			const isColumnMove =
				col !== null && (event.key === "ArrowUp" || event.key === "ArrowDown");
			if (isBankMove || isColumnMove) {
				const idx = siblings.findIndex((candidate) => candidate.q === item.q);
				if (idx === -1 || siblings.length <= 1) return;
				const delta =
					event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1;
				const nextIdx = (idx + delta + siblings.length) % siblings.length;
				const nextItem = siblings[nextIdx];
				if (nextItem) {
					event.preventDefault();
					chipRefs.current.get(nextItem.q)?.focus();
				}
			}
		},
		[isInteractive, handleChipClick, handleRemove],
	);

	useEffect(() => {
		if (!isInteractive || selectedItem === null) return;
		const onDocumentKeyDown = (event: globalThis.KeyboardEvent) => {
			if (event.defaultPrevented) return;
			if (event.altKey || event.ctrlKey || event.metaKey) return;
			if (isTypingTarget(event.target)) return;
			if (event.target instanceof Element) {
				const activeBoard = event.target.closest(
					'[data-testid="classify-board"]',
				);
				if (activeBoard && activeBoard !== boardRef.current) return;
			}

			if (event.key === "Escape") {
				event.preventDefault();
				setSelectedWordQ(null);
				setLiveMessage(`Đã bỏ chọn ${selectedItem.stem}.`);
				requestChipFocus(selectedItem.q);
				return;
			}

			let colIndex = -1;
			if (/^[1-8]$/.test(event.key)) {
				colIndex = Number.parseInt(event.key, 10) - 1;
			} else if (/^[a-h]$/i.test(event.key)) {
				colIndex = event.key.toLowerCase().charCodeAt(0) - 97;
			}
			if (colIndex >= 0 && colIndex < columns.length) {
				const targetCol = columns[colIndex];
				if (targetCol) {
					event.preventDefault();
					handlePlace(selectedItem, targetCol);
				}
			}
		};

		document.addEventListener("keydown", onDocumentKeyDown, true);
		return () =>
			document.removeEventListener("keydown", onDocumentKeyDown, true);
	}, [isInteractive, selectedItem, columns, handlePlace, requestChipFocus]);

	const readDraggedQ = useCallback(
		(event: DragEvent<HTMLElement>): number | null => {
			const rawCustom = event.dataTransfer?.getData(DRAG_MIME_TYPE);
			const rawText = event.dataTransfer?.getData("text/plain");
			for (const candidate of [rawCustom, rawText]) {
				if (candidate && /^\d+$/.test(candidate.trim())) {
					const parsed = Number.parseInt(candidate.trim(), 10);
					if (questionByQ.has(parsed)) return parsed;
				}
			}
			if (
				draggingQRef.current !== null &&
				questionByQ.has(draggingQRef.current)
			) {
				return draggingQRef.current;
			}
			return null;
		},
		[questionByQ],
	);

	const handleDragStart = useCallback(
		(event: DragEvent<HTMLButtonElement>, q: number) => {
			if (!isInteractive) {
				event.preventDefault();
				return;
			}
			draggingQRef.current = q;
			setDraggingQ(q);
			if (event.dataTransfer) {
				event.dataTransfer.effectAllowed = "move";
				event.dataTransfer.setData(DRAG_MIME_TYPE, String(q));
				event.dataTransfer.setData("text/plain", String(q));
			}
		},
		[isInteractive],
	);

	const handleDragEnd = useCallback(() => {
		draggingQRef.current = null;
		dragEnterCountsRef.current.clear();
		setDraggingQ(null);
		setDragOverTarget(null);
	}, []);

	const handleZoneDragEnter = useCallback(
		(targetId: string, event: DragEvent<HTMLElement>) => {
			if (!isInteractive) return;
			event.preventDefault();
			const nextCount = (dragEnterCountsRef.current.get(targetId) ?? 0) + 1;
			dragEnterCountsRef.current.set(targetId, nextCount);
			setDragOverTarget(targetId);
		},
		[isInteractive],
	);

	const handleZoneDragOver = useCallback(
		(targetId: string, event: DragEvent<HTMLElement>) => {
			if (!isInteractive) return;
			event.preventDefault();
			if (event.dataTransfer) {
				event.dataTransfer.dropEffect = "move";
			}
			if (dragOverTarget !== targetId) {
				setDragOverTarget(targetId);
			}
		},
		[isInteractive, dragOverTarget],
	);

	const handleZoneDragLeave = useCallback(
		(targetId: string) => {
			if (!isInteractive) return;
			const nextCount = Math.max(
				0,
				(dragEnterCountsRef.current.get(targetId) ?? 1) - 1,
			);
			dragEnterCountsRef.current.set(targetId, nextCount);
			if (nextCount === 0) {
				setDragOverTarget((current) => (current === targetId ? null : current));
			}
		},
		[isInteractive],
	);

	const handleDropOnColumn = useCallback(
		(targetCol: ClassifyColumn, event: DragEvent<HTMLElement>) => {
			if (!isInteractive) return;
			event.preventDefault();
			dragEnterCountsRef.current.delete(targetCol.label);
			setDragOverTarget(null);
			const q = readDraggedQ(event);
			draggingQRef.current = null;
			setDraggingQ(null);
			if (q === null) return;
			const item = questionByQ.get(q);
			if (!item) return;
			handlePlace(item, targetCol);
		},
		[isInteractive, readDraggedQ, questionByQ, handlePlace],
	);

	const handleDropOnBank = useCallback(
		(event: DragEvent<HTMLElement>) => {
			if (!isInteractive) return;
			event.preventDefault();
			dragEnterCountsRef.current.delete("__bank__");
			setDragOverTarget(null);
			const q = readDraggedQ(event);
			draggingQRef.current = null;
			setDraggingQ(null);
			if (q === null) return;
			const item = questionByQ.get(q);
			if (!item) return;
			const currentCode = readAnswerCode(answers, item.q);
			const fromCol = currentCode
				? (colByLabel.get(currentCode) ?? null)
				: null;
			if (!fromCol) return;
			handleRemove(item, fromCol);
		},
		[
			isInteractive,
			readDraggedQ,
			questionByQ,
			answers,
			colByLabel,
			handleRemove,
		],
	);

	// Review derived data
	const reviewCounts = useMemo(() => {
		let correct = 0;
		let wrong = 0;
		let skipped = 0;
		for (const item of questions) {
			const verdict = item.verdict ?? "skipped";
			if (verdict === "correct") correct += 1;
			else if (verdict === "wrong") wrong += 1;
			else skipped += 1;
		}
		return { correct, wrong, skipped };
	}, [questions]);

	const reviewSkippedItems = useMemo(
		() =>
			ascendingQuestions.filter((item) => {
				const code = readAnswerCode(answers, item.q);
				return (
					(item.verdict ?? "skipped") === "skipped" || !colByLabel.has(code)
				);
			}),
		[ascendingQuestions, answers, colByLabel],
	);

	const reviewPlacedByColSubmission = useMemo(() => {
		const map = new Map<string, ClassifyBoardQuestion[]>();
		for (const col of columns) {
			map.set(col.label, []);
		}
		for (const item of ascendingQuestions) {
			const verdict = item.verdict ?? "skipped";
			if (verdict === "skipped") continue;
			const code = readAnswerCode(answers, item.q);
			const targetCol = colByLabel.get(code);
			if (targetCol) {
				map.get(targetCol.label)?.push(item);
			}
		}
		return map;
	}, [columns, ascendingQuestions, answers, colByLabel]);

	const reviewPlacedByColKey = useMemo(() => {
		const map = new Map<string, ClassifyBoardQuestion[]>();
		for (const col of columns) {
			map.set(col.label, []);
		}
		for (const item of ascendingQuestions) {
			const primaryCode = item.key?.trim().toUpperCase() ?? "";
			const targetCol = colByLabel.get(primaryCode);
			if (targetCol) {
				map.get(targetCol.label)?.push(item);
			}
		}
		return map;
	}, [columns, ascendingQuestions, colByLabel]);

	const explanationItems = useMemo(
		() =>
			ascendingQuestions.filter((item) => {
				const text = item.explanation?.trim() ?? "";
				const hasText = text.length > 0 && !isEmptyRichText(text);
				return (
					hasText ||
					Boolean(item.explanationGenerating) ||
					Boolean(explanationGenerating)
				);
			}),
		[ascendingQuestions, explanationGenerating],
	);

	const formatAcceptedDisplay = useCallback(
		(item: ClassifyBoardQuestion): string => {
			const codes = acceptedCodesForQuestion(item);
			if (codes.length === 0) return "";
			const raw = codes.join(" / ");
			return formatClassifyAnswerDisplay(raw, rawBankForDisplay) ?? raw;
		},
		[rawBankForDisplay],
	);

	const formatChosenDisplay = useCallback(
		(item: ClassifyBoardQuestion): string | null => {
			const code = readAnswerCode(answers, item.q);
			if (!code) return null;
			return formatClassifyAnswerDisplay(code, rawBankForDisplay) ?? code;
		},
		[answers, rawBankForDisplay],
	);

	const handleReviewChipSelect = useCallback(
		(q: number) => {
			setLocalReviewFocusQ(q);
			onFocusQuestion?.(q);
		},
		[onFocusQuestion],
	);

	return (
		<div
			ref={boardRef}
			data-testid="classify-board"
			className="@container flex flex-col gap-3.5"
		>
			{isTakeMode && (
				<div
					role="status"
					aria-live="polite"
					aria-atomic="true"
					data-testid="classify-live-region"
					className="sr-only"
				>
					{liveMessage}
				</div>
			)}

			{isTakeMode ? (
				<section
					aria-label="Ngân hàng từ"
					data-testid="classify-word-bank"
					onDragEnter={(event) => handleZoneDragEnter("__bank__", event)}
					onDragOver={(event) => handleZoneDragOver("__bank__", event)}
					onDragLeave={() => handleZoneDragLeave("__bank__")}
					onDrop={handleDropOnBank}
					className={cn(
						"flex flex-col gap-2.5 rounded-xl border-[1.5px] border-input border-dashed bg-muted/30 p-3.5 transition-[color,background-color,border-color,box-shadow,transform] duration-150 ease-[var(--ease-standard)] motion-reduce:transition-none sm:p-4",
						stickyMobileWordBank &&
							"sticky top-14 z-10 max-h-[28svh] overflow-y-auto bg-background/95 shadow-xs backdrop-blur md:static md:max-h-none md:overflow-visible md:bg-muted/30 md:shadow-none md:backdrop-blur-none",
						(dragOverTarget === "__bank__" || selectedCol !== null) &&
							"border-primary bg-muted/60 ring-2 ring-primary/25",
					)}
				>
					<div className="flex flex-wrap items-center justify-between gap-2">
						<div className="flex flex-wrap items-center gap-2">
							<span className="font-semibold text-muted-foreground text-xs">
								Ngân hàng từ
							</span>
							<span
								aria-hidden="true"
								className="rounded-full bg-muted px-2 py-0.5 font-mono text-[11px] text-muted-foreground tabular-nums"
							>
								Còn {unplacedItems.length}/{questions.length} từ
							</span>
						</div>
						{isInteractive && placedCount > 0 && (
							<Button
								type="button"
								variant="ghost"
								size="sm"
								data-testid="classify-reset-btn"
								onClick={handleReset}
							>
								<RotateCcw aria-hidden="true" className="size-3.5" />
								Đặt lại
							</Button>
						)}
					</div>

					{isInteractive && selectedItem !== null && (
						<div
							data-testid="classify-selection-banner"
							className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/40 bg-background px-3 py-2 text-foreground text-xs"
						>
							<span className="min-w-0 font-sans">
								{selectedCol !== null
									? `Đang chuyển “${selectedItem.stem}” từ ${selectedCol.title} — bấm cột khác hoặc bấm vào Ngân hàng từ để trả về`
									: `Đang chọn “${selectedItem.stem}” — bấm vào cột đích để đặt (hoặc phím 1–${columns.length})`}
							</span>
							<Button
								type="button"
								variant="outline"
								size="sm"
								onClick={() => {
									const q = selectedItem.q;
									const word = selectedItem.stem;
									setSelectedWordQ(null);
									setLiveMessage(`Đã bỏ chọn ${word}.`);
									requestChipFocus(q);
								}}
							>
								Bỏ chọn
							</Button>
						</div>
					)}

					{unplacedItems.length > 0 ? (
						<div className="flex flex-wrap gap-2">
							{unplacedItems.map((item) => {
								const isSelected = selectedWordQ === item.q;
								const isDragging = draggingQ === item.q;
								const isFocusedFromNav =
									effectiveCurrentQuestion === item.q && !isSelected;
								const itemNumber = item.number ?? item.q + 1;
								return (
									<button
										key={item.q}
										ref={(el) => setChipRef(item.q, el)}
										id={questionAnchorId(item.q)}
										type="button"
										data-question={item.q}
										data-testid={`classify-word-chip-${item.q}`}
										data-selected={isSelected ? "true" : "false"}
										draggable={isInteractive}
										disabled={!isInteractive}
										aria-pressed={isSelected}
										aria-label={`Từ ${item.stem}${isSelected ? ", đang chọn" : ""}`}
										onClick={() => handleChipClick(item, null)}
										onKeyDown={(event) =>
											handleChipKeyDown(event, item, unplacedItems, null)
										}
										onKeyUp={(event) => {
											if (event.key === " ") event.preventDefault();
										}}
										onDragStart={(event) => handleDragStart(event, item.q)}
										onDragEnd={handleDragEnd}
										className={cn(
											"inline-flex min-h-11 select-none scroll-mt-44 items-center gap-1.5 break-words rounded-lg border px-3 py-2 text-left font-sans font-semibold text-sm leading-snug shadow-xs transition-[color,background-color,border-color,box-shadow,transform] duration-150 ease-[var(--ease-standard)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none motion-reduce:transform-none motion-reduce:transition-none sm:min-h-10 sm:scroll-mt-24",
											isSelected
												? "border-2 border-primary bg-primary text-primary-foreground shadow-sm ring-2 ring-ring ring-offset-2 ring-offset-background"
												: "border-input bg-background text-foreground hover:border-primary hover:bg-accent dark:bg-card",
											isDragging && "scale-[0.98] border-dashed opacity-40",
											isFocusedFromNav && "ring-2 ring-primary ring-offset-2",
										)}
									>
										<GripVertical
											aria-hidden="true"
											className={cn(
												"size-3.5 shrink-0",
												isSelected
													? "text-primary-foreground/80"
													: "text-muted-foreground",
											)}
										/>
										{isFocusedFromNav && (
											<span
												aria-hidden="true"
												className="rounded bg-muted px-1 py-0.5 font-mono text-[10px] text-muted-foreground tabular-nums"
											>
												#{itemNumber}
											</span>
										)}
										<span className="min-w-0 break-words">{item.stem}</span>
									</button>
								);
							})}
						</div>
					) : (
						<div className="flex min-h-[56px] flex-col justify-center gap-0.5 sm:flex-row sm:items-center sm:gap-2">
							<div className="flex items-center gap-2">
								<CheckCircle2
									aria-hidden="true"
									className="size-4 shrink-0 text-success"
								/>
								<span className="font-medium text-foreground text-sm">
									Đã xếp hết các từ ({questions.length}/{questions.length})
								</span>
							</div>
							<span className="text-muted-foreground text-xs">
								Bấm × trên từng từ hoặc kéo thả về đây để điều chỉnh.
							</span>
						</div>
					)}

					{isInteractive && selectedItem !== null && selectedCol !== null && (
						<button
							type="button"
							onClick={() => handleRemove(selectedItem, selectedCol)}
							className="mt-1 inline-flex min-h-10 w-full items-center justify-center rounded-lg border border-primary border-dashed bg-background/80 px-3 py-2 font-medium font-sans text-foreground text-xs transition-colors hover:bg-accent focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
						>
							Trả “{selectedItem.stem}” về ngân hàng từ
						</button>
					)}
				</section>
			) : (
				<>
					<div
						data-testid="classify-review-summary"
						className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-border bg-card px-3.5 py-2.5 shadow-xs"
					>
						<div className="flex flex-wrap items-center gap-3 text-xs sm:text-sm">
							<span
								className={cn(
									"inline-flex items-center gap-1 font-medium tabular-nums",
									VERDICT_TEXT_CLASSES.correct,
								)}
							>
								<VerdictIcon verdict="correct" className="size-3.5" />
								<span>Đúng {reviewCounts.correct}</span>
							</span>
							<span
								className={cn(
									"inline-flex items-center gap-1 font-medium tabular-nums",
									VERDICT_TEXT_CLASSES.wrong,
								)}
							>
								<VerdictIcon verdict="wrong" className="size-3.5" />
								<span>Sai {reviewCounts.wrong}</span>
							</span>
							<span
								className={cn(
									"inline-flex items-center gap-1 font-medium tabular-nums",
									VERDICT_TEXT_CLASSES.skipped,
								)}
							>
								<VerdictIcon verdict="skipped" className="size-3.5" />
								<span>Bỏ qua {reviewCounts.skipped}</span>
							</span>
						</div>

						<div
							role="tablist"
							aria-label="Chế độ xem phân loại cột"
							onKeyDown={(event) => {
								if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
									event.preventDefault();
									setReviewTab((prev) =>
										prev === "submission" ? "key" : "submission",
									);
								}
							}}
							className="inline-flex items-center gap-1 rounded-md bg-muted p-0.5 text-xs"
						>
							<button
								type="button"
								role="tab"
								aria-selected={reviewTab === "submission"}
								onClick={() => setReviewTab("submission")}
								className={cn(
									"rounded-sm px-2.5 py-1 font-medium transition-colors focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
									reviewTab === "submission"
										? "bg-background text-foreground shadow-sm"
										: "text-muted-foreground hover:text-foreground",
								)}
							>
								{resolvedPerspective === "teacher"
									? "Bài làm của học viên"
									: "Bài làm của bạn"}
							</button>
							<button
								type="button"
								role="tab"
								aria-selected={reviewTab === "key"}
								onClick={() => setReviewTab("key")}
								className={cn(
									"rounded-sm px-2.5 py-1 font-medium transition-colors focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
									reviewTab === "key"
										? "bg-background text-foreground shadow-sm"
										: "text-muted-foreground hover:text-foreground",
								)}
							>
								Đáp án chuẩn
							</button>
						</div>
					</div>

					{reviewTab === "submission" && reviewSkippedItems.length > 0 && (
						<section
							aria-label={`Từ chưa xếp (${reviewSkippedItems.length})`}
							data-testid="classify-review-skipped"
							className="flex flex-col gap-2 rounded-xl border border-input border-dashed bg-muted/30 p-3"
						>
							<p className="font-semibold text-muted-foreground text-xs">
								Từ chưa xếp ({reviewSkippedItems.length})
							</p>
							<div className="flex flex-wrap gap-2">
								{reviewSkippedItems.map((item) => {
									const itemNumber = item.number ?? item.q + 1;
									const correctDisplay = formatAcceptedDisplay(item);
									const isCurrent = effectiveCurrentQuestion === item.q;
									return (
										<button
											key={item.q}
											id={questionAnchorId(item.q)}
											type="button"
											draggable={false}
											data-question={item.q}
											data-testid={`classify-word-chip-${item.q}`}
											data-verdict="skipped"
											onClick={() => handleReviewChipSelect(item.q)}
											className={cn(
												"inline-flex min-h-10 scroll-mt-24 flex-wrap items-center gap-1.5 rounded-lg border border-input border-dashed bg-background px-2.5 py-1.5 text-left font-sans text-muted-foreground text-sm focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
												isCurrent &&
													"outline-2 outline-primary outline-offset-2",
											)}
										>
											<VerdictIcon verdict="skipped" className="size-3.5" />
											<span className="font-mono text-[11px] tabular-nums opacity-80">
												#{itemNumber}
											</span>
											<span className="break-words font-semibold text-foreground">
												{item.stem}
											</span>
											{correctDisplay && (
												<span className="rounded border border-verdict-correct/40 bg-background px-1.5 py-0.5 font-sans font-semibold text-verdict-correct text-xs no-underline">
													→ {correctDisplay}
												</span>
											)}
										</button>
									);
								})}
							</div>
						</section>
					)}
				</>
			)}

			<div data-testid="classify-columns" className={gridClass}>
				{columns.map((col, colIndex) => {
					const headerId = `${boardId}-col-header-${col.label}`;
					const placedInCol = isTakeMode
						? (placedByCol.get(col.label) ?? [])
						: reviewTab === "submission"
							? (reviewPlacedByColSubmission.get(col.label) ?? [])
							: (reviewPlacedByColKey.get(col.label) ?? []);
					const isDragOver = isInteractive && dragOverTarget === col.label;
					const canPlaceHere =
						isInteractive &&
						selectedItem !== null &&
						selectedCol?.label !== col.label;

					return (
						<section
							key={col.label}
							aria-labelledby={headerId}
							data-testid={`classify-col-${col.label}`}
							onDragEnter={
								isTakeMode
									? (event) => handleZoneDragEnter(col.label, event)
									: undefined
							}
							onDragOver={
								isTakeMode
									? (event) => handleZoneDragOver(col.label, event)
									: undefined
							}
							onDragLeave={
								isTakeMode ? () => handleZoneDragLeave(col.label) : undefined
							}
							onDrop={
								isTakeMode
									? (event) => handleDropOnColumn(col, event)
									: undefined
							}
							className={cn(
								"flex flex-col overflow-hidden rounded-xl border bg-card shadow-xs transition-[color,background-color,border-color,box-shadow] duration-150 ease-[var(--ease-standard)] motion-reduce:transition-none",
								isDragOver
									? "border-primary bg-muted/30 ring-2 ring-primary/30"
									: canPlaceHere
										? "border-primary/80 hover:border-primary"
										: "border-border",
							)}
						>
							<div
								id={headerId}
								data-testid={`classify-col-header-${col.label}`}
								className="flex items-center justify-center gap-2 bg-primary px-3 py-2.5 text-primary-foreground dark:border-border dark:border-t-2 dark:border-t-primary dark:border-b dark:bg-secondary dark:text-foreground"
							>
								{isInteractive && selectedItem !== null && colIndex < 8 && (
									<span
										aria-hidden="true"
										className="shrink-0 rounded bg-primary-foreground/15 px-1.5 py-0.5 font-mono text-[10px] tabular-nums opacity-85 dark:bg-muted dark:text-muted-foreground"
									>
										{colIndex + 1}
									</span>
								)}
								<span className="min-w-0 flex-1 break-words text-center font-sans font-semibold text-base leading-snug tracking-normal">
									{col.title}
								</span>
								{placedInCol.length > 0 && (
									<span
										aria-hidden="true"
										className="shrink-0 rounded-full bg-primary-foreground/15 px-2 py-0.5 font-mono text-[11px] tabular-nums dark:bg-muted dark:text-muted-foreground"
									>
										{placedInCol.length}
									</span>
								)}
							</div>

							{col.example.trim().length > 0 && (
								<div
									data-testid={`classify-col-example-${col.label}`}
									draggable={false}
									className="flex items-baseline justify-between gap-2 border-border/70 border-b bg-muted/30 px-3 py-2"
								>
									<span className="min-w-0 break-words font-medium font-sans text-foreground text-sm underline decoration-muted-foreground/70 underline-offset-4">
										{col.example}
									</span>
									<span className="shrink-0 font-medium text-[11px] text-muted-foreground">
										Ví dụ
									</span>
								</div>
							)}

							<div
								data-testid={
									isTakeMode ? `classify-col-dropzone-${col.label}` : undefined
								}
								className="flex min-h-[144px] flex-1 flex-col gap-2 p-2.5 sm:min-h-[168px]"
							>
								{isTakeMode ? (
									placedInCol.length === 0 ? (
										isInteractive && selectedItem !== null ? (
											<button
												type="button"
												data-testid={`classify-col-place-btn-${col.label}`}
												aria-label={`Đặt ${selectedItem.stem} vào cột ${col.title}`}
												onClick={() => handlePlace(selectedItem, col)}
												className="flex min-h-[104px] w-full flex-1 items-center justify-center rounded-lg border border-primary border-dashed bg-muted/40 p-3 text-center font-medium font-sans text-foreground text-xs transition-colors hover:bg-muted/70 focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
											>
												+ Đặt “{selectedItem.stem}” vào {col.title}
											</button>
										) : (
											<div className="flex min-h-[104px] flex-1 items-center justify-center rounded-lg border border-border/80 border-dashed p-3 text-center text-muted-foreground text-xs">
												Kéo từ vào đây
											</div>
										)
									) : (
										<>
											<ul className="flex flex-col gap-1.5">
												{placedInCol.map((item) => {
													const isSelected = selectedWordQ === item.q;
													const isDragging = draggingQ === item.q;
													const isFocusedFromNav =
														effectiveCurrentQuestion === item.q && !isSelected;
													const itemNumber = item.number ?? item.q + 1;
													return (
														<li
															key={item.q}
															className="flex items-stretch gap-1"
														>
															<button
																ref={(el) => setChipRef(item.q, el)}
																id={questionAnchorId(item.q)}
																type="button"
																data-question={item.q}
																data-testid={`classify-word-chip-${item.q}`}
																data-selected={isSelected ? "true" : "false"}
																draggable={isInteractive}
																disabled={!isInteractive}
																aria-pressed={isSelected}
																aria-label={`Từ ${item.stem}, đang ở cột ${col.title}${isSelected ? ", đang chọn để chuyển" : ""}`}
																onClick={() => handleChipClick(item, col)}
																onKeyDown={(event) =>
																	handleChipKeyDown(
																		event,
																		item,
																		placedInCol,
																		col,
																	)
																}
																onKeyUp={(event) => {
																	if (event.key === " ") event.preventDefault();
																}}
																onDragStart={(event) =>
																	handleDragStart(event, item.q)
																}
																onDragEnd={handleDragEnd}
																className={cn(
																	"flex min-h-11 min-w-0 flex-1 select-none scroll-mt-44 items-center gap-1.5 break-words rounded-lg border px-2.5 py-1.5 text-left font-sans font-semibold text-sm leading-snug shadow-xs transition-[color,background-color,border-color,box-shadow,transform] duration-150 ease-[var(--ease-standard)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none motion-reduce:transform-none motion-reduce:transition-none sm:min-h-10 sm:scroll-mt-24",
																	isSelected
																		? "border-2 border-primary bg-primary text-primary-foreground shadow-sm ring-2 ring-ring ring-offset-2 ring-offset-background"
																		: "border-input bg-background text-foreground hover:border-primary hover:bg-accent dark:bg-card",
																	isDragging &&
																		"scale-[0.98] border-dashed opacity-40",
																	isFocusedFromNav &&
																		"ring-2 ring-primary ring-offset-2",
																)}
															>
																<GripVertical
																	aria-hidden="true"
																	className={cn(
																		"size-3.5 shrink-0",
																		isSelected
																			? "text-primary-foreground/80"
																			: "text-muted-foreground",
																	)}
																/>
																{isFocusedFromNav && (
																	<span
																		aria-hidden="true"
																		className="rounded bg-muted px-1 py-0.5 font-mono text-[10px] text-muted-foreground tabular-nums"
																	>
																		#{itemNumber}
																	</span>
																)}
																<span className="min-w-0 break-words">
																	{item.stem}
																</span>
															</button>
															{isInteractive && (
																<button
																	type="button"
																	data-testid={`classify-chip-remove-${item.q}`}
																	aria-label={`Gỡ từ ${item.stem} khỏi cột ${col.title}`}
																	onClick={() =>
																		handleRemove(item, col, placedInCol)
																	}
																	className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg border border-input bg-background text-muted-foreground transition-colors hover:border-destructive/50 hover:bg-destructive/10 hover:text-destructive focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none sm:size-10"
																>
																	<X aria-hidden="true" className="size-4" />
																</button>
															)}
														</li>
													);
												})}
											</ul>
											{canPlaceHere && selectedItem !== null && (
												<button
													type="button"
													data-testid={`classify-col-place-btn-${col.label}`}
													aria-label={`Đặt ${selectedItem.stem} vào cột ${col.title}`}
													onClick={() => handlePlace(selectedItem, col)}
													className="mt-auto flex min-h-10 w-full items-center justify-center rounded-lg border border-primary border-dashed bg-muted/40 px-2.5 py-2 text-center font-medium font-sans text-foreground text-xs transition-colors hover:bg-muted/70 focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
												>
													+ Đặt “{selectedItem.stem}” vào đây
												</button>
											)}
										</>
									)
								) : placedInCol.length === 0 ? (
									<div className="flex min-h-[104px] flex-1 items-center justify-center rounded-lg border border-border/60 border-dashed p-3 text-center text-muted-foreground text-xs">
										Không có từ
									</div>
								) : (
									<ul className="flex flex-col gap-1.5">
										{placedInCol.map((item) => {
											const verdict = item.verdict ?? "skipped";
											const itemNumber = item.number ?? item.q + 1;
											const correctDisplay = formatAcceptedDisplay(item);
											const chosenDisplay = formatChosenDisplay(item);
											const altsDisplay = item.alts?.trim()
												? formatClassifyAnswerDisplay(
														item.alts,
														rawBankForDisplay,
													)
												: null;
											const isCurrent = effectiveCurrentQuestion === item.q;
											const isWrongSubmission =
												reviewTab === "submission" && verdict === "wrong";
											const chipVerdictClass =
												reviewTab === "submission"
													? verdict === "correct"
														? "border-verdict-correct/60 bg-verdict-correct-soft text-verdict-correct"
														: "border-verdict-wrong/60 bg-verdict-wrong-soft text-verdict-wrong"
													: verdict === "correct"
														? "border-verdict-correct/60 bg-verdict-correct-soft text-verdict-correct"
														: verdict === "wrong"
															? "border-verdict-wrong/60 bg-verdict-wrong-soft text-verdict-wrong"
															: "border-dashed border-input bg-background text-muted-foreground";

											return (
												<li key={item.q}>
													<button
														id={questionAnchorId(item.q)}
														type="button"
														draggable={false}
														data-question={item.q}
														data-testid={`classify-word-chip-${item.q}`}
														data-verdict={verdict}
														onClick={() => handleReviewChipSelect(item.q)}
														className={cn(
															"flex min-h-10 w-full scroll-mt-24 flex-wrap items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-left font-sans font-semibold text-sm leading-snug focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
															chipVerdictClass,
															isCurrent &&
																"outline-2 outline-primary outline-offset-2",
														)}
													>
														<VerdictIcon
															verdict={verdict}
															className="size-3.5 shrink-0"
														/>
														<span className="font-mono text-[11px] tabular-nums opacity-80">
															#{itemNumber}
														</span>
														<span
															className={cn(
																"min-w-0 break-words",
																isWrongSubmission && "line-through",
															)}
														>
															{item.stem}
														</span>
														{isWrongSubmission && correctDisplay && (
															<span className="ml-auto rounded border border-verdict-correct/40 bg-background px-1.5 py-0.5 font-sans font-semibold text-verdict-correct text-xs no-underline">
																→ {correctDisplay}
															</span>
														)}
														{reviewTab === "key" && (
															<span className="ml-auto inline-flex flex-wrap items-center gap-1 font-normal font-sans text-xs opacity-90">
																{altsDisplay && (
																	<span className="rounded border border-border bg-background px-1.5 py-0.5 font-medium text-[11px] text-muted-foreground">
																		+ {altsDisplay}
																	</span>
																)}
																<span>
																	{verdict === "correct"
																		? "✓"
																		: verdict === "wrong" && chosenDisplay
																			? `✗ từng xếp ở ${chosenDisplay}`
																			: "— chưa xếp"}
																</span>
															</span>
														)}
													</button>
												</li>
											);
										})}
									</ul>
								)}
							</div>
						</section>
					);
				})}
			</div>

			{!isTakeMode && explanationItems.length > 0 && (
				<section
					aria-label="Giải thích chi tiết"
					data-testid="classify-review-explanations"
					className="flex flex-col gap-2.5"
				>
					<h3 className="font-semibold text-foreground text-sm">
						Giải thích chi tiết
					</h3>
					<div className="flex flex-col gap-2">
						{explanationItems.map((item) => {
							const itemNumber = item.number ?? item.q + 1;
							const verdict = item.verdict ?? "skipped";
							const correctDisplay = formatAcceptedDisplay(item);
							const chosenDisplay = formatChosenDisplay(item);
							const text = item.explanation?.trim() ?? "";
							const hasExplanation = text.length > 0 && !isEmptyRichText(text);
							const isPending =
								!hasExplanation &&
								Boolean(item.explanationGenerating || explanationGenerating);
							const isCurrent = effectiveCurrentQuestion === item.q;
							const chipVerdict: QuizVerdict = verdict;

							return (
								<div
									key={item.q}
									data-question-explanation={item.q}
									className={cn(
										"rounded-md border border-border px-3 py-2.5 text-[13px]",
										VERDICT_BLOCK_CLASSES[verdict],
										isCurrent && "outline-2 outline-primary outline-offset-2",
									)}
								>
									<div className="flex flex-wrap items-center gap-2">
										<strong className="font-sans font-semibold text-foreground">
											{itemNumber}. {item.stem}
										</strong>
										<QuizReviewChip
											info={{
												verdict: chipVerdict,
												key: correctDisplay,
												alts: "",
												answer: chosenDisplay,
												note: "",
											}}
										/>
										{correctDisplay && (
											<span className="font-sans text-muted-foreground">
												Đáp án:{" "}
												<span className="font-medium font-sans text-verdict-correct">
													{correctDisplay}
												</span>
											</span>
										)}
									</div>
									{hasExplanation ? (
										<QuizExplanationDisclosure
											explanation={text}
											explanationRefs={item.explanationRefs}
											questionIndex={item.q}
											activeEvidence={item.activeEvidence ?? activeEvidence}
											onFocusEvidence={item.onFocusEvidence ?? onEvidenceClick}
											dataExplanationQuestions={String(item.q)}
										/>
									) : isPending ? (
										<p
											data-testid="quiz-review-explanation-pending"
											className="mt-1.5 text-muted-foreground text-xs"
										>
											{QUIZ_EXPLANATION_LOADING_LABEL}
										</p>
									) : null}
								</div>
							);
						})}
					</div>
				</section>
			)}
		</div>
	);
}

export { QuizClassifyBoard as ClassifyBoard };
