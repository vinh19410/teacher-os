import {
	type KernelAbsenceShiftRow,
	type KernelEnrollmentRow,
	type SyncClassSessionsPreviewResponse,
	syncClassSessionsPreviewResponseSchema,
} from "@teacher-os/api/contracts";
import { HttpError } from "@/lib/kernel-load-state";
import { getApiBaseUrl } from "./api-base-url";
import { parseErrorOptions } from "./kernel";

function enrollmentPartitionForClass(
	classId: string,
	enrollments?: ReadonlyArray<KernelEnrollmentRow>,
) {
	const activeEnrollmentIds = new Set<string>();
	const nonActiveEnrollmentIds = new Set<string>();
	const activeStudentIds = new Set<string>();
	const removedStudentIds = new Set<string>();
	for (const enr of enrollments ?? []) {
		if (enr.classId !== classId) continue;
		if (enr.status === "active") {
			activeEnrollmentIds.add(enr.id);
			activeStudentIds.add(enr.studentId);
		} else {
			nonActiveEnrollmentIds.add(enr.id);
			if (enr.status === "removed") removedStudentIds.add(enr.studentId);
		}
	}
	return {
		activeEnrollmentIds,
		nonActiveEnrollmentIds,
		activeStudentIds,
		removedStudentIds,
	};
}

/** Filter lessons belonging to active enrollments of a class, preventing removed history on re-enrolled students from leaking into drift checks. */
export function filterActiveClassLessons<
	T extends { sid: string; enrollmentId?: string },
>(input: {
	classId: string;
	lessons: ReadonlyArray<T>;
	enrollments?: ReadonlyArray<KernelEnrollmentRow>;
}): T[] {
	const {
		activeEnrollmentIds,
		nonActiveEnrollmentIds,
		activeStudentIds,
		removedStudentIds,
	} = enrollmentPartitionForClass(input.classId, input.enrollments);
	if (nonActiveEnrollmentIds.size === 0 && removedStudentIds.size === 0) {
		return [...input.lessons];
	}
	return input.lessons.filter((lesson) => {
		if (lesson.enrollmentId) {
			if (nonActiveEnrollmentIds.has(lesson.enrollmentId)) return false;
			if (activeEnrollmentIds.size > 0) {
				return activeEnrollmentIds.has(lesson.enrollmentId);
			}
			return true;
		}
		if (removedStudentIds.size === 0) return true;
		return (
			activeStudentIds.has(lesson.sid) || !removedStudentIds.has(lesson.sid)
		);
	});
}

/** Filter absence shifts belonging to active enrollments of a class for drift calculation. */
export function filterActiveClassAbsenceShifts(input: {
	classId: string;
	absenceShifts?: ReadonlyArray<KernelAbsenceShiftRow>;
	enrollments?: ReadonlyArray<KernelEnrollmentRow>;
}): Array<{ makeupLessonId: string; originalDate: string }> {
	const shifts = input.absenceShifts ?? [];
	if (shifts.length === 0) return [];
	const { activeEnrollmentIds, nonActiveEnrollmentIds } =
		enrollmentPartitionForClass(input.classId, input.enrollments);
	return shifts
		.filter((sh) => {
			if (sh.classId !== input.classId) return false;
			if (nonActiveEnrollmentIds.has(sh.enrollmentId)) return false;
			if (activeEnrollmentIds.size > 0) {
				return activeEnrollmentIds.has(sh.enrollmentId);
			}
			return true;
		})
		.map((sh) => ({
			makeupLessonId: sh.makeupLessonId,
			originalDate: sh.originalDate,
		}));
}

export async function fetchSessionSyncPreview(input: {
	classId: string;
	source: "class-copy" | "template";
	templateId?: string;
	markPastCompleted: boolean;
	signal?: AbortSignal;
	baseUrl?: string;
}): Promise<SyncClassSessionsPreviewResponse> {
	const baseUrl = input.baseUrl ?? getApiBaseUrl();
	const path = `/api/classes/${encodeURIComponent(input.classId)}/curriculum/sync-sessions`;
	const res = await fetch(`${baseUrl}${path}`, {
		method: "POST",
		credentials: "include",
		headers: { "content-type": "application/json" },
		signal: input.signal,
		body: JSON.stringify({
			mode: "preview",
			source: input.source,
			...(input.source === "template" && input.templateId
				? { templateId: input.templateId }
				: {}),
			markPastCompleted: input.markPastCompleted,
		}),
	});
	if (!res.ok) {
		const details = await parseErrorOptions(res);
		throw new HttpError(
			res.status,
			`POST ${path} failed: ${res.status}`,
			details,
		);
	}
	const json: unknown = await res.json();
	return syncClassSessionsPreviewResponseSchema.parse(json);
}
