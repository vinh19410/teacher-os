// @vitest-environment jsdom

import { QueryClientProvider } from "@tanstack/react-query";
import type { KernelViewer } from "@teacher-os/api/contracts";
import { AppShell as SharedShell } from "@teacher-os/ui/components/app-shell/app-shell";
import type {
	NavGroup,
	ShellLinkProps,
} from "@teacher-os/ui/components/app-shell/nav-group";
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { LayoutDashboard, School } from "lucide-react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createKernelQueryClient } from "@/lib/query-client";
import { snapshotFixture, startKernelServer } from "@/test/kernel-harness";
import { routerMock, routerState } from "@/test/router-mock";

const currentRoute = vi.hoisted(() => ({
	routeId: "/_auth/dashboard",
	pathname: "/dashboard",
}));

vi.mock("@tanstack/react-router", () => ({
	...routerMock(),
	Outlet: () => <div data-testid="page-outlet" />,
	useRouterState: ({ select }: { select: (state: unknown) => unknown }) =>
		select({
			matches: [{ routeId: "/_auth" }, { routeId: currentRoute.routeId }],
			location: { pathname: currentRoute.pathname },
		}),
}));

const mockSignOut = vi.hoisted(() => vi.fn());
const mockClearSessionCache = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth-client", () => ({
	authClient: {
		signOut: mockSignOut,
		clearSessionCache: mockClearSessionCache,
	},
	getServerUrl: (base?: string) => base ?? "http://localhost:8000",
}));

const build = vi.hoisted(() => ({ portal: "teacher" as "teacher" | "center" }));
vi.mock("@/lib/portal", async (original) => {
	const actual = await original<typeof import("@/lib/portal")>();
	return {
		...actual,
		get PORTAL() {
			return build.portal;
		},
	};
});

import { AppShell } from "./app-shell";

afterEach(() => {
	build.portal = "teacher";
	cleanup();
	window.localStorage.clear();
	vi.unstubAllGlobals();
	mockSignOut.mockReset();
	mockClearSessionCache.mockReset();
});

/* ───────── Shell dùng chung (packages/ui) — nav, drawer, focus ───────── */

const NAV: NavGroup[] = [
	{
		group: "Học tập",
		items: [
			{ key: "overview", label: "Tổng quan", icon: LayoutDashboard, href: "/" },
			{
				key: "practice",
				label: "Luyện tập",
				icon: School,
				href: "/practice",
				enabled: false,
			},
			{ key: "classes", label: "Lớp học", icon: School, href: "/classes" },
		],
	},
];

/** Link giả cho unit test — render <a> với aria-current từ shell. */
function StubLink({
	href,
	className,
	"aria-current": ariaCurrent,
	"aria-label": ariaLabel,
	"data-testid": dataTestId,
	title,
	onClick,
	children,
}: ShellLinkProps) {
	return (
		<a
			href={href}
			className={className}
			aria-current={ariaCurrent}
			aria-label={ariaLabel}
			data-testid={dataTestId}
			title={title}
			onClick={onClick}
		>
			{children}
		</a>
	);
}

function renderSharedShell(
	overrides: Partial<Parameters<typeof SharedShell>[0]> = {},
) {
	const onSelect = vi.fn();
	const view = render(
		<SharedShell
			nav={NAV}
			activeKey="classes"
			onSelect={onSelect}
			crumbs={["Cô Mỹ Dạy Tiếng Anh", "Lớp học"]}
			linkComponent={StubLink}
			navLabel="Điều hướng học viên"
			{...overrides}
		>
			<p>body</p>
		</SharedShell>,
	);
	return { ...view, onSelect };
}

describe("Shared shell — nav group + aria-current", () => {
	it("renders group label, skips disabled items, marks active link", () => {
		renderSharedShell();
		expect(screen.getByText("Học tập")).toBeTruthy();
		const active = screen.getByRole("link", { name: "Lớp học" });
		expect(active.getAttribute("aria-current")).toBe("page");
		expect(active.className).toContain("bg-sidebar-accent");
		const inactive = screen.getByRole("link", { name: "Tổng quan" });
		expect(inactive.getAttribute("aria-current")).toBeNull();
		// enabled: false → item ẩn khỏi nav (flag theo phase)
		expect(screen.queryByRole("link", { name: "Luyện tập" })).toBeNull();
	});

	it("passes keys through onSelect when a nav item is chosen", () => {
		const { onSelect } = renderSharedShell();
		fireEvent.click(screen.getByRole("link", { name: "Tổng quan" }));
		expect(onSelect).toHaveBeenCalledWith("overview");
	});
});

