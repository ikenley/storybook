import { setTimeout as sleep } from "node:timers/promises";

const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";

const REQUEST_TIMEOUT_MS = 60_000;
/** Step Functions only retries Lambda service errors, so retry here. */
const MAX_ATTEMPTS = 3;
const RETRY_BASE_DELAY_MS = 1_000;

export type OpenRouterErrorBody = { code?: number | string; message?: string };

/** The parts of an OpenRouter response that can report an error. An error
 *  during generation arrives in the body of a 200 response. */
type OpenRouterResponse = {
  error?: OpenRouterErrorBody;
  choices?: { error?: OpenRouterErrorBody }[];
};

/** A failure that may succeed if the request is sent again. */
class RetryableError extends Error {}

/** Sends requests to OpenRouter, retrying transient failures. */
export default class OpenRouterClient {
  private apiKey: string;

  constructor(apiKey: string) {
    this.apiKey = apiKey;
  }

  /** POST a JSON body to an API path, e.g. "/chat/completions". */
  async post<T extends object>(path: string, body: object): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.postOnce<T>(path, body);
      } catch (error) {
        if (!(error instanceof RetryableError) || attempt >= MAX_ATTEMPTS) {
          throw error;
        }
        console.warn(`Attempt ${attempt} failed, retrying: ${error.message}`);
        await sleep(RETRY_BASE_DELAY_MS * 2 ** (attempt - 1));
      }
    }
  }

  private async postOnce<T extends object>(
    path: string,
    body: object,
  ): Promise<T> {
    let status: number;
    let responseText: string;
    try {
      const response = await fetch(`${OPENROUTER_BASE_URL}${path}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      status = response.status;
      responseText = await response.text();
    } catch (error) {
      // Leave out the error's message: for a malformed key, fetch quotes the
      // Authorization header in it.
      const { name, cause } = error as Error & { cause?: { code?: string } };
      throw new RetryableError(
        `OpenRouter request failed: ${name} ${cause?.code ?? ""}`.trim(),
      );
    }

    if (status < 200 || status > 299) {
      throw openRouterError(status, responseText.slice(0, 500));
    }

    let result: T & OpenRouterResponse;
    try {
      result = JSON.parse(responseText);
    } catch {
      throw new RetryableError("OpenRouter returned invalid JSON");
    }

    const error = result.error ?? result.choices?.[0]?.error;
    if (error) {
      throw openRouterError(Number(error.code), error.message ?? "unknown");
    }
    return result;
  }
}

const openRouterError = (status: number, detail: string): Error => {
  const message = `OpenRouter error ${status}: ${detail}`;
  const isRetryable = status === 408 || status === 429 || status >= 500;
  return isRetryable ? new RetryableError(message) : new Error(message);
};
