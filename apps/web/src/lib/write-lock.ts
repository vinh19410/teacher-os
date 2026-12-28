import { WRITE_LOCKED_ERROR } from "@teacher-os/api/contracts";
import { toast } from "sonner";
import { isHttpError } from "./kernel-load-state";

/** Máy chủ khóa ghi trong lúc dữ liệu của tài khoản được chuyển trung tâm. */
export const WRITE_LOCKED_STATUS = 423;
export const WRITE_LOCKED_CODE = WRITE_LOCKED_ERROR.code;
export const WRITE_LOCKED_MESSAGE =
	"Tài khoản của bạn đang được chuyển nên tạm thời chưa lưu được thay đổi. Bạn vẫn xem được mọi trang. Hãy giữ nguyên trang này và thử lại sau ít phút.";
/** Một id chung để nhiều lần ghi hỏng liên tiếp chỉ hiện một thông báo. */
export const WRITE_LOCKED_TOAST_ID = "write-locked";

/** Một số nơi gọi chỉ giữ mã lỗi trong `message`, nên nhận cả dạng đó. */
export function isWriteLockedError(error: unknown): boolean {
	return (
		(isHttpError(error) && error.status === WRITE_LOCKED_STATUS) ||
		(error instanceof Error && error.message === WRITE_LOCKED_CODE)
	);
}

export function notifyWriteLocked(): void {
	toast.error(WRITE_LOCKED_MESSAGE, {
		id: WRITE_LOCKED_TOAST_ID,
		duration: 12_000,
	});
}

/**
 * Mọi yêu cầu ghi đều có thể bị khóa, mà mỗi trang tự gọi `fetch` và tự báo lỗi
 * theo cách riêng. Theo dõi ở đây để trang nào cũng nói đúng lý do. Phản hồi được
 * trả nguyên vẹn nên nơi gọi vẫn xử lý lỗi và giữ bản nháp như cũ.
 */
export function installWriteLockNotice(
	target: Pick<typeof globalThis, "fetch"> = globalThis,
): () => void {
	const original = target.fetch;
	const observed: typeof fetch = async (...args) => {
		const response = await original.apply(target, args);
		if (response.status === WRITE_LOCKED_STATUS) notifyWriteLocked();
		return response;
	};
	target.fetch = observed;
	return () => {
		if (target.fetch === observed) target.fetch = original;
	};
}
