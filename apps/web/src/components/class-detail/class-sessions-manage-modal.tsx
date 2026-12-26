import type {
	KernelAbsenceShiftRow,
	KernelEnrollmentRow,
} from "@teacher-os/api/contracts";
import { computeSessionSyncDrift } from "@teacher-os/api/curriculum-session-sync";
import {
	canManageClassSessions,
	isClassScopedRole,
} from "@teacher-os/auth/role";
import { useId, useMemo, useState } from "react";
import { AddLessonModal } from "@/components/modals/add-lesson-modal";
import { AddModuleModal } from "@/components/modals/add-module-modal";
import { EditLessonModal } from "@/components/modals/edit-lesson-modal";
import { EditModuleModal } from "@/components/modals/edit-module-modal";
import { LONG_CTA_WRAP_CLASS } from "@/components/modals/session-sync-preview-panel";
import { SyncClassSessionsModal } from "@/components/modals/sync-class-sessions-modal";
import { SyncCurriculumModal } from "@/components/modals/sync-curriculum-modal";
import { LessonBankMaterialsBadge } from "@/components/syllabus/lesson-bank-materials-badge";
import {
	LessonStatusBadge,
	lessonDotClassFor,
} from "@/components/syllabus/lesson-status";
import {
	SyllabusMutationButtons,
	useSyllabusMutations,
} from "@/components/syllabus/syllabus-mutations";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import {
	type ClassSession,
	type ClassSessionLesson,
	formatCurriculumLessonSlot,
	resolveClassSessions,
} from "@/lib/class-sessions";
import { cn } from "@/lib/cn";
import { useData } from "@/lib/data-store";
import type { ClassGroup, ClassSessionItem } from "@/lib/mock-data";
import {
	filterActiveClassAbsenceShifts,
	filterActiveClassLessons,
} from "@/lib/repos/curriculum-session-sync";
import {
	useClassCurriculum,
	useClassCurriculumSyncState,
} from "@/lib/repos/use-syllabus";
import type { DirectKernelAction } from "@/lib/use-direct-kernel-action";
import { todayISOVietnam } from "@/lib/week-grid";

export interface ClassSessionsManageModalProps {
	open: boolean;
	onClose: () => void;
	cls: ClassGroup;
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

/**
 * Issue #221 — "Quản lý buổi" modal scoped to the class's own copy.
 */
export function ClassSessionsManageModal({
	open,
	onClose,
	cls,
	lessons,
	classSessions,
	enrollments,
	absenceShifts,
	isPaused,
	canSyncSessions,
	run,
	busy,
}: ClassSessionsManageModalProps) {
	const syncReasonId = useId();
	const { data } = useData();
	const curriculum = useClassCurriculum(cls.id);
	const syncState = useClassCurriculumSyncState(cls.id);
	const hasRealSessions =
		(lessons?.length ?? 0) > 0 || (classSessions?.length ?? 0) > 0;
	const effectiveIsPaused = isPaused ?? cls.status === "paused";
	const effectiveCanSyncSessions =
		canSyncSessions ?? canManageClassSessions(data.viewer?.role ?? "teacher");

	const [syncOpen, setSyncOpen] = useState(false);
	const [syncSessionsOpen, setSyncSessionsOpen] = useState(false);
	const [addModuleOpen, setAddModuleOpen] = useState(false);
	const [editModuleId, setEditModuleId] = useState<string | null>(null);
	const [addLessonModuleId, setAddLessonModuleId] = useState<string | null>(
		null,
	);
	const [editLessonRef, setEditLessonRef] = useState<{
		moduleId: string;
		lessonId: string;
	} | null>(null);

	const { sessions } = useMemo(
		() =>
			resolveClassSessions({
				cls,
				lessons: lessons ?? [],
				syllabus: curriculum,
				classSessions,
			}),
		[cls, lessons, curriculum, classSessions],
	);
	const sessionByIndex = useMemo(() => {
		const map = new Map<number, ClassSession>();
		if (sessions) {
			for (const s of sessions) {
				if (s.index > 0) map.set(s.index, s);
			}
		}
		return map;
	}, [sessions]);

	const effectiveEnrollments = enrollments ?? data.enrollments;

	const activeLessons = useMemo(
		() =>
			filterActiveClassLessons({
				classId: cls.id,
				lessons: lessons ?? [],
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
		const curriculumLessons = curriculum
			? curriculum.modules.flatMap((m) =>
					m.lessons.map((l) => ({ status: l.status })),
				)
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
			classSessionsCount: classSessions?.length ?? 0,
			curriculumLessons,
			absenceShifts: activeAbsenceShifts,
			nowMs: Date.now(),
			todayVN: todayISOVietnam(),
		});
	}, [
		activeAbsenceShifts,
		activeLessons,
		classSessions?.length,
		cls,
		curriculum,
	]);

