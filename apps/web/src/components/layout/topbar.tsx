import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type { TeacherNotificationItem } from "@teacher-os/api/contracts";
import { canManageZoomMeetings } from "@teacher-os/auth/role";
import { ThemeToggle } from "@teacher-os/ui/components/theme-toggle";
import { Bell, Video } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { CommandSearch } from "@/components/command-search/command-search";
import { Button } from "@/components/ui/button";
import { useData } from "@/lib/data-store";
import { isHttpError } from "@/lib/kernel-load-state";
import { gradingQueueQueryKey } from "@/lib/repos/grading";
import { leadsAllQueryKey } from "@/lib/repos/leads";
import { studentPlacementAllQueryKey } from "@/lib/repos/student-placement";
import {
	parseTeacherNotificationTarget,
	useMarkAllTeacherNotificationsRead,
	useMarkTeacherNotificationRead,
	useTeacherNotifications,
} from "@/lib/repos/teacher-notifications";
import { useTeacherUiMode } from "@/lib/use-teacher-ui-mode";
import { NotifPanel } from "./notif-panel";
import { QuickManualZoomModal } from "./quick-manual-zoom-modal";

/** Selector nhận diện modal/dialog đang mở theo đúng convention UserFooter. */
const OPEN_DIALOG_SELECTOR =
	'[role="dialog"][aria-modal="true"], [role="dialog"][data-open], [role="alertdialog"][aria-modal="true"], [role="alertdialog"][data-open]';
const BELL_REFETCH_MIN_AGE_MS = 5_000;

/**
 * Actions bên phải header shell v2: trigger ⌘K mở command palette,
 * chuông thông báo tương tác có auto-poll và ThemeToggle.
 */
export function TopbarActions() {
	const { data } = useData();
	const uiMode = useTeacherUiMode();
	const canManageZoom = canManageZoomMeetings(data?.viewer?.role);
	const [notifOpen, setNotifOpen] = useState(false);
	const [quickZoomOpen, setQuickZoomOpen] = useState(false);
	const bellWrapRef = useRef<HTMLDivElement>(null);
	const triggerRef = useRef<HTMLButtonElement>(null);
	const selectingItemRef = useRef(false);
	const navigate = useNavigate();
	const queryClient = useQueryClient();

	const inboxQuery = useTeacherNotifications();
	const markReadMutation = useMarkTeacherNotificationRead();
	const markAllMutation = useMarkAllTeacherNotificationsRead();

	const items = inboxQuery.data?.items ?? [];
	const unread = inboxQuery.data?.unread ?? 0;

	useEffect(() => {
		if (!notifOpen) return;
		const onDown = (e: MouseEvent) => {
			if (!bellWrapRef.current?.contains(e.target as Node)) {
				setNotifOpen(false);
			}
		};
		const onKeyDown = (event: KeyboardEvent) => {
			if (
				event.key === "Escape" &&
				!event.defaultPrevented &&
				!document.querySelector(OPEN_DIALOG_SELECTOR)
			) {
				event.preventDefault();
				setNotifOpen(false);
				triggerRef.current?.focus();
			}
		};
		document.addEventListener("mousedown", onDown);
		document.addEventListener("keydown", onKeyDown);
		return () => {
			document.removeEventListener("mousedown", onDown);
			document.removeEventListener("keydown", onKeyDown);
		};
	}, [notifOpen]);

	const handleSelectItem = async (item: TeacherNotificationItem) => {
		if (selectingItemRef.current) return;
		selectingItemRef.current = true;
		try {
			if (item.readAt === null) {
				try {
					await markReadMutation.mutateAsync(item.id);
				} catch (err) {
					if (isHttpError(err) && err.status === 401) {
						return;
					}
				}
			}

			setNotifOpen(false);
			const target = parseTeacherNotificationTarget(item.linkPath);
			if (!target) return;

			if (target.to.startsWith("/grading")) {
				void queryClient.invalidateQueries({ queryKey: gradingQueueQueryKey });
				void queryClient.invalidateQueries({
					queryKey: ["kernel"],
					exact: true,
				});
			} else if (target.to.startsWith("/leads")) {
				void queryClient.invalidateQueries({ queryKey: leadsAllQueryKey });
			} else if (target.to.startsWith("/students/")) {
				void queryClient.invalidateQueries({
					queryKey: studentPlacementAllQueryKey,
				});
				void queryClient.invalidateQueries({
					queryKey: ["kernel"],
					exact: true,
				});
			}

			void navigate({
				to: target.to as never,
				...(target.search ? { search: target.search as never } : {}),
			});
		} finally {
			selectingItemRef.current = false;
		}
	};

	const handleToggleNotif = () => {
		const nextOpen = !notifOpen;
		setNotifOpen(nextOpen);
		if (
			nextOpen &&
			!inboxQuery.isFetching &&
			Date.now() - inboxQuery.dataUpdatedAt > BELL_REFETCH_MIN_AGE_MS
		) {
			void inboxQuery.refetch();
		}
	};

	const badgeText = unread > 99 ? "99+" : String(unread);

	return (
		<>
			<CommandSearch data={data} uiMode={uiMode} />
			{canManageZoom && (
				<Button
					type="button"
					variant="outline"
					size="sm"
					data-testid="topbar-quick-zoom-btn"
					aria-label="Tạo Zoom nhanh"
					aria-haspopup="dialog"
					aria-expanded={quickZoomOpen}
					title="Kết thúc phòng Zoom đang chạy & tạo link mới"
					onClick={() => {
						setNotifOpen(false);
						setQuickZoomOpen(true);
					}}
					className="size-8 shrink-0 px-0 sm:w-auto sm:px-2.5"
				>
					<Video aria-hidden="true" className="size-4 shrink-0" />
					<span className="hidden sm:inline">Zoom nhanh</span>
				</Button>
			)}
			<div ref={bellWrapRef} className="relative">
				<Button
					ref={triggerRef}
					variant="ghost"
					size="icon-sm"
					aria-label="Thông báo"
					aria-expanded={notifOpen}
					aria-haspopup="dialog"
					data-testid="teacher-notif-bell"
					onClick={handleToggleNotif}
				>
					<Bell aria-hidden="true" />
					{unread > 0 && (
						<span
							data-testid="notif-badge"
							aria-hidden="true"
							className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 font-mono font-semibold text-[10px] text-destructive-foreground leading-none"
						>
							{badgeText}
						</span>
					)}
				</Button>
				{notifOpen && (
					<NotifPanel
						items={items}
						unread={unread}
						legacyNotifs={data.notifs}
						isLoading={inboxQuery.isLoading}
						isError={inboxQuery.isError}
						isMarkingAll={markAllMutation.isPending}
						onSelectItem={(item) => {
							void handleSelectItem(item);
						}}
						onMarkAllRead={() => {
							markAllMutation.mutate();
						}}
					/>
				)}
			</div>
			<ThemeToggle />
			{canManageZoom && (
				<QuickManualZoomModal
					open={quickZoomOpen}
					onClose={() => setQuickZoomOpen(false)}
				/>
			)}
		</>
	);
}
