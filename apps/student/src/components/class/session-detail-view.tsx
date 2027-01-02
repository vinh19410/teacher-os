import { Link } from "@tanstack/react-router";
import {
	RECORDING_RETENTION_DAYS,
	type StudentSessionDetailResponse,
} from "@teacher-os/api/contracts";
import { isSafeMaterialUrl } from "@teacher-os/api/material-contracts";
import {
	BackButtonIcon,
	backButtonVariants,
} from "@teacher-os/ui/components/back-button";
import { buttonVariants } from "@teacher-os/ui/components/button";
import {
	formatRecordingExpiryVN,
	RecordingPlayerModal,
} from "@teacher-os/ui/components/recording-player-modal";
import {
	ArrowLeft,
	ArrowRight,
	BookOpen,
	Calendar,
	ClipboardList,
	Clock,
	FileText,
	PlayCircle,
} from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { ClassAssignmentTable } from "@/components/class/class-assignment-table";
import {
	isLessonEnded,
	LESSON_STATUS,
} from "@/components/class/class-lesson-list";
import { LessonMaterialItemRow } from "@/components/class/lesson-materials";
import {
	LockedSessionBadge,
	MilestoneLockedNotice,
} from "@/components/class/milestone-lock";
import { RecordingPassword } from "@/components/class/recording-password";
import { ZoomJoinButton } from "@/components/class/zoom-join-button";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/cn";
import { examStartMs } from "@/lib/exam-session";
import { isLockedSession } from "@/lib/locked-session";
import {
	getActiveStudentOrgId,
	studentSessionRecordingVideoUrl,
} from "@/lib/repos/student";
import { subscribeActiveStudentOrg } from "@/lib/student-org-storage";
import { collapseTestDeliveries } from "@/lib/test-delivery";
import { formatVietnamDateFromISO } from "@/lib/vietnam-display-date";

