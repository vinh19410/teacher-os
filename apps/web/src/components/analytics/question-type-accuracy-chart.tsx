import type {
	QuestionTypeStatItem,
	QuestionTypeStatsPeriod,
	QuestionTypeStatsSkillFilter,
	QuestionTypeStatsSort,
} from "@teacher-os/api/question-type-stats-contracts";
import { useEffect, useMemo, useState } from "react";
import {
	Bar,
	BarChart,
	CartesianGrid,
	LabelList,
	Rectangle,
	ResponsiveContainer,
	Tooltip,
	XAxis,
	YAxis,
} from "recharts";
import { Button } from "@/components/ui/button";
import {
	fmtViInt,
	fmtViPct,
	PERIOD_WINDOW_DESCRIPTIONS,
	type QuestionTypeStatsMetric,
	SORT_LABELS,
} from "./question-type-stats-search";

const DEFAULT_VISIBLE_COUNT = 10;

interface ChartLayout {
	yAxisWidth: number;
	marginRight: number;
	barSize: number;
	compact: boolean;
	maxChars: number;
}

function layoutForWidth(width: number): ChartLayout {
	if (width < 360) {
		return {
			yAxisWidth: 104,
			marginRight: 56,
			barSize: 18,
			compact: true,
			maxChars: 13,
		};
	}
	if (width < 640) {
		return {
			yAxisWidth: 124,
			marginRight: 64,
			barSize: 18,
			compact: true,
			maxChars: 16,
		};
	}
	if (width < 1024) {
		return {
			yAxisWidth: 168,
			marginRight: 84,
			barSize: 20,
			compact: false,
			maxChars: 22,
		};
	}
	return {
		yAxisWidth: 210,
		marginRight: 96,
		barSize: 22,
		compact: false,
		maxChars: 28,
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

type SegmentKey = "wrong" | "skipped" | "correct";

interface ChartDatum {
	key: string;
	label: string;
	skillLabel: string;
	wrongVal: number;
	skippedVal: number;
	correctVal: number;
	wrongPctDisplay: number;
	skippedPctDisplay: number;
	correctPctDisplay: number;
	endLabel: string;
	rightmostSegment: SegmentKey;
	item: QuestionTypeStatItem;
}

interface SegmentShapeProps {
	x?: number;
	y?: number;
	width?: number;
	height?: number;
	fill?: string;
	stroke?: string;
	strokeWidth?: string | number;
	payload?: ChartDatum;
}

function createSegmentShape(segment: SegmentKey) {
	return function SegmentShape(props: SegmentShapeProps) {
		const width = Number(props.width ?? 0);
		const height = Number(props.height ?? 0);
		if (!Number.isFinite(width) || !Number.isFinite(height)) return <g />;
		if (width <= 0 || height <= 0) return <g />;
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

const wrongBarShape = createSegmentShape("wrong");
const skippedBarShape = createSegmentShape("skipped");
const correctBarShape = createSegmentShape("correct");

function EndLabelContent(props: {
	x?: string | number;
	y?: string | number;
	width?: string | number;
	height?: string | number;
	value?: string | number | boolean | null;
}) {
	const x = Number(props.x ?? 0);
	const y = Number(props.y ?? 0);
	const width = Number(props.width ?? 0);
	const height = Number(props.height ?? 0);
	if (
		!Number.isFinite(x) ||
		!Number.isFinite(y) ||
		!Number.isFinite(width) ||
		!Number.isFinite(height)
	) {
		return null;
	}
	return (
		<text
			x={x + width + 8}
			y={y + height / 2}
			dy={4}
			fill="var(--foreground)"
			fontSize={11}
			style={{ fontVariantNumeric: "tabular-nums" }}
		>
			{String(props.value ?? "")}
		</text>
	);
}

function CustomYAxisTick({
	x,
	y,
	payload,
	byKey,
	showSkill,
	maxChars,
}: {
	x?: number;
	y?: number;
	payload?: { value?: string };
	byKey: ReadonlyMap<string, ChartDatum>;
	showSkill: boolean;
	maxChars: number;
}) {
	const datum = payload?.value ? byKey.get(payload.value) : undefined;
	if (!datum) return null;
	const tx = (x ?? 0) - 8;
	const ty = y ?? 0;
	return (
		<g transform={`translate(${tx},${ty})`}>
			<title>{`${datum.label}${showSkill ? ` (${datum.skillLabel})` : ""}`}</title>
			<text
				x={0}
				y={showSkill ? -4 : 4}
				textAnchor="end"
				fill="var(--foreground)"
				fontSize={12}
				fontWeight={500}
			>
				{truncateLabel(datum.label, maxChars)}
			</text>
			{showSkill && (
				<text
					x={0}
					y={12}
					textAnchor="end"
					fill="var(--muted-foreground)"
					fontSize={11}
				>
					{datum.skillLabel}
				</text>
			)}
		</g>
	);
}

function QuestionTypeTooltip({
	active,
	payload,
}: {
	active?: boolean;
	payload?: Array<{ payload: ChartDatum }>;
}) {
	const datum = payload?.[0]?.payload;
	if (!active || !datum) return null;
	const { item } = datum;
	return (
		<div className="max-w-[270px] rounded-md border border-border bg-card px-3 py-2.5 text-card-foreground text-xs shadow-md">
			<p className="font-semibold text-foreground">{item.label}</p>
			<p className="mt-0.5 text-muted-foreground">
				{item.skillLabel}
				{!item.isReliable ? " · Ít dữ liệu (< 5 câu)" : ""}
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
						{fmtViInt(item.wrongCount)} câu · {fmtViPct(datum.wrongPctDisplay)}%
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
						{fmtViInt(item.skippedCount)} câu ·{" "}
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
						{fmtViInt(item.correctCount)} câu ·{" "}
						{fmtViPct(datum.correctPctDisplay)}%
					</span>
				</div>
			</div>
			<div className="my-2 border-border border-t" />
			<div className="space-y-0.5 text-muted-foreground tabular-nums">
				<p>
					Tổng:{" "}
					<span className="text-foreground">
						{fmtViInt(item.totalQuestions)} câu
					</span>{" "}
					· Chưa đúng:{" "}
					<span className="text-foreground">
						{fmtViInt(item.incorrectCount)} câu
					</span>
				</p>
				<p>
					Tỉ lệ đúng:{" "}
					<span className="text-foreground">
						{fmtViPct(item.accuracyRate)}%
					</span>{" "}
					· Tỉ lệ sai*:{" "}
					<span className="text-foreground">{fmtViPct(item.errorRate)}%</span>
				</p>
				<p>
					Số bài làm:{" "}
					<span className="text-foreground">
						{fmtViInt(item.attemptCount)} bài
					</span>
				</p>
				<p className="pt-1 text-[11px]">* Gồm cả câu sai và bỏ trống</p>
			</div>
		</div>
	);
}

export interface QuestionTypeAccuracyChartProps {
	items: readonly QuestionTypeStatItem[];
	metric: QuestionTypeStatsMetric;
	sortBy: QuestionTypeStatsSort;
	period: QuestionTypeStatsPeriod;
	activeSkill: QuestionTypeStatsSkillFilter;
	onSelectItem?: (key: string) => void;
}

export function QuestionTypeAccuracyChart({
	items,
	metric,
	sortBy,
	period,
	activeSkill,
	onSelectItem,
}: QuestionTypeAccuracyChartProps) {
	const layout = useChartLayout();
	const [showAll, setShowAll] = useState(false);

	const hasOverflow = items.length > DEFAULT_VISIBLE_COUNT;
	const visibleItems = useMemo(
		() =>
			showAll || !hasOverflow ? items : items.slice(0, DEFAULT_VISIBLE_COUNT),
		[items, showAll, hasOverflow],
	);

	const chartData = useMemo<ChartDatum[]>(() => {
		return visibleItems.map((item) => {
			const total = item.totalQuestions;
			const wrongPct = total > 0 ? (item.wrongCount / total) * 100 : 0;
			const skippedPct = total > 0 ? (item.skippedCount / total) * 100 : 0;
			const correctPct =
				total > 0 ? Math.max(0, 100 - wrongPct - skippedPct) : 0;
			const star = item.isReliable ? "" : "*";
			const endLabel =
				metric === "percent"
					? layout.compact
						? `${fmtViPct(item.errorRate)}%${star}`
						: `${fmtViPct(item.errorRate)}% sai${star}`
					: layout.compact
						? `${fmtViInt(item.incorrectCount)} lỗi${star}`
						: `${fmtViInt(item.incorrectCount)} / ${fmtViInt(total)}${star}`;

			const rightmostSegment: SegmentKey =
				item.correctCount > 0
					? "correct"
					: item.skippedCount > 0
						? "skipped"
						: "wrong";

			return {
				key: item.key,
				label: item.label,
				skillLabel: item.skillLabel,
				wrongVal: metric === "percent" ? wrongPct : item.wrongCount,
				skippedVal: metric === "percent" ? skippedPct : item.skippedCount,
				correctVal: metric === "percent" ? correctPct : item.correctCount,
				wrongPctDisplay: Math.round(wrongPct * 10) / 10,
				skippedPctDisplay: Math.round(skippedPct * 10) / 10,
				correctPctDisplay: Math.round(correctPct * 10) / 10,
				endLabel,
				rightmostSegment,
				item,
			};
		});
	}, [visibleItems, metric, layout.compact]);

	const byKey = useMemo(() => {
		const map = new Map<string, ChartDatum>();
		for (const row of chartData) map.set(row.key, row);
		return map;
	}, [chartData]);

	const chartHeight = Math.max(160, visibleItems.length * 46 + 44);
	const hasLowSample = items.some((item) => !item.isReliable);
	const showSkillLine = activeSkill === "all";
	const topItem = items[0];

	const subtitle =
		hasOverflow && !showAll
			? `Top ${DEFAULT_VISIBLE_COUNT} / ${fmtViInt(items.length)} dạng bài · Sắp xếp: ${SORT_LABELS[sortBy]}`
			: `Tất cả ${fmtViInt(items.length)} dạng bài · Sắp xếp: ${SORT_LABELS[sortBy]}`;

	const chartAriaLabel = topItem
		? `Biểu đồ thanh ngang xếp chồng đúng, sai và bỏ trống theo dạng bài trong ${PERIOD_WINDOW_DESCRIPTIONS[period]}, hiển thị ${visibleItems.length} trên ${items.length} dạng, sắp xếp theo ${SORT_LABELS[sortBy].toLowerCase()}. Dạng đứng đầu là ${topItem.label} với ${topItem.incorrectCount} trên ${topItem.totalQuestions} câu chưa đúng (${topItem.wrongCount} sai, ${topItem.skippedCount} bỏ trống). Xem bảng số liệu chi tiết bên dưới.`
		: `Biểu đồ đúng, sai và bỏ trống theo dạng bài trong ${PERIOD_WINDOW_DESCRIPTIONS[period]}.`;

	const handleBarClick = (_data: unknown, index: number) => {
		const row = chartData[index];
		if (row && onSelectItem) {
			onSelectItem(row.key);
		}
	};

	return (
		<div className="min-w-0 space-y-3">
			<p className="text-muted-foreground text-xs">{subtitle}</p>

			{/* role="img" chỉ bọc khối SVG biểu đồ — legend và nút toggle nằm ngoài */}
			<div
				role="img"
				aria-label={chartAriaLabel}
				data-testid="stats-chart-img"
				className="w-full min-w-0"
			>
				<ResponsiveContainer width="100%" height={chartHeight}>
					<BarChart
						data={chartData}
						layout="vertical"
						barSize={layout.barSize}
						barCategoryGap="24%"
						margin={{
							top: 8,
							right: layout.marginRight,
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
							domain={metric === "percent" ? [0, 100] : [0, "dataMax"]}
							ticks={metric === "percent" ? [0, 25, 50, 75, 100] : undefined}
							allowDecimals={metric === "percent"}
							axisLine={false}
							tickLine={false}
							tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
							tickFormatter={(value: number) =>
								metric === "percent" ? `${value}%` : fmtViInt(value)
							}
						/>
						<YAxis
							type="category"
							dataKey="key"
							width={layout.yAxisWidth}
							axisLine={false}
							tickLine={false}
							interval={0}
							tick={
								<CustomYAxisTick
									byKey={byKey}
									showSkill={showSkillLine}
									maxChars={layout.maxChars}
								/>
							}
						/>
						<Tooltip
							isAnimationActive={false}
							cursor={{ fill: "var(--muted)", opacity: 0.6 }}
							content={<QuestionTypeTooltip />}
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
							cursor={onSelectItem ? "pointer" : undefined}
							onClick={handleBarClick}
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
							cursor={onSelectItem ? "pointer" : undefined}
							onClick={handleBarClick}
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
							cursor={onSelectItem ? "pointer" : undefined}
							onClick={handleBarClick}
						>
							<LabelList
								dataKey="endLabel"
								position="right"
								content={EndLabelContent}
							/>
						</Bar>
					</BarChart>
				</ResponsiveContainer>
			</div>

			<div
				data-testid="stats-chart-legend"
				className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 text-muted-foreground text-xs"
			>
				<div className="flex flex-wrap items-center gap-4">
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
				<span className="max-w-full text-[11px]">
					Tỉ lệ sai = (Sai + Bỏ trống) / Tổng · Chỉ gồm bài tự chấm (Reading,
					Listening, Grammar, Vocabulary)
				</span>
			</div>

			{hasLowSample && (
				<p className="text-muted-foreground text-xs">
					* Dạng có dưới 5 câu hỏi — cần thêm dữ liệu để kết luận chắc chắn.
				</p>
			)}

			{hasOverflow && (
				<div>
					<Button
						type="button"
						variant="outline"
						size="sm"
						aria-expanded={showAll}
						data-testid="stats-chart-toggle-all"
						onClick={() => setShowAll((prev) => !prev)}
					>
						{showAll
							? "Thu gọn về Top 10"
							: `Xem tất cả ${fmtViInt(items.length)} dạng bài`}
					</Button>
				</div>
			)}
		</div>
	);
}
