// @vitest-environment jsdom

import type { LessonMaterialView } from "@teacher-os/api/material-contracts";
import {
	cleanup,
	fireEvent,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock("sonner", () => ({ toast: toastMock }));
vi.mock(
	"@teacher-os/ui/components/document-preview/blob-document-view",
	() => ({
		BlobDocumentThumbnail: (props: {
			blobUrl: string;
			mimeType: string;
			label: string;
		}) => (
			<div
				data-testid="blob-document-thumbnail"
				data-url={props.blobUrl}
				data-mime={props.mimeType}
				data-label={props.label}
			/>
		),
		BlobDocumentView: (props: {
			blobUrl: string;
			mimeType: string;
			label: string;
		}) => (
			<div
				data-testid="blob-document-view"
				data-url={props.blobUrl}
				data-mime={props.mimeType}
				data-label={props.label}
			/>
		),
	}),
);

import { SessionMaterialsModal } from "@/components/class-detail/session-materials-modal";
import { useData } from "@/lib/data-store";
import {
	classRow,
	enrollmentRow,
	renderWithKernel,
	snapshotFixture,
	startKernelServer,
} from "@/test/kernel-harness";

const directRow: LessonMaterialView = {
	id: "mat-direct",
	folderId: null,
	title: "Handout buổi 1",
	description: "",
	kind: "file",
	url: null,
	mimeType: "application/pdf",
	sizeBytes: 512,
	originalName: "handout.pdf",
	usageCount: 1,
	createdAt: "2026-11-01T00:00:00.000Z",
	updatedAt: "2026-11-01T00:00:00.000Z",
	position: 0,
	attachedAt: "2026-11-08T00:00:00.000Z",
};

function startSessionServer(body: unknown, role = "teacher") {
	const server = startKernelServer(
		snapshotFixture({ viewer: { role, canAccessFinance: false } }),
		(req) => {
			if (
				req.method === "GET" &&
				req.path === "/api/classes/cl-1/sessions/2026-11-10/materials"
			) {
				return { status: 200, body };
			}
			return undefined;
		},
	);
	const kernelFetch = globalThis.fetch;
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = new URL(String(input));
			if (
				(init?.method ?? "GET").toUpperCase() === "GET" &&
				/^\/api\/materials\/[^/]+\/file$/.test(url.pathname)
			) {
				return new Response(new Blob(["%PDF"], { type: "application/pdf" }), {
					status: 200,
					headers: { "content-type": "application/pdf" },
				});
			}
			return kernelFetch(input, init);
		}),
	);
	return server;
}

function lessonMaterial(
	overrides: Partial<LessonMaterialView> = {},
): LessonMaterialView {
	return {
		...directRow,
		...overrides,
	};
}

interface RecordedSessionUpload {
	pathname: string;
	method: string;
	fileName: string;
	contentType: string;
}

function startSessionUploadServer(options: {
	getItems: () => LessonMaterialView[];
	onUpload: (req: RecordedSessionUpload) => Response | Promise<Response>;
}) {
	startKernelServer(
		snapshotFixture({ viewer: { role: "teacher", canAccessFinance: false } }),
	);
	const kernelFetch = globalThis.fetch;
	const uploads: RecordedSessionUpload[] = [];
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = new URL(String(input));
			const method = (init?.method ?? "GET").toUpperCase();
			if (
				method === "GET" &&
				/^\/api\/materials\/[^/]+\/file$/.test(url.pathname)
			) {
				return new Response(new Blob(["%PDF"], { type: "application/pdf" }), {
					status: 200,
					headers: { "content-type": "application/pdf" },
				});
			}
			if (
				method === "GET" &&
				url.pathname === "/api/classes/cl-1/sessions/2026-11-10/materials"
			) {
				return new Response(JSON.stringify({ items: options.getItems() }), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			}
			if (
				method === "PUT" &&
				url.pathname === "/api/classes/cl-1/sessions/2026-11-10/materials/files"
			) {
				const headers = (init?.headers ?? {}) as Record<string, string>;
				const recorded: RecordedSessionUpload = {
					pathname: url.pathname,
					method,
					fileName: decodeURIComponent(headers["X-File-Name"] ?? ""),
					contentType: headers["Content-Type"] ?? "",
				};
				uploads.push(recorded);
				return options.onUpload(recorded);
			}
			return kernelFetch(input, init);
		}),
	);
	return { uploads };
}

function jsonResponse(status: number, body: unknown): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "content-type": "application/json" },
	});
}

const createObjectURL = vi.fn(() => "blob:session-preview");
const revokeObjectURL = vi.fn();

beforeEach(() => {
	URL.createObjectURL = createObjectURL;
	URL.revokeObjectURL = revokeObjectURL;
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	createObjectURL.mockClear();
	revokeObjectURL.mockClear();
	toastMock.success.mockClear();
	toastMock.error.mockClear();
});

function renderModal(onClose: () => void = vi.fn()) {
	return renderWithKernel(
		<SessionMaterialsModal
			classId="cl-1"
			dateISO="2026-11-10"
			sessionLabel="10/11"
			onClose={onClose}
		/>,
	);
}

