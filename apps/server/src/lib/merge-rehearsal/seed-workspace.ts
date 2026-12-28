import type { ExtractedExamDraft } from "@teacher-os/api/contracts";
import {
	buildPlacementSnapshot,
	gradePlacementObjective,
	placementContentSchema,
} from "@teacher-os/api/placement-test-contracts";
import { testAccountEmail } from "@teacher-os/auth/staging-test-account-list";
import * as schema from "@teacher-os/db/schema/index";
import { eventGroupOf } from "../notifications/templates";
import type { SeededClass } from "./seed-classes";
import type { SeedContext } from "./seed-context";
import type { SeededPrompt } from "./seed-homework";
import type { SeedSize } from "./seed-sizes";

/** 00… không phải đầu số nào ở Việt Nam. */
const testPhone = (n: number): string => `00${String(n).padStart(8, "0")}`;

/** Tài liệu dạng link, và vài dòng file trỏ tới chỗ trống trong kho file. */
export function addMaterials(
	context: SeedContext,
	classes: readonly SeededClass[],
): void {
	const { orgId } = context;
	const folderId = context.id("folder", 1);
	const childId = context.id("folder", 2);
	context.add(schema.materialFolder, {
		id: folderId,
		orgId,
		name: "Tài liệu thử",
	});
	context.add(schema.materialFolder, {
		id: childId,
		orgId,
		parentId: folderId,
		name: "Thư mục con",
	});
	const kinds = ["link", "link", "file", "link", "media", "link"] as const;
	const materialIds = kinds.map((kind, i) => {
		const id = context.id("material", i + 1);
		const isLink = kind === "link";
		context.add(
			schema.material,
			{
				id,
				orgId,
				folderId: [null, folderId, childId][i % 3] ?? null,
				title: isLink
					? `Tài liệu link thử ${i + 1}`
					: `File thử ${i + 1} (không có file thật)`,
				kind,
				url: isLink ? `https://example.com/tai-lieu-thu-${i + 1}` : null,
				objectKey: isLink ? null : `${orgId}/${id}`,
				mimeType: isLink
					? null
					: kind === "file"
						? "application/pdf"
						: "audio/mpeg",
				sizeBytes: isLink ? null : 2048,
				originalName: isLink ? null : `thu-${i + 1}`,
				createdBy: context.owner.userId,
			},
			context.ago(100),
		);
		return id;
	});
	for (const cls of classes) {
		for (const [i, materialId] of materialIds.slice(0, 3).entries()) {
			context.add(
				schema.classMaterial,
				{
					orgId,
					classId: cls.id,
					materialId,
					position: i,
					pinnedAt: i === 0 ? context.ago(60) : null,
				},
				context.ago(88),
			);
		}
		for (const [i, date] of cls.heldDates.slice(0, 8).entries()) {
			const materialId = materialIds[i % materialIds.length];
			if (!materialId) continue;
			context.add(
				schema.lessonMaterial,
				{
					orgId,
					classId: cls.id,
					date,
					materialId,
					category: i % 2 === 0 ? "lecture" : "homework",
				},
				context.at(date, "12:00"),
			);
		}
	}
	for (const [i, materialId] of materialIds.slice(0, 2).entries()) {
		context.add(schema.syllabusLessonMaterial, {
			orgId,
			syllabusLessonId: context.id("syllabus-template", "lesson", i + 1),
			materialId,
		});
	}
}

/** Một giáo trình mẫu và bản riêng của từng lớp. */
export function addSyllabuses(
	context: SeedContext,
	classes: readonly SeededClass[],
): void {
	const templateId = context.id("syllabus-template");
	const addOne = (id: string, name: string, cls?: SeededClass) => {
		const at = context.ago(cls ? 100 : 140);
		context.add(
			schema.syllabus,
			{
				id,
				orgId: context.orgId,
				name,
				level: "Pre-IELTS",
				skills: "[]",
				totalLessons: 4,
				classId: cls?.id ?? null,
				sourceTemplateId: cls ? templateId : null,
			},
			at,
		);
		context.add(
			schema.syllabusModule,
			{
				id: `${id}-module`,
				orgId: context.orgId,
				syllabusId: id,
				title: "Phần thử",
			},
			at,
		);
		for (let n = 1; n <= 4; n += 1) {
			context.add(
				schema.syllabusLesson,
				{
					id: `${id}-lesson-${String(n).padStart(3, "0")}`,
					orgId: context.orgId,
					moduleId: `${id}-module`,
					title: `Bài thử ${n}`,
					position: n,
				},
				at,
			);
		}
	};
	addOne(templateId, "Giáo trình mẫu thử");
	for (const cls of classes) {
		addOne(
			context.id("syllabus-class", cls.number),
			`Giáo trình thử của lớp ${cls.number}`,
			cls,
		);
	}
}

