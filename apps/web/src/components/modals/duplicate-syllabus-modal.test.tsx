// @vitest-environment jsdom

import {
	CURRICULUM_IMPORT_ERROR_CODES,
	type KernelSnapshot,
} from "@teacher-os/api/contracts";
import {
	cleanup,
	fireEvent,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { useState } from "react";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SyllabusTemplate } from "@/lib/mock-data";
import {
	renderWithKernel,
	snapshotFixture,
	startKernelServer,
	syllabusRow,
} from "@/test/kernel-harness";
import { DuplicateSyllabusModal } from "./duplicate-syllabus-modal";

function makeSource(
	overrides: Partial<SyllabusTemplate> = {},
): SyllabusTemplate {
	return {
		id: "sy-src",
		name: "IELTS Writing & Speaking 7.0",
		type: "ielts",
		level: "Band 7.0",
		classId: null,
		sourceTemplateId: null,
		skills: ["Writing", "Speaking"],
		description: "Mô tả lộ trình gốc",
		totalLessons: 99, // cố ý lệch để kiểm chứng summary đếm từ modules
		modules: [
			{
				id: "m-1",
				title: "Module 1",
				description: "",
				lessons: [
					{
						id: "l-1",
						title: "Buổi 1",
						objectives: "",
						materials: "",
						kind: "lesson",
						status: "upcoming",
						bankMaterials: [
							{
								id: "mat-1",
								title: "Handout 1",
								description: "",
								kind: "link",
								url: "https://example.com/1",
								mimeType: null,
								sizeBytes: null,
								originalName: null,
								position: 0,
							},
							{
								id: "mat-2",
								title: "Handout 2",
								description: "",
								kind: "link",
								url: "https://example.com/2",
								mimeType: null,
								sizeBytes: null,
								originalName: null,
								position: 1,
							},
						],
					},
					{
						id: "l-2",
						title: "Thi giữa kỳ",
						objectives: "",
						materials: "",
						kind: "midterm",
						status: "upcoming",
					},
				],
			},
		],
		...overrides,
	};
}