describe("Shared shell — mobile drawer", () => {
	function openDrawer() {
		renderSharedShell();
		fireEvent.click(screen.getByRole("button", { name: "Mở điều hướng" }));
		return screen.getByRole("complementary", { hidden: true });
	}

	it("opens the drawer with the menu button", () => {
		const drawer = openDrawer();
		expect(drawer.classList.contains("translate-x-0")).toBe(true);
		expect(drawer.classList.contains("visible")).toBe(true);
		expect(drawer.classList.contains("invisible")).toBe(false);
	});

	it("closes on Escape and returns focus to the menu button", () => {
		const drawer = openDrawer();
		const menuButton = screen.getByRole("button", {
			name: "Mở điều hướng",
		});
		fireEvent.keyDown(document, { key: "Escape" });
		expect(drawer.classList.contains("-translate-x-full")).toBe(true);
		expect(drawer.classList.contains("invisible")).toBe(true);
		expect(document.activeElement).toBe(menuButton);
	});

	it("closes on overlay click and on item select", () => {
		const { onSelect } = renderSharedShell();
		fireEvent.click(screen.getByRole("button", { name: "Mở điều hướng" }));
		const overlay = document.querySelector('div[role="presentation"]');
		expect(overlay).not.toBeNull();
		fireEvent.click(overlay as Element);
		const drawer = screen.getByRole("complementary", { hidden: true });
		expect(drawer.classList.contains("-translate-x-full")).toBe(true);
		expect(drawer.classList.contains("invisible")).toBe(true);

		fireEvent.click(screen.getByRole("button", { name: "Mở điều hướng" }));
		fireEvent.click(screen.getByRole("link", { name: "Tổng quan" }));
		expect(onSelect).toHaveBeenCalledWith("overview");
		expect(drawer.classList.contains("-translate-x-full")).toBe(true);
		expect(drawer.classList.contains("invisible")).toBe(true);
	});

	it("hides closed off-canvas drawer below lg, isolates open drawer with focus/inert, and preserves user.menu with layered Escape", () => {
		renderSharedShell({
			user: {
				name: "Học viên Trung tâm Tài Liệu 1795543335456",
				email: "long.student@test.local",
				initials: "HV",
				label: "Tài khoản học viên",
				menu: <div>menu-tai-khoan</div>,
			},
		});

		const drawer = screen.getByRole("complementary", { hidden: true });
		const menuButton = screen.getByRole("button", {
			name: "Mở điều hướng",
		});
		const contentWrapper = menuButton.closest("header")?.parentElement;
		if (!contentWrapper) throw new Error("contentWrapper không tồn tại");

		// Trạng thái đóng: ẩn hoàn toàn dưới lg, giữ desktop hiển thị từ lg trở lên.
		expect(drawer.classList.contains("overflow-hidden")).toBe(true);
		expect(drawer.classList.contains("invisible")).toBe(true);
		expect(drawer.classList.contains("lg:visible")).toBe(true);
		expect(drawer.classList.contains("pointer-events-none")).toBe(true);
		expect(drawer.classList.contains("lg:pointer-events-auto")).toBe(true);
		expect(drawer.classList.contains("shadow-none")).toBe(true);
		expect(drawer.classList.contains("-translate-x-full")).toBe(true);
		expect(drawer.classList.contains("motion-reduce:transition-none")).toBe(
			true,
		);
		expect(
			drawer.classList.contains("transition-[transform,translate,visibility]"),
		).toBe(true);
		expect(drawer.classList.contains("visible")).toBe(false);
		expect(drawer.classList.contains("translate-x-0")).toBe(false);
		expect(drawer.classList.contains("shadow-lg")).toBe(false);
		expect(menuButton.getAttribute("aria-expanded")).toBe("false");
		expect(contentWrapper.hasAttribute("inert")).toBe(false);

		// Mở drawer: hiển thị ngay visibility (không transition visibility để focus() không bị drop ở t=0), chuyển focus vào aside, khóa nền bằng inert.
		fireEvent.click(menuButton);
		expect(drawer.classList.contains("visible")).toBe(true);
		expect(drawer.classList.contains("translate-x-0")).toBe(true);
		expect(drawer.classList.contains("shadow-lg")).toBe(true);
		expect(drawer.classList.contains("transition-[transform,translate]")).toBe(
			true,
		);
		expect(
			drawer.classList.contains("transition-[transform,translate,visibility]"),
		).toBe(false);
		expect(drawer.classList.contains("invisible")).toBe(false);
		expect(drawer.classList.contains("pointer-events-none")).toBe(false);
		expect(drawer.classList.contains("shadow-none")).toBe(false);
		expect(drawer.classList.contains("-translate-x-full")).toBe(false);
		expect(menuButton.getAttribute("aria-expanded")).toBe("true");
		expect(document.activeElement).toBe(drawer);
		expect(contentWrapper.hasAttribute("inert")).toBe(true);

		// Mở user.menu (AvatarMenuContent) bên trong drawer không được đóng drawer.
		fireEvent.click(screen.getByRole("button", { name: "Tài khoản học viên" }));
		expect(screen.getByText("menu-tai-khoan")).toBeTruthy();
		expect(drawer.classList.contains("visible")).toBe(true);
		expect(drawer.classList.contains("invisible")).toBe(false);

		// Escape lần 1 chỉ đóng popover, giữ drawer mở.
		fireEvent.keyDown(document, { key: "Escape" });
		expect(screen.queryByText("menu-tai-khoan")).toBeNull();
		expect(drawer.classList.contains("visible")).toBe(true);

		// Escape lần 2 đóng drawer, gỡ inert và trả focus về nút menu.
		fireEvent.keyDown(document, { key: "Escape" });
		expect(drawer.classList.contains("invisible")).toBe(true);
		expect(drawer.classList.contains("-translate-x-full")).toBe(true);
		expect(
			drawer.classList.contains("transition-[transform,translate,visibility]"),
		).toBe(true);
		expect(menuButton.getAttribute("aria-expanded")).toBe("false");
		expect(contentWrapper.hasAttribute("inert")).toBe(false);
		expect(document.activeElement).toBe(menuButton);
	});

	it("auto-closes mobile drawer on resize to >= 64rem (lg) without focusing hidden mobile menu button", () => {
		let matches = false;
		const listeners = new Set<(event: MediaQueryListEvent) => void>();
		const matchMediaSpy = vi.fn((query: string) => {
			expect(query).toBe("(min-width: 64rem)");
			return {
				get matches() {
					return matches;
				},
				media: query,
				onchange: null,
				addEventListener: (
					_type: string,
					cb: (event: MediaQueryListEvent) => void,
				) => {
					listeners.add(cb);
				},
				removeEventListener: (
					_type: string,
					cb: (event: MediaQueryListEvent) => void,
				) => {
					listeners.delete(cb);
				},
				addListener: vi.fn(),
				removeListener: vi.fn(),
				dispatchEvent: vi.fn(),
			} as unknown as MediaQueryList;
		});
		vi.stubGlobal("matchMedia", matchMediaSpy);

		renderSharedShell();
		const drawer = screen.getByRole("complementary", { hidden: true });
		const menuButton = screen.getByRole("button", {
			name: "Mở điều hướng",
		});
		const contentWrapper = menuButton.closest("header")?.parentElement;
		if (!contentWrapper) throw new Error("contentWrapper không tồn tại");

		fireEvent.click(menuButton);
		expect(drawer.classList.contains("visible")).toBe(true);
		expect(contentWrapper.hasAttribute("inert")).toBe(true);
		expect(document.activeElement).toBe(drawer);

		act(() => {
			matches = true;
			for (const cb of listeners) {
				cb({
					matches: true,
					media: "(min-width: 64rem)",
				} as MediaQueryListEvent);
			}
		});

		expect(drawer.classList.contains("invisible")).toBe(true);
		expect(contentWrapper.hasAttribute("inert")).toBe(false);
		expect(document.activeElement).not.toBe(menuButton);
		expect(document.activeElement).not.toBe(drawer);
	});

	it("collapse toggle swaps aria-label and respects collapsed prop", () => {
		const onToggle = vi.fn();
		const { rerender } = renderSharedShell({ onToggleCollapse: onToggle });
		const toggle = screen.getByTestId("sidebar-toggle");
		expect(toggle.getAttribute("aria-label")).toBe("Thu gọn thanh điều hướng");
		fireEvent.click(toggle);
		expect(onToggle).toHaveBeenCalledTimes(1);

		rerender(
			<SharedShell
				nav={NAV}
				activeKey="classes"
				linkComponent={StubLink}
				onToggleCollapse={onToggle}
				collapsed
			>
				<p>body</p>
			</SharedShell>,
		);
		expect(
			screen.getByTestId("sidebar-toggle").getAttribute("aria-label"),
		).toBe("Mở rộng thanh điều hướng");
	});
});

