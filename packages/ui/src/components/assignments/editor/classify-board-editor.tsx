import {
	CLASSIFY_COLUMN_MAX,
	CLASSIFY_COLUMN_MIN,
	CLASSIFY_EXAMPLE_MAX,
	CLASSIFY_TITLE_MAX,
	classifyColumnLabel,
	encodeClassifyColumnLive,
	hasLeadingEmptyClassifyTitle,
	normalizeClassifyColumnTitle,
	parseClassifyColumnRaw,
	removeClassifyColumn,
	swapClassifyColumns,
} from "@teacher-os/api/lib/classify";
import { isEmptyRichText } from "@teacher-os/api/rich-text";
import { Button } from "@teacher-os/ui/components/web-kit/button";
import { Input, Select } from "@teacher-os/ui/components/web-kit/field";
import { RichTextEditor } from "@teacher-os/ui/components/web-kit/rich-text-editor";
import {
	AlertTriangle,
	ArrowLeft,
	ArrowRight,
	ChevronDown,
	ChevronUp,
	Plus,
	Trash2,
	X,
} from "lucide-react";
import { type ClipboardEvent, useCallback, useRef, useState } from "react";
import { QUESTION_MAX_COUNT } from "./answer-key-grid";
import { emptyItem, type QuestionItem } from "./assignment-presets";

const WORD_STEM_MAX = 200;
const ALT_SEPARATOR = " / ";

export interface ClassifyBoardEditorProps {
	optionBank: string[];
	items: QuestionItem[];
	showErrors: boolean;
	requireFilled: boolean;
	optionBankError?: string;
	questionsError?: string;
	showExplanation?: boolean;
	maxQuestions?: number;
	lockAddQuestion?: boolean;
	onBankChange: (bank: string[]) => void;
	onItemsChange: (items: QuestionItem[]) => void;
}

function isSinglePristineEmptyItem(items: readonly QuestionItem[]): boolean {
	if (items.length !== 1) return false;
	const only = items[0];
	if (!only) return false;
	return (
		!only.stem.trim() &&
		!only.answer.trim() &&
		!only.alts.trim() &&
		(!only.explanation || isEmptyRichText(only.explanation))
	);
}

function parseAltTokens(rawAlts: string): string[] {
	return rawAlts
		.split(ALT_SEPARATOR)
		.map((token) => token.trim().toUpperCase())
		.filter(Boolean);
}