	const ctaDisabledReason = effectiveIsPaused
		? "Lớp đang tạm dừng — mở lại lớp để đồng bộ buổi học."
		: !effectiveCanSyncSessions
			? "Chỉ giáo viên phụ trách hoặc quản trị viên mới có quyền đồng bộ buổi học."
			: null;

	const mutations = useSyllabusMutations({
		target: curriculum ? { kind: "class", classId: cls.id } : null,
		syllabus: curriculum,
		isClassCopy: true,
		run,
		busy,
	});
	const sy = curriculum;
	if (!sy) return null;

	// Đồng bộ với giáo trình gốc là việc của chủ trung tâm.
	const hasTemplateSyncBanner =
		!isClassScopedRole(data.viewer?.role) &&
		(syncState.kind === "out-of-sync" ||
			syncState.kind === "missing-source-template");

	const moduleOffsets: number[] = [];
	let runningCount = 0;
	for (const mod of sy.modules) {
		moduleOffsets.push(runningCount);
		runningCount += mod.lessons.length;
	}

	const sessionDriftParts: string[] = [];
	if (drift.countMismatch) {
		sessionDriftParts.push(
			drift.hasRealSessions
				? `${drift.currentTeachingCount} buổi thực tế / ${sy.totalLessons} bài giáo trình`
				: `${cls.sessionsTotal} buổi dự kiến / ${sy.totalLessons} bài giáo trình`,
		);
	}
	if (drift.pastUpcomingCount > 0) {
		sessionDriftParts.push(
			`${drift.pastUpcomingCount} buổi đã qua ngày chưa đánh dấu Đã học`,
		);
	}
	if (drift.lessonStatusMismatch) {
		sessionDriftParts.push("tiến độ bài giáo trình chưa khớp");
	}

