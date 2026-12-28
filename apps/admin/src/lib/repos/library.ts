import { keepPreviousData, queryOptions } from "@tanstack/react-query";
import {
	type AdminLibraryExerciseAudioResponse,
	type AdminLibraryExerciseImageResponse,
	type AdminLibraryExerciseUpdateResponse,
	ASSIGNMENT_IMAGE_UPLOAD_MAX_BYTES,
	EXERCISE_IMAGE_ERROR_CODES,
	type LibraryExerciseView,
	type StudyPackDetailView,
	type StudyPackSummaryView,
} from "@teacher-os/api/contracts";
import { resolveLibraryAudioMimeType } from "@teacher-os/api/lib/quiz-media";
import { resolveVocabImageMimeType } from "@teacher-os/api/lib/vocab-media";
import {
	LIBRARY_AUDIO_MAX_BYTES,
	type LibraryPartAudio,
	type LibraryPartDto,
	type LibraryPartIssue,
	type LibrarySkill,
	type LibraryTestCreate,
	type LibraryTestDetail,
	type LibraryTestFacetsResponse,
	type LibraryTestListItem,
	type LibraryTestListPageResponse,
	type LibraryTestPageSize,
	type LibraryTestUpdate,
	libraryPartDtoSchema,
	libraryPartUpsertSchema,
	libraryTestCreateSchema,
	libraryTestDetailSchema,
	libraryTestFacetsResponseSchema,
	libraryTestListItemSchema,
	libraryTestListPageResponseSchema,
	libraryTestUpdateSchema,
} from "@teacher-os/api/library-contracts";
import { env } from "@teacher-os/env/web";
import { z } from "zod";
import { apiJson } from "@/lib/api";
import { getServerUrl } from "@/lib/auth-client";
import { HttpError } from "@/lib/query-client";

/**
 * Repo thư viện bộ đề (phase 6) — toàn bộ truy cập `/api/admin/library/*`
 * của UI gom về đây: fetch + zod parse DTO ở biên mạng + query options.
 * Component không gọi fetch trực tiếp; test mock fetch ở biên này.
 *
 * Không đi qua `apiJson` (`lib/api.ts`): publish 400 `NOT_READY` trả kèm
 * `issues` trong body mà `HttpError` của apiJson không giữ — cần lớp lỗi
 * riêng để UI render danh sách lý do. Semantics fetch giữ nguyên
 * (cookie session, `credentials: include`).
 */

const TESTS_PATH = "/api/admin/library/tests";

export class LibraryHttpError extends HttpError {
	/** Lý do chặn ready (400 NOT_READY) theo `LibraryPartIssue` của contract. */
	readonly issues?: LibraryPartIssue[];

	constructor(
		status: number,
		message: string,
		options?: { code?: string; issues?: LibraryPartIssue[] },
	) {
		super(status, message, { code: options?.code });
		this.issues = options?.issues;
	}
}

export function isLibraryHttpError(error: unknown): error is LibraryHttpError {
	return error instanceof LibraryHttpError;
}

/** Lý do chặn ready từ mọi error (null nếu không phải lỗi có issues). */
export function libraryIssuesOf(error: unknown): LibraryPartIssue[] | null {
	return isLibraryHttpError(error) ? (error.issues ?? null) : null;
}

const enc = encodeURIComponent;

/**
 * Wire shape audio trên response upload — `libraryPartAudioSchema` không
 * được export từ contract (chỉ có type), nên nhân bản strict 4 field tại
 * biên này. Nếu contract đổi, test parse ở dưới sẽ bắn.
 */
const audioWireSchema = z
	.object({
		name: z.string(),
		type: z.string(),
		size: z.number().int().min(0),
		uploadedAt: z.string(),
	})
	.strict();

/** `{code, issues}` trong error body — thu hẹp bằng `in`/`typeof`, không cast mù. */
function errorRecord(body: unknown): {
	code?: string;
	issues?: LibraryPartIssue[];
} {
	if (!body || typeof body !== "object") return {};
	const code =
		"code" in body && typeof body.code === "string" ? body.code : undefined;
	const issues =
		"issues" in body && Array.isArray(body.issues) ? body.issues : undefined;
	return { code, issues };
}

