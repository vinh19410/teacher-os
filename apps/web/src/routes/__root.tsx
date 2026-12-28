import {
	createRootRouteWithContext,
	HeadContent,
	Outlet,
} from "@tanstack/react-router";
import { Toaster } from "@teacher-os/ui/components/sonner";
import { NotFoundPage } from "@/components/not-found";
import { PORTAL } from "@/lib/portal";

import "../index.css";

export type RouterAppContext = Record<string, never>;

export const Route = createRootRouteWithContext<RouterAppContext>()({
	component: RootComponent,
	notFoundComponent: NotFoundPage,
	head: () => ({
		meta: [
			// Router ghi lại tiêu đề này sau mỗi lần chuyển trang, nên khu chủ trung
			// tâm không khai báo: tiêu đề ở đó lấy từ `index.html` rồi `AppShell` thêm
			// tên trung tâm.
			...(PORTAL === "center"
				? []
				: [{ title: "Cô Mỹ Dạy Tiếng Anh · Quản lý lớp gia sư 1:1" }]),
			{
				name: "description",
				content:
					"Cô Mỹ Dạy Tiếng Anh — quản lý lớp gia sư 1:1: học viên, lịch dạy, học phí, bài tập.",
			},
		],
		links: [
			{
				rel: "icon",
				href: "/favicon.ico",
			},
		],
	}),
});

function RootComponent() {
	return (
		<>
			<HeadContent />
			<div className="min-h-svh">
				<Outlet />
			</div>
			<Toaster />
		</>
	);
}