	return (
		<>
			<Modal
				open={open}
				onClose={onClose}
				title="Quản lý buổi của lớp"
				scrollableBody
			>
				<div className="flex flex-col gap-4">
					{hasTemplateSyncBanner && (
						<div
							data-testid="manage-modal-sync-banner"
							className="flex flex-col items-start gap-2.5 rounded-md border border-border bg-muted/50 px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-3"
						>
							<div className="flex min-w-0 flex-1 items-start gap-2 text-xs sm:items-center">
								<span
									aria-hidden="true"
									className="mt-1 size-2 shrink-0 rounded-full bg-[var(--warn)] sm:mt-0"
								/>
								<span className="min-w-0 break-words">
									{syncState.kind === "out-of-sync" ? (
										<>
											Template gốc &quot;{syncState.sourceTemplate.name}&quot;
											đã có thay đổi so với giáo trình của lớp.
										</>
									) : (
										"Template gốc đã bị xóa — chọn template khác để đồng bộ giáo trình."
									)}
								</span>
							</div>
							{syncState.kind === "missing-source-template" ? (
								<Button
									variant="outline"
									size="sm"
									className={LONG_CTA_WRAP_CLASS}
									disabled={busy}
									onClick={() => setSyncOpen(true)}
								>
									Đồng bộ từ template khác
								</Button>
							) : (
								<Button
									variant="outline"
									size="sm"
									className={LONG_CTA_WRAP_CLASS}
									disabled={busy}
									onClick={() => setSyncOpen(true)}
								>
									Đồng bộ lại
								</Button>
							)}
						</div>
					)}
					{drift.supported && drift.hasSessionDrift ? (
						<div
							data-testid="manage-modal-session-sync-banner"
							className={cn(
								"flex flex-col items-start gap-2.5 rounded-md border px-3.5 py-2.5 text-foreground sm:flex-row sm:items-center sm:justify-between sm:gap-3",
								hasTemplateSyncBanner
									? "border-border bg-muted/50"
									: "border-warn/40 bg-warn-soft",
							)}
						>
							<div className="flex min-w-0 flex-1 items-start gap-2 text-xs sm:items-center">
								<span
									aria-hidden="true"
									className={cn(
										"mt-1 size-2 shrink-0 rounded-full sm:mt-0",
										hasTemplateSyncBanner
											? "bg-muted-foreground"
											: "bg-[var(--warn)]",
									)}
								/>
								<div className="min-w-0 flex-1">
									<p className="break-words tabular-nums">
										{hasTemplateSyncBanner
											? `Buổi học thực tế đang lệch giáo trình hiện tại (${sessionDriftParts.join(" · ")}). Chỉ muốn khớp lịch?`
											: `Lịch buổi học chưa khớp giáo trình (${sessionDriftParts.join(" · ")}).`}
									</p>
									{ctaDisabledReason ? (
										<p
											id={syncReasonId}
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
								aria-describedby={ctaDisabledReason ? syncReasonId : undefined}
								disabled={
									busy || effectiveIsPaused || !effectiveCanSyncSessions
								}
								onClick={() => setSyncSessionsOpen(true)}
							>
								Đồng bộ buổi học theo giáo trình
							</Button>
						</div>
					) : null}
					<p className="text-muted-foreground text-xs">
						Thứ tự buổi quyết định chủ đề hiển thị trên lịch lớp.
					</p>

					<div className="max-h-[60vh] overflow-y-auto pr-1">
						{sy.modules.length === 0 && (
							<div className="rounded-lg border border-border border-solid bg-background p-6 text-center text-muted-foreground">
								<p className="text-sm">
									Bản sao chưa có module nào. Nhấn{" "}
									<strong>+ Thêm module</strong> để bổ sung.
								</p>
							</div>
						)}
						{sy.modules.map((m, mi) => {
							return (
								<div
									key={m.id}
									data-testid="module-card"
									className="mb-4 overflow-hidden rounded-lg border border-border bg-card"
								>
									<div className="flex flex-wrap items-center justify-between gap-4 border-border border-b bg-muted/40 px-5 py-4">
										<h3 className="font-semibold text-sm">{m.title}</h3>
										<div className="flex flex-wrap items-center gap-3">
											<button
												type="button"
												onClick={() => setEditModuleId(m.id)}
												disabled={busy}
												className="rounded-sm px-1.5 py-0.5 text-muted-foreground text-xs transition-colors duration-[150ms] hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
											>
												Sửa
											</button>
											<SyllabusMutationButtons
												label={m.title}
												upDisabled={mi === 0}
												downDisabled={mi === sy.modules.length - 1}
												busy={busy}
												onUp={() => mutations.moveModule(mi, -1)}
												onDown={() => mutations.moveModule(mi, 1)}
												onDelete={() => mutations.requestDeleteModule(m)}
											/>
										</div>
									</div>
									<div>
										{m.lessons.map((l, li) => {
											const ordinal = (moduleOffsets[mi] ?? 0) + li + 1;
											return (
												<div
													key={l.id}
													className="grid grid-cols-[20px_1fr_auto] items-start gap-3 border-border border-b border-solid px-5 py-3 last:border-b-0 hover:bg-muted/40 max-app:grid-cols-[20px_1fr]"
												>
													<span
														className={`lesson-dot mt-[5px] h-2.5 w-2.5 shrink-0 rounded-full ${lessonDotClassFor(l.status)}`}
													/>
													<div className="min-w-0">
														<div
															data-testid="curriculum-lesson-slot"
															className="mb-0.5 text-muted-foreground text-xs tabular-nums"
														>
															{formatCurriculumLessonSlot(
																ordinal,
																sessionByIndex.get(ordinal),
															)}
														</div>
														<div className="font-medium text-sm">{l.title}</div>
														<div className="mt-0.5 text-[11px] text-muted-foreground">
															{l.materials}
															<LessonBankMaterialsBadge
																count={l.bankMaterials?.length ?? 0}
															/>
														</div>
													</div>
													<div className="flex flex-wrap items-center gap-2 max-app:col-start-2 max-app:pt-1">
														<LessonStatusBadge status={l.status} />
														<button
															type="button"
															onClick={() =>
																setEditLessonRef({
																	moduleId: m.id,
																	lessonId: l.id,
																})
															}
															disabled={busy}
															className="rounded-sm px-1.5 py-0.5 text-muted-foreground text-xs transition-colors duration-[150ms] hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
														>
															Sửa
														</button>
														<SyllabusMutationButtons
															label={l.title}
															upDisabled={li === 0}
															downDisabled={li === m.lessons.length - 1}
															busy={busy}
															onUp={() => mutations.moveLesson(m.id, li, -1)}
															onDown={() => mutations.moveLesson(m.id, li, 1)}
															onDelete={() =>
																mutations.requestDeleteLesson(
																	m.id,
																	l.id,
																	l.title,
																)
															}
														/>
													</div>
												</div>
											);
										})}
										<button
											type="button"
											onClick={() => setAddLessonModuleId(m.id)}
											className="mt-2 w-full px-5 pb-3 text-left font-medium text-primary text-xs hover:text-primary"
										>
											+ Thêm buổi học
										</button>
									</div>
								</div>
							);
						})}
					</div>

					<div className="flex justify-end border-border border-t border-solid pt-3">
						<Button
							variant="secondary"
							size="sm"
							onClick={() => setAddModuleOpen(true)}
						>
							+ Thêm module
						</Button>
					</div>
				</div>
			</Modal>
			<AddModuleModal
				open={open && addModuleOpen}
				onClose={() => setAddModuleOpen(false)}
				target={{ kind: "class", classId: cls.id }}
			/>
			<EditModuleModal
				open={open && editModuleId !== null}
				onClose={() => setEditModuleId(null)}
				target={{ kind: "class", classId: cls.id }}
				moduleId={editModuleId}
			/>
			<AddLessonModal
				open={open && addLessonModuleId !== null}
				onClose={() => setAddLessonModuleId(null)}
				target={{ kind: "class", classId: cls.id }}
				moduleId={addLessonModuleId}
				showStatus
			/>
			<EditLessonModal
				open={open && editLessonRef !== null}
				onClose={() => setEditLessonRef(null)}
				target={{ kind: "class", classId: cls.id }}
				moduleId={editLessonRef?.moduleId ?? null}
				lessonId={editLessonRef?.lessonId ?? null}
				showStatus
			/>
			<SyncCurriculumModal
				open={open && syncOpen}
				onClose={() => setSyncOpen(false)}
				classId={cls.id}
				hasRealSessions={hasRealSessions}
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
				open={open && syncSessionsOpen}
				onClose={() => setSyncSessionsOpen(false)}
				classId={cls.id}
			/>
			{open ? mutations.confirmModal : null}
		</>
	);
}
