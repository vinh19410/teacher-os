import type { VocabStudentProgressActivityDay } from "@teacher-os/api/contracts";
import { cn } from "@/lib/cn";
import {
	formatDayMonth,
	MASTERY_LEVELS,
	PROGRESS_STATUS_META,
	type VocabProgressStatus,
} from "./vocab-progress-helpers";

const MASTERY_BG_CLASSES = [
	"bg-vocab-mastery-new",
	"bg-vocab-mastery-1",
	"bg-vocab-mastery-2",
	"bg-vocab-mastery-3",
	"bg-vocab-mastery-4",
	"bg-vocab-mastery-5",
] as const;

const STATUS_STYLE: Record<VocabProgressStatus, { pill: string; dot: string }> =
	{
		ok: {
			pill: "bg-success-soft text-foreground",
			dot: "bg-success",
		},
		warn: {
			pill: "bg-warn-soft text-foreground",
			dot: "bg-warn",
		},
		danger: {
			pill: "bg-destructive-soft text-foreground",
			dot: "bg-destructive",
		},
		idle: {
			pill: "bg-muted text-muted-foreground",
			dot: "bg-muted-foreground",
		},
	};

export function ProgressStatusBadge({
	status,
	className,
}: {
	status: VocabProgressStatus;
	className?: string;
}) {
	const meta = PROGRESS_STATUS_META[status];
	const style = STATUS_STYLE[status];
	return (
		<span
			className={cn(
				"inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 font-medium text-xs",
				style.pill,
				className,
			)}
		>
			<span
				aria-hidden="true"
				className={cn("size-1.5 shrink-0 rounded-full", style.dot)}
			/>
			{meta.label}
		</span>
	);
}

export function MasteryBar({
	levels,
	stateNew,
	total,
	big = false,
}: {
	levels: readonly [number, number, number, number, number];
	stateNew: number;
	total: number;
	big?: boolean;
}) {
	const counts = [stateNew, ...levels];
	const ariaLabel =
		total === 0
			? "Chưa có từ nào"
			: `Chưa học ${stateNew}, ${levels
					.map((v, i) => `cấp ${i + 1}: ${v}`)
					.join(", ")} trên ${total} từ`;

	return (
		<div
			role="img"
			aria-label={ariaLabel}
			className={cn(
				"flex w-full gap-0.5 overflow-hidden rounded-full bg-vocab-mastery-new",
				big ? "h-3.5" : "h-2.5",
			)}
		>
			{total > 0
				? counts.map((value, idx) => {
						if (value <= 0) return null;
						const levelMeta = MASTERY_LEVELS[idx];
						return (
							<span
								key={levelMeta?.key ?? String(idx)}
								className={cn("block h-full", MASTERY_BG_CLASSES[idx])}
								style={{ flex: `${value} 1 0%` }}
							/>
						);
					})
				: null}
		</div>
	);
}

export function MasteryLegend({
	levels,
	stateNew,
	compact = false,
}: {
	levels: readonly [number, number, number, number, number];
	stateNew: number;
	compact?: boolean;
}) {
	if (compact) {
		return (
			<div
				aria-hidden="true"
				className="flex flex-wrap items-center gap-x-4 gap-y-2 text-muted-foreground text-xs"
			>
				{MASTERY_LEVELS.map((l, idx) => (
					<span key={l.key} className="inline-flex items-center gap-1.5">
						<span
							className={cn(
								"size-2.5 shrink-0 rounded-[3px] ring-1 ring-input/40 ring-inset",
								MASTERY_BG_CLASSES[idx],
							)}
						/>
						{l.label}
					</span>
				))}
			</div>
		);
	}

	return (
		<div className="mt-4 grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-6 min-[420px]:grid-cols-3">
			{MASTERY_LEVELS.map((l, idx) => {
				const value = idx === 0 ? stateNew : (levels[idx - 1] ?? 0);
				return (
					<div key={l.key} className="grid min-w-0 grid-cols-1 gap-0.5">
						<span className="flex items-center gap-1.5 text-muted-foreground text-xs">
							<span
								aria-hidden="true"
								className={cn(
									"size-2.5 shrink-0 rounded-[3px] ring-1 ring-input/40 ring-inset",
									MASTERY_BG_CLASSES[idx],
								)}
							/>
							{l.label}
						</span>
						<span className="font-semibold text-base text-foreground tabular-nums">
							{value.toLocaleString("vi-VN")}
						</span>
					</div>
				);
			})}
		</div>
	);
}

export function ActivitySparkline({
	activity30Days,
}: {
	activity30Days: readonly VocabStudentProgressActivityDay[];
}) {
	const last7 = activity30Days.slice(-7);
	const max = Math.max(1, ...last7.map((d) => d.sessions));
	const width = 84;
	const height = 28;
	const barWidth = 9;
	const gap = (width - barWidth * 7) / 6;
	const label = `7 ngày gần nhất: ${last7
		.map((d) => `${formatDayMonth(d.dateISO)} ${d.sessions} lượt`)
		.join(", ")}`;

	return (
		<svg
			className="block h-7 w-[84px] shrink-0"
			viewBox={`0 0 ${width} ${height}`}
			role="img"
			aria-label={label}
		>
			{last7.map((d, i) => {
				const barH =
					d.sessions > 0 ? Math.max(3, (d.sessions / max) * (height - 2)) : 2;
				const x = i * (barWidth + gap);
				const y = height - barH;
				return (
					<rect
						key={d.dateISO}
						x={x.toFixed(1)}
						y={y.toFixed(1)}
						width={barWidth}
						height={barH.toFixed(1)}
						rx="2"
						className={d.sessions > 0 ? "fill-foreground" : "fill-border"}
					/>
				);
			})}
		</svg>
	);
}

