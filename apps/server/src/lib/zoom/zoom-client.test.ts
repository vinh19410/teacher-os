import { beforeEach, describe, expect, it, vi } from "vitest";
import {
	createZoomClient,
	encodeZoomMeetingIdentifier,
	type FetchFn,
	isZoomConfigured,
	ZOOM_LIST_LIVE_MAX_PAGES,
	ZoomIntegrationError,
	type ZoomMeetingInput,
} from "./zoom-client";

const input: ZoomMeetingInput = {
	topic: "Lớp A",
	agenda: "Buổi 1",
	dateISO: "2026-12-01",
	time: "19:30",
	durMinutes: 90,
};

let n = 0;
function cfg() {
	n += 1;
	// Mỗi test dùng account riêng để token cache cấp module không rò rỉ giữa các ca.
	return { accountId: `acc-${n}`, clientId: "cid", clientSecret: "sec" };
}

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json" },
	});
const token = (t = "tok") => json({ access_token: t, expires_in: 3600 });
const created = () =>
	json({ id: 123456789, join_url: "https://zoom.us/j/123456789" }, 201);

function mockFetch(...responses: Response[]) {
	const fn = vi.fn<FetchFn>();
	for (const r of responses) fn.mockResolvedValueOnce(r);
	return fn;
}

function bodyOf(fn: ReturnType<typeof mockFetch>, call: number) {
	const init = fn.mock.calls[call]?.[1] as RequestInit;
	return JSON.parse(init.body as string);
}

