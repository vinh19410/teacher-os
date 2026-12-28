import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import {
	buildPlacementSnapshot,
	PLACEMENT_DRAFT_CONFLICT_CODE,
	type PlacementContent,
	type PlacementDraftConflictResponse,
	type PlacementSubmissionDetail,
	type PlacementSubmissionDraftResponse,
} from "@teacher-os/api/placement-test-contracts";
import type { Mailer } from "@teacher-os/auth/mail/mailer";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { buildApp, type Db, type ServerApp } from "../app";

const CORS_ORIGIN = "http://localhost:8001";
const PROFILE_ORIGIN = "https://msmy.io.vn";
const STUDENT_ORIGIN = "http://localhost:8002";
const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../packages/db/src/migrations", import.meta.url).href,
);

function makeSampleContent(): PlacementContent {
	return {
		bands: [
			{
				min: 0,
				max: 49,
				cefr: "A1",
				course: "comm-1",
				displayCourse: "Communication English Level 1",
				advice: "Học Level 1.",
			},
			{
				min: 50,
				max: 100,
				cefr: "B1",
				course: "comm-2",
				displayCourse: "Communication English Level 2",
				advice: "Học Level 2.",
			},
		],
		parts: [
			{
				id: "listening",
				title: "Listening",
				clips: [
					{
						id: "clip-la",
						partLabel: "Part 1",
						instruction: "Listen.",
						title: "Clip 1",
						notesTitle: "",
						transcript: "",
						audioId: null,
						maxPlays: 2,
						level: "A1",
						questions: [
							{
								id: "l-a1",
								type: "mcq",
								level: "A1",
								prompt: "What time?",
								options: ["7:00", "7:15", "7:45"],
								answer: 1,
							},
						],
					},
				],
			},
			{
				id: "vocab-grammar",
				title: "Grammar & Vocabulary",
				questions: [
					{
						id: "gv-01",
						kind: "grammar",
						level: "A1",
						prompt: "My sister ___ a nurse.",
						options: ["am", "is", "are"],
						answer: 1,
					},
				],
			},
			{
				id: "reading",
				title: "Reading",
				passages: [
					{
						id: "p-01",
						partLabel: "Part 1",
						kind: "passage",
						instruction: "Read.",
						title: "Note",
						body: "Library closes at 5pm.",
						questions: [
							{
								id: "r-a1",
								level: "A1",
								prompt: "When?",
								options: ["4pm", "5pm", "6pm"],
								answer: 1,
							},
						],
					},
				],
			},
			{
				id: "writing",
				title: "Writing",
				promptTitle: "Write an email",
				promptBody: "Write 50-80 words.",
				minWords: 50,
				maxWords: 80,
			},
			{
				id: "speaking",
				title: "Speaking",
				tasks: [
					{
						id: "s-01",
						partLabel: "Part 1",
						level: "A1",
						prompt: "Introduce yourself.",
						prepSeconds: 15,
						answerSeconds: 45,
					},
				],
			},
		],
	};
}

