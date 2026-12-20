// @vitest-environment jsdom

import type {
	KernelEnrollmentRow,
	KernelHolidayShiftRow,
	KernelVocabDeckRow,
	KernelVocabGroupRow,
	KernelVocabSuggestionRow,
} from "@teacher-os/api/contracts";
import { WEEKLY_LESSON_DEFAULT_SLUG } from "@teacher-os/api/message-template-contracts";
import { describe, expect, it } from "vitest";
import type {
	ClassGroup,
	ClassSessionItem,
	Lesson,
	Syllabus,
} from "./mock-data";
import {
	buildClassWeeklyBuckets,
	buildWeeklyVocabPickerOptions,
	formatWeeklyBucketOptionLabel,
	formatWeeklyLessons,
	formatWeeklySchedule,
	formatWeeklyVocabEntry,
	isWeeklyMessageTemplate,
	pickDefaultWeeklyBucket,
	resolveDeckLessonNumber,
	resolveWeeklyVocabulary,
} from "./weekly-template-context";

const ORIGIN = "https://lms.msmy.io.vn";

function makeClass(overrides: Partial<ClassGroup> = {}): ClassGroup {
	return {
		id: "cls-vy-1",
		name: "[IB] Vy 1-1",
		level: "6.5",
		type: "ielts",
		skills: ["Reading", "Writing"],
		mode: "Online",
		syllabusId: "sy-1",
		studentIds: ["stu-1"],
		invitedStudentIds: [],
		schedule: '{"days":[0,2],"start":"19:00","end":"20:30"}',
		sessionsDone: 0,
		sessionsTotal: 6,
		status: "active",
		startDate: "2026-12-21",
		tuitionFee: 5_000_000,
		notes: "",
		...overrides,
	};
}

function makeLesson(overrides: Partial<Lesson> = {}): Lesson {
	return {
		id: "les-1",
		classId: "cls-vy-1",
		sid: "stu-1",
		day: 1,
		time: "19:00",
		dur: 90,
		date: "2026-12-21",
		type: "1:1",
		status: "upcoming",
		attendance: null,
		attendanceNote: null,
		topic: "",
		zoom: "",
		...overrides,
	};
}

function makeSyllabus(modules: Syllabus["modules"]): Syllabus {
	return {
		id: "sy-1",
		name: "IELTS Intensive",
		level: "6.5",
		type: "ielts",
		classId: "cls-vy-1",
		sourceTemplateId: "tpl-sy-1",
		skills: ["Reading", "Writing"],
		totalLessons: modules.reduce((sum, m) => sum + m.lessons.length, 0),
		description: "",
		modules,
	};
}

function makeGroup(
	overrides: Partial<KernelVocabGroupRow> = {},
): KernelVocabGroupRow {
	return {
		id: "grp-1",
		name: "WEEK 1",
		createdAt: "2026-12-01T00:00:00.000Z",
		updatedAt: "2026-12-01T00:00:00.000Z",
		...overrides,
	};
}

function makeDeck(
	overrides: Partial<KernelVocabDeckRow> = {},
): KernelVocabDeckRow {
	return {
		id: "deck-1",
		classId: "cls-vy-1",
		groupId: null,
		title: "Deck 1",
		lessonNumber: null,
		topic: null,
		lang: "en",
		wordCount: 20,
		createdAt: "2026-12-01T00:00:00.000Z",
		sourceLibraryDeckId: null,
		...overrides,
	};
}

describe("isWeeklyMessageTemplate", () => {
	it("detects default weekly slug and custom templates containing any weekly variable", () => {
		expect(isWeeklyMessageTemplate(null)).toBe(false);
		expect(isWeeklyMessageTemplate(undefined)).toBe(false);
		expect(
			isWeeklyMessageTemplate({
				defaultSlug: WEEKLY_LESSON_DEFAULT_SLUG,
				body: "Nội dung không có biến",
			}),
		).toBe(true);
		for (const token of [
			"{{week_schedule}}",
			"{{week_lessons}}",
			"{{week_vocabulary}}",
			"{{week_range}}",
		]) {
			expect(
				isWeeklyMessageTemplate({
					defaultSlug: null,
					body: `Tin nhắn ${token}`,
				}),
				token,
			).toBe(true);
		}
		expect(
			isWeeklyMessageTemplate({
				defaultSlug: "daily-lesson-recap",
				body: "Chào {{student_name}}, học {{session_topic}} tại {{session_link}}",
			}),
		).toBe(false);
	});
});

