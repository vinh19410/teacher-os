import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import type { LeadListResponse } from "@teacher-os/api/lead-contracts";
import {
	buildPlacementSnapshot,
	type PlacementContent,
	type PlacementSubmissionDetail,
} from "@teacher-os/api/placement-test-contracts";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { beforeEach, describe, expect, test } from "vitest";
import {
	buildApp,
	type Db,
	enforceDeclaredSize,
	type MediaByteRange,
	type MediaStore,
	type ServerApp,
} from "../app";

const CORS_ORIGIN = "http://localhost:8001";
const PROFILE_ORIGIN = "https://msmy.io.vn";
const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../packages/db/src/migrations", import.meta.url).href,
);

function createMemoryMediaStore(): MediaStore {
	const objects = new Map<string, { bytes: Uint8Array; contentType: string }>();
	return {
		async put(key, body, { contentType, size }) {
			const counted = enforceDeclaredSize(body, size);
			const reader = counted.stream.getReader();
			const chunks: Uint8Array[] = [];
			let total = 0;
			while (true) {
				const { done, value } = await reader.read();
				if (done) break;
				if (value) {
					chunks.push(value);
					total += value.byteLength;
				}
			}
			const bytes = new Uint8Array(total);
			let offset = 0;
			for (const chunk of chunks) {
				bytes.set(chunk, offset);
				offset += chunk.byteLength;
			}
			objects.set(key, { bytes, contentType });
		},
		async get(key, range?: MediaByteRange) {
			const found = objects.get(key);
			if (!found) return null;
			const slice = range
				? found.bytes.subarray(range.offset, range.offset + range.length)
				: found.bytes;
			return {
				body: new ReadableStream<Uint8Array>({
					start(controller) {
						controller.enqueue(slice);
						controller.close();
					},
				}),
				contentType: found.contentType,
				size: found.bytes.byteLength,
				...(range ? { range } : {}),
			};
		},
		async delete(key) {
			objects.delete(key);
		},
	};
}

function makeSampleContent(): PlacementContent {
	return {
		bands: [
			{
				min: 0,
				max: 29,
				cefr: "Pre-A1",
				course: "foundation-core",
				displayCourse: "Chưa đủ nền cho Level 1",
				advice: "Học nền tảng.",
			},
			{
				min: 30,
				max: 54,
				cefr: "A1",
				course: "comm-1",
				displayCourse: "Communication English Level 1",
				advice: "Học Level 1.",
			},
			{
				min: 55,
				max: 67,
				cefr: "A2",
				course: "comm-1",
				displayCourse: "Communication English Level 1",
				advice: "Chắc nền A2.",
			},
			{
				min: 68,
				max: 84,
				cefr: "A2+ / B1 thấp",
				course: "comm-2",
				displayCourse: "Communication English Level 2",
				advice: "Học Level 2.",
			},
			{
				min: 85,
				max: 100,
				cefr: "B1 trở lên",
				course: "comm-3",
				displayCourse: "Vượt Level 2",
				advice: "Học B1+.",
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
						audioId: "11111111-1111-4111-8111-111111111111",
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
						id: "ra",
						partLabel: "Part 1",
						kind: "sign",
						instruction: "Choose.",
						title: "POOL",
						body: "POOL CLOSED MONDAY",
						questions: [
							{
								id: "r-a1",
								level: "A1",
								prompt: "",
								options: ["Open", "Closed Monday", "Free"],
								answer: 1,
							},
						],
					},
				],
			},
			{
				id: "writing",
				title: "Writing",
				promptTitle: "Email",
				promptBody: "Write an email.",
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
						prompt: "Name?",
						prepSeconds: 5,
						answerSeconds: 20,
					},
				],
			},
		],
	};
}

