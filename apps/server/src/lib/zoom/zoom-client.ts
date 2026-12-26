import {
	isValidZoomHostUser,
	normalizeZoomHostUserInput,
	ZOOM_ERROR_CODES,
	type ZoomAccountLicenseType,
} from "@teacher-os/api/contracts";

export type FetchFn = typeof fetch;

export interface ZoomIntegrationErrorDetails {
	upstreamStatus?: number;
	zoomCode?: number;
	isDailyRateLimit?: boolean;
	isAuthError?: boolean;
	/** true khi Zoom trả 400/403 do thiếu OAuth scope (code 4711, 104 hoặc thông điệp scope). */
	isScopeMissing?: boolean;
}

export class ZoomIntegrationError extends Error {
	readonly code: (typeof ZOOM_ERROR_CODES)[keyof typeof ZOOM_ERROR_CODES];
	readonly status: number;
	readonly upstreamStatus?: number;
	readonly zoomCode?: number;
	readonly isDailyRateLimit?: boolean;
	readonly isAuthError?: boolean;
	readonly isScopeMissing?: boolean;

	constructor(
		code: (typeof ZOOM_ERROR_CODES)[keyof typeof ZOOM_ERROR_CODES],
		message: string,
		status: number,
		details?: ZoomIntegrationErrorDetails,
	) {
		super(message);
		this.name = "ZoomIntegrationError";
		this.code = code;
		this.status = status;
		this.upstreamStatus = details?.upstreamStatus;
		this.zoomCode = details?.zoomCode;
		this.isDailyRateLimit = details?.isDailyRateLimit;
		this.isAuthError = details?.isAuthError;
		this.isScopeMissing = details?.isScopeMissing;
	}
}

export interface ZoomAccountVerifyResult {
	ok: boolean;
	oauthOk: boolean;
	userCheckStatus: "verified" | "scope_missing" | "failed";
	zoomLicenseType: ZoomAccountLicenseType | null;
	hostEmail?: string | null;
	warning?: string | null;
	error?: string | null;
}

export interface ZoomMeetingInput {
	topic: string;
	agenda: string;
	dateISO: string;
	time: string;
	durMinutes: number;
}

export interface ZoomMeetingResult {
	meetingId: string;
	joinUrl: string;
}

export interface ZoomRecordingVideoFile {
	id: string;
	downloadUrl: string;
	fileSize?: number;
	recordingType?: string;
	mimeType: string;
}

export interface ZoomRecordingDownloadResult {
	body: ReadableStream<Uint8Array>;
	contentType: string;
	contentLength?: number;
}

export type ZoomRecordingResult =
	| {
			status: "ready";
			shareUrl: string;
			password: string | null;
			primaryFile: ZoomRecordingVideoFile | null;
			/** Buổi bị ghi thành nhiều đoạn: bản chính không thay được cả buổi. */
			hasMultipleSegments?: boolean;
			/** UUID chính xác của instance Zoom trả về từ GET /meetings/{id}/recordings. */
			instanceUuid?: string;
	  }
	| { status: "pending" }
	| { status: "missing" };

export interface ZoomLiveMeetingSummary {
	meetingId: string;
	uuid?: string;
	topic?: string;
	startTime?: string;
}

export interface ZoomEndMeetingResult {
	ended: boolean;
}

export interface ZoomClient {
	createMeeting(input: ZoomMeetingInput): Promise<ZoomMeetingResult>;
	updateMeeting(meetingId: string, input: ZoomMeetingInput): Promise<void>;
	deleteMeeting(meetingId: string): Promise<void>;
	getRecording(meetingId: string): Promise<ZoomRecordingResult>;
	downloadRecordingFile?(
		downloadUrl: string,
		opts?: { signal?: AbortSignal },
	): Promise<ZoomRecordingDownloadResult>;
	trashRecording?(meetingIdOrUuid: string): Promise<void>;
	verifyAccount?(): Promise<ZoomAccountVerifyResult>;
	listLiveMeetings?(): Promise<ZoomLiveMeetingSummary[]>;
	endMeeting?(meetingId: string): Promise<ZoomEndMeetingResult>;
}

export type FullZoomClient = Required<ZoomClient>;

export interface ZoomConfig {
	accountId?: string;
	clientId?: string;
	clientSecret?: string;
	hostUser?: string;
}

export function isZoomConfigured(cfg: ZoomConfig | undefined): boolean {
	return Boolean(
		cfg?.accountId?.trim() &&
			cfg?.clientId?.trim() &&
			cfg?.clientSecret?.trim(),
	);
}

const TOKEN_URL = "https://zoom.us/oauth/token";
const API_BASE = "https://api.zoom.us/v2";
const TOKEN_SKEW_MS = 60_000;
const MAX_DOWNLOAD_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
export const ZOOM_API_TIMEOUT_MS = 15_000;
export const ZOOM_DOWNLOAD_HOP_TIMEOUT_MS = 15_000;
export const ZOOM_LIST_LIVE_MAX_PAGES = 3;

