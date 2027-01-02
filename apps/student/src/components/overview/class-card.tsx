import { Link } from "@tanstack/react-router";
import {
	type ClassType,
	classTypeUsesBand,
	type StudentAssignment,
	type StudentClass,
} from "@teacher-os/api/contracts";
import { formatSchedule } from "@teacher-os/api/format-schedule";
import { vietnamTodayISO } from "@teacher-os/api/vietnam-date";
import { LockedSessionBadge } from "@/components/class/milestone-lock";
import { TeacherAvatar } from "@/components/class/teacher-avatar";
import { ZoomJoinButton } from "@/components/class/zoom-join-button";
import { AssignmentLink } from "@/components/overview/assignment-link";
import { deriveAssignmentStatus } from "@/lib/assignment-status";
import { cn } from "@/lib/cn";
import { collapseTestDeliveries, testProgressLabel } from "@/lib/test-delivery";
import { formatVietnamDateFromISO } from "@/lib/vietnam-display-date";

export interface ClassCardProps {
	cls: StudentClass;
	/** Gọi khi học viên bấm "Tham gia lớp" với enrollment đang 'invited'. */
	onAccept?: (enrollmentId: string) => void;
	/** Disable nút xác nhận khi request đang bay. */
	accepting?: boolean;
	/** Bài tập của riêng lớp này (trang Lớp học) — vắng mặt thì ẩn bảng. */
	assignments?: StudentAssignment[];
	todayISO?: string;
	nowMs?: number;
	/** Chỉ dùng trong unit test để cố định đồng hồ cục bộ cho ZoomJoinButton. */
	zoomNowMs?: number;
}

export function ClassCard({
	cls,
	onAccept,
	accepting = false,
	assignments,
	todayISO,
	nowMs,
	zoomNowMs,
}: ClassCardProps) {
	const isInvited = cls.enrollmentStatus === "invited";
	const isPaused = cls.status === "paused";

	let nextSessionText = isPaused
		? "Lớp đang tạm dừng"
		: "Chưa có lịch buổi tới";
	if (!isPaused && cls.nextSession?.date) {
		const formattedDate = formatVietnamDateFromISO(cls.nextSession.date);
		const time = cls.nextSession.time ? ` · ${cls.nextSession.time}` : "";
		const topic = cls.nextSession.topic ? ` · ${cls.nextSession.topic}` : "";
		nextSessionText = `Buổi tới: ${formattedDate}${time}${topic}`;
	}

	return (
		<div
			data-testid="class-card"
			className={cn(
				CARD_CLASS,
				isInvited && "border-dashed",
				!isInvited && "relative focus-within:shadow-[var(--focus-ring)]",
			)}
		>
			<div>
				<ClassBadges cls={cls} />

				<h3 className="mt-3 font-semibold text-foreground text-lg leading-snug tracking-tight">
					{isInvited ? (
						cls.name
					) : (
						// Stretched link: lớp phủ `after:` làm cả card bấm được, còn
						// accessible name là tên lớp và phần còn lại của card vẫn
						// được trình đọc màn hình đọc như nội dung thường.
						<Link
							to="/classes/$classId"
							params={{ classId: cls.id }}
							className="after:absolute after:inset-0 after:rounded-xl focus-visible:shadow-none focus-visible:outline-none"
						>
							{cls.name}
						</Link>
					)}
				</h3>

				{cls.schedule && (
					<p className="mt-1.5 font-mono text-muted-foreground text-xs">
						{formatSchedule(cls.schedule)}
					</p>
				)}

				{cls.teacher && (
					<div className="mt-3 flex min-w-0 items-center gap-2.5">
						<TeacherAvatar
							key={cls.teacher.image}
							teacher={cls.teacher}
							size="sm"
						/>
						<p className="min-w-0 break-words text-[13px] text-muted-foreground leading-[1.3]">
							<span>Giáo viên: </span>
							<span className="text-foreground">{cls.teacher.name}</span>
						</p>
					</div>
				)}
			</div>

			<div className="mt-5 border-border border-t pt-4">
				{isInvited ? (
					<>
						<p className="text-muted-foreground text-xs leading-normal">
							{isPaused
								? "Lớp đang tạm dừng — chưa thể tham gia"
								: "Giáo viên đã mời bạn vào lớp. Xác nhận tham gia để bắt đầu khóa học và nhận lịch buổi học."}
						</p>
						<button
							type="button"
							disabled={accepting || !onAccept || isPaused}
							onClick={() => {
								if (isPaused) return;
								onAccept?.(cls.enrollmentId);
							}}
							className="mt-3 flex h-10 w-full cursor-pointer items-center justify-center rounded-md bg-primary font-medium text-primary-foreground text-sm transition-colors duration-150 hover:bg-primary/90 focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none active:scale-[0.99] disabled:pointer-events-none disabled:opacity-40"
						>
							{accepting ? "Đang xử lý…" : "Tham gia lớp"}
						</button>
					</>
				) : (
					<>
						<ClassProgress cls={cls} />

						<p className="mt-3 truncate font-mono text-foreground text-xs">
							{nextSessionText}
						</p>
						{!isPaused && cls.nextSession?.locked && (
							<LockedSessionBadge className="mt-2" />
						)}

						{!isPaused &&
							cls.nextSession &&
							Boolean(cls.nextSession.hasZoom ?? cls.nextSession.joinUrl) && (
								<ZoomJoinButton
									classId={cls.id}
									date={cls.nextSession.date}
									time={cls.nextSession.time}
									dur={cls.nextSession.dur}
									variant="default"
									size="default"
									iconClassName="size-4"
									className="relative z-10 mt-3 w-full"
									nowMs={zoomNowMs}
								/>
							)}
					</>
				)}
			</div>

			{assignments !== undefined && assignments.length > 0 && (
				<ClassCardAssignments
					assignments={assignments}
					classType={cls.type}
					todayISO={todayISO}
					nowMs={nowMs}
				/>
			)}
		</div>
	);
}

