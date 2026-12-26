import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import {
	SessionAttendanceLink,
	SessionLink,
} from "@/components/today/session-links";
import { SessionZoomButton } from "@/components/today/session-zoom-button";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
	type DashboardClassSession,
	type DashboardFocusState,
	formatDurationVi,
	formatEndTime,
	formatWeekdayLong,
	sessionDateIso,
} from "@/lib/dashboard-from-kernel";
import type { ClassGroup } from "@/lib/mock-data";
import { formatDayMonth } from "@/lib/week-grid";

type FocusWithSession = Extract<
	DashboardFocusState,
	{ session: DashboardClassSession }
>;

function focusLabel(focus: FocusWithSession): string {
	if (focus.kind === "live") {
		return `Đang dạy · còn ${formatDurationVi(focus.minutesLeft)}`;
	}
	if (focus.kind === "next") {
		return `Buổi tiếp theo · bắt đầu sau ${formatDurationVi(focus.minutesUntil)}`;
	}
	const day = focus.isTomorrow ? "Ngày mai" : formatWeekdayLong(focus.day);
	return focus.dateIso
		? `Buổi sắp tới · ${day}, ${formatDayMonth(focus.dateIso)}`
		: `Buổi sắp tới · ${day}`;
}

/** Buổi đang dạy hoặc sắp dạy, kèm mọi thao tác cần để bắt đầu buổi đó. */
export function TodayFocusCard({
	focus,
	todayIso,
	classById,
	joinUrlFor,
	attendancePending,
}: {
	focus: DashboardFocusState;
	todayIso: string;
	classById: (id: string) => ClassGroup | undefined;
	joinUrlFor: (session: DashboardClassSession) => string;
	attendancePending: (session: DashboardClassSession) => boolean;
}) {
	if (!("session" in focus)) {
		return (
			<Card data-testid="today-focus" data-state={focus.kind} className="p-5">
				<h2 className="font-semibold text-lg tracking-tight">
					{focus.kind === "empty"
						? "Chưa có buổi dạy sắp tới"
						: "Đã xong các buổi hôm nay"}
				</h2>
				<p className="mt-1 text-muted-foreground text-sm">
					Chưa có buổi nào được xếp sau hôm nay.
				</p>
				<Link
					to="/schedule"
					className={buttonVariants({ variant: "outline", className: "mt-4" })}
				>
					Xem lịch dạy
				</Link>
			</Card>
		);
	}

	const { session } = focus;
	const cls = classById(session.classId);
	const dateIso = sessionDateIso(session);
	const isToday = focus.kind === "live" || focus.kind === "next";
	const endTime = formatEndTime(session.time, session.dur);
	const details = [
		session.topic.trim(),
		`${session.lessons.length} học viên`,
		cls?.mode?.trim(),
	].filter(Boolean);

	return (
		<Card data-testid="today-focus" data-state={focus.kind} className="p-5">
			<section aria-labelledby="today-focus-title">
				<p className="flex items-center gap-2 font-medium text-muted-foreground text-sm">
					{focus.kind === "live" && (
						<span
							aria-hidden="true"
							className="size-2 shrink-0 rounded-full bg-success"
						/>
					)}
					{focusLabel(focus)}
				</p>
				<h2
					id="today-focus-title"
					className="mt-2 break-words font-semibold text-xl tracking-tight [overflow-wrap:anywhere] md:text-2xl"
				>
					{cls?.name ?? "Lớp"}
				</h2>
				<p className="mt-1 font-medium tabular-nums">
					{endTime ? `${session.time} – ${endTime}` : session.time}
				</p>
				<p className="mt-1 break-words text-muted-foreground text-sm [overflow-wrap:anywhere]">
					{details.join(" · ")}
				</p>
				<div className="mt-5 flex flex-wrap gap-2">
					<SessionLink
						classId={session.classId}
						dateIso={dateIso}
						className={buttonVariants({ variant: "primary" })}
					>
						Vào buổi dạy
						<ArrowRight aria-hidden="true" className="size-4" />
					</SessionLink>
					<SessionZoomButton
						key={`${session.classId}|${dateIso ?? ""}|${session.time}`}
						classId={session.classId}
						dateIso={dateIso}
						joinUrl={joinUrlFor(session)}
						canCreate={cls?.mode === "Online"}
					/>
					{/* Điểm danh chỉ mở từ ngày học, nên buổi của hôm khác không có nút này. */}
					{isToday && (
						<SessionAttendanceLink
							classId={session.classId}
							dateIso={dateIso}
							todayIso={todayIso}
							className={buttonVariants({ variant: "outline" })}
						>
							{attendancePending(session) ? "Điểm danh" : "Sửa điểm danh"}
						</SessionAttendanceLink>
					)}
				</div>
			</section>
		</Card>
	);
}