/* ───────── Web shell — breadcrumb, footer user, e2e hooks ───────── */

function renderWebShell(
	routeId: string,
	pathname: string,
	viewer?: KernelViewer,
) {
	currentRoute.routeId = routeId;
	currentRoute.pathname = pathname;
	routerState.routeContext = {
		session: {
			data: {
				user: {
					name: "Cô Lan",
					email: "lan@example.com",
					// data URL hợp lệ để Avatar render <img> với hook e2e.
					image: "data:image/png;base64,iVBORw0KGgo=",
				},
			},
		},
	};
	startKernelServer(snapshotFixture(viewer ? { viewer } : {}));
	const queryClient = createKernelQueryClient();
	const rendered = render(
		<QueryClientProvider client={queryClient}>
			<AppShell />
		</QueryClientProvider>,
	);
	return { ...rendered, queryClient };
}

describe("Web AppShell v2", () => {
	it("renders breadcrumb 'tổ chức › mục' from the route match", async () => {
		renderWebShell("/_auth/profile", "/profile");
		const breadcrumb = await screen.findByRole("navigation", {
			name: "Breadcrumb",
		});
		expect(breadcrumb.textContent).toContain("Cô Mỹ Dạy Tiếng Anh");
		expect(breadcrumb.textContent).toContain("Hồ sơ");
	});

	it.each(["classic", "simple"] as const)(
		"uses the center's name as the brand in the %s interface",
		async (uiMode) => {
			renderWebShell("/_auth/students", "/students", {
				role: "owner",
				canAccessFinance: true,
				uiMode,
				centerName: "Trung tâm Thử Nghiệm",
			});
			const breadcrumb = await screen.findByRole("navigation", {
				name: "Breadcrumb",
			});
			expect(breadcrumb.textContent).toContain("Trung tâm Thử Nghiệm");
			expect(screen.queryByText("Cô Mỹ Dạy Tiếng Anh")).toBeNull();
		},
	);

	it("keeps the v1 e2e hooks in the sidebar footer", async () => {
		renderWebShell("/_auth/profile", "/profile");
		const email = await screen.findByTestId("sidebar-user-email");
		expect(email.textContent).toBe("lan@example.com");
		const footer = email.closest("a") as HTMLAnchorElement;
		expect(footer.getAttribute("href")).toBe("/profile");
		expect(footer.getAttribute("aria-label")).toBe("Hồ sơ cá nhân");
		expect(footer.textContent).not.toContain("Google");
		expect(screen.getByTestId("sidebar-avatar")).toBeTruthy();
	});

	it("renders breadcrumb for changelog route", async () => {
		renderWebShell("/_auth/changelog", "/changelog");
		const breadcrumb = await screen.findByRole("navigation", {
			name: "Breadcrumb",
		});
		expect(breadcrumb.textContent).toContain("Cô Mỹ Dạy Tiếng Anh");
		expect(breadcrumb.textContent).toContain("Nhật ký cập nhật");
	});

	it("renders breadcrumb for analytics route", async () => {
		renderWebShell("/_auth/analytics", "/analytics");
		const breadcrumb = await screen.findByRole("navigation", {
			name: "Breadcrumb",
		});
		expect(breadcrumb.textContent).toContain("Cô Mỹ Dạy Tiếng Anh");
		expect(breadcrumb.textContent).toContain("Thống kê");
	});

	it("hides VersionBadge from desktop layout and tab order with lg:hidden when sidebar is collapsed, and closes mobile drawer on click", async () => {
		window.localStorage.setItem("teacher-os.sidebar.collapsed", "true");
		renderWebShell("/_auth/changelog", "/changelog");
		const version = await screen.findByTestId("app-version");
		expect(version.parentElement?.classList.contains("lg:hidden")).toBe(true);

		const menuButton = screen.getByRole("button", { name: "Mở điều hướng" });
		fireEvent.click(menuButton);
		const drawer = screen.getByRole("complementary", { hidden: true });
		expect(drawer.classList.contains("visible")).toBe(true);

		fireEvent.click(version);
		expect(drawer.classList.contains("invisible")).toBe(true);
	});

	it("renders the v2 nav groups with app labels kept for e2e", async () => {
		renderWebShell("/_auth/dashboard", "/dashboard");
		await screen.findByText("Giảng dạy");
		expect(screen.getByText("IELTS")).toBeTruthy();
		expect(screen.getByText("Kinh doanh")).toBeTruthy();
		// Nhãn app giữ nguyên (accessible name e2e — spec syllabus/tuition).
		expect(screen.getByRole("link", { name: "Giáo trình" })).toBeTruthy();
		expect(screen.getByRole("link", { name: "Doanh thu" })).toBeTruthy();
	});

	it("signs out to root /login, clears session + query cache on settle (not early), and handles fallback", async () => {
		const assign = vi.fn();
		vi.stubGlobal("location", { ...window.location, assign });
		mockSignOut.mockImplementationOnce(
			({ fetchOptions }: { fetchOptions?: { onSuccess?: () => void } }) => {
				fetchOptions?.onSuccess?.();
				return Promise.resolve({ data: { success: true } });
			},
		);
		const first = renderWebShell("/_auth/dashboard", "/teacher/dashboard");
		first.queryClient.setQueryData(["sensitive-teacher-data"], { ok: true });
		const signOutBtn = await screen.findByRole("button", { name: "Đăng xuất" });
		fireEvent.click(signOutBtn);
		await waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
		expect(assign).toHaveBeenCalledWith("/login");
		expect(mockClearSessionCache).toHaveBeenCalledTimes(1);
		expect(
			first.queryClient.getQueryData(["sensitive-teacher-data"]),
		).toBeUndefined();
		expect(routerState.navigate).not.toHaveBeenCalled();

		// Fallback when signOut rejects without invoking onSuccess.
		cleanup();
		assign.mockClear();
		mockClearSessionCache.mockClear();
		mockSignOut.mockRejectedValueOnce(new Error("network"));
		const second = renderWebShell("/_auth/dashboard", "/teacher/dashboard");
		second.queryClient.setQueryData(["sensitive-teacher-data"], { ok: true });
		const secondBtn = await screen.findByRole("button", { name: "Đăng xuất" });
		fireEvent.click(secondBtn);
		await waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
		expect(assign).toHaveBeenCalledWith("/login");
		expect(mockClearSessionCache).toHaveBeenCalledTimes(1);
		expect(
			second.queryClient.getQueryData(["sensitive-teacher-data"]),
		).toBeUndefined();
	});

	it("renders a neutral workspace loading skeleton while kernel snapshot is pending without leaking finance nav labels (#960)", async () => {
		let releaseSnapshot!: () => void;
		const blocker = new Promise<void>((resolve) => {
			releaseSnapshot = resolve;
		});
		const fetchSpy = vi
			.spyOn(globalThis, "fetch")
			.mockImplementation(async (input) => {
				const rawUrl =
					typeof input === "string"
						? input
						: input instanceof URL
							? input.href
							: input.url;
				const parsed = new URL(rawUrl, "http://localhost");
				if (parsed.pathname === "/api/teacher-notifications") {
					return new Response(JSON.stringify({ items: [], unread: 0 }), {
						status: 200,
						headers: { "content-type": "application/json" },
					});
				}
				await blocker;
				return new Response(JSON.stringify(snapshotFixture()), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			});

		try {
			currentRoute.routeId = "/_auth/dashboard";
			currentRoute.pathname = "/dashboard";
			routerState.routeContext = {
				session: {
					data: {
						user: {
							name: "Cô Lan",
							email: "lan@example.com",
						},
					},
				},
			};
			render(
				<QueryClientProvider client={createKernelQueryClient()}>
					<AppShell />
				</QueryClientProvider>,
			);

			const skeleton = await screen.findByTestId("workspace-loading-skeleton");
			expect(skeleton.getAttribute("role")).toBe("status");
			expect(skeleton.textContent).not.toContain("Doanh thu");
			expect(skeleton.textContent).not.toContain("Đăng ký mới");
			expect(screen.queryByTestId("sidebar-user-email")).toBeNull();
			expect(screen.queryByTestId("app-version")).toBeNull();
			expect(screen.queryByRole("button", { name: "Đăng xuất" })).toBeNull();

			releaseSnapshot();
			await screen.findByText("Giảng dạy");
			expect(screen.queryByTestId("workspace-loading-skeleton")).toBeNull();
		} finally {
			fetchSpy.mockRestore();
		}
	});
});

describe("Web AppShell — giao diện gọn", () => {
	const TEACHER: KernelViewer = {
		role: "teacher",
		canAccessFinance: true,
		uiMode: "simple",
	};
	const PRIMARY_LABELS = [
		"Hôm nay",
		"Lịch dạy",
		"Lớp học",
		"Học viên",
		"Bài tập & chấm bài",
	];

	const mainNav = () =>
		screen.findByRole("navigation", { name: "Điều hướng chính" });
	const navLinks = (nav: HTMLElement) =>
		within(nav)
			.getAllByRole("link")
			.map((link) => link.textContent);
	const crumbText = () =>
		screen.getByRole("navigation", { name: "Breadcrumb" }).textContent;

	it("shows five items and a closed management group that reveals the rest", async () => {
		renderWebShell("/_auth/dashboard", "/dashboard", TEACHER);
		const nav = await mainNav();
		expect(navLinks(nav)).toEqual(PRIMARY_LABELS);
		const toggle = within(nav).getByRole("button", { name: "Quản lý" });
		expect(toggle.getAttribute("aria-expanded")).toBe("false");

		fireEvent.click(toggle);
		expect(navLinks(nav)).toEqual(
			expect.arrayContaining(["Lập lớp mới", "Doanh thu", "Mẫu tin nhắn"]),
		);
		expect(navLinks(nav)).not.toContain("Hồ sơ");
	});

	it("gives a class teacher the teaching content instead of the management group", async () => {
		renderWebShell("/_auth/dashboard", "/dashboard", {
			role: "class_teacher",
			canAccessFinance: false,
			uiMode: "simple",
		});
		const nav = await mainNav();
		expect(navLinks(nav)).toEqual(PRIMARY_LABELS);
		expect(
			within(nav)
				.getAllByRole("button")
				.map((el) => el.textContent),
		).toEqual(["Học liệu"]);
	});

	it("keeps a class teacher out of center-only pages before they mount", async () => {
		const classTeacher: KernelViewer = {
			role: "class_teacher",
			canAccessFinance: false,
			uiMode: "simple",
		};
		renderWebShell("/_auth/leads/", "/leads", classTeacher);
		await mainNav();
		expect(screen.queryByTestId("page-outlet")).toBeNull();
		expect(routerState.navigate).toHaveBeenCalledWith({
			to: "/dashboard",
			replace: true,
		});

		// Địa chỉ đã đổi nhưng trang cũ chưa gỡ ra: vẫn không dựng trang cũ.
		cleanup();
		renderWebShell("/_auth/notifications/", "/dashboard", classTeacher);
		await mainNav();
		expect(screen.queryByTestId("page-outlet")).toBeNull();

		cleanup();
		routerState.navigate.mockClear();
		renderWebShell("/_auth/classes/", "/classes", classTeacher);
		await mainNav();
		expect(screen.getByTestId("page-outlet")).toBeTruthy();
		cleanup();
		renderWebShell("/_auth/leads/", "/leads", TEACHER);
		await mainNav();
		expect(screen.getByTestId("page-outlet")).toBeTruthy();
		expect(routerState.navigate).not.toHaveBeenCalled();
	});

	it("opens the management group when the current route is inside it", async () => {
		renderWebShell("/_auth/courses/", "/courses", TEACHER);
		const nav = await mainNav();
		expect(
			within(nav)
				.getByRole("button", { name: "Quản lý" })
				.getAttribute("aria-expanded"),
		).toBe("true");
		expect(
			within(nav)
				.getByRole("link", { name: "Khóa học" })
				.getAttribute("aria-current"),
		).toBe("page");
		expect(crumbText()).toContain("Khóa học");
	});

	it.each([
		["/_auth/dashboard", "/dashboard", "Hôm nay", "Hôm nay"],
		["/_auth/attendance", "/attendance", "Hôm nay", "Hôm nayĐiểm danh ngày"],
		[
			"/_auth/grading/$attemptId",
			"/grading/a-1",
			"Bài tập & chấm bài",
			"Bài tập & chấm bàiChấm bài",
		],
		[
			"/_auth/analytics",
			"/analytics",
			"Bài tập & chấm bài",
			"Bài tập & chấm bàiThống kê",
		],
	])(
		"maps %s to its main item in the menu and breadcrumb",
		async (routeId, pathname, label, crumbs) => {
			renderWebShell(routeId, pathname, TEACHER);
			const nav = await mainNav();
			const current = within(nav)
				.getAllByRole("link")
				.filter((link) => link.getAttribute("aria-current") === "page");
			expect(current.map((link) => link.textContent)).toEqual([label]);
			expect(crumbText()).toBe(`Cô Mỹ Dạy Tiếng Anh${crumbs}`);
		},
	);

	it("moves profile, changelog and sign-out into the account menu with arrow-key support", async () => {
		renderWebShell("/_auth/dashboard", "/dashboard", TEACHER);
		const trigger = await screen.findByRole("button", { name: "Tài khoản" });
		expect(screen.queryByRole("link", { name: "Hồ sơ cá nhân" })).toBeNull();
		expect(screen.queryByRole("button", { name: "Đăng xuất" })).toBeNull();
		expect(within(trigger).getByTestId("sidebar-user-email").textContent).toBe(
			"lan@example.com",
		);

		fireEvent.click(trigger);
		const menu = screen.getByRole("menu", { name: "Menu tài khoản" });
		const items = within(menu).getAllByRole("menuitem");
		expect(items.map((item) => item.textContent)).toEqual([
			"Hồ sơ",
			"Nhật ký cập nhật",
			"Đăng xuất",
		]);
		expect(items[0]?.getAttribute("href")).toBe("/profile");
		expect(items[1]?.getAttribute("href")).toBe("/changelog");
		expect(document.activeElement).toBe(items[0]);
		fireEvent.keyDown(menu, { key: "ArrowDown" });
		expect(document.activeElement).toBe(items[1]);
		fireEvent.keyDown(menu, { key: "End" });
		expect(document.activeElement).toBe(items[2]);
		fireEvent.keyDown(menu, { key: "ArrowDown" });
		expect(document.activeElement).toBe(items[0]);

		fireEvent.keyDown(document, { key: "Escape" });
		expect(screen.queryByRole("menu")).toBeNull();
		expect(document.activeElement).toBe(trigger);
	});

	it("closes the account menu when Tab leaves it, without pulling focus back", async () => {
		renderWebShell("/_auth/dashboard", "/dashboard", TEACHER);
		const trigger = await screen.findByRole("button", { name: "Tài khoản" });
		const outside = screen.getByRole("link", { name: "Lịch dạy" });
		fireEvent.click(trigger);
		const [first, second] = screen.getAllByRole("menuitem");

		fireEvent.keyDown(first as HTMLElement, { key: "Tab" });
		act(() => second?.focus());
		expect(screen.getByRole("menu")).toBeTruthy();

		// Focus rời menu vì bấm chuột thì để cú click của trigger tự đóng.
		act(() => trigger.focus());
		expect(screen.getByRole("menu")).toBeTruthy();

		act(() => second?.focus());
		fireEvent.keyDown(second as HTMLElement, { key: "Tab" });
		act(() => outside.focus());
		expect(screen.queryByRole("menu")).toBeNull();
		expect(document.activeElement).toBe(outside);
	});

	it("closes both the account menu and the mobile drawer after choosing a link", async () => {
		renderWebShell("/_auth/dashboard", "/dashboard", TEACHER);
		const menuButton = await screen.findByRole("button", {
			name: "Mở điều hướng",
		});
		fireEvent.click(menuButton);
		const drawer = screen.getByRole("complementary", { hidden: true });
		fireEvent.click(screen.getByRole("button", { name: "Tài khoản" }));
		expect(drawer.classList.contains("visible")).toBe(true);

		fireEvent.click(screen.getByRole("menuitem", { name: "Hồ sơ" }));
		expect(screen.queryByRole("menu")).toBeNull();
		expect(drawer.classList.contains("invisible")).toBe(true);
		expect(document.activeElement).toBe(menuButton);
	});

	it("keeps named icon-only account items in the collapsed rail", async () => {
		window.localStorage.setItem("teacher-os.sidebar.collapsed", "true");
		renderWebShell("/_auth/dashboard", "/dashboard", TEACHER);
		fireEvent.click(await screen.findByRole("button", { name: "Tài khoản" }));
		const item = screen.getByRole("menuitem", { name: "Hồ sơ" });
		expect(item.getAttribute("title")).toBe("Hồ sơ");
		expect(within(item).getByText("Hồ sơ").classList).toContain("lg:sr-only");
	});

	it("signs out from the account menu", async () => {
		const assign = vi.fn();
		vi.stubGlobal("location", { ...window.location, assign });
		mockSignOut.mockResolvedValueOnce({ data: { success: true } });
		renderWebShell("/_auth/dashboard", "/dashboard", TEACHER);
		fireEvent.click(await screen.findByRole("button", { name: "Tài khoản" }));
		fireEvent.click(screen.getByRole("menuitem", { name: "Đăng xuất" }));
		await waitFor(() => expect(assign).toHaveBeenCalledWith("/login"));
		expect(mockSignOut).toHaveBeenCalledTimes(1);
		expect(mockClearSessionCache).toHaveBeenCalledTimes(1);
	});

	it("keeps the full menu, crumbs and footer when the server reports the classic mode", async () => {
		renderWebShell("/_auth/grading/", "/grading", {
			...TEACHER,
			uiMode: "classic",
		});
		const nav = await mainNav();
		expect(within(nav).queryByRole("button")).toBeNull();
		expect(navLinks(nav)).toHaveLength(20);
		expect(
			within(nav)
				.getByRole("link", { name: "Chấm bài" })
				.getAttribute("aria-current"),
		).toBe("page");
		expect(crumbText()).toBe("Cô Mỹ Dạy Tiếng AnhChấm bài");
		expect(screen.getByRole("link", { name: "Hồ sơ cá nhân" })).toBeTruthy();
		expect(screen.getByRole("button", { name: "Đăng xuất" })).toBeTruthy();
	});
});

describe("Khung của khu chủ trung tâm", () => {
	it("shows the center menu, crumbs and account menu whatever the account's teacher UI mode", async () => {
		build.portal = "center";
		renderWebShell("/_auth/debts/", "/debts", {
			role: "owner",
			canAccessFinance: true,
			uiMode: "classic",
			centerName: "Trung tâm Một",
			portal: "center",
		});
		const nav = await screen.findByRole("navigation", {
			name: "Điều hướng chính",
		});
		for (const group of ["Tuyển sinh", "Học phí", "Học liệu", "Tin nhắn"]) {
			expect(within(nav).getByText(group)).toBeTruthy();
		}
		expect(within(nav).queryByRole("link", { name: "Hồ sơ" })).toBeNull();
		expect(
			within(nav)
				.getByRole("link", { name: "Công nợ" })
				.getAttribute("aria-current"),
		).toBe("page");
		expect(
			screen.getByRole("navigation", { name: "Breadcrumb" }).textContent,
		).toBe("Trung tâm MộtHọc phíCông nợ");
		expect(document.title).toBe("Trung tâm Một · Khu chủ trung tâm");
		fireEvent.click(screen.getByRole("button", { name: "Tài khoản" }));
		expect(screen.getByRole("menuitem", { name: "Hồ sơ" })).toBeTruthy();

		// jsdom không có ResizeObserver mà bảng ⌘K cần khi mở.
		vi.stubGlobal(
			"ResizeObserver",
			class {
				observe() {}
				unobserve() {}
				disconnect() {}
			},
		);
		Element.prototype.scrollIntoView ??= () => {};
		fireEvent.keyDown(document, { key: "k", ctrlKey: true });
		const palette = await screen.findByRole("dialog");
		expect(within(palette).getByText("Nhật ký gửi tin")).toBeTruthy();
		expect(within(palette).getByText("Lịch dạy")).toBeTruthy();
	});
});
