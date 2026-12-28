import { useQueryClient } from "@tanstack/react-query";
import {
	Outlet,
	redirect,
	useRouteContext,
	useRouterState,
} from "@tanstack/react-router";
import type { KernelViewer } from "@teacher-os/api/contracts";
import { WRONG_ROLE_NOTICE_STORAGE_KEY } from "@teacher-os/auth/wrong-role-notice";
import { AppShell as Shell } from "@teacher-os/ui/components/app-shell/app-shell";
import type { NavGroup } from "@teacher-os/ui/components/app-shell/nav-group";
import type { ShellUser } from "@teacher-os/ui/components/app-shell/user-footer";
import { BrandMark } from "@teacher-os/ui/components/brand-mark";
import { WrongRoleNotice } from "@teacher-os/ui/components/wrong-role-notice";
import { LogOut } from "lucide-react";
import { useEffect, useState } from "react";
import { Avatar } from "@/components/ui/avatar";
import { authClient } from "@/lib/auth-client";
import { isCenterOnlyPath, useClassScopeRedirect } from "@/lib/class-scope";
import { cn } from "@/lib/cn";
import { DataProvider, useData } from "@/lib/data-store";
import { initialsFromName } from "@/lib/initials";
import { CENTER_PORTAL_TITLE, PORTAL } from "@/lib/portal";
import { readCollapsedPref, writeCollapsedPref } from "@/lib/sidebar-prefs";
import { useTeacherUiMode } from "@/lib/use-teacher-ui-mode";
import { AccountMenu } from "./account-menu";
import { CENTER_NAV, centerActiveKey, centerCrumbs } from "./center-nav";
import { PortalGate } from "./portal-gate";
import {
	extractUserPlan,
	TeacherShellLink,
	teacherActiveKey,
	teacherNavForViewer,
} from "./sidebar";
import {
	simpleTeacherActiveKey,
	simpleTeacherCrumbs,
	simpleTeacherNav,
} from "./teacher-nav-simple";
import { TopbarActions } from "./topbar";
import { UiModeChangedNotice } from "./ui-mode-changed-notice";
import { VersionBadge } from "./version-badge";

/**
 * Crumb theo route match (tổ chức › mục › chi tiết): segment đầu là tên tổ
 * chức, phần sau tra cứu tĩnh từ routeId lá. Route không có trong bảng
 * → chỉ hiện tổ chức.
 */
const ROUTE_CRUMBS: Record<string, string[]> = {
	"/_auth": ["Tổng quan"],
	"/_auth/dashboard": ["Tổng quan"],
	"/_auth/students": ["Học viên"],
	"/_auth/students/$studentId": ["Học viên"],
	"/_auth/schedule": ["Lịch dạy"],
	"/_auth/leads": ["Đăng ký mới"],
	"/_auth/leads/": ["Đăng ký mới"],
	"/_auth/placement-test": ["Bài test đầu vào"],
	"/_auth/placement-test/": ["Bài test đầu vào"],
	"/_auth/courses": ["Khóa học"],
	"/_auth/courses/": ["Khóa học"],
	"/_auth/tuition/": ["Doanh thu"],
	"/_auth/tuition/$invoiceId": ["Doanh thu"],
	"/_auth/debts": ["Công nợ"],
	"/_auth/debts/": ["Công nợ"],
	"/_auth/assignments": ["Bài tập"],
	"/_auth/assignments/$assignmentId": ["Bài tập"],
	"/_auth/assignments/new": ["Bài tập", "Tạo bài tập"],
	"/_auth/assignments/preview": ["Bài tập", "Xem trước bài tập"],
	"/_auth/assignments/packs/": ["Bài tập", "Self Study Plan"],
	"/_auth/assignments/packs/$packId": ["Bài tập", "Self Study Plan"],
	"/_auth/grading": ["Chấm bài"],
	"/_auth/grading/": ["Chấm bài"],
	"/_auth/grading/$attemptId": ["Chấm bài"],
	"/_auth/classes": ["Lớp học"],
	"/_auth/classes/$classId": ["Lớp học"],
	"/_auth/people/": ["Giáo viên"],
	"/_auth/people/$teacherId": ["Giáo viên"],
	"/_auth/feedback/": ["Khảo sát học viên"],
	"/_auth/feedback/new": ["Khảo sát học viên", "Tạo biểu mẫu"],
	"/_auth/feedback/$formId": ["Khảo sát học viên"],
	"/_auth/feedback/platform-forms/$formId": ["Khảo sát học viên", "Kết quả cũ"],
	"/_auth/vocab": ["Từ vựng"],
	"/_auth/vocab/": ["Từ vựng"],
	"/_auth/vocab/groups/$groupId": ["Từ vựng", "Nhóm bộ từ"],
	"/_auth/analytics": ["Thống kê"],
	"/_auth/analytics/": ["Thống kê"],
	"/_auth/syllabus": ["Giáo trình"],
	"/_auth/syllabus/$syllabusId": ["Giáo trình"],
	"/_auth/templates": ["Mẫu tin nhắn"],
	"/_auth/templates/": ["Mẫu tin nhắn"],
	"/_auth/reports": ["Báo cáo phụ huynh"],
	"/_auth/profile": ["Hồ sơ"],
	"/_auth/changelog": ["Nhật ký cập nhật"],
};

