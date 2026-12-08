import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import type {
	AdminZoomAccountCreateInput,
	AdminZoomAccountUpdateInput,
	AdminZoomAccountView,
} from "@teacher-os/api/contracts";
import { Button } from "@teacher-os/ui/components/web-kit/button";
import { Card } from "@teacher-os/ui/components/web-kit/card";
import { Info, Plus, Video } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ZoomAccountCard } from "@/components/zoom/zoom-account-card";
import { ZoomAccountFormDialog } from "@/components/zoom/zoom-account-form-dialog";
import { ZoomDeleteDialog } from "@/components/zoom/zoom-delete-dialog";
import { HttpError } from "@/lib/query-client";
import {
	createZoomAccount,
	deleteZoomAccount,
	testZoomAccount,
	updateZoomAccount,
	ZOOM_ACCOUNTS_QUERY_KEY,
	zoomAccountsQueryOptions,
} from "@/lib/repos/zoom-accounts";

export const Route = createFileRoute("/_auth/zoom")({
	component: AdminZoomAccountsRoute,
});

function errorMessageOf(err: unknown, fallback: string): string {
	if (err instanceof HttpError) {
		return err.serverMessage ?? err.message;
	}
	return err instanceof Error ? err.message : fallback;
}

export function AdminZoomAccountsRoute() {
	const queryClient = useQueryClient();
	const query = useQuery(zoomAccountsQueryOptions());

	const [formOpen, setFormOpen] = useState(false);
	const [editing, setEditing] = useState<AdminZoomAccountView | null>(null);
	const [formServerError, setFormServerError] = useState<string | null>(null);
	const [deleting, setDeleting] = useState<AdminZoomAccountView | null>(null);
	const [testingIds, setTestingIds] = useState<Set<string>>(() => new Set());
	const [togglingIds, setTogglingIds] = useState<Set<string>>(() => new Set());

	const saveMutation = useMutation({
		mutationFn: async (
			payload: AdminZoomAccountCreateInput | AdminZoomAccountUpdateInput,
		) => {
			if (editing) {
				return updateZoomAccount(
					editing.id,
					payload as AdminZoomAccountUpdateInput,
				);
			}
			return createZoomAccount(payload as AdminZoomAccountCreateInput);
		},
		onSuccess: async () => {
			toast.success(
				editing ? "Đã cập nhật tài khoản Zoom." : "Đã thêm tài khoản Zoom.",
			);
			setFormOpen(false);
			setEditing(null);
			setFormServerError(null);
			await queryClient.invalidateQueries({
				queryKey: ZOOM_ACCOUNTS_QUERY_KEY,
			});
		},
		onError: (err) => {
			setFormServerError(errorMessageOf(err, "Không lưu được tài khoản Zoom."));
		},
	});

	const testMutation = useMutation({
		mutationFn: (id: string) => testZoomAccount(id),
		onMutate: (id) =>
			setTestingIds((prev) => {
				const next = new Set(prev);
				next.add(id);
				return next;
			}),
		onSettled: (_data, _err, id) =>
			setTestingIds((prev) => {
				if (!prev.has(id)) return prev;
				const next = new Set(prev);
				next.delete(id);
				return next;
			}),
		onSuccess: async (res) => {
			if (res.ok && res.warning) {
				toast.warning(res.warning);
			} else if (res.ok) {
				toast.success(
					res.zoomLicenseType === "licensed"
						? "Kết nối Zoom Pro hợp lệ."
						: "Xác thực OAuth Zoom thành công.",
				);
			} else {
				toast.error(res.error ?? "Kiểm tra kết nối Zoom thất bại.");
			}
			await queryClient.invalidateQueries({
				queryKey: ZOOM_ACCOUNTS_QUERY_KEY,
			});
		},
		onError: (err) => {
			toast.error(errorMessageOf(err, "Không kiểm tra được kết nối Zoom."));
		},
	});

	const toggleMutation = useMutation({
		mutationFn: (input: {
			id: string;
			patch: AdminZoomAccountUpdateInput;
			successMsg: string;
		}) => updateZoomAccount(input.id, input.patch),
		onMutate: (input) =>
			setTogglingIds((prev) => {
				const next = new Set(prev);
				next.add(input.id);
				return next;
			}),
		onSettled: (_data, _err, input) =>
			setTogglingIds((prev) => {
				if (!prev.has(input.id)) return prev;
				const next = new Set(prev);
				next.delete(input.id);
				return next;
			}),
		onSuccess: async (_res, input) => {
			toast.success(input.successMsg);
			await queryClient.invalidateQueries({
				queryKey: ZOOM_ACCOUNTS_QUERY_KEY,
			});
		},
		onError: (err) => {
			toast.error(errorMessageOf(err, "Không cập nhật được trạng thái."));
		},
	});

	const deleteMutation = useMutation({
		mutationFn: (id: string) => deleteZoomAccount(id),
		onSuccess: async () => {
			toast.success("Đã xóa tài khoản Zoom.");
			setDeleting(null);
			await queryClient.invalidateQueries({
				queryKey: ZOOM_ACCOUNTS_QUERY_KEY,
			});
		},
		onError: (err) => {
			toast.error(errorMessageOf(err, "Không xóa được tài khoản Zoom."));
		},
	});

	const data = query.data;
	const accounts = data?.accounts ?? [];
	const nowMs = Date.now();
	const readyCount = accounts.filter(
		(acc) =>
			acc.enabled &&
			(!acc.cooldownUntil || Date.parse(acc.cooldownUntil) <= nowMs),
	).length;

	return (
		<div className="mx-auto flex w-full max-w-5xl flex-col gap-5 p-4 md:p-6">
			<div className="flex flex-wrap items-start justify-between gap-3">
				<div className="min-w-0 flex-1">
					<h1 className="font-semibold text-xl tracking-tight">
						Tài khoản Zoom
					</h1>
					<p className="mt-1 text-muted-foreground text-sm">
						Quản lý pool Zoom Workspace Pro để tự động xoay vòng né trùng giờ,
						chia đều hạn mức và giữ nguyên tài khoản sở hữu cho từng buổi học.
					</p>
				</div>
				<Button
					onClick={() => {
						setEditing(null);
						setFormServerError(null);
						setFormOpen(true);
					}}
					data-testid="zoom-add-button"
				>
					<Plus aria-hidden="true" />
					Thêm tài khoản
				</Button>
			</div>

			{data && (
				<div
					className="flex items-start gap-2.5 rounded-xl border bg-card px-4 py-3 text-sm shadow-xs"
					data-testid="zoom-mode-banner"
				>
					<Info
						aria-hidden="true"
						className="mt-0.5 size-4 shrink-0 text-muted-foreground"
					/>
					<div className="min-w-0 flex-1">
						{data.mode === "pool" && (
							<>
								<span className="font-medium">
									Đang chạy chế độ Pool DB: {readyCount}/{accounts.length} tài
									khoản sẵn sàng.
								</span>{" "}
								<span className="text-muted-foreground">
									Biến GitHub Environment cũ không còn dùng để tạo phòng mới
									(chỉ dùng cho buổi học cũ trước khi chuyển sang pool).
								</span>
							</>
						)}
						{data.mode === "env_fallback" && (
							<>
								<span className="font-medium">
									Đang dùng cấu hình dự phòng từ môi trường (Env fallback).
								</span>{" "}
								<span className="text-muted-foreground">
									Thêm ít nhất 1 tài khoản Zoom Pro tại đây để chuyển sang xoay
									vòng tức thì mà không cần sửa GitHub Secrets hay deploy lại.
								</span>
							</>
						)}
						{data.mode === "unconfigured" && (
							<>
								<span className="font-medium">
									Chưa cấu hình tài khoản Zoom nào.
								</span>{" "}
								<span className="text-muted-foreground">
									Hãy thêm tài khoản Zoom Workspace Pro đầu tiên để kích hoạt
									tạo phòng và đồng bộ recording tự động.
								</span>
							</>
						)}
					</div>
				</div>
			)}

			{query.isLoading && (
				<Card className="p-6 text-muted-foreground text-sm">
					Đang tải danh sách tài khoản Zoom…
				</Card>
			)}

			{query.isError && (
				<Card className="flex flex-wrap items-center justify-between gap-3 border-destructive/30 bg-destructive/5 p-5 text-sm">
					<span className="text-destructive">
						{errorMessageOf(
							query.error,
							"Không tải được danh sách tài khoản Zoom.",
						)}
					</span>
					<Button
						variant="outline"
						size="sm"
						onClick={() => void query.refetch()}
					>
						Thử lại
					</Button>
				</Card>
			)}

			{!query.isLoading && !query.isError && accounts.length === 0 && (
				<Card className="flex flex-col items-center gap-3 p-8 text-center">
					<span className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
						<Video aria-hidden="true" className="size-5" />
					</span>
					<div className="max-w-md">
						<p className="font-medium text-sm">
							Chưa có tài khoản Zoom nào trong pool
						</p>
						<p className="mt-1 text-muted-foreground text-xs">
							Thêm các tài khoản Server-to-Server OAuth Zoom Pro để hệ thống tự
							động phân bổ phòng theo khung giờ và failover khi chạm giới hạn.
						</p>
					</div>
					<Button
						size="sm"
						onClick={() => {
							setEditing(null);
							setFormServerError(null);
							setFormOpen(true);
						}}
					>
						<Plus aria-hidden="true" />
						Thêm tài khoản Zoom đầu tiên
					</Button>
				</Card>
			)}

			{accounts.length > 0 && (
				<div className="flex flex-col gap-4">
					{accounts.map((acc) => (
						<ZoomAccountCard
							key={acc.id}
							account={acc}
							nowMs={nowMs}
							testing={testingIds.has(acc.id)}
							toggling={togglingIds.has(acc.id)}
							onTest={() => testMutation.mutate(acc.id)}
							onToggleEnabled={() =>
								toggleMutation.mutate({
									id: acc.id,
									patch: { enabled: !acc.enabled },
									successMsg: acc.enabled
										? `Đã tạm tắt "${acc.label}".`
										: `Đã bật lại "${acc.label}".`,
								})
							}
							onClearCooldown={() =>
								toggleMutation.mutate({
									id: acc.id,
									patch: { clearCooldown: true },
									successMsg: `Đã xóa trạng thái cooldown cho "${acc.label}".`,
								})
							}
							onEdit={() => {
								setEditing(acc);
								setFormServerError(null);
								setFormOpen(true);
							}}
							onDelete={() => setDeleting(acc)}
						/>
					))}
				</div>
			)}

			<ZoomAccountFormDialog
				open={formOpen}
				editing={editing}
				busy={saveMutation.isPending}
				serverError={formServerError}
				onClose={() => {
					setFormOpen(false);
					setEditing(null);
					setFormServerError(null);
				}}
				onSubmit={async (payload) => {
					try {
						await saveMutation.mutateAsync(payload);
					} catch {
						// Lỗi đã được xử lý và hiển thị qua saveMutation.onError
					}
				}}
			/>

			<ZoomDeleteDialog
				account={deleting}
				busy={deleteMutation.isPending}
				onCancel={() => setDeleting(null)}
				onConfirm={() => {
					if (deleting) deleteMutation.mutate(deleting.id);
				}}
			/>
		</div>
	);
}
