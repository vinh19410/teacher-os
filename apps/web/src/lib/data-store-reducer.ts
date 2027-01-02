import {
	lessonStatusForAttendance,
	normalizeClassLevel,
} from "@teacher-os/api/contracts";
import type { CurriculumTarget, KernelAction } from "./data-actions";
import type {
	ClassGroup,
	MockData,
	Syllabus,
	SyllabusModule,
} from "./mock-data";
import { splitSyllabi } from "./repos/syllabus";

function uid(prefix: string): string {
	return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
}

function recomputeTotalLessons(syllabus: Syllabus): void {
	syllabus.totalLessons = syllabus.modules.reduce(
		(sum, m) => sum + m.lessons.length,
		0,
	);
}

function mapSyllabus(
	s: Syllabus,
	syllabusId: string,
	fn: (sy: Syllabus) => Syllabus,
): Syllabus {
	return s.id === syllabusId ? fn(structuredClone(s)) : s;
}

/**
 * Id dòng syllabus tương ứng với `target` (issue #394): template tra trực
 * tiếp; class target tra qua `splitSyllabi` — nguồn sự thật là cột
 * `syllabus.class_id` — thay vì so `classId` tại đây (D7: một nơi phân loại duy nhất).
 */
function targetSyllabusId(
	state: { syllabi: Syllabus[] },
	target: CurriculumTarget,
): string {
	if (target.kind === "template") return target.syllabusId;
	return (
		splitSyllabi(state.syllabi).curriculumByClassId.get(target.classId)?.id ??
		""
	);
}

function mapModule(
	m: SyllabusModule,
	moduleId: string,
	fn: (mod: SyllabusModule) => SyllabusModule,
): SyllabusModule {
	return m.id === moduleId ? fn(structuredClone(m)) : m;
}

