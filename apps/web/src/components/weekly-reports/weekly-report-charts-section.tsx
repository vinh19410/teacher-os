import { Link } from "@tanstack/react-router";
import type {
	WeeklyReportStudentItem,
	WeeklyReportSummary,
	WeeklyReportWindowDto,
} from "@teacher-os/api/weekly-student-report-contracts";
import { ArrowRight } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
	Bar,
	BarChart,
	CartesianGrid,
	LabelList,
	Pie,
	PieChart,
	Rectangle,
	ResponsiveContainer,
	Tooltip,
	XAxis,
	YAxis,
} from "recharts";
import {
	fmtViInt,
	fmtViPct,
} from "@/components/analytics/question-type-stats-search";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/cn";
import {
	buildOrgWeakTypesChartData,
	buildStatusDistributionData,
	buildStudentProgressChartData,
	buildWeeklyMetricsComparisonData,
	WEEKLY_STUDENT_PROGRESS_DEFAULT_LIMIT,
	type WeeklyMetricBarDatum,
	type WeeklyStatusSegment,
	type WeeklyStudentProgressDatum,
	type WeeklyStudentProgressMetric,
	type WeeklyWeakTypeChartDatum,
} from "./weekly-report-charts-data";
import { formatPartialWeekCutoff } from "./weekly-report-search";

export interface WeeklyReportChartsSectionProps {
	summary: Partial<WeeklyReportSummary>;
	students: readonly WeeklyReportStudentItem[];
	window: WeeklyReportWindowDto;
}

interface ChartLayout {
	metricsYAxisWidth: number;
	metricsMarginRight: number;
	weakYAxisWidth: number;
	weakMarginRight: number;
	studentYAxisWidth: number;
	studentMarginRight: number;
	barSize: number;
	compact: boolean;
	useShortMetricLabel: boolean;
	weakMaxChars: number;
	studentMaxChars: number;
}

function layoutForWidth(width: number): ChartLayout {
	if (width < 360) {
		return {
			metricsYAxisWidth: 96,
			metricsMarginRight: 94,
			weakYAxisWidth: 100,
			weakMarginRight: 54,
			studentYAxisWidth: 100,
			studentMarginRight: 94,
			barSize: 16,
			compact: true,
			useShortMetricLabel: true,
			weakMaxChars: 12,
			studentMaxChars: 12,
		};
	}
	if (width < 640) {
		return {
			metricsYAxisWidth: 110,
			metricsMarginRight: 94,
			weakYAxisWidth: 118,
			weakMarginRight: 58,
			studentYAxisWidth: 118,
			studentMarginRight: 94,
			barSize: 18,
			compact: true,
			useShortMetricLabel: true,
			weakMaxChars: 15,
			studentMaxChars: 15,
		};
	}
	if (width < 1024) {
		return {
			metricsYAxisWidth: 112,
			metricsMarginRight: 94,
			weakYAxisWidth: 180,
			weakMarginRight: 84,
			studentYAxisWidth: 164,
			studentMarginRight: 96,
			barSize: 20,
			compact: false,
			useShortMetricLabel: true,
			weakMaxChars: 24,
			studentMaxChars: 22,
		};
	}
	return {
		metricsYAxisWidth: 132,
		metricsMarginRight: 98,
		weakYAxisWidth: 164,
		weakMarginRight: 84,
		studentYAxisWidth: 152,
		studentMarginRight: 98,
		barSize: 20,
		compact: false,
		useShortMetricLabel: false,
		weakMaxChars: 22,
		studentMaxChars: 20,
	};
}

function useChartLayout(): ChartLayout {
	const [width, setWidth] = useState<number>(() =>
		typeof window === "undefined" ? 1280 : window.innerWidth,
	);

	useEffect(() => {
		if (typeof window === "undefined") return;
		const onResize = () => setWidth(window.innerWidth);
		onResize();
		window.addEventListener("resize", onResize);
		return () => window.removeEventListener("resize", onResize);
	}, []);

	return useMemo(() => layoutForWidth(width), [width]);
}

