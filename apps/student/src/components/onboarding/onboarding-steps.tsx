import {
	CURRENT_LEVEL_OPTIONS,
	type CurrentLevelOption,
	DAILY_STUDY_HOUR_OPTIONS,
	type DailyStudyHourOption,
	ENTRY_SCORE_MAX_LENGTH,
	EXAM_INTERESTS,
	type ExamInterest,
	getOnboardingTargetConstraint,
	getTargetScoreOptions,
	LEARNING_GOAL_OPTIONS,
	type LearningGoalOption,
	type OnboardingConsistencyIssue,
	STORED_EXAM_INTERESTS,
	type StoredExamInterest,
	type StudentOnboardingPayload,
} from "@teacher-os/api/contracts";
import { Input } from "@teacher-os/ui/components/input";
import { Textarea } from "@teacher-os/ui/components/textarea";
import { AlertCircle, Check } from "lucide-react";
import type * as React from "react";
import { cn } from "@/lib/cn";

export const EXAM_LABELS: Record<StoredExamInterest, string> = {
	ielts: "IELTS",
	toeic: "TOEIC",
	communication: "Giao Tiếp",
};
const EXAM_DESCRIPTIONS: Record<ExamInterest, string> = {
	ielts: "Academic & General Training",
	communication: "Nghe nói tự tin theo khung CEFR",
};
export const CURRENT_LEVEL_LABELS: Record<
	StoredExamInterest,
	Record<CurrentLevelOption, { label: string; sub?: string }>
> = {
	ielts: {
		beginner: { label: "Mới bắt đầu", sub: "Mất gốc hoặc chưa học IELTS" },
		basic: { label: "Dưới 4.5", sub: "Trình độ cơ bản" },
		intermediate: { label: "4.5 – 5.5", sub: "Giao tiếp và xử lý đề cơ bản" },
		"upper-intermediate": { label: "6.0 – 6.5", sub: "Đã có nền tảng vững" },
		advanced: { label: "7.0 trở lên", sub: "Thành thạo" },
		unsure: { label: "Chưa rõ", sub: "Chưa từng thi hoặc tự đánh giá" },
	},
	toeic: {
		beginner: { label: "Mới bắt đầu", sub: "Mất gốc hoặc chưa học TOEIC" },
		basic: { label: "Dưới 350", sub: "Trình độ cơ bản" },
		intermediate: { label: "350 – 550", sub: "Nắm được ngữ pháp nền" },
		"upper-intermediate": { label: "550 – 750", sub: "Khả năng nghe đọc tốt" },
		advanced: { label: "750 trở lên", sub: "Thành thạo trong công việc" },
		unsure: { label: "Chưa rõ", sub: "Chưa từng thi hoặc tự đánh giá" },
	},
	communication: {
		beginner: { label: "Mới bắt đầu", sub: "Chưa giao tiếp được tiếng Anh" },
		basic: { label: "A1 – A2", sub: "Câu đơn giản, chủ đề quen thuộc" },
		intermediate: { label: "B1", sub: "Trao đổi được tình huống hằng ngày" },
		"upper-intermediate": {
			label: "B2",
			sub: "Trò chuyện trôi chảy, tự nhiên",
		},
		advanced: {
			label: "C1 trở lên",
			sub: "Linh hoạt trong học tập & công việc",
		},
		unsure: { label: "Chưa rõ", sub: "Chưa từng kiểm tra trình độ" },
	},
};

/** Thang đo hiển thị ở thẻ thống kê dashboard theo hướng học. */
export const EXAM_SCALE_LABELS: Record<StoredExamInterest, string> = {
	ielts: "Band IELTS",
	toeic: "Điểm TOEIC",
	communication: "Trình độ CEFR",
};

export function toStoredExamInterest(
	examInterest: string | null | undefined,
): StoredExamInterest {
	return (STORED_EXAM_INTERESTS as readonly string[]).includes(
		examInterest ?? "",
	)
		? (examInterest as StoredExamInterest)
		: "ielts";
}