/** URL tuyệt đối của một path API thư viện (dùng cho `<audio src>`). */
export function libraryApiUrl(path: string): string {
	return `${getServerUrl(env.VITE_SERVER_URL)}${path}`;
}

export function libraryAudioUrl(testId: string, slot: string): string {
	return libraryApiUrl(`${TESTS_PATH}/${enc(testId)}/parts/${enc(slot)}/audio`);
}

async function libraryRequest<T>(
	path: string,
	init: RequestInit & { json?: unknown } = {},
): Promise<T> {
	const { json, ...rest } = init;
	let res: Response;
	try {
		res = await fetch(`${getServerUrl(env.VITE_SERVER_URL)}${path}`, {
			credentials: "include",
			...rest,
			headers: {
				accept: "application/json",
				// POST/PATCH/PUT(part) bắt buộc JSON content-type (CSRF guard);
				// request không body không set để không tố cáo nhầm.
				...(json !== undefined ? { "content-type": "application/json" } : {}),
				...(rest.headers ?? {}),
			},
			body: json !== undefined ? JSON.stringify(json) : rest.body,
		});
	} catch {
		throw new HttpError(0, `Lỗi mạng khi gọi ${path}`);
	}
	if (!res.ok) {
		const body: unknown = await res.json().catch(() => null);
		const { code, issues } = errorRecord(body);
		throw new LibraryHttpError(res.status, `API ${res.status} ${path}`, {
			code,
			issues,
		});
	}
	return (await res.json()) as T;
}

/** Danh sách đề, sắp `updatedAt` giảm dần phía server. */
export async function listLibraryTests(): Promise<LibraryTestListItem[]> {
	const data = await libraryRequest<unknown>(TESTS_PATH);
	// Server trả `{tests: [...]}` (route admin-library.ts), không phải array.
	const parsed = z
		.object({ tests: z.array(libraryTestListItemSchema) })
		.parse(data);
	return parsed.tests;
}

export interface LibraryTestsPageParams {
	skill?: LibrarySkill;
	status?: "draft" | "ready";
	q?: string;
	page: number;
	pageSize: LibraryTestPageSize;
}

/** Danh sách đề phân trang phía server, kèm tổng số và số đếm theo bộ lọc. */
export async function listLibraryTestsPage(
	params: LibraryTestsPageParams,
): Promise<LibraryTestListPageResponse> {
	const search = new URLSearchParams();
	search.set("page", String(params.page));
	search.set("pageSize", String(params.pageSize));
	if (params.skill !== undefined) search.set("skill", params.skill);
	if (params.status !== undefined) search.set("status", params.status);
	const trimmedQ = params.q?.trim();
	if (trimmedQ) search.set("q", trimmedQ);
	const data = await libraryRequest<unknown>(
		`${TESTS_PATH}?${search.toString()}`,
	);
	return libraryTestListPageResponseSchema.parse(data);
}

export async function getLibraryTest(
	testId: string,
): Promise<LibraryTestDetail> {
	const data = await libraryRequest<unknown>(`${TESTS_PATH}/${enc(testId)}`);
	return libraryTestDetailSchema.parse(data);
}

/** Tạo đề (luôn draft) → `{id}` để điều hướng sang trang edit. */
export async function createLibraryTest(
	input: LibraryTestCreate,
): Promise<{ id: string }> {
	const data = await libraryRequest<unknown>(TESTS_PATH, {
		method: "POST",
		json: libraryTestCreateSchema.parse(input),
	});
	return z.object({ id: z.string() }).parse(data);
}

/** PATCH metadata header — `skill` immutable, không nằm trong schema. */
export async function updateLibraryTest(
	testId: string,
	patch: LibraryTestUpdate,
): Promise<LibraryTestDetail> {
	const data = await libraryRequest<unknown>(`${TESTS_PATH}/${enc(testId)}`, {
		method: "PATCH",
		json: libraryTestUpdateSchema.parse(patch),
	});
	return libraryTestDetailSchema.parse(data);
}

/** Chuyển draft↔ready — cùng PATCH, server chạy `validateTestReady`. */
export async function setLibraryTestStatus(
	testId: string,
	status: "draft" | "ready",
): Promise<LibraryTestDetail> {
	const data = await libraryRequest<unknown>(`${TESTS_PATH}/${enc(testId)}`, {
		method: "PATCH",
		json: { status },
	});
	return libraryTestDetailSchema.parse(data);
}

