// @vitest-environment jsdom

import { onlineManager } from "@tanstack/react-query";
/**
 * Self Study Plan, giáo trình và bộ từ vựng của trung tâm nhiều giáo viên: ai thấy
 * nhãn riêng, ai sửa, ai đưa vào kho chung, và giáo viên của trung tâm một người
 * không thấy gì khác trước.
 */
import {
	PRIVATE_MATERIALS_CODE,
	PRIVATE_PROMPTS_CODE,
	type PrivateMaterialsErrorResponse,
	type PrivatePromptsErrorResponse,
	WRITE_LOCKED_ERROR,
} from "@teacher-os/api/contracts";
import {
	act,
	cleanup,
	fireEvent,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import type { ComponentType } from "react";
import {
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";
import { resetAppQueryClientForTest } from "@/lib/query-client";
import { WRITE_LOCKED_MESSAGE } from "@/lib/write-lock";
import {
	classTeacherSnapshot,
	deckRow,
	NOW,
	ownership,
	PACK,
	promptRow,
	startClassTeacherServer,
	viewerRow,
} from "@/test/class-teacher-fixture";
import {
	type KernelServer,
	renderWithKernel,
	syllabusRow,
} from "@/test/kernel-harness";
import { bankMaterialRow } from "@/test/materials-harness";
import { resetRouterState, routerState } from "@/test/router-mock";

vi.mock("@tanstack/react-router", async () =>
	(await import("@/test/router-mock")).routerMock(),
);
const toast = vi.hoisted(() => ({
	success: vi.fn(),
	error: vi.fn(),
	info: vi.fn(),
	warning: vi.fn(),
}));
vi.mock("sonner", () => ({ toast }));

const routes = import.meta.glob<{
	Route: {
		component: ComponentType;
		validateSearch?: (search: Record<string, unknown>) => object;
	};
}>([
	"../routes/_auth/assignments/packs/*.tsx",
	"../routes/_auth/syllabus/*.tsx",
	"../routes/_auth/vocab/index.tsx",
	"!../routes/_auth/**/*.test.tsx",
]);

type Snapshot = ReturnType<typeof classTeacherSnapshot>;

async function open(
	file: string,
	{
		params = {},
		search = {},
		snapshot = classTeacherSnapshot(),
		reply,
	}: {
		params?: Record<string, string>;
		search?: Record<string, unknown>;
		snapshot?: Snapshot;
		reply?: KernelServer["onWrite"];
	} = {},
) {
	routerState.params = params;
	const load = routes[`../routes/_auth/${file}`];
	if (!load) throw new Error(`Không có route ${file}`);
	const { component: Page, validateSearch } = (await load()).Route;
	routerState.search = { ...(validateSearch?.(search) ?? search) };
	const server = startClassTeacherServer(snapshot, reply);
	renderWithKernel(<Page />);
	return server;
}

const button = (name: string | RegExp) =>
	screen.queryByRole("button", { name });
const mine = ownership({ classId: null });
const byOther = ownership({
	classId: null,
	isMine: false,
	ownerName: "Giáo viên B",
	canEdit: false,
});
const sharePath = "/api/content-bank/share";
/** Bấm nút chia sẻ rồi đồng ý trong hộp thoại xác nhận. */
async function shareWith(trigger: HTMLElement) {
	fireEvent.click(trigger);
	const dialog = await screen.findByRole("dialog", {
		name: "Đưa vào kho chung?",
	});
	fireEvent.click(within(dialog).getByRole("button", { name: "Đưa vào kho" }));
}

beforeAll(async () => {
	await Promise.all(Object.values(routes).map((load) => load()));
}, 60_000);

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(NOW);
	resetRouterState();
	resetAppQueryClientForTest();
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.clearAllMocks();
	vi.unstubAllGlobals();
	resetAppQueryClientForTest();
});