/** Historical fixture reducer; runtime state lives in DataProvider. */
export function reducer(state: MockData, action: KernelAction): MockData {
	switch (action.type) {
		case "check-in": {
			const lesson = state.lessons.find((l) => l.id === action.lessonId);
			// Fixture-only path (app dispatches ride the kernel bus since Wave 4):
			// upcoming→completed mirrors the server matrix; pkg.done/remaining
			// always derive from completed lessons (invariant 6), never a write.
			if (lesson?.status !== "upcoming") return state;
			return {
				...state,
				lessons: state.lessons.map((l) =>
					l.id === action.lessonId ? { ...l, status: "completed" } : l,
				),
			};
		}
		case "set-lesson-attendance": {
			return {
				...state,
				lessons: state.lessons.map((l) =>
					l.id === action.lessonId
						? {
								...l,
								status: lessonStatusForAttendance(action.attendance),
								attendance: action.attendance,
								attendanceNote: action.note,
							}
						: l,
				),
			};
		}
		case "cancel-lesson": {
			return {
				...state,
				lessons: state.lessons.map((l) =>
					l.id === action.lessonId ? { ...l, status: "cancelled" } : l,
				),
			};
		}
		case "mark-invoice-paid": {
			return {
				...state,
				invoices: state.invoices.map((inv) =>
					inv.id === action.invoiceId
						? { ...inv, status: "paid", method: action.method }
						: inv,
				),
			};
		}
		case "grade-assignment": {
			return {
				...state,
				assignments: state.assignments.map((a) =>
					a.id === action.assignmentId
						? { ...a, scores: action.scores, status: "graded" }
						: a,
				),
			};
		}
		case "add-comment-bank":
		case "create-report":
		case "create-assignment-prompt":
		case "delete-assignment-prompt":
		case "replace-assignment-prompt":
		case "assign-class-prompt":
		case "assign-class-prompts-bulk":
		case "assign-class-test":
		case "add-class-assignment-targets":
		case "release-class-assignments":
		case "record-invoice-payment":
		case "add-student":
			// #450 / #508: figures come from the post-write snapshot refresh — the
			// ledger row, student row, and packages are server-owned.
			return state;
		case "enroll-student": {
			// Issue #122 / #251 / #253: attach an EXISTING student to class as invited.
			// No package fabricated — package is generated when accepted.
			const existing = state.students.find((s) => s.id === action.studentId);
			if (!existing) return state;
			let attached = false;
			const classes = state.classes.map((c) => {
				if (c.id !== action.classId) return c;
				if (
					c.studentIds.includes(existing.id) ||
					c.invitedStudentIds.includes(existing.id)
				)
					return c;
				attached = true;
				return {
					...c,
					invitedStudentIds: [...c.invitedStudentIds, existing.id],
				};
			});
			if (!attached) return state;
			return {
				...state,
				classes,
			};
		}
		case "add-class": {
			// Build the row explicitly: the payload's schedule is an object on
			// the wire, but ClassGroup.schedule stores the JSON string form.
			const cls: ClassGroup = {
				id: uid("c"),
				name: action.payload.name,
				level: normalizeClassLevel(action.payload.type, action.payload.level),
				type: action.payload.type,
				skills: action.payload.type === "ielts" ? action.payload.skills : [],
				mode: action.payload.mode,
				syllabusId: action.payload.templateId || "",
				studentIds: [],
				invitedStudentIds: [],
				schedule: JSON.stringify({
					...action.payload.schedule,
					// Match the server's dedupe + sort before persist.
					days: [...new Set(action.payload.schedule.days)].sort(
						(a, b) => a - b,
					),
				}),
				sessionsDone: 0,
				sessionsTotal: action.payload.sessionsTotal,
				status: "active",
				startDate: action.payload.startDate,
				tuitionFee: action.payload.tuitionFee ?? null,
				notes: "",
			};
			return { ...state, classes: [...state.classes, cls] };
		}
		case "add-syllabus": {
			const syllabus: Syllabus = {
				id: action.payload.id,
				name: action.payload.name,
				type: action.payload.type,
				level: normalizeClassLevel(action.payload.type, action.payload.level),
				skills: action.payload.skills,
				description: action.payload.description,
				totalLessons: action.payload.totalLessons,
				// Reducer is a dead fixture (kernel-runtime contract test): new
				// syllabi are always templates; copies only arrive via snapshot.
				classId: null,
				sourceTemplateId: null,
				modules: [],
			};
			return { ...state, syllabi: [...state.syllabi, syllabus] };
		}
		case "add-module": {
			return {
				...state,
				syllabi: state.syllabi.map((s) =>
					mapSyllabus(s, targetSyllabusId(state, action.target), (sy) => {
						sy.modules = [
							...sy.modules,
							{
								id: uid("m"),
								title: action.payload.title,
								description: action.payload.description,
								lessons: [],
							},
						];
						recomputeTotalLessons(sy);
						return sy;
					}),
				),
			};
		}
		case "edit-module": {
			return {
				...state,
				syllabi: state.syllabi.map((s) =>
					mapSyllabus(s, targetSyllabusId(state, action.target), (sy) => {
						sy.modules = sy.modules.map((m) =>
							m.id === action.moduleId
								? {
										...m,
										title: action.payload.title,
										description: action.payload.description,
									}
								: m,
						);
						return sy;
					}),
				),
			};
		}
		case "add-lesson": {
			return {
				...state,
				syllabi: state.syllabi.map((s) =>
					mapSyllabus(s, targetSyllabusId(state, action.target), (sy) => {
						sy.modules = sy.modules.map((m) =>
							mapModule(m, action.moduleId, (mod) => {
								mod.lessons = [
									...mod.lessons,
									{
										id: uid("l"),
										title: action.payload.title,
										objectives: action.payload.objectives || "—",
										materials: action.payload.materials || "—",
										// Mirror server: add không kind → default "lesson".
										kind: action.payload.kind ?? "lesson",
										// Mirror server: add không status → default "upcoming".
										status: action.payload.status ?? "upcoming",
									},
								];
								return mod;
							}),
						);
						recomputeTotalLessons(sy);
						return sy;
					}),
				),
			};
		}
		case "edit-lesson": {
			return {
				...state,
				syllabi: state.syllabi.map((s) =>
					mapSyllabus(s, targetSyllabusId(state, action.target), (sy) => {
						sy.modules = sy.modules.map((m) =>
							mapModule(m, action.moduleId, (mod) => {
								mod.lessons = mod.lessons.map((l) =>
									l.id === action.lessonId
										? {
												...l,
												title: action.payload.title,
												objectives: action.payload.objectives || "—",
												materials: action.payload.materials || "—",
												// Mirror server: edit không kind → giữ kind cũ.
												kind: action.payload.kind ?? l.kind,
												// Mirror server: edit không status → giữ status cũ
												// (không reset tiến độ của bản copy lớp).
												status: action.payload.status ?? l.status,
											}
										: l,
								);
								return mod;
							}),
						);
						recomputeTotalLessons(sy);
						return sy;
					}),
				),
			};
		}
		case "delete-module": {
			return {
				...state,
				syllabi: state.syllabi.map((s) =>
					mapSyllabus(s, targetSyllabusId(state, action.target), (sy) => {
						sy.modules = sy.modules.filter((m) => m.id !== action.moduleId);
						recomputeTotalLessons(sy);
						return sy;
					}),
				),
			};
		}
		case "delete-lesson": {
			return {
				...state,
				syllabi: state.syllabi.map((s) =>
					mapSyllabus(s, targetSyllabusId(state, action.target), (sy) => {
						sy.modules = sy.modules.map((m) =>
							mapModule(m, action.moduleId, (mod) => {
								mod.lessons = mod.lessons.filter(
									(l) => l.id !== action.lessonId,
								);
								return mod;
							}),
						);
						recomputeTotalLessons(sy);
						return sy;
					}),
				),
			};
		}
		case "reorder-modules": {
			return {
				...state,
				syllabi: state.syllabi.map((s) =>
					mapSyllabus(s, targetSyllabusId(state, action.target), (sy) => {
						const byId = new Map(sy.modules.map((m) => [m.id, m]));
						sy.modules = action.moduleIds.flatMap((id) => {
							const mod = byId.get(id);
							return mod ? [mod] : [];
						});
						return sy;
					}),
				),
			};
		}
		case "reorder-lessons": {
			return {
				...state,
				syllabi: state.syllabi.map((s) =>
					mapSyllabus(s, targetSyllabusId(state, action.target), (sy) => {
						sy.modules = sy.modules.map((m) =>
							mapModule(m, action.moduleId, (mod) => {
								const byId = new Map(mod.lessons.map((l) => [l.id, l]));
								mod.lessons = action.lessonIds.flatMap((id) => {
									const lesson = byId.get(id);
									return lesson ? [lesson] : [];
								});
								return mod;
							}),
						);
						return sy;
					}),
				),
			};
		}

		case "update-class": {
			const { payload } = action;
			return {
				...state,
				classes: state.classes.map((c) => {
					if (c.id !== action.classId) return c;
					return {
						...c,
						name: payload.name,
						type: payload.type,
						level: normalizeClassLevel(payload.type, payload.level),
						skills: payload.type === "ielts" ? payload.skills : [],
						mode: payload.mode,
						tuitionFee:
							payload.tuitionFee !== undefined
								? payload.tuitionFee
								: c.tuitionFee,
						schedule:
							payload.schedule !== undefined
								? JSON.stringify({
										...payload.schedule,
										days: [...new Set(payload.schedule.days)].sort(
											(a, b) => a - b,
										),
									})
								: c.schedule,
						startDate:
							payload.startDate !== undefined ? payload.startDate : c.startDate,
						sessionsTotal:
							payload.sessionsTotal !== undefined
								? payload.sessionsTotal
								: c.sessionsTotal,
					};
				}),
			};
		}
		case "update-class-notes": {
			return {
				...state,
				classes: state.classes.map((c) =>
					c.id === action.classId ? { ...c, notes: action.notes } : c,
				),
			};
		}
		case "update-class-tuition-fee": {
			return {
				...state,
				classes: state.classes.map((c) =>
					c.id === action.payload.classId
						? { ...c, tuitionFee: action.payload.tuitionFee }
						: c,
				),
			};
		}
		case "update-class-status": {
			return {
				...state,
				classes: state.classes.map((c) =>
					c.id === action.classId ? { ...c, status: action.status } : c,
				),
			};
		}
		default:
			return state;
	}
}
