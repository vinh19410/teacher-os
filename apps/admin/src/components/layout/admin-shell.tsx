import {
	Link,
	Outlet,
	useMatchRoute,
	useRouteContext,
} from "@tanstack/react-router";
import { WRONG_ROLE_NOTICE_STORAGE_KEY } from "@teacher-os/auth/wrong-role-notice";
import { ThemeToggle } from "@teacher-os/ui/components/theme-toggle";
import { WrongRoleNotice } from "@teacher-os/ui/components/wrong-role-notice";
import {
	BookOpenText,
	Building2,
	Construction,
	Images,
	LayoutPanelLeft,
	LogOut,
	Merge,
	MessageSquareText,
	Video,
} from "lucide-react";
import { toast } from "sonner";
import { authClient } from "@/lib/auth-client";
import { adminQueryClient } from "@/lib/query-client";

const NAV_ITEMS = [
	{
		to: "/centers",
		label: "Trung tâm",
		icon: Building2,
	},
	{
		to: "/centers/merge",
		label: "Gộp giáo viên",
		icon: Merge,
	},
	{
		to: "/library/tests",
		label: "Thư viện đề",
		icon: BookOpenText,
	},
	{
		to: "/library/packs",
		label: "Self Study Plan",
		icon: Images,
	},
	{
		to: "/zoom",
		label: "Tài khoản Zoom",
		icon: Video,
	},
	{
		to: "/feedback",
		label: "Khảo sát học viên",
		icon: MessageSquareText,
		testId: "admin-nav-feedback",
	},
	{
		to: "/teacher-ui",
		label: "Giao diện giáo viên",
		icon: LayoutPanelLeft,
	},
	{
		to: "/maintenance",
		label: "Bảo trì",
		icon: Construction,
	},
] as const;

/** Shell admin (DESIGN.md: token packages/ui globals.css, Be Vietnam Pro, light):
 * sidebar gồm "Trung tâm", "Gộp giáo viên", "Thư viện đề", "Self Study Plan", "Tài khoản Zoom", "Khảo sát học viên" và "Giao diện giáo viên",
 * header tên admin + ThemeToggle + nút đăng xuất. */
export function AdminShell() {
	const { admin } = useRouteContext({ from: "/_auth" });
	const onMergePage = Boolean(useMatchRoute()({ to: "/centers/merge" }));

	const handleSignOut = async () => {
		const { error } = await authClient.signOut();
		if (error) {
			toast.error("Không đăng xuất được. Vui lòng thử lại.");
			return;
		}
		authClient.clearSessionCache?.();
		adminQueryClient.clear();
		window.location.assign("/login");
	};

	return (
		<div className="flex min-h-svh flex-col md:flex-row">
			<aside
				aria-label="Điều hướng quản trị"
				className="flex w-full shrink-0 flex-row flex-wrap items-center justify-between gap-2 border-sidebar-border border-b bg-sidebar px-3 py-2 text-sidebar-foreground md:w-64 md:flex-col md:flex-nowrap md:items-stretch md:justify-start md:gap-1 md:border-r md:border-b-0 md:p-3"
			>
				<div className="flex min-w-0 flex-1 basis-60 items-center gap-2.5 px-2 py-1.5 font-medium md:w-full md:flex-none md:basis-auto md:py-2.5">
					<span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
						<BookOpenText aria-hidden="true" className="size-4" />
					</span>
					<span
						className="min-w-0 flex-1 text-sm leading-tight"
						title="Cô Mỹ Dạy Tiếng Anh · Quản trị"
					>
						Cô Mỹ Dạy Tiếng Anh · Quản trị
					</span>
				</div>
				<nav className="flex min-w-0 max-w-full flex-row flex-wrap gap-1 md:grid md:w-full">
					{NAV_ITEMS.map((item) => (
						<Link
							key={item.to}
							to={item.to}
							data-testid={"testId" in item ? item.testId : undefined}
							activeProps={{ "data-active": true }}
							// Trang gộp nằm dưới "Trung tâm" nhưng có mục riêng: chỉ sáng một mục.
							activeOptions={{ exact: item.to === "/centers" && onMergePage }}
							className="flex items-center gap-2 rounded-md px-2 py-2 text-sm outline-none transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[active]:bg-sidebar-accent data-[active]:font-medium data-[active]:text-sidebar-accent-foreground"
						>
							<item.icon aria-hidden="true" className="size-4 shrink-0" />
							{item.label}
						</Link>
					))}
				</nav>
			</aside>
			<div className="flex min-w-0 flex-1 flex-col">
				<header className="flex h-14 items-center justify-between gap-3 border-b px-4 md:px-6">
					<div className="min-w-0 truncate font-medium text-sm">
						{admin?.name || admin?.email}
					</div>
					<div className="flex shrink-0 items-center gap-2">
						<ThemeToggle />
						<button
							type="button"
							onClick={() => void handleSignOut()}
							className="inline-flex h-9 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-md border bg-background px-3 font-medium text-sm shadow-xs outline-none transition-all hover:bg-accent hover:text-accent-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
						>
							<LogOut aria-hidden="true" className="size-4" />
							Đăng xuất
						</button>
					</div>
				</header>
				<main className="min-w-0 flex-1">
					<WrongRoleNotice
						storageKey={WRONG_ROLE_NOTICE_STORAGE_KEY}
						className="mx-6 mt-6"
					/>
					<Outlet />
				</main>
			</div>
		</div>
	);
}