describe("study packs", () => {
	const SYSTEM_PACK = {
		...PACK,
		id: "sp-sys",
		scope: "system",
		title: "Bộ có sẵn",
	};
	const OWN_PACK = {
		...PACK,
		id: "sp-mine",
		title: "Bộ tôi sửa",
		ownership: mine,
	};
	const packsReply =
		(...packs: object[]): NonNullable<KernelServer["onWrite"]> =>
		(req) =>
			req.path === "/api/study-packs" && req.method === "GET"
				? { status: 200, body: { packs } }
				: undefined;
	const card = async (title: string) => {
		const heading = await screen.findByRole("heading", { name: title });
		let found = heading.parentElement;
		while (found && !within(found).queryByText("Xem chi tiết")) {
			found = found.parentElement;
		}
		if (!found) throw new Error(`Không thấy thẻ ${title}`);
		return within(found);
	};

	it("lets a class teacher edit their own pack, copy any and create none", async () => {
		await open("assignments/packs/index.tsx", {
			reply: packsReply(PACK, SYSTEM_PACK, OWN_PACK),
		});
		const own = await card("Bộ tôi sửa");
		expect(own.getByText("Của bạn")).toBeTruthy();
		expect(own.getByRole("button", { name: "Chỉnh sửa" })).toBeTruthy();
		expect(own.getByRole("button", { name: "Xóa Bộ tôi sửa" })).toBeTruthy();
		for (const title of ["Lộ trình của trung tâm", "Bộ có sẵn"]) {
			const other = await card(title);
			expect(other.queryByRole("button", { name: "Chỉnh sửa" })).toBeNull();
			expect(
				other.getByRole("button", { name: `Nhân bản ${title}` }),
			).toBeTruthy();
		}
		expect(button("Tạo Self Study Plan")).toBeNull();
		expect(button(/Đưa vào kho chung/)).toBeNull();
	});

	it("filters a class teacher's own packs apart from the center's", async () => {
		await open("assignments/packs/index.tsx", {
			search: { scope: "mine" },
			reply: packsReply(PACK, OWN_PACK),
		});
		expect(await screen.findByText("Bộ tôi sửa")).toBeTruthy();
		expect(screen.queryByText("Lộ trình của trung tâm")).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: /^Trung tâm/ }));
		expect(routerState.navigate).toHaveBeenLastCalledWith(
			expect.objectContaining({ search: { scope: "org" } }),
		);
	});

	it("copies a pack into a new private one and opens it", async () => {
		const server = await open("assignments/packs/index.tsx", {
			reply: (req, srv) =>
				req.path === "/api/study-packs/sp-1/clone"
					? {
							status: 201,
							body: {
								pack: {
									...OWN_PACK,
									title: "Lộ trình của trung tâm (bản sao)",
									items: [],
								},
							},
						}
					: packsReply(PACK)(req, srv),
		});
		fireEvent.click(
			await screen.findByRole("button", {
				name: "Nhân bản Lộ trình của trung tâm",
			}),
		);
		await waitFor(() =>
			expect(routerState.navigate).toHaveBeenCalledWith({
				to: "/assignments/packs/$packId",
				params: { packId: "sp-mine" },
			}),
		);
		expect(
			server.writes.filter((req) => req.path.endsWith("/clone")),
		).toHaveLength(1);
	});

	it("explains why an own pack used by a class they left is read-only", async () => {
		await open("assignments/packs/index.tsx", {
			reply: packsReply({
				...OWN_PACK,
				ownership: { ...mine, canEdit: false },
			}),
		});
		const own = await card("Bộ tôi sửa");
		expect(own.queryByRole("button", { name: "Chỉnh sửa" })).toBeNull();
		expect(own.getByText(/lớp bạn không còn phụ trách/)).toBeTruthy();
	});

	const openDetail = (role: string, reply?: KernelServer["onWrite"]) =>
		open("assignments/packs/$packId.tsx", {
			params: { packId: "sp-1" },
			snapshot: classTeacherSnapshot({
				viewer: viewerRow(role),
				assignmentPrompts: [
					promptRow(),
					promptRow({
						id: "pr-other",
						title: "Đề riêng bên trong",
						ownership: byOther,
					}),
				],
			}),
			reply: (req, srv) => {
				if (req.path === "/api/study-packs/sp-1" && req.method === "GET") {
					return {
						status: 200,
						body: {
							pack: {
								...PACK,
								ownership: byOther,
								items: [
									{
										id: "it-1",
										dayIndex: 1,
										position: 0,
										sourceKind: "org_prompt",
										sourceId: "pr-other",
										title: "Đề riêng bên trong",
										skill: "reading",
										part: "passage1",
										type: "tfng",
										level: "",
										status: "ready",
										note: "",
									},
								],
							},
						},
					};
				}
				return reply?.(req, srv);
			},
		});

	it("makes the owner share the private prompts before the pack", async () => {
		const server = await openDetail("owner", (req, srv) => {
			if (req.path !== sharePath) return undefined;
			srv.snapshot.assignmentPrompts = [
				promptRow({
					id: "pr-other",
					title: "Đề riêng bên trong",
					ownership: { ...byOther, shared: true },
				}),
			];
			return { status: 200, body: { kind: "prompt", id: "pr-other" } };
		});
		const sharePack = await screen.findByRole<HTMLButtonElement>("button", {
			name: "Đưa vào kho chung: Lộ trình của trung tâm",
		});
		expect(screen.getByText("Của Giáo viên B")).toBeTruthy();
		expect(sharePack.disabled).toBe(true);
		await shareWith(
			within(
				screen.getByRole("region", { name: "Đề riêng trong Self Study Plan" }),
			).getByRole("button", { name: "Đưa vào kho chung: Đề riêng bên trong" }),
		);
		await waitFor(() => expect(sharePack.disabled).toBe(false));
		expect(server.writes.find((req) => req.path === sharePath)?.body).toEqual({
			kind: "prompt",
			itemId: "pr-other",
		});
	});

	it("shows the prompts that made the server refuse a pack", async () => {
		const refusal: PrivatePromptsErrorResponse = {
			error: "Còn đề riêng.",
			code: PRIVATE_PROMPTS_CODE,
			privatePrompts: [{ id: "pr-x", title: "Đề vừa thêm" }],
		};
		await open("assignments/packs/index.tsx", {
			snapshot: classTeacherSnapshot({ viewer: viewerRow("owner") }),
			reply: (req, srv) =>
				req.path === sharePath
					? { status: 409, body: refusal }
					: packsReply({ ...PACK, ownership: byOther })(req, srv),
		});
		await shareWith(
			await screen.findByRole("button", { name: /^Đưa vào kho chung/ }),
		);
		await waitFor(() =>
			expect(toast.error).toHaveBeenCalledWith(
				"Còn đề riêng. Đề cần chia sẻ: “Đề vừa thêm”.",
			),
		);
	});

	it("changes nothing for a teacher without class teachers", async () => {
		await open("assignments/packs/index.tsx", {
			snapshot: classTeacherSnapshot({ viewer: viewerRow("teacher") }),
			search: { scope: "mine" },
			reply: packsReply(PACK, SYSTEM_PACK),
		});
		const own = await card("Lộ trình của trung tâm");
		expect(own.getAllByRole("button").map((el) => el.textContent)).toEqual([
			"Chỉnh sửa",
			"Xóa",
		]);
		expect(button(/^Của tôi/)).toBeNull();
		expect(button(/Nhân bản/)).toBeNull();
		expect(button("Tạo Self Study Plan")).toBeTruthy();
	});
});

