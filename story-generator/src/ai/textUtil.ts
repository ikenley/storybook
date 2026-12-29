export const createPrompt = (
  title: string,
  description: string,
  artNote: string,
  lines: string[],
  line: string,
  isCover: boolean,
): string => {
  if (isCover) {
    return `Create the cover for a children's book titled '${title}'. The book is about ${description}. Do not include text in the image. ${artNote}`;
  }
  return `Do not include text. Create an image for a page in a children's book named '${title}'.\n The full text of the book is: ${lines.join(" ")}.\nThe image should represent the following text for the page: '${line}'.\n${artNote}`;
};

/** Create URL-safe filename based on the line */
export const getFileName = (line: string, extension: string) => {
  const lineWithoutSpaces = line.replace(/\s/g, "-");
  const sanitizedLine = lineWithoutSpaces.replace(/[^a-zA-Z0-9-]/g, "");
  return `${sanitizedLine}.${extension}`;
};

/** Generates the baseUrl to be used as the static site URL prefix. The
 * jobId suffix keeps it unique: two stories with the same title don't
 * overwrite each other, and a title with no URL-safe characters still gets a
 * path.
 * Example: ("The Great Adventure", "1a2b3c4d-...") => "/storybook/the-great-adventure-1a2b3c4d"
 */
export const getBaseUrl = (title: string, jobId: string) => {
  const slug = title
    .replace(/\s/g, "-")
    .replace(/[^a-zA-Z0-9-]/g, "")
    .toLowerCase()
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  const suffix = jobId
    .replace(/[^a-zA-Z0-9]/g, "")
    .slice(0, 8)
    .toLowerCase();
  if (!suffix) {
    throw new Error("getBaseUrl: jobId has no URL-safe characters");
  }
  return `/storybook/${slug ? `${slug}-${suffix}` : suffix}`;
};

/** A story is a title plus exactly this many lines (one image per line). */
export const STORY_LINE_COUNT = 4;
export const MAX_LINE_LENGTH = 200;
export const MAX_TITLE_LENGTH = 100;

/** Gets the poem from the model's response: the last STORY_LINE_COUNT
 * non-blank lines. Throws if the response doesn't have that many, or a line
 * is too long, so a malformed generation fails here rather than reaching the
 * reviewer or the image model.
 */
export const parseStoryLines = (modelTextResponse: string): string[] => {
  const nonBlank = modelTextResponse
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
  if (nonBlank.length < STORY_LINE_COUNT) {
    throw new Error(
      `Expected at least ${STORY_LINE_COUNT} lines from the model, got ${nonBlank.length}`,
    );
  }
  return validateLines(nonBlank.slice(-STORY_LINE_COUNT));
};

/** Validates story lines from an untrusted source (the model, or a Step
 * Functions input built from a review response). Returns them trimmed. */
export const validateLines = (lines: unknown): string[] => {
  if (
    !Array.isArray(lines) ||
    lines.length < 1 ||
    lines.length > STORY_LINE_COUNT
  ) {
    throw new Error(
      `Lines must be an array of 1 to ${STORY_LINE_COUNT} strings`,
    );
  }
  return lines.map((line, ix) => {
    if (typeof line !== "string" || line.trim() === "") {
      throw new Error(`Line ${ix + 1} must be a non-empty string`);
    }
    if (line.length > MAX_LINE_LENGTH) {
      throw new Error(
        `Line ${ix + 1} is longer than ${MAX_LINE_LENGTH} characters`,
      );
    }
    return line.trim();
  });
};

/** Validates a story title from an untrusted source. Returns it trimmed. */
export const validateTitle = (title: unknown): string => {
  if (typeof title !== "string" || title.trim() === "") {
    throw new Error("Title must be a non-empty string");
  }
  if (title.length > MAX_TITLE_LENGTH) {
    throw new Error(`Title is longer than ${MAX_TITLE_LENGTH} characters`);
  }
  return title.trim();
};
