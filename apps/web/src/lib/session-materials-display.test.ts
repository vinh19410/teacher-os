import type {
	LessonMaterialView,
	SyllabusBankMaterialRef,
} from "@teacher-os/api/material-contracts";
import { describe, expect, test } from "vitest";
import {
	formatMaterialSliceBadge,
	normalizeSyllabusMaterialNote,
	partitionSessionMaterials,
} from "./session-materials-display";

function makeMaterial(
	overrides: Partial<LessonMaterialView> = {},
): LessonMaterialView {
	return {
		id: "mat-1",
		folderId: null,
		title: "Handout",
		description: "",
		kind: "file",
		url: null,
		mimeType: "application/pdf",
		sizeBytes: 1024,
		originalName: "handout.pdf",
		usageCount: 1,
		createdAt: "2026-12-01T00:00:00.000Z",
		updatedAt: "2026-12-01T00:00:00.000Z",
		position: 0,
		attachedAt: "2026-12-01T00:00:00.000Z",
		...overrides,
	};
}

function makeCurriculumRef(
	overrides: Partial<SyllabusBankMaterialRef> = {},
): SyllabusBankMaterialRef {
	return {
		id: "cur-1",
		title: "Giáo trình PDF",
		description: "",
		kind: "file",
		url: null,
		mimeType: "application/pdf",
		sizeBytes: 2048,
		originalName: "book.pdf",
		position: 0,
		...overrides,
	};
}

describe("formatMaterialSliceBadge", () => {
	test("formats a single page with source title", () => {
		expect(
			formatMaterialSliceBadge({
				sourceTitle: "IELTS_Bridge_Textbook.pdf",
				sourcePageStart: 60,
				sourcePageEnd: 60,
			}),
		).toBe("IELTS_Bridge_Textbook.pdf · tr. 60");
	});

	test("formats a page range with source title", () => {
		expect(
			formatMaterialSliceBadge({
				sourceTitle: "IELTS_Bridge_Textbook.pdf",
				sourcePageStart: 60,
				sourcePageEnd: 62,
			}),
		).toBe("IELTS_Bridge_Textbook.pdf · tr. 60–62");
	});

	test("falls back to Sách gốc when sourceTitle is missing", () => {
		expect(
			formatMaterialSliceBadge({
				sourceTitle: null,
				sourcePageStart: 60,
				sourcePageEnd: 62,
			}),
		).toBe("Sách gốc · tr. 60–62");
	});

	test("returns null when page bounds are null or undefined", () => {
		expect(
			formatMaterialSliceBadge({
				sourceTitle: "Book.pdf",
				sourcePageStart: null,
				sourcePageEnd: 62,
			}),
		).toBeNull();
		expect(
			formatMaterialSliceBadge({
				sourceTitle: "Book.pdf",
				sourcePageStart: 60,
				sourcePageEnd: null,
			}),
		).toBeNull();
	});
});

describe("partitionSessionMaterials", () => {
	test("handles undefined or empty response safely", () => {
		expect(partitionSessionMaterials(undefined)).toEqual({
			lectureItems: [],
			curriculumItems: [],
			homeworkItems: [],
			totalCount: 0,
		});
		expect(partitionSessionMaterials({ items: [] })).toEqual({
			lectureItems: [],
			curriculumItems: [],
			homeworkItems: [],
			totalCount: 0,
		});
	});

	test("defaults missing category to lecture, separates homework, and deduplicates curriculumMaterials", () => {
		const lectureDefault = makeMaterial({ id: "m-1", title: "Bài giảng 1" });
		const lectureExplicit = makeMaterial({
			id: "m-2",
			title: "Bài giảng 2",
			category: "lecture",
		});
		const extended = makeMaterial({
			id: "m-3",
			title: "Tài liệu mở rộng",
			category: "homework",
		});
		const curDup = makeCurriculumRef({ id: "m-1", title: "Trùng direct" });
		const curOnly = makeCurriculumRef({
			id: "m-4",
			title: "Tài liệu giáo trình",
		});

		const result = partitionSessionMaterials({
			items: [lectureDefault, lectureExplicit, extended],
			curriculumMaterials: [curDup, curOnly],
		});

		expect(result.lectureItems.map((m) => m.id)).toEqual(["m-1", "m-2"]);
		expect(result.homeworkItems.map((m) => m.id)).toEqual(["m-3"]);
		expect(result.curriculumItems.map((m) => m.id)).toEqual(["m-4"]);
		expect(result.totalCount).toBe(4);
	});
});

describe("normalizeSyllabusMaterialNote", () => {
	test("returns null for empty values and the em-dash placeholder", () => {
		expect(normalizeSyllabusMaterialNote(null)).toBeNull();
		expect(normalizeSyllabusMaterialNote(undefined)).toBeNull();
		expect(normalizeSyllabusMaterialNote("")).toBeNull();
		expect(normalizeSyllabusMaterialNote("   ")).toBeNull();
		expect(normalizeSyllabusMaterialNote("—")).toBeNull();
		expect(normalizeSyllabusMaterialNote(" — ")).toBeNull();
	});

	test("trims non-empty notes", () => {
		expect(normalizeSyllabusMaterialNote("  IELTS Bridge Textbook  ")).toBe(
			"IELTS Bridge Textbook",
		);
	});
});