describe("syllabus templates", () => {
	const MODULES = [
		{
			id: "md-1",
			title: "Chương một",
			description: "",
			lessons: [
				{
					id: "sl-1",
					title: "Bài mở đầu",
					objectives: "",
					materials: "",
					kind: "lesson",
					status: "upcoming",
					bankMaterials: [{ id: "mat-1", title: "Tài liệu riêng bên trong" }],
				},
			],
		},
	] as unknown as Snapshot["syllabi"][number]["modules"];
	const snapshot = (role: string, own = mine) =>
		classTeacherSnapshot({
			viewer: viewerRow(role),
			syllabi: [
				syllabusRow({ id: "sy-bank", name: "Giáo trình chung" }),
				syllabusRow({
					id: "sy-own",
					name: "Giáo trình riêng",
					modules: MODULES,
					ownership: own,
				}),
			],
		});
	const editButtons = /Nhập từ Excel|Thêm module|Thêm buổi học|^Sửa$/;

	it("lets a class teacher copy any template and delete only their own", async () => {
		await open("syllabus/index.tsx", { snapshot: snapshot("class_teacher") });
		await screen.findByText("Giáo trình riêng");
		expect(screen.getByText("Của bạn")).toBeTruthy();
		expect(button(/Tạo syllabus/)).toBeNull();
		expect(button("Nhân bản giáo trình Giáo trình chung")).toBeTruthy();
		expect(button("Nhân bản giáo trình Giáo trình riêng")).toBeTruthy();
		expect(
			screen
				.getAllByRole("button", { name: /^Xóa giáo trình/ })
				.map((b) => b.getAttribute("aria-label")),
		).toEqual(["Xóa giáo trình Giáo trình riêng"]);
		expect(button(/Đưa vào kho chung/)).toBeNull();
	});

	it("opens a center template read-only and an own one for editing", async () => {
		await open("syllabus/$syllabusId.tsx", {
			params: { syllabusId: "sy-bank" },
			snapshot: snapshot("class_teacher"),
		});
		expect(await screen.findByText(/nằm trong kho chung/)).toBeTruthy();
		expect(screen.queryAllByRole("button", { name: editButtons })).toEqual([]);
		expect(button(/^Nhân bản/)).toBeTruthy();
		cleanup();
		await open("syllabus/$syllabusId.tsx", {
			params: { syllabusId: "sy-own" },
			snapshot: snapshot("class_teacher"),
		});
		expect(await screen.findByText("Của bạn")).toBeTruthy();
		expect(
			screen.getAllByRole("button", { name: editButtons }).length,
		).toBeGreaterThan(3);
	});

	it("makes the owner share the private materials before the template", async () => {
		let shared = false;
		const server = await open("syllabus/$syllabusId.tsx", {
			params: { syllabusId: "sy-own" },
			snapshot: snapshot("owner", byOther),
			reply: (req) => {
				if (req.path === sharePath) {
					shared = true;
					return { status: 200, body: { kind: "material", id: "mat-1" } };
				}
				if (req.path !== "/api/materials") return undefined;
				return {
					status: 200,
					body: {
						items: [
							{
								...bankMaterialRow,
								id: "mat-1",
								title: "Tài liệu riêng bên trong",
								ownership: { ...byOther, shared },
							},
						],
					},
				};
			},
		});
		const notice = await screen.findByRole("region", {
			name: "Tài liệu riêng trong giáo trình",
		});
		const shareSyllabus = screen.getByRole<HTMLButtonElement>("button", {
			name: "Đưa vào kho chung: Giáo trình riêng",
		});
		expect(shareSyllabus.disabled).toBe(true);
		await shareWith(within(notice).getByRole("button"));
		await waitFor(() => expect(shareSyllabus.disabled).toBe(false));
		expect(server.writes.find((req) => req.path === sharePath)?.body).toEqual({
			kind: "material",
			itemId: "mat-1",
		});
	});

	const askToShare = async () => {
		fireEvent.click(
			await screen.findByRole("button", {
				name: "Đưa vào kho chung: Giáo trình riêng",
			}),
		);
		const dialog = await screen.findByRole("dialog", {
			name: "Đưa vào kho chung?",
		});
		return within(dialog).getByRole("button", { name: "Đưa vào kho" });
	};
	const sent = (server: KernelServer) =>
		server.writes.filter((req) => req.path === sharePath);

	it("fails at once without a network and never sends the request later", async () => {
		const server = await open("syllabus/index.tsx", {
			snapshot: snapshot("owner", byOther),
		});
		const confirm = await askToShare();
		const online = globalThis.fetch;
		vi.stubGlobal("fetch", () => Promise.reject(new TypeError("offline")));
		onlineManager.setOnline(false);
		try {
			fireEvent.click(confirm);
			await waitFor(() =>
				expect(toast.error).toHaveBeenCalledWith(
					"Không kết nối được máy chủ. Hãy kiểm tra mạng rồi thử lại.",
				),
			);
			await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
			vi.stubGlobal("fetch", online);
		} finally {
			act(() => onlineManager.setOnline(true));
		}
		await act(async () => {
			await new Promise((done) => setTimeout(done, 50));
		});
		expect(sent(server)).toEqual([]);
		// Có mạng lại thì tự bấm lại được.
		fireEvent.click(await askToShare());
		await waitFor(() => expect(sent(server)).toHaveLength(1));
	});

	it("sends one request and shows one message for a double click", async () => {
		const server = await open("syllabus/index.tsx", {
			snapshot: snapshot("owner", byOther),
		});
		const confirm = await askToShare();
		act(() => {
			confirm.click();
			confirm.click();
		});
		await waitFor(() => expect(toast.success).toHaveBeenCalled());
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(sent(server)).toHaveLength(1);
		expect(toast.success).toHaveBeenCalledTimes(1);
	});

	it("shows the materials that made the server refuse a template, without opening it", async () => {
		const refusal: PrivateMaterialsErrorResponse = {
			error: "Còn tài liệu riêng.",
			code: PRIVATE_MATERIALS_CODE,
			privateMaterials: [{ id: "mat-1", title: "Tài liệu riêng bên trong" }],
		};
		await open("syllabus/index.tsx", {
			snapshot: snapshot("owner", byOther),
			reply: (req) =>
				req.path === sharePath ? { status: 409, body: refusal } : undefined,
		});
		await shareWith(
			await screen.findByRole("button", {
				name: "Đưa vào kho chung: Giáo trình riêng",
			}),
		);
		await waitFor(() =>
			expect(toast.error).toHaveBeenCalledWith(
				"Còn tài liệu riêng. Tài liệu cần chia sẻ: “Tài liệu riêng bên trong”.",
			),
		);
		expect(routerState.navigate).not.toHaveBeenCalled();
	});

	it("changes nothing for a teacher without class teachers", async () => {
		const legacy = classTeacherSnapshot({
			viewer: viewerRow("teacher"),
			syllabi: [syllabusRow({ id: "sy-bank", name: "Giáo trình chung" })],
		});
		await open("syllabus/index.tsx", { snapshot: legacy });
		await screen.findByText("Giáo trình chung");
		expect(button("+ Tạo syllabus")).toBeTruthy();
		expect(button("Xóa giáo trình Giáo trình chung")).toBeTruthy();
		expect(document.body.textContent).not.toMatch(/Của |kho chung/);
		cleanup();
		const server = await open("syllabus/$syllabusId.tsx", {
			params: { syllabusId: "sy-bank" },
			snapshot: legacy,
		});
		expect(
			await screen.findByRole("button", { name: /Thêm module/ }),
		).toBeTruthy();
		expect(document.body.textContent).not.toMatch(/kho chung/);
		expect(
			server.writes.filter((req) => req.path.startsWith("/api/materials")),
		).toEqual([]);
	});
});