describe("buildClassWeeklyBuckets", () => {
	it("filters cancelled, holiday, manual holiday-shifted, and all-excused_shift sessions while keeping partial group absences and completed sessions", () => {
		const cls = makeClass({
			schedulingMode: "manual",
			syllabusId: "",
			sessionsTotal: 0,
		});
		const classSessions: ClassSessionItem[] = [
			{
				id: "cs-1",
				classId: cls.id,
				date: "2026-12-21",
				time: "19:00",
				dur: 90,
				topic: "Active completed",
				zoom: "",
			},
			{
				id: "cs-2",
				classId: cls.id,
				date: "2026-12-23",
				time: "19:00",
				dur: 90,
				topic: "Partial excused_shift group",
				zoom: "",
			},
			{
				id: "cs-3",
				classId: cls.id,
				date: "2026-12-24",
				time: "19:00",
				dur: 90,
				topic: "Cancelled",
				zoom: "",
			},
			{
				id: "cs-4",
				classId: cls.id,
				date: "2026-12-25",
				time: "19:00",
				dur: 90,
				topic: "Holiday",
				zoom: "",
			},
			{
				id: "cs-5",
				classId: cls.id,
				date: "2026-12-26",
				time: "19:00",
				dur: 90,
				topic: "Manual 0-row shifted",
				zoom: "",
			},
			{
				id: "cs-6",
				classId: cls.id,
				date: "2026-12-28",
				time: "19:00",
				dur: 90,
				topic: "All excused_shift",
				zoom: "",
			},
			{
				id: "cs-7",
				classId: cls.id,
				date: "2026-12-30",
				time: "19:00",
				dur: 90,
				topic: "Upcoming next week",
				zoom: "",
			},
		];
		const lessons: Lesson[] = [
			makeLesson({
				id: "l-1",
				date: "2026-12-21",
				day: 1,
				status: "completed",
			}),
			makeLesson({
				id: "l-2a",
				sid: "stu-1",
				date: "2026-12-23",
				day: 3,
				status: "absent",
				attendance: "excused_shift",
			}),
			makeLesson({
				id: "l-2b",
				sid: "stu-2",
				date: "2026-12-23",
				day: 3,
				status: "upcoming",
			}),
			makeLesson({
				id: "l-3",
				date: "2026-12-24",
				day: 4,
				status: "cancelled",
			}),
			makeLesson({
				id: "l-4",
				date: "2026-12-25",
				day: 5,
				status: "holiday",
			}),
			makeLesson({
				id: "l-6a",
				sid: "stu-1",
				date: "2026-12-28",
				day: 1,
				status: "absent",
				attendance: "excused_shift",
			}),
			makeLesson({
				id: "l-6b",
				sid: "stu-2",
				date: "2026-12-28",
				day: 1,
				status: "absent",
				attendance: "excused_shift",
			}),
			makeLesson({
				id: "l-7",
				date: "2026-12-30",
				day: 3,
				status: "upcoming",
			}),
		];
		const holidayShifts: KernelHolidayShiftRow[] = [
			{
				holidayId: "hol-1",
				classId: cls.id,
				originalDate: "2026-12-26",
				makeupDate: "2027-01-02",
			},
		];

		const res = buildClassWeeklyBuckets({
			cls,
			lessons,
			syllabus: null,
			classSessions,
			holidayShifts,
		});

		expect(res.isProjected).toBe(false);
		expect(res.supportsSessionLinks).toBe(true);
		expect(res.buckets).toHaveLength(2);
		expect(res.buckets[0]?.weekStartISO).toBe("2026-12-21");
		expect(res.buckets[0]?.weekOrdinal).toBe(1);
		expect(res.buckets[0]?.sessions.map((e) => e.session.dateISO)).toEqual([
			"2026-12-21",
			"2026-12-23",
		]);
		expect(res.buckets[1]?.weekStartISO).toBe("2026-12-28");
		expect(res.buckets[1]?.weekOrdinal).toBe(2);
		expect(res.buckets[1]?.sessions.map((e) => e.session.dateISO)).toEqual([
			"2026-12-30",
		]);
	});

	it("marks projected and legacy classes with supportsSessionLinks=false", () => {
		const projected = buildClassWeeklyBuckets({
			cls: makeClass({ sessionsTotal: 4 }),
			lessons: [],
			syllabus: null,
		});
		expect(projected.isProjected).toBe(true);
		expect(projected.supportsSessionLinks).toBe(false);
		expect(projected.buckets.length).toBeGreaterThan(0);

		const legacy = buildClassWeeklyBuckets({
			cls: makeClass({ sessionsTotal: 2 }),
			lessons: [
				makeLesson({ id: "leg-1", date: null, day: 1, time: "19:00" }),
				makeLesson({ id: "leg-2", date: null, day: 3, time: "19:00" }),
			],
			syllabus: null,
		});
		expect(legacy.isProjected).toBe(false);
		expect(legacy.supportsSessionLinks).toBe(false);
	});
});

