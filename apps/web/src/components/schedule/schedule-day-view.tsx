import { isClassScopedRole } from "@teacher-os/auth/role";
import { Video } from "lucide-react";
import { useMemo } from "react";
import { classBlockClass } from "@/components/schedule/class-block";
import type { ClassSessionModalRef } from "@/components/schedule/class-session-modal";
import { HolidayCalendarCard } from "@/components/schedule/holiday-calendar-card";
import { OrgEventChip } from "@/components/schedule/org-event-chip";
import { Card } from "@/components/ui/card";
import { classColorIndex } from "@/lib/class-color";
import type { Lesson, LessonStatus } from "@/lib/mock-data";
import type { KernelSlice } from "@/lib/repos/kernel";
import {
	buildDayAgenda,
	DAY_PERIOD_META,
	type DayAgendaItem,
	groupDayAgendaByPeriod,
} from "@/lib/schedule-day";
import { formatDayLabel, isoDayNumber } from "@/lib/week-grid";

function daySessionStatusBadge(
	status: LessonStatus,
	projected: boolean,
	rows: readonly Lesson[],
	dateISO: string | null,
): { label: string; className: string } | null {
	if (projected) return null;
	if (status === "cancelled") {
		return {
			label: "Đã hủy",
			className: "border-destructive/30 bg-destructive/10 text-destructive",
		};
	}
	if (status === "holiday") {
		return {
			label: "Nghỉ lễ",
			className: "border-warn/30 bg-warn/10 text-warn",
		};
	}
	// Lớp legacy (dateISO === null) gom rows của toàn bộ các tuần vào chung
	// 1 bucket -> chỉ suy luận chi tiết từ rows khi buổi là dated (dateISO !== null).
	if (dateISO !== null) {
		const activeRows = rows.filter(
			(r) => r.status !== "cancelled" && r.status !== "holiday",
		);
		const markedRows = activeRows.filter(
			(r) => r.status === "completed" || r.status === "absent",
		);
		if (markedRows.length > 0) {
			const absentCount = markedRows.filter(
				(r) => r.status === "absent",
			).length;
			if (markedRows.length === activeRows.length) {
				if (absentCount === activeRows.length) {
					return {
						label: "Vắng mặt",
						className: "border-warn/30 bg-warn/10 text-warn",
					};
				}
				if (absentCount > 0) {
					return {
						label: "Đã điểm danh (có vắng)",
						className: "border-warn/30 bg-warn/10 text-warn",
					};
				}
				return {
					label: "Đã điểm danh",
					className: "border-success/30 bg-success/10 text-success",
				};
			}
			return {
				label: "Đang điểm danh",
				className: "border-warn/30 bg-warn/10 text-warn",
			};
		}
	}
	if (status === "completed") {
		return {
			label: "Đã điểm danh",
			className: "border-success/30 bg-success/10 text-success",
		};
	}
	if (status === "absent") {
		return {
			label: "Vắng mặt",
			className: "border-warn/30 bg-warn/10 text-warn",
		};
	}
	return {
		label: "Chưa điểm danh",
		className: "border-border bg-muted text-muted-foreground",
	};
}

/**
 * View Ngày (#948): tổ chức 3 khung giờ Sáng (<12:00), Trưa / Chiều (12:00–17:59),
 * Tối (≥18:00) kèm header tóm tắt ngày và thẻ ca giàu ngữ cảnh (sĩ số, mode,
 * thời lượng, trạng thái điểm danh, Zoom). Bấm ca mở ClassSessionModal.
 */
