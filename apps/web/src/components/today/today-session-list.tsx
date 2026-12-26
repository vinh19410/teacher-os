import { Check } from "lucide-react";
import {
	SessionAttendanceLink,
	SessionLink,
} from "@/components/today/session-links";
import { buttonVariants } from "@/components/ui/button";
import {
	type DashboardClassSession,
	formatEndTime,
	sessionDateIso,
	sessionTimelineState,
} from "@/lib/dashboard-from-kernel";
import type { ClassGroup } from "@/lib/mock-data";

/** Các buổi trong ngày theo giờ; bấm vào dòng nào thì mở đúng buổi đó. */
export function TodaySessionList({
	sessions,
	nowMin,
	todayIso,
	classById,
	attendancePending,
}: {
	sessions: readonly DashboardClassSession[];
	nowMin: number;
	todayIso: string;
	classById: (id: string) => ClassGroup | undefined;
	attendancePending: (session: DashboardClassSession) => boolean;
}) {
	return (
		<section aria-labelledby="today-sessions-title">
			<h2
				id="today-sessions-title"
				className="mb-3 font-semibold text-lg tracking-tight"
			>
				Các buổi hôm nay
			</h2>
			<ol className="divide-y overflow-hidden rounded-xl border bg-card shadow-sm">
				{sessions.map((session) => {
					const className = classById(session.classId)?.name ?? "Lớp";
					const dateIso = sessionDateIso(session);
					const endTime = formatEndTime(session.time, session.dur);
					const state = sessionTimelineState(session, nowMin);
					const pending = attendancePending(session);
					const topic = session.topic.trim();
					return (
						<li
							key={`${session.classId}-${session.time}`}
							data-testid="today-session-row"
							data-state={state}
							className="flex flex-wrap items-center"
						>
							<SessionLink
								classId={session.classId}
								dateIso={dateIso}
								className="flex min-w-0 flex-1 basis-64 items-center gap-4 p-4 outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
							>
								<span className="w-12 shrink-0 text-sm tabular-nums">
									<span className="block font-medium">{session.time}</span>{" "}
									<span className="block text-muted-foreground text-xs">
										{endTime}
									</span>
								</span>
								<span className="min-w-0 flex-1">
									<span className="block break-words font-medium [overflow-wrap:anywhere]">
										{className}
									</span>{" "}
									<span className="block break-words text-muted-foreground text-sm [overflow-wrap:anywhere]">
										{[`${session.lessons.length} học viên`, topic]
											.filter(Boolean)
											.join(" · ")}
									</span>
								</span>
								<SessionState state={state} pending={pending} />
							</SessionLink>
							{pending && state !== "next" && (
								<div className="px-4 pb-4 max-sm:w-full sm:py-4 sm:pl-0">
									<SessionAttendanceLink
										classId={session.classId}
										dateIso={dateIso}
										todayIso={todayIso}
										className={buttonVariants({
											variant: "outline",
											size: "sm",
											className: "max-sm:w-full",
										})}
									>
										Điểm danh
										<span className="sr-only">
											{` ${className} lúc ${session.time}`}
										</span>
									</SessionAttendanceLink>
								</div>
							)}
						</li>
					);
				})}
			</ol>
		</section>
	);
}

function SessionState({
	state,
	pending,
}: {
	state: ReturnType<typeof sessionTimelineState>;
	pending: boolean;
}) {
	if (state === "live") {
		return (
			<span className="inline-flex shrink-0 items-center gap-1.5 font-medium text-success text-xs">
				<span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
				Đang dạy
			</span>
		);
	}
	if (!pending) {
		return (
			<span className="inline-flex shrink-0 items-center gap-1 font-medium text-success text-xs">
				<Check aria-hidden="true" className="size-3.5" />
				Đã điểm danh
			</span>
		);
	}
	if (state === "past") {
		return (
			<span className="inline-flex shrink-0 items-center gap-1.5 font-medium text-warn text-xs">
				<span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
				Chưa điểm danh
			</span>
		);
	}
	return null;
}