export async function deleteLibraryTest(testId: string): Promise<void> {
	await libraryRequest<unknown>(`${TESTS_PATH}/${enc(testId)}`, {
		method: "DELETE",
	});
}

/**
 * Upsert một slot part. Body bắt buộc kèm `part` khớp param URL; server
 * bỏ qua `audioName` client gửi (audio chỉ đổi qua endpoint upload) nên
 * vẫn parse schema đầy đủ cho rule zod rồi gửi nguyên.
 */
export async function upsertLibraryPart(
	testId: string,
	slot: string,
	input: Omit<z.input<typeof libraryPartUpsertSchema>, "part">,
): Promise<LibraryPartDto> {
	const body = libraryPartUpsertSchema.parse({ ...input, part: slot });
	const data = await libraryRequest<{ part: unknown }>(
		`${TESTS_PATH}/${enc(testId)}/parts/${enc(slot)}`,
		{ method: "PUT", json: body },
	);
	return libraryPartDtoSchema.parse(data.part);
}

export async function deleteLibraryPart(
	testId: string,
	slot: string,
): Promise<void> {
	await libraryRequest<unknown>(
		`${TESTS_PATH}/${enc(testId)}/parts/${enc(slot)}`,
		{ method: "DELETE" },
	);
}

/**
 * Upload audio raw bằng XMLHttpRequest thay vì fetch: fetch không báo tiến
 * trình upload (duplex streaming chưa khả dụng rộng); student Speaking
 * (`apps/student/src/lib/repos/quiz.ts`) đã chọn XHR vì cùng lý do.
 * Server bắt buộc Content-Type ∈ allowlist + `X-File-Name` encoded.
 */
export function uploadLibraryAudio(opts: {
	testId: string;
	slot: string;
	file: File;
	type: string;
	onProgress?: (fraction: number) => void;
	signal?: AbortSignal;
}): Promise<LibraryPartAudio> {
	if (opts.signal?.aborted) {
		return Promise.reject(new DOMException("Upload aborted", "AbortError"));
	}
	const { promise, resolve, reject } =
		Promise.withResolvers<LibraryPartAudio>();
	const xhr = new XMLHttpRequest();
	xhr.open("PUT", libraryAudioUrl(opts.testId, opts.slot));
	xhr.withCredentials = true;
	xhr.setRequestHeader("Content-Type", opts.type);
	xhr.setRequestHeader("X-File-Name", encodeURIComponent(opts.file.name));
	xhr.upload.onprogress = (event) => {
		if (event.lengthComputable && event.total > 0) {
			opts.onProgress?.(event.loaded / event.total);
		}
	};
	const onAbort = () => xhr.abort();
	opts.signal?.addEventListener("abort", onAbort, { once: true });
	const cleanup = () => opts.signal?.removeEventListener("abort", onAbort);
	xhr.onload = () => {
		cleanup();
		let body: unknown = null;
		try {
			body = JSON.parse(xhr.responseText);
		} catch {
			body = null;
		}
		if (xhr.status >= 200 && xhr.status < 300) {
			const audio =
				body && typeof body === "object" && "audio" in body
					? body.audio
					: undefined;
			const parsed = audioWireSchema.safeParse(audio);
			if (parsed.success) {
				resolve(parsed.data);
			} else {
				reject(
					new LibraryHttpError(
						xhr.status,
						"Phản hồi tải audio lên không hợp lệ.",
					),
				);
			}
			return;
		}
		const { code, issues } = errorRecord(body);
		reject(
			new LibraryHttpError(
				xhr.status,
				`Tải audio lên thất bại (HTTP ${xhr.status}).`,
				{ code, issues },
			),
		);
	};
	xhr.onerror = () => {
		cleanup();
		reject(new HttpError(0, "Lỗi mạng khi tải audio lên."));
	};
	xhr.onabort = () => {
		cleanup();
		reject(new DOMException("Upload aborted", "AbortError"));
	};
	xhr.send(opts.file);
	return promise;
}

export async function deleteLibraryAudio(
	testId: string,
	slot: string,
): Promise<void> {
	await libraryRequest<unknown>(
		`${TESTS_PATH}/${enc(testId)}/parts/${enc(slot)}/audio`,
		{ method: "DELETE" },
	);
}

