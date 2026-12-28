import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
	type AdminCenterRow,
	CENTER_ERROR_MESSAGES,
	STAFF_INVITATION_ERROR_MESSAGES,
	type StaffInvitationRole,
} from "@teacher-os/api/center-contracts";
import { Button } from "@teacher-os/ui/components/web-kit/button";
import { Card } from "@teacher-os/ui/components/web-kit/card";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { HttpError } from "@/lib/query-client";
import { CENTERS_QUERY_KEY } from "@/lib/repos/centers";

export const STAFF_ROLE_LABELS: Record<StaffInvitationRole, string> = {
	owner: "Chủ trung tâm",
	class_teacher: "Giáo viên đứng lớp",
};

const OTHER_ROLE_LABELS: Record<string, string> = {
	teacher: "Giáo viên",
	admin: "Quản lý",
	ta: "Trợ giảng",
};

export function memberRoleLabel(role: string): string {
	return { ...OTHER_ROLE_LABELS, ...STAFF_ROLE_LABELS }[role] ?? role;
}

const ERROR_MESSAGES: Record<string, string> = {
	...CENTER_ERROR_MESSAGES,
	...STAFF_INVITATION_ERROR_MESSAGES,
};

/** Câu báo lỗi theo mã của máy chủ; lỗi không có mã thì dùng `fallback`. */
export function centerErrorMessage(error: unknown, fallback: string): string {
	if (!(error instanceof HttpError)) return fallback;
	const message =
		(error.code && ERROR_MESSAGES[error.code]) ||
		(error.status === 400 && error.serverMessage) ||
		fallback;
	return error.retryAfterSeconds
		? `${message} Thử lại sau ${error.retryAfterSeconds} giây.`
		: message;
}

/**
 * Lượt ghi của khu Trung tâm. Luôn đọc lại dữ liệu, kể cả khi bị từ chối: 404
 * hay 409 thường có nghĩa là màn hình đang hiện trạng thái cũ.
 *
 * Mất mạng thì báo lỗi ngay. Mặc định của thư viện là chờ có mạng rồi tự gửi, trong khi
 * người bấm có thể đã đổi ý về việc mời, ngưng hay khôi phục một người.
 */
export function useCenterMutation<TInput, TResult>(
	mutationFn: (input: TInput) => Promise<TResult>,
) {
	const queryClient = useQueryClient();
	return useMutation({
		networkMode: "always",
		mutationFn,
		onSettled: () =>
			queryClient.invalidateQueries({ queryKey: CENTERS_QUERY_KEY }),
	});
}

type Tone = "ok" | "warn" | "danger" | "muted";

const TONE_CLASSES: Record<Tone, { chip: string; dot: string }> = {
	ok: {
		chip: "border-success/40 bg-success-soft text-foreground",
		dot: "bg-success",
	},
	warn: {
		chip: "border-warn/50 bg-warn-soft text-foreground",
		dot: "bg-warn",
	},
	danger: {
		chip: "border-destructive/40 bg-destructive-soft text-foreground",
		dot: "bg-destructive",
	},
	muted: {
		chip: "border-border bg-muted text-muted-foreground",
		dot: "bg-muted-foreground",
	},
};

export function StatusChip({
	tone,
	children,
}: {
	tone: Tone;
	children: ReactNode;
}) {
	return (
		<span
			className={cn(
				"inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 font-medium text-xs",
				TONE_CLASSES[tone].chip,
			)}
		>
			<span
				aria-hidden="true"
				className={cn("size-1.5 rounded-full", TONE_CLASSES[tone].dot)}
			/>
			{children}
		</span>
	);
}

export function CenterChips({ center }: { center: AdminCenterRow }) {
	return (
		<>
			{center.status === "active" ? (
				<StatusChip tone="ok">Đang hoạt động</StatusChip>
			) : (
				<StatusChip tone="muted">Tạm dừng</StatusChip>
			)}
			{center.isDefaultIntake && (
				<StatusChip tone="warn">Nơi nhận mặc định</StatusChip>
			)}
			{center.portalEnabled && (
				<StatusChip tone="muted">Chủ dùng /admin</StatusChip>
			)}
		</>
	);
}

export function CenterCounts({ center }: { center: AdminCenterRow }) {
	const counts = [
		["Chủ trung tâm", center.ownerCount],
		["Giáo viên đứng lớp", center.classTeacherCount],
		["Lớp", center.classCount],
		["Học viên", center.studentCount],
		["Lời mời chưa nhận", center.pendingInvitationCount],
	] as const;
	return (
		<dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 lg:grid-cols-5">
			{counts.map(([label, value]) => (
				<div key={label} className="flex min-w-0 flex-col-reverse">
					<dt className="text-muted-foreground text-xs">{label}</dt>
					<dd className="font-semibold text-lg tabular-nums">{value}</dd>
				</div>
			))}
		</dl>
	);
}

/** Phần cần được đọc lên ngay khi hiện ra trong hộp thoại đang mở. */
export function DialogAlert({ children }: { children: ReactNode }) {
	return (
		<div
			role="alert"
			className="rounded-lg border border-warn/50 bg-warn-soft px-3 py-2 text-foreground text-xs leading-relaxed"
		>
			{children}
		</div>
	);
}

/**
 * Một khối dữ liệu đang tải, tải lỗi, hoặc đã có. Đọc lại bị lỗi thì giữ dữ liệu
 * đang hiện nhưng nói rõ là nó có thể đã cũ.
 */
export function QuerySection<T>({
	query,
	loadingText,
	errorText,
	children,
}: {
	query: {
		data: T | undefined;
		error: unknown;
		isFetching: boolean;
		refetch: () => Promise<unknown>;
	};
	loadingText: string;
	errorText: string;
	children: (data: T) => ReactNode;
}) {
	if (query.data !== undefined) {
		// Giữ nguyên vị trí của `children`: hộp thoại đang mở nằm trong đó.
		return (
			<>
				{query.error ? (
					<Card className="flex flex-wrap items-center justify-between gap-3 border-warn/50 bg-warn-soft px-4 py-3 text-sm">
						<span role="status" className="min-w-0 flex-1 basis-56">
							Chưa tải lại được dữ liệu mới nhất, nên thông tin đang hiện có thể
							đã cũ.
						</span>
						<Button
							variant="outline"
							size="sm"
							disabled={query.isFetching}
							onClick={() => void query.refetch()}
						>
							{query.isFetching ? "Đang tải lại…" : "Thử lại"}
						</Button>
					</Card>
				) : null}
				{children(query.data)}
			</>
		);
	}
	if (query.error) {
		return (
			<Card className="flex flex-wrap items-center justify-between gap-3 border-destructive/30 bg-destructive/5 p-5 text-sm">
				<span role="alert" className="text-destructive">
					{centerErrorMessage(query.error, errorText)}
				</span>
				<Button
					variant="outline"
					size="sm"
					onClick={() => void query.refetch()}
				>
					Thử lại
				</Button>
			</Card>
		);
	}
	return (
		<Card className="p-6 text-muted-foreground text-sm">
			<span role="status">{loadingText}</span>
		</Card>
	);
}
