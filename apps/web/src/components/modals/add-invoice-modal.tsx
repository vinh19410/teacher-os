import {
	installmentInvoiceType,
	splitTuitionFee,
	TUITION_INSTALLMENTS,
	type TuitionInstallment,
} from "@teacher-os/api/tuition-milestone";
import { type FormEvent, useEffect, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { CurrencyInput } from "@/components/ui/currency-input";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { useData } from "@/lib/data-store";
import { formatDateInputValue, isRealDateInputValue } from "@/lib/date-input";
import { parseVndAmount } from "@/lib/format-currency";
import { historyStudentIds } from "@/lib/history-students";
import { fmtVND } from "@/lib/mock-data";
import { invoiceReceived } from "@/lib/tuition-from-kernel";
import { useKernelFormSubmit } from "@/lib/use-kernel-form-submit";
import { KernelSubmitNotice } from "./kernel-submit-notice";

const NOTE_MAX = 500;

type AmountMode = "installment" | "free";
const AMOUNT_MODES: { value: AmountMode; label: string; hint: string }[] = [
	{
		value: "installment",
		label: "Học phí lần 1 hoặc lần 2",
		hint: "Số tiền tính từ học phí của lớp.",
	},
	{ value: "free", label: "Nhập số tiền", hint: "Tự nhập số tiền cần thu." },
];

/**
 * Issue #61: create an invoice for an existing enrollment via
 * POST /api/invoices. Học phí lần 1/2 (#1442) tự tính tiền từ học phí lớp, còn
 * «Nhập số tiền» giữ nguyên cách tạo cũ. Loại/Phương thức are intentionally absent — the
 * create contract is `.strict()` and the server defaults them.
 */
export function AddInvoiceModal({
	open,
	onClose,
}: {
	open: boolean;
	onClose: () => void;
}) {
	const { data } = useData();
	const [mode, setMode] = useState<AmountMode>("installment");
	const [enrollmentId, setEnrollmentId] = useState("");
	/** null = chưa chọn tay, dùng lần đầu tiên chưa có hóa đơn. */
	const [pickedInstallment, setPickedInstallment] =
		useState<TuitionInstallment | null>(null);
	const [amount, setAmount] = useState("");
	const [due, setDue] = useState(formatDateInputValue(new Date()));
	const [note, setNote] = useState("");
	const [enrollmentError, setEnrollmentError] = useState<string | undefined>();
	const [amountError, setAmountError] = useState<string | undefined>();
	const [dueError, setDueError] = useState<string | undefined>();
	const [noteError, setNoteError] = useState<string | undefined>();
	const { saving, error, notice, submitBlocked, run, reconcile, reset } =
		useKernelFormSubmit();

	// Re-opening must not inherit the previous session's selection, values,
	// field errors, or a committed/unknown notice (which blocks submit).
	// biome-ignore lint/correctness/useExhaustiveDependencies: open is the only reset trigger; the kernel snapshot (and thus data.enrollments) is always settled before this modal can render — the provider gates children on it
	useEffect(() => {
		if (open) {
			resetFields();
			reset();
		}
	}, [open]);

	const moved = historyStudentIds(data);
	const activeEnrollments = (data.enrollments ?? []).filter(
		(e) => e.status === "active" && !moved.has(e.studentId),
	);

	function pickEnrollment(id: string) {
		setEnrollmentId(id);
		setPickedInstallment(null);
	}

	function resetFields() {
		setMode("installment");
		pickEnrollment(activeEnrollments[0]?.id ?? "");
		setAmount("");
		setDue(formatDateInputValue(new Date()));
		setNote("");
		setEnrollmentError(undefined);
		setAmountError(undefined);
		setDueError(undefined);
		setNoteError(undefined);
	}

	const enrollmentOptions = activeEnrollments.map((enrollment) => {
		const student = data.students.find((s) => s.id === enrollment.studentId);
		const cls = data.classes.find((c) => c.id === enrollment.classId);
		return {
			id: enrollment.id,
			label: [student?.name ?? "Học viên", cls?.name]
				.filter(Boolean)
				.join(" · "),
		};
	});
	const selected = activeEnrollments.find((e) => e.id === enrollmentId);
	const studentOptions = data.students.filter((s) =>
		activeEnrollments.some((e) => e.studentId === s.id),
	);
	const studentEnrollments = activeEnrollments.filter(
		(e) => e.studentId === selected?.studentId,
	);
	const tuitionFee =
		data.classes.find((c) => c.id === selected?.classId)?.tuitionFee ?? 0;
	const split = tuitionFee > 0 ? splitTuitionFee(tuitionFee) : null;
	// Kể cả hóa đơn của lần ghi danh trước ở cùng lớp, như cách tính tiền đã đóng.
	const pairEnrollmentIds = new Set(
		(data.enrollments ?? [])
			.filter(
				(e) =>
					e.classId === selected?.classId &&
					e.studentId === selected?.studentId,
			)
			.map((e) => e.id),
	);
	const classInvoices = data.invoices.filter((i) =>
		pairEnrollmentIds.has(i.eid),
	);
	const hasFreeInvoice = classInvoices.some(
		(i) =>
			!TUITION_INSTALLMENTS.some((n) => i.type === installmentInvoiceType(n)),
	);
	const collected = classInvoices.reduce(
		(sum, i) => sum + invoiceReceived(i),
		0,
	);
	const invoicedInstallments = TUITION_INSTALLMENTS.filter((n) =>
		classInvoices.some((i) => i.type === installmentInvoiceType(n)),
	);
	const installment =
		pickedInstallment ??
		TUITION_INSTALLMENTS.find((n) => !invoicedInstallments.includes(n)) ??
		1;
	const isInstallment = mode === "installment";

	async function submit(e: FormEvent) {
		e.preventDefault();
		if (saving) return;
		const hasEnrollmentError = !enrollmentId;
		const parsedAmount = isInstallment
			? (split?.[installment] ?? null)
			: parseVndAmount(amount);
		const amountMessage = isInstallment
			? undefined
			: amount.trim() === ""
				? "Vui lòng nhập số tiền."
				: parsedAmount === null
					? "Số tiền phải là số nguyên dương, tối đa 12 chữ số."
					: undefined;
		const hasDueError = !due || !isRealDateInputValue(due);
		const hasNoteError = note.trim().length > NOTE_MAX;
		setEnrollmentError(
			hasEnrollmentError ? "Vui lòng chọn học viên." : undefined,
		);
		setAmountError(amountMessage);
		setDueError(hasDueError ? "Vui lòng chọn ngày đến hạn hợp lệ." : undefined);
		setNoteError(hasNoteError ? "Ghi chú tối đa 500 ký tự." : undefined);
		if (
			hasEnrollmentError ||
			amountMessage !== undefined ||
			hasDueError ||
			hasNoteError
		) {
			return;
		}
		const trimmedNote = note.trim();
		const result = await run({
			type: "add-invoice",
			payload: {
				enrollmentId,
				amount: parsedAmount ?? 0,
				due,
				note: trimmedNote === "" ? undefined : trimmedNote,
				...(isInstallment ? { installment } : {}),
			},
		});
		if (result?.kind === "refreshed") {
			resetFields();
			onClose();
		}
	}

	async function reconcileAndFinish() {
		if (await reconcile()) {
			resetFields();
			onClose();
		}
	}

	return (
		<Modal
			open={open}
			onClose={saving ? () => undefined : onClose}
			title="Tạo hóa đơn"
		>
			<form noValidate onSubmit={submit}>
				<fieldset className="mb-4 flex min-w-0 flex-col gap-2">
					<legend className="mb-1 font-medium text-sm">Cách tính tiền</legend>
					{AMOUNT_MODES.map((option) => (
						<label
							key={option.value}
							className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border p-3 text-sm hover:bg-muted/50"
						>
							<input
								type="radio"
								name="invoice-amount-mode"
								value={option.value}
								checked={mode === option.value}
								disabled={saving}
								onChange={() => setMode(option.value)}
								className="mt-0.5 accent-primary"
							/>
							<span className="flex flex-col gap-0.5">
								<span className="font-medium text-foreground">
									{option.label}
								</span>
								<span className="text-muted-foreground text-xs">
									{option.hint}
								</span>
							</span>
						</label>
					))}
				</fieldset>
				{isInstallment ? (
					<>
						<Field
							label="Học viên *"
							error={enrollmentError}
							help={
								studentOptions.length === 0
									? "Chưa có học viên nào đang theo lớp."
									: undefined
							}
						>
							<Select
								value={selected?.studentId ?? ""}
								onChange={(e) =>
									pickEnrollment(
										activeEnrollments.find(
											(item) => item.studentId === e.target.value,
										)?.id ?? "",
									)
								}
								disabled={studentOptions.length === 0}
							>
								{studentOptions.length === 0 ? (
									<option value="">—</option>
								) : (
									studentOptions.map((option) => (
										<option key={option.id} value={option.id}>
											{option.name}
										</option>
									))
								)}
							</Select>
						</Field>
						<Field label="Khóa học *">
							<Select
								value={enrollmentId}
								onChange={(e) => pickEnrollment(e.target.value)}
								disabled={studentEnrollments.length === 0}
							>
								{studentEnrollments.map((item) => (
									<option key={item.id} value={item.id}>
										{data.classes.find((c) => c.id === item.classId)?.name ??
											"Lớp học"}
									</option>
								))}
							</Select>
						</Field>
						{split ? (
							<>
								<Field
									label="Lần đóng *"
									help={
										invoicedInstallments.includes(installment)
											? `Học viên này đã có hóa đơn ${installmentInvoiceType(installment)}. Chỉ tạo thêm khi hóa đơn trước lập nhầm.`
											: hasFreeInvoice
												? `Học viên này đã có hóa đơn khác cho lớp, đã thu ${fmtVND(collected)}. Kiểm tra trước khi tạo để không thu trùng.`
												: undefined
									}
								>
									<Select
										value={String(installment)}
										onChange={(e) =>
											setPickedInstallment(e.target.value === "2" ? 2 : 1)
										}
									>
										{TUITION_INSTALLMENTS.map((n) => (
											<option key={n} value={n}>
												{installmentInvoiceType(n)}
											</option>
										))}
									</Select>
								</Field>
								<Field
									label="Số tiền (VND)"
									help={`Một nửa học phí lớp ${fmtVND(tuitionFee)}.`}
								>
									<Input readOnly value={fmtVND(split[installment])} />
								</Field>
							</>
						) : (
							selected && (
								<Alert className="mb-4">
									Lớp này chưa đặt học phí nên chưa tính được số tiền. Hãy đặt
									học phí ở tab Học viên của lớp, hoặc chọn «Nhập số tiền».
								</Alert>
							)
						)}
					</>
				) : (
					<>
						<Field
							label="Học viên *"
							error={enrollmentError}
							help={
								enrollmentOptions.length === 0
									? "Chưa có học viên nào đang theo lớp."
									: undefined
							}
						>
							<Select
								value={enrollmentId}
								onChange={(e) => pickEnrollment(e.target.value)}
								disabled={enrollmentOptions.length === 0}
							>
								{enrollmentOptions.length === 0 ? (
									<option value="">—</option>
								) : (
									enrollmentOptions.map((option) => (
										<option key={option.id} value={option.id}>
											{option.label}
										</option>
									))
								)}
							</Select>
						</Field>
						<Field label="Số tiền (VND) *" error={amountError}>
							<CurrencyInput
								placeholder="400,000"
								value={amount}
								onChange={(next) => {
									setAmount(next);
									if (amountError) setAmountError(undefined);
								}}
							/>
						</Field>
					</>
				)}
				<Field label="Ngày đến hạn *" error={dueError}>
					<Input
						type="date"
						value={due}
						onChange={(e) => setDue(e.target.value)}
					/>
				</Field>
				<Field label="Ghi chú" error={noteError}>
					<Textarea
						value={note}
						onChange={(e) => setNote(e.target.value)}
						placeholder="Ghi chú cho hóa đơn (tùy chọn)"
					/>
				</Field>
				<div className="flex flex-col gap-2 empty:hidden">
					{error && (
						<p role="alert" className="text-destructive text-xs">
							{error}
						</p>
					)}
					{notice && (
						<KernelSubmitNotice
							notice={notice}
							onReconcile={reconcileAndFinish}
							disabled={saving}
						/>
					)}
				</div>
				<div className="flex justify-end gap-2 border-border border-t pt-4">
					<Button
						variant="secondary"
						size="sm"
						onClick={onClose}
						disabled={saving}
					>
						Hủy
					</Button>
					<Button
						type="submit"
						size="sm"
						disabled={
							saving ||
							submitBlocked ||
							enrollmentOptions.length === 0 ||
							(isInstallment && split === null)
						}
					>
						Tạo hóa đơn
					</Button>
				</div>
			</form>
		</Modal>
	);
}