describe("placement submission draft auto-save API (#1181)", () => {
	let db: Db;
	let app: ServerApp;
	let sendEmailMock: ReturnType<typeof vi.fn<Mailer["send"]>>;
	let leadId: string;
	let leadSubmissionId: string;
	let studentSubmissionId: string;

	beforeEach(async () => {
		const client = createClient({ url: "file::memory:" });
		const raw = drizzle(client, { schema });
		await migrateTestDb(raw, { migrationsFolder: MIGRATIONS_DIR });
		db = raw as unknown as Db;

		sendEmailMock = vi.fn<Mailer["send"]>(async () => {});
		const mailer: Mailer = { send: sendEmailMock };

		await db.insert(schema.organization).values([
			{ id: "org-1", name: "Cô Mỹ" },
			{ id: "org-2", name: "Org khác" },
		]);
		await db.insert(schema.user).values([
			{
				id: "u-t1",
				name: "Cô Mỹ",
				email: "my@test.local",
				emailVerified: true,
				role: "teacher",
			},
			{
				id: "u-t2",
				name: "Cô Hoa",
				email: "hoa@test.local",
				emailVerified: true,
				role: "teacher",
			},
			{
				id: "u-ta",
				name: "Trợ giảng",
				email: "ta@test.local",
				emailVerified: true,
				role: "teacher",
			},
			{
				id: "u-stu",
				name: "Học viên Minh",
				email: "minh@student.local",
				emailVerified: true,
				role: "student",
			},
		]);
		await db.insert(schema.membership).values([
			{ id: "m-1", orgId: "org-1", userId: "u-t1", role: "teacher" },
			{ id: "m-2", orgId: "org-2", userId: "u-t2", role: "teacher" },
			{ id: "m-3", orgId: "org-1", userId: "u-ta", role: "ta" },
		]);
		await db.insert(schema.student).values({
			id: "stu-1",
			orgId: "org-1",
			name: "Học viên Minh",
			email: "minh@student.local",
			phone: "0901112233",
			entryScore: "",
		});
		await db.insert(schema.courseCategory).values({
			id: "cat-1",
			orgId: "org-1",
			name: "IELTS",
			sortOrder: 0,
		});
		await db.insert(schema.course).values({
			id: "course-ielts-pre",
			orgId: "org-1",
			categoryId: "cat-1",
			name: "Pre IELTS",
			sortOrder: 0,
			isActive: true,
		});

		const snapshot = buildPlacementSnapshot(makeSampleContent(), 1);
		await db.insert(schema.placementTest).values({
			orgId: "org-1",
			draft: JSON.stringify(makeSampleContent()),
			published: JSON.stringify(snapshot),
			revision: 1,
			publishedRevision: 1,
			publishedVersion: 1,
			publishedAt: new Date(),
			updatedAt: new Date(),
		});

		app = buildApp({
			getDb: () => db,
			corsOrigin: [CORS_ORIGIN, STUDENT_ORIGIN],
			leadOrgId: "org-1",
			leadOrigins: [PROFILE_ORIGIN],
			studentOrigin: STUDENT_ORIGIN,
			leadIpSecret: "secret",
			mailer,
			authHandler: async () => new Response("unused", { status: 404 }),
			getSessionUser: async (headers) => {
				const tag = headers.get("x-test-user");
				if (tag === "t1") {
					return { userId: "u-t1", userName: "Cô Mỹ", role: "teacher" };
				}
				if (tag === "t2") {
					return { userId: "u-t2", userName: "Cô Hoa", role: "teacher" };
				}
				if (tag === "ta") {
					return { userId: "u-ta", userName: "Trợ giảng", role: "teacher" };
				}
				if (tag === "stu") {
					return {
						userId: "u-stu",
						userName: "Học viên Minh",
						role: "student",
						email: "minh@student.local",
						emailVerified: true,
					};
				}
				return null;
			},
		});

		const submitLeadRes = await app.request(
			"/public/placement-test/submissions",
			{
				method: "POST",
				headers: {
					origin: PROFILE_ORIGIN,
					"content-type": "application/json",
				},
				body: JSON.stringify({
					lead: {
						name: "Lead Lan",
						phone: "0905556677",
						email: "lan@example.com",
					},
					answers: {
						listening: { "l-a1": 1 },
						vocabGrammar: { "gv-01": 1 },
						reading: { "r-a1": 1 },
					},
					writingText: "Hello Ben, I goes to school yesterday.",
					speakingMode: "upload",
					speakingDurationSec: 30,
				}),
			},
		);
		expect(submitLeadRes.status).toBe(201);
		const createdLead = (await submitLeadRes.json()) as {
			submissionId: string;
			leadId: string;
		};
		leadId = createdLead.leadId;
		leadSubmissionId = createdLead.submissionId;

		const submitStudentRes = await app.request(
			"/api/student/placement-test/submissions",
			{
				method: "POST",
				headers: {
					"x-test-user": "stu",
					origin: STUDENT_ORIGIN,
					"content-type": "application/json",
				},
				body: JSON.stringify({
					answers: {
						listening: { "l-a1": 1 },
						vocabGrammar: { "gv-01": 1 },
						reading: { "r-a1": 1 },
					},
					writingText: "My name is Minh and I live in HCMC.",
					speakingMode: "upload",
					speakingDurationSec: 25,
				}),
			},
		);
		expect(submitStudentRes.status).toBe(201);
		const createdStudent = (await submitStudentRes.json()) as {
			submissionId: string;
		};
		studentSubmissionId = createdStudent.submissionId;

		// Clear any submission notification emails before draft tests start.
		sendEmailMock.mockClear();
	});

	test("Lead route: lưu nháp thành công, reload GET đọc đủ dữ liệu và bất biến 0 side-effect", async () => {
		const [leadBefore] = await db
			.select()
			.from(schema.lead)
			.where(eq(schema.lead.id, leadId));

		const patchRes = await app.request(
			`/api/leads/${leadId}/placement-submission/draft`,
			{
				method: "PATCH",
				headers: {
					"x-test-user": "t1",
					origin: CORS_ORIGIN,
					"content-type": "application/json",
				},
				body: JSON.stringify({
					expectedDraftVersion: 0,
					draft: {
						writingRubric: {
							task: 6.5,
							coherence: null,
							lexical: 6,
							grammar: null,
						},
						writingScore: null,
						writingCriterionComments: {
							task: "Ý rõ ràng",
							coherence: "",
							lexical: "Đủ từ vựng",
							grammar: "",
						},
						includeSpeaking: false,
						courseId: "course-ielts-pre",
						teacherFeedback: "Đang chấm dở phần Writing...",
						writingErrors: [
							{
								id: "we-1",
								category: "grammar",
								quote: "I goes",
								start: null,
								end: null,
								correction: "I went",
								explanation: "Quá khứ đơn.",
							},
						],
					},
				}),
			},
		);
		expect(patchRes.status).toBe(200);
		const saved = (await patchRes.json()) as PlacementSubmissionDraftResponse;
		expect(saved.submissionId).toBe(leadSubmissionId);
		expect(saved.draftVersion).toBe(1);
		expect(saved.draftUpdatedAt).toBeTruthy();
		expect(saved.draftJson.writingRubric).toEqual({
			task: 6.5,
			coherence: null,
			lexical: 6,
			grammar: null,
		});
		expect(saved.draftJson.writingErrors?.[0]?.start).toBe(11);
		expect(saved.draftJson.writingErrors?.[0]?.end).toBe(17);

		// Reload via GET returns draftJson, draftVersion, draftUpdatedAt
		const getRes = await app.request(
			`/api/leads/${leadId}/placement-submission`,
			{ headers: { "x-test-user": "t1" } },
		);
		expect(getRes.status).toBe(200);
		const detail = (await getRes.json()) as PlacementSubmissionDetail;
		expect(detail.status).toBe("pending_grading");
		expect(detail.resultUrl).toBeNull();
		expect(detail.resultEmailStatus).toBeNull();
		expect(detail.gradedAt).toBeNull();
		expect(detail.draftVersion).toBe(1);
		expect(detail.draftUpdatedAt).toBe(saved.draftUpdatedAt);
		expect(detail.draftJson?.teacherFeedback).toBe(
			"Đang chấm dở phần Writing...",
		);
		expect(detail.draftJson?.courseId).toBe("course-ielts-pre");
		expect(detail.draftJson?.writingErrors?.[0]?.quote).toBe("I goes");

		// Invariant: 0 side-effect on DB & mailer
		const [subRow] = await db
			.select()
			.from(schema.placementTestSubmission)
			.where(eq(schema.placementTestSubmission.id, leadSubmissionId));
		expect(subRow?.status).toBe("pending_grading");
		expect(subRow?.resultToken).toBeNull();
		expect(subRow?.resultPublishedAt).toBeNull();
		expect(subRow?.resultEmailStatus).toBeNull();
		expect(subRow?.writingBand).toBeNull();
		expect(subRow?.teacherFeedback).toBe("");
		expect(subRow?.draftUpdatedBy).toBe("u-t1");

		const [leadAfter] = await db
			.select()
			.from(schema.lead)
			.where(eq(schema.lead.id, leadId));
		expect(leadAfter?.placement).toBe(leadBefore?.placement);
		expect(leadAfter?.course).toBe(leadBefore?.course);

		expect(sendEmailMock).not.toHaveBeenCalled();
	});

	test("Student route: lưu nháp qua /api/students/:id/placement-submission/draft với 0 side-effect & không lộ sang Student Portal", async () => {
		const patchRes = await app.request(
			"/api/students/stu-1/placement-submission/draft",
			{
				method: "PATCH",
				headers: {
					"x-test-user": "t1",
					origin: CORS_ORIGIN,
					"content-type": "application/json",
				},
				body: JSON.stringify({
					expectedDraftVersion: 0,
					draft: {
						writingRubric: {
							task: 6,
							coherence: 6,
							lexical: null,
							grammar: null,
						},
						teacherFeedback: "Nháp học viên Minh",
					},
				}),
			},
		);
		expect(patchRes.status).toBe(200);
		const saved = (await patchRes.json()) as PlacementSubmissionDraftResponse;
		expect(saved.submissionId).toBe(studentSubmissionId);
		expect(saved.draftVersion).toBe(1);

		const getRes = await app.request(
			"/api/students/stu-1/placement-submission",
			{ headers: { "x-test-user": "t1" } },
		);
		expect(getRes.status).toBe(200);
		const detail = (await getRes.json()) as PlacementSubmissionDetail;
		expect(detail.draftVersion).toBe(1);
		expect(detail.draftJson?.teacherFeedback).toBe("Nháp học viên Minh");
		expect(detail.status).toBe("pending_grading");

		// Student entryScore untouched & no email sent
		const [stuRow] = await db
			.select()
			.from(schema.student)
			.where(eq(schema.student.id, "stu-1"));
		expect(stuRow?.entryScore).toBe("");
		expect(sendEmailMock).not.toHaveBeenCalled();

		// Student Portal must NOT leak teacher draft
		const portalRes = await app.request("/api/student/placement-test", {
			headers: { "x-test-user": "stu" },
		});
		expect(portalRes.status).toBe(200);
		const portalText = await portalRes.text();
		expect(portalText).not.toContain("Nháp học viên Minh");
		expect(portalText).not.toContain("draftJson");
	});

	test("CAS optimistic locking: expectedDraftVersion lệch trả 409 DRAFT_VERSION_CONFLICT kèm currentDraftVersion & draftUpdatedAt", async () => {
		// Save v0 -> v1
		const first = await app.request(
			`/api/leads/${leadId}/placement-submission/draft`,
			{
				method: "PATCH",
				headers: {
					"x-test-user": "t1",
					origin: CORS_ORIGIN,
					"content-type": "application/json",
				},
				body: JSON.stringify({
					expectedDraftVersion: 0,
					draft: { teacherFeedback: "Bản v1" },
				}),
			},
		);
		expect(first.status).toBe(200);
		const v1 = (await first.json()) as PlacementSubmissionDraftResponse;
		expect(v1.draftVersion).toBe(1);

		// Stale save with expectedDraftVersion: 0 -> 409
		const conflict = await app.request(
			`/api/leads/${leadId}/placement-submission/draft`,
			{
				method: "PATCH",
				headers: {
					"x-test-user": "t1",
					origin: CORS_ORIGIN,
					"content-type": "application/json",
				},
				body: JSON.stringify({
					expectedDraftVersion: 0,
					draft: { teacherFeedback: "Bản cũ đè lên" },
				}),
			},
		);
		expect(conflict.status).toBe(409);
		const body = (await conflict.json()) as PlacementDraftConflictResponse;
		expect(body).toEqual({
			error: PLACEMENT_DRAFT_CONFLICT_CODE,
			code: PLACEMENT_DRAFT_CONFLICT_CODE,
			currentDraftVersion: 1,
			draftUpdatedAt: v1.draftUpdatedAt,
		});

		// Ensure v1 was NOT overwritten
		const getRes = await app.request(
			`/api/leads/${leadId}/placement-submission`,
			{ headers: { "x-test-user": "t1" } },
		);
		const detail = (await getRes.json()) as PlacementSubmissionDetail;
		expect(detail.draftJson?.teacherFeedback).toBe("Bản v1");
	});

	test("Chốt điểm xóa draft_json = null & tăng draft_version + 1 nguyên tử, chặn request draft cũ và hỗ trợ re-grade", async () => {
		// 1. Save draft v0 -> v1
		const draft1 = await app.request(
			`/api/leads/${leadId}/placement-submission/draft`,
			{
				method: "PATCH",
				headers: {
					"x-test-user": "t1",
					origin: CORS_ORIGIN,
					"content-type": "application/json",
				},
				body: JSON.stringify({
					expectedDraftVersion: 0,
					draft: { teacherFeedback: "Nháp trước khi chốt" },
				}),
			},
		);
		expect(draft1.status).toBe(200);
		expect(
			((await draft1.json()) as PlacementSubmissionDraftResponse).draftVersion,
		).toBe(1);

		// 2. Final grade submit -> clears draft_json & bumps draft_version 1 -> 2
		const gradeRes = await app.request(
			`/api/leads/${leadId}/placement-submission`,
			{
				method: "PATCH",
				headers: {
					"x-test-user": "t1",
					origin: CORS_ORIGIN,
					"content-type": "application/json",
				},
				body: JSON.stringify({
					writingRubric: { task: 6.5, coherence: 6.5, lexical: 6, grammar: 6 },
					writingScore: 6.5,
					speakingRubric: null,
					speakingScore: null,
					courseId: "course-ielts-pre",
					teacherFeedback: "Đã chốt lần 1.",
					writingErrors: [],
					speakingErrors: [],
				}),
			},
		);
		expect(gradeRes.status).toBe(200);
		const graded = (await gradeRes.json()) as PlacementSubmissionDetail;
		expect(graded.status).toBe("graded");
		expect(graded.draftJson).toBeNull();
		expect(graded.draftVersion).toBe(2);
		expect(graded.draftUpdatedAt).toBeNull();
		expect(sendEmailMock).toHaveBeenCalledTimes(1);
		sendEmailMock.mockClear();

		// 3. Stale in-flight draft save with expectedDraftVersion: 1 MUST fail with 409
		const staleDraft = await app.request(
			`/api/leads/${leadId}/placement-submission/draft`,
			{
				method: "PATCH",
				headers: {
					"x-test-user": "t1",
					origin: CORS_ORIGIN,
					"content-type": "application/json",
				},
				body: JSON.stringify({
					expectedDraftVersion: 1,
					draft: { teacherFeedback: "Auto-save cũ tới trễ" },
				}),
			},
		);
		expect(staleDraft.status).toBe(409);
		const staleBody =
			(await staleDraft.json()) as PlacementDraftConflictResponse;
		expect(staleBody.code).toBe(PLACEMENT_DRAFT_CONFLICT_CODE);
		expect(staleBody.currentDraftVersion).toBe(2);
		expect(staleBody.draftUpdatedAt).toBeNull();

		// DB draft_json must remain null
		const [afterStale] = await db
			.select()
			.from(schema.placementTestSubmission)
			.where(eq(schema.placementTestSubmission.id, leadSubmissionId));
		expect(afterStale?.draftJson).toBeNull();

		// 4. Re-grade draft on already graded submission with current version (2) -> succeeds without changing published values
		const regradeDraft = await app.request(
			`/api/leads/${leadId}/placement-submission/draft`,
			{
				method: "PATCH",
				headers: {
					"x-test-user": "t1",
					origin: CORS_ORIGIN,
					"content-type": "application/json",
				},
				body: JSON.stringify({
					expectedDraftVersion: 2,
					draft: {
						writingScore: 7,
						teacherFeedback: "Nháp chỉnh sửa sau chốt",
					},
				}),
			},
		);
		expect(regradeDraft.status).toBe(200);
		const regradeSaved =
			(await regradeDraft.json()) as PlacementSubmissionDraftResponse;
		expect(regradeSaved.draftVersion).toBe(3);

		const getAfterRegradeDraft = await app.request(
			`/api/leads/${leadId}/placement-submission`,
			{ headers: { "x-test-user": "t1" } },
		);
		const detailAfterRegradeDraft =
			(await getAfterRegradeDraft.json()) as PlacementSubmissionDetail;
		expect(detailAfterRegradeDraft.status).toBe("graded");
		expect(detailAfterRegradeDraft.writingScore).toBe(6.5);
		expect(detailAfterRegradeDraft.teacherFeedback).toBe("Đã chốt lần 1.");
		expect(detailAfterRegradeDraft.draftJson?.writingScore).toBe(7);
		expect(detailAfterRegradeDraft.draftJson?.teacherFeedback).toBe(
			"Nháp chỉnh sửa sau chốt",
		);
		expect(sendEmailMock).not.toHaveBeenCalled();
	});

	test("Quyền truy cập: chặn TA (403) và cô lập khác org (404) trên cả 2 route draft, chặn payload sai (400)", async () => {
		const taLead = await app.request(
			`/api/leads/${leadId}/placement-submission/draft`,
			{
				method: "PATCH",
				headers: {
					"x-test-user": "ta",
					origin: CORS_ORIGIN,
					"content-type": "application/json",
				},
				body: JSON.stringify({ expectedDraftVersion: 0, draft: {} }),
			},
		);
		expect(taLead.status).toBe(403);

		const taStudent = await app.request(
			"/api/students/stu-1/placement-submission/draft",
			{
				method: "PATCH",
				headers: {
					"x-test-user": "ta",
					origin: CORS_ORIGIN,
					"content-type": "application/json",
				},
				body: JSON.stringify({ expectedDraftVersion: 0, draft: {} }),
			},
		);
		expect(taStudent.status).toBe(403);

		const crossOrgLead = await app.request(
			`/api/leads/${leadId}/placement-submission/draft`,
			{
				method: "PATCH",
				headers: {
					"x-test-user": "t2",
					origin: CORS_ORIGIN,
					"content-type": "application/json",
				},
				body: JSON.stringify({ expectedDraftVersion: 0, draft: {} }),
			},
		);
		expect(crossOrgLead.status).toBe(404);

		const crossOrgStudent = await app.request(
			"/api/students/stu-1/placement-submission/draft",
			{
				method: "PATCH",
				headers: {
					"x-test-user": "t2",
					origin: CORS_ORIGIN,
					"content-type": "application/json",
				},
				body: JSON.stringify({ expectedDraftVersion: 0, draft: {} }),
			},
		);
		expect(crossOrgStudent.status).toBe(404);

		// Invalid band step (e.g., 6.3) rejected with 400
		const badBand = await app.request(
			`/api/leads/${leadId}/placement-submission/draft`,
			{
				method: "PATCH",
				headers: {
					"x-test-user": "t1",
					origin: CORS_ORIGIN,
					"content-type": "application/json",
				},
				body: JSON.stringify({
					expectedDraftVersion: 0,
					draft: { writingScore: 6.3 },
				}),
			},
		);
		expect(badBand.status).toBe(400);
	});

	test("PATCH /api/leads/:id/placement-submission/draft chặn body > 512 KiB (413) và sai Content-Type (415) mà không sửa DB (#864)", async () => {
		const path = `/api/leads/${leadId}/placement-submission/draft`;
		const overPayload = JSON.stringify({
			expectedDraftVersion: 0,
			draft: { teacherFeedback: "x".repeat(512 * 1024 + 100) },
		});
		const overBytes = new TextEncoder().encode(overPayload);

		const wrongCt = await app.request(path, {
			method: "PATCH",
			headers: {
				"x-test-user": "t1",
				origin: CORS_ORIGIN,
				"content-type": "text/plain",
			},
			body: JSON.stringify({ expectedDraftVersion: 0, draft: {} }),
		});
		expect(wrongCt.status).toBe(415);

		const overCl = await app.request(path, {
			method: "PATCH",
			headers: {
				"x-test-user": "t1",
				origin: CORS_ORIGIN,
				"content-type": "application/json",
				"content-length": String(overBytes.byteLength),
			},
			body: overPayload,
		});
		expect(overCl.status).toBe(413);
		expect(await overCl.json()).toEqual({
			error: "payload too large",
			code: "PAYLOAD_TOO_LARGE",
		});

		const overStream = await app.request(
			new Request(`http://localhost${path}`, {
				method: "PATCH",
				headers: {
					"x-test-user": "t1",
					origin: CORS_ORIGIN,
					"content-type": "application/json",
				},
				body: new ReadableStream<Uint8Array>({
					start(controller) {
						controller.enqueue(overBytes);
						controller.close();
					},
				}),
				duplex: "half",
			} as RequestInit),
		);
		expect(overStream.status).toBe(413);

		const [sub] = await db
			.select()
			.from(schema.placementTestSubmission)
			.where(eq(schema.placementTestSubmission.id, leadSubmissionId));
		expect(sub?.draftVersion).toBe(0);
		expect(sub?.draftJson).toBeNull();
	});
});