export function ScheduleDayView({
	data,
	dateISO,
	onOpenSession,
	showEmptyDayNotice = true,
}: {
	data: KernelSlice;
	dateISO: string;
	onOpenSession: (session: ClassSessionModalRef) => void;
	showEmptyDayNotice?: boolean;
}) {
	const items = useMemo(() => buildDayAgenda(data, dateISO), [data, dateISO]);
	const grouped = useMemo(() => groupDayAgendaByPeriod(items), [items]);
	const classById = useMemo(() => {
		const map = new Map<string, KernelSlice["classes"][number]>();
		for (const cls of data.classes) map.set(cls.id, cls);
		return map;
	}, [data.classes]);
	const meetingKeys = useMemo(() => {
		const set = new Set<string>();
		for (const m of data.sessionMeetings ?? []) {
			if (m.joinUrl) set.add(`${m.classId}|${m.date}`);
		}
		return set;
	}, [data.sessionMeetings]);

	const sessionCount = items.filter((item) => item.kind === "lesson").length;
	const eventCount = items.filter((item) => item.kind === "event").length;

	return (
		<div
			className="space-y-3"
			data-testid="schedule-day-agenda"
			data-date={dateISO}
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<h2 className="font-medium text-foreground text-sm">
					{formatDayLabel(dateISO)}
				</h2>
				{(sessionCount > 0 || eventCount > 0) && (
					<span className="text-muted-foreground text-xs tabular-nums">
						{sessionCount} ca học
						{eventCount > 0 ? ` · ${eventCount} sự kiện` : ""}
					</span>
				)}
			</div>

			{showEmptyDayNotice && items.length === 0 ? (
				<Card variant="white" className="p-6 text-center">
					<p className="text-muted-foreground text-sm">
						Không có ca học hay sự kiện nào trong ngày này.
					</p>
				</Card>
			) : (
				<>
					{grouped.holidays.map((item: DayAgendaItem) =>
						item.kind === "holiday" ? (
							<HolidayCalendarCard
								key={item.id}
								full
								name={item.name}
								fromDate={item.fromDate}
								toDate={item.toDate}
							/>
						) : null,
					)}

					<div className="space-y-3">
						{DAY_PERIOD_META.map((period) => {
							const periodItems = grouped.periods[period.id];
							return (
								<section
									key={period.id}
									data-testid={`schedule-day-period-${period.id}`}
									aria-label={`${period.label} (${period.rangeLabel})`}
									className="rounded-xl border border-border bg-card p-3 shadow-xs"
								>
									<div className="mb-2 flex items-center justify-between gap-2 border-border/60 border-b pb-1.5">
										<div className="flex items-baseline gap-2">
											<h3 className="font-semibold text-foreground text-xs uppercase tracking-wide">
												{period.label}
											</h3>
											<span className="text-[11px] text-muted-foreground tabular-nums">
												{period.rangeLabel}
											</span>
										</div>
										<span
											aria-hidden="true"
											className="rounded-full bg-muted px-2 py-0.5 font-medium text-[11px] text-muted-foreground tabular-nums"
										>
											{periodItems.length}
										</span>
									</div>

									{periodItems.length === 0 ? (
										<p className="py-1 text-muted-foreground text-xs">
											{period.emptyText}
										</p>
									) : (
										<div className="space-y-2">
											{periodItems.map((item) => {
												if (item.kind === "event") {
													return (
														<OrgEventChip
															key={item.id}
															event={eventOf(data, item.id)}
															canDelete={!isClassScopedRole(data.viewer?.role)}
														/>
													);
												}
												const cls = classById.get(item.classId);
												const className = cls?.name ?? "Lớp học";
												const projected = item.rows.length === 0;
												const hasZoom =
													cls?.mode === "Online" &&
													(item.rows.some((r) => Boolean(r.zoom)) ||
														(item.dateISO !== null &&
															meetingKeys.has(
																`${item.classId}|${item.dateISO}`,
															)));
												const statusBadge = daySessionStatusBadge(
													item.status,
													projected,
													item.rows,
													item.dateISO,
												);
												const block = (
													<>
														<div className="flex shrink-0 flex-col items-start">
															<span className="font-medium text-foreground text-xs tabular-nums">
																{item.time}
															</span>
															<span className="text-[11px] text-muted-foreground tabular-nums">
																→ {item.endTime}
															</span>
															{item.dur > 0 && (
																<span className="text-[10px] text-muted-foreground tabular-nums">
																	{item.dur} phút
																</span>
															)}
														</div>
														<div className="min-w-0 flex-1">
															<div className="flex flex-wrap items-center justify-between gap-1.5">
																<div
																	className={`break-words font-semibold text-sm ${
																		item.status === "completed" ||
																		item.status === "cancelled"
																			? "line-through decoration-muted-foreground"
																			: ""
																	}`}
																>
																	{className}
																</div>
																{statusBadge && (
																	<span
																		className={`rounded-md border px-1.5 py-0.5 font-medium text-[10px] ${statusBadge.className}`}
																	>
																		{statusBadge.label}
																	</span>
																)}
															</div>
															<div className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
																<span className="rounded border border-border bg-background px-1.5 py-px">
																	{item.type}
																</span>
																{cls?.mode && (
																	<span className="rounded border border-border bg-background px-1.5 py-px">
																		{cls.mode}
																	</span>
																)}
																{!projected && (
																	<span className="tabular-nums">
																		{item.students} HV
																	</span>
																)}
																{hasZoom && (
																	<span className="inline-flex items-center gap-0.5 text-primary">
																		<Video
																			aria-hidden="true"
																			className="size-3"
																		/>
																		<span>Zoom</span>
																	</span>
																)}
																{projected ? (
																	<span>Dự kiến · chưa có học viên</span>
																) : (
																	item.topic && (
																		<span className="max-w-full truncate">
																			· {item.topic}
																		</span>
																	)
																)}
															</div>
														</div>
													</>
												);
												return projected ? (
													<div
														key={item.id}
														title="Buổi dự kiến từ lịch lớp — chưa có học viên"
														className={`lesson-block flex w-full min-w-0 items-start gap-3 rounded-lg border border-border border-l-3 border-l-solid px-3 py-2 opacity-75 ${classBlockClass(item.classId)}`}
														data-class-color={classColorIndex(item.classId)}
													>
														{block}
													</div>
												) : (
													<button
														type="button"
														key={item.id}
														onClick={() =>
															onOpenSession({
																classId: item.classId,
																dateISO: item.dateISO,
																// Dated lẫn legacy đều quy về thứ của ngày đang xem.
																day: isoDayNumber(dateISO),
																time: item.time,
																columnDateISO: dateISO,
															})
														}
														className={`lesson-block flex w-full min-w-0 cursor-pointer items-start gap-3 rounded-lg border border-border border-l-3 border-l-solid px-3 py-2 text-left transition-colors hover:bg-muted/50 ${classBlockClass(item.classId)} ${
															item.status === "completed"
																? "opacity-60"
																: item.status === "cancelled"
																	? "opacity-35"
																	: ""
														}`}
														data-class-color={classColorIndex(item.classId)}
													>
														{block}
													</button>
												);
											})}
										</div>
									)}
								</section>
							);
						})}
					</div>
				</>
			)}
		</div>
	);
}

/** Org events là nguồn của item event trong agenda — lookup theo id. */
function eventOf(data: KernelSlice, id: string) {
	const event = data.events.find((event) => event.id === id);
	if (!event) {
		throw new Error(`org event ${id} missing from snapshot`);
	}
	return event;
}
