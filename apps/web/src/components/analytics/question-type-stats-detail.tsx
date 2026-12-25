import { Link } from "@tanstack/react-router";
import type {
	QuestionTypeRecentAttempt,
	QuestionTypeStatItem,
	QuestionTypeStatsSkillFilter,
} from "@teacher-os/api/question-type-stats-contracts";
import { ChevronRight } from "lucide-react";
import { Fragment } from "react";
import { fmtDate } from "@/components/assignments/assignment-status";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import {
	buildPracticeSearchLink,
	fmtViInt,
	fmtViPct,
	PRIORITY_BADGE_CLASSES,
	PRIORITY_DOT_CLASSES,
	PRIORITY_LABELS,
} from "./question-type-stats-search";

export type StatsReturnSource = "student-stats" | "class-stats" | "analytics";

export interface QuestionTypeStatsDetailProps {
	items: readonly QuestionTypeStatItem[];
	activeSkill: QuestionTypeStatsSkillFilter;
	expandedKeys: ReadonlySet<string>;
	onToggleExpand: (key: string) => void;
	showStudentColumn: boolean;
	returnSource: StatsReturnSource;
	scopeClassId?: string;
}

function sourceLabelOf(attempt: QuestionTypeRecentAttempt): string {
	if (attempt.isStudyPack) return "Self Study Plan";
	if (attempt.mode === "practice") return "Tự luyện";
	return attempt.className ?? "Bài tập lớp";
}

function MiniStackedBar({
	item,
	heightClass = "h-1.5",
	widthClass = "w-16",
}: {
	item: QuestionTypeStatItem;
	heightClass?: string;
	widthClass?: string;
}) {
	const total = item.totalQuestions;
	const wrongPct = total > 0 ? (item.wrongCount / total) * 100 : 0;
	const skippedPct = total > 0 ? (item.skippedCount / total) * 100 : 0;
	const correctPct = total > 0 ? Math.max(0, 100 - wrongPct - skippedPct) : 0;
	return (
		<div
			aria-hidden="true"
			className={cn(
				"flex overflow-hidden rounded-full bg-muted",
				heightClass,
				widthClass,
			)}
		>
			{wrongPct > 0 && (
				<div
					className="h-full bg-destructive"
					style={{ width: `${wrongPct}%` }}
				/>
			)}
			{skippedPct > 0 && (
				<div className="h-full bg-warn" style={{ width: `${skippedPct}%` }} />
			)}
			{correctPct > 0 && (
				<div
					className="h-full bg-success"
					style={{ width: `${correctPct}%` }}
				/>
			)}
		</div>
	);
}

