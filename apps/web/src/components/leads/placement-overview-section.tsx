import { formatBand } from "@teacher-os/api/lib/ielts-band";
import type { PlacementSubmissionDetail } from "@teacher-os/api/placement-test-contracts";
import { Check, ChevronDown, X } from "lucide-react";
import { useState } from "react";
import { ChipFilter } from "@/components/ui/chip-filter";
import { cn } from "@/lib/cn";

const SECTION_LABELS = {
	listening: "Listening",
	"vocab-grammar": "G&V",
	reading: "Reading",
} as const;

const ANSWER_FILTER_ALL = "Tất cả";
const ANSWER_FILTER_WRONG = "Chỉ câu sai";

const OPTION_LETTERS = ["A", "B", "C", "D"] as const;

function formatExpectedAnswer(expected: number | string[]): string {
	if (typeof expected === "number") {
		return OPTION_LETTERS[expected] ?? String(expected);
	}
	return expected.join(" / ");
}

function formatStudentAnswer(
	studentAnswer: number | string | null,
	type: "mcq" | "gap",
): string {
	if (studentAnswer === null || studentAnswer === "") return "(bỏ trống)";
	if (type === "mcq" && typeof studentAnswer === "number") {
		return OPTION_LETTERS[studentAnswer] ?? String(studentAnswer);
	}
	return String(studentAnswer);
}

type ObjectiveSectionScore =
	PlacementSubmissionDetail["objective"]["listening"];

type OverviewTile = {
	key: string;
	label: string;
	value: string;
	sub: string;
	/** 0–100 để vẽ thanh tiến độ; `undefined` = không có thanh. */
	pct: number | undefined;
	emph?: boolean;
};

function objectiveTile(
	key: string,
	label: string,
	section: ObjectiveSectionScore,
): OverviewTile {
	const pct = section.pct ?? 0;
	return {
		key,
		label,
		value: `${pct}%`,
		sub: `${section.correct}/${section.total} câu đúng`,
		pct,
	};
}

/**
 * Khối "Tổng quan kết quả" của panel chấm bài đầu vào: 6 chỉ số (3 phần tự
 * chấm + Writing + Speaking + CEFR đề xuất) có thanh tiến độ, dòng trung bình
 * 3 phần tự chấm, tỉ lệ đúng theo cấp độ CEFR và bảng đáp án có lọc câu sai.
 * Mọi con số lấy từ server/`computePlacementFinal` — không tự tính lại.
 */
