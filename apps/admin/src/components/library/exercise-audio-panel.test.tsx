// @vitest-environment jsdom

import { QueryClientProvider } from "@tanstack/react-query";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAdminQueryClient } from "@/lib/query-client";
import { ExerciseAudioPanel } from "./exercise-audio-panel";

const mocks = vi.hoisted(() => ({
	uploadAdminLibraryExerciseAudio: vi.fn(),
	deleteAdminLibraryExerciseAudio: vi.fn(),
	toastSuccess: vi.fn(),
	toastError: vi.fn(),
}));

vi.mock("@/lib/repos/library", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@/lib/repos/library")>();
	return {
		...actual,
		uploadAdminLibraryExerciseAudio: mocks.uploadAdminLibraryExerciseAudio,
		deleteAdminLibraryExerciseAudio: mocks.deleteAdminLibraryExerciseAudio,
	};
});

vi.mock("sonner", () => ({
	toast: {
		success: mocks.toastSuccess,
		error: mocks.toastError,
	},
}));

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function mount(node: ReactNode): HTMLDivElement {
	container = document.createElement("div");
	document.body.appendChild(container);
	root = createRoot(container);
	act(() => {
		root?.render(
			<QueryClientProvider client={createAdminQueryClient()}>
				{node}
			</QueryClientProvider>,
		);
	});
	return container;
}

function rerender(node: ReactNode) {
	act(() => {
		root?.render(
			<QueryClientProvider client={createAdminQueryClient()}>
				{node}
			</QueryClientProvider>,
		);
	});
}

function selectAudioFile(input: HTMLInputElement, file: File) {
	Object.defineProperty(input, "files", {
		configurable: true,
		value: [file],
	});
	act(() => {
		input.dispatchEvent(new Event("change", { bubbles: true }));
	});
}

function setInputValue(input: HTMLInputElement, value: string) {
	const setter = Object.getOwnPropertyDescriptor(
		HTMLInputElement.prototype,
		"value",
	)?.set;
	act(() => {
		setter?.call(input, value);
		input.dispatchEvent(new Event("input", { bubbles: true }));
		input.dispatchEvent(new Event("change", { bubbles: true }));
	});
}

afterEach(() => {
	act(() => {
		root?.unmount();
	});
	container?.remove();
	root = null;
	container = null;
	vi.clearAllMocks();
});

beforeEach(() => {
	mocks.uploadAdminLibraryExerciseAudio.mockReset();
	mocks.deleteAdminLibraryExerciseAudio.mockReset();
});

