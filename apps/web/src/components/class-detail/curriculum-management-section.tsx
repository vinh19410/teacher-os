import {
	classTypeUsesBand,
	type KernelAbsenceShiftRow,
	type KernelEnrollmentRow,
} from "@teacher-os/api/contracts";
import { computeSessionSyncDrift } from "@teacher-os/api/curriculum-session-sync";
import {
	canManageClassSessions,
	isClassScopedRole,
} from "@teacher-os/auth/role";
import { useId, useMemo, useState } from "react";

import { ImportSyllabusModal } from "@/components/modals/import-syllabus-modal";
import { LONG_CTA_WRAP_CLASS } from "@/components/modals/session-sync-preview-panel";
import { SyncClassSessionsModal } from "@/components/modals/sync-class-sessions-modal";
import { SyncCurriculumModal } from "@/components/modals/sync-curriculum-modal";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import type { ClassSessionLesson } from "@/lib/class-sessions";
import { useData } from "@/lib/data-store";
import {
	CLASS_TYPE_LABELS,
	type ClassGroup,
	type ClassSessionItem,
} from "@/lib/mock-data";
import {
	filterActiveClassAbsenceShifts,
	filterActiveClassLessons,
} from "@/lib/repos/curriculum-session-sync";
import {
	useClassCurriculum,
	useClassCurriculumSyncState,
	useTemplates,
} from "@/lib/repos/use-syllabus";
import type { DirectKernelAction } from "@/lib/use-direct-kernel-action";
import { todayISOVietnam } from "@/lib/week-grid";

export interface CurriculumManagementSectionProps {
	cls: ClassGroup;
	hasRealSessions?: boolean;
	lessons?: ClassSessionLesson[];
	classSessions?: ClassSessionItem[];
	enrollments?: KernelEnrollmentRow[];
	absenceShifts?: KernelAbsenceShiftRow[];
	isPaused?: boolean;
	canSyncSessions?: boolean;
	run: DirectKernelAction["run"];
	isPending: DirectKernelAction["isPending"];
	busy: boolean;
}

function buildDriftMessage(
	drift: ReturnType<typeof computeSessionSyncDrift>,
	cls: ClassGroup,
	totalLessons: number,
): string {
	const parts: string[] = [];
	if (drift.countMismatch) {
		if (drift.hasRealSessions) {
			parts.push(
				`Lịch buổi học thực tế (${drift.currentTeachingCount} buổi) chưa khớp giáo trình (${totalLessons} bài)`,
			);
		} else {
			parts.push(
				`Số buổi dự kiến (${cls.sessionsTotal} buổi) chưa khớp giáo trình (${totalLessons} bài)`,
			);
		}
	}
	if (drift.pastUpcomingCount > 0) {
		parts.push(
			`${drift.pastUpcomingCount} buổi đã qua ngày chưa đánh dấu Đã học`,
		);
	}
	if (drift.lessonStatusMismatch) {
		parts.push("Tiến độ bài giáo trình chưa khớp số buổi đã học");
	}
	return `${parts.join(" · ")}.`;
}

/**
 * Issue #221: curriculum assignment + sync controls for the class detail tab.
 */