function truncateLabel(label: string, maxChars: number): string {
	if (label.length <= maxChars) return label;
	return `${label.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

interface RateShapeProps {
	x?: number;
	y?: number;
	width?: number;
	height?: number;
	payload?: { rate: number | null; fill: string; isZeroActual: boolean };
}

function renderRateTrackBackground(props: RateShapeProps) {
	const x = Number(props.x ?? 0);
	const y = Number(props.y ?? 0);
	const width = Number(props.width ?? 0);
	const height = Number(props.height ?? 0);
	if (
		!Number.isFinite(x) ||
		!Number.isFinite(y) ||
		!Number.isFinite(width) ||
		!Number.isFinite(height) ||
		width <= 0 ||
		height <= 0
	) {
		return <g />;
	}
	if (props.payload?.rate === null) {
		return (
			<Rectangle
				x={x}
				y={y}
				width={width}
				height={height}
				fill="none"
				stroke="var(--border)"
				strokeDasharray="3 3"
				radius={[4, 4, 4, 4]}
			/>
		);
	}
	return (
		<Rectangle
			x={x}
			y={y}
			width={width}
			height={height}
			fill="var(--muted)"
			radius={[4, 4, 4, 4]}
		/>
	);
}

function renderRateBarShape(props: RateShapeProps) {
	const payload = props.payload;
	if (!payload || payload.rate === null) {
		return <g />;
	}
	const x = Number(props.x ?? 0);
	const y = Number(props.y ?? 0);
	const rawWidth = Number(props.width ?? 0);
	const height = Number(props.height ?? 0);
	if (
		!Number.isFinite(x) ||
		!Number.isFinite(y) ||
		!Number.isFinite(rawWidth) ||
		!Number.isFinite(height) ||
		height <= 0
	) {
		return <g />;
	}
	if (payload.isZeroActual) {
		return (
			<Rectangle
				x={x}
				y={y}
				width={3}
				height={height}
				fill={payload.fill}
				radius={[2, 2, 2, 2]}
			/>
		);
	}
	if (rawWidth <= 0) return <g />;
	return (
		<Rectangle
			x={x}
			y={y}
			width={Math.max(3, rawWidth)}
			height={height}
			fill={payload.fill}
			radius={[4, 4, 4, 4]}
		/>
	);
}

interface LabelRenderProps {
	x?: string | number;
	y?: string | number;
	width?: string | number;
	height?: string | number;
	value?: string | number | boolean | null;
	index?: number;
	viewBox?: object;
	parentViewBox?: object;
}

function readBoxCoord(
	box: object | undefined,
	key: "x" | "y" | "width" | "height",
): number | undefined {
	if (!box || !(key in box)) return undefined;
	const val = (box as Record<string, unknown>)[key];
	return typeof val === "number" && Number.isFinite(val) ? val : undefined;
}

function createRightAlignedTrackLabel(
	rows: ReadonlyArray<{ rate: number | null }>,
	marginRight: number,
) {
	return function RightAlignedTrackLabel(props: LabelRenderProps) {
		const viewX = readBoxCoord(props.viewBox, "x") ?? Number(props.x ?? 0);
		const viewY = readBoxCoord(props.viewBox, "y") ?? Number(props.y ?? 0);
		const viewW =
			readBoxCoord(props.viewBox, "width") ?? Number(props.width ?? 0);
		const viewH =
			readBoxCoord(props.viewBox, "height") ?? Number(props.height ?? 0);
		const parentX = readBoxCoord(props.parentViewBox, "x");
		const parentW = readBoxCoord(props.parentViewBox, "width");
		if (
			!Number.isFinite(viewY) ||
			!Number.isFinite(viewH) ||
			!Number.isFinite(viewX)
		) {
			return null;
		}
		// Recharts v3 passes full SVG dimensions as parentViewBox; subtract right margin
		// so labels sit flush at the end of the 0–100% plot track instead of overflowing the SVG.
		const textX =
			parentX !== undefined && parentW !== undefined && parentW > marginRight
				? parentX + parentW - marginRight + 8
				: viewX + viewW + 8;
		const row = typeof props.index === "number" ? rows[props.index] : undefined;
		const isEmpty = row?.rate === null;
		return (
			<text
				x={textX}
				y={viewY + viewH / 2}
				dy={4}
				fill={isEmpty ? "var(--muted-foreground)" : "var(--foreground)"}
				fontSize={11}
				style={{ fontVariantNumeric: "tabular-nums" }}
			>
				{String(props.value ?? "")}
			</text>
		);
	};
}

function createWeakEndLabelContent(marginRight: number) {
	return function WeakEndLabelContent(props: LabelRenderProps) {
		const viewX = readBoxCoord(props.viewBox, "x") ?? Number(props.x ?? 0);
		const viewY = readBoxCoord(props.viewBox, "y") ?? Number(props.y ?? 0);
		const viewW =
			readBoxCoord(props.viewBox, "width") ?? Number(props.width ?? 0);
		const viewH =
			readBoxCoord(props.viewBox, "height") ?? Number(props.height ?? 0);
		const parentX = readBoxCoord(props.parentViewBox, "x");
		const parentW = readBoxCoord(props.parentViewBox, "width");
		if (!Number.isFinite(viewY) || !Number.isFinite(viewH)) {
			return null;
		}
		const textX =
			parentX !== undefined && parentW !== undefined && parentW > marginRight
				? parentX + parentW - marginRight + 8
				: viewX + viewW + 8;
		return (
			<text
				x={textX}
				y={viewY + viewH / 2}
				dy={4}
				fill="var(--foreground)"
				fontSize={11}
				style={{ fontVariantNumeric: "tabular-nums" }}
			>
				{String(props.value ?? "")}
			</text>
		);
	};
}

type WeakSegmentKey = "wrong" | "skipped" | "correct";

interface WeakSegmentShapeProps {
	x?: number;
	y?: number;
	width?: number;
	height?: number;
	fill?: string;
	stroke?: string;
	strokeWidth?: string | number;
	payload?: WeeklyWeakTypeChartDatum;
}

function createWeakSegmentShape(segment: WeakSegmentKey) {
	return function WeakSegmentShape(props: WeakSegmentShapeProps) {
		const width = Number(props.width ?? 0);
		const height = Number(props.height ?? 0);
		if (
			!Number.isFinite(width) ||
			!Number.isFinite(height) ||
			width <= 0 ||
			height <= 0
		) {
			return <g />;
		}
		const isRightmost = props.payload?.rightmostSegment === segment;
		return (
			<Rectangle
				x={props.x}
				y={props.y}
				width={width}
				height={height}
				fill={props.fill}
				stroke={props.stroke}
				strokeWidth={props.strokeWidth}
				radius={isRightmost ? [0, 4, 4, 0] : [0, 0, 0, 0]}
			/>
		);
	};
}

const wrongBarShape = createWeakSegmentShape("wrong");
const skippedBarShape = createWeakSegmentShape("skipped");
const correctBarShape = createWeakSegmentShape("correct");

function StatusTooltip({
	active,
	payload,
	total,
}: {
	active?: boolean;
	payload?: Array<{ payload: WeeklyStatusSegment }>;
	total: number;
}) {
	const segment = payload?.[0]?.payload;
	if (!active || !segment) return null;
	return (
		<div className="max-w-[240px] rounded-md border border-border bg-card px-3 py-2 text-card-foreground text-xs shadow-md">
			<p className="inline-flex items-center gap-1.5 font-semibold text-foreground">
				<span
					aria-hidden="true"
					className={cn("inline-block size-2 rounded-[2px]", segment.dotClass)}
				/>
				{segment.label}
			</p>
			<p className="mt-1 font-mono text-foreground tabular-nums">
				{fmtViInt(segment.count)} / {fmtViInt(total)} học viên ({segment.pct}%)
			</p>
			<p className="mt-1 text-[11px] text-muted-foreground">
				{segment.description}
			</p>
		</div>
	);
}

function WeeklyMetricsTooltip({
	active,
	payload,
}: {
	active?: boolean;
	payload?: Array<{ payload: WeeklyMetricBarDatum }>;
}) {
	const datum = payload?.[0]?.payload;
	if (!active || !datum) return null;
	return (
		<div className="max-w-[250px] rounded-md border border-border bg-card px-3 py-2 text-card-foreground text-xs shadow-md">
			<p className="font-semibold text-foreground">{datum.label}</p>
			<p className="mt-1 font-mono text-foreground tabular-nums">
				{datum.displayValue}
			</p>
			<p className="mt-0.5 text-muted-foreground tabular-nums">
				{datum.detail}
			</p>
		</div>
	);
}

function WeakTypeTooltip({
	active,
	payload,
}: {
	active?: boolean;
	payload?: Array<{ payload: WeeklyWeakTypeChartDatum }>;
}) {
	const datum = payload?.[0]?.payload;
	if (!active || !datum) return null;
	return (
		<div className="max-w-[270px] rounded-md border border-border bg-card px-3 py-2.5 text-card-foreground text-xs shadow-md">
			<p className="font-semibold text-foreground">{datum.label}</p>
			<p className="mt-0.5 text-muted-foreground">
				{datum.skillLabel}
				{!datum.isReliable ? " · Ít dữ liệu (< 5 câu)" : ""}
			</p>
			<div className="my-2 border-border border-t" />
			<div className="space-y-1">
				<div className="flex items-center justify-between gap-4">
					<span className="inline-flex items-center gap-1.5 text-foreground">
						<span
							aria-hidden="true"
							className="inline-block size-2 rounded-[2px] bg-destructive"
						/>
						Sai
					</span>
					<span className="font-mono tabular-nums">
						{fmtViInt(datum.wrongCount)} câu · {fmtViPct(datum.wrongPctDisplay)}
						%
					</span>
				</div>
				<div className="flex items-center justify-between gap-4">
					<span className="inline-flex items-center gap-1.5 text-foreground">
						<span
							aria-hidden="true"
							className="inline-block size-2 rounded-[2px] bg-warn"
						/>
						Bỏ trống
					</span>
					<span className="font-mono tabular-nums">
						{fmtViInt(datum.skippedCount)} câu ·{" "}
						{fmtViPct(datum.skippedPctDisplay)}%
					</span>
				</div>
				<div className="flex items-center justify-between gap-4">
					<span className="inline-flex items-center gap-1.5 text-foreground">
						<span
							aria-hidden="true"
							className="inline-block size-2 rounded-[2px] bg-success"
						/>
						Đúng
					</span>
					<span className="font-mono tabular-nums">
						{fmtViInt(datum.correctCount)} câu ·{" "}
						{fmtViPct(datum.correctPctDisplay)}%
					</span>
				</div>
			</div>
			<div className="my-2 border-border border-t" />
			<div className="space-y-0.5 text-muted-foreground tabular-nums">
				<p>
					Tổng:{" "}
					<span className="text-foreground">
						{fmtViInt(datum.totalQuestions)} câu
					</span>{" "}
					· Chưa đúng:{" "}
					<span className="text-foreground">
						{fmtViInt(datum.incorrectCount)} câu
					</span>
				</p>
				<p>
					Tỉ lệ đúng:{" "}
					<span className="text-foreground">
						{fmtViPct(datum.accuracyRate)}%
					</span>{" "}
					· Tỉ lệ sai*:{" "}
					<span className="text-foreground">{fmtViPct(datum.errorRate)}%</span>
				</p>
				<p className="pt-1 text-[11px]">* Gồm cả câu sai và bỏ trống</p>
			</div>
		</div>
	);
}

function StudentProgressTooltip({
	active,
	payload,
	metricName,
}: {
	active?: boolean;
	payload?: Array<{ payload: WeeklyStudentProgressDatum }>;
	metricName: string;
}) {
	const datum = payload?.[0]?.payload;
	if (!active || !datum) return null;
	return (
		<div className="max-w-[260px] rounded-md border border-border bg-card px-3 py-2 text-card-foreground text-xs shadow-md">
			<p className="font-semibold text-foreground">{datum.studentName}</p>
			<p className="mt-0.5 text-muted-foreground">
				{datum.groupLabel}
				{datum.classNames.length > 0 ? ` · ${datum.classNames.join(", ")}` : ""}
			</p>
			<div className="my-1.5 border-border border-t" />
			<p className="text-foreground tabular-nums">
				<span className="text-muted-foreground">{metricName}: </span>
				<span className="font-mono font-semibold">{datum.displayValue}</span>
			</p>
			<p className="mt-0.5 text-muted-foreground tabular-nums">
				{datum.detail}
			</p>
			{datum.contextNote && (
				<p className="mt-1 text-[11px] text-destructive tabular-nums">
					{datum.contextNote}
				</p>
			)}
		</div>
	);
}

function MetricsYAxisTick({
	x,
	y,
	payload,
	byKey,
	useShortLabel,
}: {
	x?: number;
	y?: number;
	payload?: { value?: string };
	byKey: ReadonlyMap<string, WeeklyMetricBarDatum>;
	useShortLabel: boolean;
}) {
	const datum = payload?.value ? byKey.get(payload.value) : undefined;
	if (!datum) return null;
	return (
		<g transform={`translate(${(x ?? 0) - 8},${y ?? 0})`}>
			<title>{datum.label}</title>
			<text
				x={0}
				y={4}
				textAnchor="end"
				fill="var(--foreground)"
				fontSize={12}
				fontWeight={500}
			>
				{useShortLabel ? datum.shortLabel : datum.label}
			</text>
		</g>
	);
}

function WeakTypesYAxisTick({
	x,
	y,
	payload,
	byKey,
	maxChars,
}: {
	x?: number;
	y?: number;
	payload?: { value?: string };
	byKey: ReadonlyMap<string, WeeklyWeakTypeChartDatum>;
	maxChars: number;
}) {
	const datum = payload?.value ? byKey.get(payload.value) : undefined;
	if (!datum) return null;
	return (
		<g transform={`translate(${(x ?? 0) - 8},${y ?? 0})`}>
			<title>{`${datum.label} (${datum.skillLabel})`}</title>
			<text
				x={0}
				y={-4}
				textAnchor="end"
				fill="var(--foreground)"
				fontSize={12}
				fontWeight={500}
			>
				{truncateLabel(datum.label, maxChars)}
			</text>
			<text
				x={0}
				y={12}
				textAnchor="end"
				fill="var(--muted-foreground)"
				fontSize={11}
			>
				{datum.skillLabel}
			</text>
		</g>
	);
}

function StudentProgressYAxisTick({
	x,
	y,
	payload,
	byId,
	maxChars,
}: {
	x?: number;
	y?: number;
	payload?: { value?: string };
	byId: ReadonlyMap<string, WeeklyStudentProgressDatum>;
	maxChars: number;
}) {
	const datum = payload?.value ? byId.get(payload.value) : undefined;
	if (!datum) return null;
	const isAttention = datum.group === "attention";
	const dotColor =
		datum.attentionSeverity === "urgent" ? "var(--destructive)" : "var(--warn)";
	const classSuffix =
		datum.classNames.length > 0 ? ` — ${datum.classNames.join(", ")}` : "";
	const titleText = `${isAttention ? "(!) " : ""}${datum.studentName}${classSuffix} (${datum.groupLabel})`;
	return (
		<g transform={`translate(${(x ?? 0) - 8},${y ?? 0})`}>
			<title>{titleText}</title>
			<text
				x={0}
				y={4}
				textAnchor="end"
				fill="var(--foreground)"
				fontSize={12}
				fontWeight={isAttention ? 600 : 400}
			>
				{isAttention && <tspan fill={dotColor}>● </tspan>}
				{truncateLabel(
					datum.studentName,
					isAttention ? maxChars - 2 : maxChars,
				)}
			</text>
		</g>
	);
}

const PROGRESS_METRIC_BUTTONS: ReadonlyArray<{
	id: WeeklyStudentProgressMetric;
	label: string;
	shortLabel: string;
	testId: string;
}> = [
	{
		id: "completion",
		label: "Hoàn thành BT (%)",
		shortLabel: "BT (%)",
		testId: "weekly-report-chart-student-progress-metric-completion",
	},
	{
		id: "attendance",
		label: "Chuyên cần (%)",
		shortLabel: "Chuyên cần",
		testId: "weekly-report-chart-student-progress-metric-attendance",
	},
	{
		id: "quiz",
		label: "Độ chính xác Quiz (%)",
		shortLabel: "Quiz",
		testId: "weekly-report-chart-student-progress-metric-quiz",
	},
];

export function WeeklyReportChartsSection({
	summary,
	students,
	window: reportWindow,
}: WeeklyReportChartsSectionProps) {
	const layout = useChartLayout();
	const [progressMetric, setProgressMetric] =
		useState<WeeklyStudentProgressMetric>("completion");
	const [showAllStudents, setShowAllStudents] = useState(false);

	const statusData = useMemo(
		() => buildStatusDistributionData(summary),
		[summary],
	);
	const metricsData = useMemo(
		() => buildWeeklyMetricsComparisonData(summary),
		[summary],
	);
	const weakTypesData = useMemo(
		() => buildOrgWeakTypesChartData(summary, layout.compact),
		[summary, layout.compact],
	);
	const progressResult = useMemo(
		() => buildStudentProgressChartData(students, progressMetric),
		[students, progressMetric],
	);

	const metricsByKey = useMemo(() => {
		const map = new Map<string, WeeklyMetricBarDatum>();
		for (const row of metricsData) map.set(row.key, row);
		return map;
	}, [metricsData]);

	const weakByKey = useMemo(() => {
		const map = new Map<string, WeeklyWeakTypeChartDatum>();
		for (const row of weakTypesData) map.set(row.key, row);
		return map;
	}, [weakTypesData]);

	const hasStudentOverflow =
		progressResult.totalCount > WEEKLY_STUDENT_PROGRESS_DEFAULT_LIMIT;
	const visibleStudents = useMemo(
		() =>
			showAllStudents || !hasStudentOverflow
				? progressResult.items
				: progressResult.items.slice(0, WEEKLY_STUDENT_PROGRESS_DEFAULT_LIMIT),
		[progressResult.items, showAllStudents, hasStudentOverflow],
	);

	const studentsById = useMemo(() => {
		const map = new Map<string, WeeklyStudentProgressDatum>();
		for (const row of visibleStudents) map.set(row.studentId, row);
		return map;
	}, [visibleStudents]);

	const renderMetricsEndLabel = useMemo(
		() => createRightAlignedTrackLabel(metricsData, layout.metricsMarginRight),
		[metricsData, layout.metricsMarginRight],
	);
	const renderWeakEndLabel = useMemo(
		() => createWeakEndLabelContent(layout.weakMarginRight),
		[layout.weakMarginRight],
	);
	const renderStudentEndLabel = useMemo(
		() =>
			createRightAlignedTrackLabel(visibleStudents, layout.studentMarginRight),
		[visibleStudents, layout.studentMarginRight],
	);

	if (statusData.total <= 0) {
		return null;
	}

	const totalQuizQuestions =
		typeof summary.totalQuizQuestions === "number" &&
		Number.isFinite(summary.totalQuizQuestions) &&
		summary.totalQuizQuestions > 0
			? Math.round(summary.totalQuizQuestions)
			: 0;

	const hasLowSampleWeakType = weakTypesData.some((item) => !item.isReliable);
	const weakChartHeight = Math.max(160, weakTypesData.length * 46 + 44);
	const studentChartHeight = Math.max(180, visibleStudents.length * 36 + 38);

	const statusAriaLabel = statusData.allInactive
		? `Biểu đồ vòng phân bố ${fmtViInt(statusData.total)} học viên: 100% học viên chưa có hoạt động trong tuần này.`
		: `Biểu đồ vòng phân bố ${fmtViInt(statusData.total)} học viên: ${statusData.segments
				.map((s) => `${s.label} ${fmtViInt(s.count)} (${s.pct}%)`)
				.join(", ")}.`;

	const metricsAriaLabel = `Biểu đồ thanh ngang tỷ lệ thực hiện tuần: ${metricsData
		.map((m) => `${m.label} ${m.displayValue}`)
		.join(", ")}.`;

	const topWeak = weakTypesData[0];
	const weakAriaLabel = topWeak
		? `Biểu đồ thanh ngang xếp chồng top ${weakTypesData.length} dạng bài hay sai trong tuần. Cao nhất là ${topWeak.label} (${topWeak.skillLabel}) với ${fmtViInt(topWeak.incorrectCount)} trên ${fmtViInt(topWeak.totalQuestions)} câu chưa đúng (${fmtViPct(topWeak.errorRate)}% sai).`
		: "Biểu đồ top dạng bài hay sai trong tuần.";

	const studentAriaLabel = `Biểu đồ thanh ngang so sánh ${progressResult.metricNamePlain.toLowerCase()} của ${visibleStudents.length} trên ${progressResult.totalCount} học viên, ưu tiên nhóm cần chú ý lên đầu.`;

	const subtitleCutoff = reportWindow.isPartialWeek
		? ` · Số liệu ${formatPartialWeekCutoff(reportWindow.periodEndAt).replace(/^Tạm tính/, "tạm tính")}.`
		: "";

	return (
		<section
			data-testid="weekly-report-charts-section"
			aria-labelledby="weekly-report-charts-heading"
			className="min-w-0 space-y-4"
		>
			<div className="space-y-1">
				<h3
					id="weekly-report-charts-heading"
					className="font-semibold text-base text-foreground tracking-tight"
				>
					Biểu đồ tổng quan tuần
				</h3>
				<p className="text-muted-foreground text-xs">
					Phản ánh dữ liệu toàn bộ {fmtViInt(statusData.total)} học viên đang
					học trong tuần (đồng bộ với email gửi đi — không thay đổi theo bộ lọc
					danh sách bên dưới).{subtitleCutoff}
				</p>
			</div>

			{/* Hàng 1: BD1 (Donut) & BD2 (Tỷ lệ thực hiện tuần) */}
			<div className="grid grid-cols-1 gap-4 md:grid-cols-2">
				<Card
					data-testid="weekly-report-chart-status"
					className="relative flex h-full min-w-0 flex-col gap-3 p-4 sm:p-5"
				>
					<div className="space-y-0.5">
						<h4 className="font-semibold text-foreground text-sm tracking-tight">
							Phân bố nhóm học viên
						</h4>
						{statusData.allInactive && (
							<p className="text-muted-foreground text-xs">
								100% học viên chưa có hoạt động tuần này
							</p>
						)}
					</div>

					<div className="flex flex-1 flex-col items-center gap-4 xl:flex-row xl:items-center">
						<div
							role="img"
							aria-label={statusAriaLabel}
							data-testid="weekly-report-chart-status-img"
							className="relative h-[188px] w-[188px] shrink-0"
						>
							<ResponsiveContainer width="100%" height={188}>
								<PieChart>
									<Pie
										data={statusData.activeSegments}
										dataKey="count"
										nameKey="label"
										cx="50%"
										cy="50%"
										innerRadius="58%"
										outerRadius="86%"
										paddingAngle={statusData.activeSegments.length > 1 ? 2 : 0}
										stroke="var(--card)"
										strokeWidth={2}
										isAnimationActive={false}
									/>
									<Tooltip
										isAnimationActive={false}
										content={<StatusTooltip total={statusData.total} />}
									/>
								</PieChart>
							</ResponsiveContainer>
							<div
								aria-hidden="true"
								className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center"
							>
								<span className="font-semibold text-foreground text-xl tabular-nums leading-none">
									{fmtViInt(statusData.total)}
								</span>
								<span className="mt-1 text-[11px] text-muted-foreground">
									học viên
								</span>
							</div>
						</div>

						<ul
							data-testid="weekly-report-chart-status-legend"
							className="w-full min-w-0 space-y-2 text-xs"
						>
							{statusData.segments.map((segment) => (
								<li
									key={segment.key}
									className="flex items-center justify-between gap-3"
								>
									<span className="inline-flex min-w-0 items-center gap-2 text-foreground">
										<span
											aria-hidden="true"
											className={cn(
												"size-2.5 shrink-0 rounded-[3px]",
												segment.dotClass,
											)}
										/>
										<span className="truncate">{segment.label}</span>
									</span>
									<span className="shrink-0 font-mono text-foreground tabular-nums">
										{fmtViInt(segment.count)} HV ({segment.pct}%)
									</span>
								</li>
							))}
						</ul>
					</div>

					<div className="sr-only top-0 left-0">
						<table className="sr-only">
							<caption>Phân bố nhóm học viên trong tuần</caption>
							<thead>
								<tr>
									<th scope="col">Nhóm</th>
									<th scope="col">Số học viên</th>
									<th scope="col">Tỷ lệ</th>
								</tr>
							</thead>
							<tbody>
								{statusData.segments.map((segment) => (
									<tr key={segment.key}>
										<td>{segment.label}</td>
										<td>{fmtViInt(segment.count)}</td>
										<td>{segment.pct}%</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				</Card>

				<Card
					data-testid="weekly-report-chart-metrics"
					className="relative flex h-full min-w-0 flex-col gap-3 p-4 sm:p-5"
				>
					<h4 className="font-semibold text-foreground text-sm tracking-tight">
						Tỷ lệ thực hiện tuần
					</h4>

					<div
						role="img"
						aria-label={metricsAriaLabel}
						data-testid="weekly-report-chart-metrics-img"
						className="w-full min-w-0 flex-1"
					>
						<ResponsiveContainer width="100%" height={220}>
							<BarChart
								data={metricsData}
								layout="vertical"
								barSize={layout.barSize}
								margin={{
									top: 8,
									right: layout.metricsMarginRight,
									bottom: 16,
									left: 4,
								}}
							>
								<CartesianGrid
									horizontal={false}
									strokeDasharray="3 3"
									stroke="var(--border)"
								/>
								<XAxis
									type="number"
									domain={[0, 100]}
									ticks={[0, 25, 50, 75, 100]}
									axisLine={false}
									tickLine={false}
									tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
									tickFormatter={(value: number) => `${value}%`}
								/>
								<YAxis
									type="category"
									dataKey="key"
									width={layout.metricsYAxisWidth}
									axisLine={false}
									tickLine={false}
									interval={0}
									tick={
										<MetricsYAxisTick
											byKey={metricsByKey}
											useShortLabel={layout.useShortMetricLabel}
										/>
									}
								/>
								<Tooltip
									isAnimationActive={false}
									cursor={{ fill: "var(--muted)", opacity: 0.45 }}
									content={<WeeklyMetricsTooltip />}
								/>
								<Bar
									dataKey="barValue"
									background={renderRateTrackBackground}
									shape={renderRateBarShape}
									isAnimationActive={false}
								>
									<LabelList
										dataKey="displayValue"
										position="right"
										content={renderMetricsEndLabel}
									/>
								</Bar>
							</BarChart>
						</ResponsiveContainer>
					</div>

					<div
						data-testid="weekly-report-chart-metrics-legend"
						className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-muted-foreground text-xs"
					>
						<span className="inline-flex items-center gap-1.5">
							<span
								aria-hidden="true"
								className="inline-block size-2.5 rounded-[3px] bg-success"
							/>
							≥ 80% Tốt
						</span>
						<span className="inline-flex items-center gap-1.5">
							<span
								aria-hidden="true"
								className="inline-block size-2.5 rounded-[3px] bg-warn"
							/>
							60–79% Trung bình
						</span>
						<span className="inline-flex items-center gap-1.5">
							<span
								aria-hidden="true"
								className="inline-block size-2.5 rounded-[3px] bg-destructive"
							/>
							&lt; 60% Cần chú ý
						</span>
					</div>

					<div className="sr-only top-0 left-0">
						<table className="sr-only">
							<caption>Tỷ lệ thực hiện tuần</caption>
							<thead>
								<tr>
									<th scope="col">Chỉ số</th>
									<th scope="col">Tỷ lệ</th>
									<th scope="col">Chi tiết</th>
								</tr>
							</thead>
							<tbody>
								{metricsData.map((row) => (
									<tr key={row.key}>
										<td>{row.label}</td>
										<td>{row.displayValue}</td>
										<td>{row.detail}</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				</Card>
			</div>

			{/* Hàng 2: BD3 (Top dạng bài hay sai) & BD4 (So sánh tiến độ học viên) */}
			<div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
				<Card
					data-testid="weekly-report-chart-weak-types"
					className="relative flex h-full min-w-0 flex-col gap-3 p-4 sm:p-5"
				>
					<div className="flex flex-wrap items-center justify-between gap-2">
						<h4 className="font-semibold text-foreground text-sm tracking-tight">
							Top dạng bài hay sai trong tuần
						</h4>
						<Link
							to="/analytics"
							search={{ period: "7d" }}
							data-testid="weekly-report-chart-weak-types-link"
							className="inline-flex min-h-8 items-center gap-1 rounded-md px-2 font-medium text-foreground text-xs outline-none hover:bg-muted focus-visible:shadow-[var(--focus-ring)]"
						>
							<span>Xem phân tích đầy đủ</span>
							<ArrowRight aria-hidden="true" className="size-3.5" />
						</Link>
					</div>

					{totalQuizQuestions === 0 ? (
						<div
							data-testid="weekly-report-chart-weak-types-empty"
							className="flex min-h-[160px] flex-1 flex-col items-center justify-center rounded-lg border border-border bg-muted/40 p-6 text-center"
						>
							<p className="font-medium text-foreground text-sm">
								Chưa có dữ liệu bài tự chấm tuần này
							</p>
							<p className="mt-1 text-muted-foreground text-xs">
								Chỉ tính bài Reading, Listening, Grammar và Vocabulary tự chấm.
							</p>
						</div>
					) : weakTypesData.length === 0 ? (
						<div
							data-testid="weekly-report-chart-weak-types-empty"
							className="flex min-h-[160px] flex-1 flex-col items-center justify-center rounded-lg border border-success/30 bg-success-soft/50 p-6 text-center"
						>
							<p className="font-medium text-foreground text-sm">
								100% câu tự chấm đúng trong tuần này
							</p>
							<p className="mt-1 text-muted-foreground text-xs tabular-nums">
								{fmtViInt(totalQuizQuestions)} câu đã chấm.
							</p>
						</div>
					) : (
						<>
							<div
								role="img"
								aria-label={weakAriaLabel}
								data-testid="weekly-report-chart-weak-types-img"
								className="w-full min-w-0 flex-1"
							>
								<ResponsiveContainer width="100%" height={weakChartHeight}>
									<BarChart
										data={weakTypesData}
										layout="vertical"
										barSize={layout.barSize}
										barCategoryGap="24%"
										margin={{
											top: 8,
											right: layout.weakMarginRight,
											bottom: 20,
											left: 4,
										}}
									>
										<CartesianGrid
											horizontal={false}
											strokeDasharray="3 3"
											stroke="var(--border)"
										/>
										<XAxis
											type="number"
											domain={[0, 100]}
											ticks={[0, 25, 50, 75, 100]}
											axisLine={false}
											tickLine={false}
											tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
											tickFormatter={(value: number) => `${value}%`}
										/>
										<YAxis
											type="category"
											dataKey="key"
											width={layout.weakYAxisWidth}
											axisLine={false}
											tickLine={false}
											interval={0}
											tick={
												<WeakTypesYAxisTick
													byKey={weakByKey}
													maxChars={layout.weakMaxChars}
												/>
											}
										/>
										<Tooltip
											isAnimationActive={false}
											cursor={{ fill: "var(--muted)", opacity: 0.6 }}
											content={<WeakTypeTooltip />}
										/>
										<Bar
											dataKey="wrongVal"
											name="Sai"
											stackId="accuracy"
											fill="var(--destructive)"
											stroke="var(--card)"
											strokeWidth={1}
											shape={wrongBarShape}
											isAnimationActive={false}
										/>
										<Bar
											dataKey="skippedVal"
											name="Bỏ trống"
											stackId="accuracy"
											fill="var(--warn)"
											stroke="var(--card)"
											strokeWidth={1}
											shape={skippedBarShape}
											isAnimationActive={false}
										/>
										<Bar
											dataKey="correctVal"
											name="Đúng"
											stackId="accuracy"
											fill="var(--success)"
											stroke="var(--card)"
											strokeWidth={1}
											shape={correctBarShape}
											isAnimationActive={false}
										>
											<LabelList
												dataKey="endLabel"
												position="right"
												content={renderWeakEndLabel}
											/>
										</Bar>
									</BarChart>
								</ResponsiveContainer>
							</div>

							<div className="flex flex-wrap items-center gap-4 text-muted-foreground text-xs">
								<span className="inline-flex items-center gap-1.5">
									<span
										aria-hidden="true"
										className="inline-block size-2.5 rounded-[3px] bg-destructive"
									/>
									Sai
								</span>
								<span className="inline-flex items-center gap-1.5">
									<span
										aria-hidden="true"
										className="inline-block size-2.5 rounded-[3px] bg-warn"
									/>
									Bỏ trống
								</span>
								<span className="inline-flex items-center gap-1.5">
									<span
										aria-hidden="true"
										className="inline-block size-2.5 rounded-[3px] bg-success"
									/>
									Đúng
								</span>
							</div>

							{hasLowSampleWeakType && (
								<p className="text-muted-foreground text-xs">
									* Dạng có dưới 5 câu hỏi — cần thêm dữ liệu để kết luận chắc
									chắn.
								</p>
							)}
						</>
					)}

					<div className="sr-only top-0 left-0">
						<table className="sr-only">
							<caption>Top dạng bài hay sai trong tuần</caption>
							<thead>
								<tr>
									<th scope="col">Dạng bài</th>
									<th scope="col">Kỹ năng</th>
									<th scope="col">Sai</th>
									<th scope="col">Bỏ trống</th>
									<th scope="col">Đúng</th>
									<th scope="col">Tỉ lệ sai</th>
								</tr>
							</thead>
							<tbody>
								{weakTypesData.length === 0 ? (
									<tr>
										<td colSpan={6}>
											{totalQuizQuestions === 0
												? "Chưa có dữ liệu bài tự chấm tuần này"
												: `100% câu tự chấm đúng trong tuần này (${fmtViInt(totalQuizQuestions)} câu)`}
										</td>
									</tr>
								) : (
									weakTypesData.map((row) => (
										<tr key={row.key}>
											<td>{row.label}</td>
											<td>{row.skillLabel}</td>
											<td>{fmtViInt(row.wrongCount)}</td>
											<td>{fmtViInt(row.skippedCount)}</td>
											<td>{fmtViInt(row.correctCount)}</td>
											<td>{fmtViPct(row.errorRate)}%</td>
										</tr>
									))
								)}
							</tbody>
						</table>
					</div>
				</Card>

				<Card
					data-testid="weekly-report-chart-student-progress"
					className="relative flex h-full min-w-0 flex-col gap-3 p-4 sm:p-5"
				>
					<div className="flex flex-wrap items-center justify-between gap-2">
						<h4 className="font-semibold text-foreground text-sm tracking-tight">
							So sánh tiến độ theo học viên
						</h4>

						{/* biome-ignore lint/a11y/useSemanticElements: role="group" + aria-label theo pattern ChipFilter cho SR/e2e */}
						<div
							role="group"
							aria-label="Chọn chỉ số so sánh học viên"
							className="inline-flex flex-wrap gap-1 rounded-lg bg-muted p-0.5"
						>
							{PROGRESS_METRIC_BUTTONS.map((btn) => {
								const selected = progressMetric === btn.id;
								return (
									<button
										key={btn.id}
										type="button"
										aria-pressed={selected}
										data-testid={btn.testId}
										onClick={() => setProgressMetric(btn.id)}
										className={cn(
											"inline-flex min-h-8 items-center rounded-md px-2.5 font-medium text-xs outline-none transition-colors focus-visible:shadow-[var(--focus-ring)]",
											selected
												? "bg-background text-foreground shadow-sm"
												: "text-muted-foreground hover:text-foreground",
										)}
									>
										{layout.compact ? btn.shortLabel : btn.label}
									</button>
								);
							})}
						</div>
					</div>

					{progressResult.allInactive || !progressResult.hasAnyMetricData ? (
						<div
							data-testid="weekly-report-chart-student-progress-empty"
							className="flex min-h-[160px] flex-1 flex-col items-center justify-center rounded-lg border border-border bg-muted/40 p-6 text-center"
						>
							{progressResult.allInactive ? (
								<>
									<p className="font-medium text-foreground text-sm">
										Chưa có hoạt động để so sánh giữa các học viên
									</p>
									<p className="mt-1 text-muted-foreground text-xs">
										Cả {fmtViInt(statusData.total)} học viên đang học đều chưa
										ghi nhận buổi học, bài nộp hoặc bài tự chấm trong tuần này.
									</p>
								</>
							) : (
								<>
									<p className="font-medium text-foreground text-sm">
										Chưa có học viên nào có dữ liệu{" "}
										{progressResult.metricNamePlain} trong tuần này
									</p>
									<p className="mt-1 text-muted-foreground text-xs">
										Chọn chỉ số khác phía trên để so sánh.
									</p>
								</>
							)}
						</div>
					) : (
						<>
							<div
								className={cn(
									"min-w-0 flex-1",
									showAllStudents &&
										hasStudentOverflow &&
										"max-h-[520px] overflow-y-auto overflow-x-hidden pr-1",
								)}
							>
								<div
									role="img"
									aria-label={studentAriaLabel}
									data-testid="weekly-report-chart-student-progress-img"
									className="w-full min-w-0"
								>
									<ResponsiveContainer width="100%" height={studentChartHeight}>
										<BarChart
											data={visibleStudents}
											layout="vertical"
											barSize={Math.max(14, layout.barSize - 2)}
											margin={{
												top: 6,
												right: layout.studentMarginRight,
												bottom: 16,
												left: 4,
											}}
										>
											<CartesianGrid
												horizontal={false}
												strokeDasharray="3 3"
												stroke="var(--border)"
											/>
											<XAxis
												type="number"
												domain={[0, 100]}
												ticks={[0, 25, 50, 75, 100]}
												axisLine={false}
												tickLine={false}
												tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
												tickFormatter={(value: number) => `${value}%`}
											/>
											<YAxis
												type="category"
												dataKey="studentId"
												width={layout.studentYAxisWidth}
												axisLine={false}
												tickLine={false}
												interval={0}
												tick={
													<StudentProgressYAxisTick
														byId={studentsById}
														maxChars={layout.studentMaxChars}
													/>
												}
											/>
											<Tooltip
												isAnimationActive={false}
												cursor={{ fill: "var(--muted)", opacity: 0.45 }}
												content={
													<StudentProgressTooltip
														metricName={progressResult.metricNamePlain}
													/>
												}
											/>
											<Bar
												dataKey="barValue"
												background={renderRateTrackBackground}
												shape={renderRateBarShape}
												isAnimationActive={false}
											>
												<LabelList
													dataKey="displayValue"
													position="right"
													content={renderStudentEndLabel}
												/>
											</Bar>
										</BarChart>
									</ResponsiveContainer>
								</div>
							</div>

							{hasStudentOverflow && (
								<div>
									<Button
										type="button"
										variant="outline"
										size="sm"
										aria-expanded={showAllStudents}
										data-testid="weekly-report-chart-student-progress-toggle-all"
										onClick={() => setShowAllStudents((prev) => !prev)}
									>
										{showAllStudents
											? "Thu gọn về Top 10"
											: `Xem tất cả ${fmtViInt(progressResult.totalCount)} học viên`}
									</Button>
								</div>
							)}
						</>
					)}

					<div className="sr-only top-0 left-0">
						<table className="sr-only">
							<caption>
								So sánh {progressResult.metricNamePlain.toLowerCase()} theo học
								viên
							</caption>
							<thead>
								<tr>
									<th scope="col">Học viên</th>
									<th scope="col">Nhóm trạng thái</th>
									<th scope="col">{progressResult.metricNamePlain}</th>
									<th scope="col">Chi tiết</th>
								</tr>
							</thead>
							<tbody>
								{visibleStudents.map((row) => (
									<tr key={row.studentId}>
										<td>{row.studentName}</td>
										<td>{row.groupLabel}</td>
										<td>{row.displayValue}</td>
										<td>{row.detail}</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				</Card>
			</div>
		</section>
	);
}