function AttemptsDrilldown({
	item,
	showStudentColumn,
	returnSource,
	scopeClassId,
	testIdPrefix,
	attemptLinkPrefix,
}: {
	item: QuestionTypeStatItem;
	showStudentColumn: boolean;
	returnSource: StatsReturnSource;
	scopeClassId?: string;
	testIdPrefix: string;
	attemptLinkPrefix: string;
}) {
	const allCorrect =
		item.recentAttempts.length > 0 &&
		item.recentAttempts.every((attempt) => attempt.incorrectCount === 0);

	return (
		<div
			data-testid={`${testIdPrefix}${item.key}`}
			className="space-y-2.5 bg-muted/40 px-4 py-3 sm:px-6"
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<p className="font-medium text-foreground text-xs">
					Lượt nộp gần nhất có dạng bài này (tối đa 10 bài · ưu tiên bài có lỗi)
				</p>
				<p className="text-muted-foreground text-xs">{item.remediationHint}</p>
			</div>

			{allCorrect && (
				<p className="text-foreground text-xs">
					Các lượt nộp gần nhất đều trả lời đúng 100% dạng bài này.
				</p>
			)}

			{item.recentAttempts.length === 0 ? (
				<p className="text-muted-foreground text-xs">
					Chưa có lượt nộp gần nhất cho dạng bài này.
				</p>
			) : (
				<ul className="divide-y divide-border rounded-lg border border-border bg-card">
					{item.recentAttempts.map((attempt) => {
						const search: {
							from: StatsReturnSource;
							classId?: string;
						} = {
							from: returnSource,
							...(returnSource === "class-stats" && scopeClassId
								? { classId: scopeClassId }
								: {}),
						};
						return (
							<li
								key={attempt.attemptId}
								className="flex flex-col gap-2 px-3.5 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between"
							>
								<div className="min-w-0 space-y-0.5">
									<div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
										<span className="font-medium text-foreground">
											{attempt.title}
										</span>
										<span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
											{sourceLabelOf(attempt)}
										</span>
									</div>
									<p className="text-muted-foreground tabular-nums">
										{showStudentColumn ? (
											<>
												<span className="text-foreground">
													{attempt.studentName}
												</span>
												{" · "}
											</>
										) : null}
										{fmtDate(attempt.submittedAt)} ·{" "}
										{fmtViInt(attempt.correctCount)} đúng ·{" "}
										{fmtViInt(attempt.wrongCount)} sai ·{" "}
										{fmtViInt(attempt.skippedCount)} trống
									</p>
								</div>
								<div className="shrink-0">
									{attempt.canOpenReview ? (
										<Link
											to="/grading/$attemptId"
											params={{ attemptId: attempt.attemptId }}
											search={search}
											data-testid={`${attemptLinkPrefix}${attempt.attemptId}`}
											className={buttonVariants({
												variant: "outline",
												size: "sm",
											})}
										>
											Soi bài →
										</Link>
									) : (
										<span className="inline-flex items-center rounded-md border border-border bg-muted px-2.5 py-1 text-muted-foreground text-xs">
											Đề đã xóa
										</span>
									)}
								</div>
							</li>
						);
					})}
				</ul>
			)}
		</div>
	);
}