const PLACEMENT = buildPlacementSnapshot(
	placementContentSchema.parse({
		bands: [
			{ min: 0, max: 100, cefr: "A2", course: "comm-1", displayCourse: "" },
		],
		parts: [
			{ id: "listening", title: "Listening", clips: [] },
			{
				id: "vocab-grammar",
				questions: [
					{
						id: "vg-1",
						level: "A2",
						prompt: "She ____ to school.",
						options: ["go", "goes", "going"],
						answer: 1,
					},
				],
			},
			{ id: "reading", passages: [] },
			{ id: "writing", promptBody: "Write about your day." },
			{ id: "speaking", tasks: [] },
		],
	}),
	1,
);

/** Người đăng ký tư vấn; vài người đã làm bài kiểm tra đầu vào và được chấm. */
export function addLeads(
	context: SeedContext,
	size: SeedSize,
	defaultCourseId: string | null,
): void {
	const statuses = ["new", "contacted", "enrolled", "dropped"] as const;
	for (let n = 1; n <= size.leads; n += 1) {
		const leadId = context.id("lead", n);
		const status = statuses[n % statuses.length] ?? "new";
		const tested = n % 3 === 0;
		context.add(
			schema.lead,
			{
				id: leadId,
				orgId: context.orgId,
				name: `Người đăng ký Thử ${n}`,
				phone: testPhone(n),
				course: "comm-1",
				source: tested ? "placement-test" : "profile",
				status,
				statusChangedAt: status === "new" ? null : context.ago(20),
			},
			context.ago(35, n),
		);
		if (!tested) continue;
		const answers = {
			listening: {},
			vocabGrammar: { "vg-1": n % 2 },
			reading: {},
		};
		const objective = gradePlacementObjective(PLACEMENT, answers);
		const scores = { task: 5, coherence: 5, lexical: 5.5, grammar: 5 };
		context.add(
			schema.placementTestSubmission,
			{
				id: `${leadId}-placement`,
				orgId: context.orgId,
				leadId,
				testVersion: 1,
				snapshotJson: JSON.stringify(PLACEMENT),
				answersJson: JSON.stringify(answers),
				gvCorrect: objective.vocabGrammar.correct,
				gvTotal: objective.vocabGrammar.total,
				objectiveBreakdownJson: JSON.stringify(objective),
				writingText: "Today is a test day.",
				writingWordCount: 5,
				status: "graded",
				writingRubricJson: JSON.stringify(scores),
				writingBand: 5,
				teacherFeedback: "Nhận xét thử.",
				finalBandLevel: "A2",
				finalCourseId: defaultCourseId,
				gradedBy: context.owner.userId,
				gradedAt: context.ago(33),
				submittedAt: context.ago(34),
			},
			context.ago(34),
		);
	}
}

const EXAM_DRAFT: ExtractedExamDraft = {
	title: "Đề nhập thử",
	skill: "reading",
	timeLimitMinutes: 20,
	parts: [
		{
			passage: "<p>Test passage.</p>",
			questions: [
				{
					stem: "Test question?",
					opts: ["one", "two"],
					answer: "A",
					type: "mcq",
					confidence: 1,
					needsReview: false,
				},
			],
		},
	],
};

