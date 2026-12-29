import type OpenRouterClient from "./OpenRouterClient.ts";
import { parseStoryLines } from "./textUtil.ts";

export const TEXT_MODEL = "anthropic/claude-sonnet-5.6";

/** Returned to Step Functions, which passes `lines` to the human review.
 *  Four short lines are far below the 256 KiB state payload limit. */
export type TextGeneratorResponse = {
  jobId: string;
  lines: string[];
};

/** The parts of an OpenRouter chat completion that we read. */
type ChatCompletion = {
  choices?: {
    finish_reason?: string | null;
    message?: { content?: string | null };
  }[];
};

export default class TextGenerator {
  private openRouter: OpenRouterClient;

  constructor(openRouter: OpenRouterClient) {
    this.openRouter = openRouter;
  }

  /** Generate the story's lines. */
  async generate(
    jobId: string,
    title: string,
    description: string,
  ): Promise<TextGeneratorResponse> {
    const lines = await this.generateText(title, description);
    return { jobId, lines };
  }

  /** Generate the text for the story.
   * Returns the last 4 non-blank lines of the generated text.
   */
  async generateText(title: string, description: string): Promise<string[]> {
    console.log("generateText", JSON.stringify({ title, description }));
    const prompt = `Write a 4-line rhyming children's poem. 

It has the title "${title}". It is about ${description}.`;

    const textResponse = await this.complete(prompt);
    console.log("textResponse", JSON.stringify(textResponse));

    const lines = parseStoryLines(textResponse);
    console.log("lines", JSON.stringify({ lines }));

    return lines;
  }

  /** Send one chat completion request and return the reply's text. */
  private async complete(prompt: string): Promise<string> {
    const completion = await this.openRouter.post<ChatCompletion>(
      "/chat/completions",
      {
        model: TEXT_MODEL,
        // Includes reasoning tokens, so far more than the poem needs.
        max_tokens: 4000,
        reasoning: { effort: "low" },
        messages: [{ role: "user", content: prompt }],
      },
    );

    const choice = completion.choices?.[0];
    if (choice?.finish_reason === "length") {
      throw new Error("OpenRouter reply was cut off at max_tokens");
    }
    const content = choice?.message?.content;
    if (!content?.trim()) {
      throw new Error(
        `OpenRouter returned no text (finish_reason: ${choice?.finish_reason})`,
      );
    }
    return content;
  }
}