describe("createZoomClient", () => {
	beforeEach(() => {
		vi.restoreAllMocks();
	});

	it("ném ZOOM_NOT_CONFIGURED khi thiếu cấu hình", () => {
		try {
			createZoomClient({ accountId: "a", clientId: "", clientSecret: "s" });
			expect.unreachable();
		} catch (e) {
			expect(e).toBeInstanceOf(ZoomIntegrationError);
			expect((e as ZoomIntegrationError).code).toBe("ZOOM_NOT_CONFIGURED");
			expect((e as ZoomIntegrationError).status).toBe(503);
		}
	});

	it("cache token và gửi body tạo meeting đúng", async () => {
		const fn = mockFetch(token(), created(), created());
		const client = createZoomClient(cfg(), fn);
		const r = await client.createMeeting(input);
		await client.createMeeting(input);
		expect(r).toEqual({
			meetingId: "123456789",
			joinUrl: "https://zoom.us/j/123456789",
		});
		const tokenCalls = fn.mock.calls.filter(([u]) =>
			String(u).startsWith("https://zoom.us/oauth/token"),
		);
		expect(tokenCalls).toHaveLength(1);
		expect(fn).toHaveBeenCalledTimes(3);
		const body = bodyOf(fn, 1);
		expect(body.type).toBe(2);
		expect(body.timezone).toBe("Asia/Ho_Chi_Minh");
		expect(body.start_time).toBe("2026-12-01T19:30:00");
		expect(body.settings.auto_recording).toBe("cloud");
		expect(body.settings.join_before_host).toBe(true);
		expect(body.settings.waiting_room).toBe(false);
		expect(String(fn.mock.calls[1]?.[0])).toBe(
			"https://api.zoom.us/v2/users/me/meetings",
		);
	});

	it("cắt topic dài còn 200 ký tự", async () => {
		const fn = mockFetch(token(), created());
		await createZoomClient(cfg(), fn).createMeeting({
			...input,
			topic: "x".repeat(250),
		});
		expect(bodyOf(fn, 1).topic).toHaveLength(200);
	});

	it("401 lần đầu thì lấy token mới và thử lại", async () => {
		const fn = mockFetch(
			token("old"),
			json({ message: "Invalid access token" }, 401),
			token("new"),
			created(),
		);
		const r = await createZoomClient(cfg(), fn).createMeeting(input);
		expect(r.meetingId).toBe("123456789");
		expect(fn).toHaveBeenCalledTimes(4);
		const retryInit = fn.mock.calls[3]?.[1] as RequestInit;
		expect((retryInit.headers as Record<string, string>).Authorization).toBe(
			"Bearer new",
		);
	});

	it("429 có 'daily' báo giới hạn ngày", async () => {
		const fn = mockFetch(
			token(),
			json({ message: "Daily limit reached" }, 429),
		);
		await expect(
			createZoomClient(cfg(), fn).createMeeting(input),
		).rejects.toMatchObject({
			code: "ZOOM_RATE_LIMITED",
			status: 429,
			message: expect.stringContaining("100 lần"),
		});
	});

	it("429 không có 'daily' báo thử lại sau ít phút", async () => {
		const fn = mockFetch(token(), json({ message: "Too many requests" }, 429));
		await expect(
			createZoomClient(cfg(), fn).createMeeting(input),
		).rejects.toMatchObject({
			code: "ZOOM_RATE_LIMITED",
			message: expect.stringContaining("ít phút"),
		});
	});

	it("deleteMeeting gặp 404 thì không ném", async () => {
		const fn = mockFetch(token(), json({ message: "not found" }, 404));
		await expect(
			createZoomClient(cfg(), fn).deleteMeeting("1"),
		).resolves.toBeUndefined();
	});

	it("lỗi khác trả ZOOM_API_ERROR kèm message của Zoom", async () => {
		const fn = mockFetch(token(), json({ message: "Invalid topic" }, 400));
		await expect(
			createZoomClient(cfg(), fn).createMeeting(input),
		).rejects.toMatchObject({
			code: "ZOOM_API_ERROR",
			status: 502,
			message: "Zoom API lỗi 400: Invalid topic",
		});
	});

	it("getRecording: missing / pending / ready (không có download_url)", async () => {
		const c = cfg();
		const missing = createZoomClient(
			c,
			mockFetch(token(), json({ message: "nf" }, 404)),
		);
		expect(await missing.getRecording("1")).toEqual({ status: "missing" });

		const pending = createZoomClient(
			c,
			mockFetch(
				json({
					share_url: "https://zoom.us/rec/share/x",
					recording_files: [{ status: "processing", file_type: "MP4" }],
				}),
			),
		);
		expect(await pending.getRecording("1")).toEqual({ status: "pending" });

		const ready = createZoomClient(
			c,
			mockFetch(
				json({
					share_url: "https://zoom.us/rec/share/x",
					password: "pw",
					recording_files: [{ status: "completed", file_type: "MP4" }],
				}),
			),
		);
		expect(await ready.getRecording("1")).toEqual({
			status: "ready",
			shareUrl: "https://zoom.us/rec/share/x",
			password: "pw",
			primaryFile: null,
		});
	});

	it("getRecording chọn 1 file MP4 chính theo thứ tự ưu tiên recording_type và tie-breaker file_size", async () => {
		const c = cfg();
		const client = createZoomClient(
			c,
			mockFetch(
				token(),
				json({
					share_url: "https://zoom.us/rec/share/abc",
					password: "pw1",
					recording_files: [
						{
							id: "m4a-1",
							status: "completed",
							file_type: "M4A",
							file_size: 9_000_000,
							download_url: "https://us06web.zoom.us/rec/download/m4a",
							recording_type: "audio_only",
						},
						{
							id: "speaker-1",
							status: "completed",
							file_type: "MP4",
							file_size: 50_000_000,
							download_url: "https://us06web.zoom.us/rec/download/speaker",
							recording_type: "active_speaker",
						},
						{
							id: "shared-small",
							status: "completed",
							file_type: "MP4",
							file_size: 40_000_000,
							download_url: "https://us06web.zoom.us/rec/download/shared-small",
							recording_type: "shared_screen_with_speaker_view",
						},
						{
							id: "shared-big",
							status: "completed",
							file_extension: "mp4",
							file_size: 80_000_000,
							download_url: "https://us06web.zoom.us/rec/download/shared-big",
							recording_type: "shared_screen_with_speaker_view",
						},
					],
				}),
			),
		);

		expect(await client.getRecording("100")).toEqual({
			status: "ready",
			shareUrl: "https://zoom.us/rec/share/abc",
			password: "pw1",
			primaryFile: {
				id: "shared-big",
				downloadUrl: "https://us06web.zoom.us/rec/download/shared-big",
				fileSize: 80_000_000,
				recordingType: "shared_screen_with_speaker_view",
				mimeType: "video/mp4",
			},
			// Hai file cùng bố cục = hai đoạn ghi hình.
			hasMultipleSegments: true,
		});
	});

	it("getRecording trả pending khi M4A đã xong nhưng MP4 vẫn đang processing", async () => {
		const c = cfg();
		const client = createZoomClient(
			c,
			mockFetch(
				token(),
				json({
					share_url: "https://zoom.us/rec/share/wait",
					recording_files: [
						{
							id: "m4a-done",
							status: "completed",
							file_type: "M4A",
							download_url: "https://us06web.zoom.us/rec/download/m4a",
						},
						{
							id: "mp4-proc",
							status: "processing",
							file_type: "MP4",
						},
					],
				}),
			),
		);

		expect(await client.getRecording("101")).toEqual({ status: "pending" });
	});

	it("downloadRecordingFile theo dõi redirect an toàn, không chuyển Authorization sang CDN ngoài zoom.us", async () => {
		const bytes = new Uint8Array([0, 0, 0, 32, 102, 116, 121, 112]);
		const fn = mockFetch(
			token("tok-dl"),
			new Response(null, {
				status: 302,
				headers: { Location: "https://ssrweb.zoom.us/step-2" },
			}),
			new Response(null, {
				status: 302,
				headers: { Location: "https://d123.cloudfront.net/video.mp4?sig=ok" },
			}),
			new Response(bytes, {
				status: 200,
				headers: {
					"Content-Type": "application/octet-stream",
					"Content-Length": String(bytes.byteLength),
				},
			}),
		);
		const client = createZoomClient(cfg(), fn);
		const res = await client.downloadRecordingFile(
			"https://us06web.zoom.us/rec/download/xyz",
		);

		expect(res.contentType).toBe("video/mp4");
		expect(res.contentLength).toBe(bytes.byteLength);
		const out = new Uint8Array(await new Response(res.body).arrayBuffer());
		expect(out).toEqual(bytes);

		// Hop 0 (us06web.zoom.us) và Hop 1 (ssrweb.zoom.us) có Authorization.
		const hop0Init = fn.mock.calls[1]?.[1] as RequestInit | undefined;
		const hop1Init = fn.mock.calls[2]?.[1] as RequestInit | undefined;
		const hop2Init = fn.mock.calls[3]?.[1] as RequestInit | undefined;
		const hop0Headers = hop0Init?.headers as Record<string, string> | undefined;
		const hop1Headers = hop1Init?.headers as Record<string, string> | undefined;
		const hop2Headers = hop2Init?.headers as Record<string, string> | undefined;
		expect(hop0Headers?.Authorization).toBe("Bearer tok-dl");
		expect(hop1Headers?.Authorization).toBe("Bearer tok-dl");
		// Hop 2 (cloudfront.net) TUYỆT ĐỐI không gửi Bearer token Zoom.
		expect(hop2Headers?.Authorization).toBeUndefined();
	});

	it("downloadRecordingFile tự làm mới token khi gặp 401 ở hop Zoom đầu tiên", async () => {
		const bytes = new Uint8Array([1, 2, 3, 4]);
		const fn = mockFetch(
			token("old-tok"),
			new Response("unauthorized", { status: 401 }),
			token("new-tok"),
			new Response(bytes, {
				status: 200,
				headers: { "Content-Type": "video/mp4" },
			}),
		);
		const res = await createZoomClient(cfg(), fn).downloadRecordingFile(
			"https://us06web.zoom.us/rec/download/retry",
		);
		expect(res.contentType).toBe("video/mp4");
		expect(res.contentLength).toBeUndefined();
		const retryInit = fn.mock.calls[3]?.[1] as RequestInit | undefined;
		const retryHeaders = retryInit?.headers as
			| Record<string, string>
			| undefined;
		expect(retryHeaders?.Authorization).toBe("Bearer new-tok");
	});

	it("downloadRecordingFile từ chối URL ngoài zoom.us, redirect HTTP và body HTML/JSON", async () => {
		const client = createZoomClient(cfg(), mockFetch());
		await expect(
			client.downloadRecordingFile("http://us06web.zoom.us/rec/download/1"),
		).rejects.toMatchObject({ code: "ZOOM_API_ERROR", status: 502 });
		await expect(
			client.downloadRecordingFile("https://evilzoom.us/rec/download/1"),
		).rejects.toMatchObject({ code: "ZOOM_API_ERROR", status: 502 });
		await expect(
			client.downloadRecordingFile("https://zoom.us.evil.com/rec/download/1"),
		).rejects.toMatchObject({ code: "ZOOM_API_ERROR", status: 502 });

		const httpRedirectClient = createZoomClient(
			cfg(),
			mockFetch(
				token(),
				new Response(null, {
					status: 302,
					headers: { Location: "http://cdn.example.com/file.mp4" },
				}),
			),
		);
		await expect(
			httpRedirectClient.downloadRecordingFile(
				"https://us06web.zoom.us/rec/download/1",
			),
		).rejects.toMatchObject({
			code: "ZOOM_API_ERROR",
			status: 502,
			message: expect.stringContaining("HTTPS"),
		});

		const htmlBodyClient = createZoomClient(
			cfg(),
			mockFetch(
				token(),
				new Response("<html>login</html>", {
					status: 200,
					headers: { "Content-Type": "text/html; charset=utf-8" },
				}),
			),
		);
		await expect(
			htmlBodyClient.downloadRecordingFile(
				"https://us06web.zoom.us/rec/download/1",
			),
		).rejects.toMatchObject({
			code: "ZOOM_API_ERROR",
			status: 502,
			message: expect.stringContaining("text/html"),
		});

		const tooManyRedirectsClient = createZoomClient(
			cfg(),
			mockFetch(
				token(),
				...Array.from(
					{ length: 6 },
					(_, i) =>
						new Response(null, {
							status: 302,
							headers: {
								Location: `https://us06web.zoom.us/hop/${i + 1}`,
							},
						}),
				),
			),
		);
		await expect(
			tooManyRedirectsClient.downloadRecordingFile(
				"https://us06web.zoom.us/rec/download/loop",
			),
		).rejects.toMatchObject({
			code: "ZOOM_API_ERROR",
			status: 502,
		});
	});

	it("getRecording: chờ pending khi còn đoạn MP4 thứ 2 đang processing", async () => {
		const client = createZoomClient(
			cfg(),
			mockFetch(
				token(),
				json({
					share_url: "https://zoom.us/rec/share/seg",
					recording_files: [
						{
							id: "seg-1",
							status: "completed",
							file_type: "MP4",
							file_size: 1_000,
							download_url: "https://us06web.zoom.us/rec/download/seg-1",
							recording_type: "shared_screen_with_speaker_view",
						},
						{
							id: "seg-2",
							status: "processing",
							file_type: "MP4",
						},
					],
				}),
			),
		);
		expect(await client.getRecording("seg")).toEqual({ status: "pending" });
	});

	const mp4 = (id: string, type: string, start: string) => ({
		id,
		status: "completed",
		file_type: "MP4",
		download_url: `https://us06web.zoom.us/rec/download/${id}`,
		recording_type: type,
		recording_start: start,
	});
	const FIRST = "2026-11-20T12:00:00Z";
	const SECOND = "2026-11-20T12:40:00Z";

	it.each([
		{
			name: "nhiều bố cục của cùng một đoạn",
			files: [
				mp4("a", "shared_screen_with_speaker_view", FIRST),
				mp4("b", "gallery_view", FIRST),
			],
			expected: undefined,
		},
		{
			name: "hai mốc bắt đầu khác nhau",
			files: [
				mp4("a", "shared_screen_with_speaker_view", FIRST),
				mp4("b", "gallery_view", SECOND),
			],
			expected: true,
		},
		{
			name: "một bố cục lặp lại",
			files: [
				mp4("a", "shared_screen_with_speaker_view", FIRST),
				mp4("b", "shared_screen_with_speaker_view", FIRST),
			],
			expected: true,
		},
	])("getRecording nhận biết nhiều đoạn: $name", async (c) => {
		const client = createZoomClient(
			cfg(),
			mockFetch(token(), json({ share_url: "", recording_files: c.files })),
		);
		const result = await client.getRecording("seg");
		expect(result.status).toBe("ready");
		expect(result.status === "ready" ? result.hasMultipleSegments : null).toBe(
			c.expected,
		);
	});

	it("downloadRecordingFile chặn redirect sang IP private/loopback/credentials, chặn XML/text và bỏ Content-Length khi có Content-Encoding", async () => {
		for (const badLocation of [
			"https://127.0.0.1/secret",
			"https://169.254.169.254/latest/meta-data",
			"https://localhost/internal",
			"https://metadata/computeMetadata",
			"https://cdn.example.com:8443/video.mp4",
			"https://[::1]/secret",
			"https://user:pass@cdn.example.com/video.mp4",
		]) {
			const ssrfClient = createZoomClient(
				cfg(),
				mockFetch(
					token(),
					new Response(null, {
						status: 302,
						headers: { Location: badLocation },
					}),
				),
			);
			await expect(
				ssrfClient.downloadRecordingFile(
					"https://us06web.zoom.us/rec/download/ssrf",
				),
			).rejects.toMatchObject({
				code: "ZOOM_API_ERROR",
				status: 502,
			});
		}

		for (const badMime of ["application/xml", "text/plain; charset=utf-8"]) {
			const badMimeClient = createZoomClient(
				cfg(),
				mockFetch(
					token(),
					new Response("<Error>AccessDenied</Error>", {
						status: 200,
						headers: { "Content-Type": badMime },
					}),
				),
			);
			await expect(
				badMimeClient.downloadRecordingFile(
					"https://us06web.zoom.us/rec/download/badmime",
				),
			).rejects.toMatchObject({
				code: "ZOOM_API_ERROR",
				status: 502,
			});
		}

		const gzipClient = createZoomClient(
			cfg(),
			mockFetch(
				token(),
				new Response(new Uint8Array([1, 2, 3, 4]), {
					status: 200,
					headers: {
						"Content-Type": "video/mp4",
						"Content-Length": "4",
						"Content-Encoding": "gzip",
					},
				}),
			),
		);
		const gzipped = await gzipClient.downloadRecordingFile(
			"https://us06web.zoom.us/rec/download/gzip",
		);
		expect(gzipped.contentType).toBe("video/mp4");
		expect(gzipped.contentLength).toBeUndefined();
		await gzipped.body.cancel();
	});

	it("trashRecording gọi DELETE ?action=trash và coi 404 là thành công idempotent", async () => {
		const fn = mockFetch(
			token(),
			new Response(null, { status: 204 }),
			json({ message: "not found" }, 404),
		);
		const client = createZoomClient(cfg(), fn);
		await expect(client.trashRecording("999")).resolves.toBeUndefined();
		await expect(client.trashRecording("999")).resolves.toBeUndefined();

		expect(String(fn.mock.calls[1]?.[0])).toBe(
			"https://api.zoom.us/v2/meetings/999/recordings?action=trash",
		);
		const trashInit = fn.mock.calls[1]?.[1] as RequestInit | undefined;
		expect(trashInit?.method).toBe("DELETE");
	});

	it("isZoomConfigured trả false khi thông tin cấu hình toàn khoảng trắng", () => {
		expect(
			isZoomConfigured({
				accountId: "   ",
				clientId: "cid",
				clientSecret: "sec",
			}),
		).toBe(false);
		expect(
			isZoomConfigured({
				accountId: " acc ",
				clientId: " cid ",
				clientSecret: " sec ",
			}),
		).toBe(true);
	});

	it("createMeeting từ chối hostUser sai định dạng với 503 ZOOM_INVALID_CONFIG và 0 lần gọi fetch", async () => {
		for (const badHost of ["Ms My", "MsMy", "Ms My <teacher@example.com>"]) {
			const fn = mockFetch();
			const client = createZoomClient({ ...cfg(), hostUser: badHost }, fn);
			await expect(client.createMeeting(input)).rejects.toMatchObject({
				code: "ZOOM_INVALID_CONFIG",
				status: 503,
				message: expect.stringContaining("ZOOM_HOST_USER"),
			});
			expect(fn).not.toHaveBeenCalled();
		}
	});

	it("createMeeting chuẩn hoá email có khoảng trắng, Zoom User ID hợp lệ và 'ME' -> 'me'", async () => {
		const emailFn = mockFetch(token(), created());
		await createZoomClient(
			{ ...cfg(), hostUser: "  teacher@example.com  " },
			emailFn,
		).createMeeting(input);
		expect(String(emailFn.mock.calls[1]?.[0])).toBe(
			"https://api.zoom.us/v2/users/teacher%40example.com/meetings",
		);

		const idFn = mockFetch(token(), created());
		await createZoomClient(
			{ ...cfg(), hostUser: "KdFLUcR-azSHB8_1234567" },
			idFn,
		).createMeeting(input);
		expect(String(idFn.mock.calls[1]?.[0])).toBe(
			"https://api.zoom.us/v2/users/KdFLUcR-azSHB8_1234567/meetings",
		);

		const meFn = mockFetch(token(), created());
		await createZoomClient({ ...cfg(), hostUser: " ME " }, meFn).createMeeting(
			input,
		);
		expect(String(meFn.mock.calls[1]?.[0])).toBe(
			"https://api.zoom.us/v2/users/me/meetings",
		);
	});

	it("createMeeting ánh xạ Zoom 404/1001 sang 502 ZOOM_INVALID_CONFIG nhưng updateMeeting 404/3001 giữ ZOOM_API_ERROR", async () => {
		const create404Fn = mockFetch(
			token(),
			json(
				{ code: 1001, message: "User does not exist: ghost@example.com." },
				404,
			),
		);
		await expect(
			createZoomClient(
				{ ...cfg(), hostUser: "ghost@example.com" },
				create404Fn,
			).createMeeting(input),
		).rejects.toMatchObject({
			code: "ZOOM_INVALID_CONFIG",
			status: 502,
			message: expect.stringContaining("ZOOM_HOST_USER"),
		});

		const update404Fn = mockFetch(
			token(),
			json({ code: 3001, message: "Meeting does not exist: 999." }, 404),
		);
		await expect(
			createZoomClient(
				{ ...cfg(), hostUser: "teacher@example.com" },
				update404Fn,
			).updateMeeting("999", input),
		).rejects.toMatchObject({
			code: "ZOOM_API_ERROR",
			status: 502,
			message: "Zoom API lỗi 404: Meeting does not exist: 999.",
		});
	});

	it("getRecording, updateMeeting và deleteMeeting vẫn hoạt động dù hostUser sai định dạng", async () => {
		const fn = mockFetch(
			token(),
			new Response(null, { status: 204 }),
			json({ message: "not found" }, 404),
			new Response(null, { status: 204 }),
		);
		const client = createZoomClient({ ...cfg(), hostUser: "Ms My" }, fn);
		await expect(client.updateMeeting("123", input)).resolves.toBeUndefined();
		await expect(client.getRecording("123")).resolves.toEqual({
			status: "missing",
		});
		await expect(client.deleteMeeting("123")).resolves.toBeUndefined();
	});

	it("encodeZoomMeetingIdentifier chỉ double-encode khi chứa dấu /", () => {
		expect(encodeZoomMeetingIdentifier("987654321")).toBe("987654321");
		expect(encodeZoomMeetingIdentifier("abc+def==")).toBe("abc%2Bdef%3D%3D");
		expect(encodeZoomMeetingIdentifier("/nk84I4+SbONSeE5ScfjUQ==")).toBe(
			"%252Fnk84I4%252BSbONSeE5ScfjUQ%253D%253D",
		);
		expect(encodeZoomMeetingIdentifier("4//M4niJTOCN0Sx/yjwA6w==")).toBe(
			"4%252F%252FM4niJTOCN0Sx%252FyjwA6w%253D%253D",
		);
		expect(encodeZoomMeetingIdentifier("abc/def==")).toBe(
			"abc%252Fdef%253D%253D",
		);
	});

	it("getRecording bóc instanceUuid khi có uuid và trashRecording double-encode + log 404 khác 3301", async () => {
		const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
		try {
			const uuidWithSlash = "/nk84I4+SbONSeE5ScfjUQ==";
			const uuidNoSlash = "abc+def==";
			const fn = mockFetch(
				token(),
				json({
					uuid: uuidWithSlash,
					share_url: "https://zoom.us/rec/share/u1",
					recording_files: [
						{
							id: "f1",
							status: "completed",
							file_type: "MP4",
							download_url: "https://us06web.zoom.us/rec/download/f1",
							recording_type: "shared_screen_with_speaker_view",
						},
					],
				}),
				new Response(null, { status: 204 }),
				new Response(null, { status: 204 }),
				json({ code: 3001, message: "Meeting does not exist" }, 404),
				json(
					{ code: 3301, message: "There is no recording for this meeting" },
					404,
				),
			);
			const client = createZoomClient(cfg(), fn);
			const rec = await client.getRecording("12345");
			expect(rec).toMatchObject({
				status: "ready",
				instanceUuid: uuidWithSlash,
			});

			await client.trashRecording(uuidWithSlash);
			expect(String(fn.mock.calls[2]?.[0])).toBe(
				"https://api.zoom.us/v2/meetings/%252Fnk84I4%252BSbONSeE5ScfjUQ%253D%253D/recordings?action=trash",
			);

			await client.trashRecording(uuidNoSlash);
			expect(String(fn.mock.calls[3]?.[0])).toBe(
				"https://api.zoom.us/v2/meetings/abc%2Bdef%3D%3D/recordings?action=trash",
			);

			await client.trashRecording("bad-uuid");
			expect(warnSpy).toHaveBeenCalledTimes(1);
			await client.trashRecording("already-trashed");
			expect(warnSpy).toHaveBeenCalledTimes(1);
		} finally {
			warnSpy.mockRestore();
		}
	});

	it("REST calls timeout sau apiTimeoutMs và trả ZoomIntegrationError 504 tiếng Việt", async () => {
		const hangingFetch = vi.fn<FetchFn>(
			(_url, init) =>
				new Promise<Response>((_resolve, reject) => {
					init?.signal?.addEventListener(
						"abort",
						() => reject(new DOMException("Aborted", "AbortError")),
						{ once: true },
					);
				}),
		);
		const client = createZoomClient(cfg(), hangingFetch, {
			apiTimeoutMs: 25,
		});
		await expect(client.getRecording("123")).rejects.toMatchObject({
			code: "ZOOM_API_ERROR",
			status: 504,
			message: expect.stringContaining("quá thời gian"),
		});
	});

	it("downloadRecordingFile hủy theo hop timeout khi chờ headers, nhưng giữ parentSignal sống khi đang đọc stream", async () => {
		const hangingHopFetch = vi.fn<FetchFn>((url, init) => {
			if (String(url).startsWith("https://zoom.us/oauth/token")) {
				return Promise.resolve(token());
			}
			return new Promise<Response>((_resolve, reject) => {
				init?.signal?.addEventListener(
					"abort",
					() => reject(new DOMException("Aborted", "AbortError")),
					{ once: true },
				);
			});
		});
		const hopTimeoutClient = createZoomClient(cfg(), hangingHopFetch, {
			downloadHopTimeoutMs: 25,
		});
		await expect(
			hopTimeoutClient.downloadRecordingFile(
				"https://us06web.zoom.us/rec/download/hang-hop",
			),
		).rejects.toMatchObject({
			code: "ZOOM_API_ERROR",
			status: 504,
		});

		// Khi đã nhận 200 headers: hopTimer được clear (không tự abort sau 30ms),
		// nhưng parentSignal abort giữa lúc stream body vẫn phải hủy stream!
		let streamAbortedBySignal = false;
		const streamFetch = vi.fn<FetchFn>((url, init) => {
			if (String(url).startsWith("https://zoom.us/oauth/token")) {
				return Promise.resolve(token());
			}
			const body = new ReadableStream<Uint8Array>({
				start(controller) {
					controller.enqueue(new Uint8Array([1, 2, 3, 4]));
					init?.signal?.addEventListener(
						"abort",
						() => {
							streamAbortedBySignal = true;
							controller.error(new DOMException("Aborted", "AbortError"));
						},
						{ once: true },
					);
				},
			});
			return Promise.resolve(
				new Response(body, {
					status: 200,
					headers: { "Content-Type": "video/mp4", "Content-Length": "1024" },
				}),
			);
		});
		const streamClient = createZoomClient(cfg(), streamFetch, {
			downloadHopTimeoutMs: 30,
		});
		const parentController = new AbortController();
		const res = await streamClient.downloadRecordingFile(
			"https://us06web.zoom.us/rec/download/slow-body",
			{ signal: parentController.signal },
		);
		const reader = res.body.getReader();
		const first = await reader.read();
		expect(first.value).toEqual(new Uint8Array([1, 2, 3, 4]));

		// Chờ quá downloadHopTimeoutMs (30ms): hopTimer đã clear nên stream chưa bị cắt.
		await new Promise((r) => setTimeout(r, 50));
		expect(streamAbortedBySignal).toBe(false);

		// Nay abort parentSignal: stream phải nhận abort ngay lập tức.
		parentController.abort();
		await expect(reader.read()).rejects.toBeDefined();
		expect(streamAbortedBySignal).toBe(true);
	});

	it("ZoomIntegrationError giữ upstreamStatus và zoomCode cho lỗi OAuth, API 403/4711/104/429/500 và download", async () => {
		const tokenErrFn = mockFetch(
			json({ code: 124, message: "Invalid client_id" }, 401),
		);
		await expect(
			createZoomClient(cfg(), tokenErrFn).getRecording("1"),
		).rejects.toMatchObject({
			code: "ZOOM_API_ERROR",
			status: 502,
			upstreamStatus: 401,
			zoomCode: 124,
		});

		const err403Fn = mockFetch(token(), json({ message: "Forbidden" }, 403));
		await expect(
			createZoomClient(cfg(), err403Fn).trashRecording("1"),
		).rejects.toMatchObject({
			code: "ZOOM_API_ERROR",
			status: 502,
			upstreamStatus: 403,
		});

		const err429Fn = mockFetch(
			token(),
			json({ code: 429, message: "Too many requests" }, 429),
		);
		await expect(
			createZoomClient(cfg(), err429Fn).trashRecording("1"),
		).rejects.toMatchObject({
			code: "ZOOM_RATE_LIMITED",
			status: 429,
			upstreamStatus: 429,
			zoomCode: 429,
		});

		const err500Fn = mockFetch(
			token(),
			json({ code: 5000, message: "Internal error" }, 500),
		);
		await expect(
			createZoomClient(cfg(), err500Fn).trashRecording("1"),
		).rejects.toMatchObject({
			code: "ZOOM_API_ERROR",
			status: 502,
			upstreamStatus: 500,
			zoomCode: 5000,
		});

		const err104Fn = mockFetch(
			token("old"),
			json(
				{ code: 104, message: "Invalid access token, does not contain scopes" },
				401,
			),
			token("new"),
			json(
				{ code: 104, message: "Invalid access token, does not contain scopes" },
				401,
			),
		);
		await expect(
			createZoomClient(cfg(), err104Fn).trashRecording("1"),
		).rejects.toMatchObject({
			code: "ZOOM_API_ERROR",
			status: 502,
			upstreamStatus: 401,
			zoomCode: 104,
		});

		const dlErrFn = mockFetch(
			token(),
			json(
				{
					code: 4711,
					message: "Invalid access token, does not contain scopes",
				},
				403,
			),
		);
		await expect(
			createZoomClient(cfg(), dlErrFn).downloadRecordingFile(
				"https://us06web.zoom.us/rec/download/1",
			),
		).rejects.toMatchObject({
			code: "ZOOM_API_ERROR",
			status: 502,
			upstreamStatus: 403,
			zoomCode: 4711,
		});
	});

	it("4711 với token vừa lấy (fromCache=false) không retry; với token cached (fromCache=true) làm mới 1 lần kèm cooldown 60s và cập nhật fromCache sau 401", async () => {
		// 1. Fresh token (fromCache: false) gặp 400/4711 -> không gọi lại token hay DELETE.
		const freshFn = mockFetch(
			token("fresh"),
			json({ code: 4711, message: "Missing scope" }, 400),
		);
		await expect(
			createZoomClient(cfg(), freshFn).trashRecording("1"),
		).rejects.toMatchObject({
			code: "ZOOM_API_ERROR",
			upstreamStatus: 400,
			zoomCode: 4711,
		});
		expect(freshFn).toHaveBeenCalledTimes(2);

		// 2. Cached token (fromCache: true) gặp 400/4711 -> refresh 1 lần và thành công 204.
		const cachedCfg = cfg();
		const cachedOkFn = mockFetch(
			token("stale"),
			new Response(null, { status: 204 }),
			json({ code: 4711, message: "Missing scope" }, 400),
			token("refreshed"),
			new Response(null, { status: 204 }),
		);
		const cachedClient = createZoomClient(cachedCfg, cachedOkFn);
		await cachedClient.trashRecording("1");
		await expect(cachedClient.trashRecording("2")).resolves.toBeUndefined();
		expect(cachedOkFn).toHaveBeenCalledTimes(5);

		// 3. Cached token gặp 4711, refresh xong vẫn 4711 -> dừng, và request kế tiếp trong cooldown 60s không thrash OAuth.
		const persistCfg = cfg();
		const persistFn = mockFetch(
			token("t1"),
			new Response(null, { status: 204 }),
			json({ code: 4711, message: "Missing scope" }, 400),
			token("t2"),
			json({ code: 4711, message: "Missing scope" }, 400),
			json({ code: 4711, message: "Missing scope" }, 400),
		);
		const persistClient = createZoomClient(persistCfg, persistFn);
		await persistClient.trashRecording("1");
		await expect(persistClient.trashRecording("2")).rejects.toMatchObject({
			upstreamStatus: 400,
			zoomCode: 4711,
		});
		// Lần gọi thứ 3 dùng token t2 từ cache trong cooldown 60s -> chỉ 1 fetch DELETE, 0 fetch /oauth/token.
		await expect(persistClient.trashRecording("3")).rejects.toMatchObject({
			upstreamStatus: 400,
			zoomCode: 4711,
		});
		expect(persistFn).toHaveBeenCalledTimes(6);

		// 4. 401 refresh rồi gặp 400/4711 -> fromCache đã về false nên không refresh lần nữa.
		const after401Fn = mockFetch(
			token("t-init"),
			new Response(null, { status: 204 }),
			new Response("expired", { status: 401 }),
			token("t-fresh"),
			json({ code: 4711, message: "Missing scope" }, 400),
		);
		const after401Client = createZoomClient(cfg(), after401Fn);
		await after401Client.trashRecording("1");
		await expect(after401Client.trashRecording("2")).rejects.toMatchObject({
			upstreamStatus: 400,
			zoomCode: 4711,
		});
		expect(after401Fn).toHaveBeenCalledTimes(5);
	});

	it("vô hiệu token cache ngay lập tức khi đổi clientSecret cho cùng accountId/clientId", async () => {
		const sharedAccount = `acc-secret-rotate-${Date.now()}`;
		const fn1 = mockFetch(token("tok-1"), created());
		await createZoomClient(
			{ accountId: sharedAccount, clientId: "cid", clientSecret: "sec-old" },
			fn1,
		).createMeeting(input);

		const fn2 = mockFetch(token("tok-2"), created());
		await createZoomClient(
			{ accountId: sharedAccount, clientId: "cid", clientSecret: "sec-new" },
			fn2,
		).createMeeting(input);

		expect(fn2).toHaveBeenCalledTimes(2);
		expect(String(fn2.mock.calls[0]?.[0])).toContain("/oauth/token");
	});

	it("verifyAccount phân biệt Pro (type=2), Basic (type=1), thiếu scope (4711), host không tồn tại (404) và lỗi OAuth", async () => {
		// 1. Pro / Licensed
		const proRes = await createZoomClient(
			cfg(),
			mockFetch(token(), json({ type: 2, email: "pro@msmy.io.vn" })),
		).verifyAccount();
		expect(proRes).toEqual({
			ok: true,
			oauthOk: true,
			userCheckStatus: "verified",
			zoomLicenseType: "licensed",
			hostEmail: "pro@msmy.io.vn",
			warning: null,
		});

		// 2. Basic -> vẫn ok nhưng có cảnh báo 40 phút
		const basicRes = await createZoomClient(
			cfg(),
			mockFetch(token(), json({ type: 1, email: "basic@msmy.io.vn" })),
		).verifyAccount();
		expect(basicRes.ok).toBe(true);
		expect(basicRes.zoomLicenseType).toBe("basic");
		expect(basicRes.warning).toContain("Basic");

		// 3. Thiếu scope user:read (400/4711) -> xử lý mềm
		const scopeRes = await createZoomClient(
			cfg(),
			mockFetch(token(), json({ code: 4711, message: "Missing scope" }, 400)),
		).verifyAccount();
		expect(scopeRes.ok).toBe(true);
		expect(scopeRes.oauthOk).toBe(true);
		expect(scopeRes.userCheckStatus).toBe("scope_missing");
		expect(scopeRes.zoomLicenseType).toBe("unknown");

		// 4. Host không tồn tại (404/1001)
		const host404Res = await createZoomClient(
			{ ...cfg(), hostUser: "ghost@example.com" },
			mockFetch(
				token(),
				json({ code: 1001, message: "User does not exist" }, 404),
			),
		).verifyAccount();
		expect(host404Res.ok).toBe(false);
		expect(host404Res.oauthOk).toBe(true);
		expect(host404Res.userCheckStatus).toBe("failed");

		// 5. OAuth lỗi 401
		const oauthFailRes = await createZoomClient(
			cfg(),
			mockFetch(json({ message: "Invalid client" }, 401)),
		).verifyAccount();
		expect(oauthFailRes.ok).toBe(false);
		expect(oauthFailRes.oauthOk).toBe(false);
	});
});

