import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import {
	type AdminMaintenanceResponse,
	formatMaintenanceTime,
	fromVietnamDateTimeInput,
	type MaintenanceWindow,
	toVietnamDateTimeInput,
} from "@teacher-os/api/maintenance-contracts";
import { Button } from "@teacher-os/ui/components/web-kit/button";
import { Card } from "@teacher-os/ui/components/web-kit/card";
import {
	dateInputCls,
	Field,
	inputCls,
} from "@teacher-os/ui/components/web-kit/field";
import { cn } from "@teacher-os/ui/lib/utils";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { HttpError } from "@/lib/query-client";
import {
	disableMaintenance,
	enableMaintenance,
	MAINTENANCE_QUERY_KEY,
	maintenanceQueryOptions,
	updateMaintenanceHours,
} from "@/lib/repos/maintenance";

export const Route = createFileRoute("/_auth/maintenance")({
	component: AdminMaintenanceRoute,
});

const HOUR_MS = 60 * 60 * 1000;

function errorMessageOf(err: unknown, fallback: string): string {
	if (err instanceof HttpError) return err.serverMessage ?? err.message;
	return err instanceof Error ? err.message : fallback;
}

export function AdminMaintenanceRoute() {
	const queryClient = useQueryClient();
	const query = useQuery(maintenanceQueryOptions());
	const maintenance = query.data?.maintenance;

	const store = async (response: AdminMaintenanceResponse) => {
		// Lượt đọc bắt đầu trước khi đổi mà về sau sẽ ghi đè trạng thái cũ lên.
		await queryClient.cancelQueries({ queryKey: MAINTENANCE_QUERY_KEY });
		queryClient.setQueryData(MAINTENANCE_QUERY_KEY, response);
	};
	const onError = (err: unknown) => {
		toast.error(errorMessageOf(err, "Chưa lưu được. Vui lòng thử lại."));
		// Thường là trạng thái vừa bị đổi ở nơi khác.
		void queryClient.invalidateQueries({ queryKey: MAINTENANCE_QUERY_KEY });
	};
	const enableMutation = useMutation({
		mutationFn: enableMaintenance,
		onSuccess: async (response) => {
			await store(response);
			toast.success("Đã bật bảo trì.");
		},
		onError,
	});
	const hoursMutation = useMutation({
		mutationFn: updateMaintenanceHours,
		onSuccess: async (response) => {
			await store(response);
			toast.success("Đã lưu giờ mới.");
		},
		onError,
	});
	const disableMutation = useMutation({
		mutationFn: disableMaintenance,
		onSuccess: async (response) => {
			await store(response);
			toast.success("Đã tắt bảo trì. Hệ thống đang mở lại.");
		},
		onError,
	});
	const busy =
		enableMutation.isPending ||
		hoursMutation.isPending ||
		disableMutation.isPending;

	return (
		<div className="mx-auto flex w-full max-w-3xl flex-col gap-5 p-4 md:p-6">
			<div>
				<h1 className="font-semibold text-xl tracking-tight">Bảo trì</h1>
				<p className="mt-1 text-muted-foreground text-sm">
					Khi bật, giáo viên, chủ trung tâm và học viên thấy trang thông báo bảo
					trì thay cho hệ thống. Trang đăng nhập và khu quản trị này vẫn mở.
				</p>
			</div>

			{query.isLoading && (
				<Card className="p-6 text-muted-foreground text-sm">
					Đang tải trạng thái…
				</Card>
			)}

			{query.isError && (
				<Card className="flex flex-wrap items-center justify-between gap-3 border-destructive/30 bg-destructive/5 p-5 text-sm">
					<span className="text-destructive">
						{errorMessageOf(query.error, "Không tải được trạng thái bảo trì.")}
					</span>
					<span className="flex flex-wrap gap-2">
						<Button
							variant="outline"
							size="sm"
							onClick={() => void query.refetch()}
						>
							Thử lại
						</Button>
						{/* Nút dùng khi có sự cố, nên không phụ thuộc việc tải trạng thái. */}
						{!maintenance && (
							<Button
								variant="outline"
								size="sm"
								disabled={busy}
								onClick={() => disableMutation.mutate()}
							>
								Tắt bảo trì
							</Button>
						)}
					</span>
				</Card>
			)}

			{maintenance && (
				<>
					<Card
						className="flex flex-wrap items-center justify-between gap-4 p-5"
						data-testid="maintenance-state"
					>
						<div className="min-w-0 flex-1 basis-60" role="status">
							<p className="flex items-center gap-2 font-medium">
								<span
									aria-hidden="true"
									className={cn(
										"size-2 shrink-0 rounded-full",
										maintenance.enabled ? "bg-warn" : "bg-success",
									)}
								/>
								{maintenance.enabled
									? "Đang bảo trì"
									: "Hệ thống đang mở bình thường"}
							</p>
							{maintenance.enabled &&
								maintenance.startsAt &&
								maintenance.endsAt && (
									<p className="mt-1 text-muted-foreground text-sm tabular-nums">
										Từ {formatMaintenanceTime(maintenance.startsAt)} đến{" "}
										{formatMaintenanceTime(maintenance.endsAt)}
									</p>
								)}
						</div>
						{maintenance.enabled && (
							<Button
								disabled={busy}
								onClick={() => disableMutation.mutate()}
								data-testid="maintenance-disable"
							>
								{disableMutation.isPending ? "Đang tắt…" : "Tắt bảo trì"}
							</Button>
						)}
					</Card>

					<HoursForm
						// Trạng thái hay giờ đổi ở nơi khác thì ô nhập theo giá trị mới.
						key={`${maintenance.enabled}|${maintenance.startsAt}|${maintenance.endsAt}`}
						enabled={maintenance.enabled}
						startsAt={maintenance.startsAt}
						endsAt={maintenance.endsAt}
						busy={busy}
						onEnable={(hours) => enableMutation.mutate(hours)}
						onSaveHours={(hours) => hoursMutation.mutate(hours)}
					/>
				</>
			)}
		</div>
	);
}

