import "server-only";

import { createHash } from "node:crypto";
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

import { buildR2PublicUrl, type ResolvedR2Config } from "./config";

const MULTIPART_PART_BYTES = 8 * 1024 * 1024;
const MAX_CACHED_CLIENTS = 4;
const r2ClientCache = new Map<string, S3Client>();

function buildClientCacheKey(config: ResolvedR2Config): string {
  const secretHash = createHash("sha256").update(config.secretAccessKey).digest("hex").slice(0, 16);
  return `${config.endpoint}|${config.accessKeyId}|${secretHash}`;
}

function createR2Client(config: ResolvedR2Config): S3Client {
  return new S3Client({
    region: "auto",
    endpoint: config.endpoint,
    forcePathStyle: true,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
  });
}

function getR2Client(config: ResolvedR2Config): S3Client {
  const key = buildClientCacheKey(config);
  const cached = r2ClientCache.get(key);
  if (cached) {
    return cached;
  }

  const client = createR2Client(config);

  if (r2ClientCache.size >= MAX_CACHED_CLIENTS) {
    const oldestKey = r2ClientCache.keys().next().value;
    if (oldestKey) {
      // Drop from cache without calling destroy() so in-flight multipart uploads finish cleanly.
      r2ClientCache.delete(oldestKey);
    }
  }
  r2ClientCache.set(key, client);
  return client;
}

