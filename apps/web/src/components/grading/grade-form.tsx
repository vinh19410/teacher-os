import {
	QUIZ_FEEDBACK_MAX,
	type QuizAttemptGrade,
	type QuizGradeInput,
} from "@teacher-os/api/contracts";
import {
	criteriaForSkill,
	criterionLabel,
	formatBand,
	type GradableSkill,
	ieltsOverallBand,
} from "@teacher-os/api/lib/ielts-band";
import { useEffect, useState } from "react";
import { fmtWhen } from "@/components/assignments/assignment-status";
import { BandSlider } from "@/components/grading/band-slider";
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
	initial,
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
	initial: QuizAttemptGrade | null;
	saving: boolean;
	error: string | null;
	savedAt: string | null;
	savedKind?: "draft" | "published" | "updated";
	onSave(input: QuizGradeInput): void;
	/** Band tổng sống đẩy lên PageHead của route — form chỉ tính, không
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
	const [scores, setScores] = useState<Record<string, number | null>>(() =>
		Object.fromEntries(keys.map((key) => [key, initial?.scores[key] ?? null])),
	);
	const [feedback, setFeedback] = useState(initial?.feedback ?? "");
	const isSaving = saving || Boolean(savingDraft);

	const complete = keys.every((key) => scores[key] !== null);
	const values = complete ? keys.map((key) => scores[key] as number) : [];
	const overallText = complete ? formatBand(ieltsOverallBand(values)) : "—";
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

	// Band tổng sống lên PageHead qua callback — route là nơi render con số.
	useEffect(() => {
		onOverallChange?.(overallText);
	}, [onOverallChange, overallText]);

	return (
		<form
			data-testid="grade-form"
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
			{hasExistingDraft && !isPublished && (
				<p
					data-testid="draft-status-banner"
					role="status"
					className="rounded-md border border-warn/40 bg-warn-soft px-3 py-2 text-foreground text-xs"
				>
					Bản nháp đã lưu — tạm chưa gửi điểm cho học viên.
				</p>
			)}
			{keys.map((key) => (
				<Field key={key} label={criterionLabel(skill, key, part)}>
					<BandSlider
						id={`grade-${key}`}
						value={scores[key]}
						disabled={isSaving}
						onChange={(band) => {
							if (!isSaving) setScores((prev) => ({ ...prev, [key]: band }));
						}}
					/>
				</Field>
			))}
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
		</form>
	);
}