/** Query list toàn bộ đề (giữ tương thích ngược cho caller cũ). */
export const libraryTestsQueryOptions = () =>
	queryOptions({
		queryKey: ["admin", "library", "tests"],
		queryFn: listLibraryTests,
	});

export const ADMIN_LIBRARY_TEST_FACETS_QUERY_KEY = [
	"admin",
	"library",
	"tests",
	"facets",
] as const;

export async function fetchLibraryTestFacets(
	signal?: AbortSignal,
): Promise<LibraryTestFacetsResponse> {
	const data = await libraryRequest<unknown>(
		`${TESTS_PATH}/facets`,
		signal ? { signal } : {},
	);
	return libraryTestFacetsResponseSchema.parse(data);
}

/** Query gợi ý collection/group distinct cho trang tạo bộ đề mới (#1235). */
export const libraryTestFacetsQueryOptions = () =>
	queryOptions({
		queryKey: ADMIN_LIBRARY_TEST_FACETS_QUERY_KEY,
		queryFn: ({ signal }) => fetchLibraryTestFacets(signal),
	});

/** Query list phân trang phía server — giữ dữ liệu trang trước khi chuyển trang. */
export const libraryTestsPageQueryOptions = (params: LibraryTestsPageParams) =>
	queryOptions({
		queryKey: ["admin", "library", "tests", "page", params] as const,
		queryFn: () => listLibraryTestsPage(params),
		placeholderData: keepPreviousData,
	});

export const libraryTestQueryOptions = (testId: string) =>
	queryOptions({
		queryKey: ["admin", "library", "test", testId],
		queryFn: () => getLibraryTest(testId),
	});

export const ADMIN_LIBRARY_PACKS_QUERY_KEY = [
	"admin",
	"library",
	"packs",
] as const;

export const ADMIN_LIBRARY_EXERCISES_QUERY_KEY = [
	"admin",
	"library",
	"exercises",
] as const;

export const adminLibraryPacksQueryOptions = () =>
	queryOptions({
		queryKey: ADMIN_LIBRARY_PACKS_QUERY_KEY,
		queryFn: ({ signal }) =>
			apiJson<{ packs: StudyPackSummaryView[] }>("/api/admin/library/packs", {
				signal,
			}),
	});

export const adminLibraryExercisesQueryOptions = () =>
	queryOptions({
		queryKey: ADMIN_LIBRARY_EXERCISES_QUERY_KEY,
		queryFn: ({ signal }) =>
			apiJson<{ exercises: LibraryExerciseView[] }>(
				"/api/admin/library/exercises",
				{ signal },
			),
	});

export async function createAdminLibraryPack(input: {
	title: string;
	description: string;
	level?: string;
	status: "draft" | "ready";
	items: unknown;
}): Promise<{ pack: StudyPackDetailView }> {
	return apiJson<{ pack: StudyPackDetailView }>("/api/admin/library/packs", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(input),
	});
}

export async function deleteAdminLibraryPack(
	packId: string,
): Promise<{ ok: true }> {
	return apiJson<{ ok: true }>(`/api/admin/library/packs/${enc(packId)}`, {
		method: "DELETE",
	});
}

export async function updateAdminLibraryPack(
	packId: string,
	input: unknown,
): Promise<{ pack: StudyPackDetailView }> {
	return apiJson<{ pack: StudyPackDetailView }>(
		`/api/admin/library/packs/${enc(packId)}`,
		{
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(input),
		},
	);
}

export const adminLibraryPackDetailQueryKey = (packId: string) =>
	["admin", "library", "pack", packId] as const;

export const adminLibraryPackDetailQueryOptions = (packId: string) =>
	queryOptions({
		queryKey: adminLibraryPackDetailQueryKey(packId),
		queryFn: ({ signal }) =>
			apiJson<{ pack: StudyPackDetailView }>(
				`/api/admin/library/packs/${enc(packId)}`,
				{ signal },
			),
		enabled: packId.trim().length > 0,
	});

export type AdminLibraryExerciseImageResult = AdminLibraryExerciseImageResponse;

export async function patchAdminLibraryExerciseImage(
	exerciseId: string,
	imageUrl: string,
): Promise<AdminLibraryExerciseImageResult> {
	return apiJson<AdminLibraryExerciseImageResult>(
		`/api/admin/library/exercises/${enc(exerciseId)}/image`,
		{
			method: "PATCH",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ imageUrl }),
		},
	);
}