export function QuestionTypeStatsDetail({
	items,
	activeSkill,
	expandedKeys,
	onToggleExpand,
	showStudentColumn,
	returnSource,
	scopeClassId,
}: QuestionTypeStatsDetailProps) {
	return (
		<section
			aria-labelledby="stats-detail-heading"
			className="min-w-0 space-y-3"
		>
			<div className="flex flex-wrap items-baseline justify-between gap-2">
				<h2
					id="stats-detail-heading"
					className="font-semibold text-base text-foreground tracking-tight"
				>
					Chi tiết theo dạng bài ({fmtViInt(items.length)})
				</h2>
				<p className="text-muted-foreground text-xs">
					* Tỉ lệ sai gồm cả câu sai và bỏ trống · Bấm từng hàng để xem tối đa
					10 bài làm gần nhất
				</p>
			</div>

			{/* Desktop & Tablet ngang table */}
			<div
				data-testid="stats-detail-table"
				className="hidden overflow-x-auto rounded-xl border border-border bg-card shadow-sm md:block"
			>
				<table className="w-full border-collapse text-sm">
					<thead>
						<tr className="border-border border-b bg-muted/40 text-muted-foreground text-xs">
							<th className="px-4 py-3 text-left font-medium">Dạng bài</th>
							<th className="px-3 py-3 text-right font-medium">Tổng</th>
							<th className="px-3 py-3 text-right font-medium">Đúng</th>
							<th className="px-3 py-3 text-right font-medium">Sai</th>
							<th className="px-3 py-3 text-right font-medium">Bỏ trống</th>
							<th className="px-3 py-3 text-right font-medium">Chưa đúng</th>
							<th className="px-3 py-3 text-right font-medium">Tỉ lệ đúng</th>
							<th
								className="px-3 py-3 text-right font-medium"
								title="Tổng (Sai + Bỏ trống) / Tổng câu"
							>
								Tỉ lệ sai*
							</th>
							<th className="px-3 py-3 text-left font-medium">Ưu tiên</th>
							<th className="px-4 py-3 text-right font-medium">Hành động</th>
						</tr>
					</thead>
					<tbody>
						{items.map((item) => {
							const isExpanded = expandedKeys.has(item.key);
							const practiceSearch = buildPracticeSearchLink(item, activeSkill);
							const panelId = `stats-row-detail-${item.key}`;
							return (
								<Fragment key={item.key}>
									<tr
										id={`stats-detail-anchor-${item.key}`}
										data-testid={`stats-detail-row-${item.key}`}
										className="border-border border-t transition-colors hover:bg-muted/30"
									>
										<td className="px-4 py-3">
											<button
												type="button"
												aria-expanded={isExpanded}
												aria-controls={panelId}
												data-testid={`stats-detail-expand-${item.key}`}
												onClick={() => onToggleExpand(item.key)}
												className="flex items-start gap-2 rounded-sm text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
											>
												<ChevronRight
													aria-hidden="true"
													className={cn(
														"mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform duration-150",
														isExpanded && "rotate-90",
													)}
												/>
												<span className="flex flex-col">
													<span className="font-medium text-foreground">
														{item.label}
													</span>
													{activeSkill === "all" && (
														<span className="text-muted-foreground text-xs">
															{item.skillLabel}
														</span>
													)}
												</span>
											</button>
										</td>
										<td className="px-3 py-3 text-right tabular-nums">
											{fmtViInt(item.totalQuestions)}
										</td>
										<td className="px-3 py-3 text-right tabular-nums">
											{fmtViInt(item.correctCount)}
										</td>
										<td
											className={cn(
												"px-3 py-3 text-right font-semibold tabular-nums",
												item.wrongCount > 0
													? "text-destructive"
													: "text-foreground",
											)}
										>
											{fmtViInt(item.wrongCount)}
										</td>
										<td className="px-3 py-3 text-right text-muted-foreground tabular-nums">
											{fmtViInt(item.skippedCount)}
										</td>
										<td className="px-3 py-3 text-right font-medium tabular-nums">
											{fmtViInt(item.incorrectCount)}
										</td>
										<td className="px-3 py-3 text-right">
											<div className="flex flex-col items-end gap-1">
												<span className="tabular-nums">
													{fmtViPct(item.accuracyRate)}%
												</span>
												<MiniStackedBar item={item} />
											</div>
										</td>
										<td className="px-3 py-3 text-right tabular-nums">
											{fmtViPct(item.errorRate)}%
										</td>
										<td className="px-3 py-3">
											<span
												className={cn(
													"inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 font-medium text-xs",
													PRIORITY_BADGE_CLASSES[item.priority],
												)}
											>
												<span
													aria-hidden="true"
													className={cn(
														"size-1.5 rounded-full",
														PRIORITY_DOT_CLASSES[item.priority],
													)}
												/>
												{PRIORITY_LABELS[item.priority]}
											</span>
										</td>
										<td className="px-4 py-3 text-right">
											<Link
												to="/assignments"
												search={practiceSearch}
												data-testid={`stats-practice-link-${item.key}`}
												className={buttonVariants({
													variant: "outline",
													size: "sm",
													className: "whitespace-nowrap",
												})}
											>
												Giao bài bổ trợ
											</Link>
										</td>
									</tr>
									{isExpanded && (
										<tr id={panelId} className="border-border border-t">
											<td colSpan={10} className="p-0">
												<AttemptsDrilldown
													item={item}
													showStudentColumn={showStudentColumn}
													returnSource={returnSource}
													scopeClassId={scopeClassId}
													testIdPrefix="stats-detail-attempts-"
													attemptLinkPrefix="stats-attempt-link-"
												/>
											</td>
										</tr>
									)}
								</Fragment>
							);
						})}
					</tbody>
				</table>
			</div>

			{/* Mobile card list */}
			<div
				data-testid="stats-detail-mobile-list"
				className="space-y-3 md:hidden"
			>
				{items.map((item) => {
					const isExpanded = expandedKeys.has(item.key);
					const practiceSearch = buildPracticeSearchLink(item, activeSkill);
					const panelId = `stats-mobile-row-detail-${item.key}`;
					return (
						<article
							key={item.key}
							id={`stats-detail-mobile-anchor-${item.key}`}
							data-testid={`stats-detail-mobile-row-${item.key}`}
							className="overflow-hidden rounded-xl border border-border bg-card shadow-sm"
						>
							<div className="space-y-3 p-4">
								<div className="flex items-start justify-between gap-2">
									<div className="min-w-0">
										<p className="break-words font-semibold text-foreground text-sm">
											{item.label}
										</p>
										{activeSkill === "all" && (
											<p className="text-muted-foreground text-xs">
												{item.skillLabel}
											</p>
										)}
									</div>
									<span
										className={cn(
											"inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 font-medium text-xs",
											PRIORITY_BADGE_CLASSES[item.priority],
										)}
									>
										<span
											aria-hidden="true"
											className={cn(
												"size-1.5 rounded-full",
												PRIORITY_DOT_CLASSES[item.priority],
											)}
										/>
										{PRIORITY_LABELS[item.priority]}
									</span>
								</div>

								<MiniStackedBar
									item={item}
									heightClass="h-2"
									widthClass="w-full"
								/>

								<dl className="grid grid-cols-3 gap-2 text-xs tabular-nums">
									<div>
										<dt className="text-muted-foreground">Đúng</dt>
										<dd className="font-semibold text-foreground">
											{fmtViInt(item.correctCount)}
										</dd>
									</div>
									<div>
										<dt className="text-muted-foreground">Sai</dt>
										<dd
											className={cn(
												"font-semibold",
												item.wrongCount > 0
													? "text-destructive"
													: "text-foreground",
											)}
										>
											{fmtViInt(item.wrongCount)}
										</dd>
									</div>
									<div>
										<dt className="text-muted-foreground">Bỏ trống</dt>
										<dd className="font-medium text-muted-foreground">
											{fmtViInt(item.skippedCount)}
										</dd>
									</div>
									<div>
										<dt className="text-muted-foreground">Tổng</dt>
										<dd className="font-medium text-foreground">
											{fmtViInt(item.totalQuestions)}
										</dd>
									</div>
									<div>
										<dt className="text-muted-foreground">% đúng</dt>
										<dd className="font-medium text-foreground">
											{fmtViPct(item.accuracyRate)}%
										</dd>
									</div>
									<div>
										<dt className="text-muted-foreground">% sai*</dt>
										<dd className="font-medium text-foreground">
											{fmtViPct(item.errorRate)}%
										</dd>
									</div>
								</dl>

								<div className="flex flex-wrap gap-2">
									<button
										type="button"
										aria-expanded={isExpanded}
										aria-controls={panelId}
										data-testid={`stats-detail-mobile-expand-${item.key}`}
										onClick={() => onToggleExpand(item.key)}
										className={buttonVariants({
											variant: "secondary",
											size: "sm",
											className: "min-h-10 flex-1",
										})}
									>
										<ChevronRight
											aria-hidden="true"
											className={cn(
												"size-4 transition-transform duration-150",
												isExpanded && "rotate-90",
											)}
										/>
										Xem bài làm ({fmtViInt(item.recentAttempts.length)})
									</button>
									<Link
										to="/assignments"
										search={practiceSearch}
										data-testid={`stats-detail-mobile-practice-link-${item.key}`}
										className={buttonVariants({
											variant: "outline",
											size: "sm",
											className: "min-h-10 flex-1",
										})}
									>
										Giao bài bổ trợ
									</Link>
								</div>
							</div>

							{isExpanded && (
								<div id={panelId} className="border-border border-t">
									<AttemptsDrilldown
										item={item}
										showStudentColumn={showStudentColumn}
										returnSource={returnSource}
										scopeClassId={scopeClassId}
										testIdPrefix="stats-detail-mobile-attempts-"
										attemptLinkPrefix="stats-detail-mobile-attempt-link-"
									/>
								</div>
							)}
						</article>
					);
				})}
			</div>
		</section>
	);
}
