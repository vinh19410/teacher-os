import {
	QUIZ_FEEDBACK_MAX,
	type QuizAttemptGrade,
	type QuizGradeInput,
} from "@teacher-os/api/contracts";
import {
	criteriaForSkill,
	criterionLabelForScale,
	formatOverallGrade,
	type GradableSkill,
	type GradingScale,
	gradeScaleOf,
	overallScoreForScale,
} from "@teacher-os/api/lib/ielts-band";
import { BookOpen } from "lucide-react";
import { useEffect, useState } from "react";
import { fmtWhen } from "@/components/assignments/assignment-status";
import { BandSlider } from "@/components/grading/band-slider";
import { CommunicationRubricModal } from "@/components/grading/communication-rubric-modal";
import { CommunicationScoreInput } from "@/components/grading/communication-score-input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, Textarea } from "@/components/ui/field";

/**
 * Form chấm 4 tiêu chí IELTS (#319) bằng BandSlider (#331). Mỗi tiêu chí là
 * `number | null` — `null` nghĩa là chưa chọn: nút Lưu nháp mở khi có ít nhất
 * 1 tiêu chí hoặc nhận xét (hoặc đã có nháp), nút Gửi điểm chỉ mở khi đủ 4.
 * Band tổng tự tính từ scores đã chọn (`ieltsOverallBand`) và chỉ hiện khi
 * đủ. `key` theo `gradedAt` ở caller để sau khi lưu form remount với giá
 * trị server mới.
 */
export const PUBLISH_GRADE_FORBIDDEN_TOOLTIP =
	"Chỉ Giáo viên đứng lớp được chốt trả bài";

