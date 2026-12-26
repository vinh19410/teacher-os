import { Link } from "@tanstack/react-router";
import type {
	QuestionTypeAtRiskStudent,
	QuestionTypeInsights,
	QuestionTypeStatsSkillFilter,
} from "@teacher-os/api/question-type-stats-contracts";
import { AlertTriangle, CheckCircle2, Info, Sparkles } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/cn";
import { initials } from "@/lib/mock-data";
import {
	ATTENTION_SEVERITY_BADGE_CLASSES,
	ATTENTION_SEVERITY_DOT_CLASSES,
	ATTENTION_SEVERITY_LABELS,
	buildPracticeSearchLink,
	ERROR_PATTERN_SHORT_LABELS,
	fmtViInt,
	fmtViPct,
	PRIORITY_BADGE_CLASSES,
	PRIORITY_DOT_CLASSES,
	PRIORITY_LABELS,
	type QuestionTypeStatsFilterState,
} from "./question-type-stats-search";

export interface StatsInsightsPanelProps {
	insights: QuestionTypeInsights;
	activeSkill: QuestionTypeStatsSkillFilter;
	className?: string;
}

export function StatsInsightsPanel({
	insights,
	activeSkill,
	className,
}: StatsInsightsPanelProps) {
	return (
		<section
			data-testid="stats-insights-panel"
			aria-labelledby="stats-insights-heading"
			className={cn("min-w-0", className)}
		>
			<Card className="h-full space-y-4 p-4 sm:p-5">
				<div className="space-y-1">
					<h2
						id="stats-insights-heading"
						className="flex items-center gap-2 font-semibold text-base text-foreground tracking-tight"
					>
						<Sparkles
							aria-hidden="true"
							className="size-4 shrink-0 text-muted-foreground"
						/>
						Nhận định nhanh &amp; Gợi ý giải pháp sớm
					</h2>
					<p className="text-muted-foreground text-sm">{insights.headline}</p>
				</div>

				{insights.status === "all_stable" && (
					<div className="flex items-start gap-2.5 rounded-lg border border-success/40 bg-success-soft px-3.5 py-3 text-foreground text-sm">
						<CheckCircle2
							aria-hidden="true"
							className="mt-0.5 size-4 shrink-0 text-success"
						/>
						<p>
							Chưa có dạng bài nào vượt ngưỡng cảnh báo. Giáo viên có thể nâng
							dần độ khó bài luyện hoặc duy trì nhịp ôn hiện tại.
						</p>
					</div>
				)}

				{insights.status === "insufficient_data" && (
					<div className="flex items-start gap-2.5 rounded-lg border border-warn/50 bg-warn-soft px-3.5 py-3 text-foreground text-sm">
						<Info
							aria-hidden="true"
							className="mt-0.5 size-4 shrink-0 text-warn"
						/>
						<p>
							Hãy giao thêm bài tự chấm để mỗi dạng đạt tối thiểu 5 câu trước
							khi chốt kế hoạch ôn tập trọng tâm.
						</p>
					</div>
				)}

				{insights.status === "action_needed" &&
					insights.recommendations.length > 0 && (
						<ul className="space-y-3">
							{insights.recommendations.map((rec) => {
								const practiceSearch = buildPracticeSearchLink(
									rec,
									activeSkill,
								);
								return (
									<li
										key={rec.key}
										data-testid="stats-insight-item"
										className="space-y-2.5 rounded-lg border border-border bg-muted/30 p-3.5"
									>
										<div className="flex flex-wrap items-start justify-between gap-2">
											<div className="min-w-0 space-y-1">
												<div className="flex flex-wrap items-center gap-2">
													<span className="font-semibold text-foreground text-sm">
														{rec.label}
													</span>
													{activeSkill === "all" && (
														<span className="rounded bg-muted px-1.5 py-0.5 text-muted-foreground text-xs">
															{rec.skillLabel}
														</span>
													)}
												</div>
												<p className="text-muted-foreground text-xs tabular-nums">
													Sai {fmtViInt(rec.wrongCount)} · Bỏ trống{" "}
													{fmtViInt(rec.skippedCount)} / Tổng{" "}
													{fmtViInt(rec.totalQuestions)} câu (
													{fmtViPct(rec.errorRate)}% chưa đúng)
												</p>
											</div>
											<div className="flex shrink-0 flex-wrap items-center gap-1.5">
												<span
													className={cn(
														"inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-medium text-xs",
														PRIORITY_BADGE_CLASSES[rec.priority],
													)}
												>
													<span
														aria-hidden="true"
														className={cn(
															"size-1.5 rounded-full",
															PRIORITY_DOT_CLASSES[rec.priority],
														)}
													/>
													{PRIORITY_LABELS[rec.priority]}
												</span>
												<span className="inline-flex items-center rounded-full border border-border bg-background px-2 py-0.5 text-foreground text-xs">
													{rec.diagnosisLabel}
												</span>
											</div>
										</div>
										<p className="text-foreground text-sm leading-relaxed">
											{rec.actionHint}
										</p>
										<div>
											<Link
												to="/assignments"
												search={practiceSearch}
												className={buttonVariants({
													variant: "outline",
													size: "sm",
												})}
											>
												Giao bài bổ trợ
											</Link>
										</div>
									</li>
								);
							})}
						</ul>
					)}
			</Card>
		</section>
	);
}

