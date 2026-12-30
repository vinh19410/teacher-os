import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import type {
	CenterClassTeachersResponse,
	ClassStaffing,
} from "@teacher-os/api/class-teacher-contracts";
import {
	BackButtonIcon,
	backButtonVariants,
} from "@teacher-os/ui/components/back-button";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { noTeacherWarning } from "@/components/classes/class-teachers-modal";
import { AssignClassesModal } from "@/components/people/assign-classes-modal";
import { PeopleQueryState } from "@/components/people/people-query-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { PageHead } from "@/components/ui/page-head";
import {
	assertCenterPortal,
	requireCenterPortal,
} from "@/lib/center-only-route";
import {
	CLASS_GONE_MESSAGE,
	classTeachersErrorMessage,
	classTeachersQueryKey,
	classTeachersQueryOptions,
	classTeachersSavedMessage,
	isClassGoneError,
	useUpdateClassTeachers,
} from "@/lib/repos/class-teachers";

export const Route = createFileRoute("/_auth/people/$teacherId")({
	beforeLoad: requireCenterPortal,
	component: TeacherRoute,
});

function TeacherRoute() {
	assertCenterPortal();
	const { teacherId } = Route.useParams();
	const query = useQuery(classTeachersQueryOptions());
	const [assigning, setAssigning] = useState(false);
	const [removingId, setRemovingId] = useState<string | null>(null);
	const update = useUpdateClassTeachers();
	const headingRef = useRef<HTMLHeadingElement>(null);
	const [goneRows, setGoneRows] = useState(0);
	const queryClient = useQueryClient();
	const { data } = query;

	// Nút vừa bấm đã biến mất cùng dòng lớp, nên tiêu điểm phải về danh sách.
	useEffect(() => {
		if (goneRows > 0) headingRef.current?.focus();
	}, [goneRows]);
	const removing = data?.classes.find((cls) => cls.classId === removingId);
	// Lớp bị xóa lúc đang hỏi: hộp thoại tự mất nên phải nói vì sao.
	const removingGone = Boolean(removingId && data && !removing);
	useEffect(() => {
		if (!removingGone) return;
		setRemovingId(null);
		setGoneRows((count) => count + 1);
		toast.error(CLASS_GONE_MESSAGE);
	}, [removingGone]);
	const teacher = data?.teachers.find((row) => row.userId === teacherId);

	const back = (
		<Link to="/people" className={backButtonVariants({ className: "mb-4" })}>
			<BackButtonIcon />
			Giáo viên
		</Link>
	);
	if (!data) {
		return (
			<div>
				{back}
				<PeopleQueryState query={query} />
			</div>
		);
	}
	if (!teacher) {
		return (
			<div>
				{back}
				<Card className="p-8 text-center">
					<h1 className="font-semibold text-lg">Không tìm thấy giáo viên</h1>
					<p className="mt-2 text-muted-foreground text-sm">
						Người này có thể không còn ở trung tâm của bạn.
					</p>
				</Card>
			</div>
		);
	}

	const classes = data.classes.filter((cls) =>
		teacher.classIds.includes(cls.classId),
	);
	const others = data.classes.filter(
		(cls) =>
			cls.classStatus === "active" && !teacher.classIds.includes(cls.classId),
	);

	function askRemove(cls: ClassStaffing) {
		setRemovingId(cls.classId);
		// Trang có thể đã mở lâu: đọc lại để cảnh báo đúng khi lớp chỉ còn người này.
		void query.refetch();
	}

	async function remove(cls: ClassStaffing) {
		setRemovingId(null);
		const removed = (row: ClassStaffing) => {
			toast.success(
				classTeachersSavedMessage(
					row,
					`Đã gỡ ${teacher?.name} khỏi lớp ${row.className}.`,
				),
			);
			setGoneRows((count) => count + 1);
		};
		try {
			removed(
				await update.mutateAsync({
					classId: cls.classId,
					unassign: [teacherId],
				}),
			);
		} catch (error) {
			// Lượt ghi nạp lại danh sách kể cả khi lỗi: máy chủ có thể đã ghi xong mà
			// câu trả lời bị mất.
			const now = queryClient
				.getQueryData<CenterClassTeachersResponse>(classTeachersQueryKey)
				?.classes.find((row) => row.classId === cls.classId);
			if (now && !now.teacherIds.includes(teacherId)) {
				removed(now);
			} else if (!now || isClassGoneError(error)) {
				toast.error(CLASS_GONE_MESSAGE);
				setGoneRows((count) => count + 1);
			} else {
				toast.error(classTeachersErrorMessage(error, teacher ? [teacher] : []));
			}
		}
	}

	return (
		<div>
			{back}
			<PageHead
				kicker={
					<span className="inline-flex flex-wrap items-center gap-2">
						<span className="break-all">{teacher.email}</span>
						{teacher.suspended && <Badge variant="muted">Tạm ngưng</Badge>}
					</span>
				}
				title={teacher.name}
				lead={
					teacher.suspended
						? "Người này đang bị tạm ngưng nên không vào được trung tâm. Các lớp dưới đây có hiệu lực lại khi được khôi phục."
						: undefined
				}
				action={
					<Button
						onClick={() => setAssigning(true)}
						disabled={teacher.suspended}
					>
						Gán thêm lớp
					</Button>
				}
			/>
			<section aria-labelledby="teacher-classes-title">
				<h2
					id="teacher-classes-title"
					ref={headingRef}
					tabIndex={-1}
					className="mb-3 font-semibold text-lg tracking-tight outline-none"
				>
					{`Lớp phụ trách (${classes.length})`}
				</h2>
				{classes.length === 0 ? (
					<Card className="p-6 text-muted-foreground text-sm">
						Chưa được gán lớp nào nên giáo viên này chưa thấy học viên hay bài
						tập.
					</Card>
				) : (
					<ul className="divide-y rounded-xl border bg-card shadow-sm">
						{classes.map((cls) => (
							<li
								key={cls.classId}
								className="flex flex-wrap items-center gap-3 p-4"
							>
								<div className="min-w-0 flex-1 basis-48">
									<Link
										to="/classes/$classId"
										params={{ classId: cls.classId }}
										className="break-words rounded-sm font-medium underline-offset-4 outline-none [overflow-wrap:anywhere] hover:underline focus-visible:ring-2 focus-visible:ring-ring"
									>
										{cls.className}
									</Link>
									<p className="text-muted-foreground text-sm">
										{[
											cls.classStatus === "active" ? "Đang học" : "Tạm dừng",
											cls.pendingGradingCount > 0
												? `${cls.pendingGradingCount} bài chờ chấm`
												: "Không có bài chờ chấm",
										].join(" · ")}
									</p>
								</div>
								<Button
									variant="outline"
									size="sm"
									aria-label={`Gỡ khỏi lớp ${cls.className}`}
									// `disabled` sẽ làm mất tiêu điểm mà hộp thoại vừa trả về đây.
									aria-disabled={update.isPending}
									className="aria-disabled:opacity-50"
									onClick={() => {
										if (!update.isPending) askRemove(cls);
									}}
								>
									Gỡ khỏi lớp
								</Button>
							</li>
						))}
					</ul>
				)}
			</section>
			{assigning && (
				<AssignClassesModal
					teacher={teacher}
					classes={others}
					onClose={() => setAssigning(false)}
				/>
			)}
			{removing && (
				<ConfirmDialog
					open
					title="Gỡ giáo viên khỏi lớp?"
					description={
						<>
							<p>
								{`${teacher.name} sẽ không còn thấy lớp ${removing.className}. Bài đã chấm và điểm danh giữ nguyên.`}
							</p>
							<div role="status">
								{removing.teacherIds.length === 1 &&
									removing.teacherIds[0] === teacherId && (
										<p className="mt-2 rounded-md border border-warn/50 bg-warn-soft p-3 text-foreground">
											{noTeacherWarning(removing)}
										</p>
									)}
							</div>
						</>
					}
					confirmLabel="Gỡ khỏi lớp"
					cancelLabel="Hủy"
					onConfirm={() => void remove(removing)}
					onClose={() => setRemovingId(null)}
				/>
			)}
		</div>
	);
}
