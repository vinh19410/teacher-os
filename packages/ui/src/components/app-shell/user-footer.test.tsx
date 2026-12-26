import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ShellLinkProvider } from "./nav-group";
import { UserFooter } from "./user-footer";

afterEach(() => {
	cleanup();
});

const baseUser = {
	name: "Nguyễn Văn A",
	email: "a@example.com",
	initials: "NA",
	label: "Hồ sơ cá nhân",
};

describe("UserFooter", () => {
	it("trailing là node anh em với control trong cùng wrapper flex (không lồng vào link)", () => {
		render(
			<UserFooter
				user={{
					...baseUser,
					href: "/profile",
					emailTestId: "sidebar-user-email",
					trailing: (
						<button type="button" aria-label="Đăng xuất">
							out
						</button>
					),
				}}
			/>,
		);

		const link = screen.getByRole("link", { name: baseUser.label });
		const logout = screen.getByRole("button", { name: "Đăng xuất" });

		// Nút đăng xuất không được lồng vào link hồ sơ (button trong <a> là
		// HTML không hợp lệ và làm hỏng click đăng xuất).
		expect(logout.closest("a")).toBeNull();
		// Cùng parent = cùng hàng flex; trailing phải là node cuối wrapper.
		const wrapper = logout.parentElement;
		expect(wrapper).toBe(link.parentElement);
		if (!wrapper) throw new Error("wrapper không tồn tại");
		const siblings = [...wrapper.children];
		expect(siblings[siblings.length - 1]).toBe(logout);
		expect(siblings).toHaveLength(2);
		// Wrapper là flex container (invariant bố cục một hàng).
		expect(wrapper.classList.contains("flex")).toBe(true);
		// Testid email giữ nguyên cho e2e.
		expect(screen.getByTestId("sidebar-user-email")).toBeTruthy();
	});

	it("không có trailing: wrapper chỉ chứa control, không thêm node thừa", () => {
		const { container } = render(
			<UserFooter user={{ ...baseUser, href: "/profile" }} />,
		);

		const link = screen.getByRole("link", { name: baseUser.label });
		const onlyWrapper = link.parentElement;
		if (!onlyWrapper) throw new Error("wrapper không tồn tại");
		expect(onlyWrapper.children).toHaveLength(1);
		expect(screen.queryByRole("button", { name: "Đăng xuất" })).toBeNull();
		// Vẫn là flex container (student dùng cùng component, bố cục không đổi).
		expect(onlyWrapper.classList.contains("flex")).toBe(true);
		expect(container.querySelector("a")?.getAttribute("href")).toBe("/profile");
	});

	it("control button + menu: bấm mở popover, Escape đóng (wrapper ref vẫn hoạt động)", () => {
		render(
			<UserFooter
				user={{
					...baseUser,
					menu: <div>menu-đăng-xuất</div>,
				}}
			/>,
		);

		const control = screen.getByRole("button", { name: baseUser.label });
		expect(screen.queryByText("menu-đăng-xuất")).toBeNull();
		// Không có trailing: wrapper chỉ chứa control (không thêm node thừa).
		expect(control.parentElement?.children).toHaveLength(1);

		fireEvent.click(control);
		expect(control.getAttribute("aria-expanded")).toBe("true");
		expect(screen.getByText("menu-đăng-xuất")).toBeTruthy();

		// Menu popover phải ở trong wrapper `relative` — nếu `relative` bị bỏ,
		// popover neo vào aside `fixed` và nhảy khỏi sidebar.
		const menuHost = screen.getByText("menu-đăng-xuất").parentElement;
		if (!menuHost) throw new Error("menu host không tồn tại");
		expect(menuHost.classList.contains("absolute")).toBe(true);
		expect(menuHost.parentElement).toBe(control.parentElement);

		fireEvent.keyDown(document, { key: "Escape" });
		expect(control.getAttribute("aria-expanded")).toBe("false");
		expect(screen.queryByText("menu-đăng-xuất")).toBeNull();
	});

	it("collapsed: wrapper xếp dọc ở rail (lg:flex-col), control giữ hit-area full (lg:w-full)", () => {
		render(
			<UserFooter
				collapsed
				user={{
					...baseUser,
					href: "/profile",
					trailing: (
						<button type="button" aria-label="Đăng xuất">
							out
						</button>
					),
				}}
			/>,
		);

		const link = screen.getByRole("link", { name: baseUser.label });
		const logout = screen.getByRole("button", { name: "Đăng xuất" });
		const wrapper = link.parentElement;
		if (!wrapper) throw new Error("wrapper không tồn tại");

		// Rail thu gọn 64px: avatar rồi nút đăng xuất, xếp dọc dưới 1024px
		// vẫn là hàng ngang (lg:* chỉ áp dụng desktop).
		expect(wrapper.classList.contains("lg:flex-col")).toBe(true);
		expect(link.className).toContain("lg:w-full");
		expect(logout.closest("a")).toBeNull();
	});

	it("TextBlock khóa grid-cols-1 và min-w-0 để tên + badge + email dài không tràn ngang", () => {
		const longName = "Trung tâm Tài Liệu Tiếng Anh 1795543335456";
		const longEmail = "e2e-1795543335456-r4b383@test.local";
		render(
			<UserFooter
				user={{
					...baseUser,
					name: longName,
					email: longEmail,
					href: "/profile",
					emailTestId: "sidebar-user-email",
					badge: <span data-testid="user-plan">PRO</span>,
				}}
			/>,
		);

		const nameSpan = screen.getByText(longName);
		expect(nameSpan.classList.contains("min-w-0")).toBe(true);
		expect(nameSpan.classList.contains("truncate")).toBe(true);

		const nameRow = nameSpan.parentElement;
		if (!nameRow) throw new Error("nameRow không tồn tại");
		expect(nameRow.classList.contains("flex")).toBe(true);
		expect(nameRow.classList.contains("min-w-0")).toBe(true);

		const textBlock = nameRow.parentElement;
		if (!textBlock) throw new Error("textBlock không tồn tại");
		expect(textBlock.classList.contains("grid")).toBe(true);
		expect(textBlock.classList.contains("min-w-0")).toBe(true);
		expect(textBlock.classList.contains("flex-1")).toBe(true);
		expect(textBlock.classList.contains("grid-cols-1")).toBe(true);

		const emailSpan = screen.getByTestId("sidebar-user-email");
		expect(emailSpan.classList.contains("truncate")).toBe(true);
	});

	it("control button có menu: bấm mở menu không gọi user.onClick và Escape gọi preventDefault() khi không có dialog", () => {
		const onClick = vi.fn();
		render(
			<UserFooter
				user={{
					...baseUser,
					onClick,
					menu: <div>menu-học-viên</div>,
				}}
			/>,
		);

		const control = screen.getByRole("button", { name: baseUser.label });
		fireEvent.click(control);
		expect(control.getAttribute("aria-expanded")).toBe("true");
		expect(screen.getByText("menu-học-viên")).toBeTruthy();
		expect(onClick).not.toHaveBeenCalled();

		// Khi có modal/dialog mở chồng lên (gồm cả Base UI DialogPopup dùng data-open không có aria-modal), Escape phải nhường cho dialog.
		for (const setupAttrs of [
			{ role: "dialog", "aria-modal": "true" },
			{ role: "dialog", "data-open": "" },
		] as const) {
			const modal = document.createElement("div");
			for (const [k, v] of Object.entries(setupAttrs)) {
				modal.setAttribute(k, v);
			}
			document.body.appendChild(modal);
			try {
				const modalEsc = new KeyboardEvent("keydown", {
					key: "Escape",
					bubbles: true,
					cancelable: true,
				});
				act(() => {
					document.dispatchEvent(modalEsc);
				});
				expect(modalEsc.defaultPrevented).toBe(false);
				expect(screen.getByText("menu-học-viên")).toBeTruthy();
			} finally {
				modal.remove();
			}
		}

		// Khi không có dialog, Escape đóng menu, gọi preventDefault() để drawer không đóng theo và trả focus về trigger.
		const esc = new KeyboardEvent("keydown", {
			key: "Escape",
			bubbles: true,
			cancelable: true,
		});
		act(() => {
			document.dispatchEvent(esc);
		});
		expect(esc.defaultPrevented).toBe(true);
		expect(control.getAttribute("aria-expanded")).toBe("false");
		expect(screen.queryByText("menu-học-viên")).toBeNull();
		expect(document.activeElement).toBe(control);
	});

	it("uses ShellLinkProvider when rendering user.href so basepath router links resolve cleanly", () => {
		const onClick = vi.fn();
		render(
			<ShellLinkProvider
				linkComponent={({
					href,
					className,
					"aria-label": ariaLabel,
					title,
					onClick: handleClick,
					children,
				}) => (
					<a
						href={`/teacher${href}`}
						className={className}
						aria-label={ariaLabel}
						title={title}
						onClick={(event) => {
							event.preventDefault();
							handleClick?.(event);
						}}
					>
						{children}
					</a>
				)}
			>
				<UserFooter
					user={{
						...baseUser,
						href: "/profile",
						title: "Nguyễn Văn A (a@example.com)",
						onClick,
					}}
				/>
			</ShellLinkProvider>,
		);

		const link = screen.getByRole("link", { name: baseUser.label });
		expect(link.getAttribute("href")).toBe("/teacher/profile");
		expect(link.getAttribute("title")).toBe("Nguyễn Văn A (a@example.com)");
		fireEvent.click(link);
		expect(onClick).toHaveBeenCalledTimes(1);
	});

	it("lets a function menu close itself and returns focus to the trigger", () => {
		render(
			<UserFooter
				collapsed
				user={{
					...baseUser,
					label: "Tài khoản",
					menu: ({ close }) => (
						<button type="button" onClick={close}>
							đóng-menu
						</button>
					),
				}}
			/>,
		);
		const trigger = screen.getByRole("button", { name: "Tài khoản" });
		fireEvent.click(trigger);
		const item = screen.getByRole("button", { name: "đóng-menu" });
		// Rail 64px: popover chiếm hết bề ngang để không bị sidebar cắt.
		expect(item.parentElement?.classList.contains("lg:left-0")).toBe(true);
		fireEvent.click(item);
		expect(screen.queryByRole("button", { name: "đóng-menu" })).toBeNull();
		expect(trigger.getAttribute("aria-expanded")).toBe("false");
		expect(document.activeElement).toBe(trigger);
	});
});
