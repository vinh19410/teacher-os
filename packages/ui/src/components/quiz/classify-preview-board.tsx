import {
	formatClassifyAnswerDisplay,
	parseClassifyColumns,
	shuffleClassifyIndices,
} from "@teacher-os/api/lib/classify";
import {
	classifyGridClassName,
	isClassifyLongContent,
} from "@teacher-os/ui/components/quiz/classify-board";
import { cn } from "@teacher-os/ui/lib/utils";
import { GripVertical } from "lucide-react";
import { useId, useMemo } from "react";

export interface ClassifyPreviewQuestion {
	stem: string;
	answer?: string;
	alts?: string;
	q?: number;
	number?: number;
}

export interface ClassifyPreviewBoardProps {
	optionBank: readonly string[];
	questions: readonly ClassifyPreviewQuestion[];
	shuffleSeed: string;
	compact?: boolean;
	showAnswers?: boolean;
}

export function ClassifyPreviewBoard({
	optionBank,
	questions,
	shuffleSeed,
	compact = false,
	showAnswers = false,
}: ClassifyPreviewBoardProps) {
	const boardId = useId();
	const columns = useMemo(() => parseClassifyColumns(optionBank), [optionBank]);
	const rawBankForDisplay = useMemo(
		() => columns.map((col) => col.title),
		[columns],
	);

	const indexedQuestions = useMemo(
		() =>
			questions.map((item, idx) => ({
				q: item.q ?? idx,
				number: item.number ?? idx + 1,
				stem: item.stem,
				answer: item.answer?.trim().toUpperCase() ?? "",
				alts: item.alts?.trim() ?? "",
			})),
		[questions],
	);

	const shuffledQuestions = useMemo(() => {
		const indices = shuffleClassifyIndices(
			indexedQuestions.map((item) => item.stem),
			shuffleSeed,
		);
		return indices
			.map((idx) => indexedQuestions[idx])
			.filter((item): item is NonNullable<typeof item> => Boolean(item));
	}, [indexedQuestions, shuffleSeed]);

	const colByLabel = useMemo(
		() => new Map(columns.map((col) => [col.label.toUpperCase(), col])),
		[columns],
	);

	const itemsByCol = useMemo(() => {
		const map = new Map<string, typeof indexedQuestions>();
		for (const col of columns) {
			map.set(col.label, []);
		}
		if (!showAnswers) return map;
		for (const item of indexedQuestions) {
			if (!item.answer) continue;
			const targetCol = colByLabel.get(item.answer);
			if (targetCol) {
				map.get(targetCol.label)?.push(item);
			}
		}
		return map;
	}, [columns, indexedQuestions, showAnswers, colByLabel]);

	const unassignedItems = useMemo(() => {
		if (!showAnswers) return [];
		return indexedQuestions.filter(
			(item) => !item.answer || !colByLabel.has(item.answer),
		);
	}, [showAnswers, indexedQuestions, colByLabel]);

	const isLongContent = useMemo(
		() =>
			isClassifyLongContent(
				columns,
				indexedQuestions.map((item) => item.stem),
			),
		[columns, indexedQuestions],
	);

	const gridClass = useMemo(
		() => classifyGridClassName(columns.length, isLongContent),
		[columns.length, isLongContent],
	);

	if (columns.length === 0) {
		return (
			<p className="rounded-md border border-border border-dashed bg-muted/30 p-3 text-muted-foreground text-xs">
				Chưa có cột phân loại.
			</p>
		);
	}

	return (
		<div
			data-testid="classify-board"
			className="@container flex flex-col gap-3"
		>
			{!showAnswers && (
				<section
					aria-label="Ngân hàng từ"
					data-testid="classify-word-bank"
					className={cn(
						"flex flex-col gap-2 rounded-xl border-[1.5px] border-input border-dashed bg-muted/30",
						compact ? "p-3" : "p-3.5 sm:p-4",
					)}
				>
					<div className="flex flex-wrap items-center gap-2">
						<span className="font-semibold text-muted-foreground text-xs">
							Ngân hàng từ
						</span>
						<span
							aria-hidden="true"
							className="rounded-full bg-muted px-2 py-0.5 font-mono text-[11px] text-muted-foreground tabular-nums"
						>
							{shuffledQuestions.length} từ
						</span>
					</div>
					{shuffledQuestions.length > 0 ? (
						<div className="flex flex-wrap gap-1.5">
							{shuffledQuestions.map((item) => (
								<span
									key={item.q}
									draggable={false}
									data-question={item.q}
									data-testid={`classify-word-chip-${item.q}`}
									className={cn(
										"inline-flex select-none items-center gap-1.5 break-words rounded-lg border border-input bg-background font-sans font-semibold text-foreground shadow-xs dark:bg-card",
										compact
											? "px-2.5 py-1 text-xs"
											: "min-h-10 px-3 py-1.5 text-sm",
									)}
								>
									<GripVertical
										aria-hidden="true"
										className="size-3.5 shrink-0 text-muted-foreground"
									/>
									<span className="min-w-0 break-words">{item.stem}</span>
								</span>
							))}
						</div>
					) : (
						<p className="text-muted-foreground text-xs">
							Chưa có từ cần phân loại.
						</p>
					)}
				</section>
			)}

			{showAnswers && unassignedItems.length > 0 && (
				<section
					aria-label="Từ chưa gán cột"
					className="flex flex-col gap-1.5 rounded-xl border border-input border-dashed bg-muted/30 p-3"
				>
					<p className="font-semibold text-muted-foreground text-xs">
						Từ chưa gán cột ({unassignedItems.length})
					</p>
					<div className="flex flex-wrap gap-1.5">
						{unassignedItems.map((item) => (
							<span
								key={item.q}
								draggable={false}
								data-testid={`classify-word-chip-${item.q}`}
								className="inline-flex items-center gap-1 rounded-lg border border-input border-dashed bg-background px-2.5 py-1 font-sans font-semibold text-foreground text-xs"
							>
								<span className="font-mono text-[11px] text-muted-foreground tabular-nums">
									#{item.number}
								</span>
								<span className="break-words">{item.stem}</span>
							</span>
						))}
					</div>
				</section>
			)}

			<div data-testid="classify-columns" className={gridClass}>
				{columns.map((col) => {
					const headerId = `${boardId}-col-header-${col.label}`;
					const colItems = itemsByCol.get(col.label) ?? [];
					return (
						<section
							key={col.label}
							aria-labelledby={headerId}
							data-testid={`classify-col-${col.label}`}
							className="flex flex-col overflow-hidden rounded-xl border border-border bg-card shadow-xs"
						>
							<div
								id={headerId}
								data-testid={`classify-col-header-${col.label}`}
								className="flex items-center justify-center gap-2 bg-primary px-3 py-2 text-primary-foreground dark:border-border dark:border-t-2 dark:border-t-primary dark:border-b dark:bg-secondary dark:text-foreground"
							>
								<span className="min-w-0 flex-1 break-words text-center font-sans font-semibold text-base leading-snug tracking-normal">
									{col.title}
								</span>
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
								className={cn(
									"flex flex-1 flex-col gap-1.5 p-2.5",
									compact ? "min-h-[112px]" : "min-h-[144px] sm:min-h-[168px]",
								)}
							>
								{showAnswers ? (
									colItems.length > 0 ? (
										<ul className="flex flex-col gap-1.5">
											{colItems.map((item) => {
												const altDisplay = item.alts
													? formatClassifyAnswerDisplay(
															item.alts,
															rawBankForDisplay,
														)
													: null;
												return (
													<li
														key={item.q}
														draggable={false}
														data-testid={`classify-word-chip-${item.q}`}
														className="flex flex-wrap items-center gap-1.5 rounded-lg border border-verdict-correct/50 bg-verdict-correct-soft px-2.5 py-1.5 font-sans font-semibold text-foreground text-sm"
													>
														<span className="font-mono text-[11px] text-muted-foreground tabular-nums">
															#{item.number}
														</span>
														<span className="min-w-0 break-words">
															{item.stem}
														</span>
														{altDisplay && (
															<span className="ml-auto rounded border border-border bg-background px-1.5 py-0.5 font-medium font-sans text-muted-foreground text-xs">
																+ {altDisplay}
															</span>
														)}
													</li>
												);
											})}
										</ul>
									) : (
										<div className="flex min-h-[88px] flex-1 items-center justify-center rounded-lg border border-border/60 border-dashed p-2 text-center text-muted-foreground text-xs">
											0 từ đáp án
										</div>
									)
								) : (
									<div className="flex min-h-[88px] flex-1 items-center justify-center rounded-lg border border-border/80 border-dashed p-3 text-center text-muted-foreground text-xs">
										Kéo từ vào đây
									</div>
								)}
							</div>
						</section>
					);
				})}
			</div>
		</div>
	);
}
