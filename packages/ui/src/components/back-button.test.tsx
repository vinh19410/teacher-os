import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BackButton, BackButtonIcon, backButtonVariants } from "./back-button";

afterEach(() => {
	cleanup();
});

describe("BackButton", () => {
	it("renders a button with hidden arrow icon, clean accessible name, and default touch-target classes", () => {
		render(<BackButton>Quay lại</BackButton>);

		const button = screen.getByRole("button", { name: "Quay lại" });
		expect(button.getAttribute("type")).toBe("button");
		expect(button.className).toContain("min-h-11");
		expect(button.className).toContain("sm:min-h-10");
		expect(button.className).toContain("border-input");
		expect(button.className).toContain("w-fit");
		expect(button.className).toContain(
			"focus-visible:shadow-[var(--focus-ring)]",
		);

		const svg = button.querySelector("svg");
		expect(svg).not.toBeNull();
		expect(svg?.getAttribute("aria-hidden")).toBe("true");
	});

	it("renders compact size classes without min-h-11", () => {
		render(<BackButton size="compact">Thoát</BackButton>);

		const button = screen.getByRole("button", { name: "Thoát" });
		expect(button.className).toContain("min-h-10");
		expect(button.className).toContain("sm:min-h-9");
		expect(button.className).toContain("px-3");
		expect(button.className).toContain("py-1.5");
		expect(button.className).not.toContain("min-h-11");
	});

	it("forwards ref, handles clicks, and respects disabled state", () => {
		const ref = createRef<HTMLButtonElement>();
		const onClick = vi.fn();

		const { rerender } = render(
			<BackButton ref={ref} onClick={onClick}>
				Quay lại
			</BackButton>,
		);

		expect(ref.current).toBeInstanceOf(HTMLButtonElement);
		fireEvent.click(screen.getByRole("button", { name: "Quay lại" }));
		expect(onClick).toHaveBeenCalledTimes(1);

		rerender(
			<BackButton ref={ref} onClick={onClick} disabled>
				Quay lại
			</BackButton>,
		);

		const disabledButton = screen.getByRole("button", { name: "Quay lại" });
		expect((disabledButton as HTMLButtonElement).disabled).toBe(true);
		fireEvent.click(disabledButton);
		expect(onClick).toHaveBeenCalledTimes(1);
	});
});

describe("backButtonVariants", () => {
	it("returns default and compact class variants and lets w-full override w-fit", () => {
		const defaultClasses = backButtonVariants();
		expect(defaultClasses).toContain("min-h-11");
		expect(defaultClasses).toContain("w-fit");

		const compactClasses = backButtonVariants({ size: "compact" });
		expect(compactClasses).toContain("min-h-10");
		expect(compactClasses).toContain("sm:min-h-9");

		const fullWidthClasses = backButtonVariants({ className: "w-full" });
		expect(fullWidthClasses).toContain("w-full");
		expect(fullWidthClasses).not.toContain("w-fit");
	});
});

describe("BackButtonIcon", () => {
	it("renders decorative ArrowLeft svg with motion-reduce guard", () => {
		const { container } = render(<BackButtonIcon />);
		const svg = container.querySelector("svg");
		expect(svg).not.toBeNull();
		expect(svg?.getAttribute("aria-hidden")).toBe("true");
		expect(svg?.getAttribute("class")).toContain(
			"motion-reduce:transition-none",
		);
	});
});