describe("leads placement-submission routes (#721)", () => {
	let db: Db;
	let store: MediaStore;
	let app: ServerApp;
	let leadId: string;

	beforeEach(async () => {
		const client = createClient({ url: "file::memory:" });
		const raw = drizzle(client, { schema });
		await migrateTestDb(raw, { migrationsFolder: MIGRATIONS_DIR });
		db = raw as unknown as Db;
		store = createMemoryMediaStore();

		await db.insert(schema.organization).values([
			{ id: "org-1", name: "Cô Mỹ" },
			{ id: "org-2", name: "Org khác" },
		]);
		await db.insert(schema.user).values([
			{
				id: "u-t1",
				name: "Cô Mỹ",
				email: "my@test.local",
				role: "teacher",
			},
			{
				id: "u-t2",
				name: "Cô Hoa",
				email: "hoa@test.local",
				role: "teacher",
			},
			{
				id: "u-ta",
				name: "Trợ giảng",
				email: "ta@test.local",
				role: "teacher",
			},
		]);
		await db.insert(schema.membership).values([
			{ id: "m-1", orgId: "org-1", userId: "u-t1", role: "teacher" },
			{ id: "m-2", orgId: "org-2", userId: "u-t2", role: "teacher" },
			{ id: "m-3", orgId: "org-1", userId: "u-ta", role: "ta" },
		]);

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
			corsOrigin: CORS_ORIGIN,
			leadOrgId: "org-1",
			leadOrigins: [PROFILE_ORIGIN],
			leadIpSecret: "secret",
			getMediaStore: () => store,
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
				return null;
			},
		});

		const submitRes = await app.request("/public/placement-test/submissions", {
			method: "POST",
			headers: {
				origin: PROFILE_ORIGIN,
				"content-type": "application/json",
			},
			body: JSON.stringify({
				lead: { name: "Học viên A", phone: "0905556677" },
				answers: {
					listening: { "l-a1": 1 },
					vocabGrammar: { "gv-01": 1 },
					reading: { "r-a1": 1 },
				},
				writingText:
					"Hi Ben, I live in District 9 with my sister. On weekends I go cycling and drink coffee.",
				speakingMode: "upload",
				speakingDurationSec: 55,
			}),
		});
		const created = (await submitRes.json()) as {
			submissionId: string;
			leadId: string;
			uploadToken: string;
		};
		leadId = created.leadId;

		const webm = new Uint8Array([
			0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0x82, 0x84,
			0x77, 0x65, 0x62, 0x6d, 0x11, 0x22, 0x33, 0x44,
		]);
		const putMedia = await app.request(
			`/public/placement-test/submissions/${created.submissionId}/speaking-media`,
			{
				method: "PUT",
				headers: {
					origin: PROFILE_ORIGIN,
					"x-upload-token": created.uploadToken,
					"x-media-filename": "speaking.webm",
					"content-type": "video/webm",
					"content-length": String(webm.byteLength),
				},
				body: webm,
			},
		);
		expect(putMedia.status).toBe(200);
	});

	test("chặn ta (403) và cô lập IDOR khác org (404); trả submission + media Range 206 kèm CORP/CSP", async () => {
		const taRes = await app.request(
			`/api/leads/${leadId}/placement-submission`,
			{
				headers: { "x-test-user": "ta" },
			},
		);
		expect(taRes.status).toBe(403);

		const idorRes = await app.request(
			`/api/leads/${leadId}/placement-submission`,
			{
				headers: { "x-test-user": "t2" },
			},
		);
		expect(idorRes.status).toBe(404);

		const idorMedia = await app.request(
			`/api/leads/${leadId}/placement-submission/media`,
			{
				headers: { "x-test-user": "t2" },
			},
		);
		expect(idorMedia.status).toBe(404);

		const listRes = await app.request("/api/leads", {
			headers: { "x-test-user": "t1" },
		});
		expect(listRes.status).toBe(200);
		const list = (await listRes.json()) as LeadListResponse;
		const row = list.rows.find((r) => r.id === leadId);
		expect(row?.hasPlacementSubmission).toBe(true);
		expect(row?.placementSubmissionStatus).toBe("pending_grading");

		const detailRes = await app.request(
			`/api/leads/${leadId}/placement-submission`,
			{
				headers: { "x-test-user": "t1" },
			},
		);
		expect(detailRes.status).toBe(200);
		const detail = (await detailRes.json()) as PlacementSubmissionDetail;
		expect(detail.speakingStatus).toBe("uploaded");
		expect(detail.speakingMediaUrl).toBe(
			`/api/leads/${leadId}/placement-submission/media`,
		);
		expect(detail.writingWordCount).toBe(18);

		const rangeMedia = await app.request(
			`/api/leads/${leadId}/placement-submission/media`,
			{
				headers: {
					"x-test-user": "t1",
					range: "bytes=0-7",
				},
			},
		);
		expect(rangeMedia.status).toBe(206);
		expect(rangeMedia.headers.get("cross-origin-resource-policy")).toBe(
			"same-site",
		);
		expect(rangeMedia.headers.get("content-security-policy")).toBe(
			"default-src 'none'; sandbox",
		);
		expect(rangeMedia.headers.get("content-range")).toBe("bytes 0-7/20");
		expect((await rangeMedia.arrayBuffer()).byteLength).toBe(8);
	});

	test("PATCH /placement-submission lưu rubric IELTS Writing & Speaking, áp dụng quy tắc hạ 1 bậc Speaking và cập nhật Lead", async () => {
		// Listening/G&V/Reading = 100%, Writing = Band 7.0/9 (77.8%), Speaking = Band 1.0/9 (11.1% -> Pre-A1, index 0)
		// Trung bình = (100+100+100+77.78+11.11)/5 = 78% (band index 3: A2+/B1 thấp) -> bi-si=3 >= 2 => hạ xuống index 2 (A2)!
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
					writingRubric: { task: 7, coherence: 7, lexical: 7, grammar: 7 },
					writingScore: 7,
					speakingRubric: {
						fluency: 1,
						lexical: 1,
						grammar: 1,
						pronunciation: 1,
					},
					speakingScore: 1,
					courseId: "org-1:course:comm-level-1",
					teacherFeedback: "Cần phản xạ nói nhanh hơn.",
				}),
			},
		);
		expect(gradeRes.status).toBe(200);
		const graded = (await gradeRes.json()) as PlacementSubmissionDetail;
		expect(graded.status).toBe("graded");
		expect(graded.writingRubric).toEqual({
			task: 7,
			coherence: 7,
			lexical: 7,
			grammar: 7,
		});
		expect(graded.speakingRubric).toEqual({
			fluency: 1,
			lexical: 1,
			grammar: 1,
			pronunciation: 1,
		});
		expect(graded.writingScore).toBe(7);
		expect(graded.speakingScore).toBe(1);
		expect(graded.finalBandLevel).toBe("A2");
		expect(graded.finalCourseId).toBe("org-1:course:comm-level-1");
		expect(graded.finalDisplayCourse).toBe(
			"Giao Tiếp - Communication English Level 1",
		);
		expect(graded.finalNote).toContain("hạ 1 bậc");
		expect(graded.zaloText).toContain("Band 7.0/9");
		expect(graded.zaloText).toContain("Band 1.0/9");
		expect(graded.zaloText).toContain(
			"Khoa de xuat: Giao Tiếp - Communication English Level 1",
		);
		expect(graded.zaloText).toContain(
			"Nhan xet cua Co My: Cần phản xạ nói nhanh hơn.",
		);

		const [subRow] = await db
			.select()
			.from(schema.placementTestSubmission)
			.where(eq(schema.placementTestSubmission.id, graded.id));
		expect(subRow?.writingBand).toBe(7);
		expect(subRow?.writingScore).toBeNull();
		expect(subRow?.speakingBand).toBe(1);
		expect(subRow?.speakingScore).toBeNull();
		expect(subRow?.finalCourseId).toBe("org-1:course:comm-level-1");
		expect(subRow?.finalDisplayCourse).toBe(
			"Giao Tiếp - Communication English Level 1",
		);

		const [updatedLead] = await db
			.select()
			.from(schema.lead)
			.where(eq(schema.lead.id, leadId));
		expect(updatedLead?.course).toBe(
			"Giao Tiếp - Communication English Level 1",
		);
		expect(updatedLead?.placement).toContain("CEFR A2 (78%");
		expect(updatedLead?.placement).toContain("W 7.0/9");
		expect(updatedLead?.placement).toContain("S 1.0/9");

		const listRes = await app.request("/api/leads", {
			headers: { "x-test-user": "t1" },
		});
		const list = (await listRes.json()) as LeadListResponse;
		expect(
			list.rows.find((r) => r.id === leadId)?.placementSubmissionStatus,
		).toBe("graded");
	});

	test("PATCH /placement-submission bắt buộc chọn courseId hợp lệ; từ chối khóa bị ẩn nhưng cho phép giữ nguyên khi chấm lại", async () => {
		const baseBody = {
			writingRubric: { task: 6, coherence: 6, lexical: 6, grammar: 6 },
			writingScore: 6,
			speakingRubric: {
				fluency: 6,
				lexical: 6,
				grammar: 6,
				pronunciation: 6,
			},
			speakingScore: 6,
			teacherFeedback: "Ổn.",
		};
		const headers = {
			"x-test-user": "t1",
			origin: CORS_ORIGIN,
			"content-type": "application/json",
		};

		// 1. Thiếu courseId -> 400
		const missingRes = await app.request(
			`/api/leads/${leadId}/placement-submission`,
			{
				method: "PATCH",
				headers,
				body: JSON.stringify(baseBody),
			},
		);
		expect(missingRes.status).toBe(400);

		// 2. courseId không tồn tại hoặc thuộc org khác -> 422 COURSE_NOT_FOUND
		const missingCourseRes = await app.request(
			`/api/leads/${leadId}/placement-submission`,
			{
				method: "PATCH",
				headers,
				body: JSON.stringify({
					...baseBody,
					courseId: "org-2:course:comm-level-1",
				}),
			},
		);
		expect(missingCourseRes.status).toBe(422);
		expect(((await missingCourseRes.json()) as { code: string }).code).toBe(
			"COURSE_NOT_FOUND",
		);

		// 3. Ẩn khóa IELTS Pre IELTS -> chọn khi chấm lần đầu bị 422 COURSE_INACTIVE
		const hideRes = await app.request(
			"/api/courses/items/org-1:course:ielts-pre",
			{
				method: "PATCH",
				headers,
				body: JSON.stringify({ isActive: false }),
			},
		);
		expect(hideRes.status).toBe(200);

		const inactiveRes = await app.request(
			`/api/leads/${leadId}/placement-submission`,
			{
				method: "PATCH",
				headers,
				body: JSON.stringify({
					...baseBody,
					courseId: "org-1:course:ielts-pre",
				}),
			},
		);
		expect(inactiveRes.status).toBe(422);
		expect(((await inactiveRes.json()) as { code: string }).code).toBe(
			"COURSE_INACTIVE",
		);

		// 4. Chấm với khóa IELTS Foundation đang active -> 200
		const firstGrade = await app.request(
			`/api/leads/${leadId}/placement-submission`,
			{
				method: "PATCH",
				headers,
				body: JSON.stringify({
					...baseBody,
					courseId: "org-1:course:ielts-foundation",
				}),
			},
		);
		expect(firstGrade.status).toBe(200);
		const firstDetail = (await firstGrade.json()) as PlacementSubmissionDetail;
		expect(firstDetail.finalCourseId).toBe("org-1:course:ielts-foundation");
		expect(firstDetail.finalDisplayCourse).toBe("IELTS - Foundation");

		// 5. Sau đó ẩn cả nhóm IELTS -> chấm lại vẫn giữ nguyên khóa cũ được (200),
		// nhưng đổi sang khóa khác cũng đang ẩn (ielts-pre) vẫn bị 422 COURSE_INACTIVE.
		const hideCatRes = await app.request(
			"/api/courses/categories/org-1:cat:ielts",
			{
				method: "PATCH",
				headers,
				body: JSON.stringify({ isActive: false }),
			},
		);
		expect(hideCatRes.status).toBe(200);

		const regradeSame = await app.request(
			`/api/leads/${leadId}/placement-submission`,
			{
				method: "PATCH",
				headers,
				body: JSON.stringify({
					...baseBody,
					courseId: "org-1:course:ielts-foundation",
					teacherFeedback: "Cập nhật nhận xét.",
				}),
			},
		);
		expect(regradeSame.status).toBe(200);
		const regraded = (await regradeSame.json()) as PlacementSubmissionDetail;
		expect(regraded.finalCourseId).toBe("org-1:course:ielts-foundation");
		expect(regraded.teacherFeedback).toBe("Cập nhật nhận xét.");

		const regradeOtherHidden = await app.request(
			`/api/leads/${leadId}/placement-submission`,
			{
				method: "PATCH",
				headers,
				body: JSON.stringify({
					...baseBody,
					courseId: "org-1:course:ielts-advanced",
				}),
			},
		);
		expect(regradeOtherHidden.status).toBe(422);
		expect(((await regradeOtherHidden.json()) as { code: string }).code).toBe(
			"COURSE_INACTIVE",
		);
	});

	test("tương thích ngược: đọc được bài đã chấm theo thang cũ (/15, /20) ở detail và public result", async () => {
		const token = "c".repeat(64);
		await db
			.update(schema.placementTestSubmission)
			.set({
				status: "graded",
				writingRubricJson: JSON.stringify({ ct: 4, or: 4, lg: 4 }),
				writingScore: 12,
				writingBand: null,
				speakingRubricJson: JSON.stringify({ gv: 4, dm: 3, pr: 4, ic: 3 }),
				speakingScore: 14,
				speakingBand: null,
				finalBandLevel: "A2+ / B1 thấp",
				finalCourse: "comm-2",
				finalDisplayCourse: "Communication English Level 2",
				finalScorePct: 80,
				teacherFeedback: "Bài cũ.",
				resultToken: token,
				resultPublishedAt: new Date(),
				gradedAt: new Date(),
			})
			.where(eq(schema.placementTestSubmission.leadId, leadId));

		const detailRes = await app.request(
			`/api/leads/${leadId}/placement-submission`,
			{ headers: { "x-test-user": "t1" } },
		);
		expect(detailRes.status).toBe(200);
		const detail = (await detailRes.json()) as PlacementSubmissionDetail;
		expect(detail.writingRubric).toEqual({ ct: 4, or: 4, lg: 4 });
		expect(detail.writingScore).toBe(12);
		expect(detail.speakingRubric).toEqual({ gv: 4, dm: 3, pr: 4, ic: 3 });
		expect(detail.speakingScore).toBe(14);
		expect(detail.zaloText).toContain("Writing: 12/15 (80%)");
		expect(detail.zaloText).toContain("Speaking: 14/20 (70%)");

		const pubRes = await app.request(`/public/placement-test/results/${token}`);
		expect(pubRes.status).toBe(200);
		const pub = (await pubRes.json()) as {
			writingRubric: unknown;
			writingScore: number | null;
			speakingRubric: unknown;
			speakingScore: number | null;
		};
		expect(pub.writingRubric).toEqual({ ct: 4, or: 4, lg: 4 });
		expect(pub.writingScore).toBe(12);
		expect(pub.speakingRubric).toEqual({ gv: 4, dm: 3, pr: 4, ic: 3 });
		expect(pub.speakingScore).toBe(14);
		expect(detail.writingCriterionComments).toBeNull();
		expect(detail.speakingCriterionComments).toBeNull();
	});

	test("PATCH /placement-submission lưu nhận xét từng tiêu chí (trim, null khi không chấm Speaking, giữ nguyên zaloText)", async () => {
		const headers = {
			"x-test-user": "t1",
			origin: CORS_ORIGIN,
			"content-type": "application/json",
		};

		// Quá 1000 ký tự trên một tiêu chí -> 400
		const tooLong = await app.request(
			`/api/leads/${leadId}/placement-submission`,
			{
				method: "PATCH",
				headers,
				body: JSON.stringify({
					writingRubric: { task: 6, coherence: 6, lexical: 6, grammar: 6 },
					writingScore: 6,
					courseId: "org-1:course:comm-level-1",
					writingCriterionComments: {
						task: "a".repeat(1001),
					},
				}),
			},
		);
		expect(tooLong.status).toBe(400);

		// Không chấm Speaking -> lưu speakingCriterionCommentsJson = null ngay cả khi client gửi kèm comments
		const writingOnlyRes = await app.request(
			`/api/leads/${leadId}/placement-submission`,
			{
				method: "PATCH",
				headers,
				body: JSON.stringify({
					writingRubric: { task: 6.5, coherence: 6, lexical: 6.5, grammar: 6 },
					writingScore: 6.5,
					speakingRubric: null,
					speakingScore: null,
					writingCriterionComments: {
						task: "  Đủ ý chính.  ",
						coherence: "  Nối câu mượt. ",
						lexical: "",
						grammar: "  Cẩn thận chia thì.  ",
					},
					speakingCriterionComments: {
						fluency: "Sẽ bị bỏ qua khi speakingRubric là null",
					},
					courseId: "org-1:course:comm-level-1",
					teacherFeedback: "Nhận xét chung.",
				}),
			},
		);
		expect(writingOnlyRes.status).toBe(200);
		const writingOnly =
			(await writingOnlyRes.json()) as PlacementSubmissionDetail;
		expect(writingOnly.writingCriterionComments).toEqual({
			task: "Đủ ý chính.",
			coherence: "Nối câu mượt.",
			lexical: "",
			grammar: "Cẩn thận chia thì.",
		});
		expect(writingOnly.speakingCriterionComments).toBeNull();
		expect(writingOnly.zaloText).not.toContain("Đủ ý chính.");
		expect(writingOnly.zaloText).toContain(
			"Nhan xet cua Co My: Nhận xét chung.",
		);

		const [subRow] = await db
			.select()
			.from(schema.placementTestSubmission)
			.where(eq(schema.placementTestSubmission.id, writingOnly.id));
		expect(subRow?.writingCriterionCommentsJson).toBe(
			JSON.stringify({
				task: "Đủ ý chính.",
				coherence: "Nối câu mượt.",
				lexical: "",
				grammar: "Cẩn thận chia thì.",
			}),
		);
		expect(subRow?.speakingCriterionCommentsJson).toBeNull();
	});

	test("PATCH /placement-submission giới hạn body 512 KiB (200 đúng biên, 413 vượt biên kể cả chunked/spoof, 415 Content-Type, giữ thứ tự 401/403) (#864)", async () => {
		const maxBytes = 512 * 1024;
		const encoder = new TextEncoder();
		const path = `/api/leads/${leadId}/placement-submission`;
		const validObj = {
			writingRubric: { task: 6, coherence: 6, lexical: 6, grammar: 6 },
			writingScore: 6,
			speakingRubric: {
				fluency: 6,
				lexical: 6,
				grammar: 6,
				pronunciation: 6,
			},
			speakingScore: 6,
			courseId: "org-1:course:comm-level-1",
			teacherFeedback: "Ổn.",
		};
		const baseJson = JSON.stringify(validObj);
		const baseBytes = encoder.encode(baseJson).byteLength;
		const exactPayload = `${baseJson.slice(0, -1)}${" ".repeat(maxBytes - baseBytes)}}`;
		expect(encoder.encode(exactPayload).byteLength).toBe(maxBytes);
		const overPayload = `${baseJson.slice(0, -1)}${" ".repeat(maxBytes - baseBytes + 1)}}`;
		expect(encoder.encode(overPayload).byteLength).toBe(maxBytes + 1);
		const overBytes = encoder.encode(overPayload);

		const makeStream = () =>
			new ReadableStream<Uint8Array>({
				start(controller) {
					controller.enqueue(overBytes);
					controller.close();
				},
			});

		// 1. Thứ tự guard: 401 và 403 chạy trước khi đọc body quá cỡ
		const unauthRes = await app.request(path, {
			method: "PATCH",
			headers: {
				origin: CORS_ORIGIN,
				"content-type": "application/json",
				"content-length": String(overBytes.byteLength),
			},
			body: overPayload,
		});
		expect(unauthRes.status).toBe(401);

		const taRes = await app.request(path, {
			method: "PATCH",
			headers: {
				"x-test-user": "ta",
				origin: CORS_ORIGIN,
				"content-type": "application/json",
				"content-length": String(overBytes.byteLength),
			},
			body: overPayload,
		});
		expect(taRes.status).toBe(403);
		expect(((await taRes.json()) as { code?: string }).code).toBe(
			"leads-forbidden",
		);

		// 2. Content-Type sai -> 415
		const wrongCt = await app.request(path, {
			method: "PATCH",
			headers: {
				"x-test-user": "t1",
				origin: CORS_ORIGIN,
				"content-type": "text/plain",
			},
			body: baseJson,
		});
		expect(wrongCt.status).toBe(415);

		// 3. Quá 512 KiB (+1 byte): Content-Length, chunked stream không Content-Length, và spoof Content-Length: 10 -> đều 413
		const overWithCl = await app.request(path, {
			method: "PATCH",
			headers: {
				"x-test-user": "t1",
				origin: CORS_ORIGIN,
				"content-type": "application/json",
				"content-length": String(overBytes.byteLength),
			},
			body: overPayload,
		});
		expect(overWithCl.status).toBe(413);
		expect(await overWithCl.json()).toEqual({
			error: "payload too large",
			code: "PAYLOAD_TOO_LARGE",
		});

		const overChunked = await app.request(
			new Request(`http://localhost${path}`, {
				method: "PATCH",
				headers: {
					"x-test-user": "t1",
					origin: CORS_ORIGIN,
					"content-type": "application/json",
				},
				body: makeStream(),
				duplex: "half",
			} as RequestInit),
		);
		expect(overChunked.status).toBe(413);
		expect(await overChunked.json()).toEqual({
			error: "payload too large",
			code: "PAYLOAD_TOO_LARGE",
		});

		const overSpoofCl = await app.request(
			new Request(`http://localhost${path}`, {
				method: "PATCH",
				headers: {
					"x-test-user": "t1",
					origin: CORS_ORIGIN,
					"content-type": "application/json",
					"content-length": "10",
				},
				body: makeStream(),
				duplex: "half",
			} as RequestInit),
		);
		expect(overSpoofCl.status).toBe(413);
		expect(await overSpoofCl.json()).toEqual({
			error: "payload too large",
			code: "PAYLOAD_TOO_LARGE",
		});

		// DB không bị sửa sau 3 lượt 413
		const [subBefore] = await db
			.select()
			.from(schema.placementTestSubmission)
			.where(eq(schema.placementTestSubmission.leadId, leadId));
		expect(subBefore?.status).toBe("pending_grading");
		expect(subBefore?.gradedAt).toBeNull();

		// 4. Đúng biên 524.288 bytes -> 200
		const exactRes = await app.request(path, {
			method: "PATCH",
			headers: {
				"x-test-user": "t1",
				origin: CORS_ORIGIN,
				"content-type": "application/json",
				"content-length": String(maxBytes),
			},
			body: exactPayload,
		});
		expect(exactRes.status).toBe(200);
	});
});

