import { readFile, rm } from "node:fs/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ConfigOptions } from "../config/ConfigOptions.ts";
import type FileService from "../s3/FileService.ts";
import ImageGeneratorService, { IMAGE_MODEL } from "./ImageGeneratorService.ts";
import type OpenRouterClient from "./OpenRouterClient.ts";

const config = {
  cdnDomain: "cdn.example.com",
  s3: { static: { bucketName: "static", keyPrefix: "storybook" } },
} as ConfigOptions;

const tempFiles: string[] = [];

afterEach(async () => {
  await Promise.all(tempFiles.splice(0).map((f) => rm(f, { force: true })));
});

/** A service whose image model replies with `response`. */
const setUp = (response: unknown) => {
  const post = vi.fn(async (_path: string, _body: object) => response);
  const uploadToS3 = vi.fn(async (filePath: string, suffix: string) => {
    if (filePath !== "config.json") tempFiles.push(filePath);
    return { s3Bucket: "b", s3Key: `prefix/${suffix}`, s3Uri: "" };
  });
  const writeToJsonFile = vi.fn(async (_data: unknown) => "config.json");
  const service = new ImageGeneratorService(
    config,
    { post } as unknown as OpenRouterClient,
    { uploadToS3, writeToJsonFile } as unknown as FileService,
  );
  return { service, post, uploadToS3, writeToJsonFile };
};

const image = (media_type: string) => ({
  data: [{ b64_json: Buffer.from("pixels").toString("base64"), media_type }],
});

describe("ImageGeneratorService", () => {
  it("makes a square image for the cover and each line", async () => {
    const { service, post, uploadToS3, writeToJsonFile } = setUp(
      image("image/jpeg"),
    );
    await service.generate("job-1", "Finn", "a fish", "Surreal", [
      "One",
      "Two",
    ]);

    expect(post).toHaveBeenCalledTimes(3);
    const [path, body] = post.mock.calls[0];
    expect(path).toBe("/images");
    expect(body).toMatchObject({
      model: IMAGE_MODEL,
      aspect_ratio: "1:1",
      resolution: "1K",
    });
    expect(await readFile(uploadToS3.mock.calls[0][0], "utf8")).toBe("pixels");

    // The extension follows the returned type.
    const src = "https://cdn.example.com/prefix/job-1";
    expect(writeToJsonFile).toHaveBeenCalledWith({
      cover: { pageNumber: 0, line: "Finn", imgSrc: `${src}/Finn.jpg` },
      pages: [
        { pageNumber: 1, line: "One", imgSrc: `${src}/One.jpg` },
        { pageNumber: 2, line: "Two", imgSrc: `${src}/Two.jpg` },
      ],
    });
  });

  it.each([
    ["no image", { data: [] }, /No image data/],
    ["an unknown image type", image("image/tiff"), /Unexpected image type/],
  ])("fails on %s", async (_name, response, message) => {
    const { service, uploadToS3 } = setUp(response);
    await expect(service.createImage("a fish")).rejects.toThrow(message);
    expect(uploadToS3).not.toHaveBeenCalled();
  });
});