export function SessionDetailView({
	detail,
	todayISO,
	now,
	zoomNowMs,
}: {
	detail: StudentSessionDetailResponse;
	todayISO: string;
	now: Date;
	zoomNowMs?: number;
}) {
	useSyncExternalStore(
		subscribeActiveStudentOrg,
		getActiveStudentOrgId,
		getActiveStudentOrgId,
	);
	const [recordingOpen, setRecordingOpen] = useState(false);

	const {
		class: cls,
		session,
		curriculum,
		lectures,
		homeworkMaterials,
		assignments,
	} = detail;
	const isPaused = cls.status === "paused";
	const isLocked = isLockedSession(session);
	const sessionDate = session.date ?? "";
	// Không cho biết đã có đề hay chưa: học viên thấy cùng một câu ở cả hai trường hợp.
	const startMs = examStartMs(detail);
	const examNotStarted = startMs !== null && startMs > now.getTime();
	const isEnded = isLessonEnded(session, now);
	const displayStatus =
		isPaused && session.status === "upcoming"
			? "paused_upcoming"
			: isEnded
				? "ended"
				: session.status;
	const statusInfo = LESSON_STATUS[displayStatus] ?? {
		label: displayStatus,
		variant: "outline" as const,
		badgeClass: "text-muted-foreground",
	};

	const showZoom = displayStatus === "upcoming" && Boolean(session.hasZoom);
	const canShowRecording =
		session.status !== "cancelled" && session.status !== "holiday";
	const hasR2Video =
		canShowRecording &&
		Boolean(sessionDate) &&
		Boolean(session.hasRecordingVideo) &&
		session.recordingStatus !== "expired";
	const safeRecordingUrl =
		canShowRecording &&
		!hasR2Video &&
		session.recordingStatus !== "expired" &&
		session.recordingUrl &&
		isSafeMaterialUrl(session.recordingUrl)
			? session.recordingUrl
			: null;
	const showExpiredRecording =
		canShowRecording &&
		!hasR2Video &&
		!safeRecordingUrl &&
		session.recordingStatus === "expired";
	const showPendingRecording =
		!hasR2Video &&
		!safeRecordingUrl &&
		!showExpiredRecording &&
		session.recordingStatus === "pending" &&
		(isEnded || session.status === "completed" || session.status === "absent");
	const recordingExpiryLabel = hasR2Video
		? formatRecordingExpiryVN(session.recordingExpiresAt)
		: null;

	const formattedDate = sessionDate
		? formatVietnamDateFromISO(sessionDate)
		: "";
	const headingTitle =
		session.topic.trim() ||
		curriculum?.title.trim() ||
		(session.sessionNumber != null && session.sessionNumber > 0
			? `Buổi ${session.sessionNumber}`
			: `Buổi học ${formattedDate}`);
	const secondaryCurriculumTitle =
		session.topic.trim() &&
		curriculum?.title.trim() &&
		session.topic.trim() !== curriculum.title.trim()
			? curriculum.title.trim()
			: null;

	return (
		<div className="space-y-6">
			<div className="min-w-0">
				<Link
					to="/classes/$classId"
					params={{ classId: cls.id }}
					className={backButtonVariants({ className: "min-w-0 max-w-full" })}
				>
					<BackButtonIcon />
					<span className="truncate">Quay lại {cls.name}</span>
				</Link>
			</div>

			{isLocked && <MilestoneLockedNotice />}

			{isPaused && !isLocked && (
				<div
					data-testid="session-paused-banner"
					className="rounded-xl border bg-muted/50 px-5 py-3.5 text-foreground text-sm"
				>
					Lớp đang tạm dừng — lịch buổi học sắp tới tạm hoãn. Bạn vẫn có thể xem
					bài giảng, tài liệu mở rộng và làm bài tập của buổi này.
				</div>
			)}

			{(session.status === "cancelled" || session.status === "holiday") && (
				<div
					data-testid="session-inactive-banner"
					className="rounded-xl border bg-muted/50 px-5 py-3.5 text-foreground text-sm"
				>
					{session.status === "holiday"
						? "Buổi học này rơi vào ngày nghỉ lễ và đã được dời lịch. Tài liệu và đường dẫn lớp học không áp dụng cho ngày này."
						: "Buổi học này đã được huỷ. Tài liệu buổi học và đường dẫn phòng học không còn hiệu lực cho ngày này."}
				</div>
			)}

			{/* Header thông tin buổi học */}
			<header className="rounded-xl border bg-card p-5 text-card-foreground shadow-sm sm:p-6">
				<div className="flex flex-wrap items-center gap-2 text-muted-foreground text-xs">
					{session.sessionNumber != null && session.sessionNumber > 0 && (
						<span className="font-medium text-foreground tabular-nums">
							Buổi {session.sessionNumber}/{session.totalTeachingSessions}
						</span>
					)}
					{curriculum?.moduleTitle && (
						<Badge variant="secondary">{curriculum.moduleTitle}</Badge>
					)}
					{curriculum?.kind === "midterm" && (
						<Badge variant="outline">Thi giữa kỳ</Badge>
					)}
					{curriculum?.kind === "final" && (
						<Badge variant="outline">Thi cuối kỳ</Badge>
					)}
					<Badge variant={statusInfo.variant} className={statusInfo.badgeClass}>
						{statusInfo.label}
					</Badge>
					{isLocked && <LockedSessionBadge />}
				</div>

				<h1 className="mt-2 font-semibold text-2xl text-foreground tracking-tight">
					{headingTitle}
				</h1>
				{secondaryCurriculumTitle && (
					<p className="mt-1 text-muted-foreground text-sm">
						{secondaryCurriculumTitle}
					</p>
				)}

				<div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-muted-foreground text-sm tabular-nums">
					<span className="inline-flex items-center gap-1.5">
						<Calendar aria-hidden="true" className="size-4" />
						{formattedDate}
					</span>
					<span className="inline-flex items-center gap-1.5">
						<Clock aria-hidden="true" className="size-4" />
						{session.time} · {session.dur} phút
					</span>
				</div>

				{(showZoom ||
					hasR2Video ||
					safeRecordingUrl ||
					showExpiredRecording ||
					showPendingRecording) && (
					<div className="mt-4 flex flex-wrap items-center gap-2">
						{showZoom && (
							<ZoomJoinButton
								classId={cls.id}
								date={session.date}
								time={session.time}
								dur={session.dur}
								variant="default"
								size="sm"
								nowMs={zoomNowMs}
							/>
						)}
						{hasR2Video && (
							<button
								type="button"
								onClick={() => setRecordingOpen(true)}
								className={cn(
									buttonVariants({ variant: "outline", size: "sm" }),
									"focus-visible:shadow-[var(--focus-ring)] focus-visible:ring-0",
								)}
							>
								<PlayCircle aria-hidden="true" className="size-3.5" />
								Xem recording
							</button>
						)}
						{hasR2Video && recordingExpiryLabel && (
							<span className="text-muted-foreground text-xs tabular-nums">
								Lưu đến {recordingExpiryLabel}
							</span>
						)}
						{safeRecordingUrl && (
							<a
								href={safeRecordingUrl}
								target="_blank"
								rel="noopener noreferrer"
								className={cn(
									buttonVariants({ variant: "outline", size: "sm" }),
									"focus-visible:shadow-[var(--focus-ring)] focus-visible:ring-0",
								)}
							>
								<PlayCircle aria-hidden="true" className="size-3.5" />
								Xem recording
							</a>
						)}
						{safeRecordingUrl && session.recordingPassword && (
							<RecordingPassword password={session.recordingPassword} />
						)}
						{showExpiredRecording && (
							<Badge variant="outline" className="text-muted-foreground">
								Recording đã hết hạn ({RECORDING_RETENTION_DAYS} ngày)
							</Badge>
						)}
						{showPendingRecording && (
							<Badge variant="outline" className="text-muted-foreground">
								<Clock aria-hidden="true" className="size-3" />
								Đang chờ recording
							</Badge>
						)}
					</div>
				)}
			</header>

			{!isLocked && (
				<>
					{/* Khối 1: Bài giảng */}
					<section
						aria-labelledby="session-lectures-heading"
						data-testid="session-lectures-section"
						className="rounded-xl border bg-card p-5 text-card-foreground shadow-sm sm:p-6"
					>
						<div className="mb-4 flex items-center justify-between gap-2">
							<div className="flex items-center gap-2">
								<BookOpen
									aria-hidden="true"
									className="size-4 text-muted-foreground"
								/>
								<h2
									id="session-lectures-heading"
									className="font-semibold text-base tracking-tight"
								>
									Bài giảng
								</h2>
								<Badge
									variant="secondary"
									aria-hidden="true"
									className="tabular-nums"
								>
									{lectures.length}
								</Badge>
							</div>
						</div>

						{lectures.length === 0 ? (
							<div
								data-testid="session-lectures-empty"
								className="rounded-lg border border-dashed p-5 text-center text-muted-foreground text-sm"
							>
								Chưa có bài giảng nào được đăng cho buổi học này.
							</div>
						) : (
							<ul className="divide-y" aria-label="Danh sách bài giảng">
								{lectures.map((item) => (
									<LessonMaterialItemRow
										key={item.id}
										material={item}
										classId={cls.id}
										date={sessionDate}
										testId="session-lecture-item"
									/>
								))}
							</ul>
						)}
					</section>

					{/* Khối 2: Tài liệu mở rộng */}
					<section
						aria-labelledby="session-extended-materials-heading"
						data-testid="session-extended-materials-section"
						className="rounded-xl border bg-card p-5 text-card-foreground shadow-sm sm:p-6"
					>
						<div className="mb-4 flex items-center justify-between gap-2">
							<div className="flex items-center gap-2">
								<FileText
									aria-hidden="true"
									className="size-4 text-muted-foreground"
								/>
								<h2
									id="session-extended-materials-heading"
									className="font-semibold text-base tracking-tight"
								>
									Tài liệu mở rộng
								</h2>
								<Badge
									variant="secondary"
									aria-hidden="true"
									className="tabular-nums"
								>
									{homeworkMaterials.length}
								</Badge>
							</div>
						</div>

						{homeworkMaterials.length === 0 ? (
							<div
								data-testid="session-extended-materials-empty"
								className="rounded-lg border border-dashed p-5 text-center text-muted-foreground text-sm"
							>
								Chưa có tài liệu mở rộng nào cho buổi học này.
							</div>
						) : (
							<ul className="divide-y" aria-label="Danh sách tài liệu mở rộng">
								{homeworkMaterials.map((item) => (
									<LessonMaterialItemRow
										key={item.id}
										material={item}
										classId={cls.id}
										date={sessionDate}
										testId="session-extended-material-item"
									/>
								))}
							</ul>
						)}
					</section>
				</>
			)}

			{/* Khối 3: Bài tập được giao. Buổi đang khóa chỉ còn bài đã nộp để xem lại. */}
			{(!isLocked || assignments.length > 0) && (
				<section
					aria-labelledby="session-assignments-heading"
					data-testid="session-assignments-section"
					className="rounded-xl border bg-card p-5 text-card-foreground shadow-sm sm:p-6"
				>
					<div className="mb-4 flex items-center justify-between gap-2">
						<div className="flex items-center gap-2">
							<ClipboardList
								aria-hidden="true"
								className="size-4 text-muted-foreground"
							/>
							<h2
								id="session-assignments-heading"
								className="font-semibold text-base tracking-tight"
							>
								Bài tập được giao
							</h2>
							<Badge
								variant="secondary"
								aria-hidden="true"
								className="tabular-nums"
							>
								{collapseTestDeliveries(assignments).length}
							</Badge>
						</div>
					</div>

					{assignments.length === 0 ? (
						<div
							data-testid="session-assignments-empty"
							className="rounded-lg border border-dashed p-5 text-center text-muted-foreground text-sm"
						>
							{examNotStarted
								? "Bài thi sẽ hiện ở đây khi tới giờ bắt đầu buổi."
								: "Chưa có bài tập nào được giao cho buổi học này. Giáo viên có thể giao bài trước hoặc sau buổi học."}
						</div>
					) : (
						<ClassAssignmentTable
							assignments={assignments}
							classType={cls.type}
							todayISO={todayISO}
							nowMs={now.getTime()}
						/>
					)}
				</section>
			)}

			{/* Điều hướng Buổi trước / Buổi tiếp theo */}
			{(detail.prevSessionDate || detail.nextSessionDate) && (
				<nav
					aria-label="Chuyển buổi học"
					className="flex flex-wrap items-center justify-between gap-3 pt-2"
				>
					{detail.prevSessionDate ? (
						<Link
							to="/classes/$classId/sessions/$date"
							params={{ classId: cls.id, date: detail.prevSessionDate }}
							className={cn(
								buttonVariants({ variant: "outline", size: "sm" }),
								"max-w-full",
							)}
						>
							<ArrowLeft aria-hidden="true" className="size-4 shrink-0" />
							<span className="truncate">
								Buổi trước ({formatVietnamDateFromISO(detail.prevSessionDate)})
							</span>
						</Link>
					) : (
						<span />
					)}
					{detail.nextSessionDate && (
						<Link
							to="/classes/$classId/sessions/$date"
							params={{ classId: cls.id, date: detail.nextSessionDate }}
							className={cn(
								buttonVariants({ variant: "outline", size: "sm" }),
								"max-w-full",
							)}
						>
							<span className="truncate">
								Buổi tiếp theo (
								{formatVietnamDateFromISO(detail.nextSessionDate)})
							</span>
							<ArrowRight aria-hidden="true" className="size-4 shrink-0" />
						</Link>
					)}
				</nav>
			)}

			{hasR2Video && recordingOpen && (
				<RecordingPlayerModal
					open={true}
					onClose={() => setRecordingOpen(false)}
					title={`Recording — ${headingTitle}`}
					subtitle={`${formattedDate} · ${session.time}`}
					videoUrl={studentSessionRecordingVideoUrl(cls.id, sessionDate)}
					expiresAt={session.recordingExpiresAt ?? null}
				/>
			)}
		</div>
	);
}

export function SessionNotFound({ classId }: { classId: string }) {
	return (
		<div className="flex flex-col items-center justify-center rounded-xl border bg-card px-6 py-14 text-center shadow-sm">
			<h1 className="font-semibold text-foreground text-xl tracking-tight">
				Không tìm thấy buổi học
			</h1>
			<p className="mt-2 max-w-[44ch] text-muted-foreground text-sm">
				Buổi học này không tồn tại, đã bị dời lịch hoặc bạn chưa tham gia lớp
				này.
			</p>
			<div className="mt-5">
				<Link
					to="/classes/$classId"
					params={{ classId }}
					className={backButtonVariants()}
				>
					<BackButtonIcon />
					Quay lại lớp học
				</Link>
			</div>
		</div>
	);
}