export function PlacementOverviewSection({
	objective,
	writingScore,
	speakingScore,
	includeSpeaking,
	writingPct,
	speakingPct,
	averagePct,
	objectiveAveragePct,
	cefr,
}: {
	objective: PlacementSubmissionDetail["objective"];
	writingScore: number | null;
	/** Band Speaking đang được tính (đã là `null` khi bỏ chọn "Tính điểm Speaking"). */
	speakingScore: number | null;
	includeSpeaking: boolean;
	writingPct: number | null;
	speakingPct: number | null;
	/** Trung bình mọi kỹ năng có điểm — dùng cho tile CEFR ("Tổng x%"). */
	averagePct: number;
	/** Trung bình 3 phần tự chấm — dùng cho dòng "Trung bình 3 phần tự chấm". */
	objectiveAveragePct: number;
	cefr: string;
}) {
	const [onlyWrong, setOnlyWrong] = useState(false);
	const items = objective.items;
	const wrongCount = items.reduce(
		(count, item) => (item.correct ? count : count + 1),
		0,
	);
	const rows = onlyWrong ? items.filter((item) => !item.correct) : items;

	const tiles: OverviewTile[] = [
		objectiveTile("listening", "Listening", objective.listening),
		objectiveTile("vocab-grammar", "Grammar & Vocab", objective.vocabGrammar),
		objectiveTile("reading", "Reading", objective.reading),
		{
			key: "writing",
			label: "Writing",
			value: writingScore === null ? "—" : formatBand(writingScore),
			sub: writingScore === null ? "Chưa chấm" : "IELTS band",
			pct: writingScore === null ? undefined : (writingPct ?? 0),
		},
		{
			key: "speaking",
			label: "Speaking",
			value: speakingScore === null ? "—" : formatBand(speakingScore),
			sub:
				speakingScore !== null
					? "IELTS band"
					: includeSpeaking
						? "Chưa chấm"
						: "Không tính điểm",
			pct: speakingScore === null ? undefined : (speakingPct ?? 0),
		},
		{
			key: "cefr",
			label: "CEFR đề xuất",
			value: cefr,
			sub: `Tổng ${averagePct}%`,
			pct: undefined,
			emph: true,
		},
	];

	return (
		<section
			aria-labelledby="placement-overview-heading"
			className="flex flex-col gap-3"
		>
			<h5
				id="placement-overview-heading"
				className="font-medium text-foreground text-sm"
			>
				Tổng quan kết quả
			</h5>

			<div
				data-testid="placement-overview-tiles"
				className="grid @3xl:grid-cols-6 @lg:grid-cols-3 grid-cols-2 gap-2"
			>
				{tiles.map((tile) => (
					<div
						key={tile.key}
						data-testid={`placement-tile-${tile.key}`}
						className={cn(
							"flex flex-col gap-1 rounded-lg border border-border bg-background px-3 py-2.5",
							tile.emph && "border-primary bg-muted",
						)}
					>
						<span className="truncate text-muted-foreground text-xs">
							{tile.label}
						</span>
						<span className="whitespace-nowrap font-semibold text-foreground text-xl tabular-nums tracking-tight">
							{tile.value}
						</span>
						<span className="truncate text-muted-foreground text-xs tabular-nums">
							{tile.sub}
						</span>
						{tile.pct !== undefined && (
							<div
								aria-hidden="true"
								className="mt-1 h-1 overflow-hidden rounded-full bg-muted"
							>
								<span
									data-testid={`placement-tile-bar-${tile.key}`}
									className="block h-full origin-left rounded-full bg-primary transition-transform duration-200 ease-[var(--ease-standard)] motion-reduce:transition-none"
									style={{ transform: `scaleX(${tile.pct / 100})` }}
								/>
							</div>
						)}
					</div>
				))}
			</div>

			<p
				data-testid="placement-objective-average"
				className="text-muted-foreground text-xs tabular-nums"
			>
				Trung bình 3 phần tự chấm: {objective.totalCorrect}/
				{objective.totalQuestions} câu ({objectiveAveragePct}%)
			</p>

			{objective.byLevel.length > 0 && (
				<ul
					aria-label="Tỉ lệ đúng theo cấp độ CEFR"
					className="flex flex-wrap gap-1.5"
				>
					{objective.byLevel.map((stat) => (
						<li
							key={stat.level}
							className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-2.5 py-1 text-xs tabular-nums"
						>
							<strong className="font-semibold text-foreground">
								{stat.level}
							</strong>
							<span className="whitespace-nowrap text-muted-foreground">
								{stat.correct}/{stat.total} · {stat.pct}%
							</span>
						</li>
					))}
				</ul>
			)}

			<details
				data-testid="placement-answers-details"
				className="group rounded-lg border border-border bg-background"
			>
				<summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded-lg px-3 py-2.5 font-medium text-foreground text-sm transition-colors duration-150 ease-[var(--ease-standard)] hover:bg-muted [&::-webkit-details-marker]:hidden">
					<span data-testid="placement-answers-summary">
						Xem chi tiết {items.length} câu hỏi &amp; đáp án đã chọn
					</span>
					<span className="flex shrink-0 items-center gap-2 text-muted-foreground text-xs">
						<span data-testid="placement-wrong-count" className="tabular-nums">
							{wrongCount} câu sai
						</span>
						<ChevronDown
							aria-hidden="true"
							className="size-4 transition-transform duration-150 ease-[var(--ease-standard)] group-open:rotate-180"
						/>
					</span>
				</summary>
				<div className="border-border border-t px-3 py-2">
					<ChipFilter
						options={[ANSWER_FILTER_ALL, ANSWER_FILTER_WRONG]}
						value={onlyWrong ? ANSWER_FILTER_WRONG : ANSWER_FILTER_ALL}
						onChange={(next) => setOnlyWrong(next === ANSWER_FILTER_WRONG)}
						counts={{
							[ANSWER_FILTER_ALL]: items.length,
							[ANSWER_FILTER_WRONG]: wrongCount,
						}}
						ariaLabel="Lọc câu hỏi"
					/>
				</div>
				<div className="max-h-80 overflow-auto border-border border-t">
					<table className="w-full border-collapse text-left text-xs">
						<thead>
							<tr>
								{["Câu", "Phần", "Mức", "Học viên", "Đáp án đúng", "KQ"].map(
									(heading) => (
										<th
											key={heading}
											scope="col"
											className="sticky top-0 z-10 whitespace-nowrap bg-muted px-3 py-2 font-medium text-muted-foreground"
										>
											{heading}
										</th>
									),
								)}
							</tr>
						</thead>
						<tbody>
							{rows.map((item) => (
								<tr
									key={item.id}
									data-testid="placement-answer-row"
									className="border-border border-t"
								>
									<td className="px-3 py-2 font-mono">{item.id}</td>
									<td className="px-3 py-2">{SECTION_LABELS[item.section]}</td>
									<td className="px-3 py-2">{item.level}</td>
									<td className="px-3 py-2 font-mono">
										{formatStudentAnswer(item.studentAnswer, item.type)}
									</td>
									<td className="px-3 py-2 font-mono">
										{formatExpectedAnswer(item.expected)}
									</td>
									<td className="px-3 py-2">
										<span
											className={cn(
												"inline-flex items-center gap-1 whitespace-nowrap font-medium",
												item.correct
													? "text-verdict-correct"
													: "text-verdict-wrong",
											)}
										>
											{item.correct ? (
												<Check aria-hidden="true" className="size-3.5" />
											) : (
												<X aria-hidden="true" className="size-3.5" />
											)}
											{item.correct ? "Đúng" : "Sai"}
										</span>
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			</details>
		</section>
	);
}