async function putStreamToR2(
  client: S3Client,
  input: {
    bucket: string;
    key: string;
    stream: ReadableStream<Uint8Array>;
    contentType: string;
    cacheControl: string;
    maxBytes: number;
  },
): Promise<number> {
  const reader = input.stream.getReader();
  let uploadId: string | undefined;
  const completedParts: Array<{ ETag: string; PartNumber: number }> = [];
  let partNumber = 1;
  let totalBytes = 0;

  let bufferedChunks: Buffer[] = [];
  let bufferedLength = 0;

  const takeBuffer = (exactBytes?: number): Buffer => {
    const merged = Buffer.concat(bufferedChunks, bufferedLength);
    if (exactBytes == null || exactBytes >= merged.byteLength) {
      bufferedChunks = [];
      bufferedLength = 0;
      return merged;
    }
    const head = merged.subarray(0, exactBytes);
    const tail = merged.subarray(exactBytes);
    bufferedChunks = tail.byteLength > 0 ? [tail] : [];
    bufferedLength = tail.byteLength;
    return head;
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      totalBytes += value.byteLength;
      if (totalBytes > input.maxBytes) {
        throw new Error("成片文件体积超出上限");
      }

      bufferedChunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
      bufferedLength += value.byteLength;

      while (bufferedLength >= MULTIPART_PART_BYTES) {
        if (!uploadId) {
          const created = await client.send(
            new CreateMultipartUploadCommand({
              Bucket: input.bucket,
              Key: input.key,
              ContentType: input.contentType,
              CacheControl: input.cacheControl,
            }),
          );
          if (!created.UploadId) {
            throw new Error("R2 分片上传初始化失败");
          }
          uploadId = created.UploadId;
        }

        const partBody = takeBuffer(MULTIPART_PART_BYTES);
        const uploaded = await client.send(
          new UploadPartCommand({
            Bucket: input.bucket,
            Key: input.key,
            UploadId: uploadId,
            PartNumber: partNumber,
            Body: partBody,
            ContentLength: partBody.byteLength,
          }),
        );
        if (!uploaded.ETag) {
          throw new Error(`R2 分片 ${partNumber} 上传未返回 ETag`);
        }
        completedParts.push({ ETag: uploaded.ETag, PartNumber: partNumber });
        partNumber += 1;
      }
    }

    if (totalBytes === 0) {
      throw new Error("成片响应体为空");
    }

    if (!uploadId) {
      const body = takeBuffer();
      await client.send(
        new PutObjectCommand({
          Bucket: input.bucket,
          Key: input.key,
          Body: body,
          ContentLength: body.byteLength,
          ContentType: input.contentType,
          CacheControl: input.cacheControl,
        }),
      );
      return totalBytes;
    }

    if (bufferedLength > 0) {
      const lastBody = takeBuffer();
      const uploaded = await client.send(
        new UploadPartCommand({
          Bucket: input.bucket,
          Key: input.key,
          UploadId: uploadId,
          PartNumber: partNumber,
          Body: lastBody,
          ContentLength: lastBody.byteLength,
        }),
      );
      if (!uploaded.ETag) {
        throw new Error(`R2 分片 ${partNumber} 上传未返回 ETag`);
      }
      completedParts.push({ ETag: uploaded.ETag, PartNumber: partNumber });
    }

    await client.send(
      new CompleteMultipartUploadCommand({
        Bucket: input.bucket,
        Key: input.key,
        UploadId: uploadId,
        MultipartUpload: {
          Parts: completedParts,
        },
      }),
    );

    return totalBytes;
  } catch (error) {
    if (uploadId) {
      await client
        .send(
          new AbortMultipartUploadCommand({
            Bucket: input.bucket,
            Key: input.key,
            UploadId: uploadId,
          }),
        )
        .catch(() => undefined);
    }
    throw error;
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export async function persistH3MediaStreamToR2(
  config: ResolvedR2Config,
  input: {
    userId: string;
    jobId: string;
    videoStream: ReadableStream<Uint8Array>;
    videoContentType?: string;
    videoMaxBytes: number;
    posterBytes?: Buffer | null;
    posterContentType?: string;
  },
): Promise<{
  r2VideoKey: string;
  r2VideoUrl: string | null;
  r2PosterKey: string | null;
  r2PosterUrl: string | null;
}> {
  const client = getR2Client(config);
  const r2VideoKey = `h3-videos/${input.userId}/${input.jobId}.mp4`;
  await putStreamToR2(client, {
    bucket: config.bucket,
    key: r2VideoKey,
    stream: input.videoStream,
    contentType: input.videoContentType || "video/mp4",
    cacheControl: "public, max-age=31536000, immutable",
    maxBytes: input.videoMaxBytes,
  });

  let r2PosterKey: string | null = null;
  let r2PosterUrl: string | null = null;
  if (input.posterBytes && input.posterBytes.byteLength > 0) {
    r2PosterKey = `h3-videos/${input.userId}/${input.jobId}.webp`;
    try {
      await client.send(
        new PutObjectCommand({
          Bucket: config.bucket,
          Key: r2PosterKey,
          Body: input.posterBytes,
          ContentLength: input.posterBytes.byteLength,
          ContentType: input.posterContentType || "image/webp",
          CacheControl: "public, max-age=31536000, immutable",
        }),
      );
      r2PosterUrl = buildR2PublicUrl(config, r2PosterKey);
    } catch {
      r2PosterKey = null;
      r2PosterUrl = null;
    }
  }

  return {
    r2VideoKey,
    r2VideoUrl: buildR2PublicUrl(config, r2VideoKey),
    r2PosterKey,
    r2PosterUrl,
  };
}

export async function persistH3MediaToR2(
  config: ResolvedR2Config,
  input: {
    userId: string;
    jobId: string;
    videoBytes: Buffer;
    videoContentType?: string;
    posterBytes?: Buffer | null;
    posterContentType?: string;
  },
): Promise<{
  r2VideoKey: string;
  r2VideoUrl: string | null;
  r2PosterKey: string | null;
  r2PosterUrl: string | null;
}> {
  const client = getR2Client(config);
  const r2VideoKey = `h3-videos/${input.userId}/${input.jobId}.mp4`;
  await client.send(
    new PutObjectCommand({
      Bucket: config.bucket,
      Key: r2VideoKey,
      Body: input.videoBytes,
      ContentLength: input.videoBytes.byteLength,
      ContentType: input.videoContentType || "video/mp4",
      CacheControl: "public, max-age=31536000, immutable",
    }),
  );

  let r2PosterKey: string | null = null;
  let r2PosterUrl: string | null = null;
  if (input.posterBytes && input.posterBytes.byteLength > 0) {
    r2PosterKey = `h3-videos/${input.userId}/${input.jobId}.webp`;
    try {
      await client.send(
        new PutObjectCommand({
          Bucket: config.bucket,
          Key: r2PosterKey,
          Body: input.posterBytes,
          ContentLength: input.posterBytes.byteLength,
          ContentType: input.posterContentType || "image/webp",
          CacheControl: "public, max-age=31536000, immutable",
        }),
      );
      r2PosterUrl = buildR2PublicUrl(config, r2PosterKey);
    } catch {
      r2PosterKey = null;
      r2PosterUrl = null;
    }
  }

  return {
    r2VideoKey,
    r2VideoUrl: buildR2PublicUrl(config, r2VideoKey),
    r2PosterKey,
    r2PosterUrl,
  };
}

export async function getR2SignedMediaUrl(
  config: ResolvedR2Config,
  key: string,
  options: {
    downloadFilename?: string;
    expiresInSeconds?: number;
  } = {},
): Promise<string> {
  const client = getR2Client(config);
  const command = new GetObjectCommand({
    Bucket: config.bucket,
    Key: key,
    ...(options.downloadFilename
      ? {
          ResponseContentDisposition: `attachment; filename="${options.downloadFilename.replace(/[^A-Za-z0-9._-]/g, "_")}"`,
        }
      : {}),
  });
  return getSignedUrl(client, command, {
    expiresIn: options.expiresInSeconds ?? 3600,
  });
}

export async function deleteR2Objects(
  config: ResolvedR2Config,
  keys: Array<string | null | undefined>,
): Promise<void> {
  const validKeys = keys.filter((k): k is string => typeof k === "string" && k.length > 0);
  if (validKeys.length === 0) return;
  const client = getR2Client(config);
  await Promise.allSettled(
    validKeys.map((Key) =>
      client.send(
        new DeleteObjectCommand({
          Bucket: config.bucket,
          Key,
        }),
      ),
    ),
  );
}

export async function testR2Connection(config: ResolvedR2Config): Promise<void> {
  const client = createR2Client(config);
  try {
    await client.send(
      new HeadBucketCommand({
        Bucket: config.bucket,
      }),
    );
  } finally {
    client.destroy();
  }
}