const WEEKDAYS_VN = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"] as const;

export function ActivityBarChart({
	series,
	title,
}: {
	series: readonly VocabStudentProgressActivityDay[];
	title: string;
}) {
	const n = series.length;
	const max = Math.max(4, ...series.map((d) => d.sessions));
	const niceMax = Math.ceil(max / 4) * 4;
	const ticks = [niceMax, (niceMax * 3) / 4, niceMax / 2, niceMax / 4, 0];
	const totalSessions = series.reduce((sum, d) => sum + d.sessions, 0);
	const totalCorrect = series.reduce((sum, d) => sum + d.correct, 0);
	const ariaLabel = `${title}: ${totalSessions} lượt ôn, ${totalCorrect} đúng trong ${n} ngày`;

	return (
		<div role="img" aria-label={ariaLabel} className="mt-4">
			<div className="flex items-stretch gap-2">
				<div
					aria-hidden="true"
					className="flex h-[156px] min-w-7 shrink-0 flex-col justify-between py-0.5 text-right font-mono text-[11px] text-muted-foreground tabular-nums"
				>
					{ticks.map((t) => (
						<span key={t} className="leading-none">
							{t}
						</span>
					))}
				</div>

				<div className="relative min-w-0 flex-1">
					<div
						aria-hidden="true"
						className="pointer-events-none absolute inset-0 flex flex-col justify-between"
					>
						{ticks.map((t) => (
							<div key={t} className="w-full border-border border-b" />
						))}
					</div>

					<div
						className={cn(
							"relative flex h-[156px] items-end",
							n > 10 ? "gap-px sm:gap-1" : "gap-1.5 sm:gap-2.5",
						)}
					>
						{series.map((d) => {
							const totalPct =
								d.sessions > 0 ? Math.max(3, (d.sessions / niceMax) * 100) : 0;
							const correctPct =
								d.sessions > 0
									? Math.min(100, Math.round((d.correct / d.sessions) * 100))
									: 0;
							const dayText =
								d.sessions > 0
									? `${formatDayMonth(d.dateISO)}: ${d.sessions} lượt ôn, ${d.correct} đúng`
									: `${formatDayMonth(d.dateISO)}: không học`;

							return (
								<div
									key={d.dateISO}
									title={dayText}
									className="flex h-full min-w-0 flex-1 items-end justify-center"
								>
									{d.sessions > 0 ? (
										<div
											className="relative flex w-full max-w-[28px] items-end overflow-hidden rounded-t-[3px] bg-vocab-chart-total"
											style={{ height: `${totalPct.toFixed(1)}%` }}
										>
											<div
												className="w-full rounded-t-[3px] bg-foreground"
												style={{ height: `${correctPct}%` }}
											/>
										</div>
									) : (
										<div className="h-[2px] w-full max-w-[28px] rounded-full bg-border" />
									)}
								</div>
							);
						})}
					</div>
				</div>
			</div>

			<div aria-hidden="true" className="mt-1.5 flex items-center gap-2">
				<div className="min-w-7 shrink-0" />
				<div
					className={cn(
						"flex h-4 min-w-0 flex-1",
						n > 10 ? "gap-px sm:gap-1" : "gap-1.5 sm:gap-2.5",
					)}
				>
					{series.map((d, idx) => {
						const isLast = idx === n - 1;
						const showDesktop = n > 10 ? (n - 1 - idx) % 5 === 0 : true;
						const showMobile =
							n > 10 ? (n - 1 - idx) % 10 === 0 : (n - 1 - idx) % 2 === 0;
						if (!showDesktop && !showMobile) {
							return (
								<div key={d.dateISO} className="relative min-w-0 flex-1" />
							);
						}
						const dt = new Date(`${d.dateISO}T00:00:00Z`);
						const weekday = WEEKDAYS_VN[dt.getUTCDay()] ?? "";
						const shortDate = formatDayMonth(d.dateISO);
						const label = isLast ? "Hôm nay" : shortDate;
						const fullLabel = isLast
							? "Hôm nay"
							: n <= 10
								? `${weekday} ${shortDate}`
								: shortDate;
						const visibilityCls = showMobile ? "block" : "hidden sm:block";
						const anchorCls = isLast
							? n > 10
								? "right-0"
								: "right-0 sm:right-auto sm:left-1/2 sm:-translate-x-1/2"
							: idx === 0 && n <= 10
								? "left-0 sm:left-1/2 sm:-translate-x-1/2"
								: "left-1/2 -translate-x-1/2";

						return (
							<div
								key={d.dateISO}
								className="relative min-w-0 flex-1 text-[10px] leading-tight sm:text-[11px]"
							>
								<span
									className={cn(
										"absolute top-0 whitespace-nowrap",
										visibilityCls,
										anchorCls,
										isLast
											? "font-semibold text-foreground"
											: "text-muted-foreground",
									)}
								>
									<span className="sm:hidden">{label}</span>
									<span className="hidden sm:inline">{fullLabel}</span>
								</span>
							</div>
						);
					})}
				</div>
			</div>
		</div>
	);
}