/** Tên hiện khi giáo viên không thuộc trung tâm nào. */
const DEFAULT_ORG_NAME = "Cô Mỹ Dạy Tiếng Anh";

export function AppShell() {
	const queryClient = useQueryClient();
	const { session } = useRouteContext({ from: "/_auth" });
	const pathname = useRouterState({ select: (s) => s.location.pathname });
	const lastRouteId = useRouterState({
		select: (s) => s.matches.at(-1)?.routeId,
	});
	const [collapsed, setCollapsed] = useState(readCollapsedPref);

	useEffect(() => {
		writeCollapsedPref(collapsed);
	}, [collapsed]);

	// Hard invariant: inside _auth a session must exist; a missing session means
	// the guard chain is broken — fail loudly back to root login instead of faking UI.
	if (!session?.data?.user) {
		throw redirect({ href: "/login", reloadDocument: true });
	}

	const user = session.data.user;
	const displayName = user.name || "Giáo viên";
	const initials = initialsFromName(displayName);
	const plan = extractUserPlan(user);

	const signOut = () => {
		let redirected = false;
		const goToLogin = () => {
			if (redirected) return;
			redirected = true;
			authClient.clearSessionCache?.();
			queryClient.clear();
			window.location.assign("/login");
		};
		void Promise.resolve(
			authClient.signOut({
				fetchOptions: {
					onSuccess: goToLogin,
					onError: goToLogin,
				},
			}),
		)
			.catch(() => undefined)
			.finally(goToLogin);
	};

	const shellUser: ShellUser = {
		name: displayName,
		email: user.email,
		initials,
		title: `${displayName} (${user.email})`,
		emailTestId: "sidebar-user-email",
		avatar: (
			<Avatar
				text={initials}
				src={user.image}
				size="md"
				className="rounded-lg"
				imgProps={{ "data-testid": "sidebar-avatar" }}
			/>
		),
		badge: plan ? (
			<span
				data-testid="sidebar-user-plan"
				className="ml-1 shrink-0 font-mono text-foreground text-xs uppercase tracking-wide"
			>
				{plan}
			</span>
		) : undefined,
	};

	return (
		// `key`: đổi tài khoản trong cùng một lần tải trang phải dựng lại store,
		// nếu không người sau giữ chế độ giao diện đã chốt của người trước.
		<DataProvider
			key={user.id}
			loadingFallback={<WorkspaceLoadingSkeleton collapsed={collapsed} />}
		>
			<PortalGate fallback={<WorkspaceLoadingSkeleton collapsed={collapsed} />}>
				<AppShellFrame
					routeCrumbs={ROUTE_CRUMBS[lastRouteId ?? ""] ?? []}
					user={shellUser}
					onSignOut={signOut}
					collapsed={collapsed}
					onToggleCollapse={() => setCollapsed((v) => !v)}
					pathname={pathname}
					mountedPath={(lastRouteId ?? "").replace(/^\/_auth/, "")}
				/>
			</PortalGate>
		</DataProvider>
	);
}

/**
 * Neutral loading frame shown while the initial `GET /api/kernel` snapshot is
 * still in flight (#960): renders zero finance nav labels and avoids shell
 * nav/user-footer landmarks so auth & navigation tests remain unambiguous.
 */
function WorkspaceLoadingSkeleton({ collapsed }: { collapsed: boolean }) {
	return (
		<div
			role="status"
			aria-label="Đang tải không gian làm việc…"
			data-testid="workspace-loading-skeleton"
			className="flex min-h-svh w-full bg-background text-foreground"
		>
			<span className="sr-only">Đang tải không gian làm việc…</span>
			<aside
				aria-hidden="true"
				className={cn(
					"hidden shrink-0 flex-col gap-4 border-border border-r p-4 lg:flex",
					collapsed ? "w-16" : "w-64",
				)}
			>
				<div className="h-8 w-full animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
				<div className="space-y-2 pt-2">
					<div className="h-7 w-full animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
					<div className="h-7 w-5/6 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
					<div className="h-7 w-4/5 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
					<div className="h-7 w-3/4 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
				</div>
			</aside>
			<div aria-hidden="true" className="flex min-w-0 flex-1 flex-col">
				<div className="flex h-14 items-center justify-between border-border border-b px-4 lg:px-6">
					<div className="h-5 w-40 animate-pulse rounded bg-muted motion-reduce:animate-none" />
					<div className="h-8 w-24 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
				</div>
				<div className="mx-auto w-full max-w-6xl space-y-6 p-4 lg:p-6">
					<div className="h-8 w-56 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
					<div className="grid gap-4 md:grid-cols-3">
						<div className="h-28 animate-pulse rounded-xl bg-muted motion-reduce:animate-none" />
						<div className="h-28 animate-pulse rounded-xl bg-muted motion-reduce:animate-none" />
						<div className="h-28 animate-pulse rounded-xl bg-muted motion-reduce:animate-none" />
					</div>
					<div className="h-64 animate-pulse rounded-xl bg-muted motion-reduce:animate-none" />
				</div>
			</div>
		</div>
	);
}

