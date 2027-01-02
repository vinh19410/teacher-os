/**
 * Khóa chặng 2 theo học phí (#1442). Chặng 2 là các buổi sau buổi thi giữa kỳ;
 * học viên phải đóng QUÁ nửa học phí của lớp thì mới mở.
 */

export const TUITION_INSTALLMENTS = [1, 2] as const;
export type TuitionInstallment = (typeof TUITION_INSTALLMENTS)[number];

export const MILESTONE_LOCKED_CODE = "MILESTONE_LOCKED";
export const MILESTONE_LOCKED_MESSAGE = "Hoàn thành học phí lần 2 để mở khóa";

/**
 * Số tiền từng lần đóng. Phần lẻ dồn vào lần 2, nên đóng xong lần 1 không bao
 * giờ vượt nửa học phí và chặng 2 vẫn khóa.
 */
export function splitTuitionFee(
	tuitionFee: number,
): Record<TuitionInstallment, number> {
	const first = Math.floor(tuitionFee / 2);
	return { 1: first, 2: tuitionFee - first };
}

/** Giá trị cột `invoice.type` của hóa đơn lập theo lần đóng. */
export function installmentInvoiceType(
	installment: TuitionInstallment,
): string {
	return `Học phí lần ${installment}`;
}

/** Lần đóng của hóa đơn đã lưu; null = hóa đơn tự nhập số tiền. */
export function installmentOfInvoiceType(
	type: string,
): TuitionInstallment | null {
	return (
		TUITION_INSTALLMENTS.find((n) => installmentInvoiceType(n) === type) ?? null
	);
}

/** Chỉ xét tiền; việc giáo viên mở tay do nơi gọi xét riêng. */
export function isTuitionMilestoneLocked(input: {
	tuitionFee: number | null;
	paid: number;
}): boolean {
	const fee = input.tuitionFee ?? 0;
	return fee > 0 && input.paid * 2 <= fee;
}