describe("ExerciseAudioPanel", () => {
	it("edit mode: tải file audio hợp lệ gọi PUT R2 và reset audioUrl local về ''", async () => {
		const onAudioUrlChange = vi.fn();
		const onExerciseAudioUpdated = vi.fn();
		mocks.uploadAdminLibraryExerciseAudio.mockResolvedValue({
			exercise: {
				id: "ex-1",
				skill: "listening",
				part: "s1",
				type: "mcq1",
				title: "L1",
				band: "5.5",
				level: "foundation",
				intro: "",
				passage: "",
				transcript: "",
				audioUrl: "",
				hasAudio: true,
				audioName: "track.mp3",
				audioSource: "r2",
				imageUrl: "",
				questions: [{ stem: "Q1", opts: ["A", "B", "C"], answer: "A" }],
				optionBank: [],
				note: "",
				status: "ready",
				createdAt: "2026-10-01T00:00:00.000Z",
				updatedAt: "2026-10-02T00:00:00.000Z",
			},
			propagatedCount: 3,
		});

		const host = mount(
			<ExerciseAudioPanel
				mode="edit"
				exerciseId="ex-1"
				status="ready"
				hasAudio
				audioName="old.mp3"
				audioSource="external"
				cacheBust="123"
				audioUrl="https://listenaminute.com/a/old.mp3"
				onAudioUrlChange={onAudioUrlChange}
				onExerciseAudioUpdated={onExerciseAudioUpdated}
			/>,
		);

		const audioEl = host.querySelector("audio");
		expect(audioEl).not.toBeNull();
		expect(audioEl?.getAttribute("crossorigin")).toBeNull();
		expect(audioEl?.getAttribute("src")).toContain(
			"/api/admin/library/exercises/ex-1/audio?v=123",
		);

		const fileInput = host.querySelector(
			'input[type="file"]',
		) as HTMLInputElement;
		const file = new File(["mp3"], "track.mp3", { type: "audio/mpeg" });
		await act(async () => {
			selectAudioFile(fileInput, file);
			await Promise.resolve();
		});

		expect(mocks.uploadAdminLibraryExerciseAudio).toHaveBeenCalledWith(
			"ex-1",
			file,
			expect.objectContaining({
				onProgress: expect.any(Function),
				signal: expect.any(AbortSignal),
			}),
		);
		expect(onAudioUrlChange).toHaveBeenCalledWith("");
		expect(onExerciseAudioUpdated).toHaveBeenCalledTimes(1);
		expect(mocks.toastSuccess).toHaveBeenCalledWith(
			expect.stringContaining("đã đồng bộ 3 bài đã giao"),
		);
	});

	it("từ chối client-side file sai định dạng và file > 50MB", () => {
		const host = mount(
			<ExerciseAudioPanel
				mode="edit"
				exerciseId="ex-1"
				status="draft"
				hasAudio={false}
				audioName=""
				audioSource="none"
				audioUrl=""
				onAudioUrlChange={vi.fn()}
			/>,
		);

		const fileInput = host.querySelector(
			'input[type="file"]',
		) as HTMLInputElement;
		const badFile = new File(["txt"], "bad.txt", { type: "text/plain" });
		selectAudioFile(fileInput, badFile);
		expect(host.querySelector('[role="alert"]')?.textContent).toContain(
			"không hỗ trợ",
		);

		const hugeFile = new File(["audio"], "huge.mp3", { type: "audio/mpeg" });
		Object.defineProperty(hugeFile, "size", { value: 51 * 1024 * 1024 });
		selectAudioFile(fileInput, hugeFile);
		expect(host.querySelector('[role="alert"]')?.textContent).toContain(
			"50 MB",
		);
		expect(mocks.uploadAdminLibraryExerciseAudio).not.toHaveBeenCalled();
	});

	it("khoá nút Xoá audio khi status === ready và cho phép xoá khi draft", async () => {
		const host = mount(
			<ExerciseAudioPanel
				mode="edit"
				exerciseId="ex-1"
				status="ready"
				hasAudio
				audioName="track.mp3"
				audioSource="r2"
				audioUrl=""
				onAudioUrlChange={vi.fn()}
			/>,
		);
		const deleteBtn = Array.from(host.querySelectorAll("button")).find((b) =>
			b.textContent?.includes("Xoá audio"),
		) as HTMLButtonElement;
		expect(deleteBtn.disabled).toBe(true);
		expect(deleteBtn.title).toContain("Bản nháp");

		mocks.deleteAdminLibraryExerciseAudio.mockResolvedValue({
			exercise: {
				id: "ex-1",
				audioSource: "none",
				hasAudio: false,
				audioName: "",
				audioUrl: "",
			},
			propagatedCount: 0,
		});

		rerender(
			<ExerciseAudioPanel
				mode="edit"
				exerciseId="ex-1"
				status="draft"
				hasAudio
				audioName="track.mp3"
				audioSource="r2"
				audioUrl=""
				onAudioUrlChange={vi.fn()}
			/>,
		);

		const enabledDeleteBtn = Array.from(host.querySelectorAll("button")).find(
			(b) => b.textContent?.includes("Xoá audio"),
		) as HTMLButtonElement;
		expect(enabledDeleteBtn.disabled).toBe(false);
		await act(async () => {
			enabledDeleteBtn.click();
			await Promise.resolve();
		});
		expect(mocks.deleteAdminLibraryExerciseAudio).toHaveBeenCalledWith("ex-1");
	});

	it("create mode: chọn file và nhập link ngoài loại trừ lẫn nhau", () => {
		const onAudioUrlChange = vi.fn();
		const onPendingFileChange = vi.fn();
		const host = mount(
			<ExerciseAudioPanel
				mode="create"
				status="ready"
				hasAudio={false}
				audioName=""
				audioSource="none"
				audioUrl="https://listenaminute.com/a/init.mp3"
				onAudioUrlChange={onAudioUrlChange}
				pendingAudioFile={null}
				onPendingFileChange={onPendingFileChange}
			/>,
		);

		const fileInput = host.querySelector(
			'input[type="file"]',
		) as HTMLInputElement;
		const file = new File(["mp3"], "clip.mp3", { type: "audio/mpeg" });
		selectAudioFile(fileInput, file);
		expect(onPendingFileChange).toHaveBeenCalledWith(file);
		expect(onAudioUrlChange).toHaveBeenCalledWith("");

		onPendingFileChange.mockReset();
		rerender(
			<ExerciseAudioPanel
				mode="create"
				status="ready"
				hasAudio={false}
				audioName=""
				audioSource="none"
				audioUrl=""
				onAudioUrlChange={onAudioUrlChange}
				pendingAudioFile={file}
				onPendingFileChange={onPendingFileChange}
			/>,
		);
		const urlInput = host.querySelector(
			'input[placeholder="https://listenaminute.com/..."]',
		) as HTMLInputElement;
		setInputValue(urlInput, "https://listenaminute.com/a/new.mp3");
		expect(onPendingFileChange).toHaveBeenCalledWith(null);
	});
});