function asKernelSyllabus(
	src: SyllabusTemplate,
): KernelSnapshot["syllabi"][number] {
	return syllabusRow({
		id: src.id,
		name: src.name,
		type: src.type,
		level: src.level,
		classId: src.classId,
		sourceTemplateId: src.sourceTemplateId,
		skills: src.skills,
		description: src.description,
		totalLessons: src.totalLessons,
		modules: src.modules.map((m) => ({
			id: m.id,
			title: m.title,
			description: m.description ?? "",
			lessons: m.lessons.map((l) => ({
				id: l.id,
				title: l.title,
				objectives: l.objectives,
				materials: l.materials,
				kind: l.kind,
				status: l.status,
			})),
		})),
	});
}

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("DuplicateSyllabusModal", () => {
	it("prefills metadata, truncates long emoji names safely, counts tree summary from modules, and focuses/selects name input", async () => {
		const emojiLongName = `${"a".repeat(489)}🎯${"b".repeat(10)}`;
		const src = makeSource({ name: emojiLongName });
		startKernelServer(snapshotFixture({ syllabi: [asKernelSyllabus(src)] }));

		renderWithKernel(
			<DuplicateSyllabusModal open source={src} inUse={2} onClose={() => {}} />,
		);

		const dialog = await screen.findByRole("dialog", {
			name: "Nhân bản syllabus",
		});
		const summary = within(dialog).getByTestId(
			"duplicate-syllabus-source-summary",
		);
		expect(summary.textContent).toContain(
			"1 module · 2 buổi học · 2 tài liệu ngân hàng",
		);
		expect(summary.textContent).toContain(
			"không ảnh hưởng 2 lớp đang dùng giáo trình gốc",
		);

		const nameInput = within(dialog).getByTestId(
			"duplicate-syllabus-name-input",
		) as HTMLInputElement;
		expect(nameInput.value).toBe(`${"a".repeat(489)} (Bản sao)`);
		expect(nameInput.value.length).toBeLessThanOrEqual(500);
		expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(nameInput.value)).toBe(
			false,
		);
		expect(
			within(dialog).getByText(`${nameInput.value.length}/500 ký tự`),
		).toBeTruthy();

		await waitFor(() => expect(document.activeElement).toBe(nameInput));
		expect(nameInput.selectionStart).toBe(0);
		expect(nameInput.selectionEnd).toBe(nameInput.value.length);
	});

	it("shows empty-template hint when source has 0 modules and preserves legacy/empty IELTS level and filtered skills", async () => {
		// Case A: legacy level "5.0" + legacy unknown skill
		const legacySrc = makeSource({
			id: "sy-legacy",
			name: "Legacy IELTS",
			level: "5.0",
			skills: ["Grammar", "Writing", "Writing"],
			modules: [],
		});
		startKernelServer(
			snapshotFixture({ syllabi: [asKernelSyllabus(legacySrc)] }),
		);

		renderWithKernel(
			<DuplicateSyllabusModal
				open
				source={legacySrc}
				inUse={0}
				onClose={() => {}}
			/>,
		);

		const dialog = await screen.findByRole("dialog");
		const summary = within(dialog).getByTestId(
			"duplicate-syllabus-source-summary",
		);
		expect(summary.textContent).toContain(
			"0 module · 0 buổi học · 0 tài liệu ngân hàng",
		);
		expect(summary.textContent).toContain(
			"Template gốc chưa có module hay buổi học nào",
		);
		expect(summary.textContent).toContain(
			"Bản sao mới hoàn toàn độc lập và không ảnh hưởng giáo trình gốc.",
		);

		const levelSelect = within(dialog).getByTestId(
			"duplicate-syllabus-level-select",
		) as HTMLSelectElement;
		expect(levelSelect.value).toBe("5.0");
		expect(
			within(levelSelect)
				.getAllByRole("option")
				.map((o) => o.textContent),
		).toEqual([
			"5.0",
			"Band 5.5",
			"Band 6.0",
			"Band 6.5",
			"Band 7.0",
			"Band 7.5+",
		]);

		const skillsGroup = within(dialog).getByTestId(
			"duplicate-syllabus-skills-group",
		);
		const writingBtn = within(skillsGroup).getByRole("button", {
			name: "Writing",
		});
		expect(writingBtn.getAttribute("aria-pressed")).toBe("true");
		expect(
			within(skillsGroup)
				.getByRole("button", { name: "Speaking" })
				.getAttribute("aria-pressed"),
		).toBe("false");

		// Case B: IELTS with empty level "" -> "Chưa chọn trình độ" option & empty skills
		cleanup();
		const emptyLevelSrc = makeSource({
			id: "sy-empty-level",
			name: "IELTS Không Level",
			level: "",
			skills: [],
		});
		renderWithKernel(
			<DuplicateSyllabusModal open source={emptyLevelSrc} onClose={() => {}} />,
		);
		const dialog2 = await screen.findByRole("dialog");
		const levelSelect2 = within(dialog2).getByTestId(
			"duplicate-syllabus-level-select",
		) as HTMLSelectElement;
		expect(levelSelect2.value).toBe("");
		expect(within(levelSelect2).getAllByRole("option")[0]?.textContent).toBe(
			"Chưa chọn trình độ",
		);
		// Toggle Giao tiếp -> IELTS giữ nguyên ""
		const typeGroup2 = within(dialog2).getByTestId(
			"duplicate-syllabus-type-group",
		);
		fireEvent.click(
			within(typeGroup2).getByRole("button", { name: "Giao tiếp" }),
		);
		fireEvent.click(within(typeGroup2).getByRole("button", { name: "IELTS" }));
		expect(
			(
				within(dialog2).getByTestId(
					"duplicate-syllabus-level-select",
				) as HTMLSelectElement
			).value,
		).toBe("");

		// Case C: communication source with stale level defaults to "Band 7.0" when switched to IELTS
		cleanup();
		const staleCommSrc = makeSource({
			id: "sy-stale-comm",
			name: "Giao tiếp Legacy",
			type: "communication",
			level: "Band 6.0",
			skills: [],
		});
		renderWithKernel(
			<DuplicateSyllabusModal open source={staleCommSrc} onClose={() => {}} />,
		);
		const dialog3 = await screen.findByRole("dialog");
		fireEvent.click(
			within(
				within(dialog3).getByTestId("duplicate-syllabus-type-group"),
			).getByRole("button", { name: "IELTS" }),
		);
		expect(
			(
				within(dialog3).getByTestId(
					"duplicate-syllabus-level-select",
				) as HTMLSelectElement
			).value,
		).toBe("Band 7.0");
	});

	it("toggles IELTS <-> Communication, preserves draft selections, and submits empty level/skills for communication", async () => {
		const src = makeSource();
		const server = startKernelServer(
			snapshotFixture({ syllabi: [asKernelSyllabus(src)] }),
			() => ({
				status: 201,
				body: { ok: true, id: "sy-comm-copy" },
			}),
		);
		const onDuplicated = vi.fn();

		renderWithKernel(
			<DuplicateSyllabusModal
				open
				source={src}
				onClose={() => {}}
				onDuplicated={onDuplicated}
			/>,
		);

		const dialog = await screen.findByRole("dialog");
		const typeGroup = within(dialog).getByTestId(
			"duplicate-syllabus-type-group",
		);
		// Đổi sang Giao tiếp -> ẩn Trình độ và Kỹ năng
		fireEvent.click(
			within(typeGroup).getByRole("button", { name: "Giao tiếp" }),
		);
		expect(
			within(dialog).queryByTestId("duplicate-syllabus-level-select"),
		).toBeNull();
		expect(
			within(dialog).queryByTestId("duplicate-syllabus-skills-group"),
		).toBeNull();

		// Đổi lại IELTS -> giữ nguyên lựa chọn Writing, Speaking, Band 7.0
		fireEvent.click(within(typeGroup).getByRole("button", { name: "IELTS" }));
		expect(
			(
				within(dialog).getByTestId(
					"duplicate-syllabus-level-select",
				) as HTMLSelectElement
			).value,
		).toBe("Band 7.0");
		expect(
			within(within(dialog).getByTestId("duplicate-syllabus-skills-group"))
				.getByRole("button", { name: "Writing" })
				.getAttribute("aria-pressed"),
		).toBe("true");

		// Chuyển lại Giao tiếp và submit -> gửi level: "" và skills: []
		fireEvent.click(
			within(typeGroup).getByRole("button", { name: "Giao tiếp" }),
		);
		fireEvent.click(
			within(dialog).getByTestId("duplicate-syllabus-submit-btn"),
		);

		await waitFor(() =>
			expect(onDuplicated).toHaveBeenCalledWith("sy-comm-copy"),
		);
		expect(server.writes).toHaveLength(1);
		expect(server.writes[0]).toEqual({
			method: "POST",
			path: "/api/syllabus-templates/sy-src/duplicate",
			body: {
				name: "IELTS Writing & Speaking 7.0 (Bản sao)",
				type: "communication",
				level: "",
				skills: [],
				description: "Mô tả lộ trình gốc",
			},
		});
	});

	it("validates inline errors cleanly separated from server error and blocks POST", async () => {
		const src = makeSource();
		const server = startKernelServer(
			snapshotFixture({ syllabi: [asKernelSyllabus(src)] }),
		);

		renderWithKernel(
			<DuplicateSyllabusModal open source={src} onClose={() => {}} />,
		);

		const dialog = await screen.findByRole("dialog");
		const nameInput = within(dialog).getByTestId(
			"duplicate-syllabus-name-input",
		) as HTMLInputElement;
		const submitBtn = within(dialog).getByTestId(
			"duplicate-syllabus-submit-btn",
		);

		// Tên rỗng -> lỗi inline ở field Tên, không có duplicate-syllabus-error
		fireEvent.change(nameInput, { target: { value: "   " } });
		fireEvent.click(submitBtn);
		expect(
			within(dialog).getByText("Vui lòng nhập tên syllabus mới."),
		).toBeTruthy();
		expect(within(dialog).queryByTestId("duplicate-syllabus-error")).toBeNull();

		// Tên > 500 ký tự -> lỗi inline vượt trần
		fireEvent.change(nameInput, { target: { value: "x".repeat(501) } });
		fireEvent.click(submitBtn);
		expect(
			within(dialog).getByText("Tên syllabus tối đa 500 ký tự."),
		).toBeTruthy();

		// Tên hợp lệ nhưng bỏ hết kỹ năng IELTS -> lỗi inline ở Kỹ năng
		fireEvent.change(nameInput, { target: { value: "Tên hợp lệ" } });
		const skillsGroup = within(dialog).getByTestId(
			"duplicate-syllabus-skills-group",
		);
		fireEvent.click(
			within(skillsGroup).getByRole("button", { name: "Writing" }),
		);
		fireEvent.click(
			within(skillsGroup).getByRole("button", { name: "Speaking" }),
		);
		fireEvent.click(submitBtn);
		expect(within(dialog).getByText("Chọn ít nhất một kỹ năng.")).toBeTruthy();
		expect(server.writes).toHaveLength(0);

		// Chọn lại 1 kỹ năng -> xóa lỗi inline
		fireEvent.click(
			within(skillsGroup).getByRole("button", { name: "Reading" }),
		);
		expect(within(dialog).queryByText("Chọn ít nhất một kỹ năng.")).toBeNull();
	});

	it("re-hydrates fields and resets errors when reopened or switching source template", async () => {
		const srcA = makeSource({ id: "sy-a", name: "Nguồn A" });
		const srcB = makeSource({
			id: "sy-b",
			name: "Nguồn B",
			type: "communication",
			level: "",
			skills: [],
			description: "Mô tả B",
		});
		startKernelServer(
			snapshotFixture({
				syllabi: [asKernelSyllabus(srcA), asKernelSyllabus(srcB)],
			}),
		);

		function Harness() {
			const [open, setOpen] = useState(true);
			const [src, setSrc] = useState<SyllabusTemplate>(srcA);
			return (
				<div>
					<button type="button" onClick={() => setOpen(true)}>
						Mở lại
					</button>
					<button type="button" onClick={() => setSrc(srcB)}>
						Đổi sang B
					</button>
					<DuplicateSyllabusModal
						open={open}
						source={src}
						onClose={() => setOpen(false)}
					/>
				</div>
			);
		}

		renderWithKernel(<Harness />);
		const dialog = await screen.findByRole("dialog");
		const nameInput = within(dialog).getByTestId(
			"duplicate-syllabus-name-input",
		) as HTMLInputElement;
		fireEvent.change(nameInput, { target: { value: "   " } });
		fireEvent.click(
			within(dialog).getByTestId("duplicate-syllabus-submit-btn"),
		);
		expect(
			within(dialog).getByText("Vui lòng nhập tên syllabus mới."),
		).toBeTruthy();

		// Đóng rồi mở lại -> reset sạch input & error
		fireEvent.click(
			within(dialog).getByTestId("duplicate-syllabus-cancel-btn"),
		);
		expect(screen.queryByRole("dialog")).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "Mở lại" }));
		const reopened = await screen.findByRole("dialog");
		expect(
			(
				within(reopened).getByTestId(
					"duplicate-syllabus-name-input",
				) as HTMLInputElement
			).value,
		).toBe("Nguồn A (Bản sao)");
		expect(
			within(reopened).queryByText("Vui lòng nhập tên syllabus mới."),
		).toBeNull();

		// Đổi source sang B -> re-hydrate từ B
		fireEvent.click(screen.getByRole("button", { name: "Đổi sang B" }));
		expect(
			(
				within(reopened).getByTestId(
					"duplicate-syllabus-name-input",
				) as HTMLInputElement
			).value,
		).toBe("Nguồn B (Bản sao)");
		expect(
			within(reopened).queryByTestId("duplicate-syllabus-skills-group"),
		).toBeNull();
	});

	it("toasts, closes, and navigates only after snapshot refreshes on success", async () => {
		const src = makeSource();
		const server = startKernelServer(
			snapshotFixture({ syllabi: [asKernelSyllabus(src)] }),
			(_req, srv) => {
				srv.snapshot.syllabi.push(
					asKernelSyllabus(makeSource({ id: "sy-dup", name: "Bản sao mới" })),
				);
				return { status: 201, body: { ok: true, id: "sy-dup" } };
			},
		);
		const toastSpy = vi.spyOn(toast, "success");
		const onClose = vi.fn();
		const onDuplicated = vi.fn();

		renderWithKernel(
			<DuplicateSyllabusModal
				open
				source={src}
				onClose={onClose}
				onDuplicated={onDuplicated}
			/>,
		);

		const dialog = await screen.findByRole("dialog");
		fireEvent.change(
			within(dialog).getByTestId("duplicate-syllabus-name-input"),
			{ target: { value: "Bản sao mới" } },
		);
		fireEvent.click(
			within(dialog).getByTestId("duplicate-syllabus-submit-btn"),
		);

		await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
		expect(onDuplicated).toHaveBeenCalledWith("sy-dup");
		expect(toastSpy).toHaveBeenCalledWith(
			'Đã nhân bản giáo trình "Bản sao mới".',
		);
		expect(server.snapshotLoads).toBe(2);
	});

	it("handles committed write (refetch 503): blocks replay, withholds toast/navigation until reconcile succeeds", async () => {
		const src = makeSource();
		const server = startKernelServer(
			snapshotFixture({ syllabi: [asKernelSyllabus(src)] }),
			(_req, srv) => {
				srv.snapshotReply = () => ({ status: 503, body: {} });
				return { status: 201, body: { ok: true, id: "sy-committed" } };
			},
		);
		vi.spyOn(console, "warn").mockImplementation(() => {});
		const toastSpy = vi.spyOn(toast, "success");
		const onClose = vi.fn();
		const onDuplicated = vi.fn();

		renderWithKernel(
			<DuplicateSyllabusModal
				open
				source={src}
				onClose={onClose}
				onDuplicated={onDuplicated}
			/>,
		);

		const dialog = await screen.findByRole("dialog");
		fireEvent.click(
			within(dialog).getByTestId("duplicate-syllabus-submit-btn"),
		);

		const reloadBtn = await within(dialog).findByRole("button", {
			name: "Tải lại",
		});
		expect(
			(
				within(dialog).getByTestId(
					"duplicate-syllabus-submit-btn",
				) as HTMLButtonElement
			).disabled,
		).toBe(true);
		expect(onClose).not.toHaveBeenCalled();
		expect(onDuplicated).not.toHaveBeenCalled();
		expect(toastSpy).not.toHaveBeenCalled();

		server.snapshotReply = undefined;
		fireEvent.click(reloadBtn);

		await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
		expect(toastSpy).toHaveBeenCalledTimes(1);
		expect(toastSpy).toHaveBeenCalledWith(
			'Đã nhân bản giáo trình "IELTS Writing & Speaking 7.0 (Bản sao)".',
		);
		expect(onDuplicated).toHaveBeenCalledWith("sy-committed");
		expect(server.writes).toHaveLength(1);
	});

	it("handles outcome-unknown (503 POST): closes on reconcile without toast.success or navigation", async () => {
		const src = makeSource();
		startKernelServer(
			snapshotFixture({ syllabi: [asKernelSyllabus(src)] }),
			() => ({
				status: 503,
				body: {},
			}),
		);
		vi.spyOn(console, "warn").mockImplementation(() => {});
		const toastSpy = vi.spyOn(toast, "success");
		const onClose = vi.fn();
		const onDuplicated = vi.fn();

		renderWithKernel(
			<DuplicateSyllabusModal
				open
				source={src}
				onClose={onClose}
				onDuplicated={onDuplicated}
			/>,
		);

		const dialog = await screen.findByRole("dialog");
		fireEvent.click(
			within(dialog).getByTestId("duplicate-syllabus-submit-btn"),
		);

		const reconcileBtn = await within(dialog).findByRole("button", {
			name: "Tải lại & kiểm tra",
		});
		expect(
			(
				within(dialog).getByTestId(
					"duplicate-syllabus-submit-btn",
				) as HTMLButtonElement
			).disabled,
		).toBe(true);

		fireEvent.click(reconcileBtn);
		await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
		expect(toastSpy).not.toHaveBeenCalled();
		expect(onDuplicated).not.toHaveBeenCalled();
	});

	it("locks form and ignores Escape/overlay while request is in flight", async () => {
		const src = makeSource();
		let resolveWrite: () => void = () => {};
		startKernelServer(
			snapshotFixture({ syllabi: [asKernelSyllabus(src)] }),
			() =>
				new Promise((resolve) => {
					resolveWrite = () =>
						resolve({ status: 201, body: { ok: true, id: "sy-slow" } });
				}),
		);
		const onClose = vi.fn();

		renderWithKernel(
			<DuplicateSyllabusModal open source={src} onClose={onClose} />,
		);

		const dialog = await screen.findByRole("dialog");
		const submitBtn = within(dialog).getByTestId(
			"duplicate-syllabus-submit-btn",
		) as HTMLButtonElement;
		fireEvent.click(submitBtn);

		await waitFor(() => expect(submitBtn.disabled).toBe(true));
		expect(submitBtn.textContent).toBe("Đang nhân bản…");
		expect(submitBtn.getAttribute("aria-busy")).toBe("true");
		expect(
			(
				within(dialog).getByTestId(
					"duplicate-syllabus-cancel-btn",
				) as HTMLButtonElement
			).disabled,
		).toBe(true);

		fireEvent.keyDown(document, { key: "Escape" });
		fireEvent.click(dialog.parentElement as HTMLElement);
		expect(onClose).not.toHaveBeenCalled();

		resolveWrite();
		await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
	});

	it("maps 404, 422 CURRICULUM_TEMPLATE_TOO_LARGE, 422 CURRICULUM_MATERIAL_NOT_FOUND, and generic 400/422 errors while keeping user input", async () => {
		const src = makeSource();
		let nextReply: { status: number; body: Record<string, unknown> } = {
			status: 404,
			body: { error: "syllabus not found" },
		};
		const server = startKernelServer(
			snapshotFixture({ syllabi: [asKernelSyllabus(src)] }),
			() => nextReply,
		);
		vi.spyOn(console, "warn").mockImplementation(() => {});
		const onClose = vi.fn();

		renderWithKernel(
			<DuplicateSyllabusModal open source={src} onClose={onClose} />,
		);

		const dialog = await screen.findByRole("dialog");
		const nameInput = within(dialog).getByTestId(
			"duplicate-syllabus-name-input",
		) as HTMLInputElement;
		const submitBtn = within(dialog).getByTestId(
			"duplicate-syllabus-submit-btn",
		);
		fireEvent.change(nameInput, { target: { value: "Tên giữ lại" } });

		// 1) 404 -> thông báo đã xóa + gọi refresh()
		const loadsBefore404 = server.snapshotLoads;
		fireEvent.click(submitBtn);
		const errEl = await within(dialog).findByTestId("duplicate-syllabus-error");
		expect(errEl.textContent).toBe(
			"Giáo trình gốc không còn tồn tại hoặc đã bị xóa. Dữ liệu đã được tải lại.",
		);
		await waitFor(() =>
			expect(server.snapshotLoads).toBeGreaterThan(loadsBefore404),
		);
		expect(nameInput.value).toBe("Tên giữ lại");
		expect(onClose).not.toHaveBeenCalled();

		// 2) 422 CURRICULUM_TEMPLATE_TOO_LARGE
		nextReply = {
			status: 422,
			body: {
				error: "Template quá lớn để nhân bản.",
				code: CURRICULUM_IMPORT_ERROR_CODES.CURRICULUM_TEMPLATE_TOO_LARGE,
			},
		};
		fireEvent.click(submitBtn);
		await waitFor(() =>
			expect(
				within(dialog).getByTestId("duplicate-syllabus-error").textContent,
			).toBe(
				"Giáo trình quá lớn (vượt giới hạn 500 mục gồm module, buổi học và tài liệu liên kết) nên không thể nhân bản.",
			),
		);

		// 3) 422 CURRICULUM_MATERIAL_NOT_FOUND -> thông báo + gọi refresh()
		const loadsBeforeMat = server.snapshotLoads;
		nextReply = {
			status: 422,
			body: {
				error: "material-not-found",
				materialId: "mat-1",
				code: CURRICULUM_IMPORT_ERROR_CODES.CURRICULUM_MATERIAL_NOT_FOUND,
			},
		};
		fireEvent.click(submitBtn);
		await waitFor(() =>
			expect(
				within(dialog).getByTestId("duplicate-syllabus-error").textContent,
			).toBe(
				"Một tài liệu ngân hàng gắn trong giáo trình gốc vừa bị xóa hoặc không còn tồn tại. Dữ liệu đã được tải lại, vui lòng kiểm tra lại giáo trình gốc.",
			),
		);
		await waitFor(() =>
			expect(server.snapshotLoads).toBeGreaterThan(loadsBeforeMat),
		);

		// 4) Generic 400 fallback
		nextReply = { status: 400, body: { error: "invalid body" } };
		fireEvent.click(submitBtn);
		await waitFor(() =>
			expect(
				within(dialog).getByTestId("duplicate-syllabus-error").textContent,
			).toBe(
				"Không lưu được — dữ liệu chưa được ghi lên máy chủ. Vui lòng kiểm tra và thử lại.",
			),
		);
	});
});