/** Nhãn hiển thị targetScore: IELTS thêm tiền tố "Band", các hướng khác giữ nguyên. */
export function formatTargetScore(
	targetScore: string,
	examInterest: string | null | undefined,
): string {
	return toStoredExamInterest(examInterest) === "ielts"
		? `Band ${targetScore}`
		: targetScore;
}

export function getCurrentLevelLabel(
	level: string | null | undefined,
	examInterest?: string | null,
): string {
	if (!level) return "";
	const levelKey = level as CurrentLevelOption;
	const item =
		CURRENT_LEVEL_LABELS[toStoredExamInterest(examInterest)]?.[levelKey];
	return item ? item.label : level;
}

export const GOAL_LABELS: Record<LearningGoalOption, string> = {
	"study-abroad": "Du học",
	career: "Thăng tiến công việc",
	certification: "Thi chứng chỉ",
	communication: "Giao tiếp tự tin",
	academic: "Học tập & nghiên cứu",
	other: "Khác",
};

export const HOUR_LABELS: Record<DailyStudyHourOption, string> = {
	"under-1": "Dưới 1 giờ",
	"1-2": "1–2 giờ",
	"2-3": "2–3 giờ",
	"3-plus": "Hơn 3 giờ",
};

export interface OptionButtonProps {
	selected: boolean;
	label: string;
	description?: string;
	onClick: () => void;
	className?: string;
}

export function OptionButton({
	selected,
	label,
	description,
	onClick,
	className,
}: OptionButtonProps) {
	return (
		<button
			type="button"
			aria-pressed={selected}
			onClick={onClick}
			className={cn(
				"flex w-full items-center justify-between rounded-lg border p-4 text-left transition-[color,background-color,border-color,box-shadow] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none focus-visible:ring-0",
				selected
					? "border-primary bg-muted font-medium text-foreground ring-1 ring-primary"
					: "border-input bg-transparent text-foreground hover:bg-accent",
				className,
			)}
		>
			<div className="space-y-0.5">
				<div className="font-medium text-sm">{label}</div>
				{description ? (
					<div className="text-muted-foreground text-xs">{description}</div>
				) : null}
			</div>
			<div
				aria-hidden="true"
				className={cn(
					"ml-3 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors",
					selected
						? "border-primary bg-primary text-primary-foreground"
						: "border-input bg-transparent",
				)}
			>
				{selected ? <Check className="h-3 w-3 stroke-[3]" /> : null}
			</div>
		</button>
	);
}