describe("listLiveMeetings", () => {
	beforeEach(() => {
		vi.restoreAllMocks();
	});

	it("gọi đúng URL type=live&page_size=300, phân trang next_page_token và dedupe meetingId", async () => {
		const fn = mockFetch(
			token(),
			json({
				next_page_token: "page-2",
				meetings: [
					{
						id: 111,
						uuid: "u-111",
						topic: "  IELTS A  ",
						start_time: "2026-12-22T12:00:00Z",
					},
					{ id: " 222 ", uuid: "u-222" },
					{ id: "" },
				],
			}),
			json({
				next_page_token: "",
				meetings: [
					{ id: 111, uuid: "u-dup" },
					{ id: 333, topic: "IELTS B" },
				],
			}),
		);

		const res = await createZoomClient(
			{ ...cfg(), hostUser: "teacher@example.com" },
			fn,
		).listLiveMeetings();

		expect(res).toEqual([
			{
				meetingId: "111",
				uuid: "u-111",
				topic: "IELTS A",
				startTime: "2026-12-22T12:00:00Z",
			},
			{ meetingId: "222", uuid: "u-222" },
			{ meetingId: "333", topic: "IELTS B" },
		]);
		expect(String(fn.mock.calls[1]?.[0])).toBe(
			"https://api.zoom.us/v2/users/teacher%40example.com/meetings?type=live&page_size=300",
		);
		expect(String(fn.mock.calls[2]?.[0])).toBe(
			"https://api.zoom.us/v2/users/teacher%40example.com/meetings?type=live&page_size=300&next_page_token=page-2",
		);
	});

	it("dừng ở ZOOM_LIST_LIVE_MAX_PAGES = 3 và chống lặp next_page_token", async () => {
		expect(ZOOM_LIST_LIVE_MAX_PAGES).toBe(3);
		const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

		const maxFn = mockFetch(
			token(),
			json({ next_page_token: "t1", meetings: [{ id: 1 }] }),
			json({ next_page_token: "t2", meetings: [{ id: 2 }] }),
			json({ next_page_token: "t3", meetings: [{ id: 3 }] }),
		);
		const maxRes = await createZoomClient(cfg(), maxFn).listLiveMeetings();
		expect(maxRes.map((m) => m.meetingId)).toEqual(["1", "2", "3"]);
		expect(maxFn).toHaveBeenCalledTimes(4);
		expect(warnSpy).toHaveBeenCalledWith(
			"[zoom] listLiveMeetings truncated at max pages",
			{ maxPages: 3 },
		);

		const loopFn = mockFetch(
			token(),
			json({ next_page_token: "same", meetings: [{ id: 10 }] }),
			json({ next_page_token: "same", meetings: [{ id: 11 }] }),
		);
		const loopRes = await createZoomClient(cfg(), loopFn).listLiveMeetings();
		expect(loopRes.map((m) => m.meetingId)).toEqual(["10", "11"]);
		expect(loopFn).toHaveBeenCalledTimes(3);
	});

	it("map 404/1001 → INVALID_CONFIG, hostUser sai → 503 INVALID_CONFIG và timeout → 504", async () => {
		const notFoundFn = mockFetch(
			token(),
			json({ code: 1001, message: "User does not exist" }, 404),
		);
		await expect(
			createZoomClient(
				{ ...cfg(), hostUser: "ghost@example.com" },
				notFoundFn,
			).listLiveMeetings(),
		).rejects.toMatchObject({
			code: "ZOOM_INVALID_CONFIG",
			status: 502,
			upstreamStatus: 404,
			zoomCode: 1001,
		});

		await expect(
			createZoomClient(
				{ ...cfg(), hostUser: "Ten Hien Thi" },
				mockFetch(),
			).listLiveMeetings(),
		).rejects.toMatchObject({
			code: "ZOOM_INVALID_CONFIG",
			status: 503,
		});

		const slowFn = vi.fn<FetchFn>((_input, init) => {
			if (String(_input).includes("/oauth/token")) {
				return Promise.resolve(token());
			}
			return new Promise<Response>((_resolve, reject) => {
				init?.signal?.addEventListener("abort", () => {
					reject(new DOMException("Aborted", "AbortError"));
				});
			});
		});
		await expect(
			createZoomClient(cfg(), slowFn, { apiTimeoutMs: 25 }).listLiveMeetings(),
		).rejects.toMatchObject({
			code: "ZOOM_API_ERROR",
			status: 504,
		});
	});

	it("gắn isScopeMissing: true (không isAuthError) cho 400/4711 (sau refresh cache 1 lần), 403/104 và 403 scope message", async () => {
		// 1. 400/4711 khi token từ cache: refresh 1 lần trong cooldown 60s rồi vẫn 4711
		const acc = cfg();
		const fn4711 = mockFetch(
			token("tok-old"),
			created(),
			json(
				{
					code: 4711,
					message: "Invalid access token, does not contain scopes",
				},
				400,
			),
			token("tok-new"),
			json(
				{
					code: 4711,
					message: "Invalid access token, does not contain scopes",
				},
				400,
			),
		);
		const client4711 = createZoomClient(acc, fn4711);
		await client4711.createMeeting(input);
		try {
			await client4711.listLiveMeetings();
			expect.unreachable();
		} catch (err) {
			expect(err).toBeInstanceOf(ZoomIntegrationError);
			const ze = err as ZoomIntegrationError;
			expect(ze.upstreamStatus).toBe(400);
			expect(ze.zoomCode).toBe(4711);
			expect(ze.isScopeMissing).toBe(true);
			expect(ze.isAuthError).toBeFalsy();
		}
		// token + create + listLive(4711) + refresh token + retry listLive(4711)
		expect(fn4711).toHaveBeenCalledTimes(5);

		// 2. 403/104
		try {
			await createZoomClient(
				cfg(),
				mockFetch(
					token(),
					json({ code: 104, message: "Invalid access token" }, 403),
				),
			).listLiveMeetings();
			expect.unreachable();
		} catch (err) {
			const ze = err as ZoomIntegrationError;
			expect(ze.isScopeMissing).toBe(true);
			expect(ze.isAuthError).toBeFalsy();
		}

		// 3. 403 scope message không kèm code 4711
		try {
			await createZoomClient(
				cfg(),
				mockFetch(
					token(),
					json(
						{
							message:
								"Access token does not contain scopes: meeting:read:list_meetings:admin",
						},
						403,
					),
				),
			).listLiveMeetings();
			expect.unreachable();
		} catch (err) {
			const ze = err as ZoomIntegrationError;
			expect(ze.isScopeMissing).toBe(true);
			expect(ze.isAuthError).toBeFalsy();
		}
	});
});

