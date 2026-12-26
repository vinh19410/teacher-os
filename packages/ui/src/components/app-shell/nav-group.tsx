import { cn } from "@teacher-os/ui/lib/utils";
import type { LucideIcon } from "lucide-react";
import { ChevronDown } from "lucide-react";
import {
	type ComponentType,
	createContext,
	type MouseEvent,
	type ReactNode,
	useContext,
	useId,
	useState,
} from "react";

/** Một mục con của nav item cha (vd. Luyện tập theo skill — phase 10). */
export type NavChild = { key: string; label: string; href: string };

/**
 * Một mục điều hướng của shell. `href` được render bởi `ShellLinkComponent`
 * của app (web/student bọc TanStack `<Link>`); item có `children` là nút
 * mở/đóng nhóm con chứ không tự điều hướng.
 */
export type NavItem = {
	key: string;
	label: string;
	icon: LucideIcon;
	href: string;
	/** false = ẩn item khi route chưa tồn tại (flag theo phase). Mặc định hiện. */
	enabled?: boolean;
	/** Badge trạng thái nhỏ ở bên phải nhãn (vd. "Chưa làm"). */
	badge?: ReactNode;
	children?: NavChild[];
};

/** Một nhóm nav có nhãn (vd. "Giảng dạy", "Học tập"). */
export type NavGroup = {
	group: string;
	items: NavItem[];
	/**
	 * true = nhãn nhóm thành nút đóng/mở, mặc định đóng và tự mở khi mục đang
	 * active nằm trong nhóm. Không truyền → nhóm luôn hiện đủ mục.
	 */
	collapsible?: boolean;
	/** Icon của nút đóng/mở — thứ duy nhất còn thấy ở rail thu gọn. */
	icon?: LucideIcon;
};

/** Props link nhận từ shell — app-side component chịu trách nhiệm render <a>. */
export type ShellLinkProps = {
	href: string;
	className?: string;
	"aria-current"?: "page" | undefined;
	"aria-label"?: string;
	"data-testid"?: string;
	title?: string;
	onClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
	children: ReactNode;
};

export type ShellLinkComponent = ComponentType<ShellLinkProps>;

