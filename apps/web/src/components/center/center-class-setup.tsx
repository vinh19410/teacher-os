import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Check, CircleAlert } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ClassTeacherPicker } from "@/components/classes/class-teacher-picker";
import { AddClassModal } from "@/components/modals/add-class-modal";
import { Button } from "@/components/ui/button";
import { CheckList } from "@/components/ui/check-list";
import { Modal } from "@/components/ui/modal";
import { useData } from "@/lib/data-store";
import {
	classTeachersErrorMessage,
	classTeachersQueryOptions,
	useUpdateClassTeachers,
} from "@/lib/repos/class-teachers";
import type { KernelCommandResult } from "@/lib/repos/kernel";
import { kernelFailureMessage } from "@/lib/use-kernel-form-submit";

interface CreatedClass {
	id: string;
	name: string;
	teacherIds: string[];
	studentIds: string[];
	activateNow: boolean;
}

/**
 * Lập lớp trọn gói: tên, lịch và giáo trình, rồi giáo viên và học viên. Lớp được
 * tạo trước; bước sau lỗi thì lớp vẫn còn và chỉ bước lỗi được làm lại.
 */
export function CenterClassSetup({
	open,
	onClose,
}: {
	open: boolean;
	onClose: () => void;
}) {
	const { data } = useData();
	const staff = useQuery({ ...classTeachersQueryOptions(), enabled: open });
	const [teacherIds, setTeacherIds] = useState<string[]>([]);
	const [studentIds, setStudentIds] = useState<string[]>([]);
	const [activateNow, setActivateNow] = useState(false);
	const [created, setCreated] = useState<CreatedClass | null>(null);

	return (
		<>
			<AddClassModal
				open={open}
				onClose={onClose}
				onCreated={({ id, name }) => {
					setCreated({ id, name, teacherIds, studentIds, activateNow });
					setTeacherIds([]);
					setStudentIds([]);
					setActivateNow(false);
				}}
				extraFields={
					<>
						{staff.data ? (
							<ClassTeacherPicker
								teachers={staff.data.teachers}
								value={teacherIds}
								onChange={setTeacherIds}
							/>
						) : staff.isError ? (
							<div
								role="alert"
								className="flex flex-wrap items-center gap-3 rounded-md bg-muted p-3 text-sm"
							>
								<span className="min-w-0 flex-1 basis-48">
									Chưa tải được danh sách giáo viên. Bạn vẫn lập được lớp và gán
									giáo viên sau.
								</span>
								<Button
									variant="outline"
									size="sm"
									onClick={() => void staff.refetch()}
									disabled={staff.isFetching}
								>
									Thử lại
								</Button>
							</div>
						) : (
							<p role="status" className="text-muted-foreground text-sm">
								Đang tải danh sách giáo viên…
							</p>
						)}
						<CheckList
							legend="Học viên"
							help="Chọn từ học viên đã có. Có thể thêm sau ở trang lớp."
							searchLabel="Tìm học viên theo tên hoặc số điện thoại"
							items={data.students.map((student) => ({
								id: student.id,
								label: student.name,
								hint: student.phone || student.email || undefined,
							}))}
							value={studentIds}
							onChange={setStudentIds}
							empty="Trung tâm chưa có học viên nào. Bạn thêm học viên ở trang lớp sau khi lập lớp."
						/>
						{studentIds.length > 0 && (
							<label className="flex cursor-pointer items-start gap-2 text-sm">
								<input
									type="checkbox"
									checked={activateNow}
									onChange={(event) => setActivateNow(event.target.checked)}
									className="mt-0.5 size-4 shrink-0 accent-primary"
								/>
								<span>
									Cho vào học ngay
									<span className="block text-muted-foreground text-xs">
										Không chọn thì học viên ở trạng thái chờ xác nhận.
									</span>
								</span>
							</label>
						)}
					</>
				}
			/>
			{created && (
				<ClassSetupFollowUp
					key={created.id}
					created={created}
					onClose={() => setCreated(null)}
				/>
			)}
		</>
	);
}

type StepState = "waiting" | "running" | "done" | "failed";

/** `409` khi học viên đã ở trong lớp: lượt gửi trước đã thành công. */
function alreadyEnrolled(result: KernelCommandResult): boolean {
	return (
		result.kind === "definite-failure" &&
		result.status === 409 &&
		result.reason === "student already enrolled"
	);
}

