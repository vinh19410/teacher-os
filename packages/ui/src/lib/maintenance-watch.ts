import {
	MAINTENANCE_CODE,
	MAINTENANCE_OFF,
	MAINTENANCE_STATUS_PATH,
	type MaintenanceStatus,
	maintenanceStatusSchema,
} from "@teacher-os/api/maintenance-contracts";

/** Chu kỳ hỏi lại khi đang mở và khi đang bảo trì. */
export const MAINTENANCE_POLL_OPEN_MS = 60_000;
export const MAINTENANCE_POLL_ACTIVE_MS = 15_000;
const CHECK_TIMEOUT_MS = 10_000;

export interface MaintenanceSnapshot extends MaintenanceStatus {
	/** Đã bảo trì từ lúc mở trang, nên app bên dưới chưa tải được gì. */
	sinceStart: boolean;
}

export interface MaintenanceWatch {
	getSnapshot(): MaintenanceSnapshot;
	isActive(): boolean;
	subscribe(listener: () => void): () => void;
	/** Hỏi máy chủ ngay. Không hỏi được thì giữ nguyên trạng thái đang biết. */
	check(): Promise<void>;
	/** Theo dõi mọi `fetch` và hỏi lại theo chu kỳ; trả về hàm dừng. */
	start(
		apiBaseUrl: string,
		target?: Pick<typeof globalThis, "fetch">,
	): () => void;
}

export function createMaintenanceWatch(): MaintenanceWatch {
	const listeners = new Set<() => void>();
	let snapshot: MaintenanceSnapshot = { ...MAINTENANCE_OFF, sinceStart: false };
	let statusUrl: string | null = null;
	let checkedOnce = false;
	/** Số lần máy chủ từ chối vì bảo trì; câu trả lời hỏi trước đó đã cũ. */
	let refusals = 0;
	let timer: ReturnType<typeof setTimeout> | undefined;

	const plan = () => {
		clearTimeout(timer);
		if (!statusUrl) return;
		timer = setTimeout(
			() => {
				if (document.visibilityState === "hidden") plan();
				else void check();
			},
			snapshot.enabled ? MAINTENANCE_POLL_ACTIVE_MS : MAINTENANCE_POLL_OPEN_MS,
		);
	};

	const apply = ({ enabled, startsAt, endsAt }: MaintenanceStatus) => {
		if (
			enabled === snapshot.enabled &&
			startsAt === snapshot.startsAt &&
			endsAt === snapshot.endsAt
		) {
			return;
		}
		snapshot = {
			enabled,
			startsAt,
			endsAt,
			sinceStart:
				enabled && (snapshot.enabled ? snapshot.sinceStart : !checkedOnce),
		};
		plan();
		for (const listener of [...listeners]) listener();
	};

	async function check(): Promise<void> {
		if (!statusUrl) return;
		const refusalsBefore = refusals;
		// `AbortSignal.timeout` không có trên iOS 15; thiếu nó thì trang không bao giờ mở lại.
		const abort = new AbortController();
		const abortTimer = setTimeout(() => abort.abort(), CHECK_TIMEOUT_MS);
		try {
			const response = await fetch(statusUrl, {
				cache: "no-store",
				// Máy chủ cần biết ai đang hỏi: tài khoản thử vẫn được vào xem.
				credentials: "include",
				signal: abort.signal,
			});
			if (!response.ok) return;
			const status = maintenanceStatusSchema.parse(await response.json());
			if (status.enabled || refusals === refusalsBefore) apply(status);
		} catch {
			// Mất mạng hoặc máy chủ đang khởi động lại: lần hỏi sau sẽ rõ.
		} finally {
			clearTimeout(abortTimer);
			// Kể cả khi hỏi lỗi: từ đây người dùng có thể đã nhập dở, không được tải lại.
			checkedOnce = true;
			plan();
		}
	}

	async function readRefusal(response: Response): Promise<void> {
		try {
			const body: unknown = await response.json();
			if (
				!body ||
				typeof body !== "object" ||
				!("code" in body) ||
				body.code !== MAINTENANCE_CODE
			) {
				return;
			}
			// Tài khoản thử chỉ bị từ chối thao tác ghi, phần đang xem vẫn dùng được.
			if ("readOnly" in body && body.readOnly === true) return;
			const status = maintenanceStatusSchema.parse({ ...body, enabled: true });
			refusals += 1;
			apply(status);
		} catch {
			// 503 của tính năng khác hoặc của hạ tầng, không phải bảo trì.
		}
	}

	return {
		getSnapshot: () => snapshot,
		isActive: () => snapshot.enabled,
		subscribe(listener) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		check,
		start(apiBaseUrl, target = globalThis) {
			const original = target.fetch;
			const observed: typeof fetch = async (...args) => {
				const response = await original.apply(target, args);
				// Phản hồi được trả nguyên vẹn; chỉ bản sao bị đọc.
				if (response.status === 503) void readRefusal(response.clone());
				return response;
			};
			target.fetch = observed;
			statusUrl = `${apiBaseUrl}${MAINTENANCE_STATUS_PATH}`;
			const onVisible = () => {
				if (document.visibilityState === "visible") void check();
			};
			document.addEventListener("visibilitychange", onVisible);
			void check();
			return () => {
				document.removeEventListener("visibilitychange", onVisible);
				statusUrl = null;
				clearTimeout(timer);
				if (target.fetch === observed) target.fetch = original;
			};
		},
	};
}

/** Bản dùng chung của cả app; `main.tsx` gọi `start` một lần. */
export const maintenanceWatch = createMaintenanceWatch();