export async function generateAdminLibraryExerciseImage(
	exerciseId: string,
	input: { prompt?: string; force: boolean },
): Promise<AdminLibraryExerciseImageResult> {
	return apiJson<AdminLibraryExerciseImageResult>(
		`/api/admin/library/exercises/${enc(exerciseId)}/image/generate`,
		{
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(input),
		},
	);
}

export async function uploadAdminLibraryExerciseImage(
	exerciseId: string,
	file: File,
): Promise<AdminLibraryExerciseImageResult> {
	const mime = resolveVocabImageMimeType(file.name, file.type);
	if (!mime) {
		throw new HttpError(415, "Định dạng ảnh không hợp lệ.", {
			code: EXERCISE_IMAGE_ERROR_CODES.UNSUPPORTED_IMAGE_TYPE,
		});
	}
	if (file.size <= 0) {
		throw new HttpError(400, "File ảnh rỗng.", {
			code: EXERCISE_IMAGE_ERROR_CODES.INVALID_IMAGE,
		});
	}
	if (file.size > ASSIGNMENT_IMAGE_UPLOAD_MAX_BYTES) {
		throw new HttpError(413, "Ảnh vượt quá 5 MB.", {
			code: EXERCISE_IMAGE_ERROR_CODES.IMAGE_TOO_LARGE,
		});
	}

	const path = `/api/admin/library/exercises/${enc(exerciseId)}/image`;
	let res: Response;
	try {
		res = await fetch(`${getServerUrl(env.VITE_SERVER_URL)}${path}`, {
			method: "PUT",
			credentials: "include",
			headers: {
				accept: "application/json",
				"content-type": mime,
				"x-file-name": encodeURIComponent(file.name),
			},
			body: file,
		});
	} catch {
		throw new HttpError(0, `Lỗi mạng khi gọi ${path}`);
	}

	if (!res.ok) {
		const body: unknown = await res.json().catch(() => null);
		const { code } = errorRecord(body);
		const serverMessage =
			body &&
			typeof body === "object" &&
			"error" in body &&
			typeof body.error === "string"
				? body.error.trim()
				: undefined;
		throw new HttpError(
			res.status,
			serverMessage ?? `API ${res.status} ${path}`,
			{
				code,
				serverMessage,
			},
		);
	}

	return (await res.json()) as AdminLibraryExerciseImageResult;
}

export async function createAdminLibraryExercise(
	input: unknown,
): Promise<{ exercise: LibraryExerciseView }> {
	return apiJson<{ exercise: LibraryExerciseView }>(
		"/api/admin/library/exercises",
		{
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(input),
		},
	);
}

export async function deleteAdminLibraryExercise(
	exerciseId: string,
): Promise<{ ok: true }> {
	return apiJson<{ ok: true }>(
		`/api/admin/library/exercises/${enc(exerciseId)}`,
		{
			method: "DELETE",
		},
	);
}

export const adminLibraryExerciseDetailQueryKey = (exerciseId: string) =>
	["admin", "library", "exercises", exerciseId] as const;

export async function getAdminLibraryExercise(
	exerciseId: string,
	opts?: { signal?: AbortSignal },
): Promise<{ exercise: LibraryExerciseView }> {
	return apiJson<{ exercise: LibraryExerciseView }>(
		`/api/admin/library/exercises/${enc(exerciseId)}`,
		opts?.signal ? { signal: opts.signal } : undefined,
	);
}

export const adminLibraryExerciseDetailQueryOptions = (exerciseId: string) =>
	queryOptions({
		queryKey: adminLibraryExerciseDetailQueryKey(exerciseId),
		queryFn: ({ signal }) => getAdminLibraryExercise(exerciseId, { signal }),
		enabled: exerciseId.trim().length > 0,
	});

export async function updateAdminLibraryExercise(
	exerciseId: string,
	input: unknown,
): Promise<AdminLibraryExerciseUpdateResponse> {
	return apiJson<AdminLibraryExerciseUpdateResponse>(
		`/api/admin/library/exercises/${enc(exerciseId)}`,
		{
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(input),
		},
	);
}