describe("endMeeting", () => {
	beforeEach(() => {
		vi.restoreAllMocks();
	});

	it("gọi PUT /meetings/{id}/status body {action:'end'}, double-encode UUID chứa '/', trả ended: true cho 204/200", async () => {
		const fn = mockFetch(
			token(),
			new Response(null, { status: 204 }),
			json({}, 200),
		);
		const client = createZoomClient(cfg(), fn);

		expect(await client.endMeeting("123456")).toEqual({ ended: true });
		expect(String(fn.mock.calls[1]?.[0])).toBe(
			"https://api.zoom.us/v2/meetings/123456/status",
		);
		expect((fn.mock.calls[1]?.[1] as RequestInit | undefined)?.method).toBe(
			"PUT",
		);
		expect(bodyOf(fn, 1)).toEqual({ action: "end" });

		const uuid = "/abc/def==";
		expect(await client.endMeeting(uuid)).toEqual({ ended: true });
		expect(String(fn.mock.calls[2]?.[0])).toBe(
			`https://api.zoom.us/v2/meetings/${encodeZoomMeetingIdentifier(uuid)}/status`,
		);
		expect(String(fn.mock.calls[2]?.[0])).toContain("%252F");
	});

	it("trả ended: false không gọi fetch khi meetingId rỗng hoặc toàn khoảng trắng", async () => {
		const fn = mockFetch();
		const client = createZoomClient(cfg(), fn);
		expect(await client.endMeeting("")).toEqual({ ended: false });
		expect(await client.endMeeting("   ")).toEqual({ ended: false });
		expect(fn).not.toHaveBeenCalled();
	});

	it("xử lý idempotent ended: false cho 404, 3001, 400 + 3000|3018 hoặc message not live", async () => {
		const cases: Response[] = [
			json({ message: "Not found" }, 404),
			json({ code: 3001, message: "Meeting does not exist" }, 404),
			json({ code: 3000, message: "Meeting cannot be ended" }, 400),
			json({ code: 3001, message: "Meeting does not exist" }, 400),
			json({ code: 3018, message: "Meeting is not live" }, 400),
			json({ message: "Meeting is not live right now" }, 400),
		];
		const fn = mockFetch(token(), ...cases);
		const client = createZoomClient(cfg(), fn);
		for (let i = 0; i < cases.length; i += 1) {
			expect(await client.endMeeting(`m-${i}`)).toEqual({ ended: false });
		}
	});

	it("KHÔNG nuốt 400/4711, 403, 401, 429, 5xx và timeout 504", async () => {
		// 400/4711 -> isScopeMissing: true, NOT isAuthError
		await expect(
			createZoomClient(
				cfg(),
				mockFetch(
					token(),
					json({ code: 4711, message: "does not contain scopes" }, 400),
				),
			).endMeeting("m-1"),
		).rejects.toMatchObject({
			upstreamStatus: 400,
			zoomCode: 4711,
			isScopeMissing: true,
		});

		try {
			await createZoomClient(
				cfg(),
				mockFetch(
					token(),
					json({ code: 4711, message: "does not contain scopes" }, 400),
				),
			).endMeeting("m-1b");
			expect.unreachable();
		} catch (err) {
			expect((err as ZoomIntegrationError).isAuthError).toBeFalsy();
		}

		// 403 scope missing
		await expect(
			createZoomClient(
				cfg(),
				mockFetch(token(), json({ code: 104, message: "Missing scope" }, 403)),
			).endMeeting("m-2"),
		).rejects.toMatchObject({
			upstreamStatus: 403,
			isScopeMissing: true,
		});

		// 403 generic
		await expect(
			createZoomClient(
				cfg(),
				mockFetch(token(), json({ message: "Forbidden" }, 403)),
			).endMeeting("m-2b"),
		).rejects.toMatchObject({
			code: "ZOOM_API_ERROR",
			upstreamStatus: 403,
		});

		// 401 after retry -> isAuthError: true
		await expect(
			createZoomClient(
				cfg(),
				mockFetch(
					token("t1"),
					json({ message: "Invalid token" }, 401),
					token("t2"),
					json({ message: "Invalid token" }, 401),
				),
			).endMeeting("m-3"),
		).rejects.toMatchObject({
			code: "ZOOM_API_ERROR",
			upstreamStatus: 401,
			isAuthError: true,
		});

		// 429
		await expect(
			createZoomClient(
				cfg(),
				mockFetch(token(), json({ message: "Too many requests" }, 429)),
			).endMeeting("m-4"),
		).rejects.toMatchObject({
			code: "ZOOM_RATE_LIMITED",
			status: 429,
		});

		// 500 & 503
		await expect(
			createZoomClient(
				cfg(),
				mockFetch(token(), json({ message: "Server error" }, 500)),
			).endMeeting("m-5"),
		).rejects.toMatchObject({
			code: "ZOOM_API_ERROR",
			upstreamStatus: 500,
		});
		await expect(
			createZoomClient(
				cfg(),
				mockFetch(token(), json({ message: "Unavailable" }, 503)),
			).endMeeting("m-5b"),
		).rejects.toMatchObject({
			code: "ZOOM_API_ERROR",
			upstreamStatus: 503,
		});

		// Timeout -> 504
		const slowFn = vi.fn<FetchFn>((_input, init) => {
			if (String(_input).includes("/oauth/token")) {
				return Promise.resolve(token());
			}
			return new Promise<Response>((_resolve, reject) => {
				init?.signal?.addEventListener("abort", () => {
					reject(new DOMException("Aborted", "AbortError"));
				});
			});
		});
		await expect(
			createZoomClient(cfg(), slowFn, { apiTimeoutMs: 25 }).endMeeting("m-6"),
		).rejects.toMatchObject({
			code: "ZOOM_API_ERROR",
			status: 504,
		});
	});
});