/** Những thứ mỗi nơi có vài dòng: mẫu tin, nhận xét, khóa học, sự kiện, lời mời… */
export function addOffice(
	context: SeedContext,
	studentIds: readonly string[],
	classes: readonly SeededClass[],
): void {
	const { orgId } = context;
	const { userId } = context.owner;
	for (const [i, category] of (
		["tuition", "feedback", "daily_lesson"] as const
	).entries()) {
		context.add(schema.messageTemplate, {
			id: context.id("template", i + 1),
			orgId,
			category,
			title: `Mẫu tin thử ${i + 1}`,
			body: "Nội dung mẫu tin thử.",
			sortOrder: 90 + i,
			createdBy: userId,
		});
	}
	for (let n = 1; n <= 8; n += 1) {
		context.add(schema.commentBank, {
			id: context.id("comment", n),
			orgId,
			// Hai mã đầu giống nhau ở mọi nơi, như khi cùng nhập một bộ nhận xét.
			operationId:
				n <= 2 ? `rehearsal-comment-${n}` : context.id("comment-operation", n),
			text: `Nhận xét thử ${n}`,
		});
	}
	const categoryId = context.id("course-category", 1);
	context.add(schema.courseCategory, {
		id: categoryId,
		orgId,
		name: "Nhóm khóa thử",
		sortOrder: 9,
	});
	context.add(schema.course, {
		id: context.id("course", 1),
		orgId,
		categoryId,
		name: "Khóa thử",
	});
	for (let n = 1; n <= 3; n += 1) {
		context.add(schema.orgEvent, {
			id: context.id("event", n),
			orgId,
			title: `Sự kiện thử ${n}`,
			date: context.dayBefore(n * 9),
			startTime: "09:00",
			endTime: "10:00",
			createdByUserId: userId,
		});
	}
	context.add(
		schema.studentInvitation,
		{
			id: context.id("student-invitation", 1),
			orgId,
			inviterUserId: userId,
			email: testAccountEmail("rehearsal-invited-student"),
		},
		context.ago(6),
	);
	context.add(
		schema.examImportJob,
		{
			id: context.id("exam-import", 1),
			orgId,
			createdBy: userId,
			fileKey: `exam-imports/${orgId}/${context.id("no-file")}`,
			fileName: "de-thu.pdf",
			mimeType: "application/pdf",
			sizeBytes: 4096,
			pageCount: 1,
			contentFingerprint: context.id("exam-import", "no-fingerprint"),
			importStatus: "completed",
			draftJson: JSON.stringify(EXAM_DRAFT),
			completedAt: context.ago(18),
		},
		context.ago(18, 1),
	);
	// Không phải kết quả băm của mã nào, nên không ai đăng nhập được bằng dòng này.
	for (const [i, revokedAt] of [null, context.ago(3)].entries()) {
		context.add(
			schema.mcpToken,
			{
				id: context.id("mcp-token", i + 1),
				orgId,
				userId,
				name: `Mã kết nối thử ${i + 1}`,
				tokenPrefix: "not-a-token",
				tokenHash: context.id("not-a-token-hash", i + 1),
				revokedAt,
			},
			context.ago(25),
		);
	}
	const [parkedStudent] = studentIds.slice(-1);
	if (parkedStudent) {
		context.add(
			schema.sessionPackage,
			{
				id: context.id("package-parked", 1),
				orgId,
				studentId: parkedStudent,
				total: 10,
				price: 1_500_000,
				mode: "Offline",
			},
			context.ago(9),
		);
	}
	for (const cls of classes.slice(0, 3)) {
		const [date] = cls.heldDates.slice(-1);
		if (!date) continue;
		context.add(
			schema.classSessionMeeting,
			{
				id: `${cls.id}-meeting-${date}`,
				orgId,
				classId: cls.id,
				date,
				joinUrl: "https://example.com/phong-hoc-thu",
			},
			context.at(date, "08:00"),
		);
	}
}

/** Báo cáo, thông báo đã gửi và thông báo trong ứng dụng. */
export function addMessages(
	context: SeedContext,
	classes: readonly SeededClass[],
	prompts: readonly SeededPrompt[],
): void {
	const { orgId } = context;
	let n = 0;
	for (const cls of classes) {
		for (const { id: enrollmentId, studentId } of cls.enrollments) {
			n += 1;
			const sentAt = context.ago(90, n % 20);
			context.add(
				schema.notificationRecord,
				{
					id: `${enrollmentId}-notice`,
					orgId,
					studentId,
					eventType: "class_enrolled",
					eventGroup: eventGroupOf("class_enrolled"),
					idempotencyKey: `class_enrolled:${enrollmentId}`,
					title: "Bạn được thêm vào lớp thử",
					body: "Tin thử, không gửi email.",
					linkPath: "/classes",
					refType: "enrollment",
					refId: enrollmentId,
					status: "sent",
					sentAt,
					readAt: n % 2 === 0 ? sentAt : null,
				},
				sentAt,
			);
			if (n % 5 !== 0) continue;
			context.add(
				schema.report,
				{
					id: `${enrollmentId}-report`,
					orgId,
					studentId,
					period: "Tháng thử",
					sessions: 8,
					status: "sent",
					sent: "01/01 09:00",
					content: "Nội dung báo cáo thử.",
					channel: "Zalo OA",
				},
				context.ago(28),
			);
			context.add(
				schema.assignment,
				{
					id: `${enrollmentId}-old-assignment`,
					orgId,
					studentId,
					title: prompts[0]?.title ?? "Bài cũ",
					type: "writing",
					due: "01/01",
					status: "graded",
					scores: { task: 6, coherence: 6, lexical: 6, grammar: 6 },
				},
				context.ago(85),
			);
			const noticeId = `${enrollmentId}-teacher-notice`;
			context.add(
				schema.teacherNotification,
				{
					id: noticeId,
					orgId,
					eventType: "assignment_submitted",
					idempotencyKey: `assignment_submitted:${enrollmentId}`,
					title: "Học viên thử vừa nộp bài",
					body: "Thông báo thử.",
					linkPath: "/grading",
					refType: "quiz_attempt",
					studentId,
				},
				context.ago(12, n % 20),
			);
			if (n % 10 !== 0) continue;
			context.add(schema.teacherNotificationRead, {
				notificationId: noticeId,
				userId: context.owner.userId,
				readAt: context.ago(11),
			});
		}
	}
	for (let i = 1; i <= 3; i += 1) {
		context.add(
			schema.notif,
			{
				id: context.id("notif", i),
				orgId,
				text: `Tin trong ứng dụng, thử ${i}`,
				channel: "Zalo OA",
			},
			context.ago(i * 7),
		);
	}
}
