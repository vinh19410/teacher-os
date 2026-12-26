// @vitest-environment jsdom
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MediaDropzone } from "./media-dropzone";

afterEach(cleanup);

function makeFile(name: string, type: string, size = 128): File {
	const file = new File(["x"], name, { type });
	Object.defineProperty(file, "size", { value: size });
	return file;
}

describe("MediaDropzone — single-file default & opt-in multiple", () => {
	it("defaults to single-file mode (VocabWordRow backward compatibility)", () => {
		const onFile = vi.fn();
		const onReject = vi.fn();
		const { getByTestId, container } = render(
			<MediaDropzone
				accept="audio/*"
				maxBytes={50 * 1024 * 1024}
				onFile={onFile}
				onReject={onReject}
			/>,
		);
		const input = getByTestId("media-dropzone-input") as HTMLInputElement;
		expect(input.multiple).toBe(false);

		const dropzone = container.querySelector('[data-slot="media-dropzone"]');
		expect(dropzone?.getAttribute("data-variant")).toBe("default");
		expect(dropzone?.getAttribute("aria-label")).toBe(
			"Kéo thả file vào đây hoặc chọn file",
		);

		const f1 = makeFile("a.mp3", "audio/mpeg");
		const f2 = makeFile("b.mp3", "audio/mpeg");
		fireEvent.drop(dropzone as Element, {
			dataTransfer: { files: [f1, f2] },
		});
		expect(onFile).not.toHaveBeenCalled();
		expect(onReject).toHaveBeenCalledWith("multiple", undefined);

		fireEvent.drop(dropzone as Element, {
			dataTransfer: { files: [f1] },
		});
		expect(onFile).toHaveBeenCalledWith(f1, "audio/mpeg");
	});

	it("forwards raw File[] to onFiles when multiple=true and never nests <p> inside <p>", () => {
		const onFiles = vi.fn();
		const onReject = vi.fn();
		const { getByTestId, container } = render(
			<MediaDropzone
				accept="audio/*,video/*"
				maxBytes={50 * 1024 * 1024}
				videoMaxBytes={200 * 1024 * 1024}
				multiple
				variant="compact"
				actionLabel="Thêm file"
				draggingLabel="Thả để thêm file"
				ariaLabel="Kéo thả file vào đây hoặc thêm file"
				promptLabel={<span>Kéo thả thêm file vào đây</span>}
				hint={<span>Còn thêm được 7/10 file</span>}
				onFiles={onFiles}
				onReject={onReject}
			/>,
		);
		const input = getByTestId("media-dropzone-input") as HTMLInputElement;
		expect(input.multiple).toBe(true);

		const dropzone = container.querySelector('[data-slot="media-dropzone"]');
		expect(dropzone?.getAttribute("data-variant")).toBe("compact");
		expect(dropzone?.getAttribute("aria-label")).toBe(
			"Kéo thả file vào đây hoặc thêm file",
		);
		expect(container.querySelectorAll("p p")).toHaveLength(0);

		const f1 = makeFile("part1.mp3", "audio/mpeg");
		const bad = makeFile("notes.pdf", "application/pdf");
		fireEvent.drop(dropzone as Element, {
			dataTransfer: { files: [f1, bad] },
		});
		expect(onFiles).toHaveBeenCalledWith([f1, bad]);

		fireEvent.drop(dropzone as Element, {
			dataTransfer: { files: [] },
		});
		expect(onReject).toHaveBeenCalledWith("none");

		fireEvent.change(input, { target: { files: [f1, bad] } });
		expect(onFiles).toHaveBeenCalledTimes(2);
	});
});