describe("TEACHER_EMAILS org drift cho public placement & leads (#742)", () => {
	test("fallback đọc đề/audio từ LEAD_ORG_ID khi org giáo viên chưa phát hành, ghi submission + speaking-media vào org giáo viên, ưu tiên đề riêng sau khi phát hành", async () => {
		const client = createClient({ url: "file::memory:" });
		const raw = drizzle(client, { schema });
		await migrateTestDb(raw, { migrationsFolder: MIGRATIONS_DIR });
		const db = raw as unknown as Db;
		const store = createMemoryMediaStore();
		const audioStore = createMemoryMediaStore();

		await db.insert(schema.organization).values([
			{ id: "org-qa", name: "QA Org" },
			{ id: "org-my", name: "Cô Mỹ Org" },
		]);
		await db.insert(schema.user).values([
			{
				id: "u-my",
				name: "Cô Mỹ",
				email: "my@teacher.vn",
				emailVerified: false,
				role: "teacher",
			},
		]);
		await db
			.insert(schema.membership)
			.values([
				{ id: "m-my", orgId: "org-my", userId: "u-my", role: "teacher" },
			]);
		await db.insert(schema.lead).values({
			id: "qa-lead-1",
			orgId: "org-qa",
			name: "QA Old Lead",
			phone: "0905556677",
			email: "qa@old.local",
			source: "placement-test",
			status: "new",
			submitCount: 1,
		});

		const qaAudioId = "11111111-1111-4111-8111-111111111111";
		const qaAudioBytes = new Uint8Array([
			0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
		]);
		await audioStore.put(
			`placement/org-qa/${qaAudioId}`,
			new ReadableStream({
				start(controller) {
					controller.enqueue(qaAudioBytes);
					controller.close();
				},
			}),
			{ contentType: "audio/mpeg", size: qaAudioBytes.byteLength },
		);
		await db.insert(schema.placementTestAudio).values({
			id: qaAudioId,
			orgId: "org-qa",
			objectKey: `placement/org-qa/${qaAudioId}`,
			name: "qa-clip.mp3",
			contentType: "audio/mpeg",
			size: qaAudioBytes.byteLength,
		});

		const qaContent = makeSampleContent();
		qaContent.parts[2].title = "QA Fallback Reading";
		const qaSnapshot = buildPlacementSnapshot(qaContent, 1);
		await db.insert(schema.placementTest).values({
			orgId: "org-qa",
			draft: JSON.stringify(qaContent),
			published: JSON.stringify(qaSnapshot),
			revision: 1,
			publishedRevision: 1,
			publishedVersion: 1,
			publishedAt: new Date(),
			updatedAt: new Date(),
		});

		const app = buildApp({
			getDb: () => db,
			corsOrigin: CORS_ORIGIN,
			leadOrgId: "org-qa",
			teacherEmails: ["my@teacher.vn"],
			leadOrigins: [PROFILE_ORIGIN],
			leadIpSecret: "secret",
			getMediaStore: () => store,
			getLibraryAudioStore: () => audioStore,
			authHandler: async () => new Response("unused", { status: 404 }),
			getSessionUser: async (headers) => {
				if (headers.get("x-test-user") === "co-my") {
					return {
						userId: "u-my",
						userName: "Cô Mỹ",
						email: "my@teacher.vn",
						emailVerified: true,
						role: "teacher",
					};
				}
				return null;
			},
		});

		// 1. Khi org-my chưa phát hành: đọc đề và audio fallback từ org-qa.
		const publicGet = await app.request("/public/placement-test", {
			headers: { origin: PROFILE_ORIGIN },
		});
		expect(publicGet.status).toBe(200);
		const publicJson = (await publicGet.json()) as {
			parts: Array<{ title: string }>;
		};
		expect(publicJson.parts[2]?.title).toBe("QA Fallback Reading");

		const audioRes = await app.request(
			`/public/placement-test/audio/${qaAudioId}`,
			{ headers: { origin: PROFILE_ORIGIN } },
		);
		expect(audioRes.status).toBe(200);

		// 2. Nộp bài + speaking-media: ghi vào org-my, không gộp vào qa-lead-1.
		const submitRes = await app.request("/public/placement-test/submissions", {
			method: "POST",
			headers: {
				origin: PROFILE_ORIGIN,
				"content-type": "application/json",
			},
			body: JSON.stringify({
				lead: {
					name: "Thí Sinh Mới",
					phone: "0905556677",
					email: "ts@example.com",
				},
				answers: {
					listening: { "l-a1": 1 },
					vocabGrammar: { "gv-01": 1 },
					reading: { "r-a1": 1 },
				},
				writingText:
					"Hi Ben, I live in District 9 with my sister. On weekends I go cycling.",
				speakingMode: "upload",
				speakingDurationSec: 30,
			}),
		});
		expect(submitRes.status).toBe(201);
		const created = (await submitRes.json()) as {
			submissionId: string;
			leadId: string;
			uploadToken: string;
		};
		expect(created.leadId).not.toBe("qa-lead-1");

		const webm = new Uint8Array([
			0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0x82, 0x84,
			0x77, 0x65, 0x62, 0x6d, 0x11, 0x22, 0x33, 0x44,
		]);
		const putMedia = await app.request(
			`/public/placement-test/submissions/${created.submissionId}/speaking-media`,
			{
				method: "PUT",
				headers: {
					origin: PROFILE_ORIGIN,
					"x-upload-token": created.uploadToken,
					"x-media-filename": "speaking.webm",
					"content-type": "video/webm",
					"content-length": String(webm.byteLength),
				},
				body: webm,
			},
		);
		expect(putMedia.status).toBe(200);

		// 3. Giáo viên mở /api/leads chỉ thấy lead mới của org-my (không thấy qa-lead-1) và chấm chốt được.
		const listRes = await app.request("/api/leads", {
			headers: { "x-test-user": "co-my" },
		});
		expect(listRes.status).toBe(200);
		const list = (await listRes.json()) as LeadListResponse;
		expect(list.total).toBe(1);
		expect(list.rows[0]?.id).toBe(created.leadId);
		expect(list.rows[0]?.hasPlacementSubmission).toBe(true);

		const gradeRes = await app.request(
			`/api/leads/${created.leadId}/placement-submission`,
			{
				method: "PATCH",
				headers: {
					"x-test-user": "co-my",
					origin: CORS_ORIGIN,
					"content-type": "application/json",
				},
				body: JSON.stringify({
					writingRubric: { task: 7, coherence: 7, lexical: 7, grammar: 7 },
					writingScore: 7,
					speakingRubric: {
						fluency: 7,
						lexical: 7,
						grammar: 7,
						pronunciation: 7,
					},
					speakingScore: 7,
					courseId: "org-my:course:ielts-pre",
					teacherFeedback: "Tốt.",
				}),
			},
		);
		expect(gradeRes.status).toBe(200);
		const graded = (await gradeRes.json()) as PlacementSubmissionDetail;
		const token = new URL(graded.resultUrl ?? "").searchParams.get("t");
		expect(token).toBeTruthy();

		const resultRes = await app.request(
			`/public/placement-test/results/${token}`,
		);
		expect(resultRes.status).toBe(200);

		// 4. Khi org-my phát hành đề riêng -> ưu tiên đề org-my và cô lập audio của org-qa (404).
		const myContent = makeSampleContent();
		const firstClip = myContent.parts[0].clips[0];
		if (firstClip) firstClip.audioId = null;
		myContent.parts[2].title = "Cô Mỹ Own Reading";
		const mySnapshot = buildPlacementSnapshot(myContent, 2);
		await db.insert(schema.placementTest).values({
			orgId: "org-my",
			draft: JSON.stringify(myContent),
			published: JSON.stringify(mySnapshot),
			revision: 1,
			publishedRevision: 1,
			publishedVersion: 2,
			publishedAt: new Date(),
			updatedAt: new Date(),
		});

		const ownGet = await app.request("/public/placement-test", {
			headers: { origin: PROFILE_ORIGIN },
		});
		expect(ownGet.status).toBe(200);
		const ownJson = (await ownGet.json()) as {
			parts: Array<{ title: string }>;
		};
		expect(ownJson.parts[2]?.title).toBe("Cô Mỹ Own Reading");

		const blockedQaAudio = await app.request(
			`/public/placement-test/audio/${qaAudioId}`,
			{ headers: { origin: PROFILE_ORIGIN } },
		);
		expect(blockedQaAudio.status).toBe(404);
	});

	test("giữ upload speaking-media và link kết quả hoạt động cho submission cũ ở LEAD_ORG_ID sau khi TEACHER_EMAILS kích hoạt org mới (#742)", async () => {
		const client = createClient({ url: "file::memory:" });
		const raw = drizzle(client, { schema });
		await migrateTestDb(raw, { migrationsFolder: MIGRATIONS_DIR });
		const db = raw as unknown as Db;
		const store = createMemoryMediaStore();

		await db.insert(schema.organization).values([
			{ id: "org-qa", name: "QA Org" },
			{ id: "org-my", name: "Cô Mỹ Org" },
		]);
		await db.insert(schema.user).values([
			{
				id: "u-my",
				name: "Cô Mỹ",
				email: "my@teacher.vn",
				emailVerified: true,
				role: "teacher",
			},
		]);

		const qaContent = makeSampleContent();
		const qaClip0 = qaContent.parts[0].clips[0];
		if (qaClip0) qaClip0.audioId = null;
		await db.insert(schema.placementTest).values({
			orgId: "org-qa",
			draft: JSON.stringify(qaContent),
			published: JSON.stringify(buildPlacementSnapshot(qaContent, 1)),
			revision: 1,
			publishedRevision: 1,
			publishedVersion: 1,
			publishedAt: new Date(),
			updatedAt: new Date(),
		});

		const app = buildApp({
			getDb: () => db,
			corsOrigin: CORS_ORIGIN,
			leadOrgId: "org-qa",
			teacherEmails: ["my@teacher.vn"],
			leadOrigins: [PROFILE_ORIGIN],
			leadIpSecret: "secret",
			getMediaStore: () => store,
			authHandler: async () => new Response("unused", { status: 404 }),
			getSessionUser: async () => null,
		});

		// Trước khi u-my có membership: submission được tạo ở org-qa.
		const submitRes = await app.request("/public/placement-test/submissions", {
			method: "POST",
			headers: {
				origin: PROFILE_ORIGIN,
				"content-type": "application/json",
			},
			body: JSON.stringify({
				lead: {
					name: "Học Viên Chuyển Tiếp",
					phone: "0905123789",
					email: "transition@example.com",
				},
				answers: {
					listening: { "l-a1": 1 },
					vocabGrammar: { "gv-01": 1 },
					reading: { "r-a1": 1 },
				},
				writingText: "Hi Ben, I live in District 9 with my sister.",
				speakingMode: "upload",
				speakingDurationSec: 25,
			}),
		});
		expect(submitRes.status).toBe(201);
		const created = (await submitRes.json()) as {
			submissionId: string;
			uploadToken: string;
		};

		// Sau đó giáo viên đăng nhập -> membership org-my được tạo -> resolveLeadTargetOrg chuyển sang org-my.
		await db.insert(schema.membership).values({
			id: "m-my",
			orgId: "org-my",
			userId: "u-my",
			role: "teacher",
		});

		const webm = new Uint8Array([
			0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0x82, 0x84,
			0x77, 0x65, 0x62, 0x6d, 0x11, 0x22, 0x33, 0x44,
		]);
		const putMedia = await app.request(
			`/public/placement-test/submissions/${created.submissionId}/speaking-media`,
			{
				method: "PUT",
				headers: {
					origin: PROFILE_ORIGIN,
					"x-upload-token": created.uploadToken,
					"x-media-filename": "speaking.webm",
					"content-type": "video/webm",
					"content-length": String(webm.byteLength),
				},
				body: webm,
			},
		);
		expect(putMedia.status).toBe(200);

		const resultToken = "a".repeat(64);
		await db
			.update(schema.placementTestSubmission)
			.set({
				status: "graded",
				resultToken,
				resultPublishedAt: new Date(),
				gradedAt: new Date(),
				finalBandLevel: "A2",
				finalDisplayCourse: "Level 1",
				finalScorePct: 70,
			})
			.where(eq(schema.placementTestSubmission.id, created.submissionId));

		const resultRes = await app.request(
			`/public/placement-test/results/${resultToken}`,
		);
		expect(resultRes.status).toBe(200);
	});
});