export async function patchAdminLibraryExerciseStatus(
	exerciseId: string,
	status: "draft" | "ready",
): Promise<AdminLibraryExerciseUpdateResponse> {
	return libraryRequest<AdminLibraryExerciseUpdateResponse>(
		`/api/admin/library/exercises/${enc(exerciseId)}/status`,
		{
			method: "PATCH",
			json: { status },
		},
	);
}

export function adminLibraryExerciseAudioUrl(
	exerciseId: string,
	cacheBust?: number | string,
): string {
	const base = getServerUrl(env.VITE_SERVER_URL);
	const qs =
		cacheBust !== undefined && String(cacheBust).length > 0
			? `?v=${encodeURIComponent(String(cacheBust))}`
			: "";
	return `${base}/api/admin/library/exercises/${enc(exerciseId)}/audio${qs}`;
}

export function uploadAdminLibraryExerciseAudio(
	exerciseId: string,
	file: File,
	opts?: {
		onProgress?: (pct: number) => void;
		signal?: AbortSignal;
	},
): Promise<AdminLibraryExerciseAudioResponse> {
	if (opts?.signal?.aborted) {
		return Promise.reject(new DOMException("Upload aborted", "AbortError"));
	}
	const mime = resolveLibraryAudioMimeType(file.name, file.type);
	if (!mime) {
		return Promise.reject(
			new HttpError(415, "Định dạng audio không hỗ trợ.", {
				code: "UNSUPPORTED_AUDIO_TYPE",
			}),
		);
	}
	if (file.size <= 0) {
		return Promise.reject(
			new HttpError(400, "File audio không hợp lệ.", {
				code: "INVALID_AUDIO",
			}),
		);
	}
	if (file.size > LIBRARY_AUDIO_MAX_BYTES) {
		return Promise.reject(
			new HttpError(413, "File audio vượt quá dung lượng cho phép.", {
				code: "AUDIO_TOO_LARGE",
			}),
		);
	}

	const { promise, resolve, reject } =
		Promise.withResolvers<AdminLibraryExerciseAudioResponse>();
	const xhr = new XMLHttpRequest();
	const path = `/api/admin/library/exercises/${enc(exerciseId)}/audio`;
	xhr.open("PUT", adminLibraryExerciseAudioUrl(exerciseId));
	xhr.withCredentials = true;
	xhr.setRequestHeader("Content-Type", mime);
	xhr.setRequestHeader("X-File-Name", encodeURIComponent(file.name));
	xhr.upload.onprogress = (event) => {
		if (event.lengthComputable && event.total > 0) {
			opts?.onProgress?.(Math.round((event.loaded / event.total) * 100));
		}
	};
	const onAbort = () => xhr.abort();
	opts?.signal?.addEventListener("abort", onAbort, { once: true });
	const cleanup = () => opts?.signal?.removeEventListener("abort", onAbort);
	xhr.onload = () => {
		cleanup();
		let body: unknown = null;
		try {
			body = JSON.parse(xhr.responseText);
		} catch {
			body = null;
		}
		if (xhr.status >= 200 && xhr.status < 300) {
			if (body && typeof body === "object" && "exercise" in body) {
				resolve(body as AdminLibraryExerciseAudioResponse);
			} else {
				reject(
					new HttpError(xhr.status, "Phản hồi tải audio bài tập không hợp lệ."),
				);
			}
			return;
		}
		const { code } = errorRecord(body);
		const serverMessage =
			body &&
			typeof body === "object" &&
			"error" in body &&
			typeof body.error === "string" &&
			body.error.trim().length > 0
				? body.error.trim()
				: undefined;
		reject(
			new HttpError(xhr.status, serverMessage ?? `API ${xhr.status} ${path}`, {
				code,
				serverMessage,
			}),
		);
	};
	xhr.onerror = () => {
		cleanup();
		reject(new HttpError(0, "Lỗi mạng khi tải audio lên."));
	};
	xhr.onabort = () => {
		cleanup();
		reject(new DOMException("Upload aborted", "AbortError"));
	};
	xhr.send(file);
	return promise;
}

export async function deleteAdminLibraryExerciseAudio(
	exerciseId: string,
): Promise<AdminLibraryExerciseAudioResponse> {
	return apiJson<AdminLibraryExerciseAudioResponse>(
		`/api/admin/library/exercises/${enc(exerciseId)}/audio`,
		{
			method: "DELETE",
		},
	);
}
