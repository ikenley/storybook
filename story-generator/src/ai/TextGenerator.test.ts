import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OpenRouterClient from "./OpenRouterClient.ts";
import TextGenerator, { TEXT_MODEL } from "./TextGenerator.ts";

// Don't wait between retries.
vi.mock("node:timers/promises", () => ({ setTimeout: vi.fn(async () => {}) }));

const POEM =
  "A fish named Finn\nCould swim and grin\nHe learned to dance\nAt every chance";

const fetchMock = vi.fn<typeof fetch>();

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

/** A successful completion whose model replies with `content`. */
const reply = (content: string | null, finish_reason = "stop") =>
  json({ choices: [{ finish_reason, message: { content } }] });

const generate = () =>
  new TextGenerator(new OpenRouterClient("test-key")).generate(
    "job-1",
    "Finn",
    "a dancing fish",
  );

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("TextGenerator", () => {
  it("returns the jobId and the poem's lines", async () => {
    fetchMock.mockResolvedValueOnce(reply(`Here you go!\n\n${POEM}`));

    expect(await generate()).toEqual({
      jobId: "job-1",
      lines: POEM.split("\n"),
    });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("sends the prompt, model and API key to OpenRouter", async () => {
    fetchMock.mockResolvedValueOnce(reply(POEM));
    await generate();

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("Authorization")).toBe(
      "Bearer test-key",
    );
    const body = JSON.parse(init?.body as string);
    expect(body).toMatchObject({
      model: TEXT_MODEL,
      reasoning: { effort: "low" },
    });
    expect(body.messages[0].content).toContain('It has the title "Finn"');
    expect(body.messages[0].content).toContain("It is about a dancing fish.");
  });

  it.each([
    ["a malformed poem", () => reply("Sorry, no."), /at least 4 lines/],
    ["a truncated reply", () => reply(POEM, "length"), /cut off/],
    ["empty content", () => reply(null), /returned no text/],
    ["no choices", () => json({}), /returned no text/],
    [
      "a rejected key",
      () => json({ error: { code: 401, message: "No auth" } }, 401),
      /OpenRouter error 401.*No auth/,
    ],
    [
      "a non-retryable error in a 200 body",
      () => json({ error: { code: 403, message: "Moderated" } }),
      /OpenRouter error 403: Moderated/,
    ],
  ])("fails without retrying on %s", async (_name, response, message) => {
    fetchMock.mockImplementation(async () => response());
    await expect(generate()).rejects.toThrow(message);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it.each([
    ["rate limiting", async () => json({}, 429)],
    ["a server error", async () => json({}, 502)],
    ["invalid JSON", async () => new Response("<html>")],
    [
      "a provider error on the choice",
      async () =>
        json({ choices: [{ error: { code: 502, message: "Down" } }] }),
    ],
    [
      "a network error",
      async () => {
        throw new TypeError("fetch failed");
      },
    ],
  ])("retries after %s", async (_name, failure) => {
    fetchMock
      .mockImplementationOnce(failure)
      .mockResolvedValueOnce(reply(POEM));
    expect((await generate()).lines).toHaveLength(4);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("keeps the API key out of request errors", async () => {
    fetchMock.mockRejectedValue(
      new TypeError('"Bearer test-key" is an invalid header value'),
    );
    const error = await generate().catch((e: Error) => e);
    expect(String(error)).toMatch(/OpenRouter request failed: TypeError/);
    expect(String(error)).not.toContain("test-key");
  });

  it("gives up after 3 attempts", async () => {
    fetchMock.mockImplementation(async () => json({}, 503));
    await expect(generate()).rejects.toThrow(/OpenRouter error 503/);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
