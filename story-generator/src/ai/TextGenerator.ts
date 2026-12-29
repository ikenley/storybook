import { setTimeout as sleep } from "node:timers/promises";
import { parseStoryLines } from "./textUtil.ts";

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
export const TEXT_MODEL = "anthropic/claude-sonnet-5.6";

const REQUEST_TIMEOUT_MS = 60_000;
/** Step Functions only retries Lambda service errors, so retry here. */
const MAX_ATTEMPTS = 3;
const RETRY_BASE_DELAY_MS = 1_000;

/** Returned to Step Functions, which passes `lines` to the human review.
 *  Four short lines are far below the 256 KiB state payload limit. */
export type TextGeneratorResponse = {
  jobId: string;
  lines: string[];
};

type OpenRouterError = { code?: number | string; message?: string };

/** The parts of an OpenRouter chat completion that we read. */
type ChatCompletion = {
  error?: OpenRouterError;
  choices?: {
    error?: OpenRouterError;
    finish_reason?: string | null;
    message?: { content?: string | null };
  }[];
};

/** A failure that may succeed if the request is sent again. */
class RetryableError extends Error {}

const isRetryableStatus = (status: number) =>
  status === 408 || status === 429 || status >= 500;

export default class TextGenerator {
  private apiKey: string;
  private model: string;

  constructor(apiKey: string, model: string = TEXT_MODEL) {
    this.apiKey = apiKey;
    this.model = model;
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

    const textResponse = await this.completeWithRetry(prompt);
    console.log("textResponse", JSON.stringify(textResponse));

    const lines = parseStoryLines(textResponse);
    console.log("lines", JSON.stringify({ lines }));

    return lines;
  }

  private async completeWithRetry(prompt: string): Promise<string> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.complete(prompt);
      } catch (error) {
        if (!(error instanceof RetryableError) || attempt >= MAX_ATTEMPTS) {
          throw error;
        }
        console.warn(`Attempt ${attempt} failed, retrying: ${error.message}`);
        await sleep(RETRY_BASE_DELAY_MS * 2 ** (attempt - 1));
      }
    }
  }

  /** Send one chat completion request and return the reply's text. */
  private async complete(prompt: string): Promise<string> {
    let status: number;
    let body: string;
    try {
      const response = await fetch(OPENROUTER_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: this.model,
          // Includes reasoning tokens, so far more than the poem needs.
          max_tokens: 4000,
          reasoning: { effort: "low" },
          messages: [{ role: "user", content: prompt }],
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      status = response.status;
      body = await response.text();
    } catch (error) {
      // Leave out the error's message: for a malformed key, fetch quotes the
      // Authorization header in it.
      const { name, cause } = error as Error & { cause?: { code?: string } };
      throw new RetryableError(
        `OpenRouter request failed: ${name} ${cause?.code ?? ""}`.trim(),
      );
    }

    if (status < 200 || status > 299) {
      throw openRouterError(status, body.slice(0, 500));
    }

    let completion: ChatCompletion;
    try {
      completion = JSON.parse(body);
    } catch {
      throw new RetryableError("OpenRouter returned invalid JSON");
    }

    // An error during generation arrives in the body of a 200 response.
    const choice = completion.choices?.[0];
    const error = completion.error ?? choice?.error;
    if (error) {
      throw openRouterError(Number(error.code), error.message ?? "unknown");
    }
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

const openRouterError = (status: number, detail: string): Error => {
  const message = `OpenRouter error ${status}: ${detail}`;
  return isRetryableStatus(status)
    ? new RetryableError(message)
    : new Error(message);
};