describe("pickDefaultWeeklyBucket", () => {
	const res = buildClassWeeklyBuckets({
		cls: makeClass({ sessionsTotal: 3 }),
		lessons: [
			makeLesson({ id: "l1", date: "2026-12-21", day: 1 }),
			makeLesson({ id: "l2", date: "2026-12-23", day: 3 }),
			makeLesson({ id: "l3", date: "2026-12-28", day: 1 }),
		],
		syllabus: null,
	});
	const buckets = res.buckets;

	it("selects upcoming week by Vietnam date, falls back to last week, and honors valid anchorDateISO", () => {
		expect(pickDefaultWeeklyBucket(buckets, "2026-12-20")?.weekRangeLabel).toBe(
			"21–27/12",
		);
		expect(pickDefaultWeeklyBucket(buckets, "2026-12-21")?.weekRangeLabel).toBe(
			"21–27/12",
		);
		expect(pickDefaultWeeklyBucket(buckets, "2026-12-22")?.weekRangeLabel).toBe(
			"21–27/12",
		);
		expect(pickDefaultWeeklyBucket(buckets, "2026-12-24")?.weekRangeLabel).toBe(
			"28/12–03/01",
		);
		expect(pickDefaultWeeklyBucket(buckets, "2027-01-10")?.weekRangeLabel).toBe(
			"28/12–03/01",
		);
		expect(
			pickDefaultWeeklyBucket(buckets, "2026-12-21", "2026-12-28")
				?.weekRangeLabel,
		).toBe("28/12–03/01");
		expect(
			pickDefaultWeeklyBucket(buckets, "2026-12-24", "2026-02-30")
				?.weekRangeLabel,
		).toBe("28/12–03/01");
		expect(pickDefaultWeeklyBucket([], "2026-12-20")).toBeNull();
	});
});