function isZoomScopeMissingResponse(
	status: number,
	parsedErr: { code?: number; message: string },
): boolean {
	if (status !== 400 && status !== 403) return false;
	return (
		parsedErr.code === 4711 ||
		parsedErr.code === 104 ||
		/does not contain scopes|missing.*scope|insufficient.*scope|not authorized.*scope/i.test(
			parsedErr.message,
		)
	);
}

function isZoomMeetingNotLiveResponse(
	status: number,
	parsedErr: { code?: number; message: string },
): boolean {
	if (status === 404) return true;
	if (status !== 400 || isZoomScopeMissingResponse(status, parsedErr)) {
		return false;
	}
	return (
		parsedErr.code === 3000 ||
		parsedErr.code === 3001 ||
		parsedErr.code === 3018 ||
		/meeting (?:is not live|has already ended|has not started|not found)|does not exist/i.test(
			parsedErr.message,
		)
	);
}

/**
 * Zoom API yêu cầu double-URL-encode các meeting UUID có chứa `/`
 * (ở đầu, ở giữa, hoặc `//`), trong khi UUID không chứa `/` chỉ được
 * encode một lần (double-encode UUID thường gây lỗi 3001).
 */
export function encodeZoomMeetingIdentifier(idOrUuid: string): string {
	return idOrUuid.includes("/")
		? encodeURIComponent(encodeURIComponent(idOrUuid))
		: encodeURIComponent(idOrUuid);
}

function isAbortLikeError(err: unknown): boolean {
	if (!err || typeof err !== "object") return false;
	const name = (err as { name?: unknown }).name;
	return name === "AbortError" || name === "TimeoutError";
}

const RECORDING_TYPE_PRIORITY: Record<string, number> = {
	shared_screen_with_speaker_view: 0,
	shared_screen_with_gallery_view: 1,
	active_speaker: 2,
	gallery_view: 3,
	shared_screen: 4,
};

interface RawZoomRecordingFile {
	id?: string;
	status?: string;
	file_type?: string;
	file_extension?: string;
	file_size?: number;
	download_url?: string;
	recording_type?: string;
	recording_start?: string;
}

function isMp4File(f: RawZoomRecordingFile): boolean {
	return (
		(f.file_type ?? "").toUpperCase() === "MP4" ||
		(f.file_extension ?? "").toUpperCase() === "MP4"
	);
}

/**
 * Các bố cục (`recording_type`) của cùng một đoạn có chung `recording_start`.
 * Hai mốc bắt đầu khác nhau, hoặc một bố cục lặp lại, nghĩa là có nhiều đoạn.
 */
function hasMultipleMp4Segments(files: RawZoomRecordingFile[]): boolean {
	const starts = new Set<string>();
	const types = new Set<string>();
	for (const f of files) {
		if (!isMp4File(f)) continue;
		if (f.recording_start) starts.add(f.recording_start);
		const type = (f.recording_type ?? "").trim().toLowerCase();
		if (!type) continue;
		if (types.has(type)) return true;
		types.add(type);
	}
	return starts.size > 1;
}

function isZoomHostname(hostname: string): boolean {
	const lower = hostname.trim().toLowerCase().replace(/\.$/, "");
	return lower === "zoom.us" || lower.endsWith(".zoom.us");
}

function isDisallowedDownloadHost(url: URL): boolean {
	if (url.username || url.password) return true;
	// Trên HTTPS, WHATWG URL chuẩn hoá cổng mặc định :443 về chuỗi rỗng — từ chối cổng không chuẩn.
	if (url.port !== "") return true;
	const hostname = url.hostname.trim().toLowerCase().replace(/\.$/, "");
	if (!hostname.includes(".")) return true;
	if (
		hostname === "localhost" ||
		hostname.endsWith(".localhost") ||
		hostname.endsWith(".local") ||
		hostname.endsWith(".internal")
	) {
		return true;
	}
	// Chặn mọi IPv6 literal ([::1], [fe80::1], ...) và IPv4 literal (WHATWG URL chuẩn hóa cả hex/int/octal về dotted-quad).
	if (hostname.includes(":")) return true;
	if (/^\d+\.\d+\.\d+\.\d+$/.test(hostname)) return true;
	return false;
}