export function ExamInterestStep({
	value,
	onSelect,
}: {
	value: ExamInterest | null;
	onSelect: (v: ExamInterest) => void;
}) {
	return (
		<div className="space-y-4">
			<div>
				<h2 className="font-semibold text-foreground text-lg">
					Bạn muốn học tiếng Anh theo hướng nào?
				</h2>
				<p className="mt-1 text-muted-foreground text-xs">
					Chọn hướng học để xây dựng mục tiêu học tập rõ ràng.
				</p>
			</div>
			<div className="grid grid-cols-1 gap-3 pt-2 sm:grid-cols-2">
				{EXAM_INTERESTS.map((interest) => (
					<OptionButton
						key={interest}
						selected={value === interest}
						label={EXAM_LABELS[interest]}
						description={EXAM_DESCRIPTIONS[interest]}
						onClick={() => onSelect(interest)}
					/>
				))}
			</div>
		</div>
	);
}
export function CurrentLevelStep({
	examInterest,
	value,
	onSelect,
	entryScore,
	onEntryScoreChange,
	consistencyError,
}: {
	examInterest: ExamInterest;
	value: CurrentLevelOption | null;
	onSelect: (v: CurrentLevelOption) => void;
	entryScore: string;
	onEntryScoreChange: (v: string) => void;
	consistencyError?: string | null;
}) {
	const labels = CURRENT_LEVEL_LABELS[examInterest];
	const hasError = Boolean(consistencyError);

	return (
		<div className="space-y-4">
			<div>
				<h2 className="font-semibold text-foreground text-lg">
					Trình độ hiện tại của bạn?
				</h2>
				<p className="mt-1 text-muted-foreground text-xs">
					Ước lượng trình độ của bạn trước khi bắt đầu luyện{" "}
					{EXAM_LABELS[examInterest]}.
				</p>
			</div>
			<div className="grid grid-cols-1 gap-2.5 pt-2 sm:grid-cols-2">
				{CURRENT_LEVEL_OPTIONS.map((opt) => {
					const info = labels[opt];
					const selected = value === opt;
					return (
						<button
							key={opt}
							type="button"
							aria-pressed={selected}
							onClick={() => onSelect(opt)}
							className={cn(
								"min-w-0 rounded-lg border p-3.5 text-left transition-[color,background-color,border-color,box-shadow] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
								selected
									? "border-primary bg-primary font-medium text-primary-foreground"
									: "border-input bg-transparent text-foreground hover:bg-accent",
							)}
						>
							<div className="break-words font-medium text-sm">
								{info.label}
							</div>
							{info.sub ? (
								<div
									className={cn(
										"mt-0.5 break-words text-xs",
										selected
											? "text-primary-foreground/80"
											: "text-muted-foreground",
									)}
								>
									{info.sub}
								</div>
							) : null}
						</button>
					);
				})}
			</div>
			<div className="pt-2">
				<label
					htmlFor="entry-score"
					className="mb-1.5 block font-mono text-[11px] text-muted-foreground uppercase tracking-[0.18em]"
				>
					Điểm đầu vào (tùy chọn)
				</label>
				<Input
					id="entry-score"
					value={entryScore}
					onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
						onEntryScoreChange(e.target.value)
					}
					maxLength={ENTRY_SCORE_MAX_LENGTH}
					placeholder="VD: 7.0 IELTS, 800 TOEIC, B2"
					autoComplete="off"
					aria-invalid={hasError}
					aria-describedby={
						hasError ? "entry-score-consistency-error" : undefined
					}
				/>
				{hasError ? (
					<div
						id="entry-score-consistency-error"
						role="alert"
						className="mt-2 flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive-soft p-3 text-foreground text-xs leading-relaxed"
					>
						<AlertCircle
							className="mt-0.5 h-4 w-4 shrink-0 text-destructive"
							aria-hidden="true"
						/>
						<span>{consistencyError}</span>
					</div>
				) : null}
			</div>
		</div>
	);
}

export function TargetScoreStep({
	examInterest,
	value,
	onSelect,
	currentLevel,
	entryScore,
	consistencyError,
}: {
	examInterest: ExamInterest;
	value: string | null;
	onSelect: (v: string) => void;
	currentLevel?: CurrentLevelOption | null;
	entryScore?: string;
	consistencyError?: string | null;
}) {
	const options = getTargetScoreOptions(examInterest);
	const isIelts = examInterest === "ielts";
	const constraint = getOnboardingTargetConstraint({
		examInterest,
		currentLevel,
		entryScore,
	});
	const hasError = Boolean(consistencyError);
	const describedBy =
		[
			constraint.hintMessage ? "target-score-hint" : null,
			hasError ? "target-score-consistency-error" : null,
		]
			.filter(Boolean)
			.join(" ") || undefined;

	return (
		<div className="space-y-4">
			<div>
				<h2 className="font-semibold text-foreground text-lg">
					{isIelts ? "Điểm mục tiêu của bạn?" : "Trình độ mục tiêu của bạn?"}
				</h2>
				<p className="mt-1 text-muted-foreground text-xs">
					{isIelts
						? "Mục tiêu điểm số bạn muốn đạt được trong kỳ thi IELTS."
						: "Trình độ giao tiếp theo khung CEFR bạn muốn đạt được."}
				</p>
			</div>
			{constraint.hintMessage ? (
				<p
					id="target-score-hint"
					className="rounded-lg border border-border bg-muted px-3 py-2 text-muted-foreground text-xs leading-relaxed"
				>
					{constraint.hintMessage}
				</p>
			) : null}
			<fieldset
				aria-label={
					isIelts ? "Chọn điểm mục tiêu IELTS" : "Chọn trình độ mục tiêu CEFR"
				}
				aria-describedby={describedBy}
				className="grid grid-cols-2 gap-2.5 pt-2 sm:grid-cols-3"
			>
				{options.map((opt) => {
					const displayLabel = formatTargetScore(opt, examInterest);
					const selected = value === opt;
					const allowed = constraint.isAllowed(opt);
					const isDisabled = !allowed;
					return (
						<button
							key={opt}
							type="button"
							disabled={isDisabled}
							aria-pressed={isDisabled && !selected ? undefined : selected}
							onClick={() => {
								if (allowed) onSelect(opt);
							}}
							className={cn(
								"rounded-lg border p-3.5 text-center transition-[color,background-color,border-color,box-shadow] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
								selected && isDisabled
									? "cursor-not-allowed border-destructive bg-destructive-soft font-semibold text-foreground ring-1 ring-destructive"
									: isDisabled
										? "cursor-not-allowed border-border bg-muted text-muted-foreground"
										: selected
											? "border-primary bg-primary font-semibold text-primary-foreground"
											: "border-input bg-transparent text-foreground hover:bg-accent",
							)}
						>
							<div className="font-mono font-semibold text-base">
								{displayLabel}
							</div>
						</button>
					);
				})}
			</fieldset>
			{hasError ? (
				<div
					id="target-score-consistency-error"
					role="alert"
					className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive-soft p-3 text-foreground text-xs leading-relaxed"
				>
					<AlertCircle
						className="mt-0.5 h-4 w-4 shrink-0 text-destructive"
						aria-hidden="true"
					/>
					<span>{consistencyError}</span>
				</div>
			) : null}
		</div>
	);
}