export interface StatsAttentionStudentsProps {
	scopeKind: "class" | "org";
	students: readonly QuestionTypeAtRiskStudent[];
	totalCount: number;
	filters: QuestionTypeStatsFilterState;
	onFilterStudent?: (studentId: string) => void;
	className?: string;
}

export function StatsAttentionStudents({
	scopeKind,
	students,
	totalCount,
	filters,
	onFilterStudent,
	className,
}: StatsAttentionStudentsProps) {
	const preservedStudentSearch: {
		tab: "stats";
		period?: QuestionTypeStatsFilterState["period"];
		skill?: QuestionTypeStatsFilterState["skill"];
		mode?: QuestionTypeStatsFilterState["mode"];
	} = {
		tab: "stats",
		...(filters.period !== "30d" ? { period: filters.period } : {}),
		...(filters.skill !== "all" ? { skill: filters.skill } : {}),
		...(filters.mode !== "all" ? { mode: filters.mode } : {}),
	};

	return (
		<section
			data-testid="stats-students-attention"
			aria-labelledby="stats-attention-heading"
			className={cn("min-w-0", className)}
		>
			<Card className="h-full space-y-4 p-4 sm:p-5">
				<div className="flex items-center justify-between gap-2">
					<h2
						id="stats-attention-heading"
						className="flex items-center gap-2 font-semibold text-base text-foreground tracking-tight"
					>
						<AlertTriangle
							aria-hidden="true"
							className="size-4 shrink-0 text-muted-foreground"
						/>
						Học viên cần hỗ trợ sớm
					</h2>
					<span
						aria-hidden="true"
						className="rounded-full bg-muted px-2 py-0.5 font-medium text-muted-foreground text-xs tabular-nums"
					>
						{fmtViInt(totalCount)}
					</span>
				</div>

				{students.length === 0 ? (
					<div className="flex items-start gap-2.5 rounded-lg border border-success/40 bg-success-soft px-3.5 py-3 text-foreground text-sm">
						<CheckCircle2
							aria-hidden="true"
							className="mt-0.5 size-4 shrink-0 text-success"
						/>
						<p>Chưa có học viên nào cần cảnh báo sớm trong phạm vi đã chọn.</p>
					</div>
				) : (
					<ul className="space-y-2.5">
						{students.map((st) => {
							const causeTag = st.weakestType
								? ERROR_PATTERN_SHORT_LABELS[st.weakestType.errorPattern]
								: null;
							const classLabel =
								scopeKind === "org"
									? st.classNames.length > 0
										? st.classNames.join(", ")
										: "Chưa xếp lớp"
									: null;
							return (
								<li
									key={st.studentId}
									data-testid={`stats-attention-student-${st.studentId}`}
									className="space-y-2 rounded-lg border border-border bg-muted/20 p-3"
								>
									<div className="flex min-w-0 items-start gap-2.5">
										<span aria-hidden="true" className="shrink-0">
											<Avatar text={initials(st.studentName)} size="sm" />
										</span>
										<div className="min-w-0 flex-1 space-y-0.5">
											<div className="flex flex-wrap items-center gap-2">
												<span className="truncate font-medium text-foreground text-sm">
													{st.studentName}
												</span>
												<span
													className={cn(
														"inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 font-medium text-[11px]",
														ATTENTION_SEVERITY_BADGE_CLASSES[st.severity],
													)}
												>
													<span
														aria-hidden="true"
														className={cn(
															"size-1.5 rounded-full",
															ATTENTION_SEVERITY_DOT_CLASSES[st.severity],
														)}
													/>
													{ATTENTION_SEVERITY_LABELS[st.severity]}
												</span>
											</div>
											{classLabel && (
												<p className="truncate text-muted-foreground text-xs">
													{classLabel}
												</p>
											)}
											<p className="text-muted-foreground text-xs tabular-nums">
												{st.weakestType ? (
													<>
														{st.weakestType.label}
														{causeTag ? ` · ${causeTag}` : ""} ·{" "}
													</>
												) : null}
												{fmtViInt(st.correctCount)}/
												{fmtViInt(st.totalQuestions)} (
												{fmtViPct(st.accuracyRate)}% đúng)
											</p>
										</div>
									</div>
									<div className="flex flex-wrap items-center gap-2 pl-10">
										{scopeKind === "class" && onFilterStudent && (
											<Button
												type="button"
												variant="outline"
												size="sm"
												data-testid={`stats-attention-filter-${st.studentId}`}
												onClick={() => onFilterStudent(st.studentId)}
											>
												Lọc tại đây
											</Button>
										)}
										<Link
											to="/students/$studentId"
											params={{ studentId: st.studentId }}
											search={preservedStudentSearch}
											data-testid={`stats-attention-link-${st.studentId}`}
											className={buttonVariants({
												variant: "outline",
												size: "sm",
											})}
										>
											Xem chi tiết
										</Link>
									</div>
								</li>
							);
						})}
					</ul>
				)}

				{totalCount > students.length && (
					<p className="text-muted-foreground text-xs">
						Hiển thị {fmtViInt(students.length)} / {fmtViInt(totalCount)} học
						viên ưu tiên cao nhất.
					</p>
				)}
			</Card>
		</section>
	);
}
