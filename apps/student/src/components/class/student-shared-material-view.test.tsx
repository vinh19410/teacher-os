// @vitest-environment jsdom

import type { StudentClassMaterialView } from "@teacher-os/api/material-contracts";
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	resetStudentSessionUserForTests,
	syncStudentSessionUser,
} from "@/lib/query-client";
import {
	ACTIVE_STUDENT_ORG_KEY,
	ACTIVE_STUDENT_USER_KEY,
	clearActiveStudentOrgId,
	setActiveStudentOrgId,
} from "@/lib/student-org-storage";
import { StudentSharedMaterialView } from "./student-shared-material-view";

vi.mock("@tanstack/react-router", () => ({
	Link: ({
		children,
		to,
		params,
		search,
		...props
	}: {
		children: ReactNode;
		to: string;
		params?: Record<string, string>;
		search?: Record<string, string>;
	}) => {
		let href = String(to);
		if (params) {
			for (const [key, value] of Object.entries(params)) {
				href = href.replace(`$${key}`, encodeURIComponent(value));
			}
		}
		if (search && Object.keys(search).length > 0) {
			href = `${href}?${new URLSearchParams(search).toString()}`;
		}
		return (
			<a href={href} {...props}>
				{children}
			</a>
		);
	},
}));

vi.mock(
	"@teacher-os/ui/components/document-preview/blob-document-view",
	() => ({
		BlobDocumentView: (props: {
			blobUrl: string;
			mimeType: string;
			label: string;
			viewportClassName?: string;
		}) => (
			<div
				data-testid="blob-document-view"
				data-url={props.blobUrl}
				data-mime={props.mimeType}
				data-label={props.label}
				data-viewport-class={props.viewportClassName ?? ""}
			/>
		),
	}),
);

let blobCounter = 0;
const createObjectURL = vi.fn(() => {
	blobCounter += 1;
	return `blob:shared-material-${blobCounter}`;
});
const revokeObjectURL = vi.fn();

function makeMaterial(
	overrides: Partial<StudentClassMaterialView> = {},
): StudentClassMaterialView {
	return {
		id: "mat-1",
		title: "Đề cương khóa học",
		description: "Lộ trình chi tiết 12 buổi",
		kind: "file",
		url: null,
		mimeType: "application/pdf",
		sizeBytes: 15_000_000, // > 10 MiB to prove no click-gate on dedicated viewer
		originalName: "de-cuong.pdf",
		position: 0,
		pinned: false,
		...overrides,
	};
}

const DEFAULT_CLASS = {
	id: "cls-1",
	name: "IELTS 6.5 — K12",
	status: "active" as const,
};