describe("formatWeeklyBucketOptionLabel", () => {
	it("formats single, contiguous, non-contiguous, cross-year, and fallback labels", () => {
		const single = buildClassWeeklyBuckets({
			cls: makeClass(),
			lessons: [makeLesson({ id: "l1", date: "2026-12-21", day: 1 })],
			syllabus: null,
		}).buckets[0];
		expect(formatWeeklyBucketOptionLabel(single)).toBe(
			"21–27/12 · Lesson 1 (1b)",
		);

		const contiguous = buildClassWeeklyBuckets({
			cls: makeClass(),
			lessons: [
				makeLesson({ id: "l1", date: "2026-12-21", day: 1 }),
				makeLesson({ id: "l2", date: "2026-12-23", day: 3 }),
			],
			syllabus: null,
		}).buckets[0];
		expect(formatWeeklyBucketOptionLabel(contiguous)).toBe(
			"21–27/12 · Lesson 1–2 (2b)",
		);

		const nonContiguous = {
			...contiguous,
			sessions: [
				{
					...contiguous.sessions[0],
					session: { ...contiguous.sessions[0].session, index: 20 },
				},
				{
					...contiguous.sessions[1],
					session: { ...contiguous.sessions[1].session, index: 22 },
				},
			],
		};
		expect(formatWeeklyBucketOptionLabel(nonContiguous)).toBe(
			"21–27/12 · Lesson 20, 22 (2b)",
		);

		const crossYear = {
			...contiguous,
			weekRangeLabel: "28/12–03/01",
			sessions: [
				{
					...contiguous.sessions[0],
					session: { ...contiguous.sessions[0].session, index: 20 },
				},
				{
					...contiguous.sessions[1],
					session: { ...contiguous.sessions[1].session, index: 21 },
				},
			],
		};
		expect(formatWeeklyBucketOptionLabel(crossYear)).toBe(
			"28/12–03/01 · Lesson 20–21 (2b)",
		);

		const zeroIndex = {
			...single,
			sessions: [
				{
					...single.sessions[0],
					session: { ...single.sessions[0].session, index: 0 },
				},
			],
		};
		expect(formatWeeklyBucketOptionLabel(zeroIndex)).toBe("21–27/12 (1b)");
	});
});

describe("formatWeeklySchedule", () => {
	it("formats single slot, multiple days, reduced/makeup week, multiple time ranges, and fallbacks", () => {
		const oneDay = buildClassWeeklyBuckets({
			cls: makeClass(),
			lessons: [makeLesson({ id: "l1", date: "2026-12-21", day: 1 })],
			syllabus: null,
		}).buckets[0];
		expect(formatWeeklySchedule(oneDay, "")).toBe("19:00–20:30 (T2)");

		const twoDays = buildClassWeeklyBuckets({
			cls: makeClass(),
			lessons: [
				makeLesson({ id: "l1", date: "2026-12-21", day: 1 }),
				makeLesson({ id: "l2", date: "2026-12-23", day: 3 }),
			],
			syllabus: null,
		}).buckets[0];
		expect(formatWeeklySchedule(twoDays, "")).toBe("19:00–20:30 (T2+T4)");

		const threeDays = buildClassWeeklyBuckets({
			cls: makeClass(),
			lessons: [
				makeLesson({ id: "l1", date: "2026-12-21", day: 1 }),
				makeLesson({ id: "l2", date: "2026-12-23", day: 3 }),
				makeLesson({ id: "l3", date: "2026-12-25", day: 5 }),
			],
			syllabus: null,
		}).buckets[0];
		expect(formatWeeklySchedule(threeDays, "")).toBe("19:00–20:30 (T2+T4+T6)");

		const makeupWeek = buildClassWeeklyBuckets({
			cls: makeClass(),
			lessons: [
				makeLesson({ id: "l1", date: "2026-12-23", day: 3 }),
				makeLesson({ id: "l2", date: "2026-12-25", day: 5 }),
			],
			syllabus: null,
		}).buckets[0];
		expect(formatWeeklySchedule(makeupWeek, "")).toBe("19:00–20:30 (T4+T6)");

		const multiRange = buildClassWeeklyBuckets({
			cls: makeClass(),
			lessons: [
				makeLesson({ id: "l1", date: "2026-12-21", day: 1, time: "19:00" }),
				makeLesson({ id: "l2", date: "2026-12-24", day: 4, time: "20:00" }),
			],
			syllabus: null,
		}).buckets[0];
		expect(formatWeeklySchedule(multiRange, "")).toBe(
			"19:00–20:30 (T2), 20:00–21:30 (T5)",
		);

		// Fallback to parseSchedule (0-based days: 0=T2, 2=T4)
		expect(
			formatWeeklySchedule(
				null,
				'{"days":[0,2],"start":"19:00","end":"20:30"}',
			),
		).toBe("19:00–20:30 (T2+T4)");
		// Fallback to raw legacy free text
		expect(formatWeeklySchedule(null, "  T3 & T5 tối 19h  ")).toBe(
			"T3 & T5 tối 19h",
		);
		expect(formatWeeklySchedule(null, "")).toBe("");
	});
});

