import { cn } from "@teacher-os/ui/lib/utils";
import { ChevronsUpDown } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useShellLink } from "./nav-group";

export type ShellUser = {
	name: string;
	email?: string;
	initials: string;
	/** Avatar node — app tự render (web dùng Avatar có ảnh + testid e2e). */
	avatar?: ReactNode;
	/** Có href → cả footer là link hồ sơ (web: /profile); không có → button. */
	href?: string;
	/** Bấm footer chế độ button khi không có `menu`. */
	onClick?: () => void;
	/**
	 * Nội dung menu popover mở khi bấm footer (student: Đăng xuất). Dạng hàm nhận
	 * `close` cho menu có link điều hướng — chuyển trang không tự đóng popover.
	 * `dismiss` cũng đóng nhưng để yên focus, cho lúc focus đã chủ động rời menu.
	 */
	menu?:
		| ReactNode
		| ((ctx: { close: () => void; dismiss: () => void }) => ReactNode);
	/** Node hiển thị cạnh tên (web: badge plan). */
	badge?: ReactNode;
	/** Node cuối hàng footer (web: nút đăng xuất). */
	trailing?: ReactNode;
	/** data-testid dòng email (web e2e: sidebar-user-email). */
	emailTestId?: string;
	/** Accessible name + title của control (web: "Hồ sơ cá nhân"). */
	label?: string;
	/** Title hover riêng (web: "Tên (email)"). */
	title?: string;
};

/** Avatar mặc định: nền muted, chữ cái đầu. */
function InitialsAvatar({ initials }: { initials: string }) {
	return (
		<span className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted font-medium text-xs">
			{initials}
		</span>
	);
}

/**
 * Dòng user cuối sidebar (design Shell): một hàng `avatar | tên + email |
 * trailing` (flex); web render thành link hồ sơ + nút đăng xuất trailing,
 * student bấm mở menu tài khoản (Đăng xuất). `trailing` nên có `shrink-0`
 * để giữ hàng khi tên/email dài. Ở rail thu gọn (desktop) xếp
 * dọc: avatar rồi trailing — email giữ sr-only để SR/e2e vẫn đọc được.
 */
/** Selector nhận diện dialog/modal đang mở (gồm cả Base UI DialogPopup dùng data-open). */
const OPEN_DIALOG_SELECTOR =
	'[role="dialog"][aria-modal="true"], [role="dialog"][data-open], [role="alertdialog"][aria-modal="true"], [role="alertdialog"][data-open]';

export function UserFooter({
	user,
	collapsed = false,
}: {
	user: ShellUser;
	collapsed?: boolean;
}) {
	const [open, setOpen] = useState(false);
	const wrapRef = useRef<HTMLDivElement>(null);
	const triggerRef = useRef<HTMLButtonElement>(null);
	const hasMenu = Boolean(user.menu);

	useEffect(() => {
		if (!open) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (
				event.key === "Escape" &&
				!event.defaultPrevented &&
				!document.querySelector(OPEN_DIALOG_SELECTOR)
			) {
				event.preventDefault();
				setOpen(false);
				triggerRef.current?.focus();
			}
		};
		const onPointerDown = (event: PointerEvent) => {
			if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
		};
		document.addEventListener("keydown", onKeyDown);
		document.addEventListener("pointerdown", onPointerDown);
		return () => {
			document.removeEventListener("keydown", onKeyDown);
			document.removeEventListener("pointerdown", onPointerDown);
		};
	}, [open]);

	const dismissMenu = () => setOpen(false);
	const closeMenu = () => {
		dismissMenu();
		triggerRef.current?.focus();
	};

	const Link = useShellLink();
	const rowClass =
		"flex min-w-0 flex-1 items-center gap-2 rounded-md p-2 text-left text-sm transition-colors hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none";

	const control =
		user.href !== undefined ? (
			<Link
				href={user.href}
				aria-label={user.label}
				title={user.title ?? user.label}
				onClick={user.onClick ? () => user.onClick?.() : undefined}
				className={cn(rowClass, collapsed && "lg:w-full")}
			>
				{user.avatar ?? <InitialsAvatar initials={user.initials} />}
				<TextBlock user={user} collapsed={collapsed} />
			</Link>
		) : (
			<button
				ref={triggerRef}
				type="button"
				onClick={() => {
					if (hasMenu) {
						setOpen((prev) => !prev);
						return;
					}
					user.onClick?.();
				}}
				aria-label={user.label}
				aria-expanded={hasMenu ? open : undefined}
				aria-haspopup={hasMenu ? "menu" : undefined}
				title={user.title ?? user.label}
				className={cn(rowClass, collapsed && "lg:w-full")}
			>
				{user.avatar ?? <InitialsAvatar initials={user.initials} />}
				<TextBlock user={user} collapsed={collapsed} withChevron={hasMenu} />
			</button>
		);

	return (
		<div
			ref={wrapRef}
			className={cn(
				"relative flex items-center gap-1",
				collapsed && "lg:flex-col",
			)}
		>
			{control}
			{user.trailing}
			{open && user.menu && (
				<div
					className={cn(
						"absolute right-2 bottom-full left-2 z-20 mb-1",
						// Rail 64px: sidebar cắt phần tràn nên menu phải nằm gọn trong
						// bề ngang còn lại.
						collapsed && "lg:right-0 lg:left-0",
					)}
				>
					{typeof user.menu === "function"
						? user.menu({ close: closeMenu, dismiss: dismissMenu })
						: user.menu}
				</div>
			)}
		</div>
	);
}

function TextBlock({
	user,
	collapsed,
	withChevron = false,
}: {
	user: ShellUser;
	collapsed: boolean;
	withChevron?: boolean;
}) {
	return (
		<>
			<span className="grid min-w-0 flex-1 grid-cols-1 leading-tight">
				<span
					className={cn(
						"flex min-w-0 items-center font-medium",
						collapsed && "lg:hidden",
					)}
				>
					<span className="min-w-0 truncate" title={user.name}>
						{user.name}
					</span>
					{user.badge}
				</span>
				{/* Email giữ sr-only khi thu gọn (phase-02 M1): testid + accessible
					email phải tồn tại cả trong rail 64px. */}
				{user.email && (
					<span
						data-testid={user.emailTestId ?? undefined}
						title={user.email}
						className={cn(
							"truncate text-muted-foreground text-xs",
							collapsed && "lg:sr-only",
						)}
					>
						{user.email}
					</span>
				)}
			</span>
			{withChevron && (
				<ChevronsUpDown
					aria-hidden="true"
					className={cn(
						"size-4 shrink-0 text-muted-foreground",
						collapsed && "lg:hidden",
					)}
				/>
			)}
		</>
	);
}