function selectPrimaryMp4File(
	files: RawZoomRecordingFile[],
): ZoomRecordingVideoFile | null {
	const candidates: Array<{
		file: ZoomRecordingVideoFile;
		priority: number;
		size: number;
	}> = [];

	for (const f of files) {
		if ((f.status ?? "").toLowerCase() !== "completed") continue;
		if (!isMp4File(f)) continue;
		const downloadUrl =
			typeof f.download_url === "string" ? f.download_url.trim() : "";
		if (!downloadUrl) continue;

		const rawType = (f.recording_type ?? "").trim();
		const priority = RECORDING_TYPE_PRIORITY[rawType.toLowerCase()] ?? 5;
		const size =
			typeof f.file_size === "number" &&
			Number.isFinite(f.file_size) &&
			f.file_size > 0
				? f.file_size
				: 0;

		candidates.push({
			priority,
			size,
			file: {
				id: typeof f.id === "string" ? f.id : "",
				downloadUrl,
				...(size > 0 ? { fileSize: size } : {}),
				...(rawType ? { recordingType: rawType } : {}),
				mimeType: "video/mp4",
			},
		});
	}

	if (candidates.length === 0) return null;
	candidates.sort((a, b) => a.priority - b.priority || b.size - a.size);
	return candidates[0]?.file ?? null;
}

const TOKEN_4711_REFRESH_COOLDOWN_MS = 60_000;
const tokenCache = new Map<string, { token: string; expiresAt: number }>();
const token4711RefreshAt = new Map<string, number>();

export function clearZoomTokenCache(): void {
	tokenCache.clear();
	token4711RefreshAt.clear();
}

/** Hash đồng bộ không đảo ngược của `clientSecret` để vô hiệu token cache ngay khi xoay secret. */
function secretCacheFingerprint(secret: string): string {
	let h1 = 0x811c9dc5;
	let h2 = 0x01000193;
	for (let i = 0; i < secret.length; i += 1) {
		const code = secret.charCodeAt(i);
		h1 ^= code;
		h1 = Math.imul(h1, 0x01000193) >>> 0;
		h2 ^= code + i;
		h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
	}
	return `${h1.toString(36)}-${h2.toString(36)}`;
}

function parseZoomError(
	res: Response,
	text: string,
): { code?: number; message: string } {
	let code: number | undefined;
	let message = "";
	try {
		const parsed = JSON.parse(text) as { code?: unknown; message?: unknown };
		if (typeof parsed.code === "number" && Number.isFinite(parsed.code)) {
			code = parsed.code;
		}
		if (typeof parsed.message === "string" && parsed.message) {
			message = parsed.message;
		}
	} catch {
		// body không phải JSON
	}
	return {
		...(code !== undefined ? { code } : {}),
		message: message || text.slice(0, 200) || res.statusText,
	};
}

export interface CreateZoomClientOptions {
	apiTimeoutMs?: number;
	downloadHopTimeoutMs?: number;
}

