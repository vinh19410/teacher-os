import type { VocabProgressOverviewStudent } from "@teacher-os/api/contracts";
import { BookOpen } from "lucide-react";
import { cn } from "@/lib/cn";
import {
	ActivityBarChart,
	MasteryBar,
	MasteryLegend,
	ProgressStatusBadge,
} from "./vocab-progress-charts";
import {
	computeStudentMetrics,
	daysSinceVN,
	formatDeckSourceLabel,
	formatPct,
	formatRelativeDayVN,
	type VocabProgressRange,
} from "./vocab-progress-helpers";

export function VocabProgressStudentDetail({
	student,
	range,
	todayISO,
	classNameById,
	wide = false,
}: {
	student: VocabProgressOverviewStudent;
	range: VocabProgressRange;
	todayISO: string;
	classNameById: ReadonlyMap<string, string>;
	wide?: boolean;
}) {
	const m = computeStudentMetrics(student, range, todayISO);
	const sortedDecks = [...student.decks].sort(
		(a, b) => b.dueToday - a.dueToday,
	);
	const dueTone =
		m.due > 20 ? "text-destructive" : m.due > 10 ? "text-warn" : "";
	const accTone =
		m.acc === null
			? ""
			: m.acc < 0.6
				? "text-destructive"
				: m.acc < 0.75
					? "text-warn"
					: "";

	return (
		<div>
			{m.reasons.length > 0 && m.status !== "ok" ? (
				<div
					className={cn(
						"mb-4 flex flex-wrap items-center gap-2 rounded-lg px-4 py-3 text-foreground text-sm",
						m.status === "danger"
							? "bg-destructive-soft"
							: m.status === "warn"
								? "bg-warn-soft"
								: "bg-muted",
					)}
				>
					<ProgressStatusBadge status={m.status} />
					<span>{m.reasons.join(" · ")}</span>
				</div>
			) : null}

			<div
				className={cn(
					"grid grid-cols-1 gap-3 min-[360px]:grid-cols-2",
					wide && "lg:grid-cols-4",
				)}
			>
				<div
					data-testid="vocab-progress-stat-due"
					className="rounded-lg bg-muted px-4 py-3"
				>
					<div className="font-medium text-muted-foreground text-xs">
						Đến hạn hôm nay
					</div>
					<div
						className={cn(
							"mt-0.5 font-bold text-2xl text-foreground tabular-nums tracking-tight",
							dueTone,
						)}
					>
						{m.due}
						<small className="ml-1 font-medium text-[13px] text-muted-foreground tracking-normal">
							từ
						</small>
					</div>
				</div>

				<div
					data-testid="vocab-progress-stat-learning"
					className="rounded-lg bg-muted px-4 py-3"
				>
					<div className="font-medium text-muted-foreground text-xs">
						Đã học / được giao
					</div>
					<div className="mt-0.5 font-bold text-2xl text-foreground tabular-nums tracking-tight">
						{m.learning}
						<small className="ml-1 font-medium text-[13px] text-muted-foreground tracking-normal">
							/ {m.total}
						</small>
					</div>
				</div>

				<div
					data-testid="vocab-progress-stat-activity"
					className="rounded-lg bg-muted px-4 py-3"
				>
					<div className="font-medium text-muted-foreground text-xs">
						Tỉ lệ đúng · {range} ngày
					</div>
					<div
						className={cn(
							"mt-0.5 font-bold text-2xl text-foreground tabular-nums tracking-tight",
							accTone,
						)}
					>
						{formatPct(m.acc)}
					</div>
					<div className="text-muted-foreground text-xs tabular-nums">
						{m.sessions} lượt ôn
					</div>
				</div>

				<div
					data-testid="vocab-progress-stat-streak"
					className="rounded-lg bg-muted px-4 py-3"
				>
					<div className="font-medium text-muted-foreground text-xs">
						Chuỗi ngày học
					</div>
					<div className="mt-0.5 font-bold text-2xl text-foreground tabular-nums tracking-tight">
						{m.streak}
						<small className="ml-1 font-medium text-[13px] text-muted-foreground tracking-normal">
							ngày
						</small>
					</div>
					<div className="text-muted-foreground text-xs tabular-nums">
						Học {m.activeDays}/{range} ngày
					</div>
				</div>
			</div>

			<div className="mt-6">
				<div className="flex flex-wrap items-baseline justify-between gap-3">
					<h3 className="font-semibold text-base tracking-tight">
						Hoạt động {range} ngày
					</h3>
					<div
						aria-hidden="true"
						className="flex flex-wrap items-center gap-4 text-muted-foreground text-xs"
					>
						<span className="inline-flex items-center gap-1.5">
							<span className="size-2.5 rounded-[3px] bg-vocab-chart-total" />
							Lượt ôn
						</span>
						<span className="inline-flex items-center gap-1.5">
							<span className="size-2.5 rounded-[3px] bg-foreground" />
							Đúng
						</span>
					</div>
				</div>
				<ActivityBarChart
					series={m.act}
					title={`Hoạt động của ${student.name}`}
				/>
			</div>

			<div className="mt-6">
				<div className="flex flex-wrap items-baseline justify-between gap-2">
					<h3 className="font-semibold text-base tracking-tight">Bộ từ vựng</h3>
					<span className="text-muted-foreground text-sm">
						Ưu tiên bộ nhiều từ đến hạn
					</span>
				</div>

				{sortedDecks.length === 0 ? (
					<div
						data-testid="vocab-progress-empty"
						className="mt-3 grid grid-cols-1 justify-items-center gap-2 rounded-lg border border-border px-4 py-8 text-center"
					>
						<BookOpen
							aria-hidden="true"
							className="size-7 text-muted-foreground"
						/>
						<h4 className="mt-1 font-semibold text-base">
							Chưa có bộ từ vựng nào
						</h4>
						<p className="max-w-[46ch] text-muted-foreground text-sm">
							Học viên chưa vào lớp có bộ từ hoặc chưa nhận gợi ý. Hãy giao một
							bộ từ ở tab «Bộ từ vựng».
						</p>
					</div>
				) : (
					<>
						<div className="mt-3">
							<MasteryLegend levels={m.levels} stateNew={m.stateNew} compact />
						</div>
						<ul className="mt-3 grid grid-cols-1 gap-3">
							{sortedDecks.map((d) => {
								const strong = (d.byLevel[3] ?? 0) + (d.byLevel[4] ?? 0);
								const deckSince = daysSinceVN(d.lastActivityAt, todayISO);
								return (
									<li
										key={d.deckId}
										data-testid={`vocab-progress-deck-${d.deckId}`}
										className="min-w-0 rounded-lg border border-border p-4"
									>
										<div className="flex min-w-0 items-start justify-between gap-3">
											<div className="min-w-0 flex-1">
												<div className="break-words font-semibold text-[15px] text-foreground leading-snug">
													{d.title}
												</div>
												<div className="mt-1.5 flex flex-wrap gap-1.5">
													<span
														data-testid={`vocab-progress-deck-source-${d.deckId}`}
														className="inline-flex max-w-full items-center truncate rounded-full bg-muted px-2 py-0.5 font-medium text-[11px] text-muted-foreground"
													>
														{formatDeckSourceLabel(d, classNameById)}
													</span>
												</div>
											</div>
											<div
												data-testid={`vocab-progress-deck-due-${d.deckId}`}
												className="shrink-0 text-right"
											>
												<span
													className={cn(
														"block font-bold text-xl tabular-nums leading-tight",
														d.dueToday > 15
															? "text-warn"
															: d.dueToday === 0
																? "text-muted-foreground"
																: "text-foreground",
													)}
												>
													{d.dueToday}
												</span>
												<span className="block whitespace-nowrap text-muted-foreground text-xs">
													đến hạn hôm nay
												</span>
											</div>
										</div>

										<div className="mt-3">
											<MasteryBar
												levels={d.byLevel}
												stateNew={d.stateNew}
												total={d.total}
											/>
										</div>

										<div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground text-xs">
											<span>
												Đã học{" "}
												<b className="font-semibold text-foreground tabular-nums">
													{d.stateReview}/{d.total}
												</b>
											</span>
											<span>
												Nhớ vững{" "}
												<b className="font-semibold text-foreground tabular-nums">
													{strong}
												</b>
											</span>
											<span>
												Chưa học{" "}
												<b className="font-semibold text-foreground tabular-nums">
													{d.stateNew}
												</b>
											</span>
											<span>
												{deckSince === null ? (
													"Chưa mở bộ này"
												) : (
													<>
														Học gần nhất{" "}
														<b className="font-semibold text-foreground">
															{formatRelativeDayVN(deckSince).toLowerCase()}
														</b>
													</>
												)}
											</span>
										</div>

										<div className="sr-only">
											{d.byLevel.map((count, levelIdx) => (
												<span key={`${d.deckId}-lv-${levelIdx + 1}`}>
													Cấp {levelIdx + 1}:{" "}
													<span
														data-testid={`vocab-progress-deck-${d.deckId}-level-${levelIdx + 1}`}
													>
														{count}
													</span>{" "}
													từ{levelIdx < 4 ? ", " : ""}
												</span>
											))}
										</div>
									</li>
								);
							})}
						</ul>
					</>
				)}
			</div>
		</div>
	);
}
