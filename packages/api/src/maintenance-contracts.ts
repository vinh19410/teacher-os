import { z } from "zod";

/** Mã trong phản hồi 503 khi LMS đang bảo trì; các lỗi 503 khác không mang mã này. */
export const MAINTENANCE_CODE = "MAINTENANCE";

/** Địa chỉ công khai để app hỏi trạng thái; nằm ngoài `/api` nên không bao giờ bị chặn. */
export const MAINTENANCE_STATUS_PATH = "/public/maintenance";

/** Khoảng giờ báo cho người dùng. Chỉ để hiển thị, không tự bật hay tắt bảo trì. */
export const maintenanceWindowSchema = z
	.object({
		startsAt: z.string().datetime(),
		endsAt: z.string().datetime(),
	})
	.strict()
	.refine((value) => Date.parse(value.endsAt) > Date.parse(value.startsAt), {
		message: "Giờ dự kiến xong phải sau giờ bắt đầu.",
		path: ["endsAt"],
	});
export type MaintenanceWindow = z.infer<typeof maintenanceWindowSchema>;

export const maintenanceStatusSchema = z.object({
	enabled: z.boolean(),
	startsAt: z.string().nullable(),
	endsAt: z.string().nullable(),
});
export type MaintenanceStatus = z.infer<typeof maintenanceStatusSchema>;

export const MAINTENANCE_OFF: MaintenanceStatus = {
	enabled: false,
	startsAt: null,
	endsAt: null,
};

/**
 * Đánh dấu tài khoản thử: đang bảo trì nhưng người này được vào xem, còn mọi thao
 * tác ghi vẫn bị từ chối. Vắng mặt với tất cả người khác.
 */
export interface MaintenanceReadOnlyMark {
	readOnly?: true;
}

/** Trả lời của `MAINTENANCE_STATUS_PATH`; tài khoản thử nhận `enabled: false`. */
export type PublicMaintenanceStatus = MaintenanceStatus &
	MaintenanceReadOnlyMark;

export interface AdminMaintenanceResponse {
	/** Giữ giờ của lần bật gần nhất kể cả khi đang tắt. */
	maintenance: MaintenanceStatus & { updatedAt: string | null };
}

export type MaintenanceErrorBody = {
	error: string;
	code: typeof MAINTENANCE_CODE;
} & Pick<MaintenanceStatus, "startsAt" | "endsAt"> &
	MaintenanceReadOnlyMark;

const VIETNAM_OFFSET_MS = 7 * 60 * 60 * 1000;

/** `yyyy-mm-ddThh:mm` theo giờ Việt Nam, đúng dạng của ô `datetime-local`. */
export function toVietnamDateTimeInput(date: Date): string {
	return new Date(date.getTime() + VIETNAM_OFFSET_MS)
		.toISOString()
		.slice(0, 16);
}

/** Đọc giá trị ô `datetime-local` là giờ Việt Nam; `null` khi trống hoặc sai dạng. */
export function fromVietnamDateTimeInput(value: string): string | null {
	const ms = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)
		? Date.parse(`${value}:00+07:00`)
		: Number.NaN;
	return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

/** `22:30, 30/12/2026` theo giờ Việt Nam. */
export function formatMaintenanceTime(iso: string): string {
	const [day = "", time = ""] = toVietnamDateTimeInput(new Date(iso)).split(
		"T",
	);
	return `${time}, ${day.split("-").reverse().join("/")}`;
}