export function LearningGoalsStep({
	value,
	onToggle,
	note,
	onNoteChange,
}: {
	value: LearningGoalOption[];
	onToggle: (goal: LearningGoalOption) => void;
	note: string;
	onNoteChange: (v: string) => void;
}) {
	return (
		<div className="space-y-4">
			<div>
				<h2 className="font-semibold text-foreground text-lg">
					Mục tiêu học tiếng Anh của bạn là gì?
				</h2>
				<p className="mt-1 text-muted-foreground text-xs">
					Bạn có thể chọn nhiều mục tiêu phù hợp với định hướng của mình.
				</p>
			</div>
			<div className="grid grid-cols-1 gap-2.5 pt-2 sm:grid-cols-2">
				{LEARNING_GOAL_OPTIONS.map((goal) => {
					const selected = value.includes(goal);
					return (
						<button
							key={goal}
							type="button"
							aria-pressed={selected}
							onClick={() => onToggle(goal)}
							className={cn(
								"flex items-center justify-between rounded-lg border p-3 text-left transition-[color,background-color,border-color,box-shadow] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none focus-visible:ring-0",
								selected
									? "border-primary bg-muted font-medium text-foreground ring-1 ring-primary"
									: "border-input bg-transparent text-foreground hover:bg-accent",
							)}
						>
							<span className="text-sm">{GOAL_LABELS[goal]}</span>
							<div
								aria-hidden="true"
								className={cn(
									"flex h-4 w-4 items-center justify-center rounded border transition-colors",
									selected
										? "border-primary bg-primary text-primary-foreground"
										: "border-input bg-transparent",
								)}
							>
								{selected ? <Check className="h-3 w-3 stroke-[3]" /> : null}
							</div>
						</button>
					);
				})}
			</div>
			<div className="pt-2">
				<label
					htmlFor="learning-goals-note"
					className="mb-1.5 block font-mono text-[11px] text-muted-foreground uppercase tracking-[0.18em]"
				>
					Ghi chú thêm (tùy chọn)
				</label>
				<Textarea
					id="learning-goals-note"
					value={note}
					onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) =>
						onNoteChange(e.target.value)
					}
					maxLength={200}
					placeholder="Ví dụ: Cần chứng chỉ trước tháng 12 để làm hồ sơ tốt nghiệp..."
					className="min-h-20 rounded-md border border-input bg-muted text-sm focus-visible:ring-2 focus-visible:ring-primary/40"
				/>
				<div className="mt-1 text-right font-mono text-[11px] text-muted-foreground">
					{note.length}/200
				</div>
			</div>
		</div>
	);
}

