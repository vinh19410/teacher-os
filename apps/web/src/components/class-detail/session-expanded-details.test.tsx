// @vitest-environment jsdom

import type {
	LessonMaterialView,
	SyllabusBankMaterialRef,
} from "@teacher-os/api/material-contracts";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SessionExpandedDetails } from "@/components/class-detail/session-expanded-details";
import {
	renderWithKernel,
	snapshotFixture,
	startKernelServer,
} from "@/test/kernel-harness";

const slicedLecture: LessonMaterialView = {
	id: "mat-lec-1",
	folderId: null,
	title: "Writing Task 2: Studying Abroad",
	description: "",
	kind: "file",
	url: null,
	mimeType: "application/pdf",
	sizeBytes: 491 * 1024,
	originalName: "studying-abroad.pdf",
	usageCount: 1,
	createdAt: "2026-12-01T00:00:00.000Z",
	updatedAt: "2026-12-01T00:00:00.000Z",
	position: 0,
	attachedAt: "2026-12-05T00:00:00.000Z",
	category: "lecture",
	sourceTitle: "IELTS_Bridge_Textbook.pdf",
	sourcePageStart: 60,
	sourcePageEnd: 62,
};

const extendedDoc: LessonMaterialView = {
	id: "mat-ext-1",
	folderId: null,
	title: "Sample Essay Band 8",
	description: "",
	kind: "link",
	url: "https://example.com/essay",
	mimeType: null,
	sizeBytes: null,
	originalName: null,
	usageCount: 1,
	createdAt: "2026-12-01T00:00:00.000Z",
	updatedAt: "2026-12-01T00:00:00.000Z",
	position: 1,
	attachedAt: "2026-12-05T00:00:00.000Z",
	category: "homework",
};

const curriculumMat: SyllabusBankMaterialRef = {
	id: "mat-cur-1",
	title: "Handout từ giáo trình",
	description: "",
	kind: "file",
	url: null,
	mimeType: "application/pdf",
	sizeBytes: 1200,
	originalName: "curriculum.pdf",
	position: 0,
};

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

describe("SessionExpandedDetails", () => {
	it("renders live direct lecture, curriculum, and extended materials matching popup plus separate syllabus note", async () => {
		startKernelServer(snapshotFixture(), (req) => {
			if (
				req.method === "GET" &&
				req.path === "/api/classes/cl-1/sessions/2026-12-13/materials"
			) {
				return {
					status: 200,
					body: {
						items: [slicedLecture, extendedDoc],
						curriculumMaterials: [curriculumMat],
					},
				};
			}
			return undefined;
		});

		renderWithKernel(
			<SessionExpandedDetails
				classId="cl-1"
				dateISO="2026-12-13"
				fetchLiveMaterials={true}
				syllabusMaterialsNote="IELTS Bridge Textbook"
				objectives="Buổi 1 – Reading: All"
				hasCurriculumLesson={true}
			/>,
		);

		expect(
			await screen.findByText("Writing Task 2: Studying Abroad"),
		).toBeTruthy();
		expect(
			screen.getByText("IELTS_Bridge_Textbook.pdf · tr. 60–62"),
		).toBeTruthy();
		expect(screen.getByText("Handout từ giáo trình")).toBeTruthy();
		expect(screen.getByText("Từ giáo trình")).toBeTruthy();
		expect(screen.getByText("Sample Essay Band 8")).toBeTruthy();
		expect(screen.getByText("Tài liệu mở rộng")).toBeTruthy();
		expect(screen.getByText("Ghi chú giáo trình:")).toBeTruthy();
		expect(screen.getByText("IELTS Bridge Textbook")).toBeTruthy();
		expect(screen.getByText("Mục tiêu:")).toBeTruthy();
		expect(screen.getByText("Buổi 1 – Reading: All")).toBeTruthy();
	});

	it("hides Ghi chú giáo trình when syllabus note is empty or em-dash placeholder", async () => {
		startKernelServer(snapshotFixture(), (req) => {
			if (
				req.method === "GET" &&
				req.path === "/api/classes/cl-1/sessions/2026-12-13/materials"
			) {
				return { status: 200, body: { items: [], curriculumMaterials: [] } };
			}
			return undefined;
		});

		renderWithKernel(
			<SessionExpandedDetails
				classId="cl-1"
				dateISO="2026-12-13"
				fetchLiveMaterials={true}
				syllabusMaterialsNote="—"
				objectives={null}
				hasCurriculumLesson={false}
			/>,
		);

		expect(await screen.findByText("Chưa có tài liệu")).toBeTruthy();
		expect(screen.queryByText("Ghi chú giáo trình:")).toBeNull();
		expect(screen.queryByText("Mục tiêu:")).toBeNull();
	});

	it("shows error alert and retries fetch on Thử lại", async () => {
		let attempts = 0;
		startKernelServer(snapshotFixture(), (req) => {
			if (
				req.method === "GET" &&
				req.path === "/api/classes/cl-1/sessions/2026-12-13/materials"
			) {
				attempts += 1;
				if (attempts === 1) {
					return { status: 500, body: {} };
				}
				return {
					status: 200,
					body: { items: [slicedLecture], curriculumMaterials: [] },
				};
			}
			return undefined;
		});

		renderWithKernel(
			<SessionExpandedDetails
				classId="cl-1"
				dateISO="2026-12-13"
				fetchLiveMaterials={true}
				syllabusMaterialsNote={null}
				objectives={null}
				hasCurriculumLesson={false}
			/>,
		);

		const alert = await screen.findByRole("alert");
		expect(alert.textContent).toContain("Không lưu được — vui lòng thử lại.");

		fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
		await waitFor(() =>
			expect(screen.getByText("Writing Task 2: Studying Abroad")).toBeTruthy(),
		);
	});

	it("renders projected curriculum materials without calling session materials endpoint", async () => {
		const server = startKernelServer(snapshotFixture());

		renderWithKernel(
			<SessionExpandedDetails
				classId="cl-1"
				dateISO="2026-12-13"
				fetchLiveMaterials={false}
				projectedCurriculumMaterials={[curriculumMat]}
				syllabusMaterialsNote="Cam 15"
				objectives="So sánh số liệu"
				hasCurriculumLesson={true}
			/>,
		);

		expect(await screen.findByText("Handout từ giáo trình")).toBeTruthy();
		expect(screen.getByText("Từ giáo trình")).toBeTruthy();
		expect(screen.getByText("Ghi chú giáo trình:")).toBeTruthy();
		expect(screen.getByText("Cam 15")).toBeTruthy();
		expect(screen.getByText("Mục tiêu:")).toBeTruthy();
		expect(screen.getByText("So sánh số liệu")).toBeTruthy();
		expect(server.writes.some((w) => w.path.includes("/sessions/"))).toBe(
			false,
		);
	});
});