describe("formatWeeklyLessons", () => {
	it("formats Lesson N links, falls back to Buổi dd/MM when index <= 0, dedupes dates, and fails closed", () => {
		const bucket = buildClassWeeklyBuckets({
			cls: makeClass(),
			lessons: [
				makeLesson({ id: "l1", date: "2026-12-21", day: 1 }),
				makeLesson({ id: "l2", date: "2026-12-23", day: 3 }),
			],
			syllabus: null,
		}).buckets[0];

		expect(formatWeeklyLessons("cls-vy-1", bucket, { origin: ORIGIN })).toBe(
			[
				`Lesson 1: ${ORIGIN}/student/classes/cls-vy-1/sessions/2026-12-21`,
				`Lesson 2: ${ORIGIN}/student/classes/cls-vy-1/sessions/2026-12-23`,
			].join("\n"),
		);

		const zeroIdxBucket = {
			...bucket,
			sessions: [
				{
					...bucket.sessions[0],
					session: { ...bucket.sessions[0].session, index: 0 },
				},
				bucket.sessions[0],
			],
		};
		expect(
			formatWeeklyLessons("cls-vy-1", zeroIdxBucket, { origin: ORIGIN }),
		).toBe(
			`Buổi 21/12: ${ORIGIN}/student/classes/cls-vy-1/sessions/2026-12-21`,
		);

		expect(
			formatWeeklyLessons("cls-vy-1", bucket, {
				origin: ORIGIN,
				supportsSessionLinks: false,
			}),
		).toBe("");
		expect(formatWeeklyLessons("../bad", bucket, { origin: ORIGIN })).toBe("");
	});
});

describe("resolveDeckLessonNumber & formatWeeklyVocabEntry", () => {
	it("prevents Week 7 from matching Lesson 7 while keeping explicit Lesson 20", () => {
		expect(resolveDeckLessonNumber({ lessonNumber: 20, title: "Week 7" })).toBe(
			20,
		);
		expect(
			resolveDeckLessonNumber({ lessonNumber: null, title: "Week 7" }),
		).toBeNull();
		expect(
			resolveDeckLessonNumber({ lessonNumber: null, title: "Tuần 7: Writing" }),
		).toBeNull();
		expect(
			resolveDeckLessonNumber({
				lessonNumber: null,
				title: "WEEK 7 — Lesson 20",
			}),
		).toBe(20);
		expect(
			resolveDeckLessonNumber({ lessonNumber: null, title: "20. Reading" }),
		).toBe(20);
	});

	it("avoids duplicate Vocabulary / Vocab / Từ vựng prefixes", () => {
		const url = `${ORIGIN}/student/practice/vocabulary/groups/grp-7`;
		expect(formatWeeklyVocabEntry("WEEK 7", url)).toBe(
			`Vocabulary (WEEK 7): ${url}`,
		);
		expect(formatWeeklyVocabEntry("Vocabulary (WEEK 7)", url)).toBe(
			`Vocabulary (WEEK 7): ${url}`,
		);
		expect(formatWeeklyVocabEntry("Vocab Unit 3", url)).toBe(
			`Vocab Unit 3: ${url}`,
		);
		expect(formatWeeklyVocabEntry("Từ vựng tuần 7", url)).toBe(
			`Từ vựng tuần 7: ${url}`,
		);
	});
});