export function ClassifyBoardEditor({
	optionBank,
	items,
	showErrors,
	requireFilled,
	optionBankError,
	questionsError,
	showExplanation = false,
	maxQuestions = QUESTION_MAX_COUNT,
	lockAddQuestion = false,
	onBankChange,
	onItemsChange,
}: ClassifyBoardEditorProps) {
	const hasPristineInitialRow = isSinglePristineEmptyItem(items);
	const effectiveItems = hasPristineInitialRow ? [] : items;
	const effectiveWordCount = effectiveItems.length;
	const maxWords = Math.min(maxQuestions, QUESTION_MAX_COUNT);
	const atMaxWords = lockAddQuestion || effectiveWordCount >= maxWords;

	const isVirtualEmptyBank = optionBank.length === 0;
	const displayBank = isVirtualEmptyBank
		? ["", ""]
		: optionBank.slice(0, CLASSIFY_COLUMN_MAX);
	const parsedColumns = displayBank.map((raw, index) =>
		parseClassifyColumnRaw(raw, index),
	);

	const [quickInputs, setQuickInputs] = useState<Record<string, string>>({});
	const [openDrawers, setOpenDrawers] = useState<ReadonlySet<number>>(
		() => new Set(),
	);
	const [blurredCols, setBlurredCols] = useState<ReadonlySet<number>>(
		() => new Set(),
	);
	const [blurredItems, setBlurredItems] = useState<ReadonlySet<number>>(
		() => new Set(),
	);
	const [pendingDeleteCol, setPendingDeleteCol] = useState<number | null>(null);
	const [pasteNotice, setPasteNotice] = useState<string | null>(null);

	const quickInputRefs = useRef(new Map<string, HTMLInputElement>());
	const latestItemsRef = useRef(items);
	latestItemsRef.current = items;

	const setQuickInputRef = useCallback(
		(colId: string, element: HTMLInputElement | null) => {
			if (element) {
				quickInputRefs.current.set(colId, element);
			} else {
				quickInputRefs.current.delete(colId);
			}
		},
		[],
	);

	const ensureMaterializedBank = useCallback((): string[] => {
		return isVirtualEmptyBank
			? ["", ""]
			: optionBank.slice(0, CLASSIFY_COLUMN_MAX);
	}, [isVirtualEmptyBank, optionBank]);

	const updateColumnLive = useCallback(
		(index: number, title: string, example: string) => {
			const base = ensureMaterializedBank();
			const encoded = encodeClassifyColumnLive(title, example);
			const next = base.map((entry, idx) => (idx === index ? encoded : entry));
			onBankChange(next);
		},
		[ensureMaterializedBank, onBankChange],
	);

	const handleAddColumn = useCallback(() => {
		const base = ensureMaterializedBank();
		if (base.length >= CLASSIFY_COLUMN_MAX) return;
		setPendingDeleteCol(null);
		onBankChange([...base, ""]);
	}, [ensureMaterializedBank, onBankChange]);

	const handleSwapColumns = useCallback(
		(fromIndex: number, toIndex: number) => {
			const base = ensureMaterializedBank();
			const active = hasPristineInitialRow ? [] : items;
			const swapped = swapClassifyColumns(base, active, fromIndex, toIndex);
			setPendingDeleteCol(null);
			onBankChange(swapped.optionBank);
			if (!hasPristineInitialRow) {
				onItemsChange(swapped.items);
			}
		},
		[
			ensureMaterializedBank,
			hasPristineInitialRow,
			items,
			onBankChange,
			onItemsChange,
		],
	);

	const executeDeleteColumn = useCallback(
		(index: number, deleteWords: boolean) => {
			const base = ensureMaterializedBank();
			if (base.length <= CLASSIFY_COLUMN_MIN) return;
			const targetLabel = classifyColumnLabel(index);
			const sourceItems = hasPristineInitialRow ? [] : items;
			const filteredItems = deleteWords
				? sourceItems.filter(
						(item) => item.answer.trim().toUpperCase() !== targetLabel,
					)
				: sourceItems;
			const result = removeClassifyColumn(base, filteredItems, index);
			setPendingDeleteCol(null);
			setOpenDrawers(new Set());
			setBlurredCols(new Set());
			onBankChange(result.optionBank);
			onItemsChange(result.items);
		},
		[
			ensureMaterializedBank,
			hasPristineInitialRow,
			items,
			onBankChange,
			onItemsChange,
		],
	);

	const updateItem = useCallback(
		(index: number, patch: Partial<QuestionItem>) => {
			onItemsChange(
				items.map((item, idx) =>
					idx === index ? { ...item, ...patch } : item,
				),
			);
		},
		[items, onItemsChange],
	);

	const assignWordColumn = useCallback(
		(index: number, item: QuestionItem, rawCol: string) => {
			const nextCol = rawCol.trim().toUpperCase();
			const nextAlts = parseAltTokens(item.alts)
				.filter((code) => code !== nextCol)
				.join(ALT_SEPARATOR);
			updateItem(index, {
				answer: nextCol,
				alts: nextAlts,
			});
		},
		[updateItem],
	);

	const updateItemExplanation = useCallback(
		(index: number, value: string) => {
			const current = latestItemsRef.current;
			onItemsChange(
				current.map((item, idx) => {
					if (idx !== index) return item;
					if (isEmptyRichText(value)) {
						const next = { ...item };
						delete next.explanation;
						return next;
					}
					return { ...item, explanation: value };
				}),
			);
		},
		[onItemsChange],
	);

	const removeWord = useCallback(
		(index: number) => {
			onItemsChange(items.filter((_, idx) => idx !== index));
			setOpenDrawers((prev) => {
				const next = new Set<number>();
				for (const idx of prev) {
					if (idx === index) continue;
					next.add(idx > index ? idx - 1 : idx);
				}
				return next;
			});
			setBlurredItems((prev) => {
				const next = new Set<number>();
				for (const idx of prev) {
					if (idx === index) continue;
					next.add(idx > index ? idx - 1 : idx);
				}
				return next;
			});
		},
		[items, onItemsChange],
	);

	const addWordsToColumn = useCallback(
		(colIndex: number, colId: string, rawWords: readonly string[]) => {
			const cleanWords = rawWords
				.map((word) => word.trim().slice(0, WORD_STEM_MAX))
				.filter(Boolean);
			if (cleanWords.length === 0) return;

			if (isVirtualEmptyBank) {
				onBankChange(ensureMaterializedBank());
			}

			const baseItems = hasPristineInitialRow ? [] : items;
			const remainingSlots = lockAddQuestion
				? 0
				: Math.max(0, maxWords - baseItems.length);
			if (remainingSlots === 0) {
				setPasteNotice(
					`Đã đạt giới hạn tối đa ${maxWords} từ — không thể thêm thêm.`,
				);
				return;
			}

			const accepted = cleanWords.slice(0, remainingSlots);
			const skipped = cleanWords.length - accepted.length;
			if (skipped > 0) {
				setPasteNotice(
					`Đã dừng ở giới hạn tối đa ${maxWords} từ (bỏ qua ${skipped} từ).`,
				);
			} else {
				setPasteNotice(null);
			}

			const targetLabel = classifyColumnLabel(colIndex);
			const nextItems: QuestionItem[] = [
				...baseItems,
				...accepted.map((stem) => ({
					...emptyItem("classify"),
					stem,
					answer: targetLabel,
				})),
			];
			onItemsChange(nextItems);
			setQuickInputs((prev) => ({ ...prev, [colId]: "" }));
			quickInputRefs.current.get(colId)?.focus();
		},
		[
			isVirtualEmptyBank,
			ensureMaterializedBank,
			onBankChange,
			hasPristineInitialRow,
			items,
			lockAddQuestion,
			maxWords,
			onItemsChange,
		],
	);

	const handleQuickPaste = useCallback(
		(
			event: ClipboardEvent<HTMLInputElement>,
			colIndex: number,
			colId: string,
		) => {
			const pastedText = event.clipboardData?.getData("text") ?? "";
			if (!/[\r\n·,;]/.test(pastedText)) return;
			event.preventDefault();
			const tokens = pastedText
				.split(/[\r\n·,;]+/)
				.map((token) => token.trim())
				.filter(Boolean);
			if (tokens.length > 0) {
				addWordsToColumn(colIndex, colId, tokens);
			}
		},
		[addWordsToColumn],
	);

	const toggleDrawer = useCallback((index: number) => {
		setOpenDrawers((prev) => {
			const next = new Set(prev);
			if (next.has(index)) next.delete(index);
			else next.add(index);
			return next;
		});
	}, []);

	// Validation & soft warnings computation
	const titleCounts = new Map<string, number>();
	const exampleToCol = new Map<string, string>();
	for (const col of parsedColumns) {
		const normTitle = normalizeClassifyColumnTitle(col.title);
		if (normTitle) {
			titleCounts.set(normTitle, (titleCounts.get(normTitle) ?? 0) + 1);
		}
		const normExample = normalizeClassifyColumnTitle(col.example);
		if (normExample && !exampleToCol.has(normExample)) {
			exampleToCol.set(normExample, col.title.trim() || col.label);
		}
	}

	const stemCounts = new Map<string, number>();
	for (const item of effectiveItems) {
		const normStem = normalizeClassifyColumnTitle(item.stem);
		if (normStem) {
			stemCounts.set(normStem, (stemCounts.get(normStem) ?? 0) + 1);
		}
	}

	const activeLabels = new Set(parsedColumns.map((col) => col.label));
	const wordsByColIndex = new Map<
		number,
		Array<{ item: QuestionItem; itemIndex: number }>
	>();
	for (let i = 0; i < parsedColumns.length; i += 1) {
		wordsByColIndex.set(i, []);
	}
	const unassignedWords: Array<{ item: QuestionItem; itemIndex: number }> = [];

	items.forEach((item, itemIndex) => {
		if (hasPristineInitialRow) return;
		const code = item.answer.trim().toUpperCase();
		const colIdx = parsedColumns.findIndex((col) => col.label === code);
		if (colIdx !== -1) {
			wordsByColIndex.get(colIdx)?.push({ item, itemIndex });
		} else {
			unassignedWords.push({ item, itemIndex });
		}
	});

	const summaryColCountError =
		showErrors && requireFilled && optionBank.length < CLASSIFY_COLUMN_MIN
			? "Cần ít nhất 2 cột phân loại."
			: null;
	const summaryWordCountError =
		showErrors && requireFilled && effectiveWordCount === 0
			? "Cần ít nhất 1 từ cần phân loại."
			: null;

	const renderWordCard = (
		item: QuestionItem,
		itemIndex: number,
		wordOrderInGroup: number,
		groupLabel: string,
	) => {
		const itemAlts = parseAltTokens(item.alts);
		const hasExp = Boolean(
			item.explanation && !isEmptyRichText(item.explanation),
		);
		const isDrawerOpen = openDrawers.has(itemIndex);
		const currentAnswer = item.answer.trim().toUpperCase();
		const normStem = normalizeClassifyColumnTitle(item.stem);
		const isDuplicateStem = Boolean(
			normStem && (stemCounts.get(normStem) ?? 0) > 1,
		);
		const exampleConflictCol = normStem
			? exampleToCol.get(normStem)
			: undefined;

		const itemVisible = showErrors || blurredItems.has(itemIndex);
		const itemStemError =
			itemVisible && requireFilled && !item.stem.trim()
				? "Nhập nội dung từ."
				: itemVisible && item.stem.trim().length > WORD_STEM_MAX
					? `Từ vượt quá ${WORD_STEM_MAX} ký tự.`
					: null;
		const itemAnswerError =
			itemVisible &&
			((requireFilled && !currentAnswer) ||
				(currentAnswer && !activeLabels.has(currentAnswer)))
				? "Chọn cột đáp án hợp lệ cho từ này."
				: null;

		return (
			<div
				key={itemIndex}
				className="flex flex-col gap-1.5 rounded-lg border border-border bg-background p-2"
			>
				<div className="flex items-center gap-1.5">
					<Input
						value={item.stem}
						maxLength={WORD_STEM_MAX}
						aria-label={`Từ ${wordOrderInGroup + 1} trong ${groupLabel}`}
						placeholder="Nhập từ hoặc cụm từ…"
						onChange={(event) =>
							updateItem(itemIndex, { stem: event.target.value })
						}
						onBlur={() =>
							setBlurredItems((prev) => new Set(prev).add(itemIndex))
						}
						className="h-8 min-w-0 flex-1 font-sans text-sm"
					/>
					<button
						type="button"
						aria-expanded={isDrawerOpen}
						aria-label={`Tùy chọn từ ${item.stem.trim() || wordOrderInGroup + 1}`}
						onClick={() => toggleDrawer(itemIndex)}
						className="inline-flex size-8 shrink-0 items-center justify-center rounded-md border border-input bg-transparent text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
					>
						{isDrawerOpen ? (
							<ChevronUp aria-hidden="true" className="size-3.5" />
						) : (
							<ChevronDown aria-hidden="true" className="size-3.5" />
						)}
					</button>
					<button
						type="button"
						aria-label={`Xóa từ ${item.stem.trim() || wordOrderInGroup + 1}`}
						onClick={() => removeWord(itemIndex)}
						className="inline-flex size-8 shrink-0 items-center justify-center rounded-md border border-input bg-transparent text-muted-foreground transition-colors hover:border-destructive/50 hover:bg-destructive/10 hover:text-destructive focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
					>
						<X aria-hidden="true" className="size-3.5" />
					</button>
				</div>

				{!isDrawerOpen && (itemAlts.length > 0 || hasExp) && (
					<div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
						{itemAlts.length > 0 && (
							<span className="rounded bg-muted px-1.5 py-0.5 font-medium">
								+{itemAlts.length} cột phụ
							</span>
						)}
						{hasExp && (
							<span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 font-medium">
								<span
									aria-hidden="true"
									className="size-1.5 rounded-full bg-success"
								/>
								Có giải thích
							</span>
						)}
					</div>
				)}

				{(itemStemError || itemAnswerError) && (
					<div role="alert" className="flex flex-col gap-0.5">
						{itemStemError && (
							<p className="text-destructive text-xs">{itemStemError}</p>
						)}
						{itemAnswerError && (
							<p className="text-destructive text-xs">{itemAnswerError}</p>
						)}
					</div>
				)}

				{(isDuplicateStem || exampleConflictCol) && (
					<div className="flex items-start gap-1.5 rounded-md border border-warn/60 bg-warn-soft px-2.5 py-1.5 text-foreground text-xs">
						<AlertTriangle
							aria-hidden="true"
							className="mt-0.5 size-3.5 shrink-0 text-warn"
						/>
						<div className="flex min-w-0 flex-col gap-0.5">
							{isDuplicateStem && (
								<span>
									Từ “{item.stem.trim()}” xuất hiện ở nhiều chỗ — cân nhắc dùng
									tùy chọn “Cột chấp nhận thêm” nếu từ đúng cho nhiều cột.
								</span>
							)}
							{exampleConflictCol && (
								<span>
									Từ “{item.stem.trim()}” trùng với Ví dụ mẫu của cột{" "}
									{exampleConflictCol}.
								</span>
							)}
						</div>
					</div>
				)}

				{isDrawerOpen && (
					<div className="mt-1 flex flex-col gap-2.5 border-border border-t pt-2 text-xs">
						<div className="flex flex-col gap-1">
							<label
								htmlFor={`classify-move-col-${itemIndex}`}
								className="font-medium text-muted-foreground"
							>
								Chuyển cột
							</label>
							<Select
								id={`classify-move-col-${itemIndex}`}
								aria-label={`Chuyển cột cho từ ${item.stem.trim() || wordOrderInGroup + 1}`}
								value={currentAnswer}
								onChange={(event) =>
									assignWordColumn(itemIndex, item, event.target.value)
								}
								className="h-8 font-sans text-xs"
							>
								<option value="">Chưa gán cột</option>
								{parsedColumns.map((colOption) => (
									<option key={colOption.label} value={colOption.label}>
										{colOption.title.trim()
											? `${colOption.label} · ${colOption.title.trim()}`
											: colOption.label}
									</option>
								))}
							</Select>
						</div>

						{parsedColumns.length > 1 && (
							<div className="flex flex-col gap-1">
								<span className="font-medium text-muted-foreground">
									Cột chấp nhận thêm
								</span>
								<div className="flex flex-wrap gap-2">
									{parsedColumns
										.filter((colOption) => colOption.label !== currentAnswer)
										.map((colOption) => {
											const checked = itemAlts.includes(colOption.label);
											return (
												<label
													key={colOption.label}
													className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-border bg-muted/40 px-2 py-1 font-sans text-foreground text-xs"
												>
													<input
														type="checkbox"
														checked={checked}
														aria-label={`Chấp nhận thêm cột ${colOption.title.trim() || colOption.label} cho từ ${item.stem.trim() || wordOrderInGroup + 1}`}
														onChange={(event) => {
															const nextSet = new Set(itemAlts);
															if (event.target.checked) {
																nextSet.add(colOption.label);
															} else {
																nextSet.delete(colOption.label);
															}
															const ordered = parsedColumns
																.map((c) => c.label)
																.filter(
																	(label) =>
																		label !== currentAnswer &&
																		nextSet.has(label),
																);
															updateItem(itemIndex, {
																alts: ordered.join(ALT_SEPARATOR),
															});
														}}
														className="size-3.5 shrink-0 accent-primary"
													/>
													<span className="break-words">
														{colOption.title.trim() || colOption.label}
													</span>
												</label>
											);
										})}
								</div>
							</div>
						)}

						{showExplanation && (
							<div className="flex flex-col gap-1">
								<span className="font-medium text-muted-foreground">
									Giải thích đáp án
								</span>
								<RichTextEditor
									value={item.explanation ?? ""}
									onChange={(value) => updateItemExplanation(itemIndex, value)}
									contentClassName="[&_.ProseMirror]:min-h-14"
								/>
							</div>
						)}
					</div>
				)}
			</div>
		);
	};

	return (
		<div
			data-testid="classify-editor"
			className="@container flex flex-col gap-3"
		>
			<div
				data-testid="classify-editor-summary"
				className="flex flex-col gap-1.5 rounded-lg border border-border bg-card p-3"
			>
				<div className="flex flex-wrap items-center justify-between gap-2">
					<div className="flex flex-wrap items-center gap-2">
						<span className="font-medium font-mono text-foreground text-xs tabular-nums">
							{displayBank.length}/{CLASSIFY_COLUMN_MAX} cột ·{" "}
							{effectiveWordCount}/{maxWords} từ
						</span>
						<span className="text-muted-foreground text-xs">
							Hỗ trợ ký tự phiên âm IPA (/eɪ/, /ɒ/, /ɪ/, /ʌ/)
						</span>
					</div>
					<div className="flex items-center gap-2">
						{displayBank.length >= CLASSIFY_COLUMN_MAX && (
							<span className="text-muted-foreground text-xs">
								Tối đa {CLASSIFY_COLUMN_MAX} cột
							</span>
						)}
						<Button
							type="button"
							size="sm"
							variant="secondary"
							data-testid="classify-editor-add-col"
							disabled={displayBank.length >= CLASSIFY_COLUMN_MAX}
							onClick={handleAddColumn}
						>
							<Plus aria-hidden="true" className="size-3.5" />
							Thêm cột
						</Button>
					</div>
				</div>

				{showErrors && optionBankError && (
					<p role="alert" className="text-destructive text-xs">
						{optionBankError}
					</p>
				)}
				{!optionBankError && summaryColCountError && (
					<p role="alert" className="text-destructive text-xs">
						{summaryColCountError}
					</p>
				)}
				{summaryWordCountError && (
					<p role="alert" className="text-destructive text-xs">
						{summaryWordCountError}
					</p>
				)}
				{showErrors && questionsError && (
					<p role="alert" className="text-destructive text-xs">
						{questionsError}
					</p>
				)}
				{pasteNotice && (
					<p
						role="status"
						className="rounded-md border border-warn/60 bg-warn-soft px-2.5 py-1.5 text-foreground text-xs"
					>
						{pasteNotice}
					</p>
				)}
			</div>

			{unassignedWords.length > 0 && (
				<section
					aria-label="Từ chưa gán cột"
					className="flex flex-col gap-2 rounded-xl border border-warn/60 bg-warn-soft p-3"
				>
					<div className="flex flex-wrap items-center justify-between gap-2">
						<p className="font-semibold text-foreground text-xs">
							Từ chưa gán cột ({unassignedWords.length})
						</p>
						<span className="text-muted-foreground text-xs">
							Chọn cột đích cho từng từ trước khi chuyển sang sẵn sàng.
						</span>
					</div>
					<div className="grid @[640px]:grid-cols-2 grid-cols-1 gap-2">
						{unassignedWords.map(({ item, itemIndex }, idx) => (
							<div key={itemIndex} className="flex flex-col gap-1.5">
								{renderWordCard(item, itemIndex, idx, "Từ chưa gán cột")}
								<Select
									aria-label={`Chọn cột cho từ ${item.stem.trim() || idx + 1}`}
									value={item.answer.trim().toUpperCase()}
									onChange={(event) =>
										assignWordColumn(itemIndex, item, event.target.value)
									}
									className="h-8 bg-background font-sans text-xs"
								>
									<option value="">Chọn cột cho từ này…</option>
									{parsedColumns.map((colOption) => (
										<option key={colOption.label} value={colOption.label}>
											{colOption.title.trim()
												? `${colOption.label} · ${colOption.title.trim()}`
												: colOption.label}
										</option>
									))}
								</Select>
							</div>
						))}
					</div>
				</section>
			)}

			<div className="grid @[1120px]:grid-cols-4 @[560px]:grid-cols-2 @[880px]:grid-cols-3 grid-cols-1 gap-3">
				{parsedColumns.map((col, index) => {
					const colId = col.label;
					const rawCol = displayBank[index] ?? "";
					const colWords = wordsByColIndex.get(index) ?? [];
					const normTitle = normalizeClassifyColumnTitle(col.title);
					const isDupTitle = Boolean(
						normTitle && (titleCounts.get(normTitle) ?? 0) > 1,
					);
					const colVisible = showErrors || blurredCols.has(index);
					const colTitleError = hasLeadingEmptyClassifyTitle(rawCol)
						? "Nhập tên cho cột trước khi thêm ví dụ mẫu."
						: colVisible && requireFilled && !col.title.trim()
							? "Nhập tên cho cột phân loại."
							: colVisible && requireFilled && isDupTitle
								? "Tên cột phân loại bị trùng."
								: null;
					const quickVal = quickInputs[colId] ?? "";

					return (
						<section
							key={colId}
							aria-label={`Cột ${colId}`}
							data-testid={`classify-editor-col-${colId}`}
							className="flex flex-col gap-2.5 rounded-xl border border-border bg-card p-3 shadow-xs"
						>
							<div className="flex flex-col gap-1.5">
								<div className="flex items-center gap-1.5">
									<span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono font-semibold text-foreground text-xs">
										{colId}
									</span>
									<Input
										value={col.title}
										maxLength={CLASSIFY_TITLE_MAX}
										aria-label={`Tên cột ${index + 1}`}
										placeholder="Tên cột, vd: /eɪ/ hoặc Danh từ"
										onChange={(event) =>
											updateColumnLive(index, event.target.value, col.example)
										}
										onBlur={() =>
											setBlurredCols((prev) => new Set(prev).add(index))
										}
										className="h-8 min-w-0 flex-1 font-sans text-sm"
									/>
								</div>

								<div className="flex items-center justify-between gap-1">
									<div className="flex items-center gap-1">
										<Button
											type="button"
											size="icon-sm"
											variant="outline"
											disabled={index === 0}
											aria-label={`Di chuyển cột ${colId} sang trái`}
											onClick={() => handleSwapColumns(index, index - 1)}
										>
											<ArrowLeft aria-hidden="true" className="size-3.5" />
										</Button>
										<Button
											type="button"
											size="icon-sm"
											variant="outline"
											disabled={index === displayBank.length - 1}
											aria-label={`Di chuyển cột ${colId} sang phải`}
											onClick={() => handleSwapColumns(index, index + 1)}
										>
											<ArrowRight aria-hidden="true" className="size-3.5" />
										</Button>
									</div>
									<Button
										type="button"
										size="icon-sm"
										variant="ghost"
										disabled={displayBank.length <= CLASSIFY_COLUMN_MIN}
										aria-label={`Xóa cột ${col.title.trim() || colId}`}
										onClick={() => {
											if (colWords.length === 0) {
												executeDeleteColumn(index, false);
											} else {
												setPendingDeleteCol(
													pendingDeleteCol === index ? null : index,
												);
											}
										}}
										className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
									>
										<Trash2 aria-hidden="true" className="size-3.5" />
									</Button>
								</div>

								{colTitleError && (
									<p role="alert" className="text-destructive text-xs">
										{colTitleError}
									</p>
								)}

								{pendingDeleteCol === index && (
									<div
										role="alert"
										className="flex flex-col gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-foreground text-xs"
									>
										<p className="font-medium">
											Cột {colId} đang có {colWords.length} từ. Mặc định các từ
											sẽ chuyển sang “Từ chưa gán cột” để bạn phân lại sau.
										</p>
										<div className="flex flex-wrap gap-1.5">
											<Button
												type="button"
												size="sm"
												variant="secondary"
												onClick={() => executeDeleteColumn(index, false)}
											>
												Xóa cột, giữ lại từ
											</Button>
											<Button
												type="button"
												size="sm"
												variant="danger"
												onClick={() => executeDeleteColumn(index, true)}
											>
												Xóa luôn {colWords.length} từ
											</Button>
											<Button
												type="button"
												size="sm"
												variant="ghost"
												onClick={() => setPendingDeleteCol(null)}
											>
												Hủy
											</Button>
										</div>
									</div>
								)}

								<Input
									value={col.example}
									maxLength={CLASSIFY_EXAMPLE_MAX}
									aria-label={`Ví dụ cột ${index + 1}`}
									placeholder="Ví dụ mẫu (tuỳ chọn), vd: place"
									onChange={(event) =>
										updateColumnLive(index, col.title, event.target.value)
									}
									className="h-8 font-sans text-xs"
								/>
							</div>

							<div className="flex flex-1 flex-col gap-2 border-border border-t pt-2">
								<div className="flex items-center justify-between gap-2">
									<span className="font-mono text-muted-foreground text-xs tabular-nums">
										{colWords.length} từ
									</span>
								</div>

								{colWords.length === 0 && effectiveWordCount > 0 && (
									<p className="text-[11px] text-muted-foreground">
										Cột {col.title.trim() || colId} chưa có từ đáp án (vẫn dùng
										làm cột nhiễu được).
									</p>
								)}

								{colWords.length > 0 && (
									<div className="flex flex-col gap-1.5">
										{colWords.map(({ item, itemIndex }, wordIdx) =>
											renderWordCard(item, itemIndex, wordIdx, `cột ${colId}`),
										)}
									</div>
								)}

								<div className="mt-auto flex items-center gap-1.5 pt-1">
									<Input
										ref={(el) => setQuickInputRef(colId, el)}
										data-testid={`classify-editor-add-word-${colId}`}
										value={quickVal}
										maxLength={WORD_STEM_MAX}
										disabled={atMaxWords}
										aria-label={`Thêm từ vào cột ${colId}`}
										placeholder="Thêm từ hoặc dán danh sách (Enter)…"
										onChange={(event) =>
											setQuickInputs((prev) => ({
												...prev,
												[colId]: event.target.value,
											}))
										}
										onKeyDown={(event) => {
											if (event.key === "Enter") {
												event.preventDefault();
												addWordsToColumn(index, colId, [quickVal]);
											}
										}}
										onPaste={(event) => handleQuickPaste(event, index, colId)}
										className="h-8 min-w-0 flex-1 font-sans text-xs"
									/>
									<Button
										type="button"
										size="icon-sm"
										variant="secondary"
										disabled={atMaxWords || !quickVal.trim()}
										aria-label={`Xác nhận thêm từ vào cột ${colId}`}
										onClick={() => addWordsToColumn(index, colId, [quickVal])}
									>
										<Plus aria-hidden="true" className="size-3.5" />
									</Button>
								</div>
							</div>
						</section>
					);
				})}
			</div>

			<p className="text-muted-foreground text-xs">
				Khi học viên làm bài, toàn bộ từ sẽ được gộp vào Ngân hàng từ và xáo
				trộn ngẫu nhiên ổn định.
			</p>
		</div>
	);
}
