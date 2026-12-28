import { readFileSync } from "node:fs";
import path from "node:path";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { MorningSpot, StudentSpot, TeacherDesk } from "./illustrations";

const themeCss = readFileSync(
	path.resolve(import.meta.dirname, "../styles/globals.css"),
	"utf8",
);
const declaredTokens = new Set(
	Array.from(themeCss.matchAll(/^\s*(--[\w-]+)\s*:/gm), (match) => match[1]),
);

function referencedTokens(root: Element) {
	return Array.from(root.querySelectorAll("*")).flatMap((element) =>
		Array.from(element.attributes).flatMap((attribute) =>
			Array.from(attribute.value.matchAll(/var\(([^)]*)\)/g), (match) =>
				match[1].trim(),
			),
		),
	);
}

afterEach(() => {
	cleanup();
});

describe("illustrations", () => {
	it.each([
		["TeacherDesk", TeacherDesk],
		["MorningSpot", MorningSpot],
		["StudentSpot", StudentSpot],
	])("%s only references tokens declared in globals.css", (_name, Spot) => {
		const { container } = render(<Spot decorative />);
		const tokens = referencedTokens(container);

		expect(tokens.length).toBeGreaterThan(0);
		expect(tokens.filter((token) => !declaredTokens.has(token))).toEqual([]);
	});
});