/** Link dự phòng khi app không truyền `linkComponent` — <a> thuần. */
function DefaultShellLink({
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

const ShellLinkContext = createContext<ShellLinkComponent>(DefaultShellLink);

/** Lấy link component của shell (mặc định <a> thuần khi ngoài ShellLinkProvider). */
export function useShellLink(): ShellLinkComponent {
	return useContext(ShellLinkContext);
}

/** Cung cấp link component cho toàn bộ nav (web/student bọc router link). */
export function ShellLinkProvider({
	linkComponent: Link,
	children,
}: {
	linkComponent: ShellLinkComponent;
	children: ReactNode;
}) {
	return (
		<ShellLinkContext.Provider value={Link}>
			{children}
		</ShellLinkContext.Provider>
	);
}

const itemCls = (active: boolean, collapsed = false) =>
	cn(
		"flex h-8 w-full items-center gap-2 rounded-md px-2 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-4",
		active
			? "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
			: "hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
		// Rail thu gọn: chỉ còn icon, căn giữa trong 64px track.
		collapsed && "lg:justify-center lg:px-0",
	);

/** Đang ở đúng mục này hoặc ở trang con của nó. */
const isInSection = (activeKey: string, key: string) =>
	activeKey === key || activeKey.startsWith(`${key}/`);

function NavEntry({
	item,
	activeKey,
	onSelect,
	collapsed,
}: {
	item: NavItem;
	activeKey: string;
	onSelect?: (key: string) => void;
	collapsed: boolean;
}) {
	const Link = useContext(ShellLinkContext);
	const { key, label, icon: Icon, href, badge, children } = item;
	// Đang trong mục này (kể cả đang ở trang con) → highlight cha + mở nhóm.
	const inSection = isInSection(activeKey, key);
	const [open, setOpen] = useState(inSection);
	const labelCls = collapsed ? "lg:sr-only" : undefined;

	if (!children) {
		return (
			<li>
				<Link
					href={href}
					className={itemCls(inSection, collapsed)}
					aria-current={inSection ? "page" : undefined}
					onClick={() => onSelect?.(key)}
				>
					<Icon aria-hidden="true" />
					<span className={cn("truncate", labelCls)}>{label}</span>
					{badge && !collapsed ? (
						<span className="ml-auto shrink-0">{badge}</span>
					) : null}
				</Link>
			</li>
		);
	}

	const expanded = open || inSection;
	const firstChild = children[0];
	return (
		<li>
			<button
				type="button"
				onClick={() => {
					// Lần đầu chạm vào nhóm cha: mở nhóm và chọn mục con đầu tiên.
					if (!inSection) {
						if (firstChild) onSelect?.(firstChild.key);
						setOpen(true);
					} else {
						setOpen(!expanded);
					}
				}}
				aria-expanded={expanded}
				className={itemCls(false, collapsed)}
			>
				<Icon aria-hidden="true" />
				<span className={cn("truncate", labelCls)}>{label}</span>
				<ChevronDown
					aria-hidden="true"
					className={cn(
						"ml-auto transition-transform",
						!expanded && "-rotate-90",
						collapsed && "lg:hidden",
					)}
				/>
			</button>
			{expanded && (
				<ul className="mx-3.5 mt-1 flex flex-col gap-1 border-sidebar-border border-l px-2.5 py-0.5">
					{children.map((child) => (
						<li key={child.key}>
							<Link
								href={child.href}
								className={cn(
									"flex h-7 w-full items-center rounded-md px-2 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
									activeKey === child.key
										? "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
										: "text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
									collapsed && "lg:hidden",
								)}
								aria-current={activeKey === child.key ? "page" : undefined}
								onClick={() => onSelect?.(child.key)}
							>
								<span className="truncate">{child.label}</span>
							</Link>
						</li>
					))}
				</ul>
			)}
		</li>
	);
}

function NavItemList({
	id,
	items,
	activeKey,
	onSelect,
	collapsed,
}: {
	id?: string;
	items: NavItem[];
	activeKey: string;
	onSelect?: (key: string) => void;
	collapsed: boolean;
}) {
	return (
		<ul id={id} className="grid gap-1">
			{items
				.filter((item) => item.enabled !== false)
				.map((item) => (
					<NavEntry
						key={item.key}
						item={item}
						activeKey={activeKey}
						onSelect={onSelect}
						collapsed={collapsed}
					/>
				))}
		</ul>
	);
}

function CollapsibleNavGroup({
	navGroup,
	activeKey,
	onSelect,
	collapsed,
}: {
	navGroup: NavGroup;
	activeKey: string;
	onSelect?: (key: string) => void;
	collapsed: boolean;
}) {
	const { group, items, icon: Icon } = navGroup;
	const listId = useId();
	const containsActive = items.some(
		(item) => item.enabled !== false && isInSection(activeKey, item.key),
	);
	const [open, setOpen] = useState(containsActive);
	// Chỉ tự mở lúc chuyển mục, nên người dùng vẫn đóng được nhóm đang chứa
	// mục active mà không bị mở lại ở lần render sau.
	const [seenKey, setSeenKey] = useState(activeKey);
	if (seenKey !== activeKey) {
		setSeenKey(activeKey);
		if (containsActive) setOpen(true);
	}

	return (
		<div className="py-2">
			<button
				type="button"
				aria-expanded={open}
				aria-controls={open ? listId : undefined}
				title={collapsed ? group : undefined}
				onClick={() => setOpen(!open)}
				className={cn(itemCls(false, collapsed), open && "mb-1")}
			>
				{Icon && <Icon aria-hidden="true" />}
				<span className={cn("truncate", collapsed && "lg:sr-only")}>
					{group}
				</span>
				<ChevronDown
					aria-hidden="true"
					className={cn(
						"ml-auto transition-transform motion-reduce:transition-none",
						!open && "-rotate-90",
						// Có icon thì rail chỉ giữ icon; không có thì chevron là dấu
						// hiệu duy nhất của nút nên phải ở lại.
						collapsed && (Icon ? "lg:hidden" : "lg:ml-0"),
					)}
				/>
			</button>
			{open && (
				<NavItemList
					id={listId}
					items={items}
					activeKey={activeKey}
					onSelect={onSelect}
					collapsed={collapsed}
				/>
			)}
		</div>
	);
}

/** Danh sách nhóm nav có nhãn — phần thân sidebar dùng chung web + student. */
export function NavGroups({
	groups,
	activeKey,
	onSelect,
	collapsed = false,
	className,
}: {
	groups: NavGroup[];
	activeKey: string;
	onSelect?: (key: string) => void;
	collapsed?: boolean;
	className?: string;
}) {
	return (
		<div className={className}>
			{groups.map((navGroup) =>
				navGroup.collapsible ? (
					<CollapsibleNavGroup
						key={navGroup.group}
						navGroup={navGroup}
						activeKey={activeKey}
						onSelect={onSelect}
						collapsed={collapsed}
					/>
				) : (
					<div key={navGroup.group} className="py-2">
						<div
							className={cn(
								"flex h-8 items-center px-2 font-medium text-sidebar-foreground/70 text-xs",
								collapsed && "lg:hidden",
							)}
						>
							{navGroup.group}
						</div>
						<NavItemList
							items={navGroup.items}
							activeKey={activeKey}
							onSelect={onSelect}
							collapsed={collapsed}
						/>
					</div>
				),
			)}
		</div>
	);
}
