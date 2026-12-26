// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type {
	ClassMaterialView,
	MaterialFolderView,
	MaterialView,
} from "@teacher-os/api/material-contracts";
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
const reauthMock = vi.hoisted(() => vi.fn());

vi.mock("sonner", () => ({ toast: toastMock }));
vi.mock("@/lib/reauth", () => ({ reauth: reauthMock }));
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

import { ClassSharedMaterialsTab } from "@/components/class-detail/class-shared-materials-tab";
import { kernelQueryKey } from "@/lib/repos/kernel";

function classMaterial(
	overrides: Partial<ClassMaterialView> = {},
): ClassMaterialView {
	return {
		id: "m-pdf",
		folderId: null,
		title: "Đề cương khóa học",
		description: "Lộ trình 12 buổi",
		kind: "file",
		url: null,
		mimeType: "application/pdf",
		sizeBytes: 2048,
		originalName: "de-cuong.pdf",
		usageCount: 0,
		classUsageCount: 1,
		createdAt: "2026-11-01T00:00:00.000Z",
		updatedAt: "2026-11-01T00:00:00.000Z",
		position: 0,
		attachedAt: "2026-11-02T00:00:00.000Z",
		pinned: false,
		pinnedAt: null,
		...overrides,
	};
}

function bankMaterial(overrides: Partial<MaterialView> = {}): MaterialView {
	return {
		id: "m-bank-1",
		folderId: null,
		title: "Bảng phát âm IPA",
		description: "Tài liệu tham khảo chung",
		kind: "file",
		url: null,
		mimeType: "application/pdf",
		sizeBytes: 1024,
		originalName: "ipa.pdf",
		usageCount: 0,
		classUsageCount: 0,
		createdAt: "2026-11-01T00:00:00.000Z",
		updatedAt: "2026-11-01T00:00:00.000Z",
		...overrides,
	};
}

const FOLDERS: MaterialFolderView[] = [
	{
		id: "f-1",
		parentId: null,
		name: "IELTS Chung",
		createdAt: "2026-11-01T00:00:00.000Z",
	},
];

type Reply = { status: number; body: unknown };
type Handler = (
	method: string,
	url: URL,
	init?: RequestInit,
) => Reply | Promise<Response> | null;

let fetchMock: ReturnType<typeof vi.fn>;

function renderTab(options?: {
	items?: ClassMaterialView[];
	bank?: MaterialView[];
	role?: string;
	classId?: string;
	handler?: Handler;
}) {
	const classId = options?.classId ?? "cl-1";
	const items = options?.items ?? [];
	const bank = options?.bank ?? [];
	fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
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
		const custom = options?.handler?.(method, url, init);
		if (custom instanceof Promise) return custom;
		const reply: Reply =
			custom ??
			(method === "GET" && url.pathname === `/api/classes/${classId}/materials`
				? { status: 200, body: { items } }
				: method === "GET" && url.pathname === "/api/materials/folders"
					? { status: 200, body: { folders: FOLDERS } }
					: method === "GET" && url.pathname === "/api/materials"
						? { status: 200, body: { items: bank } }
						: { status: 500, body: {} });
		return new Response(JSON.stringify(reply.body), {
			status: reply.status,
			headers: { "content-type": "application/json" },
		});
	});
	vi.stubGlobal("fetch", fetchMock);

	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	if (options?.role !== undefined) {
		client.setQueryData(kernelQueryKey, {
			viewer: { role: options.role, canAccessFinance: false },
		});
	}
	const result = render(
		<QueryClientProvider client={client}>
			<ClassSharedMaterialsTab classId={classId} />
		</QueryClientProvider>,
	);
	return { ...result, client };
}

function writeCalls() {
	return fetchMock.mock.calls.filter(
		([, init]) =>
			((init as RequestInit | undefined)?.method ?? "GET") !== "GET",
	);
}

