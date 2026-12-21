import type { BedrockRuntimeClient } from "@aws-sdk/client-bedrock-runtime";
import { describe, expect, it, vi } from "vitest";
import TextGenerator from "./TextGenerator.ts";

/** A Bedrock client whose model replies with `text`. */
const fakeBedrock = (text: string) => {
  const send = vi.fn(async () => ({
    body: new TextEncoder().encode(JSON.stringify({ content: [{ text }] })),
  }));
  return { client: { send } as unknown as BedrockRuntimeClient, send };
};

describe("TextGenerator", () => {
  it("returns the jobId and the poem's lines (no S3 write)", async () => {
    const { client, send } = fakeBedrock(
      "Here you go!\n\nA fish named Finn\nCould swim and grin\nHe learned to dance\nAt every chance",
    );
    const result = await new TextGenerator(client).generate(
      "job-1",
      "Finn",
      "a dancing fish",
    );

    expect(result).toEqual({
      jobId: "job-1",
      lines: [
        "A fish named Finn",
        "Could swim and grin",
        "He learned to dance",
        "At every chance",
      ],
    });
    expect(send).toHaveBeenCalledOnce();
  });

  it("fails rather than returning a malformed poem", async () => {
    const { client } = fakeBedrock("Sorry, I can't write that.");
    await expect(
      new TextGenerator(client).generate("job-1", "Finn", "a fish"),
    ).rejects.toThrow(/at least 4 lines/);
  });
});