function HoursForm({
	enabled,
	startsAt,
	endsAt,
	busy,
	onEnable,
	onSaveHours,
}: {
	enabled: boolean;
	startsAt: string | null;
	endsAt: string | null;
	busy: boolean;
	onEnable: (hours: MaintenanceWindow) => void;
	onSaveHours: (hours: MaintenanceWindow) => void;
}) {
	// Giờ của lần bảo trì đã tắt là chuyện cũ; lần bật mới bắt đầu từ bây giờ.
	const [from, setFrom] = useState(() =>
		toVietnamDateTimeInput(
			enabled && startsAt ? new Date(startsAt) : new Date(),
		),
	);
	const [to, setTo] = useState(() =>
		toVietnamDateTimeInput(
			enabled && endsAt ? new Date(endsAt) : new Date(Date.now() + HOUR_MS),
		),
	);
	const [submitted, setSubmitted] = useState(false);
	const [confirming, setConfirming] = useState<MaintenanceWindow | null>(null);

	const start = fromVietnamDateTimeInput(from);
	const end = fromVietnamDateTimeInput(to);
	const fromError = start ? undefined : "Nhập giờ bắt đầu.";
	const toError = !end
		? "Nhập giờ dự kiến xong."
		: start && Date.parse(end) <= Date.parse(start)
			? "Giờ dự kiến xong phải sau giờ bắt đầu."
			: undefined;

	return (
		<Card className="p-5">
			<form
				noValidate
				className="grid gap-4"
				onSubmit={(event) => {
					event.preventDefault();
					setSubmitted(true);
					if (!start || !end || fromError || toError) return;
					const hours = { startsAt: start, endsAt: end };
					if (enabled) onSaveHours(hours);
					else setConfirming(hours);
				}}
			>
				<div>
					<h2 className="font-semibold text-base">Giờ báo cho người dùng</h2>
					<p className="mt-1 text-muted-foreground text-sm">
						Theo giờ Việt Nam. Giờ này chỉ để hiển thị: hệ thống đóng ngay khi
						bạn bật và chỉ mở lại khi bạn tắt.
					</p>
				</div>
				<div className="grid gap-4 lg:grid-cols-2">
					<Field
						label="Bắt đầu"
						required
						error={submitted ? fromError : undefined}
					>
						<input
							type="datetime-local"
							className={cn(inputCls, dateInputCls)}
							value={from}
							onChange={(event) => setFrom(event.target.value)}
						/>
					</Field>
					<Field
						label="Dự kiến xong"
						required
						error={submitted ? toError : undefined}
					>
						<input
							type="datetime-local"
							className={cn(inputCls, dateInputCls)}
							value={to}
							onChange={(event) => setTo(event.target.value)}
						/>
					</Field>
				</div>
				<div className="flex justify-end">
					<Button
						type="submit"
						variant={enabled ? "outline" : "default"}
						disabled={busy}
					>
						{enabled ? "Lưu giờ" : "Bật bảo trì"}
					</Button>
				</div>
			</form>
			{confirming && (
				<EnableDialog
					hours={confirming}
					onCancel={() => setConfirming(null)}
					onConfirm={() => {
						setConfirming(null);
						onEnable(confirming);
					}}
				/>
			)}
		</Card>
	);
}

function EnableDialog({
	hours,
	onCancel,
	onConfirm,
}: {
	hours: MaintenanceWindow;
	onCancel: () => void;
	onConfirm: () => void;
}) {
	const dialogRef = useRef<HTMLDialogElement>(null);

	useEffect(() => {
		const dialog = dialogRef.current;
		if (typeof dialog?.showModal === "function") dialog.showModal();
		else dialog?.setAttribute("open", "");
	}, []);

	return (
		<dialog
			ref={dialogRef}
			aria-labelledby="maintenance-confirm-title"
			aria-describedby="maintenance-confirm-desc"
			onClose={onCancel}
			className="m-auto w-[calc(100%-2rem)] max-w-md rounded-xl border bg-card p-5 text-card-foreground shadow-lg backdrop:bg-black/50"
		>
			<h2 id="maintenance-confirm-title" className="font-semibold text-base">
				Bật bảo trì ngay bây giờ?
			</h2>
			<div
				id="maintenance-confirm-desc"
				className="mt-2 grid gap-2 text-muted-foreground text-sm"
			>
				<p>
					Mọi giáo viên, chủ trung tâm và học viên sẽ bị ngắt ngay, kể cả người
					đang làm bài. Hệ thống chỉ mở lại khi bạn tắt.
				</p>
				<p>
					Họ sẽ thấy: từ {formatMaintenanceTime(hours.startsAt)} đến{" "}
					{formatMaintenanceTime(hours.endsAt)}.
				</p>
			</div>
			<div className="mt-5 flex justify-end gap-2">
				<Button variant="outline" onClick={onCancel}>
					Hủy
				</Button>
				<Button
					variant="destructive"
					onClick={onConfirm}
					data-testid="maintenance-enable-confirm"
				>
					Bật bảo trì
				</Button>
			</div>
		</dialog>
	);
}
