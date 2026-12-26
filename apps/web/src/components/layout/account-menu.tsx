import { Link } from "@tanstack/react-router";
import { LogOut } from "lucide-react";
import {
	type FocusEvent,
	type KeyboardEvent,
	useEffect,
	useRef,
	useState,
} from "react";
import { cn } from "@/lib/cn";
import { TEACHER_ACCOUNT_ITEMS } from "./teacher-nav-simple";

/**
 * Menu tài khoản ở chân sidebar của giao diện gọn. Trigger, Escape và bấm ra
 * ngoài do UserFooter quản; ở rail thu gọn (desktop) menu chỉ còn icon.
 */
export function AccountMenu({
	collapsed,
	onNavigate,
	onTabOut,
	onSignOut,
}: {
	collapsed: boolean;
	onNavigate: () => void;
	/** Phím Tab vừa đưa focus ra khỏi menu. */
	onTabOut: () => void;
	onSignOut: () => void;
}) {
	const menuRef = useRef<HTMLDivElement>(null);
	const tabPressedRef = useRef(false);
	const [signingOut, setSigningOut] = useState(false);

	const menuItems = () =>
		Array.from(
			menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [],
		);

	// Menu chỉ mount khi vừa mở — đưa focus vào mục đầu cho người dùng bàn phím.
	useEffect(() => {
		menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
	}, []);

	function onKeyDown(event: KeyboardEvent) {
		tabPressedRef.current = event.key === "Tab";
		const items = menuItems();
		const index = items.indexOf(document.activeElement as HTMLElement);
		const nextIndex: Record<string, number> = {
			ArrowDown: (index + 1) % items.length,
			ArrowUp: (index - 1 + items.length) % items.length,
			Home: 0,
			End: items.length - 1,
		};
		const next = nextIndex[event.key];
		if (next === undefined) return;
		event.preventDefault();
		items[next]?.focus();
	}

	// Chỉ xét Tab: bấm chuột vào trigger cũng làm menu mất focus, đóng ở đây thì
	// cú click ngay sau đó lại mở menu ra.
	function onBlur(event: FocusEvent) {
		const leaving = !menuRef.current?.contains(event.relatedTarget);
		if (tabPressedRef.current && leaving) onTabOut();
		tabPressedRef.current = false;
	}

	const itemCls = cn(
		"flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-4 [&_svg]:shrink-0",
		collapsed && "lg:justify-center lg:px-0",
	);
	const labelCls = cn("truncate", collapsed && "lg:sr-only");

	return (
		<div
			ref={menuRef}
			role="menu"
			tabIndex={-1}
			aria-label="Menu tài khoản"
			onKeyDown={onKeyDown}
			onBlur={onBlur}
			className="grid gap-1 rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
		>
			{TEACHER_ACCOUNT_ITEMS.map(({ key, label, icon: Icon, href }) => (
				<Link
					key={key}
					to={href}
					role="menuitem"
					title={collapsed ? label : undefined}
					onClick={onNavigate}
					className={itemCls}
				>
					<Icon aria-hidden="true" />
					<span className={labelCls}>{label}</span>
				</Link>
			))}
			<button
				type="button"
				role="menuitem"
				disabled={signingOut}
				title={collapsed ? "Đăng xuất" : undefined}
				onClick={() => {
					setSigningOut(true);
					onSignOut();
				}}
				className={cn(itemCls, "disabled:opacity-50")}
			>
				<LogOut aria-hidden="true" />
				<span className={labelCls}>
					{signingOut ? "Đang đăng xuất…" : "Đăng xuất"}
				</span>
			</button>
		</div>
	);
}