describe("vocabulary decks", () => {
	const snapshot = (role: string, own = mine) =>
		classTeacherSnapshot({
			viewer: viewerRow(role),
			vocabDecks: [
				deckRow(),
				deckRow({ id: "dk-own", title: "Bộ từ riêng", ownership: own }),
				deckRow({ id: "dk-class", classId: "cl-1", title: "Bộ từ của lớp" }),
			],
		});
	const badge = (id: string) =>
		screen.getByTestId(`vocab-deck-source-badge-${id}`).textContent;

	it("lets a class teacher edit their own deck but not the center's", async () => {
		await open("vocab/index.tsx", { snapshot: snapshot("class_teacher") });
		await screen.findByTestId("vocab-deck-row-dk-own");
		expect(badge("dk-own")).toBe("Của bạn");
		expect(badge("dk-bank")).toBe("Kho chung");
		expect(screen.getByTestId("vocab-edit-deck-dk-own")).toBeTruthy();
		expect(screen.queryByTestId("vocab-edit-deck-dk-bank")).toBeNull();
		expect(button(/Đưa vào kho chung/)).toBeNull();
		expect(
			within(screen.getByTestId("vocab-deck-source-filter")).getByRole(
				"option",
				{ name: "Kho chung và bộ riêng (2)" },
			),
		).toBeTruthy();
	});

	it("tells why an own deck used by a class they left is read-only", async () => {
		await open("vocab/index.tsx", {
			snapshot: snapshot("class_teacher", { ...mine, canEdit: false }),
		});
		fireEvent.click(await screen.findByTestId("vocab-view-deck-dk-own"));
		expect(await screen.findByText(/lớp bạn không còn phụ trách/)).toBeTruthy();
	});

	it("lets the owner share a private deck", async () => {
		const server = await open("vocab/index.tsx", {
			snapshot: snapshot("owner", byOther),
			reply: (req, srv) => {
				if (req.path !== sharePath) return undefined;
				srv.snapshot.vocabDecks = srv.snapshot.vocabDecks.map((deck) =>
					deck.ownership
						? { ...deck, ownership: { ...deck.ownership, shared: true } }
						: deck,
				);
				return { status: 200, body: { kind: "vocab_deck", id: "dk-own" } };
			},
		});
		await shareWith(
			await screen.findByRole("button", {
				name: "Đưa vào kho chung: Bộ từ riêng",
			}),
		);
		await waitFor(() => expect(button(/Đưa vào kho chung/)).toBeNull());
		// Nút vừa bấm đã biến mất, nên tiêu điểm về mục vừa chia sẻ.
		await waitFor(() =>
			expect(document.activeElement?.textContent).toContain("Bộ từ riêng"),
		);
		expect(document.activeElement).not.toBe(document.body);
		expect(badge("dk-own")).toBe("Của Giáo viên B · đã vào kho chung");
		expect(server.writes.find((req) => req.path === sharePath)?.body).toEqual({
			kind: "vocab_deck",
			itemId: "dk-own",
		});
	});

	it("names what sharing changes, and shares nothing until it is confirmed", async () => {
		const server = await open("vocab/index.tsx", {
			snapshot: snapshot("owner", byOther),
		});
		const trigger = await screen.findByRole("button", {
			name: "Đưa vào kho chung: Bộ từ riêng",
		});
		trigger.focus();
		fireEvent.click(trigger);
		const dialog = await screen.findByRole("dialog", {
			name: "Đưa vào kho chung?",
		});
		expect(dialog.textContent).toContain("Bộ từ riêng");
		expect(dialog.textContent).toContain("Mọi giáo viên của trung tâm");
		expect(dialog.textContent).toContain(
			"Giáo viên B không sửa hay xóa được nữa",
		);
		expect(dialog.textContent).toContain("Không rút lại được");
		fireEvent.click(within(dialog).getByRole("button", { name: "Hủy" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(server.writes.filter((req) => req.path === sharePath)).toEqual([]);
		expect(document.activeElement).toBe(trigger);
	});

	it("changes nothing for a teacher without class teachers", async () => {
		await open("vocab/index.tsx", {
			snapshot: classTeacherSnapshot({ viewer: viewerRow("teacher") }),
		});
		await screen.findByTestId("vocab-deck-row-dk-bank");
		expect(badge("dk-bank")).toBe("Riêng");
		expect(
			within(screen.getByTestId("vocab-deck-source-filter")).getByRole(
				"option",
				{ name: "Ngân hàng riêng (1)" },
			),
		).toBeTruthy();
		expect(button(/Đưa vào kho chung/)).toBeNull();
	});
});

describe("an account that is being moved", () => {
	it("leaves the refusal of a pack copy to the shared notice", async () => {
		const server = await open("assignments/packs/index.tsx", {
			reply: (req) => {
				if (req.path === "/api/study-packs" && req.method === "GET") {
					return { status: 200, body: { packs: [PACK] } };
				}
				return req.path.endsWith("/clone")
					? { status: 423, body: WRITE_LOCKED_ERROR }
					: undefined;
			},
		});
		const copy = await screen.findByRole<HTMLButtonElement>("button", {
			name: /^Nhân bản/,
		});
		fireEvent.click(copy);
		await waitFor(() =>
			expect(server.writes.some((req) => req.path.endsWith("/clone"))).toBe(
				true,
			),
		);
		await waitFor(() => expect(copy.disabled).toBe(false));
		// Lời báo chung được gắn ở main.tsx, ngoài phạm vi trang này.
		expect(toast.error).not.toHaveBeenCalled();
	});

	it("says why a syllabus copy was not saved and keeps the form", async () => {
		await open("syllabus/index.tsx", {
			snapshot: classTeacherSnapshot({
				viewer: viewerRow("teacher"),
				syllabi: [syllabusRow({ id: "sy-bank", name: "Giáo trình chung" })],
			}),
			reply: (req) =>
				req.path.endsWith("/duplicate")
					? { status: 423, body: WRITE_LOCKED_ERROR }
					: undefined,
		});
		fireEvent.click(await screen.findByRole("button", { name: /^Nhân bản/ }));
		const name = await screen.findByTestId<HTMLInputElement>(
			"duplicate-syllabus-name-input",
		);
		fireEvent.change(name, { target: { value: "Tên tôi vừa gõ" } });
		fireEvent.click(screen.getByTestId("duplicate-syllabus-submit-btn"));
		expect(
			(await screen.findByTestId("duplicate-syllabus-error")).textContent,
		).toBe(WRITE_LOCKED_MESSAGE);
		expect(name.value).toBe("Tên tôi vừa gõ");
	});
});