describe("SessionMaterialsModal", () => {
	it("lists direct materials with inline preview and detach actions", async () => {
		startSessionServer({ items: [directRow] });
		renderModal();

		const dialog = await screen.findByRole("dialog", {
			name: "Tài liệu buổi 10/11",
		});
		const list = await within(dialog).findByRole("list", {
			name: "Tài liệu đã gắn",
		});
		expect(within(list).getByText("Handout buổi 1")).toBeTruthy();
		expect(
			within(list).getByRole("button", { name: "Gỡ Handout buổi 1" }),
		).toBeTruthy();
		// Thumbnail inline tự hiển thị ở đầu hàng và bấm vào mở modal phóng to.
		expect(
			await within(list).findByTestId("blob-document-thumbnail"),
		).toBeTruthy();
		expect(
			within(list).getByRole("button", { name: "Xem trước Handout buổi 1" }),
		).toBeTruthy();
		expect(
			within(dialog).queryByRole("list", { name: "Tài liệu từ giáo trình" }),
		).toBeNull();
	});

	it("renders curriculum materials read-only with inline preview, download link, and badge (#655)", async () => {
		startSessionServer({
			items: [directRow],
			curriculumMaterials: [
				{
					id: "mat-syllabus",
					title: "Cam 15 Test 1 Passage 1",
					description: "",
					kind: "file",
					url: null,
					mimeType: "application/pdf",
					sizeBytes: 2048,
					originalName: "cam15.pdf",
					position: 0,
				},
			],
		});
		renderModal();

		const dialog = await screen.findByRole("dialog", {
			name: "Tài liệu buổi 10/11",
		});
		const curriculum = await within(dialog).findByRole("list", {
			name: "Tài liệu từ giáo trình",
		});
		expect(
			within(curriculum).getByText("Cam 15 Test 1 Passage 1"),
		).toBeTruthy();
		expect(within(curriculum).getByText("Từ giáo trình")).toBeTruthy();
		expect(
			await within(curriculum).findByTestId("blob-document-thumbnail"),
		).toBeTruthy();
		expect(
			within(curriculum).getByRole("button", {
				name: "Xem trước Cam 15 Test 1 Passage 1",
			}),
		).toBeTruthy();
		expect(
			within(curriculum).getByRole("link", {
				name: "Tải xuống Cam 15 Test 1 Passage 1",
			}),
		).toBeTruthy();
		expect(within(curriculum).queryByRole("button", { name: /Gỡ/ })).toBeNull();
		expect(
			within(dialog).getByRole("button", { name: "Gỡ Handout buổi 1" }),
		).toBeTruthy();
	});

	it("shows the empty state only when both lists are empty", async () => {
		startSessionServer({ items: [] });
		renderModal();

		await screen.findByRole("dialog", { name: "Tài liệu buổi 10/11" });
		expect(await screen.findByTestId("session-materials-empty")).toBeTruthy();
	});

	it("still shows the empty hint state for a fresh session", async () => {
		startSessionServer({
			items: [],
			curriculumMaterials: [
				{
					id: "mat-syllabus",
					title: "Cam 15 Test 1 Passage 1",
					description: "",
					kind: "file",
					url: null,
					mimeType: "application/pdf",
					sizeBytes: 2048,
					originalName: "cam15.pdf",
					position: 0,
				},
			],
		});
		renderModal();

		const dialog = await screen.findByRole("dialog", {
			name: "Tài liệu buổi 10/11",
		});
		await within(dialog).findByRole("list", {
			name: "Tài liệu từ giáo trình",
		});
		expect(within(dialog).queryByTestId("session-materials-empty")).toBeNull();
	});

	it("hides attach, upload, and detach controls for ta while keeping open actions and curriculum list (#646)", async () => {
		startSessionServer(
			{
				items: [directRow],
				curriculumMaterials: [
					{
						id: "mat-syllabus",
						title: "Cam 15 Test 1 Passage 1",
						description: "",
						kind: "file",
						url: null,
						mimeType: "application/pdf",
						sizeBytes: 2048,
						originalName: "cam15.pdf",
						position: 0,
					},
				],
			},
			"ta",
		);
		renderModal();

		const dialog = await screen.findByRole("dialog", {
			name: "Tài liệu buổi 10/11",
		});
		const list = await within(dialog).findByRole("list", {
			name: "Tài liệu đã gắn",
		});
		expect(within(list).getByText("Handout buổi 1")).toBeTruthy();
		expect(
			within(list).getByRole("link", { name: "Tải xuống Handout buổi 1" }),
		).toBeTruthy();
		expect(
			within(dialog).queryByRole("button", { name: "Chọn từ ngân hàng" }),
		).toBeNull();
		expect(
			within(dialog).queryByRole("button", { name: "Tải lên mới" }),
		).toBeNull();
		expect(
			within(dialog).queryByLabelText("Chọn file tải lên cho buổi học"),
		).toBeNull();
		expect(
			within(list).queryByRole("button", { name: "Gỡ Handout buổi 1" }),
		).toBeNull();
		const curriculum = within(dialog).getByRole("list", {
			name: "Tài liệu từ giáo trình",
		});
		expect(
			within(curriculum).getByText("Cam 15 Test 1 Passage 1"),
		).toBeTruthy();

		cleanup();
		startSessionServer({ items: [] }, "ta");
		renderModal();
		const emptyDialog = await screen.findByRole("dialog", {
			name: "Tài liệu buổi 10/11",
		});
		const emptyEl = await within(emptyDialog).findByTestId(
			"session-materials-empty",
		);
		expect(emptyEl.textContent).toBe("Chưa có tài liệu nào cho buổi này.");
	});

	it("closes only the expanded preview dialog on Escape, keeping the session dialog open", async () => {
		startSessionServer({ items: [directRow] });
		renderModal();

		const dialog = await screen.findByRole("dialog", {
			name: "Tài liệu buổi 10/11",
		});
		fireEvent.click(
			await within(dialog).findByRole("button", {
				name: "Xem trước Handout buổi 1",
			}),
		);
		expect(
			await screen.findByRole("dialog", { name: "Handout buổi 1" }),
		).toBeTruthy();

		fireEvent.keyDown(document, { key: "Escape" });
		expect(screen.queryByRole("dialog", { name: "Handout buổi 1" })).toBeNull();
		expect(
			screen.getByRole("dialog", { name: "Tài liệu buổi 10/11" }),
		).toBeTruthy();
	});

	it("uploads multiple valid files in one selection, shows compact summary, and lets teacher dismiss it", async () => {
		const currentItems: LessonMaterialView[] = [];
		const resolvers = new Map<string, (res: Response) => void>();

		const { uploads } = startSessionUploadServer({
			getItems: () => [...currentItems],
			onUpload: (req) =>
				new Promise<Response>((resolve) => {
					resolvers.set(req.fileName, resolve);
				}),
		});

		renderModal();
		const dialog = await screen.findByRole("dialog", {
			name: "Tài liệu buổi 10/11",
		});
		await within(dialog).findByTestId("session-materials-empty");

		const fileInput = within(dialog).getByLabelText(
			"Chọn file tải lên cho buổi học",
		) as HTMLInputElement;
		expect(fileInput.multiple).toBe(true);

		fireEvent.change(fileInput, {
			target: {
				files: [
					new File(["%PDF-1"], "handout-1.pdf", { type: "application/pdf" }),
					new File(["%PDF-2"], "handout-2.pdf", { type: "application/pdf" }),
				],
			},
		});

		await waitFor(() => expect(resolvers.size).toBe(2));
		const uploadingBtn = within(dialog).getByRole("button", {
			name: "Đang tải lên (0/2)…",
		}) as HTMLButtonElement;
		expect(uploadingBtn.disabled).toBe(true);
		expect(uploadingBtn.getAttribute("aria-busy")).toBe("true");

		const item1 = lessonMaterial({
			id: "mat-up-1",
			title: "Handout phần 1",
			originalName: "handout-1.pdf",
			position: 0,
		});
		currentItems.push(item1);
		resolvers.get("handout-1.pdf")?.(jsonResponse(201, { item: item1 }));

		expect(
			await within(dialog).findByRole("button", {
				name: "Đang tải lên (1/2)…",
			}),
		).toBeTruthy();

		const item2 = lessonMaterial({
			id: "mat-up-2",
			title: "Handout phần 2",
			originalName: "handout-2.pdf",
			position: 1,
		});
		currentItems.push(item2);
		resolvers.get("handout-2.pdf")?.(jsonResponse(201, { item: item2 }));

		await waitFor(() =>
			expect(toastMock.success).toHaveBeenCalledWith(
				"Đã tải lên 2 file và gắn vào buổi học.",
			),
		);
		expect(uploads).toHaveLength(2);
		for (const upload of uploads) {
			expect(upload.method).toBe("PUT");
			expect(upload.pathname).toBe(
				"/api/classes/cl-1/sessions/2026-11-10/materials/files",
			);
		}

		const queueList = within(dialog).getByRole("list", {
			name: "Hàng đợi tải lên",
		});
		expect(within(queueList).getByText("handout-1.pdf")).toBeTruthy();
		expect(within(queueList).getByText("handout-2.pdf")).toBeTruthy();
		expect(within(dialog).getByText("Đã tải xong 2/2 file.")).toBeTruthy();

		const attachedList = await within(dialog).findByRole("list", {
			name: "Tài liệu đã gắn",
		});
		expect(within(attachedList).getByText("Handout phần 1")).toBeTruthy();
		expect(within(attachedList).getByText("Handout phần 2")).toBeTruthy();

		const dismissBtn = within(dialog).getByRole("button", {
			name: "Ẩn tiến độ tải lên",
		});
		expect(dismissBtn.textContent).toBe("Ẩn");
		fireEvent.click(dismissBtn);
		expect(
			within(dialog).queryByRole("list", { name: "Hàng đợi tải lên" }),
		).toBeNull();
	});

	it("uploads only the valid PDF in a mixed batch and reports unsupported file inline", async () => {
		const currentItems: LessonMaterialView[] = [];
		const { uploads } = startSessionUploadServer({
			getItems: () => [...currentItems],
			onUpload: (req) => {
				const created = lessonMaterial({
					id: "mat-valid-1",
					title: "Bài đọc buổi học",
					originalName: req.fileName,
					position: 0,
				});
				currentItems.push(created);
				return jsonResponse(201, { item: created });
			},
		});

		renderModal();
		const dialog = await screen.findByRole("dialog", {
			name: "Tài liệu buổi 10/11",
		});
		await within(dialog).findByTestId("session-materials-empty");

		const fileInput = within(dialog).getByLabelText(
			"Chọn file tải lên cho buổi học",
		) as HTMLInputElement;
		fireEvent.change(fileInput, {
			target: {
				files: [
					new File(["%PDF-1.4"], "bai-doc.pdf", { type: "application/pdf" }),
					new File(["<html>"], "trang-web.html", { type: "text/html" }),
				],
			},
		});

		await waitFor(() =>
			expect(toastMock.success).toHaveBeenCalledWith(
				"Đã tải lên 1 file và gắn vào buổi học.",
			),
		);
		expect(uploads).toEqual([
			{
				pathname: "/api/classes/cl-1/sessions/2026-11-10/materials/files",
				method: "PUT",
				fileName: "bai-doc.pdf",
				contentType: "application/pdf",
			},
		]);

		const queueList = within(dialog).getByRole("list", {
			name: "Hàng đợi tải lên",
		});
		expect(within(queueList).getByText("bai-doc.pdf")).toBeTruthy();
		expect(within(queueList).getByText("trang-web.html")).toBeTruthy();
		expect(within(queueList).getByText("Đã tải")).toBeTruthy();
		expect(within(queueList).getByText("Không hợp lệ")).toBeTruthy();
		expect(within(dialog).getByRole("alert").textContent).toMatch(
			/Định dạng chưa hỗ trợ/,
		);

		const attachedList = await within(dialog).findByRole("list", {
			name: "Tài liệu đã gắn",
		});
		expect(within(attachedList).getByText("Bài đọc buổi học")).toBeTruthy();
	});

	it("retries only the failed file after a partial server error", async () => {
		const currentItems: LessonMaterialView[] = [];
		let shouldFailSecond = true;
		const { uploads } = startSessionUploadServer({
			getItems: () => [...currentItems],
			onUpload: (req) => {
				if (req.fileName === "file-loi.pdf" && shouldFailSecond) {
					return jsonResponse(500, {});
				}
				const created = lessonMaterial({
					id: `mat-${uploads.length}`,
					title:
						req.fileName === "file-ok.pdf"
							? "Tài liệu thành công"
							: "Tài liệu thử lại",
					originalName: req.fileName,
					position: currentItems.length,
				});
				currentItems.push(created);
				return jsonResponse(201, { item: created });
			},
		});

		renderModal();
		const dialog = await screen.findByRole("dialog", {
			name: "Tài liệu buổi 10/11",
		});
		await within(dialog).findByTestId("session-materials-empty");

		const fileInput = within(dialog).getByLabelText(
			"Chọn file tải lên cho buổi học",
		) as HTMLInputElement;
		fireEvent.change(fileInput, {
			target: {
				files: [
					new File(["%PDF-1"], "file-ok.pdf", { type: "application/pdf" }),
					new File(["%PDF-2"], "file-loi.pdf", { type: "application/pdf" }),
				],
			},
		});

		await waitFor(() =>
			expect(toastMock.success).toHaveBeenCalledWith(
				"Đã tải lên 1 file và gắn vào buổi học.",
			),
		);
		expect(uploads).toHaveLength(2);
		expect(within(dialog).getByRole("alert").textContent).toMatch(
			/Không lưu được/,
		);

		const retryBtn = within(dialog).getByRole("button", {
			name: "Thử lại 1 file lỗi",
		});
		shouldFailSecond = false;
		toastMock.success.mockClear();
		fireEvent.click(retryBtn);

		await waitFor(() =>
			expect(toastMock.success).toHaveBeenCalledWith(
				"Đã tải lên 2 file và gắn vào buổi học.",
			),
		);
		expect(uploads).toHaveLength(3);
		expect(uploads[2]?.fileName).toBe("file-loi.pdf");
		expect(
			within(dialog).queryByRole("button", { name: /Thử lại/ }),
		).toBeNull();
		expect(within(dialog).queryByRole("alert")).toBeNull();
		expect(within(dialog).getByText("Đã tải xong 2/2 file.")).toBeTruthy();

		const attachedList = await within(dialog).findByRole("list", {
			name: "Tài liệu đã gắn",
		});
		expect(within(attachedList).getByText("Tài liệu thành công")).toBeTruthy();
		expect(within(attachedList).getByText("Tài liệu thử lại")).toBeTruthy();
	});

	it("locks modal closing on Escape and close button while uploading, and unlocks once settled", async () => {
		const currentItems: LessonMaterialView[] = [];
		const resolvers = new Map<string, (res: Response) => void>();
		const onClose = vi.fn();

		startSessionUploadServer({
			getItems: () => [...currentItems],
			onUpload: (req) =>
				new Promise<Response>((resolve) => {
					resolvers.set(req.fileName, resolve);
				}),
		});

		renderModal(onClose);
		const dialog = await screen.findByRole("dialog", {
			name: "Tài liệu buổi 10/11",
		});
		await within(dialog).findByTestId("session-materials-empty");

		const fileInput = within(dialog).getByLabelText(
			"Chọn file tải lên cho buổi học",
		) as HTMLInputElement;
		fireEvent.change(fileInput, {
			target: {
				files: [
					new File(["%PDF-1"], "single-handout.pdf", {
						type: "application/pdf",
					}),
				],
			},
		});

		await waitFor(() => expect(resolvers.size).toBe(1));
		const uploadingBtn = within(dialog).getByRole("button", {
			name: "Đang tải lên…",
		}) as HTMLButtonElement;
		expect(uploadingBtn.disabled).toBe(true);
		expect(uploadingBtn.getAttribute("aria-busy")).toBe("true");

		const closeButtons = within(dialog).getAllByRole("button", {
			name: "Đóng",
		}) as HTMLButtonElement[];
		const footerCloseBtn = closeButtons.find(
			(btn) => btn.textContent === "Đóng",
		);
		const headerCloseBtn = closeButtons.find(
			(btn) => btn.textContent !== "Đóng",
		);
		expect(footerCloseBtn).toBeTruthy();
		expect(headerCloseBtn).toBeTruthy();
		expect(footerCloseBtn?.disabled).toBe(true);

		fireEvent.keyDown(document, { key: "Escape" });
		if (footerCloseBtn) fireEvent.click(footerCloseBtn);
		if (headerCloseBtn) fireEvent.click(headerCloseBtn);
		expect(onClose).not.toHaveBeenCalled();

		const created = lessonMaterial({
			id: "mat-single-1",
			title: "Single handout",
			originalName: "single-handout.pdf",
			position: 0,
		});
		currentItems.push(created);
		resolvers.get("single-handout.pdf")?.(jsonResponse(201, { item: created }));

		await waitFor(() =>
			expect(toastMock.success).toHaveBeenCalledWith(
				"Đã tải lên và gắn vào buổi học.",
			),
		);
		expect(
			within(dialog).queryByRole("list", { name: "Hàng đợi tải lên" }),
		).toBeNull();
		expect(footerCloseBtn?.disabled).toBe(false);

		if (footerCloseBtn) fireEvent.click(footerCloseBtn);
		expect(onClose).toHaveBeenCalledTimes(1);

		fireEvent.keyDown(document, { key: "Escape" });
		expect(onClose).toHaveBeenCalledTimes(2);
	});

	it("separates lecture and extended-material tabs, shows page-range metadata, switches category, and displays assigned exercises below both tabs", async () => {
		const patchCalls: Array<{ path: string; body: unknown }> = [];
		const linkCalls: Array<{ path: string; body: unknown }> = [];
		const lectureItem = lessonMaterial({
			id: "mat-lec-slice",
			title: "Bài giảng mở bài",
			category: "lecture",
			sourceTitle: "Cambridge 18.pdf",
			sourcePageStart: 5,
			sourcePageEnd: 12,
		});
		const homeworkItem = lessonMaterial({
			id: "mat-hw-1",
			title: "Phiếu bài tập về nhà",
			category: "homework",
		});

		startKernelServer(
			snapshotFixture({ viewer: { role: "teacher", canAccessFinance: false } }),
		);
		const kernelFetch = globalThis.fetch;
		vi.stubGlobal(
			"fetch",
			vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
				const url = new URL(String(input));
				const method = (init?.method ?? "GET").toUpperCase();
				if (
					method === "GET" &&
					/^\/api\/materials\/[^/]+\/file$/.test(url.pathname)
				) {
					return new Response(new Blob(["%PDF"], { type: "application/pdf" }), {
						status: 200,
						headers: { "content-type": "application/pdf" },
					});
				}
				if (
					method === "GET" &&
					url.pathname === "/api/classes/cl-1/sessions/2026-11-10/materials"
				) {
					return jsonResponse(200, { items: [lectureItem, homeworkItem] });
				}
				if (
					method === "PATCH" &&
					url.pathname ===
						"/api/classes/cl-1/sessions/2026-11-10/materials/mat-lec-slice"
				) {
					const body = JSON.parse(String(init?.body ?? "{}"));
					patchCalls.push({ path: url.pathname, body });
					return jsonResponse(200, {
						item: { ...lectureItem, category: body.category },
					});
				}
				if (
					method === "POST" &&
					url.pathname ===
						"/api/classes/cl-1/sessions/2026-11-10/materials/links"
				) {
					const body = JSON.parse(String(init?.body ?? "{}"));
					linkCalls.push({ path: url.pathname, body });
					return jsonResponse(201, {
						item: lessonMaterial({
							id: "mat-new-link",
							title: body.title,
							kind: "link",
							url: body.url,
							category: body.category,
						}),
					});
				}
				return kernelFetch(input, init);
			}),
		);

		const onOpenAssignPrompt = vi.fn();
		renderWithKernel(
			<SessionMaterialsModal
				classId="cl-1"
				dateISO="2026-11-10"
				sessionLabel="10/11"
				sessionAssignments={[
					{
						id: "ca-1",
						classId: "cl-1",
						promptId: "p-1",
						title: "Writing Task 2 — Education",
						due: "2026-11-20",
						sessionDate: "2026-11-10",
						note: "",
						createdAt: "2026-11-01T00:00:00Z",
						targets: [{ studentId: "st-1", submittedAt: null }],
					},
				]}
				onOpenAssignPrompt={onOpenAssignPrompt}
				onClose={vi.fn()}
			/>,
		);

		const dialog = await screen.findByRole("dialog", {
			name: "Tài liệu buổi 10/11",
		});

		// Lecture tab shows sliced lecture badge, hides extended material, and shows bottom assigned exercises section
		expect(await within(dialog).findByText("Bài giảng mở bài")).toBeTruthy();
		expect(
			within(dialog).getByText("Cambridge 18.pdf · tr. 5–12"),
		).toBeTruthy();
		expect(within(dialog).queryByText("Phiếu bài tập về nhà")).toBeNull();

		// Tab "Tài liệu mở rộng" chỉ đếm tài liệu mở rộng (1), không cộng bài tập đã giao (1).
		const extendedTab = within(dialog).getByRole("tab", {
			name: "Tài liệu mở rộng",
		});
		expect(extendedTab.textContent).toContain("1");
		expect(extendedTab.textContent).not.toContain("2");

		const assignedSection = within(dialog).getByTestId(
			"session-assigned-section",
		);
		expect(
			within(assignedSection).getByRole("heading", {
				name: "Bài tập đã giao cho buổi này",
			}),
		).toBeTruthy();
		expect(
			within(assignedSection).getByText("Writing Task 2 — Education"),
		).toBeTruthy();

		// Trigger assign prompt callback directly from bottom section while still on Lecture tab
		fireEvent.click(
			within(assignedSection).getByRole("button", {
				name: "Giao bài từ ngân hàng đề",
			}),
		);
		expect(onOpenAssignPrompt).toHaveBeenCalledTimes(1);

		// Switch category from lecture -> homework (Tài liệu mở rộng)
		const switchBtn = within(dialog).getByRole("button", {
			name: "Chuyển Bài giảng mở bài sang tài liệu mở rộng",
		});
		expect(switchBtn.getAttribute("title")).toBe(
			"Chuyển sang Tài liệu mở rộng",
		);
		expect(switchBtn.textContent).toContain("Sang mở rộng");
		fireEvent.click(switchBtn);
		await waitFor(() => {
			expect(patchCalls).toHaveLength(1);
			expect(toastMock.success).toHaveBeenCalledWith(
				"Đã chuyển sang mục Tài liệu mở rộng.",
			);
		});
		expect(patchCalls[0]?.body).toEqual({ category: "homework" });

		// Switch to Extended Materials tab
		fireEvent.click(extendedTab);
		const tabpanel = within(dialog).getByRole("tabpanel");
		expect(
			within(tabpanel).getByRole("list", { name: "Tài liệu mở rộng đã gắn" }),
		).toBeTruthy();
		expect(within(tabpanel).getByText("Phiếu bài tập về nhà")).toBeTruthy();
		expect(
			within(tabpanel).queryByText("Tài liệu & liên kết bài tập"),
		).toBeNull();
		expect(
			within(tabpanel).queryByRole("button", {
				name: "Giao bài từ ngân hàng đề",
			}),
		).toBeNull();
		// Bottom assigned exercises section remains visible on Extended Materials tab
		expect(within(dialog).getByTestId("session-assigned-section")).toBeTruthy();

		// Create extended-material link directly
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Thêm liên kết" }),
		);
		expect(
			screen.getByRole("dialog", { name: "Thêm liên kết tài liệu mở rộng" }),
		).toBeTruthy();
		fireEvent.change(within(dialog).getByLabelText("Tiêu đề"), {
			target: { value: "Tài liệu đọc thêm" },
		});
		fireEvent.change(within(dialog).getByLabelText("Đường dẫn"), {
			target: { value: "https://forms.gle/test" },
		});
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Thêm liên kết" }),
		);
		await waitFor(() => {
			expect(linkCalls).toHaveLength(1);
			expect(toastMock.success).toHaveBeenCalledWith(
				"Đã thêm liên kết tài liệu mở rộng vào buổi học.",
			);
		});
		expect(linkCalls[0]?.body).toMatchObject({
			title: "Tài liệu đọc thêm",
			url: "https://forms.gle/test",
			category: "homework",
		});
	});

	it("shows empty extended materials state without mentioning assign-prompt button, and keeps assigned section visible for TA read-only and on materials fetch error", async () => {
		startSessionServer({ items: [] });
		const onOpenAssignPrompt = vi.fn();
		renderWithKernel(
			<SessionMaterialsModal
				classId="cl-1"
				dateISO="2026-11-10"
				sessionLabel="10/11"
				sessionAssignments={[]}
				onOpenAssignPrompt={onOpenAssignPrompt}
				onClose={vi.fn()}
			/>,
		);

		const dialog = await screen.findByRole("dialog", {
			name: "Tài liệu buổi 10/11",
		});
		fireEvent.click(
			within(dialog).getByRole("tab", { name: "Tài liệu mở rộng" }),
		);
		const emptyExt = await within(dialog).findByTestId(
			"session-extended-materials-empty",
		);
		expect(emptyExt.textContent).not.toContain("ngân hàng đề");
		const emptyAssigned = within(dialog).getByTestId("session-assigned-empty");
		expect(emptyAssigned.textContent).toContain("Giao bài từ ngân hàng đề");

		cleanup();
		// TA read-only + materials endpoint 503 error -> bottom assigned section still works without assign button
		startKernelServer(
			snapshotFixture({ viewer: { role: "ta", canAccessFinance: false } }),
			(req) => {
				if (
					req.method === "GET" &&
					req.path === "/api/classes/cl-1/sessions/2026-11-10/materials"
				) {
					return { status: 503, body: { error: "service unavailable" } };
				}
				return undefined;
			},
		);
		renderWithKernel(
			<SessionMaterialsModal
				classId="cl-1"
				dateISO="2026-11-10"
				sessionLabel="10/11"
				sessionAssignments={[
					{
						id: "ca-ta-1",
						classId: "cl-1",
						promptId: "p-1",
						title: "Listening Practice 1",
						due: "2026-11-22",
						sessionDate: "2026-11-10",
						note: "",
						createdAt: "2026-11-01T00:00:00Z",
						targets: [{ studentId: "st-1", submittedAt: null }],
					},
				]}
				onOpenAssignPrompt={onOpenAssignPrompt}
				onClose={vi.fn()}
			/>,
		);

		const taDialog = await screen.findByRole("dialog", {
			name: "Tài liệu buổi 10/11",
		});
		await within(taDialog).findByRole("alert");
		const taAssigned = within(taDialog).getByTestId("session-assigned-section");
		expect(within(taAssigned).getByText("Listening Practice 1")).toBeTruthy();
		expect(
			within(taAssigned).queryByRole("button", {
				name: "Giao bài từ ngân hàng đề",
			}),
		).toBeNull();
		expect(
			within(taAssigned).queryByTestId("session-recall-btn-ca-ta-1"),
		).toBeNull();
		expect(
			within(taAssigned).queryByTestId("session-edit-deadline-btn-ca-ta-1"),
		).toBeNull();
	});

	it("shows Thu hồi on 0-submitted session assignment, hides on submitted (incl. flip-first attemptId), stacks confirm modal and sends DELETE", async () => {
		const deletedRequests: string[] = [];
		startKernelServer(
			snapshotFixture({ viewer: { role: "teacher", canAccessFinance: false } }),
			(req) => {
				if (
					req.method === "GET" &&
					req.path === "/api/classes/cl-1/sessions/2026-11-10/materials"
				) {
					return { status: 200, body: { items: [] } };
				}
				if (
					req.method === "DELETE" &&
					req.path === "/api/classes/cl-1/assignments/ca-sess-0"
				) {
					deletedRequests.push(req.path);
					return {
						status: 200,
						body: { id: "ca-sess-0", deletedDraftCount: 0 },
					};
				}
				return undefined;
			},
		);

		renderWithKernel(
			<SessionMaterialsModal
				classId="cl-1"
				className="IELTS 7.0 Tối"
				dateISO="2026-11-10"
				sessionLabel="10/11"
				sessionAssignments={[
					{
						id: "ca-sess-0",
						classId: "cl-1",
						promptId: "p-1",
						title: "Session Unsubmitted",
						due: "2026-11-22",
						sessionDate: "2026-11-10",
						note: "",
						createdAt: "2026-11-01T00:00:00Z",
						targets: [{ studentId: "st-1", submittedAt: null }],
					},
					{
						id: "ca-sess-sub",
						classId: "cl-1",
						promptId: "p-2",
						title: "Session Submitted Flip",
						due: "2026-11-22",
						sessionDate: "2026-11-10",
						note: "",
						createdAt: "2026-11-01T00:00:00Z",
						targets: [
							{
								studentId: "st-1",
								submittedAt: null,
								attemptId: "att-1",
							},
						],
					},
				]}
				onClose={vi.fn()}
			/>,
		);

		const parentDialog = await screen.findByRole("dialog", {
			name: "Tài liệu buổi 10/11",
		});
		expect(
			within(parentDialog).getByTestId("session-recall-btn-ca-sess-0"),
		).toBeTruthy();
		expect(
			within(parentDialog).queryByTestId("session-recall-btn-ca-sess-sub"),
		).toBeNull();

		fireEvent.click(
			within(parentDialog).getByTestId("session-recall-btn-ca-sess-0"),
		);
		const confirmDialog = await screen.findByRole("dialog", {
			name: "Thu hồi bài tập đã giao?",
		});
		expect(confirmDialog.textContent).toContain("Lớp IELTS 7.0 Tối");

		// Escape closes only topmost confirm modal, keeping SessionMaterialsModal open
		fireEvent.keyDown(document, { key: "Escape" });
		await waitFor(() => {
			expect(
				screen.queryByRole("dialog", { name: "Thu hồi bài tập đã giao?" }),
			).toBeNull();
		});
		expect(
			screen.getByRole("dialog", { name: "Tài liệu buổi 10/11" }),
		).toBeTruthy();

		// Re-open and confirm
		fireEvent.click(
			within(parentDialog).getByTestId("session-recall-btn-ca-sess-0"),
		);
		const confirmDialog2 = await screen.findByRole("dialog", {
			name: "Thu hồi bài tập đã giao?",
		});
		fireEvent.click(
			within(confirmDialog2).getByRole("button", { name: "Thu hồi bài tập" }),
		);
		await waitFor(() => {
			expect(deletedRequests).toEqual([
				"/api/classes/cl-1/assignments/ca-sess-0",
			]);
		});
	});

	it("shows Đổi hạn even when doneCount > 0, stacks modal with Escape isolation, sends PATCH, keeps SessionMaterialsModal open with updated due, and restores focus", async () => {
		const initialAssignment = {
			id: "ca-sess-dl",
			classId: "cl-1",
			promptId: "p-1",
			title: "Session Submitted Deadline",
			due: "2026-11-22",
			dueAt: new Date(Date.parse("2026-11-22T23:59:00+07:00")).toISOString(),
			sessionDate: "2026-11-10",
			note: "",
			createdAt: "2026-11-01T00:00:00Z",
			targets: [
				{
					studentId: "st-1",
					submittedAt: "2026-11-20T10:00:00.000Z",
					attemptId: "att-1",
					gradedAt: null,
					band: null,
				},
				{
					studentId: "st-2",
					submittedAt: null,
					attemptId: null,
					gradedAt: null,
					band: null,
				},
			],
		};
		let currentDue = initialAssignment.due;
		let currentDueAt = initialAssignment.dueAt;
		const patchBodies: Array<{ path: string; body: unknown }> = [];

		startKernelServer(
			snapshotFixture({
				viewer: { role: "teacher", canAccessFinance: false },
				classes: [
					classRow({
						id: "cl-1",
						name: "IELTS 7.0 Tối",
					}),
				],
				enrollments: [
					enrollmentRow({
						id: "en-1",
						classId: "cl-1",
						studentId: "st-1",
						status: "active",
					}),
					enrollmentRow({
						id: "en-2",
						classId: "cl-1",
						studentId: "st-2",
						status: "active",
					}),
				],
				classAssignments: [initialAssignment],
			}),
			(req, server) => {
				if (
					req.method === "GET" &&
					req.path === "/api/classes/cl-1/sessions/2026-11-10/materials"
				) {
					return { status: 200, body: { items: [] } };
				}
				if (
					req.method === "PATCH" &&
					req.path === "/api/classes/cl-1/assignments/ca-sess-dl"
				) {
					patchBodies.push({ path: req.path, body: req.body });
					const parsed = req.body as { due: string; dueTime?: string };
					currentDue = parsed.due;
					currentDueAt = new Date(
						Date.parse(`${parsed.due}T${parsed.dueTime ?? "23:59"}:00+07:00`),
					).toISOString();
					server.snapshot.classAssignments = [
						{
							...initialAssignment,
							due: currentDue,
							dueAt: currentDueAt,
						},
					];
					return {
						status: 200,
						body: {
							id: "ca-sess-dl",
							classId: "cl-1",
							due: currentDue,
							dueAt: currentDueAt,
							previousDue: initialAssignment.due,
							previousDueAt: initialAssignment.dueAt,
							changed: true,
							notifiedStudentCount: 1,
						},
					};
				}
				return undefined;
			},
		);

		function ReactiveSessionModalHost() {
			const { data } = useData();
			return (
				<SessionMaterialsModal
					classId="cl-1"
					className="IELTS 7.0 Tối"
					dateISO="2026-11-10"
					sessionLabel="10/11"
					sessionAssignments={data.classAssignments ?? []}
					onClose={vi.fn()}
				/>
			);
		}

		renderWithKernel(<ReactiveSessionModalHost />);

		const parentDialog = await screen.findByRole("dialog", {
			name: "Tài liệu buổi 10/11",
		});
		expect(
			within(parentDialog).queryByTestId("session-recall-btn-ca-sess-dl"),
		).toBeNull();
		const editBtn = within(parentDialog).getByTestId(
			"session-edit-deadline-btn-ca-sess-dl",
		);
		expect(editBtn).toBeTruthy();

		editBtn.focus();
		fireEvent.click(editBtn);

		await screen.findByRole("dialog", { name: "Đổi hạn nộp bài tập" });
		// Escape closes only topmost edit modal, keeping SessionMaterialsModal open
		fireEvent.keyDown(document, { key: "Escape" });
		await waitFor(() => {
			expect(
				screen.queryByRole("dialog", { name: "Đổi hạn nộp bài tập" }),
			).toBeNull();
		});
		expect(
			screen.getByRole("dialog", { name: "Tài liệu buổi 10/11" }),
		).toBeTruthy();

		// Re-open, update to future date 25/12/2030 21:00, submit
		fireEvent.click(
			within(parentDialog).getByTestId("session-edit-deadline-btn-ca-sess-dl"),
		);
		await screen.findByRole("dialog", { name: "Đổi hạn nộp bài tập" });
		fireEvent.change(screen.getByTestId("edit-deadline-date-input"), {
			target: { value: "25/12/2030" },
		});
		fireEvent.change(screen.getByTestId("edit-deadline-time-input"), {
			target: { value: "21:00" },
		});
		fireEvent.click(screen.getByTestId("edit-deadline-submit-btn"));

		await waitFor(() => {
			expect(patchBodies).toEqual([
				{
					path: "/api/classes/cl-1/assignments/ca-sess-dl",
					body: {
						due: "2030-12-25",
						dueTime: "21:00",
						notifyStudents: true,
					},
				},
			]);
		});

		await waitFor(() => {
			expect(
				screen.queryByRole("dialog", { name: "Đổi hạn nộp bài tập" }),
			).toBeNull();
		});

		// SessionMaterialsModal remains open and reflects new deadline in place, focus restored
		const stillOpenDialog = screen.getByRole("dialog", {
			name: "Tài liệu buổi 10/11",
		});
		await waitFor(() => {
			expect(stillOpenDialog.textContent).toContain("21:00 25/12/2030");
		});
		await waitFor(() => {
			expect(document.activeElement).toBe(
				within(stillOpenDialog).getByTestId(
					"session-edit-deadline-btn-ca-sess-dl",
				),
			);
		});
	});
});
