import { describe, expect, it } from "vitest";
import { contrast } from "@/shared/lib/color";
import { folderColorProps, isOwnColor, themeShade } from "./folderColor";

describe("a folder's own color", () => {
  it("is told by its shape, never a name of Nyra's palette", () => {
    expect(isOwnColor("#3A7bd5")).toBe(true);
    expect(isOwnColor("green")).toBe(false);
    expect(isOwnColor("#3a7bd")).toBe(false);
    expect(isOwnColor(null)).toBe(false);
  });

  it("keeps a color that already reads, and shades one that doesn't for each theme", () => {
    // A mid blue reads on the light theme as it is
    expect(themeShade("#2f63c9", "light")).toBe("2F63C9");
    // Navy is too dark for the dark theme: lighter, same hue, until it reads on every dark background
    const dark = themeShade("#1b2a4a", "dark");
    for (const background of ["1D1A27", "24212F", "2C2839"]) expect(contrast(dark, background)).toBeGreaterThanOrEqual(4.5);
    // Yellow is too light for the light theme: darker until it reads on white
    const light = themeShade("#ffe14d", "light");
    for (const background of ["F2F0F8", "FBFAFF", "FFFFFF"]) expect(contrast(light, background)).toBeGreaterThanOrEqual(4.5);
  });

  it("gives an element the class of a named color, or its own shades as variables", () => {
    expect(folderColorProps("green", "chat-folder-pill")).toEqual({ className: "chat-folder-pill folder-color green" });
    expect(folderColorProps(null, "chat-folder-pill")).toEqual({ className: "chat-folder-pill folder-color" });
    const own = folderColorProps("#1b2a4a", "chat-folder-pill");
    expect(own.className).toBe("chat-folder-pill folder-color own");
    expect(own.style).toHaveProperty("--folder-own-dark");
    expect(own.style).toHaveProperty("--folder-own-light", "27, 42, 74");
  });
});