/** Menu, mục đang sáng và breadcrumb của khu và chế độ giao diện đang dùng. */
function shellNavigation(
	viewer: KernelViewer | undefined,
	simple: boolean,
	pathname: string,
	routeCrumbs: string[],
): { nav: NavGroup[]; activeKey: string; crumbs: string[] } {
	if (PORTAL === "center") {
		return {
			nav: CENTER_NAV,
			activeKey: centerActiveKey(pathname),
			crumbs: centerCrumbs(pathname, routeCrumbs),
		};
	}
	if (simple) {
		return {
			nav: simpleTeacherNav(viewer),
			activeKey: simpleTeacherActiveKey(pathname),
			crumbs: simpleTeacherCrumbs(pathname, routeCrumbs),
		};
	}
	return {
		nav: teacherNavForViewer(viewer?.canAccessFinance ?? true),
		activeKey: teacherActiveKey(pathname),
		crumbs: routeCrumbs,
	};
}

/**
 * Mọi phần của khung phụ thuộc chế độ giao diện được tính ở đây, vì chế độ chỉ
 * đọc được bên trong DataProvider.
 */
function AppShellFrame({
	routeCrumbs,
	user,
	onSignOut,
	collapsed,
	onToggleCollapse,
	pathname,
	mountedPath,
}: {
	routeCrumbs: string[];
	user: ShellUser;
	onSignOut: () => void;
	collapsed: boolean;
	onToggleCollapse: () => void;
	pathname: string;
	/** Trang mà `Outlet` đang dựng; còn là trang cũ khi `pathname` vừa đổi. */
	mountedPath: string;
}) {
	const { data } = useData();
	const simple = useTeacherUiMode() === "simple";
	// Xét cả hai: lúc đang rời trang, địa chỉ đã là trang mới nhưng `Outlet` vẫn
	// dựng trang cũ và trang đó sẽ kịp gửi request.
	const refused = useClassScopeRedirect(
		isCenterOnlyPath(pathname) || isCenterOnlyPath(mountedPath),
	);
	const { nav, activeKey, crumbs } = shellNavigation(
		data.viewer,
		simple,
		pathname,
		routeCrumbs,
	);
	const centerName = data.viewer?.centerName;
	const orgName = centerName ?? DEFAULT_ORG_NAME;
	useEffect(() => {
		if (PORTAL !== "center" || !centerName) return;
		document.title = `${centerName} · ${CENTER_PORTAL_TITLE}`;
	}, [centerName]);
	const footerUser: ShellUser = simple
		? {
				...user,
				label: "Tài khoản",
				menu: ({ close, dismiss }) => (
					<AccountMenu
						collapsed={collapsed}
						onNavigate={close}
						onTabOut={dismiss}
						onSignOut={onSignOut}
					/>
				),
			}
		: {
				...user,
				href: "/profile",
				label: "Hồ sơ cá nhân",
				trailing: (
					<button
						type="button"
						aria-label="Đăng xuất"
						title="Đăng xuất"
						onClick={onSignOut}
						className="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-4"
					>
						<LogOut aria-hidden="true" />
					</button>
				),
			};
	return (
		<Shell
			nav={nav}
			activeKey={activeKey}
			crumbs={[orgName, ...crumbs]}
			team={{
				name: orgName,
				sub:
					PORTAL === "center"
						? "Khu chủ trung tâm"
						: "Bảng điều khiển giáo viên",
			}}
			user={footerUser}
			actions={<TopbarActions />}
			linkComponent={TeacherShellLink}
			navLabel="Điều hướng chính"
			logo={<BrandMark />}
			footerSlot={({ closeDrawer }) => (
				<div className={cn("px-2 pt-1", collapsed && "lg:hidden")}>
					<VersionBadge onNavigate={closeDrawer} />
				</div>
			)}
			collapsed={collapsed}
			onToggleCollapse={onToggleCollapse}
			dismissOnKeyChange={pathname}
		>
			<WrongRoleNotice storageKey={WRONG_ROLE_NOTICE_STORAGE_KEY} />
			<UiModeChangedNotice />
			{refused ? null : <Outlet />}
		</Shell>
	);
}