export function StudyHoursStep({
	value,
	onSelect,
}: {
	value: DailyStudyHourOption | null;
	onSelect: (v: DailyStudyHourOption) => void;
}) {
	return (
		<div className="space-y-4">
			<div>
				<h2 className="font-semibold text-foreground text-lg">
					Mỗi ngày bạn dành bao nhiêu thời gian cho tiếng Anh?
				</h2>
				<p className="mt-1 text-muted-foreground text-xs">
					Thời gian tự học và luyện tập trung bình mỗi ngày.
				</p>
			</div>
			<div className="grid grid-cols-1 gap-3 pt-2 sm:grid-cols-2">
				{DAILY_STUDY_HOUR_OPTIONS.map((hour) => (
					<OptionButton
						key={hour}
						selected={value === hour}
						label={HOUR_LABELS[hour]}
						onClick={() => onSelect(hour)}
					/>
				))}
			</div>
		</div>
	);
}

export function OnboardingSummary({
	answers,
	consistencyIssues,
}: {
	answers: StudentOnboardingPayload;
	consistencyIssues?: readonly OnboardingConsistencyIssue[];
}) {
	const targetDisplay = formatTargetScore(
		answers.targetScore,
		answers.examInterest,
	);
	const goalsDisplay = answers.learningGoals
		.map((g) => GOAL_LABELS[g] ?? g)
		.join(", ");

	return (
		<div className="space-y-4">
			<div>
				<h2 className="font-semibold text-foreground text-lg">
					Xác nhận thông tin của bạn
				</h2>
				<p className="mt-1 text-muted-foreground text-xs">
					Vui lòng kiểm tra lại các thông tin trước khi hoàn thành thiết lập mục
					tiêu.
				</p>
			</div>
			{consistencyIssues && consistencyIssues.length > 0 ? (
				<div
					role="alert"
					className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive-soft p-3 text-foreground text-xs leading-relaxed"
				>
					<AlertCircle
						className="mt-0.5 h-4 w-4 shrink-0 text-destructive"
						aria-hidden="true"
					/>
					<ul className="space-y-1">
						{consistencyIssues.map((issue) => (
							<li key={issue.code}>{issue.message}</li>
						))}
					</ul>
				</div>
			) : null}
			<div className="divide-y divide-line rounded-xl border bg-card text-sm shadow-sm">
				<div className="flex items-center justify-between p-3.5">
					<span className="text-muted-foreground">Hướng học</span>
					<span className="font-medium text-foreground">
						{EXAM_LABELS[answers.examInterest]}
					</span>
				</div>
				<div className="flex items-center justify-between p-3.5">
					<span className="text-muted-foreground">Trình độ hiện tại</span>
					<span className="font-medium text-foreground">
						{getCurrentLevelLabel(answers.currentLevel, answers.examInterest)}
					</span>
				</div>
				{answers.entryScore ? (
					<div className="flex items-center justify-between p-3.5">
						<span className="text-muted-foreground">Điểm đầu vào</span>
						<span className="font-medium text-foreground">
							{answers.entryScore}
						</span>
					</div>
				) : null}
				<div className="flex items-center justify-between p-3.5">
					<span className="text-muted-foreground">Mục tiêu</span>
					<span className="font-medium text-foreground">{targetDisplay}</span>
				</div>
				<div className="flex flex-col gap-1 p-3.5">
					<div className="flex items-start justify-between">
						<span className="text-muted-foreground">Mục tiêu học</span>
						<span className="max-w-[60%] text-right font-medium text-foreground">
							{goalsDisplay}
						</span>
					</div>
					{answers.learningGoalsNote ? (
						<div className="mt-1 rounded border border-border/60 bg-background/60 p-2 text-muted-foreground text-xs italic">
							"{answers.learningGoalsNote}"
						</div>
					) : null}
				</div>
				<div className="flex items-center justify-between p-3.5">
					<span className="text-muted-foreground">Thời gian mỗi ngày</span>
					<span className="font-medium text-foreground">
						{HOUR_LABELS[answers.dailyStudyHours]}
					</span>
				</div>
			</div>
		</div>
	);
}