describe("resolveWeeklyVocabulary & buildWeeklyVocabPickerOptions", () => {
	it("Tier 1 dedupes same group, emits multiple distinct groups, falls back to deck URL, and ignores Week 7 title", () => {
		const cls = makeClass();
		const bucketRaw = buildClassWeeklyBuckets({
			cls,
			lessons: [
				makeLesson({ id: "l1", date: "2026-12-21", day: 1 }),
				makeLesson({ id: "l2", date: "2026-12-23", day: 3 }),
			],
			syllabus: null,
		}).buckets[0];
		const bucket = {
			...bucketRaw,
			sessions: [
				{
					...bucketRaw.sessions[0],
					session: { ...bucketRaw.sessions[0].session, index: 20 },
				},
				{
					...bucketRaw.sessions[1],
					session: { ...bucketRaw.sessions[1].session, index: 21 },
				},
			],
		};

		const grp7 = makeGroup({ id: "grp-7", name: "WEEK 7" });
		const grp8 = makeGroup({ id: "grp-8", name: "WEEK 8" });

		// Both lessons in same group -> deduped to 1 line
		const sameGroup = resolveWeeklyVocabulary({
			cls,
			bucket,
			vocabGroups: [grp7],
			vocabDecks: [
				makeDeck({
					id: "d-20",
					groupId: "grp-7",
					title: "Lesson 20",
					lessonNumber: 20,
				}),
				makeDeck({
					id: "d-21",
					groupId: "grp-7",
					title: "Lesson 21",
					lessonNumber: 21,
				}),
			],
			origin: ORIGIN,
		});
		expect(sameGroup.matchedBy).toBe("lesson");
		expect(sameGroup.targets).toHaveLength(1);
		expect(sameGroup.text).toBe(
			`Vocabulary (WEEK 7): ${ORIGIN}/student/practice/vocabulary/groups/grp-7`,
		);

		// Different groups -> 2 lines
		const diffGroups = resolveWeeklyVocabulary({
			cls,
			bucket,
			vocabGroups: [grp7, grp8],
			vocabDecks: [
				makeDeck({
					id: "d-20",
					groupId: "grp-7",
					title: "Lesson 20",
					lessonNumber: 20,
				}),
				makeDeck({
					id: "d-21",
					groupId: "grp-8",
					title: "Lesson 21",
					lessonNumber: 21,
				}),
			],
			origin: ORIGIN,
		});
		expect(diffGroups.targets).toHaveLength(2);
		expect(diffGroups.text.split("\n")).toHaveLength(2);

		// Ungrouped deck -> deck URL fallback
		const ungrouped = resolveWeeklyVocabulary({
			cls,
			bucket,
			vocabGroups: [],
			vocabDecks: [
				makeDeck({
					id: "d-solo",
					groupId: null,
					title: "Lesson 20 Reading",
					lessonNumber: null,
				}),
			],
			origin: ORIGIN,
		});
		expect(ungrouped.matchedBy).toBe("lesson");
		expect(ungrouped.text).toBe(
			`Vocabulary (Lesson 20 Reading): ${ORIGIN}/student/practice/vocabulary/d-solo`,
		);

		// "Week 7" must NOT match Lesson 7
		const week7Bucket = {
			...bucketRaw,
			weekOrdinal: 2,
			sessions: [
				{
					...bucketRaw.sessions[0],
					session: { ...bucketRaw.sessions[0].session, index: 7 },
				},
			],
		};
		const noFalseMatch = resolveWeeklyVocabulary({
			cls,
			bucket: week7Bucket,
			vocabGroups: [grp7],
			vocabDecks: [
				makeDeck({
					id: "d-w7",
					groupId: "grp-7",
					title: "Week 7",
					lessonNumber: null,
				}),
			],
			origin: ORIGIN,
		});
		expect(noFalseMatch.matchedBy).toBe("none");
	});

	it("Tier 2 matches moduleTitle name, module week number, weekOrdinal only when module lacks week number, and ungrouped decks", () => {
		const cls = makeClass();
		const syllabus = makeSyllabus([
			{
				id: "m-1",
				title: "Week 7: Environment",
				lessons: [
					{
						id: "sl-1",
						title: "Reading",
						objectives: "",
						materials: "",
						kind: "lesson",
						status: "upcoming",
					},
				],
			},
			{
				id: "m-2",
				title: "Grammar Review",
				lessons: [
					{
						id: "sl-2",
						title: "Conditionals",
						objectives: "",
						materials: "",
						kind: "lesson",
						status: "upcoming",
					},
				],
			},
		]);
		const buckets = buildClassWeeklyBuckets({
			cls,
			lessons: [
				makeLesson({ id: "l1", date: "2026-12-21", day: 1 }),
				makeLesson({ id: "l2", date: "2026-12-28", day: 1 }),
			],
			syllabus,
		}).buckets;

		// 2a: moduleTitle name match
		const grpEnv = makeGroup({ id: "grp-env", name: "Environment" });
		const byTitle = resolveWeeklyVocabulary({
			cls,
			bucket: buckets[0],
			vocabGroups: [grpEnv],
			vocabDecks: [makeDeck({ id: "d1", groupId: "grp-env", title: "Words" })],
			origin: ORIGIN,
		});
		expect(byTitle.matchedBy).toBe("module_or_week");
		expect(byTitle.targets[0]?.id).toBe("grp-env");

		// 2b: module week number match (7), does NOT fall back to ordinal 1 when module has explicit week 7
		const grpW1 = makeGroup({ id: "grp-w1", name: "WEEK 1" });
		const grpW7 = makeGroup({ id: "grp-w7", name: "WEEK 7" });
		const byModuleWeek = resolveWeeklyVocabulary({
			cls,
			bucket: buckets[0],
			vocabGroups: [grpW1, grpW7],
			vocabDecks: [
				makeDeck({ id: "d1", groupId: "grp-w1", title: "Topic A" }),
				makeDeck({ id: "d7", groupId: "grp-w7", title: "Topic B" }),
			],
			origin: ORIGIN,
		});
		expect(byModuleWeek.matchedBy).toBe("module_or_week");
		expect(byModuleWeek.targets.map((t) => t.id)).toEqual(["grp-w7"]);

		const noOrdinalFallback = resolveWeeklyVocabulary({
			cls,
			bucket: buckets[0],
			vocabGroups: [grpW1],
			vocabDecks: [makeDeck({ id: "d1", groupId: "grp-w1", title: "Topic A" })],
			origin: ORIGIN,
		});
		expect(noOrdinalFallback.matchedBy).toBe("none");

		// 2c: module without week number uses weekOrdinal (2)
		const grpW2 = makeGroup({ id: "grp-w2", name: "WEEK 2" });
		const byOrdinal = resolveWeeklyVocabulary({
			cls,
			bucket: buckets[1],
			vocabGroups: [grpW1, grpW2],
			vocabDecks: [
				makeDeck({ id: "d1", groupId: "grp-w1", title: "Topic A" }),
				makeDeck({ id: "d2", groupId: "grp-w2", title: "Topic B" }),
			],
			origin: ORIGIN,
		});
		expect(byOrdinal.matchedBy).toBe("module_or_week");
		expect(byOrdinal.targets.map((t) => t.id)).toEqual(["grp-w2"]);

		// 2d: ungrouped class deck fallback
		const ungroupedTier2 = resolveWeeklyVocabulary({
			cls,
			bucket: buckets[0],
			vocabGroups: [],
			vocabDecks: [
				makeDeck({ id: "d-u", groupId: null, title: "Week 7 Vocab" }),
			],
			origin: ORIGIN,
		});
		expect(ungroupedTier2.matchedBy).toBe("module_or_week");
		expect(ungroupedTier2.targets[0]?.kind).toBe("deck");
	});

	it("strictly scopes autofill to class decks, partitions 3 picker optgroups with natural sorting, and warns on manual external selection", () => {
		const cls = makeClass({ id: "cls-1", studentIds: ["stu-1"] });
		const bucket = buildClassWeeklyBuckets({
			cls,
			lessons: [makeLesson({ id: "l1", classId: "cls-1", date: "2026-12-21" })],
			syllabus: null,
		}).buckets[0];

		const vocabGroups: KernelVocabGroupRow[] = [
			makeGroup({ id: "g-10", name: "WEEK 10" }),
			makeGroup({ id: "g-2", name: "WEEK 2" }),
			makeGroup({ id: "g-empty", name: "WEEK 1 Empty" }),
			makeGroup({ id: "g-pending", name: "WEEK 1 Pending" }),
			makeGroup({ id: "g-other", name: "WEEK 1 Other" }),
		];
		const vocabDecks: KernelVocabDeckRow[] = [
			makeDeck({
				id: "d-10",
				classId: "cls-1",
				groupId: "g-10",
				title: "Topic 10",
			}),
			makeDeck({
				id: "d-2",
				classId: "cls-1",
				groupId: "g-2",
				title: "Topic 2",
			}),
			makeDeck({
				id: "d-pending",
				classId: "cls-other",
				groupId: "g-pending",
				title: "Lesson 1",
				lessonNumber: 1,
			}),
			makeDeck({
				id: "d-other",
				classId: "cls-other",
				groupId: "g-other",
				title: "Lesson 1 Other",
				lessonNumber: 1,
			}),
		];
		const vocabSuggestions: KernelVocabSuggestionRow[] = [
			{
				id: "sug-1",
				deckId: "d-pending",
				studentId: "stu-1",
				note: null,
				createdAt: "2026-12-01T00:00:00.000Z",
			},
		];
		const enrollments: KernelEnrollmentRow[] = [
			{
				id: "en-1",
				classId: "cls-1",
				studentId: "stu-1",
				status: "active",
				createdAt: "2026-12-01T00:00:00.000Z",
			},
		];

		// Auto never picks pending, other_org, or empty groups
		const auto = resolveWeeklyVocabulary({
			cls,
			bucket,
			vocabGroups,
			vocabDecks,
			vocabSuggestions,
			enrollments,
			origin: ORIGIN,
		});
		expect(auto.matchedBy).toBe("none");

		// Picker has 3 scopes, natural sort WEEK 2 before WEEK 10, omits empty group
		const options = buildWeeklyVocabPickerOptions({
			cls,
			vocabGroups,
			vocabDecks,
			vocabSuggestions,
			enrollments,
			origin: ORIGIN,
		});
		expect(
			options.filter((o) => o.scope === "class").map((o) => o.target.name),
		).toEqual(["WEEK 2", "WEEK 10"]);
		expect(
			options
				.filter((o) => o.scope === "suggested_pending")
				.map((o) => o.target.name),
		).toEqual(["WEEK 1 Pending"]);
		expect(
			options.filter((o) => o.scope === "other_org").map((o) => o.target.name),
		).toEqual(["WEEK 1 Other"]);
		expect(options.some((o) => o.target.id === "g-empty")).toBe(false);

		// Manual pick warnings
		const pickedPending = resolveWeeklyVocabulary({
			cls,
			bucket,
			vocabGroups,
			vocabDecks,
			vocabSuggestions,
			enrollments,
			selectedVocabValue: "group:g-pending",
			origin: ORIGIN,
		});
		expect(pickedPending.matchedBy).toBe("manual");
		expect(pickedPending.accessWarning).toBe("pending_suggestion");

		const pickedOther = resolveWeeklyVocabulary({
			cls,
			bucket,
			vocabGroups,
			vocabDecks,
			vocabSuggestions,
			enrollments,
			selectedVocabValue: "group:g-other",
			origin: ORIGIN,
		});
		expect(pickedOther.matchedBy).toBe("manual");
		expect(pickedOther.accessWarning).toBe("not_assigned_to_class");

		// Explicit none
		const pickedNone = resolveWeeklyVocabulary({
			cls,
			bucket,
			vocabGroups,
			vocabDecks,
			vocabSuggestions,
			enrollments,
			selectedVocabValue: "none",
			origin: ORIGIN,
		});
		expect(pickedNone.matchedBy).toBe("none");
		expect(pickedNone.text).toBe("");
		expect(pickedNone.accessWarning).toBeNull();
	});
});
