import type { EnrollmentPaymentStatus } from "@teacher-os/api/contracts";
import { Badge } from "@/components/ui/badge";

const PAYMENT_STATUS_LABEL: Record<EnrollmentPaymentStatus, string> = {
	paid: "Đã đóng phí",
	unpaid: "Chưa đóng phí",
};

/**
 * Nhãn đóng phí cho giáo viên đứng lớp: chỉ có trạng thái, không có số tiền.
 * Chưa có hóa đơn thì máy chủ không gửi trạng thái và nhãn không hiện, vì khi đó
 * không thể nói học viên đã đóng hay chưa.
 */
export function PaymentStatusBadge({
	status,
}: {
	status: EnrollmentPaymentStatus | undefined;
}) {
	if (!status) return null;
	return (
		<Badge
			variant={status === "paid" ? "success" : "warn"}
			dot
			data-testid="payment-status-badge"
		>
			{PAYMENT_STATUS_LABEL[status]}
		</Badge>
	);
}