export function GradeForm({
	skill,
	part,
	gradingScale = "ielts",
	initial,
	legacyScaleGrade = null,
	saving,
	error,
	savedAt,
	savedKind = "published",
	onSave,
	onOverallChange,
	isPublished = false,
	hasExistingDraft = false,
	aiProcessing = false,
	savingDraft,
	draftError,
	onSaveDraft,
	canPublish = true,
}: {
	skill: GradableSkill;
	part: string;
	/** Phương thức/thang chấm của bài này: IELTS (0–9) hoặc Giao tiếp (0–100). */
	gradingScale?: GradingScale;
	initial: QuizAttemptGrade | null;
	/** Điểm đã chấm ở thang khác (vd bài cũ lớp Giao tiếp từng chấm IELTS) để cảnh báo khi sửa. */
	legacyScaleGrade?: QuizAttemptGrade | null;
	saving: boolean;
	error: string | null;
	savedAt: string | null;
	savedKind?: "draft" | "published" | "updated";
	onSave(input: QuizGradeInput): void;
	/** Điểm tổng sống đẩy lên PageHead của route — form chỉ tính, không
	 * tự render con số lớn (design `Grading`). */
	onOverallChange?(band: string): void;
	/** Đã gửi điểm chính thức cho học viên — ẩn Lưu nháp, nút chính đổi sang "Cập nhật điểm". */
	isPublished?: boolean;
	/** Đã có bản nháp teacher_reviewing trên server — cho phép lưu nháp cả khi xoá trắng trường. */
	hasExistingDraft?: boolean;
	/** Draft đang ai_processing — khoá nút Lưu nháp để không đụng pipeline AI. */
	aiProcessing?: boolean;
	savingDraft?: boolean;
	draftError?: string | null;
	onSaveDraft?(input: QuizGradeInput): void;
	/** TOS-33 D1: `canPublishGrade(role)` — `ta` chỉ được Lưu nháp,
	 * nút Gửi điểm bị khóa kèm tooltip. */
	canPublish?: boolean;
}) {
	const keys = criteriaForSkill(skill);
	const [rubricOpen, setRubricOpen] = useState(false);
	const [scores, setScores] = useState<Record<string, number | null>>(() =>
		Object.fromEntries(keys.map((key) => [key, initial?.scores[key] ?? null])),
	);
	const [feedback, setFeedback] = useState(initial?.feedback ?? "");
	const isSaving = saving || Boolean(savingDraft);
	const isComm = gradingScale === "communication_100";

	const complete = keys.every((key) => scores[key] !== null);
	const values = complete ? keys.map((key) => scores[key] as number) : [];
	const overallText = complete
		? formatOverallGrade(
				overallScoreForScale(values, gradingScale),
				gradingScale,
			)
		: "—";
	const partialScores = Object.fromEntries(
		keys
			.filter((key) => scores[key] !== null)
			.map((key) => [key, scores[key] as number]),
	);
	const hasAnyInput =
		Object.keys(partialScores).length > 0 || feedback.trim().length > 0;
	const canSaveDraft =
		!isPublished &&
		Boolean(onSaveDraft) &&
		!isSaving &&
		!aiProcessing &&
		(hasAnyInput || hasExistingDraft);

	// Điểm tổng sống lên PageHead qua callback — route là nơi render con số.
	useEffect(() => {
		onOverallChange?.(overallText);
	}, [onOverallChange, overallText]);

	return (
		<form
			data-testid="grade-form"
			data-grading-scale={gradingScale}
			aria-busy={isSaving}
			className="flex flex-col gap-4"
			onSubmit={(event) => {
				event.preventDefault();
				if (!complete || isSaving || !canPublish) return;
				onSave({
					scores: Object.fromEntries(
						keys.map((key) => [key, scores[key] as number]),
					),
					feedback,
				});
			}}
		>
			<div className="flex flex-wrap items-center justify-between gap-2 border-border border-b pb-3">
				<div className="flex items-center gap-2">
					<span className="font-medium text-muted-foreground text-xs">
						Phương thức chấm:
					</span>
					<Badge
						variant={isComm ? "secondary" : "outline"}
						data-testid="grade-form-method-badge"
					>
						{isComm ? "Giao tiếp · Thang điểm 100" : "IELTS · Thang Band 0–9"}
					</Badge>
				</div>
				{isComm && (
					<Button
						type="button"
						variant="outline"
						size="sm"
						data-testid="open-communication-rubric"
						onClick={() => setRubricOpen(true)}
					>
						<BookOpen aria-hidden="true" className="mr-1.5 size-3.5" />
						Xem bảng Rubric
					</Button>
				)}
			</div>
			{legacyScaleGrade && gradeScaleOf(legacyScaleGrade) !== gradingScale && (
				<p
					data-testid="legacy-scale-warning"
					role="status"
					className="rounded-md border border-warn/40 bg-warn-soft px-3 py-2 text-foreground text-xs"
				>
					{`Bài này từng được chấm theo thang ${gradeScaleOf(legacyScaleGrade) === "communication_100" ? `100 (${formatOverallGrade(legacyScaleGrade.band, "communication_100")})` : `IELTS (Band ${formatOverallGrade(legacyScaleGrade.band, "ielts")})`}. Chọn điểm theo thang ${isComm ? "100" : "IELTS 0–9"} để cập nhật sang phương thức hiện tại.`}
				</p>
			)}
			{hasExistingDraft && !isPublished && (
				<p
					data-testid="draft-status-banner"
					role="status"
					className="rounded-md border border-warn/40 bg-warn-soft px-3 py-2 text-foreground text-xs"
				>
					Bản nháp đã lưu — tạm chưa gửi điểm cho học viên.
				</p>
			)}
			{keys.map((key) => {
				const label = criterionLabelForScale(skill, key, part, gradingScale);
				return (
					<Field key={key} label={label}>
						{isComm ? (
							<CommunicationScoreInput
								id={`grade-${key}`}
								skill={skill}
								criterionKey={key}
								criterionLabel={label}
								value={scores[key]}
								disabled={isSaving}
								onChange={(score) => {
									if (!isSaving)
										setScores((prev) => ({ ...prev, [key]: score }));
								}}
							/>
						) : (
							<BandSlider
								id={`grade-${key}`}
								value={scores[key]}
								disabled={isSaving}
								onChange={(band) => {
									if (!isSaving)
										setScores((prev) => ({ ...prev, [key]: band }));
								}}
							/>
						)}
					</Field>
				);
			})}
			<Field label="Nhận xét cho học viên">
				<Textarea
					id="grade-feedback"
					maxLength={QUIZ_FEEDBACK_MAX}
					placeholder="Tuỳ chọn…"
					value={feedback}
					disabled={isSaving}
					onChange={(event) => {
						if (!isSaving) setFeedback(event.target.value);
					}}
				/>
			</Field>
			<p className="text-muted-foreground text-xs">
				{feedback.length}/{QUIZ_FEEDBACK_MAX}
			</p>

			{error !== null && (
				<p role="alert" className="text-destructive text-sm">
					{error}
				</p>
			)}
			{draftError != null && (
				<p role="alert" className="text-destructive text-sm">
					{draftError}
				</p>
			)}
			{savedAt !== null && (
				<p className="text-sm text-success" data-testid="grade-saved">
					{savedKind === "draft"
						? `Đã lưu nháp · ${fmtWhen(savedAt)} — chưa gửi học viên`
						: savedKind === "updated"
							? `Đã cập nhật điểm · ${fmtWhen(savedAt)}`
							: `Đã gửi điểm · ${fmtWhen(savedAt)}`}
				</p>
			)}

			<div className="flex flex-col gap-2 sm:flex-row">
				{!isPublished && onSaveDraft && (
					<Button
						type="button"
						variant="outline"
						className="w-full sm:flex-1"
						disabled={!canSaveDraft}
						data-testid="save-draft"
						onClick={() => {
							if (!canSaveDraft) return;
							onSaveDraft({
								scores: partialScores,
								feedback,
							});
						}}
					>
						{savingDraft ? "Đang lưu nháp…" : "Lưu nháp"}
					</Button>
				)}
				<Button
					type="submit"
					className={
						!isPublished && onSaveDraft ? "w-full sm:flex-1" : "w-full"
					}
					data-testid="publish-grade"
					disabled={!complete || isSaving || !canPublish}
					title={!canPublish ? PUBLISH_GRADE_FORBIDDEN_TOOLTIP : undefined}
				>
					{saving
						? isPublished
							? "Đang cập nhật…"
							: "Đang gửi điểm…"
						: isPublished
							? "Cập nhật điểm"
							: "Gửi điểm"}
				</Button>
			</div>
			{!isPublished && aiProcessing && (
				<p className="text-muted-foreground text-xs">
					AI đang chấm nháp — chờ vài giây hoặc nhập đủ 4 tiêu chí để gửi điểm.
				</p>
			)}
			{!isPublished && !complete && canPublish && onSaveDraft && (
				<p
					data-testid="publish-incomplete-hint"
					className="text-muted-foreground text-xs"
				>
					Chọn đủ 4 tiêu chí để gửi điểm cho học viên (có thể Lưu nháp khi chấm
					dang dở).
				</p>
			)}
			{!canPublish && (
				<p
					data-testid="publish-forbidden-hint"
					className="text-center text-muted-foreground text-xs"
				>
					{PUBLISH_GRADE_FORBIDDEN_TOOLTIP}
				</p>
			)}
			{isComm && (
				<CommunicationRubricModal
					open={rubricOpen}
					skill={skill}
					onClose={() => setRubricOpen(false)}
				/>
			)}
		</form>
	);
}
