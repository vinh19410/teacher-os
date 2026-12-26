import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import type {
	AdminTeacherUiRow,
	TeacherUiMode,
} from "@teacher-os/api/contracts";
import { Button } from "@teacher-os/ui/components/web-kit/button";
import { Card } from "@teacher-os/ui/components/web-kit/card";
import { toast } from "sonner";
import { HttpError } from "@/lib/query-client";
import {
	disableSimpleTeacherUi,
	TEACHER_UI_QUERY_KEY,
	teacherUiQueryOptions,
	updateTeacherUi,
} from "@/lib/repos/teacher-ui";

export const Route = createFileRoute("/_auth/teacher-ui")({
	component: AdminTeacherUiRoute,
});

const MODE_LABELS: Record<TeacherUiMode, string> = {
	classic: "Đầy đủ",
	simple: "Gọn",
};

function errorMessageOf(err: unknown, fallback: string): string {
	if (err instanceof HttpError) return err.serverMessage ?? err.message;
	return err instanceof Error ? err.message : fallback;
}

export function AdminTeacherUiRoute() {
	const queryClient = useQueryClient();
	const query = useQuery(teacherUiQueryOptions());
	const refreshList = () =>
		queryClient.invalidateQueries({ queryKey: TEACHER_UI_QUERY_KEY });

	const updateMutation = useMutation({
		mutationFn: (input: { teacher: AdminTeacherUiRow; mode: TeacherUiMode }) =>
			updateTeacherUi(input.teacher.userId, { mode: input.mode }),
		onSuccess: async (_res, input) => {
			toast.success(
				`${input.teacher.name} sẽ thấy giao diện ${MODE_LABELS[input.mode].toLowerCase()} ở lần tải trang kế tiếp.`,
			);
			await refreshList();
		},
		onError: (err) => {
			toast.error(errorMessageOf(err, "Không đổi được giao diện."));
		},
	});

	const disableAllMutation = useMutation({
		mutationFn: disableSimpleTeacherUi,
		onSuccess: async (res) => {
			toast.success(`Đã tắt giao diện gọn cho ${res.disabled} giáo viên.`);
			await refreshList();
		},
		onError: (err) => {
			toast.error(errorMessageOf(err, "Không tắt được giao diện gọn."));
		},
	});

	const teachers = query.data?.teachers ?? [];
	const busy = updateMutation.isPending || disableAllMutation.isPending;

	return (
		<div className="mx-auto flex w-full max-w-5xl flex-col gap-5 p-4 md:p-6">
			<div className="flex flex-wrap items-start justify-between gap-3">
				<div className="min-w-0 flex-1 basis-72">
					<h1 className="font-semibold text-xl tracking-tight">
						Giao diện giáo viên
					</h1>
					<p className="mt-1 text-muted-foreground text-sm">
						Chọn giao diện cho từng giáo viên. Thay đổi áp dụng ở lần tải trang
						kế tiếp và không ảnh hưởng quyền hay dữ liệu.
					</p>
				</div>
				<Button
					variant="outline"
					// Không khóa theo danh sách: đây là nút dùng khi có sự cố, kể cả
					// lúc danh sách tải lỗi hoặc đã cũ.
					disabled={busy}
					onClick={() => disableAllMutation.mutate()}
					data-testid="teacher-ui-disable-all"
				>
					Tắt giao diện gọn cho tất cả
				</Button>
			</div>

			{query.isLoading && (
				<Card className="p-6 text-muted-foreground text-sm">
					Đang tải danh sách giáo viên…
				</Card>
			)}

			{query.isError && (
				<Card className="flex flex-wrap items-center justify-between gap-3 border-destructive/30 bg-destructive/5 p-5 text-sm">
					<span className="text-destructive">
						{errorMessageOf(query.error, "Không tải được danh sách giáo viên.")}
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

			{query.data && teachers.length === 0 && (
				<Card className="p-6 text-muted-foreground text-sm">
					Chưa có tài khoản giáo viên nào.
				</Card>
			)}

			{teachers.length > 0 && (
				<Card className="p-0">
					<ul className="divide-y">
						{teachers.map((teacher) => (
							<li
								key={teacher.userId}
								data-testid="teacher-ui-row"
								className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
							>
								<div className="min-w-0 flex-1 basis-48">
									<p className="truncate font-medium text-sm">{teacher.name}</p>
									<p className="truncate text-muted-foreground text-xs">
										{teacher.email}
									</p>
								</div>
								{teacher.locked && (
									<p className="text-muted-foreground text-xs">
										Giáo viên đứng lớp luôn dùng giao diện gọn
									</p>
								)}
								<fieldset className="flex shrink-0 gap-1">
									<legend className="sr-only">
										Giao diện của {teacher.name}
									</legend>
									{(["classic", "simple"] as const).map((mode) => (
										<Button
											key={mode}
											size="sm"
											variant={teacher.mode === mode ? "default" : "outline"}
											aria-pressed={teacher.mode === mode}
											disabled={busy || teacher.locked}
											onClick={() => {
												if (teacher.mode !== mode) {
													updateMutation.mutate({ teacher, mode });
												}
											}}
										>
											{MODE_LABELS[mode]}
										</Button>
									))}
								</fieldset>
							</li>
						))}
					</ul>
				</Card>
			)}
		</div>
	);
}
