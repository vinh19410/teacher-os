import { describe, expect, test } from "vitest";
import {
	assignShortcut,
	DEFAULT_SHADOWING_SETTINGS,
	normalizeShortcutKey,
	parseShadowingSettings,
	shortcutLabel,
} from "./shadowing-settings";

const defaults = DEFAULT_SHADOWING_SETTINGS;
const parse = (value: unknown) => parseShadowingSettings(JSON.stringify(value));

describe("parseShadowingSettings", () => {
	test.each([
		["nothing stored", null],
		["cut-off JSON", '{"rate":0.5'],
		["a list", "[1,2]"],
		["a bare word", '"fast"'],
		["null", "null"],
	])("uses the defaults for %s", (_name, raw) => {
		expect(parseShadowingSettings(raw)).toEqual(defaults);
	});

	test("keeps every valid choice", () => {
		const stored = {
			rate: 0.25,
			loops: 3,
			autoStop: false,
			keys: { ...defaults.keys, replay: "k" },
		};
		expect(parse(stored)).toEqual(stored);
	});

	test.each([
		["an unknown speed", { rate: 3 }],
		["a speed stored as text", { rate: "0.5" }],
		["no repeats", { loops: 0 }],
		["a switch stored as text", { autoStop: "no" }],
		["keys that are not a map", { keys: "abc" }],
		["a browser key", { keys: { play: "Tab" } }],
		["one key on two actions", { keys: { play: "r" } }],
	])("replaces only the broken part: %s", (_name, broken) => {
		const good = { rate: 1.5, loops: 2, autoStop: false };
		expect(parse({ ...good, ...broken })).toEqual({
			...defaults,
			...good,
			...Object.fromEntries(
				Object.keys(broken).map((name) => [
					name,
					defaults[name as keyof typeof defaults],
				]),
			),
		});
	});

	test("fills in an action that was added later", () => {
		expect(parse({ keys: { record: "g" } }).keys).toEqual({
			...defaults.keys,
			record: "g",
		});
	});
});

describe("shortcut keys", () => {
	test.each([
		["R", "r"],
		["k", "k"],
		[" ", " "],
		["ArrowLeft", "ArrowLeft"],
		["5", "5"],
		["Đ", "đ"],
	])("accepts %s", (key, wanted) => {
		expect(normalizeShortcutKey(key)).toBe(wanted);
	});

	test.each([
		"Tab",
		"Enter",
		"Escape",
		"Shift",
		"F5",
		"ArrowDown",
		"PageDown",
		"Backspace",
		"constructor",
		"Process",
		"Dead",
		"/",
		"'",
		"",
		"\u00a0",
	])("refuses %j", (key) => {
		expect(normalizeShortcutKey(key)).toBeNull();
	});

	test("moves an action to a free key, and names the owner of a taken one", () => {
		expect(assignShortcut(defaults.keys, "replay", "k")).toEqual({
			keys: { ...defaults.keys, replay: "k" },
		});
		expect(assignShortcut(defaults.keys, "replay", "r")).toEqual({
			takenBy: "record",
		});
		expect(assignShortcut(defaults.keys, "record", "r")).toEqual({
			keys: defaults.keys,
		});
	});

	test("labels keys the way keyboards print them", () => {
		expect([" ", "ArrowLeft", "ArrowRight", "r"].map(shortcutLabel)).toEqual([
			"Space",
			"←",
			"→",
			"R",
		]);
	});
});
