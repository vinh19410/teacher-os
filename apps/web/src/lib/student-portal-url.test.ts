import { describe, expect, it } from "vitest";
import {
	buildStudentClassMaterialUrl,
	buildStudentClassSessionUrl,
	buildStudentVocabDeckUrl,
	buildStudentVocabGroupUrl,
	DEFAULT_STUDENT_PORTAL_ORIGIN,
	resolveStudentPortalOrigin,
} from "./student-portal-url";

describe("student-portal-url", () => {
	it("exposes production LMS origin fallback and normalizes clean origins", () => {
		expect(DEFAULT_STUDENT_PORTAL_ORIGIN).toBe("https://lms.msmy.io.vn");
		expect(resolveStudentPortalOrigin("https://lms.msmy.io.vn")).toBe(
			"https://lms.msmy.io.vn",
		);
		expect(resolveStudentPortalOrigin("https://lms.msmy.io.vn/")).toBe(
			"https://lms.msmy.io.vn",
		);
		expect(
			resolveStudentPortalOrigin("https://lms.staging.teacheros.io.vn"),
		).toBe("https://lms.staging.teacheros.io.vn");
		expect(resolveStudentPortalOrigin("http://localhost:8001")).toBe(
			"http://localhost:8001",
		);
	});

	it("falls back to production LMS origin for unsafe, opaque, credentialed, path/query/hash, or control-char origins", () => {
		for (const invalid of [
			"",
			"   ",
			"null",
			"/teacher",
			"file:///tmp",
			"javascript:alert(1)",
			"https://user:pass@lms.msmy.io.vn",
			"https://@lms.msmy.io.vn",
			"https://lms.staging.teacheros.io.vn\n",
			"https://lms.staging.teacheros.io.vn\r\n",
			"https://lms.staging.teacheros.io.vn\0",
			"https://lms.msmy.io.vn /foo",
			"https://lms.msmy.io.vn\\foo",
			"https://lms.staging.teacheros.io.vn/teacher",
			"https://lms.staging.teacheros.io.vn/teacher/..",
			"https://lms.staging.teacheros.io.vn/.",
			"https://lms.staging.teacheros.io.vn/%2e%2e",
			"https://lms.staging.teacheros.io.vn?x=1",
			"https://lms.staging.teacheros.io.vn?",
			"https://lms.staging.teacheros.io.vn#top",
		]) {
			expect(
				resolveStudentPortalOrigin(invalid),
				`expected ${JSON.stringify(invalid)} to fallback`,
			).toBe(DEFAULT_STUDENT_PORTAL_ORIGIN);
		}
	});

	it("builds /student/practice/vocabulary/<deckId> URL for valid deck IDs and trims/encodes safely", () => {
		expect(
			buildStudentVocabDeckUrl(
				"172644d3-ec3f-55b4-9a33-f28fea90334d",
				"https://lms.msmy.io.vn",
			),
		).toBe(
			"https://lms.msmy.io.vn/student/practice/vocabulary/172644d3-ec3f-55b4-9a33-f28fea90334d",
		);
		expect(
			buildStudentVocabDeckUrl(
				" 172644d3-ec3f-55b4-9a33-f28fea90334d ",
				"https://lms.staging.teacheros.io.vn/",
			),
		).toBe(
			"https://lms.staging.teacheros.io.vn/student/practice/vocabulary/172644d3-ec3f-55b4-9a33-f28fea90334d",
		);
		expect(
			buildStudentVocabDeckUrl("deck 1+a&b", "http://localhost:8001"),
		).toBe(
			"http://localhost:8001/student/practice/vocabulary/deck%201%2Ba%26b",
		);
		expect(
			buildStudentVocabDeckUrl(
				"172644d3-ec3f-55b4-9a33-f28fea90334d",
				"javascript:alert(1)",
			),
		).toBe(
			"https://lms.msmy.io.vn/student/practice/vocabulary/172644d3-ec3f-55b4-9a33-f28fea90334d",
		);
	});

	it("returns null for empty, dot-segment, slash/backslash, or control-char deck IDs", () => {
		for (const invalidDeckId of [
			"",
			"   ",
			".",
			"..",
			".env",
			"foo..bar",
			"deck/sub",
			"deck\\sub",
			"abc\n",
			"abc\u0000",
		]) {
			expect(
				buildStudentVocabDeckUrl(invalidDeckId, "https://lms.msmy.io.vn"),
				`expected ${JSON.stringify(invalidDeckId)} to return null`,
			).toBeNull();
		}
	});

	it("builds /student/classes/<classId>/sessions/<dateISO> URL for valid classId and calendar date", () => {
		expect(
			buildStudentClassSessionUrl(
				"3e882caf-21eb-4fa0-9761-4ae08e507471",
				"2026-11-30",
				"https://lms.staging.teacheros.io.vn",
			),
		).toBe(
			"https://lms.staging.teacheros.io.vn/student/classes/3e882caf-21eb-4fa0-9761-4ae08e507471/sessions/2026-11-30",
		);
		expect(
			buildStudentClassSessionUrl(
				" 3e882caf-21eb-4fa0-9761-4ae08e507471 ",
				" 2026-11-30 ",
				"https://lms.msmy.io.vn/",
			),
		).toBe(
			"https://lms.msmy.io.vn/student/classes/3e882caf-21eb-4fa0-9761-4ae08e507471/sessions/2026-11-30",
		);
		expect(
			buildStudentClassSessionUrl(
				"cls 1+a&b",
				"2026-11-30",
				"http://localhost:8001",
			),
		).toBe(
			"http://localhost:8001/student/classes/cls%201%2Ba%26b/sessions/2026-11-30",
		);
		expect(
			buildStudentClassSessionUrl(
				"3e882caf-21eb-4fa0-9761-4ae08e507471",
				"2026-11-30",
				"javascript:alert(1)",
			),
		).toBe(
			"https://lms.msmy.io.vn/student/classes/3e882caf-21eb-4fa0-9761-4ae08e507471/sessions/2026-11-30",
		);
	});

	it("returns null for unsafe classId or invalid/non-calendar dateISO", () => {
		for (const invalidClassId of [
			"",
			"   ",
			".",
			"..",
			".env",
			"foo..bar",
			"cls/sub",
			"cls\\sub",
			"abc\n",
			"abc\u0000",
		]) {
			expect(
				buildStudentClassSessionUrl(
					invalidClassId,
					"2026-11-30",
					"https://lms.msmy.io.vn",
				),
				`expected classId ${JSON.stringify(invalidClassId)} to return null`,
			).toBeNull();
		}

		for (const invalidDate of [
			"",
			"   ",
			"2026-2-5",
			"30/11/2026",
			"2026-02-30",
			"2026-13-01",
			"2026-11-30/extra",
			"2026-11-30\n",
			"2026-11-30\u0000",
		]) {
			expect(
				buildStudentClassSessionUrl(
					"3e882caf-21eb-4fa0-9761-4ae08e507471",
					invalidDate,
					"https://lms.msmy.io.vn",
				),
				`expected dateISO ${JSON.stringify(invalidDate)} to return null`,
			).toBeNull();
		}
	});

	it("builds /student/practice/vocabulary/groups/<groupId> URL for valid group IDs and rejects unsafe IDs fail-closed", () => {
		expect(
			buildStudentVocabGroupUrl(
				"172644d3-ec3f-55b4-9a33-f28fea90334d",
				"https://lms.msmy.io.vn",
			),
		).toBe(
			"https://lms.msmy.io.vn/student/practice/vocabulary/groups/172644d3-ec3f-55b4-9a33-f28fea90334d",
		);
		expect(
			buildStudentVocabGroupUrl(
				" 172644d3-ec3f-55b4-9a33-f28fea90334d ",
				"https://lms.staging.teacheros.io.vn/",
			),
		).toBe(
			"https://lms.staging.teacheros.io.vn/student/practice/vocabulary/groups/172644d3-ec3f-55b4-9a33-f28fea90334d",
		);
		expect(
			buildStudentVocabGroupUrl("group-1+a&b", "http://localhost:8001"),
		).toBe(
			"http://localhost:8001/student/practice/vocabulary/groups/group-1%2Ba%26b",
		);
		expect(
			buildStudentVocabGroupUrl(
				"172644d3-ec3f-55b4-9a33-f28fea90334d",
				"javascript:alert(1)",
			),
		).toBe(
			"https://lms.msmy.io.vn/student/practice/vocabulary/groups/172644d3-ec3f-55b4-9a33-f28fea90334d",
		);

		for (const invalidGroupId of [
			"",
			"   ",
			"group 1",
			"group\t1",
			".",
			"..",
			".env",
			"foo..bar",
			"grp/sub",
			"grp\\sub",
			"grp?x=1",
			"grp#top",
			"abc\n",
			"abc\u0000",
			"abc\u202Edef",
			"g".repeat(201),
		]) {
			expect(
				buildStudentVocabGroupUrl(invalidGroupId, "https://lms.msmy.io.vn"),
				`expected groupId ${JSON.stringify(invalidGroupId)} to return null`,
			).toBeNull();
		}
	});

	it("builds /student/classes/<classId>/materials/<materialId> URL for valid IDs and rejects unsafe IDs fail-closed", () => {
		const validClassId = "3e882caf-21eb-4fa0-9761-4ae08e507471";
		const validMaterialId = "9f114b70-8a2c-4d5e-b6f7-0123456789ab";

		expect(
			buildStudentClassMaterialUrl(
				validClassId,
				validMaterialId,
				"https://lms.msmy.io.vn",
			),
		).toBe(
			`https://lms.msmy.io.vn/student/classes/${validClassId}/materials/${validMaterialId}`,
		);
		expect(
			buildStudentClassMaterialUrl(
				` ${validClassId} `,
				` ${validMaterialId} `,
				"https://lms.staging.teacheros.io.vn/",
			),
		).toBe(
			`https://lms.staging.teacheros.io.vn/student/classes/${validClassId}/materials/${validMaterialId}`,
		);
		expect(
			buildStudentClassMaterialUrl(
				"cls-1+a&b",
				"mat-2+c&d",
				"http://localhost:8001",
			),
		).toBe(
			"http://localhost:8001/student/classes/cls-1%2Ba%26b/materials/mat-2%2Bc%26d",
		);
		expect(
			buildStudentClassMaterialUrl(
				validClassId,
				validMaterialId,
				"javascript:alert(1)",
			),
		).toBe(
			`https://lms.msmy.io.vn/student/classes/${validClassId}/materials/${validMaterialId}`,
		);

		const invalidIds = [
			"",
			"   ",
			"id 1",
			"id\t1",
			".",
			"..",
			".env",
			"foo..bar",
			"a/b",
			"a\\b",
			"a?x=1",
			"a#top",
			"abc\n",
			"abc\u0000",
			"abc\u202Edef",
			"x".repeat(201),
		];
		for (const invalidId of invalidIds) {
			expect(
				buildStudentClassMaterialUrl(
					invalidId,
					validMaterialId,
					"https://lms.msmy.io.vn",
				),
				`expected classId ${JSON.stringify(invalidId)} to return null`,
			).toBeNull();
			expect(
				buildStudentClassMaterialUrl(
					validClassId,
					invalidId,
					"https://lms.msmy.io.vn",
				),
				`expected materialId ${JSON.stringify(invalidId)} to return null`,
			).toBeNull();
		}
	});
});