/** Bảng bài tập của lớp (design ClassPage): Assignment | Hạn | Trạng thái,
 * hàng dẫn về take/review screen. Chỉ vẽ khi caller truyền dữ liệu. */
function ClassCardAssignments({
	assignments,
	classType,
	todayISO,
	nowMs,
}: {
	assignments: StudentAssignment[];
	classType?: ClassType;
	todayISO?: string;
	nowMs?: number;
}) {
	const effectiveNowMs = nowMs ?? Date.now();
	const effectiveTodayISO =
		todayISO ?? vietnamTodayISO(new Date(effectiveNowMs));
	return (
		<div className="mt-4">
			<h4 className="font-mono text-[10px] text-muted-foreground uppercase tracking-[0.15em]">
				Bài tập
			</h4>
			<div className="@container mt-2 divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
				{collapseTestDeliveries(assignments).map((assignment) => {
					const derived = deriveAssignmentStatus(
						assignment,
						effectiveTodayISO,
						effectiveNowMs,
						{
							hideBandScore: !classTypeUsesBand(
								assignment.classType ?? classType,
							),
						},
					);
					const row = (
						<div
							key={assignment.id}
							className="flex @md:flex-row flex-col @md:flex-wrap @md:items-center @md:justify-between gap-1.5 @md:gap-x-3 @md:gap-y-1.5 @md:px-4 px-3 py-2.5"
						>
							<div className="min-w-0 @md:flex-1 @md:basis-48">
								<span className="wrap-anywhere block @md:truncate font-medium text-[13px] text-foreground leading-snug">
									{assignment.title}
								</span>
								{assignment.test && (
									<span className="mt-0.5 block truncate font-normal text-[11px] text-muted-foreground">
										{testProgressLabel(assignment.test)}
									</span>
								)}
							</div>
							<div className="flex min-w-0 max-w-full flex-wrap items-center @md:justify-end justify-between @md:gap-x-3 gap-x-2 gap-y-1">
								{derived.dueText ? (
									<span className="wrap-anywhere min-w-0 max-w-full font-mono text-[11px] text-muted-foreground tabular-nums">
										{derived.dueText}
									</span>
								) : null}
								<span
									className={cn(
										"wrap-anywhere inline-block max-w-full rounded-xl px-2 py-0.5 text-left font-mono text-[9px] uppercase leading-snug tracking-[0.08em]",
										derived.badgeClass,
									)}
								>
									{derived.statusLabel}
								</span>
							</div>
						</div>
					);
					if (assignment.source !== "class_assignment") return row;
					return (
						<AssignmentLink
							key={assignment.id}
							entry={assignment}
							className="block transition-colors hover:bg-muted/50 hover:text-primary"
						>
							{row}
						</AssignmentLink>
					);
				})}
			</div>
		</div>
	);
}

const CARD_CLASS =
	"flex flex-col justify-between rounded-xl border bg-card p-5 shadow-sm";

/** Chip trạng thái kiểu design `Tag`: pill mono 10px uppercase, nền muted; hot =
 * nền primary đặc (chờ kích hoạt cần hành động của học viên). */
export function ClassBadges({ cls }: { cls: StudentClass }) {
	return (
		<div className="flex flex-wrap items-center gap-2">
			{classTypeUsesBand(cls.type) && cls.level && <Tag>{cls.level}</Tag>}
			{cls.mode && <Tag>{cls.mode}</Tag>}
			{cls.status === "paused" && <Tag>Tạm dừng</Tag>}
			{cls.enrollmentStatus === "invited" && <Tag hot>Chờ kích hoạt</Tag>}
		</div>
	);
}

/** Tag theo design `lib/ui.tsx`: pill mono 10px uppercase; hot = nền primary,
 * success = `bg-secondary` (badge "Đã thanh toán" theo DESIGN.md). */
export function Tag({
	children,
	hot = false,
	success = false,
}: {
	children: React.ReactNode;
	hot?: boolean;
	success?: boolean;
}) {
	return (
		<span
			className={cn(
				"inline-block rounded-full px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.08em]",
				hot
					? "bg-primary font-medium text-primary-foreground"
					: success
						? "bg-secondary text-foreground"
						: "bg-muted text-foreground",
			)}
		>
			{children}
		</span>
	);
}

export function ClassProgress({ cls }: { cls: StudentClass }) {
	const progressPercent =
		cls.sessionsTotal > 0
			? Math.min(100, Math.round((cls.sessionsDone / cls.sessionsTotal) * 100))
			: 0;
	return (
		<>
			<div className="flex items-center justify-between text-xs">
				<span className="text-muted-foreground">Tiến độ khóa học</span>
				<span className="font-medium font-mono text-foreground tabular-nums">
					Buổi {cls.sessionsDone}/{cls.sessionsTotal}
				</span>
			</div>
			<div
				aria-hidden="true"
				className="mt-2 h-1 w-full overflow-hidden rounded-full bg-muted"
			>
				<div
					className="h-full rounded-full bg-foreground transition-all duration-300"
					style={{ width: `${progressPercent}%` }}
				/>
			</div>
		</>
	);
}
