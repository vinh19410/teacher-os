// @vitest-environment jsdom
import {
	onlineManager,
	QueryClient,
	QueryClientProvider,
} from "@tanstack/react-query";
import {
	type AdminCenterMember,
	type AdminCenterRow,
	type AdminStaffInvitation,
	CENTER_ERROR_CODES,
	CENTER_ERROR_MESSAGES,
	STAFF_INVITATION_ERROR_CODES,
	STAFF_INVITATION_ERROR_MESSAGES,
} from "@teacher-os/api/center-contracts";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(
	globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const routerState = vi.hoisted(() => ({ navigate: vi.fn(), orgId: "org-1" }));
vi.mock("@tanstack/react-router", () => ({
	createFileRoute: () => (options: unknown) => options,
	useNavigate: () => routerState.navigate,
	useParams: () => ({ orgId: routerState.orgId }),
	Link: ({
		to,
		params,
		children,
	}: {
		to: string;
		params?: { orgId: string };
		children?: ReactNode;
	}) => <a href={to.replace("$orgId", params?.orgId ?? "")}>{children}</a>,
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { createAdminQueryClient } from "@/lib/query-client";
import { AdminCentersRoute } from ".";
import { AdminCenterDetailRoute } from "./$orgId";

const DAY = "2026-12-20T03:00:00.000Z";

function centerRow(patch: Partial<AdminCenterRow> = {}): AdminCenterRow {
	return {
		orgId: "org-1",
		displayName: "Trung tâm Một",
		status: "active",
		isDefaultIntake: false,
		portalEnabled: false,
		createdAt: DAY,
		ownerCount: 1,
		classTeacherCount: 2,
		classCount: 3,
		studentCount: 40,
		pendingInvitationCount: 5,
		...patch,
	};
}

function memberRow(patch: Partial<AdminCenterMember> = {}): AdminCenterMember {
	return {
		membershipId: "m-1",
		userId: "u-1",
		name: "Người Một",
		email: "one@test.local",
		role: "owner",
		joinedAt: DAY,
		suspension: null,
		...patch,
	};
}

function invitationRow(
	patch: Partial<AdminStaffInvitation> = {},
): AdminStaffInvitation {
	return {
		id: "i-1",
		orgId: "org-1",
		email: "guest@test.local",
		role: "owner",
		status: "pending",
		createdAt: DAY,
		lastSentAt: DAY,
		expiresAt: "2026-12-27T03:00:00.000Z",
		acceptedAt: null,
		...patch,
	};
}

interface Reply {
	status: number;
	body: unknown;
	retryAfter?: number;
}

let container: HTMLDivElement;
let root: Root;
let centers: AdminCenterRow[];
let members: AdminCenterMember[];
let invitations: AdminStaffInvitation[];
/** Câu trả lời cho từng lượt ghi, theo thứ tự; hàm thì tự quyết định kết cục. */
let writeReplies: Array<Reply | (() => Reply)>;
/** Mọi lượt đọc đều mất mạng. */
let readsFail: boolean;
let writes: Array<{ method: string; path: string; body: unknown }>;

beforeEach(() => {
	container = document.createElement("div");
	document.body.appendChild(container);
	root = createRoot(container);
	centers = [centerRow()];
	members = [memberRow()];
	invitations = [];
	writeReplies = [];
	readsFail = false;
	writes = [];
	vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
		const path = String(input).split("/api/admin/centers")[1] ?? "";
		if (!init?.method) {
			if (readsFail) throw new TypeError("offline");
			const body = path.endsWith("/members")
				? { members }
				: path.endsWith("/invitations")
					? { invitations }
					: { centers };
			return new Response(JSON.stringify(body));
		}
		expect(new Headers(init.headers).get("content-type")).toBe(
			"application/json",
		);
		writes.push({
			method: init.method,
			path,
			body: JSON.parse(String(init.body)),
		});
		const next = writeReplies.shift();
		const reply = typeof next === "function" ? next() : next;
		if (!reply) throw new Error(`unexpected write ${path}`);
		return new Response(JSON.stringify(reply.body), {
			status: reply.status,
			headers: reply.retryAfter
				? { "Retry-After": String(reply.retryAfter) }
				: undefined,
		});
	});
});

afterEach(() => {
	act(() => root.unmount());
	container.remove();
	vi.restoreAllMocks();
	vi.clearAllMocks();
	routerState.orgId = "org-1";
});

const newClient = () =>
	new QueryClient({ defaultOptions: { queries: { retry: false } } });

function renderPage(page: ReactNode, client = newClient()) {
	act(() => {
		root.render(
			<QueryClientProvider client={client}>{page}</QueryClientProvider>,
		);
	});
}

const dialog = () =>
	document.querySelector('[role="dialog"]') as HTMLElement | null;

function button(name: string, scope: ParentNode | null = container) {
	const found = [...(scope?.querySelectorAll("button") ?? [])].find(
		(el) => (el.getAttribute("aria-label") ?? el.textContent) === name,
	);
	if (!found) throw new Error(`no button ${name}`);
	return found;
}

const click = (name: string, scope?: ParentNode | null) =>
	act(async () => button(name, scope).click());

const seen = (text: string | RegExp) =>
	vi.waitFor(() => expect(container.textContent).toMatch(text));

async function type(selector: string, value: string) {
	const field = dialog()?.querySelector(selector) as
		| HTMLInputElement
		| HTMLTextAreaElement
		| HTMLSelectElement;
	await act(async () => {
		Object.getOwnPropertyDescriptor(
			Object.getPrototypeOf(field),
			"value",
		)?.set?.call(field, value);
		field.dispatchEvent(new Event("input", { bubbles: true }));
		field.dispatchEvent(new Event("change", { bubbles: true }));
	});
}

const refusal = (
	status: number,
	code:
		| keyof typeof CENTER_ERROR_MESSAGES
		| keyof typeof STAFF_INVITATION_ERROR_MESSAGES,
	retryAfter?: number,
): Reply => ({ status, body: { error: "server text", code }, retryAfter });

/** Máy chủ đã ghi xong nhưng câu trả lời không về tới trình duyệt. */
const lostAfter = (write: () => void) => (): Reply => {
	write();
	throw new TypeError("offline");
};

const TECHNICAL_WORDS = /LEAD_ORG_ID|TEACHER_EMAILS|MCP|[Tt]oken/;

describe("center list", () => {
	it("shows counts and the current default intake", async () => {
		centers = [
			centerRow(),
			centerRow({
				orgId: "org-2",
				displayName: "Trung tâm Hai",
				status: "inactive",
				isDefaultIntake: true,
			}),
		];
		renderPage(<AdminCentersRoute />);
		await seen("học viên lạ vào Trung tâm Hai");
		await seen("Website chỉ nhận đăng ký khi bộ phận kỹ thuật đã bật phần này");
		expect(container.textContent).not.toMatch(TECHNICAL_WORDS);
		const [first, second] = container.querySelectorAll(
			'[data-testid="center-card"]',
		);
		expect(first?.querySelector("a")?.getAttribute("href")).toBe(
			"/centers/org-1",
		);
		expect(
			[...(first?.querySelectorAll("dd") ?? [])].map((el) => el.textContent),
		).toEqual(["1", "2", "3", "40", "5"]);
		expect(first?.textContent).toContain("Đang hoạt động");
		expect(second?.textContent).toContain("Tạm dừng");
		expect(second?.textContent).toContain("Nơi nhận mặc định");
	});

	it("creates a center, says whose intake it takes, and opens the new one", async () => {
		centers = [
			centerRow({ displayName: "Trung tâm Cũ", isDefaultIntake: true }),
		];
		writeReplies = [
			{
				status: 201,
				body: {
					center: centerRow({ orgId: "org-9", displayName: "Trung tâm Mới" }),
				},
			},
		];
		renderPage(<AdminCentersRoute />);
		await seen("Trung tâm Cũ");
		await click("Tạo trung tâm");
		expect(document.activeElement).toBe(dialog()?.querySelector("input"));

		await click("Tạo trung tâm", dialog());
		expect(dialog()?.textContent).toContain("từ 2 đến 120 ký tự");
		expect(writes).toEqual([]);

		await type("input", "  Trung tâm Mới ");
		await act(async () => {
			dialog()
				?.querySelector<HTMLInputElement>('input[type="checkbox"]')
				?.click();
		});
		expect(dialog()?.textContent).toContain(
			"Nơi nhận hiện tại là «Trung tâm Cũ»",
		);
		expect(dialog()?.textContent).toContain("có công tắc riêng");
		expect(dialog()?.textContent).not.toMatch(TECHNICAL_WORDS);
		await click("Tạo trung tâm", dialog());

		await vi.waitFor(() =>
			expect(routerState.navigate).toHaveBeenCalledWith({
				to: "/centers/$orgId",
				params: { orgId: "org-9" },
			}),
		);
		expect(writes).toEqual([
			{
				method: "POST",
				path: "",
				body: { displayName: "Trung tâm Mới", isDefaultIntake: true },
			},
		]);
	});

	it("does not create a second center after the first answer was lost", async () => {
		const created = centerRow({
			orgId: "org-9",
			displayName: "Trung tâm  mới",
		});
		writeReplies = [
			lostAfter(() => {
				centers = [...centers, created];
			}),
			{
				status: 201,
				body: { center: centerRow({ orgId: "org-10", displayName: "x" }) },
			},
		];
		renderPage(<AdminCentersRoute />);
		await seen("Trung tâm Một");
		await click("Tạo trung tâm");
		await type("input", "Trung tâm Mới");
		await click("Tạo trung tâm", dialog());
		await vi.waitFor(() =>
			expect(dialog()?.textContent).toContain(
				"chưa rõ trung tâm đã được tạo hay chưa",
			),
		);
		await seen("Trung tâm  mới");

		await click("Tạo trung tâm", dialog());
		await vi.waitFor(() =>
			expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain(
				"Đã có trung tâm tên «Trung tâm  mới»",
			),
		);
		expect(writes).toHaveLength(1);

		await click("Vẫn tạo trung tâm trùng tên", dialog());
		await vi.waitFor(() => expect(routerState.navigate).toHaveBeenCalled());
		expect(writes).toHaveLength(2);
	});

	it("asks again when the name changes to another existing one", async () => {
		centers = [centerRow(), centerRow({ orgId: "org-2", displayName: "Hai" })];
		renderPage(<AdminCentersRoute />);
		await seen("Trung tâm Một");
		await click("Tạo trung tâm");
		for (const name of ["Trung tâm Một", "Hai"]) {
			await type("input", name);
			await click("Tạo trung tâm", dialog());
			await vi.waitFor(() =>
				expect(dialog()?.textContent).toContain(
					`Đã có trung tâm tên «${name}»`,
				),
			);
		}
		expect(writes).toEqual([]);
	});

	it("does not create a center while the list cannot be checked", async () => {
		renderPage(<AdminCentersRoute />);
		await seen("Trung tâm Một");
		await click("Tạo trung tâm");
		await type("input", "Trung tâm Mới");
		readsFail = true;
		await click("Tạo trung tâm", dialog());
		await vi.waitFor(() =>
			expect(dialog()?.textContent).toContain("nên chưa tạo"),
		);
		expect(writes).toEqual([]);
	});

	it("opens the new center even when the list cannot be read again", async () => {
		centers = [
			centerRow({ displayName: "Trung tâm Cũ", isDefaultIntake: true }),
		];
		writeReplies = [
			() => {
				readsFail = true;
				return {
					status: 201,
					body: {
						center: centerRow({
							orgId: "org-9",
							displayName: "Trung tâm Mới",
							isDefaultIntake: true,
						}),
					},
				};
			},
		];
		const client = newClient();
		renderPage(<AdminCentersRoute />, client);
		await seen("Trung tâm Cũ");
		await click("Tạo trung tâm");
		await type("input", "Trung tâm Mới");
		await click("Tạo trung tâm", dialog());
		await vi.waitFor(() => expect(routerState.navigate).toHaveBeenCalled());
		await seen("học viên lạ vào Trung tâm Mới");

		routerState.orgId = "org-9";
		renderPage(<AdminCenterDetailRoute />, client);
		await seen("có thể đã cũ");
		expect(container.querySelector("h1")?.textContent).toBe("Trung tâm Mới");
		expect(container.textContent).not.toContain(
			CENTER_ERROR_MESSAGES.CENTER_NOT_FOUND,
		);

		routerState.orgId = "org-unknown";
		renderPage(<AdminCenterDetailRoute />, client);
		await seen("Chưa xem được trung tâm này");
		expect(container.textContent).not.toContain(
			CENTER_ERROR_MESSAGES.CENTER_NOT_FOUND,
		);
	});

	it("offers a retry when the list cannot be loaded", async () => {
		vi.mocked(globalThis.fetch).mockRejectedValueOnce(new TypeError("offline"));
		renderPage(<AdminCentersRoute />);
		await seen("Không tải được danh sách trung tâm.");
		await click("Thử lại");
		await seen("Trung tâm Một");
	});
});

describe("center detail", () => {
	async function openDetail(client?: QueryClient) {
		renderPage(<AdminCenterDetailRoute />, client);
		await seen("Trung tâm Một");
		await vi.waitFor(() =>
			expect(container.textContent).not.toContain("Đang tải"),
		);
	}

	it("renames and moves the default intake", async () => {
		centers = [
			centerRow(),
			centerRow({
				orgId: "org-2",
				displayName: "Trung tâm Hai",
				isDefaultIntake: true,
			}),
		];
		writeReplies = [
			{ status: 200, body: { center: centerRow() } },
			{ status: 200, body: { center: centerRow({ isDefaultIntake: true }) } },
		];
		await openDetail();
		await click("Đổi tên");
		await type("input", "Tên Khác");
		await click("Lưu tên", dialog());
		await vi.waitFor(() => expect(dialog()).toBeNull());

		await click("Đặt làm nơi nhận mặc định");
		expect(dialog()?.textContent).toContain(
			"Nơi nhận hiện tại là «Trung tâm Hai»",
		);
		expect(dialog()?.textContent).toContain("có công tắc riêng");
		expect(dialog()?.textContent).not.toMatch(TECHNICAL_WORDS);
		await click("Đặt làm nơi nhận", dialog());
		await vi.waitFor(() => expect(dialog()).toBeNull());
		expect(writes).toEqual([
			{ method: "PATCH", path: "/org-1", body: { displayName: "Tên Khác" } },
			{ method: "PATCH", path: "/org-1", body: { isDefaultIntake: true } },
		]);
	});

	const intakeRefused = "Không đổi được nơi nhận mặc định.";
	const portalRefused = "Không đổi được khu chủ trung tâm.";
	it.each([
		{
			open: "Đặt làm nơi nhận mặc định",
			confirm: "Đặt làm nơi nhận",
			before: { isDefaultIntake: false },
			after: { isDefaultIntake: true },
			refused: intakeRefused,
		},
		{
			open: "Bỏ nơi nhận mặc định",
			confirm: "Bỏ vai trò",
			before: { isDefaultIntake: true },
			after: { isDefaultIntake: false },
			refused: intakeRefused,
		},
		{
			open: "Bật khu chủ trung tâm",
			confirm: "Bật",
			before: { portalEnabled: false },
			after: { portalEnabled: true },
			refused: portalRefused,
		},
		{
			open: "Tắt khu chủ trung tâm",
			confirm: "Tắt",
			before: { portalEnabled: true },
			after: { portalEnabled: false },
			refused: portalRefused,
		},
	])(
		"sends «$open» again as it was when the answer is lost",
		async ({ open, confirm, before, after, refused }) => {
			centers = [centerRow(before)];
			const stored = { status: 200, body: { center: centerRow() } };
			writeReplies = [
				lostAfter(() => {
					centers = [centerRow(after)];
					readsFail = true;
				}),
				() => {
					readsFail = false;
					return stored;
				},
			];
			await openDetail();
			await click(open);
			expect(dialog()?.textContent).not.toMatch(TECHNICAL_WORDS);
			await click(confirm, dialog());
			await vi.waitFor(() => expect(dialog()?.textContent).toContain(refused));
			await click(confirm, dialog());
			await vi.waitFor(() => expect(dialog()).toBeNull());
			expect(writes.map((w) => w.body)).toEqual([after, after]);
			expect(toast.success).toHaveBeenCalledTimes(1);
		},
	);

	it.each([
		{
			open: "Đặt làm nơi nhận mặc định",
			confirm: "Đặt làm nơi nhận",
			after: { isDefaultIntake: true },
			said: "Trung tâm Một là nơi nhận mặc định.",
		},
		{
			open: "Bật khu chủ trung tâm",
			confirm: "Bật",
			after: { portalEnabled: true },
			said: "Đã bật khu chủ trung tâm.",
		},
	])(
		"reports «$open» as done once the reloaded data already holds it",
		async ({ open, confirm, after, said }) => {
			writeReplies = [
				lostAfter(() => {
					centers = [centerRow(after)];
				}),
			];
			await openDetail();
			await click(open);
			await click(confirm, dialog());
			await vi.waitFor(() => expect(dialog()).toBeNull());
			expect(toast.success).toHaveBeenCalledExactlyOnceWith(said);
			expect(writes).toHaveLength(1);
		},
	);

	it("sends one request when a switch is confirmed twice in a row", async () => {
		const stored = { status: 200, body: { center: centerRow() } };
		writeReplies = [stored, stored];
		await openDetail();
		await click("Bật khu chủ trung tâm");
		const confirm = button("Bật", dialog());
		await act(async () => {
			confirm.click();
			confirm.click();
		});
		await vi.waitFor(() => expect(dialog()).toBeNull());
		expect(writes).toHaveLength(1);
	});

	it("says the data may be old when it cannot be read again after a write", async () => {
		writeReplies = [
			() => {
				readsFail = true;
				return {
					status: 200,
					body: { suspensionId: "s-1", suspendedAt: DAY },
				};
			},
		];
		await openDetail();
		expect(container.textContent).not.toContain("có thể đã cũ");
		await click("Ngưng Người Một");
		await type("textarea", "Nghỉ việc");
		await click("Ngưng", dialog());
		await vi.waitFor(() => expect(dialog()).toBeNull());
		await seen("có thể đã cũ");
		expect(container.textContent).toContain("Người Một");

		// Thông báo hiện ra hay mất đi không được dựng lại hộp thoại đang mở.
		await click("Ngưng Người Một");
		await type("textarea", "Lý do đang gõ dở");
		readsFail = false;
		while (container.textContent?.includes("có thể đã cũ")) {
			await click("Thử lại");
			await vi.waitFor(() =>
				expect(container.textContent).not.toContain("Đang tải lại…"),
			);
		}
		expect(dialog()?.querySelector("textarea")?.value).toBe("Lý do đang gõ dở");
	});

	it("switches the owner's portal on and off after saying what changes", async () => {
		writeReplies = [
			{ status: 500, body: { error: "server text" } },
			{ status: 200, body: { center: centerRow({ portalEnabled: true }) } },
			{ status: 200, body: { center: centerRow() } },
		];
		await openDetail();
		expect(container.textContent).not.toContain("Chủ dùng /admin");
		await click("Bật khu chủ trung tâm");
		expect(dialog()?.textContent).toContain("/admin thay cho /teacher");
		expect(dialog()?.textContent).toContain(
			"Giáo viên đứng lớp và học viên không thấy gì thay đổi",
		);
		await click("Bật", dialog());
		await vi.waitFor(() =>
			expect(dialog()?.textContent).toContain(
				"Không đổi được khu chủ trung tâm.",
			),
		);

		centers = [centerRow({ portalEnabled: true })];
		await click("Bật", dialog());
		await vi.waitFor(() => expect(dialog()).toBeNull());
		await seen("Chủ dùng /admin");

		centers = [centerRow()];
		await click("Tắt khu chủ trung tâm");
		expect(dialog()?.textContent).toContain(
			"quay lại làm việc ở địa chỉ /teacher",
		);
		await click("Tắt", dialog());
		await vi.waitFor(() => expect(dialog()).toBeNull());
		expect(
			writes.map(({ method, path, body }) => [method, path, body]),
		).toEqual(
			[true, true, false].map((portalEnabled) => [
				"PATCH",
				"/org-1",
				{ portalEnabled },
			]),
		);
	});

	it("offers a paused center only to switch the portal off", async () => {
		centers = [centerRow({ status: "inactive" })];
		await openDetail();
		expect(container.textContent).not.toContain("khu chủ trung tâm");
	});

	it("suspends the last owner only after a second confirmation", async () => {
		writeReplies = [
			refusal(409, CENTER_ERROR_CODES.LAST_OWNER),
			{ status: 200, body: { suspensionId: "s-1", suspendedAt: DAY } },
		];
		await openDetail();
		await click("Ngưng Người Một");
		expect(dialog()?.textContent).toContain("Mã kết nối ứng dụng AI");
		expect(dialog()?.textContent).not.toMatch(TECHNICAL_WORDS);
		expect(dialog()?.textContent).toContain(
			"vẫn xem, sửa và xóa được dữ liệu trong tối đa 5 phút",
		);
		await click("Ngưng", dialog());
		expect(dialog()?.textContent).toContain("Hãy ghi lý do");
		expect(writes).toEqual([]);

		await type("textarea", "Nghỉ việc");
		await click("Ngưng", dialog());
		await vi.waitFor(() =>
			expect(dialog()?.textContent).toContain(
				CENTER_ERROR_MESSAGES.CENTER_LAST_OWNER,
			),
		);
		expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain(
			CENTER_ERROR_MESSAGES.CENTER_LAST_OWNER,
		);
		await click("Vẫn ngưng chủ cuối cùng", dialog());
		await vi.waitFor(() => expect(dialog()).toBeNull());
		expect(writes.map((w) => w.body)).toEqual([
			{ reason: "Nghỉ việc" },
			{ reason: "Nghỉ việc", confirmLastOwner: true },
		]);
		expect(writes[0]?.path).toBe("/org-1/members/m-1/suspend");
	});

	it("does not mention the 5 minutes for a class teacher, who is blocked at once", async () => {
		members = [memberRow({ role: "class_teacher" })];
		await openDetail();
		await click("Ngưng Người Một");
		expect(dialog()?.textContent).toContain("Giáo viên đứng lớp");
		expect(dialog()?.textContent).not.toContain("5 phút");
	});

	it("shows the reason of a suspension and restores it", async () => {
		members = [
			memberRow({
				suspension: { id: "s/1", reason: "Nghỉ việc", suspendedAt: DAY },
			}),
		];
		writeReplies = [
			refusal(409, CENTER_ERROR_CODES.RESTORE_CONFLICT),
			{ status: 200, body: { membershipId: "m-1", restoredAt: DAY } },
		];
		await openDetail();
		expect(container.textContent).toContain("Lý do: Nghỉ việc");
		await click("Khôi phục Người Một");
		await vi.waitFor(() =>
			expect(toast.error).toHaveBeenCalledWith(
				CENTER_ERROR_MESSAGES.CENTER_RESTORE_CONFLICT,
			),
		);
		await click("Khôi phục Người Một");
		await vi.waitFor(() => expect(toast.success).toHaveBeenCalled());
		expect(writes[1]).toEqual({
			method: "POST",
			path: "/org-1/suspensions/s%2F1/restore",
			body: {},
		});
	});

	it("invites, and keeps the dialog open with the reason when mail fails", async () => {
		centers = [centerRow({ ownerCount: 0 })];
		members = [];
		writeReplies = [
			refusal(502, STAFF_INVITATION_ERROR_CODES.EMAIL_SEND_FAILED),
			refusal(503, STAFF_INVITATION_ERROR_CODES.EMAIL_UNAVAILABLE),
			{ status: 201, body: { invitation: invitationRow() } },
		];
		await openDetail();
		await click("Mời nhân sự");
		await click("Gửi lời mời", dialog());
		expect(dialog()?.textContent).toContain("Email chưa đúng định dạng.");

		await type("input", " Guest@Test.local ");
		for (const code of ["EMAIL_SEND_FAILED", "EMAIL_UNAVAILABLE"] as const) {
			await click("Gửi lời mời", dialog());
			await vi.waitFor(() =>
				expect(dialog()?.textContent).toContain(
					STAFF_INVITATION_ERROR_MESSAGES[STAFF_INVITATION_ERROR_CODES[code]],
				),
			);
		}
		await type("select", "class_teacher");
		await click("Gửi lời mời", dialog());
		await vi.waitFor(() => expect(dialog()).toBeNull());
		expect(writes.map((w) => w.body)).toEqual([
			{ email: "guest@test.local", role: "owner" },
			{ email: "guest@test.local", role: "owner" },
			{ email: "guest@test.local", role: "class_teacher" },
		]);
	});

	it("resends with the wait time of the server, and revokes after asking", async () => {
		invitations = [
			invitationRow({ status: "expired" }),
			invitationRow({
				id: "i-2",
				email: "done@test.local",
				status: "accepted",
			}),
		];
		writeReplies = [
			refusal(429, STAFF_INVITATION_ERROR_CODES.RESEND_COOLDOWN, 42),
			{
				status: 200,
				body: { invitation: invitationRow({ status: "revoked" }) },
			},
		];
		await openDetail();
		expect(container.textContent).toContain("Quá hạn");
		expect(() => button("Gửi lại lời mời tới done@test.local")).toThrow();

		await click("Gửi lại lời mời tới guest@test.local");
		await vi.waitFor(() =>
			expect(toast.error).toHaveBeenCalledWith(
				`${STAFF_INVITATION_ERROR_MESSAGES.STAFF_INVITATION_RESEND_COOLDOWN} Thử lại sau 42 giây.`,
			),
		);
		await click("Thu hồi lời mời gửi tới guest@test.local");
		await click("Thu hồi", dialog());
		await vi.waitFor(() => expect(dialog()).toBeNull());
		expect(writes.map((w) => [w.path, w.body])).toEqual([
			["/org-1/invitations/i-1/resend", {}],
			["/org-1/invitations/i-1/revoke", {}],
		]);
	});

	describe("without a network", () => {
		const offline = (): Reply => {
			throw new TypeError("offline");
		};
		const suspended = memberRow({
			suspension: { id: "s-1", reason: "Nghỉ việc", suspendedAt: DAY },
		});
		afterEach(() => onlineManager.setOnline(true));

		it.each<
			[
				path: string,
				said: string,
				press: () => Promise<void>,
				who?: AdminCenterMember,
			]
		>([
			[
				"/org-1/invitations",
				"Không gửi được lời mời.",
				async () => {
					await click("Mời nhân sự");
					await type("input", "guest@test.local");
					await click("Gửi lời mời", dialog());
				},
			],
			[
				"/org-1/members/m-1/suspend",
				"Không ngưng được thành viên.",
				async () => {
					await click("Ngưng Người Một");
					await type("textarea", "Nghỉ việc");
					await click("Ngưng", dialog());
				},
			],
			[
				"/org-1/suspensions/s-1/restore",
				"Không khôi phục được thành viên.",
				() => click("Khôi phục Người Một"),
				suspended,
			],
		])(
			"fails %s at once and never sends it later",
			async (path, said, press, who) => {
				if (who) members = [who];
				writeReplies = [offline];
				await openDetail(createAdminQueryClient());
				onlineManager.setOnline(false);
				readsFail = true;
				await press();
				await vi.waitFor(() =>
					expect(
						`${dialog()?.textContent} ${vi.mocked(toast.error).mock.calls}`,
					).toContain(said),
				);
				if (dialog()) {
					await click("Hủy", dialog());
					expect(dialog()).toBeNull();
				}
				readsFail = false;
				await act(async () => {
					onlineManager.setOnline(true);
					await new Promise((done) => setTimeout(done, 20));
				});
				expect(writes.map((w) => w.path)).toEqual([path]);
			},
		);
	});

	it("says so when the center does not exist", async () => {
		routerState.orgId = "missing";
		renderPage(<AdminCenterDetailRoute />);
		await seen(CENTER_ERROR_MESSAGES.CENTER_NOT_FOUND);
	});
});
