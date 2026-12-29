import { describe, expect, it } from "vitest";
import {
  createPrompt,
  getBaseUrl,
  getFileName,
  MAX_LINE_LENGTH,
  MAX_TITLE_LENGTH,
  parseStoryLines,
  validateLines,
  validateTitle,
} from "./textUtil.ts";

describe("getFileName", () => {
  it("replaces spaces with hyphens and appends .png", () => {
    expect(getFileName("the fish danced", "png")).toBe("the-fish-danced.png");
  });

  it("strips punctuation that is not URL-safe", () => {
    expect(getFileName("Hello, world! (part 2)", "png")).toBe(
      "Hello-world-part-2.png",
    );
  });

  it("preserves case", () => {
    expect(getFileName("The Fish", "png")).toBe("The-Fish.png");
  });
});

describe("getBaseUrl", () => {
  const JOB_ID = "1A2B3C4D-5e6f-7a8b-9c0d-112233445566";

  it("builds a lowercased, hyphenated path with a jobId suffix", () => {
    expect(getBaseUrl("The Great Adventure", JOB_ID)).toBe(
      "/storybook/the-great-adventure-1a2b3c4d",
    );
  });

  it("drops apostrophes and other unsafe characters", () => {
    expect(getBaseUrl("Pat's Big Day!", JOB_ID)).toBe(
      "/storybook/pats-big-day-1a2b3c4d",
    );
  });

  it("collapses and trims hyphens", () => {
    expect(getBaseUrl("  A -- B!  ", JOB_ID)).toBe("/storybook/a-b-1a2b3c4d");
  });

  it("gives same-titled stories different paths", () => {
    expect(getBaseUrl("Same", "aaaaaaaa-0000")).not.toBe(
      getBaseUrl("Same", "bbbbbbbb-0000"),
    );
  });

  it("still gives a path when the title has no URL-safe characters", () => {
    expect(getBaseUrl("🐟✨", JOB_ID)).toBe("/storybook/1a2b3c4d");
  });

  it("rejects a jobId with nothing URL-safe in it", () => {
    expect(() => getBaseUrl("Title", "---")).toThrow();
  });
});

describe("parseStoryLines", () => {
  it("returns the last 4 non-blank lines, trimmed", () => {
    const response =
      "Here is your poem:\n\n  Line one,\nLine two,\n\nLine three,\nLine four.\n\n";
    expect(parseStoryLines(response)).toEqual([
      "Line one,",
      "Line two,",
      "Line three,",
      "Line four.",
    ]);
  });

  it("handles CRLF line endings", () => {
    expect(parseStoryLines("a\r\nb\r\nc\r\nd")).toEqual(["a", "b", "c", "d"]);
  });

  it("rejects a response with fewer than 4 lines", () => {
    expect(() => parseStoryLines("one\ntwo\n\nthree")).toThrow(
      /at least 4 lines/,
    );
  });

  it("rejects an overlong line", () => {
    expect(() =>
      parseStoryLines(`a\nb\nc\n${"x".repeat(MAX_LINE_LENGTH + 1)}`),
    ).toThrow(/longer than/);
  });
});

describe("validateLines", () => {
  it("accepts 1 to 4 strings and trims them", () => {
    expect(validateLines([" a ", "b"])).toEqual(["a", "b"]);
  });

  it.each([
    ["not an array", "a,b"],
    ["empty", []],
    ["too many", ["a", "b", "c", "d", "e"]],
    ["a blank line", ["a", "  "]],
    ["a non-string", ["a", 2]],
    ["an overlong line", ["x".repeat(MAX_LINE_LENGTH + 1)]],
  ])("rejects %s", (_, lines) => {
    expect(() => validateLines(lines)).toThrow();
  });
});

describe("validateTitle", () => {
  it("trims a valid title", () => {
    expect(validateTitle("  Dragon Season ")).toBe("Dragon Season");
  });

  it.each([
    ["missing", undefined],
    ["blank", "   "],
    ["too long", "x".repeat(MAX_TITLE_LENGTH + 1)],
  ])("rejects %s", (_, title) => {
    expect(() => validateTitle(title)).toThrow();
  });
});

describe("createPrompt", () => {
  const lines = ["Page one text.", "Page two text."];

  it("builds a cover prompt that omits the page lines", () => {
    const prompt = createPrompt(
      "The Fish",
      "a dancing fish",
      "surrealism",
      lines,
      "Page one text.",
      true,
    );
    expect(prompt).toContain("cover");
    expect(prompt).toContain("The Fish");
    expect(prompt).toContain("surrealism");
    expect(prompt).not.toContain("Page two text.");
  });

  it("builds a page prompt that includes full context and the target line", () => {
    const prompt = createPrompt(
      "The Fish",
      "a dancing fish",
      "surrealism",
      lines,
      "Page two text.",
      false,
    );
    expect(prompt).toContain("Page one text. Page two text.");
    expect(prompt).toContain("'Page two text.'");
    expect(prompt).toContain("surrealism");
  });

  // Both branches rely on this instruction to keep text out of generated art.
  it.each([true, false])(
    "suppresses text in the image (isCover=%s)",
    (isCover) => {
      const prompt = createPrompt("T", "d", "note", lines, "line", isCover);
      expect(prompt.toLowerCase()).toContain("not include text");
    },
  );
});