beforeEach(() => {
	toastMock.success.mockReset();
	toastMock.error.mockReset();
	reauthMock.mockReset();
	URL.createObjectURL = vi.fn(() => "blob:class-shared-preview");
	URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

describe("ClassSharedMaterialsTab", () => {
	it("shows loading status before the class materials request resolves", async () => {
		let resolveResponse!: (res: Response) => void;
		renderTab({
			handler: (method, url) => {
				if (
					method === "GET" &&
					url.pathname === "/api/classes/cl-1/materials"
				) {
					return new Promise<Response>((resolve) => {
						resolveResponse = resolve;
					});
				}
				return null;
			},
		});

		const status = screen.getByRole("status");
		expect(status.textContent).toBe("Đang tải tài liệu…");

		resolveResponse(
			new Response(JSON.stringify({ items: [] }), {
				status: 200,
				headers: { "content-type": "application/json" },
			}),
		);
		expect(
			await screen.findByTestId("class-shared-materials-empty"),
		).toBeTruthy();
	});

	it("shows an error alert with retry and recovers when refetch succeeds", async () => {
		let attempts = 0;
		renderTab({
			handler: (method, url) => {
				if (
					method === "GET" &&
					url.pathname === "/api/classes/cl-1/materials"
				) {
					attempts += 1;
					if (attempts === 1) return { status: 500, body: {} };
					return { status: 200, body: { items: [classMaterial()] } };
				}
				return null;
			},
		});

		const alert = await screen.findByRole("alert");
		fireEvent.click(within(alert).getByRole("button", { name: "Thử lại" }));

		expect(await screen.findByText("Đề cương khóa học")).toBeTruthy();
		expect(attempts).toBe(2);
	});

	it("renders distinct empty copy for teachers and read-only TAs", async () => {
		renderTab({ items: [], role: "teacher" });
		const teacherEmpty = await screen.findByTestId(
			"class-shared-materials-empty",
		);
		expect(teacherEmpty.textContent).toContain("Chọn từ kho tài liệu");

		cleanup();
		renderTab({ items: [], role: "ta" });
		const taEmpty = await screen.findByTestId("class-shared-materials-empty");
		expect(taEmpty.textContent).toBe("Lớp hiện chưa có tài liệu chung nào.");
	});

	it("renders PDF with inline preview, media with play/download, and links with external open", async () => {
		renderTab({
			items: [
				classMaterial(),
				classMaterial({
					id: "m-audio",
					title: "Audio mẫu phát âm",
					description: "",
					kind: "media",
					mimeType: "audio/mpeg",
					sizeBytes: 4096,
					originalName: "pronunciation.mp3",
					position: 1,
				}),
				classMaterial({
					id: "m-link",
					title: "Từ điển Cambridge",
					description: "Tra từ hàng ngày",
					kind: "link",
					url: "https://dictionary.cambridge.org/",
					mimeType: null,
					sizeBytes: null,
					originalName: null,
					position: 2,
				}),
			],
		});

		const list = await screen.findByRole("list", {
			name: "Tài liệu chung của lớp",
		});
		expect(within(list).getByText("Đề cương khóa học")).toBeTruthy();
		expect(
			await within(list).findByTestId("blob-document-thumbnail"),
		).toBeTruthy();
		expect(
			within(list).getByRole("button", {
				name: "Xem trước Đề cương khóa học",
			}),
		).toBeTruthy();
		expect(
			within(list).getByRole("link", {
				name: "Tải xuống Đề cương khóa học",
			}),
		).toBeTruthy();
		expect(
			within(list).getByRole("button", { name: "Gỡ Đề cương khóa học" }),
		).toBeTruthy();

		expect(
			within(list).getByRole("link", { name: "Phát Audio mẫu phát âm" }),
		).toBeTruthy();
		expect(
			within(list).getByRole("link", {
				name: "Tải xuống Audio mẫu phát âm",
			}),
		).toBeTruthy();

		expect(
			within(list).getByRole("link", {
				name: "Mở liên kết Từ điển Cambridge",
			}),
		).toBeTruthy();
		expect(within(list).getByText("dictionary.cambridge.org")).toBeTruthy();
	});

	it("attaches a material from the bank browser and locks already-attached items", async () => {
		const existing = classMaterial({ id: "m-pdf", title: "Đề cương khóa học" });
		const available = bankMaterial({
			id: "m-bank-1",
			title: "Bảng phát âm IPA",
		});
		const currentItems: ClassMaterialView[] = [existing];

		renderTab({
			bank: [existing, available],
			handler: (method, url) => {
				if (
					method === "GET" &&
					url.pathname === "/api/classes/cl-1/materials"
				) {
					return { status: 200, body: { items: [...currentItems] } };
				}
				if (
					method === "POST" &&
					url.pathname === "/api/classes/cl-1/materials"
				) {
					const attached = classMaterial({
						...available,
						classUsageCount: 1,
						position: 1,
					});
					currentItems.push(attached);
					return { status: 201, body: { item: attached } };
				}
				return null;
			},
		});

		await screen.findByText("Đề cương khóa học");
		fireEvent.click(
			screen.getByRole("button", { name: "Chọn từ kho tài liệu" }),
		);

		const dialog = await screen.findByRole("dialog", {
			name: "Chọn từ kho tài liệu",
		});
		const alreadyBtn = (await within(dialog).findByRole("button", {
			name: "Đã gắn Đề cương khóa học",
		})) as HTMLButtonElement;
		expect(alreadyBtn.disabled).toBe(true);

		const pickBtn = within(dialog).getByRole("button", {
			name: "Gắn Bảng phát âm IPA",
		});
		fireEvent.click(pickBtn);

		await waitFor(() =>
			expect(toastMock.success).toHaveBeenCalledWith(
				"Đã gắn tài liệu vào lớp.",
			),
		);
		const [reqUrl, reqInit] = writeCalls()[0] ?? [];
		expect(String(reqUrl)).toMatch(/\/api\/classes\/cl-1\/materials$/);
		expect((reqInit as RequestInit).method).toBe("POST");
		expect(JSON.parse(String((reqInit as RequestInit).body))).toEqual({
			materialId: "m-bank-1",
		});
		await waitFor(() => {
			const locked = within(dialog).getByRole("button", {
				name: "Đã gắn Bảng phát âm IPA",
			}) as HTMLButtonElement;
			expect(locked.disabled).toBe(true);
		});
	});

	it("uploads a valid PDF in one step and blocks unsupported files on the client", async () => {
		const currentItems: ClassMaterialView[] = [];
		renderTab({
			handler: (method, url) => {
				if (
					method === "GET" &&
					url.pathname === "/api/classes/cl-1/materials"
				) {
					return { status: 200, body: { items: [...currentItems] } };
				}
				if (
					method === "PUT" &&
					url.pathname === "/api/classes/cl-1/materials/files"
				) {
					const created = classMaterial({
						id: "m-up",
						title: "Tai-lieu-lop.pdf",
					});
					currentItems.push(created);
					return { status: 201, body: { item: created } };
				}
				return null;
			},
		});

		await screen.findByTestId("class-shared-materials-empty");
		const fileInput = screen.getByLabelText(
			"Chọn file tải lên cho lớp học",
		) as HTMLInputElement;

		// Unsupported file blocked before any network write.
		fireEvent.change(fileInput, {
			target: {
				files: [new File(["<html>"], "bad.html", { type: "text/html" })],
			},
		});
		expect((await screen.findByRole("alert")).textContent).toMatch(
			/Định dạng chưa hỗ trợ/,
		);
		expect(writeCalls()).toHaveLength(0);

		// Valid PDF uploads directly to /api/classes/:classId/materials/files.
		const pdf = new File(["%PDF-1.4"], "Tài liệu lớp.pdf", { type: "" });
		fireEvent.change(fileInput, { target: { files: [pdf] } });

		await waitFor(() =>
			expect(toastMock.success).toHaveBeenCalledWith(
				"Đã tải lên và thêm vào tài liệu chung.",
			),
		);
		const [reqUrl, reqInit] = writeCalls()[0] ?? [];
		expect(String(reqUrl)).toMatch(/\/api\/classes\/cl-1\/materials\/files$/);
		expect((reqInit as RequestInit).method).toBe("PUT");
		expect((reqInit as RequestInit).headers).toEqual({
			"Content-Type": "application/pdf",
			"X-File-Name": encodeURIComponent("Tài liệu lớp.pdf"),
		});
		expect(await screen.findByText("Tai-lieu-lop.pdf")).toBeTruthy();
	});

	it("validates link URL inline and submits valid class shared links", async () => {
		const currentItems: ClassMaterialView[] = [];
		renderTab({
			handler: (method, url) => {
				if (
					method === "GET" &&
					url.pathname === "/api/classes/cl-1/materials"
				) {
					return { status: 200, body: { items: [...currentItems] } };
				}
				if (
					method === "POST" &&
					url.pathname === "/api/classes/cl-1/materials/links"
				) {
					const created = classMaterial({
						id: "m-link-new",
						title: "Ngân hàng đề Cambridge",
						description: "Luyện đọc cuối tuần",
						kind: "link",
						url: "https://example.edu.vn/reading",
						mimeType: null,
						sizeBytes: null,
						originalName: null,
					});
					currentItems.push(created);
					return { status: 201, body: { item: created } };
				}
				return null;
			},
		});

		await screen.findByTestId("class-shared-materials-empty");
		fireEvent.click(screen.getByRole("button", { name: "Thêm liên kết" }));

		const dialog = await screen.findByRole("dialog", { name: "Thêm liên kết" });
		fireEvent.change(within(dialog).getByLabelText("Tiêu đề"), {
			target: { value: "  Ngân hàng đề Cambridge  " },
		});
		fireEvent.change(within(dialog).getByLabelText("Đường dẫn"), {
			target: { value: "javascript:alert(1)" },
		});
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Thêm liên kết" }),
		);
		expect((await within(dialog).findByRole("alert")).textContent).toMatch(
			/http/,
		);
		expect(writeCalls()).toHaveLength(0);

		fireEvent.change(within(dialog).getByLabelText("Đường dẫn"), {
			target: { value: "https://example.edu.vn/reading" },
		});
		fireEvent.change(within(dialog).getByLabelText("Mô tả (không bắt buộc)"), {
			target: { value: "  Luyện đọc cuối tuần  " },
		});
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Thêm liên kết" }),
		);

		await waitFor(() =>
			expect(toastMock.success).toHaveBeenCalledWith(
				"Đã thêm liên kết vào tài liệu chung.",
			),
		);
		await waitFor(() =>
			expect(
				screen.queryByRole("dialog", { name: "Thêm liên kết" }),
			).toBeNull(),
		);
		const [reqUrl, reqInit] = writeCalls()[0] ?? [];
		expect(String(reqUrl)).toMatch(/\/api\/classes\/cl-1\/materials\/links$/);
		expect(JSON.parse(String((reqInit as RequestInit).body))).toEqual({
			title: "Ngân hàng đề Cambridge",
			url: "https://example.edu.vn/reading",
			description: "Luyện đọc cuối tuần",
		});
		expect(await screen.findByText("Ngân hàng đề Cambridge")).toBeTruthy();
	});

	it("detaches a material from the class without deleting it from the bank", async () => {
		let currentItems: ClassMaterialView[] = [classMaterial()];
		renderTab({
			handler: (method, url) => {
				if (
					method === "GET" &&
					url.pathname === "/api/classes/cl-1/materials"
				) {
					return { status: 200, body: { items: currentItems } };
				}
				if (
					method === "DELETE" &&
					url.pathname === "/api/classes/cl-1/materials/m-pdf"
				) {
					currentItems = [];
					return { status: 200, body: { ok: true } };
				}
				return null;
			},
		});

		fireEvent.click(
			await screen.findByRole("button", { name: "Gỡ Đề cương khóa học" }),
		);

		await waitFor(() =>
			expect(toastMock.success).toHaveBeenCalledWith(
				"Đã gỡ tài liệu khỏi lớp.",
			),
		);
		const [reqUrl, reqInit] = writeCalls()[0] ?? [];
		expect(String(reqUrl)).toMatch(/\/api\/classes\/cl-1\/materials\/m-pdf$/);
		expect((reqInit as RequestInit).method).toBe("DELETE");
		expect(
			await screen.findByTestId("class-shared-materials-empty"),
		).toBeTruthy();
	});

	it("hides all write and detach actions for ta while keeping read-only access", async () => {
		renderTab({ items: [classMaterial()], role: "ta" });

		const list = await screen.findByRole("list", {
			name: "Tài liệu chung của lớp",
		});
		expect(within(list).getByText("Đề cương khóa học")).toBeTruthy();
		expect(
			await within(list).findByTestId("blob-document-thumbnail"),
		).toBeTruthy();
		expect(
			within(list).getByRole("link", {
				name: "Tải xuống Đề cương khóa học",
			}),
		).toBeTruthy();

		expect(
			screen.queryByRole("button", { name: "Chọn từ kho tài liệu" }),
		).toBeNull();
		expect(screen.queryByRole("button", { name: "Tải file lên" })).toBeNull();
		expect(screen.queryByRole("button", { name: "Thêm liên kết" })).toBeNull();
		expect(screen.queryByLabelText("Chọn file tải lên cho lớp học")).toBeNull();
		expect(
			screen.queryByText(/File tải lên và liên kết mới được lưu/),
		).toBeNull();
		expect(
			within(list).queryByRole("button", { name: "Gỡ Đề cương khóa học" }),
		).toBeNull();
	});

	it("closes open write modals and clears inline errors when role downgrades to ta", async () => {
		const { client } = renderTab({ items: [], role: "teacher" });
		await screen.findByTestId("class-shared-materials-empty");

		fireEvent.click(screen.getByRole("button", { name: "Thêm liên kết" }));
		expect(
			await screen.findByRole("dialog", { name: "Thêm liên kết" }),
		).toBeTruthy();

		act(() => {
			client.setQueryData(kernelQueryKey, {
				viewer: { role: "ta", canAccessFinance: false },
			});
		});

		await waitFor(() =>
			expect(
				screen.queryByRole("dialog", { name: "Thêm liên kết" }),
			).toBeNull(),
		);
	});

	it("surfaces 409 ALREADY_ATTACHED inside the picker and triggers reauth on 401", async () => {
		let mode: "conflict" | "unauth" = "conflict";
		const available = bankMaterial({
			id: "m-race",
			title: "Tài liệu gắn trùng",
		});
		let classListGets = 0;

		renderTab({
			bank: [available],
			handler: (method, url) => {
				if (
					method === "GET" &&
					url.pathname === "/api/classes/cl-1/materials"
				) {
					classListGets += 1;
					return { status: 200, body: { items: [] } };
				}
				if (
					method === "POST" &&
					url.pathname === "/api/classes/cl-1/materials"
				) {
					if (mode === "conflict") {
						return {
							status: 409,
							body: { error: "ALREADY_ATTACHED", code: "ALREADY_ATTACHED" },
						};
					}
					return { status: 401, body: { error: "unauthorized" } };
				}
				return null;
			},
		});

		await screen.findByTestId("class-shared-materials-empty");
		const initialGets = classListGets;
		fireEvent.click(
			screen.getByRole("button", { name: "Chọn từ kho tài liệu" }),
		);
		const dialog = await screen.findByRole("dialog", {
			name: "Chọn từ kho tài liệu",
		});

		fireEvent.click(
			await within(dialog).findByRole("button", {
				name: "Gắn Tài liệu gắn trùng",
			}),
		);
		expect((await within(dialog).findByRole("alert")).textContent).toBe(
			"Tài liệu này đã được gắn trước đó.",
		);
		await waitFor(() => expect(classListGets).toBeGreaterThan(initialGets));
		expect(reauthMock).not.toHaveBeenCalled();

		mode = "unauth";
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Gắn Tài liệu gắn trùng" }),
		);
		await waitFor(() => expect(reauthMock).toHaveBeenCalledTimes(1));
	});

	it("uploads multiple valid files in one selection, shows progress, and lets teacher dismiss summary", async () => {
		const currentItems: ClassMaterialView[] = [];
		const resolvers = new Map<string, (res: Response) => void>();

		renderTab({
			handler: (method, url, init) => {
				if (
					method === "GET" &&
					url.pathname === "/api/classes/cl-1/materials"
				) {
					return { status: 200, body: { items: [...currentItems] } };
				}
				if (
					method === "PUT" &&
					url.pathname === "/api/classes/cl-1/materials/files"
				) {
					const headers = (init?.headers ?? {}) as Record<string, string>;
					const fileName = decodeURIComponent(headers["X-File-Name"] ?? "");
					return new Promise<Response>((resolve) => {
						resolvers.set(fileName, resolve);
					});
				}
				return null;
			},
		});

		await screen.findByTestId("class-shared-materials-empty");
		const fileInput = screen.getByLabelText(
			"Chọn file tải lên cho lớp học",
		) as HTMLInputElement;
		expect(fileInput.multiple).toBe(true);

		const pdf1 = new File(["%PDF-1"], "de-cuong-1.pdf", {
			type: "application/pdf",
		});
		const pdf2 = new File(["%PDF-2"], "de-cuong-2.pdf", {
			type: "application/pdf",
		});
		fireEvent.change(fileInput, { target: { files: [pdf1, pdf2] } });

		await waitFor(() => expect(resolvers.size).toBe(2));
		const uploadingBtn = screen.getByRole("button", {
			name: "Đang tải lên (0/2)…",
		}) as HTMLButtonElement;
		expect(uploadingBtn.disabled).toBe(true);
		expect(uploadingBtn.getAttribute("aria-busy")).toBe("true");

		const created1 = classMaterial({
			id: "m-up-1",
			title: "Đề cương 1",
			originalName: "de-cuong-1.pdf",
			position: 0,
		});
		currentItems.push(created1);
		resolvers.get("de-cuong-1.pdf")?.(
			new Response(JSON.stringify({ item: created1 }), {
				status: 201,
				headers: { "content-type": "application/json" },
			}),
		);
		expect(
			await screen.findByRole("button", { name: "Đang tải lên (1/2)…" }),
		).toBeTruthy();

		const created2 = classMaterial({
			id: "m-up-2",
			title: "Đề cương 2",
			originalName: "de-cuong-2.pdf",
			position: 1,
		});
		currentItems.push(created2);
		resolvers.get("de-cuong-2.pdf")?.(
			new Response(JSON.stringify({ item: created2 }), {
				status: 201,
				headers: { "content-type": "application/json" },
			}),
		);

		await waitFor(() =>
			expect(toastMock.success).toHaveBeenCalledWith(
				"Đã tải lên 2 file vào tài liệu chung.",
			),
		);
		const puts = writeCalls();
		expect(puts).toHaveLength(2);
		for (const [reqUrl, reqInit] of puts) {
			expect(String(reqUrl)).toMatch(/\/api\/classes\/cl-1\/materials\/files$/);
			expect((reqInit as RequestInit).method).toBe("PUT");
		}

		const queueList = screen.getByRole("list", {
			name: "Hàng đợi tải lên",
		});
		expect(within(queueList).getByText("de-cuong-1.pdf")).toBeTruthy();
		expect(within(queueList).getByText("de-cuong-2.pdf")).toBeTruthy();
		expect(screen.getByText("Đã tải xong 2/2 file.")).toBeTruthy();

		const sharedList = await screen.findByRole("list", {
			name: "Tài liệu chung của lớp",
		});
		expect(within(sharedList).getByText("Đề cương 1")).toBeTruthy();
		expect(within(sharedList).getByText("Đề cương 2")).toBeTruthy();

		const dismissBtn = screen.getByRole("button", {
			name: "Ẩn tiến độ tải lên",
		});
		expect(dismissBtn.textContent).toBe("Ẩn");
		fireEvent.click(dismissBtn);
		expect(screen.queryByRole("list", { name: "Hàng đợi tải lên" })).toBeNull();
	});

	it("uploads only valid files in a mixed batch and reports unsupported files inline", async () => {
		const currentItems: ClassMaterialView[] = [];
		renderTab({
			handler: (method, url, init) => {
				if (
					method === "GET" &&
					url.pathname === "/api/classes/cl-1/materials"
				) {
					return { status: 200, body: { items: [...currentItems] } };
				}
				if (
					method === "PUT" &&
					url.pathname === "/api/classes/cl-1/materials/files"
				) {
					const headers = (init?.headers ?? {}) as Record<string, string>;
					const fileName = decodeURIComponent(headers["X-File-Name"] ?? "");
					const created = classMaterial({
						id: "m-valid-1",
						title: "Bài đọc tuần 1",
						originalName: fileName,
					});
					currentItems.push(created);
					return { status: 201, body: { item: created } };
				}
				return null;
			},
		});

		await screen.findByTestId("class-shared-materials-empty");
		const fileInput = screen.getByLabelText(
			"Chọn file tải lên cho lớp học",
		) as HTMLInputElement;

		const validPdf = new File(["%PDF-1.4"], "bai-doc.pdf", {
			type: "application/pdf",
		});
		const badHtml = new File(["<html>"], "khong-ho-tro.html", {
			type: "text/html",
		});
		fireEvent.change(fileInput, { target: { files: [validPdf, badHtml] } });

		await waitFor(() =>
			expect(toastMock.success).toHaveBeenCalledWith(
				"Đã tải lên 1 file vào tài liệu chung.",
			),
		);
		const puts = writeCalls();
		expect(puts).toHaveLength(1);
		const [, firstInit] = puts[0] ?? [];
		expect((firstInit as RequestInit | undefined)?.headers).toEqual({
			"Content-Type": "application/pdf",
			"X-File-Name": encodeURIComponent("bai-doc.pdf"),
		});

		const queueList = screen.getByRole("list", {
			name: "Hàng đợi tải lên",
		});
		expect(within(queueList).getByText("bai-doc.pdf")).toBeTruthy();
		expect(within(queueList).getByText("khong-ho-tro.html")).toBeTruthy();
		expect(within(queueList).getByText("Đã tải")).toBeTruthy();
		expect(within(queueList).getByText("Không hợp lệ")).toBeTruthy();
		expect(screen.getByRole("alert").textContent).toMatch(
			/Định dạng chưa hỗ trợ/,
		);
		expect(await screen.findByText("Bài đọc tuần 1")).toBeTruthy();
	});

	it("retries only the failed file after a partial server failure", async () => {
		const currentItems: ClassMaterialView[] = [];
		const uploadedNames: string[] = [];
		let shouldFailSecond = true;

		renderTab({
			handler: (method, url, init) => {
				if (
					method === "GET" &&
					url.pathname === "/api/classes/cl-1/materials"
				) {
					return { status: 200, body: { items: [...currentItems] } };
				}
				if (
					method === "PUT" &&
					url.pathname === "/api/classes/cl-1/materials/files"
				) {
					const headers = (init?.headers ?? {}) as Record<string, string>;
					const fileName = decodeURIComponent(headers["X-File-Name"] ?? "");
					uploadedNames.push(fileName);
					if (fileName === "file-loi.pdf" && shouldFailSecond) {
						return { status: 500, body: {} };
					}
					const created = classMaterial({
						id: `m-${uploadedNames.length}`,
						title:
							fileName === "file-ok.pdf"
								? "Tài liệu thành công"
								: "Tài liệu thử lại",
						originalName: fileName,
						position: currentItems.length,
					});
					currentItems.push(created);
					return { status: 201, body: { item: created } };
				}
				return null;
			},
		});

		await screen.findByTestId("class-shared-materials-empty");
		const fileInput = screen.getByLabelText(
			"Chọn file tải lên cho lớp học",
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
				"Đã tải lên 1 file vào tài liệu chung.",
			),
		);
		expect(uploadedNames).toHaveLength(2);
		expect(screen.getByRole("alert").textContent).toMatch(/Không lưu được/);

		const retryBtn = screen.getByRole("button", { name: "Thử lại 1 file lỗi" });
		shouldFailSecond = false;
		toastMock.success.mockClear();
		fireEvent.click(retryBtn);

		await waitFor(() =>
			expect(toastMock.success).toHaveBeenCalledWith(
				"Đã tải lên 2 file vào tài liệu chung.",
			),
		);
		expect(uploadedNames).toHaveLength(3);
		expect(uploadedNames[2]).toBe("file-loi.pdf");
		expect(screen.queryByRole("button", { name: /Thử lại/ })).toBeNull();
		expect(screen.queryByRole("alert")).toBeNull();
		expect(screen.getByText("Đã tải xong 2/2 file.")).toBeTruthy();

		const sharedList = await screen.findByRole("list", {
			name: "Tài liệu chung của lớp",
		});
		expect(within(sharedList).getByText("Tài liệu thành công")).toBeTruthy();
		expect(within(sharedList).getByText("Tài liệu thử lại")).toBeTruthy();
	});

	it("calls reauth once and stops pending files on HTTP 401 during a multi-file batch", async () => {
		const attempted: string[] = [];
		renderTab({
			handler: (method, url, init) => {
				if (
					method === "GET" &&
					url.pathname === "/api/classes/cl-1/materials"
				) {
					return { status: 200, body: { items: [] } };
				}
				if (
					method === "PUT" &&
					url.pathname === "/api/classes/cl-1/materials/files"
				) {
					const headers = (init?.headers ?? {}) as Record<string, string>;
					attempted.push(decodeURIComponent(headers["X-File-Name"] ?? ""));
					return { status: 401, body: { error: "unauthorized" } };
				}
				return null;
			},
		});

		await screen.findByTestId("class-shared-materials-empty");
		const fileInput = screen.getByLabelText(
			"Chọn file tải lên cho lớp học",
		) as HTMLInputElement;

		const files = Array.from(
			{ length: 5 },
			(_, idx) =>
				new File([`%PDF-${idx + 1}`], `doc-${idx + 1}.pdf`, {
					type: "application/pdf",
				}),
		);
		fireEvent.change(fileInput, { target: { files } });

		await waitFor(() => {
			expect(reauthMock).toHaveBeenCalledTimes(1);
			const btn = screen.getByRole("button", { name: "Tải file lên" });
			expect(btn.getAttribute("aria-busy")).toBe("false");
		});

		expect(attempted.length).toBeGreaterThanOrEqual(1);
		expect(attempted.length).toBeLessThan(files.length);
		expect(attempted).not.toContain("doc-4.pdf");
		expect(attempted).not.toContain("doc-5.pdf");
		expect(toastMock.success).not.toHaveBeenCalled();

		const queueList = screen.getByRole("list", {
			name: "Hàng đợi tải lên",
		});
		expect(within(queueList).getAllByText("Chờ tải").length).toBeGreaterThan(0);
	});

	it("pins an item to the top, swaps in one click, unpins, and restores focus after reorder", async () => {
		let itemsState: ClassMaterialView[] = [
			classMaterial({ id: "m-1", title: "Tài liệu A", position: 0 }),
			classMaterial({
				id: "m-2",
				title: "Tài liệu B",
				kind: "link",
				url: "https://example.com/b",
				mimeType: null,
				sizeBytes: null,
				originalName: null,
				position: 1,
			}),
		];

		function sortItems(list: ClassMaterialView[]) {
			return [...list].sort((a, b) => {
				if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
				return a.position - b.position;
			});
		}

		renderTab({
			handler: (method, url, init) => {
				if (
					method === "GET" &&
					url.pathname === "/api/classes/cl-1/materials"
				) {
					return { status: 200, body: { items: sortItems(itemsState) } };
				}
				const patchMatch = url.pathname.match(
					/^\/api\/classes\/cl-1\/materials\/([^/]+)$/,
				);
				if (method === "PATCH" && patchMatch) {
					const targetId = patchMatch[1] ?? "";
					const body = JSON.parse(String(init?.body ?? "{}")) as {
						pinned: boolean;
					};
					itemsState = itemsState.map((it) => {
						if (it.id === targetId) {
							return {
								...it,
								pinned: body.pinned,
								pinnedAt: body.pinned ? "2026-12-13T08:00:00.000Z" : null,
							};
						}
						return body.pinned ? { ...it, pinned: false, pinnedAt: null } : it;
					});
					const updated = itemsState.find((it) => it.id === targetId);
					return updated
						? { status: 200, body: { item: updated } }
						: { status: 404, body: { code: "NOT_ATTACHED" } };
				}
				return null;
			},
		});

		const list = await screen.findByRole("list", {
			name: "Tài liệu chung của lớp",
		});
		const pinBtnB = within(list).getByRole("button", {
			name: "Ghim Tài liệu B",
		});
		expect(pinBtnB.getAttribute("aria-pressed")).toBe("false");
		fireEvent.click(pinBtnB);

		await waitFor(() =>
			expect(toastMock.success).toHaveBeenCalledWith(
				"Đã ghim tài liệu lên trên cùng.",
			),
		);
		await waitFor(() => {
			const rows = within(list).getAllByTestId("material-item");
			expect(rows[0]?.textContent).toContain("Tài liệu B");
			expect(rows[0]?.getAttribute("data-pinned")).toBe("true");
			expect(rows[1]?.getAttribute("data-pinned")).toBeNull();
		});
		const unpinBtnB = within(list).getByRole("button", {
			name: "Bỏ ghim Tài liệu B",
		});
		expect(unpinBtnB.getAttribute("aria-pressed")).toBe("true");
		expect(
			within(list).getByTestId("class-material-pinned-badge").textContent,
		).toBe("Đã ghim");
		await waitFor(() => expect(document.activeElement).toBe(unpinBtnB));

		// 1-click swap from B to A without confirmation dialog.
		const pinBtnA = within(list).getByRole("button", {
			name: "Ghim Tài liệu A",
		});
		fireEvent.click(pinBtnA);
		expect(screen.queryByRole("dialog")).toBeNull();

		await waitFor(() =>
			expect(toastMock.success).toHaveBeenCalledWith(
				"Đã ghim tài liệu mới và thay thế ghim cũ.",
			),
		);
		await waitFor(() => {
			const rows = within(list).getAllByTestId("material-item");
			expect(rows[0]?.textContent).toContain("Tài liệu A");
			expect(rows[0]?.getAttribute("data-pinned")).toBe("true");
			expect(rows[1]?.getAttribute("data-pinned")).toBeNull();
		});
		const unpinBtnA = within(list).getByRole("button", {
			name: "Bỏ ghim Tài liệu A",
		});
		await waitFor(() => expect(document.activeElement).toBe(unpinBtnA));

		// Unpin A.
		fireEvent.click(unpinBtnA);
		await waitFor(() =>
			expect(toastMock.success).toHaveBeenCalledWith("Đã bỏ ghim tài liệu."),
		);
		await waitFor(() => {
			expect(
				within(list).queryByTestId("class-material-pinned-badge"),
			).toBeNull();
			const rows = within(list).getAllByTestId("material-item");
			expect(rows[0]?.getAttribute("data-pinned")).toBeNull();
		});
		const repinBtnA = within(list).getByRole("button", {
			name: "Ghim Tài liệu A",
		});
		await waitFor(() => expect(document.activeElement).toBe(repinBtnA));

		const patchCalls = writeCalls().filter(
			([, init]) => (init as RequestInit | undefined)?.method === "PATCH",
		);
		expect(patchCalls).toHaveLength(3);
		expect(
			JSON.parse(String((patchCalls[0]?.[1] as RequestInit | undefined)?.body)),
		).toEqual({ pinned: true });
		expect(
			JSON.parse(String((patchCalls[2]?.[1] as RequestInit | undefined)?.body)),
		).toEqual({ pinned: false });
	});

	it("shows pinned badge for ta without rendering pin buttons", async () => {
		renderTab({
			role: "ta",
			items: [
				classMaterial({
					id: "m-pinned",
					title: "Tài liệu ghim TA",
					pinned: true,
					pinnedAt: "2026-12-13T08:00:00.000Z",
				}),
			],
		});

		const list = await screen.findByRole("list", {
			name: "Tài liệu chung của lớp",
		});
		const row = within(list).getByTestId("material-item");
		expect(row.getAttribute("data-pinned")).toBe("true");
		expect(
			within(row).getByTestId("class-material-pinned-badge").textContent,
		).toBe("Đã ghim");
		expect(within(list).queryByTestId("class-material-pin-button")).toBeNull();
	});

	it("disables controls and sets aria-busy while pin mutation is pending, and surfaces 401/403/404/500 errors", async () => {
		let resolvePatch!: (res: Response) => void;
		let mode: "pending" | "404" | "403" | "500" | "401" = "pending";
		let gets = 0;

		renderTab({
			items: [
				classMaterial({ id: "m-1", title: "Tài liệu 1", position: 0 }),
				classMaterial({ id: "m-2", title: "Tài liệu 2", position: 1 }),
			],
			handler: (method, url) => {
				if (
					method === "GET" &&
					url.pathname === "/api/classes/cl-1/materials"
				) {
					gets += 1;
					return {
						status: 200,
						body: {
							items: [
								classMaterial({ id: "m-1", title: "Tài liệu 1", position: 0 }),
								classMaterial({ id: "m-2", title: "Tài liệu 2", position: 1 }),
							],
						},
					};
				}
				if (
					method === "PATCH" &&
					url.pathname.startsWith("/api/classes/cl-1/materials/")
				) {
					if (mode === "pending") {
						return new Promise<Response>((resolve) => {
							resolvePatch = resolve;
						});
					}
					if (mode === "404") {
						return {
							status: 404,
							body: { error: "NOT_ATTACHED", code: "NOT_ATTACHED" },
						};
					}
					if (mode === "403") {
						return {
							status: 403,
							body: { error: "forbidden", code: "FORBIDDEN" },
						};
					}
					if (mode === "401") {
						return { status: 401, body: { error: "unauthorized" } };
					}
					return { status: 500, body: {} };
				}
				return null;
			},
		});

		const list = await screen.findByRole("list", {
			name: "Tài liệu chung của lớp",
		});
		const pinBtn1 = within(list).getByRole("button", {
			name: "Ghim Tài liệu 1",
		}) as HTMLButtonElement;
		const pinBtn2 = within(list).getByRole("button", {
			name: "Ghim Tài liệu 2",
		}) as HTMLButtonElement;
		const detachBtn1 = within(list).getByRole("button", {
			name: "Gỡ Tài liệu 1",
		}) as HTMLButtonElement;
		const pickBtn = screen.getByRole("button", {
			name: "Chọn từ kho tài liệu",
		}) as HTMLButtonElement;

		fireEvent.click(pinBtn1);
		await waitFor(() => {
			expect(pinBtn1.getAttribute("aria-busy")).toBe("true");
			expect(pinBtn1.textContent).toContain("Đang ghim…");
			expect(pinBtn1.disabled).toBe(true);
			expect(pinBtn2.disabled).toBe(true);
			expect(detachBtn1.disabled).toBe(true);
			expect(pickBtn.disabled).toBe(true);
		});

		await act(async () => {
			resolvePatch(
				new Response(
					JSON.stringify({
						item: classMaterial({
							id: "m-1",
							title: "Tài liệu 1",
							pinned: true,
						}),
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				),
			);
		});
		await waitFor(() => expect(pinBtn1.disabled).toBe(false));

		const getsBefore404 = gets;
		mode = "404";
		fireEvent.click(pinBtn1);
		expect((await screen.findByRole("alert")).textContent).toBe(
			"Tài liệu này không còn được gắn.",
		);
		await waitFor(() => expect(gets).toBeGreaterThan(getsBefore404));

		mode = "403";
		fireEvent.click(pinBtn1);
		expect((await screen.findByRole("alert")).textContent).toBe(
			"Bạn không có quyền thực hiện thao tác này.",
		);

		mode = "500";
		fireEvent.click(pinBtn1);
		expect((await screen.findByRole("alert")).textContent).toBe(
			"Không lưu được — vui lòng thử lại.",
		);

		mode = "401";
		fireEvent.click(pinBtn1);
		await waitFor(() => expect(reauthMock).toHaveBeenCalledTimes(1));
	});

	it("detaches a pinned material and renders single pinned item cleanly", async () => {
		let currentItems: ClassMaterialView[] = [
			classMaterial({
				id: "m-only-pinned",
				title: "Tài liệu ghim duy nhất",
				pinned: true,
				pinnedAt: "2026-12-13T08:00:00.000Z",
			}),
		];
		renderTab({
			handler: (method, url) => {
				if (
					method === "GET" &&
					url.pathname === "/api/classes/cl-1/materials"
				) {
					return { status: 200, body: { items: currentItems } };
				}
				if (
					method === "DELETE" &&
					url.pathname === "/api/classes/cl-1/materials/m-only-pinned"
				) {
					currentItems = [];
					return { status: 200, body: { ok: true } };
				}
				return null;
			},
		});

		const list = await screen.findByRole("list", {
			name: "Tài liệu chung của lớp",
		});
		expect(
			within(list).getByTestId("class-material-pinned-badge"),
		).toBeTruthy();
		fireEvent.click(
			within(list).getByRole("button", { name: "Gỡ Tài liệu ghim duy nhất" }),
		);
		await waitFor(() =>
			expect(toastMock.success).toHaveBeenCalledWith(
				"Đã gỡ tài liệu khỏi lớp.",
			),
		);
		expect(
			await screen.findByTestId("class-shared-materials-empty"),
		).toBeTruthy();
	});

	it("renders copy-link button for both teacher and ta across all 4 kinds and copies canonical URL with 2s reset", async () => {
		const writeText = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: { writeText },
		});

		const items = [
			classMaterial({
				id: "m-pdf",
				title: "Đề cương PDF",
				kind: "file",
				mimeType: "application/pdf",
				position: 0,
			}),
			classMaterial({
				id: "m-docx",
				title: "Mẫu bài DOCX",
				kind: "file",
				mimeType:
					"application/vnd.openxmlformats-officedocument.wordprocessingml.document",
				originalName: "template.docx",
				position: 1,
			}),
			classMaterial({
				id: "m-mp3",
				title: "Audio MP3",
				kind: "media",
				mimeType: "audio/mpeg",
				originalName: "audio.mp3",
				position: 2,
			}),
			classMaterial({
				id: "m-link",
				title: "Từ điển Mẫu",
				kind: "link",
				url: "https://dictionary.example.invalid/guide",
				mimeType: null,
				sizeBytes: null,
				originalName: null,
				position: 3,
			}),
		];

		// TA role (canWrite: false) sees copy button on all 4 kinds and no write/pin/detach actions
		renderTab({ items, role: "ta", classId: "cl-ta" });
		const taList = await screen.findByRole("list", {
			name: "Tài liệu chung của lớp",
		});
		const taCopyButtons = within(taList).getAllByTestId(
			"class-material-copy-link-button",
		);
		expect(taCopyButtons).toHaveLength(4);
		expect(
			within(taList).queryByTestId("class-material-pin-button"),
		).toBeNull();
		expect(within(taList).queryByRole("button", { name: /^Gỡ / })).toBeNull();

		const linkBtn = taCopyButtons.find(
			(el) => el.getAttribute("data-material-id") === "m-link",
		);
		expect(linkBtn).toBeTruthy();
		if (!linkBtn) throw new Error("Missing copy button for m-link");
		vi.useFakeTimers();
		try {
			await act(async () => {
				fireEvent.click(linkBtn);
			});
			expect(writeText).toHaveBeenCalledWith(
				`${window.location.origin}/student/classes/cl-ta/materials/m-link`,
			);
			expect(linkBtn.textContent).toContain("Đã sao chép");
			expect(linkBtn.getAttribute("aria-label")).toBe(
				"Đã sao chép link Từ điển Mẫu",
			);
			expect(toastMock.success).toHaveBeenCalledWith(
				'Đã sao chép link "Từ điển Mẫu".',
			);
			const liveRegion = screen.getByTestId("class-material-copy-live-status");
			expect(liveRegion.getAttribute("aria-live")).toBe("polite");
			expect(liveRegion.getAttribute("role")).toBeNull();
			expect(liveRegion.textContent).toBe(
				"Đã sao chép link tài liệu Từ điển Mẫu.",
			);

			act(() => {
				vi.advanceTimersByTime(2000);
			});
			expect(linkBtn.textContent).toContain("Sao chép link");
			expect(linkBtn.getAttribute("aria-label")).toBe(
				"Sao chép link Từ điển Mẫu",
			);
			expect(liveRegion.textContent).toBe("");
		} finally {
			vi.useRealTimers();
		}

		// Teacher also sees copy button alongside pin and detach
		cleanup();
		renderTab({ items, role: "teacher", classId: "cl-teacher" });
		const teacherList = await screen.findByRole("list", {
			name: "Tài liệu chung của lớp",
		});
		expect(
			within(teacherList).getAllByTestId("class-material-copy-link-button"),
		).toHaveLength(4);
		expect(
			within(teacherList).getAllByTestId("class-material-pin-button"),
		).toHaveLength(4);
	});

	it("hides copy button fail-closed for unsafe IDs and keeps live status clear of role=status", async () => {
		renderTab({
			classId: "cl-1",
			items: [
				classMaterial({ id: "safe-id", title: "Tài liệu hợp lệ", position: 0 }),
				classMaterial({
					id: "../unsafe",
					title: "Tài liệu ID bẩn",
					position: 1,
				}),
			],
		});
		const list = await screen.findByRole("list", {
			name: "Tài liệu chung của lớp",
		});
		const copyBtns = within(list).getAllByTestId(
			"class-material-copy-link-button",
		);
		expect(copyBtns).toHaveLength(1);
		expect(copyBtns[0]?.getAttribute("data-material-id")).toBe("safe-id");
		expect(screen.queryByRole("status")).toBeNull();
	});

	it("disables only the detaching row copy button, clears copied state on detach/refetch disappearance, and preserves across pin reorder", async () => {
		const writeText = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: { writeText },
		});

		let resolveDetach!: (res: Response) => void;
		let currentItems: ClassMaterialView[] = [
			classMaterial({
				id: "m-1",
				title: "Tài liệu 1",
				pinned: false,
				position: 0,
			}),
			classMaterial({
				id: "m-2",
				title: "Tài liệu 2",
				pinned: false,
				position: 1,
			}),
		];

		const { rerender, client } = renderTab({
			role: "teacher",
			classId: "cl-1",
			handler: (method, url) => {
				if (
					method === "GET" &&
					url.pathname === "/api/classes/cl-1/materials"
				) {
					return { status: 200, body: { items: [...currentItems] } };
				}
				if (
					method === "GET" &&
					url.pathname === "/api/classes/cl-2/materials"
				) {
					return { status: 200, body: { items: [...currentItems] } };
				}
				if (
					method === "PATCH" &&
					url.pathname === "/api/classes/cl-1/materials/m-2"
				) {
					currentItems = [
						{ ...currentItems[1], pinned: true, position: 0 },
						{ ...currentItems[0], pinned: false, position: 1 },
					];
					return { status: 200, body: { item: currentItems[0] } };
				}
				if (
					method === "DELETE" &&
					url.pathname === "/api/classes/cl-1/materials/m-2"
				) {
					currentItems = [currentItems[1]];
					return new Promise<Response>((resolve) => {
						resolveDetach = resolve;
					});
				}
				return null;
			},
		});

		const list = await screen.findByRole("list", {
			name: "Tài liệu chung của lớp",
		});
		const getCopyBtn = (id: string) =>
			within(list)
				.getAllByTestId("class-material-copy-link-button")
				.find((el) => el.getAttribute("data-material-id") === id) as
				| HTMLButtonElement
				| undefined;

		const btn2Before = getCopyBtn("m-2");
		if (!btn2Before) throw new Error("Missing copy button m-2");
		await act(async () => {
			fireEvent.click(btn2Before);
		});
		expect(btn2Before.textContent).toContain("Đã sao chép");

		// Pin m-2 to reorder list; copied state stays on m-2, not position 0/1
		fireEvent.click(
			within(list).getByRole("button", { name: "Ghim Tài liệu 2" }),
		);
		await waitFor(() => {
			expect(getCopyBtn("m-2")?.textContent).toContain("Đã sao chép");
			expect(getCopyBtn("m-1")?.textContent).toContain("Sao chép link");
		});

		// Start detaching m-2 -> only m-2 copy button is disabled
		fireEvent.click(
			within(list).getByRole("button", { name: "Gỡ Tài liệu 2" }),
		);
		await waitFor(() => {
			expect(getCopyBtn("m-2")?.disabled).toBe(true);
			expect(getCopyBtn("m-1")?.disabled).toBe(false);
		});

		await act(async () => {
			resolveDetach(
				new Response(JSON.stringify({ ok: true }), {
					status: 200,
					headers: { "content-type": "application/json" },
				}),
			);
		});
		await waitFor(() => {
			expect(
				screen.getByTestId("class-material-copy-live-status").textContent,
			).toBe("");
			expect(getCopyBtn("m-2")).toBeUndefined();
		});

		// Copy m-1 then simulate disappearance on refetch (removed in another tab)
		const btn1 = getCopyBtn("m-1");
		if (!btn1) throw new Error("Missing copy button m-1");
		await act(async () => {
			fireEvent.click(btn1);
		});
		expect(btn1.textContent).toContain("Đã sao chép");
		currentItems = [
			classMaterial({ id: "m-3", title: "Tài liệu 3", position: 0 }),
		];
		await act(async () => {
			await client.invalidateQueries({
				queryKey: ["materials", "class", "cl-1"],
			});
		});
		await waitFor(() => {
			expect(
				screen.getByTestId("class-material-copy-live-status").textContent,
			).toBe("");
		});

		// Copy m-3 then switch classId -> clears feedback
		const btn3 = getCopyBtn("m-3");
		if (!btn3) throw new Error("Missing copy button m-3");
		await act(async () => {
			fireEvent.click(btn3);
		});
		expect(btn3.textContent).toContain("Đã sao chép");
		rerender(
			<QueryClientProvider client={client}>
				<ClassSharedMaterialsTab classId="cl-2" />
			</QueryClientProvider>,
		);
		await waitFor(() => {
			expect(
				screen.getByTestId("class-material-copy-live-status").textContent,
			).toBe("");
		});
	});

	it("shows error toast and clears copied state when clipboard write fails", async () => {
		const writeText = vi
			.fn()
			.mockResolvedValueOnce(undefined)
			.mockRejectedValueOnce(new Error("blocked"));
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: { writeText },
		});

		renderTab({
			items: [classMaterial({ id: "m-1", title: "Tài liệu A" })],
		});
		const copyBtn = await screen.findByTestId(
			"class-material-copy-link-button",
		);
		await act(async () => {
			fireEvent.click(copyBtn);
		});
		expect(copyBtn.textContent).toContain("Đã sao chép");

		await act(async () => {
			fireEvent.click(copyBtn);
		});
		expect(toastMock.error).toHaveBeenCalledWith(
			"Trình duyệt không cho phép sao chép tự động.",
		);
		expect(copyBtn.textContent).toContain("Sao chép link");
		expect(
			screen.getByTestId("class-material-copy-live-status").textContent,
		).toBe("");
	});
});