export function createZoomClient(
	cfg: ZoomConfig,
	fetchFn: FetchFn = fetch,
	opts?: CreateZoomClientOptions,
): FullZoomClient {
	if (!isZoomConfigured(cfg)) {
		throw new ZoomIntegrationError(
			ZOOM_ERROR_CODES.NOT_CONFIGURED,
			"Chưa cấu hình Zoom (ZOOM_ACCOUNT_ID / ZOOM_CLIENT_ID / ZOOM_CLIENT_SECRET).",
			503,
		);
	}
	const apiTimeoutMs = opts?.apiTimeoutMs ?? ZOOM_API_TIMEOUT_MS;
	const downloadHopTimeoutMs =
		opts?.downloadHopTimeoutMs ?? ZOOM_DOWNLOAD_HOP_TIMEOUT_MS;
	const accountId = (cfg.accountId as string).trim();
	const clientId = (cfg.clientId as string).trim();
	const clientSecret = (cfg.clientSecret as string).trim();
	const normalizedHostUser = normalizeZoomHostUserInput(cfg.hostUser);
	const hostUser = encodeURIComponent(normalizedHostUser);
	const cacheKey = `${accountId}:${clientId}:${secretCacheFingerprint(clientSecret)}`;

	async function withApiTimeout<T>(
		fn: (signal: AbortSignal) => Promise<T>,
		timeoutMessage: string,
	): Promise<T> {
		const controller = new AbortController();
		const timer = setTimeout(
			() => controller.abort(new Error("zoom-api-timeout")),
			apiTimeoutMs,
		);
		try {
			return await fn(controller.signal);
		} catch (err) {
			if (isAbortLikeError(err) || controller.signal.aborted) {
				throw new ZoomIntegrationError(
					ZOOM_ERROR_CODES.API_ERROR,
					timeoutMessage,
					504,
				);
			}
			throw err;
		} finally {
			clearTimeout(timer);
		}
	}

	async function getToken(
		forceRefresh = false,
	): Promise<{ token: string; fromCache: boolean }> {
		if (!forceRefresh) {
			const cached = tokenCache.get(cacheKey);
			if (cached && cached.expiresAt - TOKEN_SKEW_MS > Date.now()) {
				return { token: cached.token, fromCache: true };
			}
		}
		const url = `${TOKEN_URL}?grant_type=account_credentials&account_id=${encodeURIComponent(accountId)}`;
		return withApiTimeout(async (signal) => {
			const res = await fetchFn(url, {
				method: "POST",
				signal,
				headers: {
					Authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}`,
				},
			});
			if (!res.ok) {
				const parsedErr = parseZoomError(res, await res.text());
				const isAuthError =
					res.status === 400 || res.status === 401 || res.status === 403;
				throw new ZoomIntegrationError(
					ZOOM_ERROR_CODES.API_ERROR,
					`Zoom API lỗi ${res.status}: ${parsedErr.message}`,
					502,
					{
						upstreamStatus: res.status,
						...(parsedErr.code !== undefined
							? { zoomCode: parsedErr.code }
							: {}),
						...(isAuthError ? { isAuthError: true } : {}),
					},
				);
			}
			const body = (await res.json()) as {
				access_token?: string;
				expires_in?: number;
			};
			if (!body.access_token) {
				throw new ZoomIntegrationError(
					ZOOM_ERROR_CODES.API_ERROR,
					"Zoom API lỗi: phản hồi token không hợp lệ.",
					502,
				);
			}
			tokenCache.set(cacheKey, {
				token: body.access_token,
				expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000,
			});
			return { token: body.access_token, fromCache: false };
		}, "Zoom OAuth quá thời gian phản hồi.");
	}

	async function send(
		path: string,
		init: RequestInit,
		signal?: AbortSignal,
	): Promise<{ res: Response; fromCache: boolean }> {
		const { token, fromCache } = await getToken();
		const res = await fetchFn(`${API_BASE}${path}`, {
			...init,
			...(signal ? { signal } : {}),
			headers: {
				Authorization: `Bearer ${token}`,
				"Content-Type": "application/json",
			},
		});
		return { res, fromCache };
	}

	// Trả về Response; 404 do caller tự xử lý khi allow404=true, các lỗi khác ném ở đây.
	async function zoomFetch(
		path: string,
		init: RequestInit,
		allow404 = false,
		opts?: {
			mapUserNotFoundToInvalidConfig?: boolean;
			isIdempotentError?: (
				status: number,
				parsedErr: { code?: number; message: string },
			) => boolean;
		},
	): Promise<Response> {
		return withApiTimeout(async (signal) => {
			let { res, fromCache } = await send(path, init, signal);
			if (res.status === 401) {
				tokenCache.delete(cacheKey);
				({ res, fromCache } = await send(path, init, signal));
			}
			if (res.ok || (allow404 && res.status === 404)) return res;
			let text = await res.text();
			let parsedErr = parseZoomError(res, text);
			const last4711Refresh = token4711RefreshAt.get(cacheKey);
			// Zoom trả code 4711 kèm HTTP 400/403 khi token cache cũ chưa có scope mới vừa bật;
			// chỉ làm mới 1 lần nếu token lấy từ cache và đã qua cooldown 60s để tránh thrashing OAuth.
			if (
				parsedErr.code === 4711 &&
				fromCache &&
				(last4711Refresh === undefined ||
					Date.now() - last4711Refresh >= TOKEN_4711_REFRESH_COOLDOWN_MS)
			) {
				token4711RefreshAt.set(cacheKey, Date.now());
				tokenCache.delete(cacheKey);
				({ res, fromCache } = await send(path, init, signal));
				if (res.ok || (allow404 && res.status === 404)) return res;
				text = await res.text();
				parsedErr = parseZoomError(res, text);
			}
			if (opts?.isIdempotentError?.(res.status, parsedErr)) {
				return res;
			}
			const scopeMissing = isZoomScopeMissingResponse(res.status, parsedErr);
			const errDetails: ZoomIntegrationErrorDetails = {
				upstreamStatus: res.status,
				...(parsedErr.code !== undefined ? { zoomCode: parsedErr.code } : {}),
				...(res.status === 401 ? { isAuthError: true } : {}),
				...(scopeMissing ? { isScopeMissing: true } : {}),
			};
			if (res.status === 429) {
				if (/daily/i.test(text)) {
					throw new ZoomIntegrationError(
						ZOOM_ERROR_CODES.RATE_LIMITED,
						"Zoom đã chạm giới hạn 100 lần tạo/sửa meeting trong ngày. Thử lại sau 07:00 sáng (giờ VN).",
						429,
						{ ...errDetails, isDailyRateLimit: true },
					);
				}
				throw new ZoomIntegrationError(
					ZOOM_ERROR_CODES.RATE_LIMITED,
					"Zoom đang giới hạn tần suất gọi API, thử lại sau ít phút.",
					429,
					errDetails,
				);
			}
			if (
				opts?.mapUserNotFoundToInvalidConfig &&
				res.status === 404 &&
				(parsedErr.code === 1001 ||
					/user does not exist/i.test(parsedErr.message))
			) {
				console.warn("[zoom] host user does not exist on Zoom", {
					status: res.status,
					zoomCode: parsedErr.code,
					message: parsedErr.message,
				});
				throw new ZoomIntegrationError(
					ZOOM_ERROR_CODES.INVALID_CONFIG,
					'Tài khoản Zoom host (ZOOM_HOST_USER) không tồn tại trên Zoom. Liên hệ quản trị để kiểm tra lại "me", email tài khoản Zoom hoặc Zoom User ID (không dùng tên hiển thị).',
					502,
					errDetails,
				);
			}
			throw new ZoomIntegrationError(
				ZOOM_ERROR_CODES.API_ERROR,
				`Zoom API lỗi ${res.status}: ${parsedErr.message}`,
				502,
				errDetails,
			);
		}, "Zoom API quá thời gian phản hồi.");
	}

	function meetingBody(input: ZoomMeetingInput) {
		return JSON.stringify({
			topic: input.topic.slice(0, 200),
			agenda: input.agenda,
			type: 2,
			start_time: `${input.dateISO}T${input.time}:00`,
			timezone: "Asia/Ho_Chi_Minh",
			duration: input.durMinutes,
			settings: {
				auto_recording: "cloud",
				join_before_host: true,
				jbh_time: 0,
				waiting_room: false,
				meeting_authentication: false,
			},
		});
	}

	return {
		async createMeeting(input) {
			if (!isValidZoomHostUser(normalizedHostUser)) {
				throw new ZoomIntegrationError(
					ZOOM_ERROR_CODES.INVALID_CONFIG,
					'Cấu hình ZOOM_HOST_USER không hợp lệ. Liên hệ quản trị để đặt "me", email tài khoản Zoom hoặc Zoom User ID (không dùng tên hiển thị).',
					503,
				);
			}
			const res = await zoomFetch(
				`/users/${hostUser}/meetings`,
				{
					method: "POST",
					body: meetingBody(input),
				},
				false,
				{ mapUserNotFoundToInvalidConfig: true },
			);
			const body = (await res.json()) as { id: number; join_url: string };
			return { meetingId: String(body.id), joinUrl: body.join_url };
		},
		async updateMeeting(meetingId, input) {
			await zoomFetch(`/meetings/${encodeURIComponent(meetingId)}`, {
				method: "PATCH",
				body: meetingBody(input),
			});
		},
		async deleteMeeting(meetingId) {
			await zoomFetch(
				`/meetings/${encodeURIComponent(meetingId)}`,
				{ method: "DELETE" },
				true,
			);
		},
		async getRecording(meetingId) {
			const res = await zoomFetch(
				`/meetings/${encodeURIComponent(meetingId)}/recordings`,
				{ method: "GET" },
				true,
			);
			if (res.status === 404) return { status: "missing" };
			const body = (await res.json()) as {
				uuid?: string;
				share_url?: string;
				password?: string;
				recording_files?: RawZoomRecordingFile[];
			};
			const instanceUuid =
				typeof body.uuid === "string" && body.uuid.trim()
					? body.uuid.trim()
					: undefined;
			const files = body.recording_files ?? [];
			const primaryFile = selectPrimaryMp4File(files);
			const hasProcessing = files.some(
				(f) => (f.status ?? "").toLowerCase() === "processing",
			);
			const hasProcessingMp4 = files.some((f) => {
				if ((f.status ?? "").toLowerCase() !== "processing") return false;
				const ft = (f.file_type ?? "").trim().toUpperCase();
				const ext = (f.file_extension ?? "").trim().toUpperCase();
				return ft === "MP4" || ext === "MP4" || (!ft && !ext);
			});
			const hasCompletedAny = files.some(
				(f) => (f.status ?? "").toLowerCase() === "completed",
			);

			// Còn đoạn MP4 đang xử lý (tránh chọn nhầm đoạn ngắn xong trước rồi Trash cả buổi),
			// hoặc chưa có MP4 hoàn tất mà Zoom vẫn đang xử lý file khác (vd M4A xong trước MP4) → chờ tiếp.
			if (hasProcessingMp4 || (!primaryFile && hasProcessing)) {
				return { status: "pending" };
			}
			if (
				primaryFile ||
				(hasCompletedAny && !hasProcessing && body.share_url)
			) {
				return {
					status: "ready",
					shareUrl: body.share_url ?? "",
					password: body.password || null,
					primaryFile,
					...(hasMultipleMp4Segments(files)
						? { hasMultipleSegments: true }
						: {}),
					...(instanceUuid ? { instanceUuid } : {}),
				};
			}
			return { status: "pending" };
		},
		async downloadRecordingFile(downloadUrl, dlOpts) {
			if (dlOpts?.signal?.aborted) {
				throw new ZoomIntegrationError(
					ZOOM_ERROR_CODES.API_ERROR,
					"Tải recording từ Zoom quá thời gian chờ.",
					504,
				);
			}
			let currentUrl: URL;
			try {
				currentUrl = new URL(downloadUrl);
			} catch {
				throw new ZoomIntegrationError(
					ZOOM_ERROR_CODES.API_ERROR,
					"URL tải recording Zoom không hợp lệ.",
					502,
				);
			}
			if (
				currentUrl.protocol !== "https:" ||
				isDisallowedDownloadHost(currentUrl) ||
				!isZoomHostname(currentUrl.hostname)
			) {
				throw new ZoomIntegrationError(
					ZOOM_ERROR_CODES.API_ERROR,
					"URL tải recording không thuộc miền zoom.us hợp lệ.",
					502,
				);
			}

			let retried401 = false;
			let finalRes: Response | null = null;

			for (let hop = 0; hop <= MAX_DOWNLOAD_REDIRECTS; ) {
				const onZoomHost = isZoomHostname(currentUrl.hostname);
				const headers: Record<string, string> = {};
				if (onZoomHost) {
					headers.Authorization = `Bearer ${(await getToken()).token}`;
				}
				const hopTimeoutController = new AbortController();
				const hopTimer = setTimeout(
					() =>
						hopTimeoutController.abort(new Error("zoom-download-hop-timeout")),
					downloadHopTimeoutMs,
				);
				// Giữ parentSignal nối xuyên suốt vào fetch/stream mà không detach sau khi nhận headers.
				const hopSignal = dlOpts?.signal
					? AbortSignal.any([dlOpts.signal, hopTimeoutController.signal])
					: hopTimeoutController.signal;

				let res: Response;
				try {
					res = await fetchFn(currentUrl.toString(), {
						method: "GET",
						redirect: "manual",
						signal: hopSignal,
						headers,
					});
				} catch (err) {
					clearTimeout(hopTimer);
					if (
						isAbortLikeError(err) ||
						dlOpts?.signal?.aborted ||
						hopTimeoutController.signal.aborted
					) {
						throw new ZoomIntegrationError(
							ZOOM_ERROR_CODES.API_ERROR,
							"Tải recording từ Zoom quá thời gian chờ.",
							504,
						);
					}
					throw err;
				}
				clearTimeout(hopTimer);

				if (res.status === 401 && hop === 0 && onZoomHost && !retried401) {
					await res.body?.cancel().catch(() => {});
					tokenCache.delete(cacheKey);
					retried401 = true;
					continue;
				}

				if (REDIRECT_STATUSES.has(res.status)) {
					await res.body?.cancel().catch(() => {});
					if (hop >= MAX_DOWNLOAD_REDIRECTS) {
						throw new ZoomIntegrationError(
							ZOOM_ERROR_CODES.API_ERROR,
							"Zoom chuyển hướng tải recording quá số lần cho phép.",
							502,
						);
					}
					const location = res.headers.get("location")?.trim();
					if (!location) {
						throw new ZoomIntegrationError(
							ZOOM_ERROR_CODES.API_ERROR,
							"Phản hồi chuyển hướng tải recording từ Zoom thiếu Location.",
							502,
						);
					}
					let nextUrl: URL;
					try {
						nextUrl = new URL(location, currentUrl);
					} catch {
						throw new ZoomIntegrationError(
							ZOOM_ERROR_CODES.API_ERROR,
							"URL chuyển hướng tải recording từ Zoom không hợp lệ.",
							502,
						);
					}
					if (
						nextUrl.protocol !== "https:" ||
						isDisallowedDownloadHost(nextUrl)
					) {
						throw new ZoomIntegrationError(
							ZOOM_ERROR_CODES.API_ERROR,
							"Từ chối chuyển hướng tải recording sang địa chỉ không hợp lệ hoặc không dùng HTTPS.",
							502,
						);
					}
					currentUrl = nextUrl;
					hop += 1;
					continue;
				}

				finalRes = res;
				break;
			}

			if (!finalRes) {
				throw new ZoomIntegrationError(
					ZOOM_ERROR_CODES.API_ERROR,
					"Không nhận được phản hồi tải recording từ Zoom.",
					502,
				);
			}

			if (!finalRes.ok) {
				const text = await finalRes.text().catch(() => "");
				const parsedErr = parseZoomError(finalRes, text);
				const errDetails: ZoomIntegrationErrorDetails = {
					upstreamStatus: finalRes.status,
					...(parsedErr.code !== undefined ? { zoomCode: parsedErr.code } : {}),
				};
				if (finalRes.status === 429) {
					throw new ZoomIntegrationError(
						ZOOM_ERROR_CODES.RATE_LIMITED,
						"Zoom đang giới hạn tần suất tải recording, thử lại sau ít phút.",
						429,
						errDetails,
					);
				}
				throw new ZoomIntegrationError(
					ZOOM_ERROR_CODES.API_ERROR,
					`Tải recording từ Zoom lỗi ${finalRes.status}: ${parsedErr.message}`,
					502,
					errDetails,
				);
			}

			const rawContentType = (
				finalRes.headers.get("content-type") ?? ""
			).trim();
			const baseMediaType =
				rawContentType.split(";")[0]?.trim().toLowerCase() ?? "";
			const isAllowedDownloadMime =
				!baseMediaType ||
				baseMediaType === "application/octet-stream" ||
				baseMediaType === "binary/octet-stream" ||
				(baseMediaType.startsWith("video/") &&
					baseMediaType.length > "video/".length);
			if (!isAllowedDownloadMime) {
				await finalRes.body?.cancel().catch(() => {});
				throw new ZoomIntegrationError(
					ZOOM_ERROR_CODES.API_ERROR,
					`Zoom trả về ${baseMediaType} thay vì file video MP4 (kiểm tra quyền tải recording hoặc phạm vi OAuth).`,
					502,
				);
			}

			if (!finalRes.body) {
				throw new ZoomIntegrationError(
					ZOOM_ERROR_CODES.API_ERROR,
					"Phản hồi tải recording từ Zoom không có dữ liệu video.",
					502,
				);
			}

			// Nếu upstream nén bằng Content-Encoding (vd gzip), runtime giải nén trong suốt
			// khiến độ dài byte thực của stream lệch khỏi Content-Length → đi qua multipart.
			const rawEncoding =
				finalRes.headers.get("content-encoding")?.trim().toLowerCase() ?? "";
			const hasIdentityEncoding = !rawEncoding || rawEncoding === "identity";
			const rawLength = finalRes.headers.get("content-length")?.trim();
			let contentLength: number | undefined;
			if (hasIdentityEncoding && rawLength && /^\d+$/.test(rawLength)) {
				const parsed = Number.parseInt(rawLength, 10);
				if (Number.isSafeInteger(parsed) && parsed > 0) {
					contentLength = parsed;
				}
			}

			const contentType =
				!baseMediaType ||
				baseMediaType === "application/octet-stream" ||
				baseMediaType === "binary/octet-stream"
					? "video/mp4"
					: baseMediaType;

			return {
				body: finalRes.body,
				contentType,
				...(contentLength !== undefined ? { contentLength } : {}),
			};
		},
		async trashRecording(meetingIdOrUuid) {
			const res = await zoomFetch(
				`/meetings/${encodeZoomMeetingIdentifier(meetingIdOrUuid)}/recordings?action=trash`,
				{ method: "DELETE" },
				true,
			);
			if (res.status === 404) {
				const text = await res.text().catch(() => "");
				const parsed = parseZoomError(res, text);
				if (parsed.code !== 3301) {
					console.warn(
						"[zoom] trashRecording returned 404 with non-3301 code",
						{
							target: meetingIdOrUuid,
							zoomCode: parsed.code,
							message: parsed.message,
						},
					);
				}
			}
		},
		async listLiveMeetings() {
			if (!isValidZoomHostUser(normalizedHostUser)) {
				throw new ZoomIntegrationError(
					ZOOM_ERROR_CODES.INVALID_CONFIG,
					'Cấu hình ZOOM_HOST_USER không hợp lệ. Liên hệ quản trị để đặt "me", email tài khoản Zoom hoặc Zoom User ID (không dùng tên hiển thị).',
					503,
				);
			}
			const byId = new Map<string, ZoomLiveMeetingSummary>();
			const seenTokens = new Set<string>();
			let nextPageToken = "";

			for (let page = 0; page < ZOOM_LIST_LIVE_MAX_PAGES; page += 1) {
				const tokenQuery = nextPageToken
					? `&next_page_token=${encodeURIComponent(nextPageToken)}`
					: "";
				const res = await zoomFetch(
					`/users/${hostUser}/meetings?type=live&page_size=300${tokenQuery}`,
					{ method: "GET" },
					false,
					{ mapUserNotFoundToInvalidConfig: true },
				);
				const body = (await res.json()) as {
					next_page_token?: unknown;
					meetings?: Array<{
						id?: unknown;
						uuid?: unknown;
						topic?: unknown;
						start_time?: unknown;
					}>;
				};
				for (const item of body.meetings ?? []) {
					let meetingId = "";
					if (typeof item.id === "number" && Number.isFinite(item.id)) {
						meetingId = String(item.id).trim();
					} else if (typeof item.id === "string") {
						meetingId = item.id.trim();
					}
					if (!meetingId || byId.has(meetingId)) continue;
					const uuid =
						typeof item.uuid === "string" && item.uuid.trim()
							? item.uuid.trim()
							: undefined;
					const topic =
						typeof item.topic === "string" && item.topic.trim()
							? item.topic.trim()
							: undefined;
					const startTime =
						typeof item.start_time === "string" && item.start_time.trim()
							? item.start_time.trim()
							: undefined;
					byId.set(meetingId, {
						meetingId,
						...(uuid ? { uuid } : {}),
						...(topic ? { topic } : {}),
						...(startTime ? { startTime } : {}),
					});
				}
				const rawNext =
					typeof body.next_page_token === "string"
						? body.next_page_token.trim()
						: "";
				if (!rawNext || seenTokens.has(rawNext)) break;
				if (page === ZOOM_LIST_LIVE_MAX_PAGES - 1) {
					console.warn("[zoom] listLiveMeetings truncated at max pages", {
						maxPages: ZOOM_LIST_LIVE_MAX_PAGES,
					});
					break;
				}
				seenTokens.add(rawNext);
				nextPageToken = rawNext;
			}

			return [...byId.values()];
		},
		async endMeeting(meetingId) {
			const trimmedId = meetingId.trim();
			if (!trimmedId) {
				return { ended: false };
			}
			const res = await zoomFetch(
				`/meetings/${encodeZoomMeetingIdentifier(trimmedId)}/status`,
				{
					method: "PUT",
					body: JSON.stringify({ action: "end" }),
				},
				false,
				{ isIdempotentError: isZoomMeetingNotLiveResponse },
			);
			return { ended: res.ok };
		},
		async verifyAccount() {
			if (!isValidZoomHostUser(normalizedHostUser)) {
				return {
					ok: false,
					oauthOk: false,
					userCheckStatus: "failed",
					zoomLicenseType: null,
					error:
						'Host User không hợp lệ. Chỉ chấp nhận "me", email tài khoản Zoom hoặc Zoom User ID.',
				};
			}
			let freshToken: string;
			try {
				freshToken = (await getToken(true)).token;
			} catch (err) {
				return {
					ok: false,
					oauthOk: false,
					userCheckStatus: "failed",
					zoomLicenseType: null,
					error:
						err instanceof Error
							? err.message
							: "Xác thực OAuth Zoom thất bại.",
				};
			}
			try {
				const res = await withApiTimeout(
					(signal) =>
						fetchFn(`${API_BASE}/users/${hostUser}`, {
							method: "GET",
							signal,
							headers: {
								Authorization: `Bearer ${freshToken}`,
								"Content-Type": "application/json",
							},
						}),
					"Zoom API quá thời gian phản hồi.",
				);
				if (res.ok) {
					const body = (await res.json().catch(() => ({}))) as {
						type?: unknown;
						email?: unknown;
					};
					const licenseType: ZoomAccountLicenseType =
						body.type === 2
							? "licensed"
							: body.type === 1
								? "basic"
								: body.type === 3
									? "on_prem"
									: "unknown";
					const hostEmail = typeof body.email === "string" ? body.email : null;
					return {
						ok: true,
						oauthOk: true,
						userCheckStatus: "verified",
						zoomLicenseType: licenseType,
						hostEmail,
						warning:
							licenseType === "basic"
								? "Tài khoản này là gói Zoom Basic (giới hạn 40 phút và không hỗ trợ cloud recording). Hãy kiểm tra lại gói Workspace Pro."
								: null,
					};
				}
				const text = await res.text().catch(() => "");
				const parsed = parseZoomError(res, text);
				if (
					(res.status === 400 || res.status === 403) &&
					(parsed.code === 4711 || /scope|permission/i.test(parsed.message))
				) {
					return {
						ok: true,
						oauthOk: true,
						userCheckStatus: "scope_missing",
						zoomLicenseType: "unknown",
						warning:
							"Xác thực OAuth thành công, nhưng app Zoom chưa bật quyền đọc user (user:read:user:admin) nên chưa kiểm tra được gói Pro/Basic.",
					};
				}
				if (
					res.status === 404 &&
					(parsed.code === 1001 || /user does not exist/i.test(parsed.message))
				) {
					return {
						ok: false,
						oauthOk: true,
						userCheckStatus: "failed",
						zoomLicenseType: null,
						error:
							'Tài khoản Zoom host (ZOOM_HOST_USER) không tồn tại trên Zoom. Kiểm tra lại "me", email tài khoản hoặc Zoom User ID.',
					};
				}
				return {
					ok: false,
					oauthOk: true,
					userCheckStatus: "failed",
					zoomLicenseType: null,
					error: `Zoom API lỗi ${res.status}: ${parsed.message}`,
				};
			} catch (err) {
				return {
					ok: false,
					oauthOk: true,
					userCheckStatus: "failed",
					zoomLicenseType: null,
					error:
						err instanceof Error
							? err.message
							: "Không kiểm tra được thông tin user trên Zoom.",
				};
			}
		},
	};
}