/** Gán giáo viên và xếp học viên vào lớp vừa tạo, rồi mở trang lớp. */
function ClassSetupFollowUp({
	created,
	onClose,
}: {
	created: CreatedClass;
	onClose: () => void;
}) {
	const navigate = useNavigate();
	const { data, dispatch } = useData();
	const staff = useQuery(classTeachersQueryOptions());
	const update = useUpdateClassTeachers();
	const [teachers, setTeachers] = useState<{
		state: StepState;
		error?: string;
	}>({ state: created.teacherIds.length > 0 ? "waiting" : "done" });
	const [students, setStudents] = useState<{
		state: StepState;
		left: string[];
		error?: string;
	}>({
		state: created.studentIds.length > 0 ? "waiting" : "done",
		left: created.studentIds,
	});

	function openClass() {
		onClose();
		void navigate({
			to: "/classes/$classId",
			params: { classId: created.id },
		});
	}

	async function assignTeachers(): Promise<boolean> {
		if (created.teacherIds.length === 0) return true;
		setTeachers({ state: "running" });
		try {
			await update.mutateAsync({
				classId: created.id,
				assign: created.teacherIds,
			});
			setTeachers({ state: "done" });
			return true;
		} catch (error) {
			setTeachers({
				state: "failed",
				error: classTeachersErrorMessage(error, staff.data?.teachers ?? []),
			});
			return false;
		}
	}

	async function enrollStudents(ids: readonly string[]): Promise<boolean> {
		if (ids.length === 0) return true;
		setStudents({ state: "running", left: [...ids] });
		const left: string[] = [];
		let error: string | undefined;
		for (const studentId of ids) {
			const result = await dispatch({
				type: "enroll-student",
				classId: created.id,
				studentId,
				activateNow: created.activateNow,
			});
			if (
				result.kind === "refreshed" ||
				result.kind === "committed" ||
				alreadyEnrolled(result)
			) {
				continue;
			}
			left.push(studentId);
			error = kernelFailureMessage(result.error);
		}
		setStudents({ state: left.length === 0 ? "done" : "failed", left, error });
		return left.length === 0;
	}

	async function runAll() {
		const teachersDone = await assignTeachers();
		const studentsDone = await enrollStudents(created.studentIds);
		if (teachersDone && studentsDone) {
			toast.success(`Đã lập lớp ${created.name}.`);
			openClass();
		}
	}
	const startedRef = useRef(false);
	useEffect(() => {
		if (startedRef.current) return;
		startedRef.current = true;
		void runAll();
	});

	const busy = [teachers.state, students.state].some(
		(state) => state === "running" || state === "waiting",
	);
	const failed = teachers.state === "failed" || students.state === "failed";
	const leftNames = students.left
		.map((id) => data.students.find((student) => student.id === id)?.name)
		.filter(Boolean)
		.join(", ");

	return (
		<Modal
			open
			// Đóng hộp thoại cũng tới trang lớp: lớp đã có, phần thiếu làm tiếp ở đó.
			onClose={busy ? () => undefined : openClass}
			title={busy ? "Đang lập lớp…" : `Đã lập lớp ${created.name}`}
			description={
				failed && !busy
					? "Lớp đã được tạo nhưng còn việc chưa xong. Bạn làm lại ngay ở đây hoặc sau này ở trang lớp."
					: undefined
			}
		>
			<ul aria-live="polite" className="space-y-3 text-sm">
				<SetupStep state="done" label="Tạo lớp và lịch học" />
				{created.teacherIds.length > 0 && (
					<SetupStep
						state={teachers.state}
						label={
							teachers.state === "failed"
								? "Chưa gán được giáo viên"
								: `Gán ${created.teacherIds.length} giáo viên`
						}
						detail={teachers.error}
						action={
							<Button
								variant="outline"
								size="sm"
								disabled={busy}
								onClick={() => void assignTeachers()}
							>
								Gán lại giáo viên
							</Button>
						}
					/>
				)}
				{created.studentIds.length > 0 && (
					<SetupStep
						state={students.state}
						label={
							students.state === "failed"
								? `Chưa thêm được ${students.left.length} học viên: ${leftNames}`
								: `Thêm ${created.studentIds.length} học viên`
						}
						detail={students.error}
						action={
							<Button
								variant="outline"
								size="sm"
								disabled={busy}
								onClick={() => void enrollStudents(students.left)}
							>
								Thêm lại học viên
							</Button>
						}
					/>
				)}
			</ul>
			<div className="flex justify-end border-t pt-4">
				<Button size="sm" onClick={openClass} disabled={busy}>
					Mở trang lớp
				</Button>
			</div>
		</Modal>
	);
}

function SetupStep({
	state,
	label,
	detail,
	action,
}: {
	state: StepState;
	label: string;
	detail?: string;
	/** Nút làm lại, chỉ hiện khi bước này lỗi. */
	action?: ReactNode;
}) {
	return (
		<li data-state={state} className="flex items-start gap-3">
			<span className="mt-0.5 grid size-4 shrink-0 place-items-center">
				{state === "done" ? (
					<Check aria-hidden="true" className="size-4 text-success" />
				) : state === "failed" ? (
					<CircleAlert aria-hidden="true" className="size-4 text-destructive" />
				) : (
					<span
						aria-hidden="true"
						className="size-2 animate-pulse rounded-full bg-muted-foreground motion-reduce:animate-none"
					/>
				)}
			</span>
			<div className="min-w-0 flex-1 space-y-2">
				<p className="break-words [overflow-wrap:anywhere]">
					{label}
					{state === "done" && <span className="sr-only">: đã xong</span>}
				</p>
				{state === "failed" && (
					<>
						{detail && <p className="text-muted-foreground">{detail}</p>}
						{action}
					</>
				)}
			</div>
		</li>
	);
}