export function CurriculumManagementSection({
	cls,
	hasRealSessions,
	lessons = [],
	classSessions = [],
	enrollments,
	absenceShifts,
	isPaused,
	canSyncSessions,
	run,
	isPending,
	busy,
}: CurriculumManagementSectionProps) {
	const reasonId = useId();
	const { data } = useData();
	const sy = useClassCurriculum(cls.id);
	const syncState = useClassCurriculumSyncState(cls.id);
	const templates = useTemplates();
	const [importOpen, setImportOpen] = useState(false);
	const [syncOpen, setSyncOpen] = useState(false);
	const [syncSourceMode, setSyncSourceMode] = useState<"source" | "replace">(
		"source",
	);
	const [syncSessionsOpen, setSyncSessionsOpen] = useState(false);
	const [confirmRemoveOpen, setConfirmRemoveOpen] = useState(false);

	const effectiveIsPaused = isPaused ?? cls.status === "paused";
	const effectiveCanSyncSessions =
		canSyncSessions ?? canManageClassSessions(data.viewer?.role ?? "teacher");
	// Giáo trình gốc và việc gắn giáo trình cho lớp do chủ trung tâm quản lý.
	const canManageTemplate = !isClassScopedRole(data.viewer?.role);
	const effectiveEnrollments = enrollments ?? data.enrollments;

	const activeLessons = useMemo(
		() =>
			filterActiveClassLessons({
				classId: cls.id,
				lessons,
				enrollments: effectiveEnrollments,
			}),
		[cls.id, effectiveEnrollments, lessons],
	);

	const activeAbsenceShifts = useMemo(
		() =>
			filterActiveClassAbsenceShifts({
				classId: cls.id,
				absenceShifts: absenceShifts ?? data.absenceShifts,
				enrollments: effectiveEnrollments,
			}),
		[absenceShifts, cls.id, data.absenceShifts, effectiveEnrollments],
	);

	const drift = useMemo(() => {
		const curriculumLessons = sy
			? sy.modules.flatMap((m) => m.lessons.map((l) => ({ status: l.status })))
			: [];
		return computeSessionSyncDrift({
			schedulingMode: cls.schedulingMode ?? "auto",
			schedule: cls.schedule,
			startDate: cls.startDate,
			sessionsTotal: cls.sessionsTotal,
			lessons: activeLessons.map((l) => ({
				id: l.id,
				date: l.date ?? null,
				time: l.time,
				dur: l.dur,
				status: l.status,
				attendance: l.attendance,
				attendanceNote: l.attendanceNote,
			})),
			classSessionsCount: classSessions.length,
			curriculumLessons,
			absenceShifts: activeAbsenceShifts,
			nowMs: Date.now(),
			todayVN: todayISOVietnam(),
		});
	}, [activeAbsenceShifts, activeLessons, classSessions.length, cls, sy]);

	const ctaDisabledReason = effectiveIsPaused
		? "Lớp đang tạm dừng — mở lại lớp để đồng bộ buổi học."
		: !effectiveCanSyncSessions
			? "Chỉ giáo viên phụ trách hoặc quản trị viên mới có quyền đồng bộ buổi học."
			: null;

	return (
		<div>
			{sy ? (
				<>
					<div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
						<div className="min-w-0 flex-1">
							<div className="break-words font-semibold text-sm">{sy.name}</div>
							<div className="text-muted-foreground text-xs tabular-nums">
								{[
									classTypeUsesBand(cls.type) && classTypeUsesBand(sy.type)
										? sy.level.trim()
										: "",
									sy.skills.length > 0
										? sy.skills.join(", ")
										: CLASS_TYPE_LABELS[sy.type],
									`${sy.totalLessons} buổi`,
								]
									.filter(Boolean)
									.join(" · ")}
							</div>
							{canManageTemplate && syncState.kind !== "no-curriculum" ? (
								<div className="mt-1 flex items-center gap-1.5 text-muted-foreground text-xs">
									{syncState.kind === "synced" ? (
										<>
											<span
												aria-hidden="true"
												className="size-2 shrink-0 rounded-full bg-[var(--success)]"
											/>
											<span>Đã đồng bộ với template gốc</span>
										</>
									) : syncState.kind === "out-of-sync" ? (
										<>
											<span
												aria-hidden="true"
												className="size-2 shrink-0 rounded-full bg-[var(--warn)]"
											/>
											<span>Có thay đổi so với template gốc</span>
										</>
									) : (
										<>
											<span
												aria-hidden="true"
												className="size-2 shrink-0 rounded-full bg-[var(--warn)]"
											/>
											<span>Template gốc đã bị xóa</span>
										</>
									)}
								</div>
							) : null}
						</div>
						<div className="flex flex-wrap items-center gap-2 sm:shrink-0">
							{!canManageTemplate ? null : syncState.kind ===
								"missing-source-template" ? (
								<Button
									variant="outline"
									size="sm"
									disabled={busy}
									onClick={() => {
										setSyncSourceMode("replace");
										setSyncOpen(true);
									}}
								>
									Đồng bộ từ template khác
								</Button>
							) : (
								<>
									<Button
										variant="outline"
										size="sm"
										disabled={busy || syncState.kind === "synced"}
										onClick={() => {
											setSyncSourceMode("source");
											setSyncOpen(true);
										}}
									>
										Đồng bộ lại
									</Button>
									<Button
										variant="outline"
										size="sm"
										data-testid="curriculum-change-template-btn"
										disabled={busy || templates.length === 0}
										onClick={() => {
											setSyncSourceMode("replace");
											setSyncOpen(true);
										}}
									>
										Đổi template
									</Button>
								</>
							)}
							{drift.supported &&
							!drift.hasSessionDrift &&
							drift.hasRealSessions &&
							!effectiveIsPaused &&
							effectiveCanSyncSessions ? (
								<Button
									variant="outline"
									size="sm"
									data-testid="curriculum-sync-sessions-btn"
									disabled={busy}
									onClick={() => setSyncSessionsOpen(true)}
								>
									Đồng bộ buổi học
								</Button>
							) : null}
							{canManageTemplate && (
								<Button
									variant="secondary"
									size="sm"
									disabled={busy}
									onClick={() => setConfirmRemoveOpen(true)}
								>
									Gỡ giáo trình
								</Button>
							)}
						</div>
					</div>

					{drift.supported && drift.hasSessionDrift ? (
						<div
							data-testid="curriculum-session-sync-banner"
							className="mt-3 flex flex-col gap-2.5 rounded-md border border-warn/40 bg-warn-soft px-3.5 py-2.5 text-foreground sm:flex-row sm:items-center sm:justify-between sm:gap-3"
						>
							<div className="flex min-w-0 flex-1 items-start gap-2 sm:items-center">
								<span
									aria-hidden="true"
									className="mt-1 size-2 shrink-0 rounded-full bg-[var(--warn)] sm:mt-0"
								/>
								<div className="min-w-0 flex-1">
									<p className="break-words text-xs tabular-nums leading-relaxed">
										{buildDriftMessage(drift, cls, sy.totalLessons)}
									</p>
									{ctaDisabledReason ? (
										<p
											id={reasonId}
											className="mt-0.5 text-muted-foreground text-xs"
										>
											{ctaDisabledReason}
										</p>
									) : null}
								</div>
							</div>
							<Button
								variant="outline"
								size="sm"
								className={LONG_CTA_WRAP_CLASS}
								aria-describedby={ctaDisabledReason ? reasonId : undefined}
								disabled={
									busy || effectiveIsPaused || !effectiveCanSyncSessions
								}
								onClick={() => setSyncSessionsOpen(true)}
							>
								Đồng bộ buổi học theo giáo trình
							</Button>
						</div>
					) : !drift.supported && cls.sessionsTotal !== sy.totalLessons ? (
						<p className="mt-2 text-muted-foreground text-xs">
							{drift.unsupportedReason === "manual"
								? "Lớp đang dùng lịch thủ công nên không tự đồng bộ buổi học theo giáo trình."
								: "Lịch học dạng cũ hoặc chưa đủ ngày khai giảng/khung giờ nên không thể tự đồng bộ buổi học."}
						</p>
					) : null}
				</>
			) : (
				<div className="rounded-lg border border-dashed p-6 text-center">
					<p className="text-muted-foreground text-sm">
						{canManageTemplate
							? "Lớp chưa có giáo trình. Nhập một bản sao từ template — chỉnh sửa trên lớp không ảnh hưởng template hay lớp khác."
							: "Lớp chưa có giáo trình. Chủ trung tâm sẽ gắn giáo trình cho lớp."}
					</p>
					{canManageTemplate && (
						<Button
							size="sm"
							className="mt-4"
							onClick={() => setImportOpen(true)}
						>
							Nhập từ template
						</Button>
					)}
				</div>
			)}

			<ImportSyllabusModal
				key={`import-${cls.id}`}
				open={importOpen}
				onClose={() => setImportOpen(false)}
				classId={cls.id}
			/>
			<SyncCurriculumModal
				key={`sync-${cls.id}`}
				open={syncOpen}
				onClose={() => setSyncOpen(false)}
				classId={cls.id}
				hasRealSessions={hasRealSessions}
				initialSourceMode={syncSourceMode}
				hasSessionDrift={drift.supported && drift.hasSessionDrift}
				isPaused={effectiveIsPaused}
				canSyncSessions={effectiveCanSyncSessions}
				isManual={drift.unsupportedReason === "manual"}
				isLegacySchedule={
					drift.unsupportedReason === "legacy-undated" ||
					drift.unsupportedReason === "invalid-schedule"
				}
			/>
			<SyncClassSessionsModal
				key={`sync-sessions-${cls.id}`}
				open={syncSessionsOpen}
				onClose={() => setSyncSessionsOpen(false)}
				classId={cls.id}
			/>
			<Modal
				open={confirmRemoveOpen}
				onClose={busy ? () => undefined : () => setConfirmRemoveOpen(false)}
				title="Gỡ giáo trình khỏi lớp?"
			>
				<p className="text-muted-foreground text-sm">
					Toàn bộ cây giáo trình của lớp (kèm tiến độ buổi học) sẽ bị xoá.
					Template gốc và các lớp khác không bị ảnh hưởng. Hành động này không
					thể hoàn tác.
				</p>
				<div className="mt-4 flex justify-end gap-2 border-border border-t border-solid pt-4">
					<Button
						variant="secondary"
						size="sm"
						onClick={() => setConfirmRemoveOpen(false)}
						disabled={busy || isPending("remove-curriculum")}
					>
						Để lại
					</Button>
					<Button
						variant="danger"
						size="sm"
						disabled={busy || isPending("remove-curriculum")}
						onClick={() => {
							setConfirmRemoveOpen(false);
							void run(
								"remove-curriculum",
								{ type: "remove-curriculum", classId: cls.id },
								"Đã gỡ giáo trình.",
							);
						}}
					>
						{isPending("remove-curriculum") ? "Đang gỡ…" : "Gỡ giáo trình"}
					</Button>
				</div>
			</Modal>
		</div>
	);
}
