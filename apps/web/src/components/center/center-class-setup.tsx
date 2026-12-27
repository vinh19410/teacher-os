import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useBlocker, useNavigate } from "@tanstack/react-router";
import type { CenterClassTeachersResponse } from "@teacher-os/api/class-teacher-contracts";
import type { KernelSnapshot } from "@teacher-os/api/contracts";
import { Check, CircleAlert } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ClassTeacherPicker } from "@/components/classes/class-teacher-picker";
import { AddClassModal } from "@/components/modals/add-class-modal";
import { Button } from "@/components/ui/button";
import { CheckList } from "@/components/ui/check-list";
import { Modal } from "@/components/ui/modal";
import { useData } from "@/lib/data-store";
import { holdReauth } from "@/lib/reauth";
import {
	classTeachersErrorMessage,
	classTeachersQueryKey,
	classTeachersQueryOptions,
	useUpdateClassTeachers,
} from "@/lib/repos/class-teachers";
import { type KernelCommandResult, kernelQueryKey } from "@/lib/repos/kernel";
import { kernelFailureMessage } from "@/lib/use-kernel-form-submit";

interface CreatedClass {
	id: string;
	name: string;
	teacherIds: string[];
	studentIds: string[];
	activateNow: boolean;
}

/**
 * Tạo lớp trọn gói: tên, lịch và giáo trình, rồi giáo viên và học viên. Lớp được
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
									Chưa tải được danh sách giáo viên. Bạn vẫn tạo được lớp và gán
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
							empty="Trung tâm chưa có học viên nào. Bạn thêm học viên ở trang lớp sau khi tạo lớp."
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

const LEAVE_WARNING =
	"Lớp đã được tạo nhưng giáo viên và học viên vẫn đang được thêm vào. Rời trang bây giờ thì những người còn lại chưa được thêm. Vẫn rời đi?";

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
	const { data, dispatch, refresh } = useData();
	const queryClient = useQueryClient();
	const staff = useQuery(classTeachersQueryOptions());
	const update = useUpdateClassTeachers();
	const [teachers, setTeachers] = useState<{
		state: StepState;
		error?: string;
	}>({ state: created.teacherIds.length > 0 ? "waiting" : "done" });
	const [students, setStudents] = useState<{
		state: StepState;
		/** Người chưa vào lớp, hoặc chưa rõ đã vào hay chưa khi `unclear`. */
		left: string[];
		error?: string;
		/** Có câu trả lời bị mất và cũng không tải lại được danh sách để đối chiếu. */
		unclear?: boolean;
	}>({
		state: created.studentIds.length > 0 ? "waiting" : "done",
		left: created.studentIds,
	});
	const total = created.studentIds.length;

	const busy = [teachers.state, students.state].some(
		(state) => state === "running" || state === "waiting",
	);
	// Hộp thoại tự mở trang lớp ngay khi xong, trước lần dựng lại kế tiếp, nên
	// bộ chặn phải đọc ref thay vì `busy`.
	const workingRef = useRef(false);
	useBlocker({
		disabled: !busy,
		enableBeforeUnload: false,
		// Bỏ `?action=create` khỏi địa chỉ vẫn là ở lại trang này.
		shouldBlockFn: async ({ current, next }) =>
			workingRef.current &&
			next.pathname !== current.pathname &&
			!window.confirm(LEAVE_WARNING),
	});
	useEffect(() => {
		if (!busy) return;
		const onBeforeUnload = (event: BeforeUnloadEvent) => {
			event.preventDefault();
			event.returnValue = "";
		};
		window.addEventListener("beforeunload", onBeforeUnload);
		return () => window.removeEventListener("beforeunload", onBeforeUnload);
	}, [busy]);
	/** Phiên hết hạn giữa chừng: không lượt gửi nào sau đó được nhận nữa. */
	const expiredRef = useRef(false);
	const [expired, setExpired] = useState(false);
	/** Sang trang đăng nhập, rồi về trang của lớp vừa tạo. */
	const signInRef = useRef<() => void>(() => undefined);
	useEffect(() => {
		const signIn = holdReauth(
			`/classes/${encodeURIComponent(created.id)}`,
			() => {
				expiredRef.current = true;
				setExpired(true);
			},
		);
		signInRef.current = signIn;
		return signIn;
	}, [created.id]);
	/** Người dùng đã rời trang giữa chừng: dừng lại đúng như câu đã báo. */
	const leftPageRef = useRef(false);
	useEffect(() => {
		leftPageRef.current = false;
		return () => {
			leftPageRef.current = true;
		};
	}, []);

	async function working<T>(work: () => Promise<T>): Promise<T> {
		workingRef.current = true;
		try {
			return await work();
		} finally {
			workingRef.current = false;
		}
	}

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
			// Lượt ghi nạp lại danh sách kể cả khi lỗi: máy chủ có thể đã ghi xong mà
			// câu trả lời bị mất.
			const saved = queryClient
				.getQueryData<CenterClassTeachersResponse>(classTeachersQueryKey)
				?.classes.find((cls) => cls.classId === created.id);
			if (created.teacherIds.every((id) => saved?.teacherIds.includes(id))) {
				setTeachers({ state: "done" });
				return true;
			}
			setTeachers({
				state: "failed",
				error: classTeachersErrorMessage(error, staff.data?.teachers ?? []),
			});
			return false;
		}
	}

	/** Học viên đang có trong lớp theo dữ liệu vừa tải lại. */
	function enrolledNow(): Set<string> {
		const snapshot = queryClient.getQueryData<KernelSnapshot>(kernelQueryKey);
		return new Set(
			snapshot?.enrollments
				.filter((row) => row.classId === created.id && row.status !== "removed")
				.map((row) => row.studentId),
		);
	}

	/** `ids` rỗng thì chỉ tải lại danh sách. */
	async function enrollStudents(ids: readonly string[]): Promise<boolean> {
		if (total === 0) return true;
		let left = [...ids];
		if (expiredRef.current) {
			setStudents({ state: "failed", left });
			return false;
		}
		setStudents({ state: "running", left });
		let error: string | undefined;
		let answerLost = false;
		for (const studentId of ids) {
			if (leftPageRef.current) break;
			const result = await dispatch(
				{
					type: "enroll-student",
					classId: created.id,
					studentId,
					activateNow: created.activateNow,
				},
				// Tải lại một lần sau cùng, không phải sau từng học viên.
				{ skipRefresh: true },
			);
			if (
				result.kind === "refreshed" ||
				result.kind === "committed" ||
				alreadyEnrolled(result)
			) {
				left = left.filter((id) => id !== studentId);
				setStudents({ state: "running", left });
			} else if (result.kind === "outcome-unknown") {
				answerLost = true;
				error =
					"Máy chủ chưa phản hồi. Kiểm tra mạng rồi thử lại; ai đã ở trong lớp sẽ không bị thêm lần nữa.";
			} else {
				if (expiredRef.current) break;
				error = kernelFailureMessage(result.error);
			}
		}
		if (expiredRef.current) {
			setStudents({ state: "failed", left });
			return false;
		}
		const refreshed = await refresh();
		if (refreshed) {
			// Câu trả lời có thể bị mất sau khi máy chủ đã ghi.
			const enrolled = enrolledNow();
			left = left.filter((id) => !enrolled.has(id));
		}
		if (leftPageRef.current) {
			if (left.length > 0) {
				toast.warning(
					`Lớp ${created.name}: đã thêm ${total - left.length}/${total} học viên. Thêm những người còn lại ở trang lớp.`,
				);
			}
			return false;
		}
		const done = left.length === 0 && refreshed;
		setStudents({
			state: done ? "done" : "failed",
			left,
			error,
			unclear: answerLost && !refreshed,
		});
		return done;
	}

	async function runAll() {
		const done = await working(async () => {
			const teachersDone = await assignTeachers();
			if (!teachersDone && leftPageRef.current) {
				toast.warning(
					`Lớp ${created.name}: chưa gán được giáo viên. Gán lại ở trang lớp.`,
				);
			}
			return (await enrollStudents(created.studentIds)) && teachersDone;
		});
		if (done && !leftPageRef.current) {
			toast.success(`Đã tạo lớp ${created.name}.`);
			openClass();
		}
	}
	const startedRef = useRef(false);
	useEffect(() => {
		if (startedRef.current) return;
		startedRef.current = true;
		void runAll();
	});

	const failed = teachers.state === "failed" || students.state === "failed";
	const leftNames = students.left
		.map((id) => data.students.find((student) => student.id === id)?.name)
		.filter(Boolean)
		.join(", ");
	const added = `Đã thêm ${total - students.left.length}/${total} học viên`;
	const studentLabel =
		students.state !== "failed"
			? `Thêm ${total} học viên`
			: students.left.length === 0
				? `${added} nhưng chưa tải lại được danh sách.`
				: students.unclear
					? `${added}. Chưa rõ kết quả của ${students.left.length} học viên: ${leftNames}`
					: `${added}. Chưa thêm được ${students.left.length} học viên: ${leftNames}`;

	if (expired && !busy) {
		const missing = [
			teachers.state === "failed" && "chưa gán được giáo viên",
			students.left.length > 0 &&
				`còn ${students.left.length} học viên chưa thêm`,
		].filter(Boolean);
		return (
			<Modal
				open
				onClose={() => signInRef.current()}
				title={`Đã tạo lớp ${created.name}`}
			>
				<p role="alert" className="text-sm">
					{missing.length > 0
						? `Phiên đã hết hạn. Đăng nhập lại; ${missing.join(", ")}.`
						: "Phiên đã hết hạn. Đăng nhập lại để mở trang lớp."}
				</p>
				<div className="flex justify-end border-t pt-4">
					<Button size="sm" onClick={() => signInRef.current()}>
						Đăng nhập lại
					</Button>
				</div>
			</Modal>
		);
	}
	return (
		<Modal
			open
			// Đóng hộp thoại cũng tới trang lớp: lớp đã có, phần thiếu làm tiếp ở đó.
			onClose={busy ? () => undefined : openClass}
			title={busy ? "Đang tạo lớp…" : `Đã tạo lớp ${created.name}`}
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
								onClick={() => void working(assignTeachers)}
							>
								Gán lại giáo viên
							</Button>
						}
					/>
				)}
				{created.studentIds.length > 0 && (
					<SetupStep
						state={students.state}
						label={studentLabel}
						detail={
							students.state === "running" ? (
								// Không đọc từng nhịp đếm cho trình đọc màn hình.
								<span aria-live="off" className="tabular-nums">
									{`Đã thêm ${total - students.left.length}/${total}`}
								</span>
							) : (
								students.error
							)
						}
						action={
							<Button
								variant="outline"
								size="sm"
								disabled={busy}
								onClick={() =>
									void working(() => enrollStudents(students.left))
								}
							>
								{students.left.length > 0 ? "Thêm lại học viên" : "Tải lại"}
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
	detail?: ReactNode;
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
				{state !== "done" && detail && (
					<p className="text-muted-foreground">{detail}</p>
				)}
				{state === "failed" && action}
			</div>
		</li>
	);
}