describe("StudentSharedMaterialView", () => {
	beforeEach(() => {
		blobCounter = 0;
		createObjectURL.mockClear();
		revokeObjectURL.mockClear();
		URL.createObjectURL = createObjectURL;
		URL.revokeObjectURL = revokeObjectURL;
		localStorage.removeItem(ACTIVE_STUDENT_ORG_KEY);
		localStorage.removeItem(ACTIVE_STUDENT_USER_KEY);
	});

	afterEach(() => {
		cleanup();
		localStorage.removeItem(ACTIVE_STUDENT_ORG_KEY);
		localStorage.removeItem(ACTIVE_STUDENT_USER_KEY);
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	it("auto-fetches PDF (>10 MiB) and image previews, renders BlobDocumentView with viewportClassName, and keeps download link available", async () => {
		const fetchMock = vi.fn(async () => {
			return new Response(new Blob(["%PDF-1.4"], { type: "application/pdf" }), {
				status: 200,
				headers: { "content-type": "application/pdf" },
			});
		});
		vi.stubGlobal("fetch", fetchMock);

		const { unmount } = render(
			<StudentSharedMaterialView
				cls={{ ...DEFAULT_CLASS, status: "paused" }}
				material={makeMaterial({ pinned: true })}
			/>,
		);

		expect(
			screen.getByTestId("student-shared-material-paused-banner"),
		).toBeTruthy();
		expect(
			screen.getByTestId("student-shared-material-pinned-badge"),
		).toBeTruthy();
		expect(
			screen.getByTestId("student-shared-material-class-status").textContent,
		).toContain("Tạm dừng");
		expect(
			screen.getByTestId("student-shared-material-preview-loading"),
		).toBeTruthy();
		expect(
			screen
				.getByTestId("student-shared-material-download-link")
				.getAttribute("href"),
		).toContain("/api/student/classes/cls-1/materials/mat-1/file?download=1");
		expect(
			screen
				.getByTestId("student-shared-material-back-link")
				.getAttribute("href"),
		).toBe("/classes/cls-1?tab=materials");

		const viewer = await screen.findByTestId("blob-document-view");
		expect(viewer.getAttribute("data-viewport-class")).toBe(
			"max-h-[75dvh] min-h-[320px]",
		);
		expect(viewer.getAttribute("data-mime")).toBe("application/pdf");
		expect(fetchMock).toHaveBeenCalledTimes(1);

		// Read-only invariant: zero write/pin/detach/upload buttons
		expect(
			screen.queryByRole("button", {
				name: /Chọn từ kho|Tải file lên|Thêm liên kết|Gỡ|Ghim|Bỏ ghim/i,
			}),
		).toBeNull();

		unmount();
		expect(revokeObjectURL).toHaveBeenCalledWith("blob:shared-material-1");
	});

	it("renders distinct preview error download testid, blocks unsafe text/html content-type with 415, and retries cleanly", async () => {
		let attempt = 0;
		const fetchMock = vi.fn(async () => {
			attempt += 1;
			if (attempt === 1) {
				return new Response("<html>xss</html>", {
					status: 200,
					headers: { "content-type": "text/html" },
				});
			}
			return new Response(new Blob(["png"], { type: "image/png" }), {
				status: 200,
				headers: { "content-type": "image/png" },
			});
		});
		vi.stubGlobal("fetch", fetchMock);

		render(
			<StudentSharedMaterialView
				cls={DEFAULT_CLASS}
				material={makeMaterial({
					id: "mat-img",
					title: "Biểu đồ mẫu",
					mimeType: "image/png",
					sizeBytes: 250_000,
				})}
			/>,
		);

		const errorBox = await screen.findByTestId(
			"student-shared-material-preview-error",
		);
		expect(errorBox.textContent).toContain(
			"Định dạng tài liệu không hỗ trợ xem trước.",
		);
		expect(createObjectURL).not.toHaveBeenCalled();

		// Strict-mode safety: header download link and error fallback download link have distinct testids
		expect(
			screen.getAllByTestId("student-shared-material-download-link"),
		).toHaveLength(1);
		expect(
			screen.getByTestId("student-shared-material-preview-error-download-link"),
		).toBeTruthy();

		fireEvent.click(
			screen.getByTestId("student-shared-material-preview-retry"),
		);
		const viewer = await screen.findByTestId("blob-document-view");
		expect(viewer.getAttribute("data-mime")).toBe("image/png");
		expect(createObjectURL).toHaveBeenCalledTimes(1);
	});

	it("renders Office files without fetching /file and keeps single primary download CTA", () => {
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);

		render(
			<StudentSharedMaterialView
				cls={DEFAULT_CLASS}
				material={makeMaterial({
					id: "mat-docx",
					title: "Mẫu Writing Task 2",
					mimeType:
						"application/vnd.openxmlformats-officedocument.wordprocessingml.document",
					originalName: "writing-task2-template.docx",
					sizeBytes: 380_000,
				})}
			/>,
		);

		expect(fetchMock).not.toHaveBeenCalled();
		expect(
			screen.getByTestId("student-shared-material-office-card"),
		).toBeTruthy();
		expect(
			screen.getByTestId("student-shared-material-filename").textContent,
		).toBe("writing-task2-template.docx");
		const downloadLinks = screen.getAllByTestId(
			"student-shared-material-download-link",
		);
		expect(downloadLinks).toHaveLength(1);
		expect(downloadLinks[0]?.textContent).toContain("Tải xuống tài liệu");
	});

	it("renders audio and video players with preload=metadata, playsInline, no autoPlay, reactive ?org=, and remounts on logout", () => {
		setActiveStudentOrgId("org-1");
		const { rerender } = render(
			<StudentSharedMaterialView
				cls={DEFAULT_CLASS}
				material={makeMaterial({
					id: "mat-audio",
					title: "Luyện phát âm",
					kind: "media",
					mimeType: "audio/mpeg",
					originalName: "pronunciation.mp3",
					sizeBytes: 4_100_000,
				})}
			/>,
		);

		const audio = screen.getByTestId(
			"student-shared-material-audio-player",
		) as HTMLAudioElement;
		expect(audio.getAttribute("preload")).toBe("metadata");
		expect(audio.hasAttribute("autoplay")).toBe(false);
		expect(audio.getAttribute("src")).toContain("org=org-1");
		expect(
			screen.getByTestId("student-shared-material-open-tab-link"),
		).toBeTruthy();

		// Switching org updates ?org= and remounts player
		act(() => {
			setActiveStudentOrgId("org-2");
		});
		const audioAfterOrg = screen.getByTestId(
			"student-shared-material-audio-player",
		) as HTMLAudioElement;
		expect(audioAfterOrg).not.toBe(audio);
		expect(audioAfterOrg.getAttribute("src")).toContain("org=org-2");

		// Cross-tab logout remounts player immediately
		act(() => {
			window.dispatchEvent(
				new StorageEvent("storage", { key: ACTIVE_STUDENT_USER_KEY }),
			);
		});
		const audioAfterLogout = screen.getByTestId(
			"student-shared-material-audio-player",
		) as HTMLAudioElement;
		expect(audioAfterLogout).not.toBe(audioAfterOrg);

		rerender(
			<StudentSharedMaterialView
				cls={DEFAULT_CLASS}
				material={makeMaterial({
					id: "mat-video",
					title: "Video bài giảng",
					kind: "media",
					mimeType: "video/mp4",
					originalName: "lesson.mp4",
					sizeBytes: 25_000_000,
				})}
			/>,
		);
		const video = screen.getByTestId(
			"student-shared-material-video-player",
		) as HTMLVideoElement;
		expect(video.getAttribute("preload")).toBe("metadata");
		expect(video.hasAttribute("playsinline")).toBe(true);
		expect(video.hasAttribute("autoplay")).toBe(false);
	});

	it("renders safe external link card without auto-redirect and blocks unsafe URLs with distinct back testid", () => {
		const openSpy = vi.spyOn(window, "open");
		const { rerender } = render(
			<StudentSharedMaterialView
				cls={DEFAULT_CLASS}
				material={makeMaterial({
					id: "mat-link",
					title: "Từ điển Mẫu",
					kind: "link",
					url: "https://dictionary.example.invalid/vocab",
					mimeType: null,
					sizeBytes: null,
					originalName: null,
				})}
			/>,
		);

		expect(openSpy).not.toHaveBeenCalled();
		expect(
			screen.getByTestId("student-shared-material-link-host").textContent,
		).toContain("dictionary.example.invalid");
		const extLink = screen.getByTestId("student-shared-material-external-link");
		expect(extLink.getAttribute("href")).toBe(
			"https://dictionary.example.invalid/vocab",
		);
		expect(extLink.getAttribute("target")).toBe("_blank");
		expect(extLink.getAttribute("rel")).toBe("noopener noreferrer");

		for (const badUrl of [
			"javascript:alert(1)",
			"data:text/html,<script>alert(1)</script>",
			"",
		]) {
			rerender(
				<StudentSharedMaterialView
					cls={DEFAULT_CLASS}
					material={makeMaterial({
						id: "mat-bad-link",
						title: "Link không an toàn",
						kind: "link",
						url: badUrl,
						mimeType: null,
						sizeBytes: null,
						originalName: null,
					})}
				/>,
			);
			const alert = screen.getByTestId("student-shared-material-unsafe-link");
			expect(alert.getAttribute("role")).toBe("alert");
			expect(
				screen.queryByTestId("student-shared-material-external-link"),
			).toBeNull();
			if (badUrl) {
				expect(alert.textContent).not.toContain(badUrl);
			}
			expect(
				screen.getAllByTestId("student-shared-material-back-link"),
			).toHaveLength(1);
			expect(
				screen.getByTestId("student-shared-material-unsafe-back-link"),
			).toBeTruthy();
		}
	});

	it("preserves loading across 403 org self-heal and null->org hydration, but aborts/revokes on real org switch or cross-tab logout", async () => {
		setActiveStudentOrgId("org-stale");
		let resolveFirst!: (res: Response) => void;
		const signals: AbortSignal[] = [];
		const fetchMock = vi.fn(
			async (_input: RequestInfo | URL, init?: RequestInit) => {
				if (init?.signal) signals.push(init.signal);
				return new Promise<Response>((resolve) => {
					resolveFirst = resolve;
				});
			},
		);
		vi.stubGlobal("fetch", fetchMock);

		const { rerender } = render(
			<StudentSharedMaterialView
				cls={DEFAULT_CLASS}
				material={makeMaterial({ id: "mat-life" })}
			/>,
		);
		expect(
			screen.getByTestId("student-shared-material-preview-loading"),
		).toBeTruthy();

		// 1. org-stale -> null during loading (403 self-heal) MUST NOT abort
		act(() => {
			clearActiveStudentOrgId();
		});
		expect(signals[0]?.aborted).toBe(false);

		// 2. null -> org-real during loading (hydration) MUST NOT abort
		act(() => {
			setActiveStudentOrgId("org-real");
		});
		expect(signals[0]?.aborted).toBe(false);

		// 3. Resolve to ready, then switch org-real -> null -> MUST revoke blob
		await act(async () => {
			resolveFirst(
				new Response(new Blob(["%PDF"], { type: "application/pdf" }), {
					status: 200,
					headers: { "content-type": "application/pdf" },
				}),
			);
		});
		await screen.findByTestId("blob-document-view");
		act(() => {
			clearActiveStudentOrgId();
		});
		await waitFor(() => {
			expect(revokeObjectURL).toHaveBeenCalledWith("blob:shared-material-1");
			expect(screen.queryByTestId("blob-document-view")).toBeNull();
		});

		// 4. Retry while activeOrgId === null, then cross-tab logout (storage key=ACTIVE_STUDENT_USER_KEY) -> MUST abort
		fireEvent.click(
			screen.getByTestId("student-shared-material-preview-retry"),
		);
		expect(signals.length).toBe(2);
		act(() => {
			window.dispatchEvent(
				new StorageEvent("storage", { key: ACTIVE_STUDENT_USER_KEY }),
			);
		});
		expect(signals[1]?.aborted).toBe(true);

		// 5. Switching between two non-null orgs during loading -> MUST abort
		setActiveStudentOrgId("org-a");
		fireEvent.click(
			screen.getByTestId("student-shared-material-preview-retry"),
		);
		expect(signals.length).toBe(3);
		act(() => {
			setActiveStudentOrgId("org-b");
		});
		expect(signals[2]?.aborted).toBe(true);

		// 6. Changing materialId resets preview cleanly
		rerender(
			<StudentSharedMaterialView
				cls={DEFAULT_CLASS}
				material={makeMaterial({ id: "mat-life-2" })}
			/>,
		);
		expect(fetchMock.mock.calls.length).toBe(4);

		// 7. Storage clear (event.key === null) also aborts in-flight fetch
		act(() => {
			window.dispatchEvent(new StorageEvent("storage", { key: null }));
		});
		expect(signals[3]?.aborted).toBe(true);
	});

	it("keeps the player when another tab records the same student, and remounts it for a different one", () => {
		syncStudentSessionUser("u-a");
		try {
			render(
				<StudentSharedMaterialView
					cls={DEFAULT_CLASS}
					material={makeMaterial({
						id: "mat-audio-tabs",
						kind: "media",
						mimeType: "audio/mpeg",
						originalName: "lesson.mp3",
					})}
				/>,
			);
			const player = () =>
				screen.getByTestId("student-shared-material-audio-player");
			const studentWrittenByAnotherTab = (newValue: string) =>
				act(() => {
					window.dispatchEvent(
						new StorageEvent("storage", {
							key: ACTIVE_STUDENT_USER_KEY,
							newValue,
						}),
					);
				});

			const initial = player();
			studentWrittenByAnotherTab("u-a");
			expect(player()).toBe(initial);

			studentWrittenByAnotherTab("u-b");
			expect(player()).not.toBe(initial);
		} finally {
			syncStudentSessionUser(null);
			resetStudentSessionUserForTests();
		}
	});

	it("keeps the document preview when another tab records the same student", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(
				async () =>
					new Response(new Blob(["%PDF-1.4"], { type: "application/pdf" }), {
						status: 200,
						headers: { "content-type": "application/pdf" },
					}),
			),
		);
		syncStudentSessionUser("u-a");
		try {
			render(
				<StudentSharedMaterialView
					cls={DEFAULT_CLASS}
					material={makeMaterial({ id: "mat-pdf-tabs" })}
				/>,
			);
			await screen.findByTestId("blob-document-view");
			act(() => {
				window.dispatchEvent(
					new StorageEvent("storage", {
						key: ACTIVE_STUDENT_USER_KEY,
						newValue: "u-a",
					}),
				);
			});
			expect(screen.getByTestId("blob-document-view")).toBeTruthy();
			expect(revokeObjectURL).not.toHaveBeenCalled();
		} finally {
			syncStudentSessionUser(null);
			resetStudentSessionUserForTests();
		}
	});

	it("keeps blob preview alive when activeOrgId hydrates null -> expectedOrgId in ready state", async () => {
		const fetchMock = vi.fn(
			async () =>
				new Response(new Blob(["%PDF-1.4"], { type: "application/pdf" }), {
					status: 200,
					headers: { "content-type": "application/pdf" },
				}),
		);
		vi.stubGlobal("fetch", fetchMock);

		render(
			<StudentSharedMaterialView
				cls={DEFAULT_CLASS}
				material={makeMaterial({ id: "mat-hydrate-ok" })}
				expectedOrgId="org-1"
			/>,
		);

		const viewer = await screen.findByTestId("blob-document-view");
		expect(viewer.getAttribute("data-url")).toBe("blob:shared-material-1");

		act(() => {
			setActiveStudentOrgId("org-1");
		});

		expect(revokeObjectURL).not.toHaveBeenCalled();
		const viewerAfter = screen.getByTestId("blob-document-view");
		expect(viewerAfter.getAttribute("data-url")).toBe("blob:shared-material-1");
	});

	it("revokes blob preview immediately when activeOrgId hydrates null -> otherOrgId (or missing expectedOrgId) in ready state", async () => {
		const fetchMock = vi.fn(
			async () =>
				new Response(new Blob(["%PDF-1.4"], { type: "application/pdf" }), {
					status: 200,
					headers: { "content-type": "application/pdf" },
				}),
		);
		vi.stubGlobal("fetch", fetchMock);

		const first = render(
			<StudentSharedMaterialView
				cls={DEFAULT_CLASS}
				material={makeMaterial({ id: "mat-hydrate-other" })}
				expectedOrgId="org-1"
			/>,
		);

		await screen.findByTestId("blob-document-view");
		act(() => {
			setActiveStudentOrgId("org-other");
		});
		await waitFor(() => {
			expect(revokeObjectURL).toHaveBeenCalledWith("blob:shared-material-1");
			expect(screen.queryByTestId("blob-document-view")).toBeNull();
		});
		first.unmount();

		clearActiveStudentOrgId();
		revokeObjectURL.mockClear();
		render(
			<StudentSharedMaterialView
				cls={DEFAULT_CLASS}
				material={makeMaterial({ id: "mat-hydrate-no-expected" })}
			/>,
		);
		await screen.findByTestId("blob-document-view");
		act(() => {
			setActiveStudentOrgId("org-1");
		});
		await waitFor(() => {
			expect(revokeObjectURL).toHaveBeenCalledWith("blob:shared-material-2");
			expect(screen.queryByTestId("blob-document-view")).toBeNull();
		});
	});

	it("revokes blob preview immediately when activeOrgId changes expectedOrgId -> null in ready state", async () => {
		setActiveStudentOrgId("org-1");
		const fetchMock = vi.fn(
			async () =>
				new Response(new Blob(["%PDF-1.4"], { type: "application/pdf" }), {
					status: 200,
					headers: { "content-type": "application/pdf" },
				}),
		);
		vi.stubGlobal("fetch", fetchMock);

		render(
			<StudentSharedMaterialView
				cls={DEFAULT_CLASS}
				material={makeMaterial({ id: "mat-org-to-null" })}
				expectedOrgId="org-1"
			/>,
		);

		await screen.findByTestId("blob-document-view");
		act(() => {
			clearActiveStudentOrgId();
		});
		await waitFor(() => {
			expect(revokeObjectURL).toHaveBeenCalledWith("blob:shared-material-1");
			expect(screen.queryByTestId("blob-document-view")).toBeNull();
		});
	});

	it("does not remount audio/video players on null -> expectedOrgId hydration, but remounts on org switch or clear", () => {
		const { unmount } = render(
			<StudentSharedMaterialView
				cls={DEFAULT_CLASS}
				material={makeMaterial({
					id: "mat-audio-hydrate",
					title: "Luyện nghe",
					kind: "media",
					mimeType: "audio/mpeg",
					originalName: "listen.mp3",
					sizeBytes: 2_000_000,
				})}
				expectedOrgId="org-1"
			/>,
		);

		const audioInitial = screen.getByTestId(
			"student-shared-material-audio-player",
		);
		act(() => {
			setActiveStudentOrgId("org-1");
		});
		expect(screen.getByTestId("student-shared-material-audio-player")).toBe(
			audioInitial,
		);

		act(() => {
			setActiveStudentOrgId("org-2");
		});
		expect(screen.getByTestId("student-shared-material-audio-player")).not.toBe(
			audioInitial,
		);
		unmount();

		clearActiveStudentOrgId();
		render(
			<StudentSharedMaterialView
				cls={DEFAULT_CLASS}
				material={makeMaterial({
					id: "mat-video-hydrate",
					title: "Bài giảng video",
					kind: "media",
					mimeType: "video/mp4",
					originalName: "video.mp4",
					sizeBytes: 12_000_000,
				})}
				expectedOrgId="org-1"
			/>,
		);

		const videoInitial = screen.getByTestId(
			"student-shared-material-video-player",
		);
		act(() => {
			setActiveStudentOrgId("org-1");
		});
		expect(screen.getByTestId("student-shared-material-video-player")).toBe(
			videoInitial,
		);

		act(() => {
			clearActiveStudentOrgId();
		});
		expect(screen.getByTestId("student-shared-material-video-player")).not.toBe(
			videoInitial,
		);
	});
});
