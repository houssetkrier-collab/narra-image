import { randomUUID } from "node:crypto";
import { GenerationStatus, type Prisma } from "@prisma/client";

import { db } from "@/lib/db";
import { assertUserGenerationAllowed } from "@/lib/risk/engine";
import { isRiskEnforcementError } from "@/lib/risk/contracts";
import { imageAvailabilityInclude } from "@/lib/storage/image-availability";
import { canonicalizeManagedImageUrl } from "@/lib/app-origins";
import { getEnv } from "@/lib/env";
import { getRequestAppOrigin } from "@/lib/server/request-origin";
import { supportsAdvancedImageOutput } from "@/lib/generation/output-options";
import { CANVAS_RUN_OPT_IN_HEADER, CanvasContractError, type CanvasRunSubmissionDtoV1 } from "@/lib/canvas/contracts";
import { canvasErrorResponse, canvasJson, requireCanvasOwner } from "@/lib/canvas/http";
import { isCanvasCanonicalDataUrl, readCanvasRunInputs, type CanvasResolvedRunInputs } from "@/lib/canvas/inputs";
import {
  canvasRunResponse, commitCanvasRun, createCanvasRunAttempt, prepareCanvasRunCommit, recoverCanvasRunResponse, rejectCanvasRun, reserveCanvasRun,
  type CanvasRunAttempt, type CanvasRunPreparation,
} from "@/lib/canvas/run-submission";
import { serializeCanvasGeneration } from "@/lib/canvas/runs";
import { canvasTransaction, isCanvasTransactionRetryable } from "@/lib/canvas/transactions";
import { lockImageReferenceEpoch } from "@/lib/storage/image-reference-lock";
import { bindManagedImageInputAliases } from "@/lib/storage/image-input-aliases";
import { projectGenerationSourceUrls } from "@/lib/storage/image-source-presentation";
import {
  GenerationContractError,
  channelSupportsModel,
  generationContractWriteFields,
  getGenerationErrorDefinition,
  normalizeProviderModels,
} from "@/lib/generation/contracts";
import { orderReferences, parseGenerateRequest } from "@/lib/generation/parse-generate-request";
import { ApiRateLimitError } from "@/lib/api-errors";
import { getDirectImageRelay, newDirectImageTicket } from "@/lib/generation/direct-image-delivery";
import { supportsDirectImageDelivery } from "@/lib/generation/direct-image-options";
import { reserveImageQuota } from "@/lib/generation/daily-image-quota";
import { consumeWebGenerationRequest } from "@/lib/generation/web-rate-limit";
import {
  serializeGeneration,
  toPrismaGenerationType,
  toPrismaProviderMode,
} from "@/lib/prisma-mappers";
import {
  generationChannelModelSnapshot,
  getGenerationChannelById,
  getGenerationChannelForModel,
} from "@/lib/providers/built-in-provider";
import { decryptProviderSecret, encryptProviderSecret } from "@/lib/providers/provider-secret";
import { requireTurnstile } from "@/lib/auth/turnstile";
import { readSession } from "@/lib/auth/session";
import { getCurrentUserRecord, requireCurrentUserRecord } from "@/lib/server/current-user";
import { checkGenerationInput, ModerationReferenceError } from "@/lib/moderation/check";
import { getErrorMessage, jsonError, jsonOk } from "@/lib/server/http";
import { assertPublicHttpUrl } from "@/lib/server/safe-remote-url";
import { persistGeneratedImage } from "@/lib/storage/persist-generated-image";
import { failGenerationJobAndRefund } from "@/lib/generation/job-refund";
import { ImageStorageError, type ImageReservation } from "@/lib/storage/image-contract";
import { bindManagedImageOutputs, closeManagedImageReservation, readManagedImage, reserveManagedImageOutputs, resolveManagedImageUrl } from "@/lib/storage/managed-image-storage";

async function assertGenerationPublicHttpUrl(url: string, fieldName: string) {
  try {
    await assertPublicHttpUrl(url);
  } catch {
    throw new Error(`${fieldName}仅支持公网 HTTP(S) 地址`);
  }
}


async function assertGenerationImageUrl(url: string) {
  const managed = await resolveManagedImageUrl(url);
  if (managed) {
    if (managed.asset.state !== "AVAILABLE" || managed.object?.state !== "READY") throw new ImageStorageError("IMAGE_UNAVAILABLE");
    return;
  }
  await assertGenerationPublicHttpUrl(url, "参考图 URL");
}

async function getGenerationUser(canvasTransport: boolean) {
  let authenticationError: unknown;
  let user: Awaited<ReturnType<typeof getCurrentUserRecord>> = null;
  try {
    user = canvasTransport ? await getCurrentUserRecord() : await requireCurrentUserRecord();
  } catch (error) {
    authenticationError = error;
  }
  if (user) return user;
  // The shared session loader hides banned users. Inspect a valid session here
  // so this generation endpoint can still return the required ban-specific 403.
  const session = await readSession();
  if (session) await assertUserGenerationAllowed(session.userId);
  if (authenticationError) throw authenticationError;
  return null;
}

export async function POST(request: Request) {
  let jobId: string | null = null;
  const canvasTransport = request.headers.has(CANVAS_RUN_OPT_IN_HEADER);
  let canvasAttempt: CanvasRunAttempt | null = null;
  let canvasPreparation: CanvasRunPreparation | null = null;
  let canvasCommitAttempted = false;
  let canvasCommitted = false;
  let outputReservation: ImageReservation | null = null;
  const reservedJobId = randomUUID();

  async function rejectPreparationResponse(response: Response): Promise<Response> {
    if (canvasPreparation) {
      const rejected = await rejectCanvasRun(canvasPreparation, "CANVAS_RUN_REJECTED");
      if (!rejected) return recoverCanvasRunResponse(canvasPreparation);
      response.headers.set("Cache-Control", "private, no-store");
    }
    return response;
  }

  try {
    const user = await getGenerationUser(canvasTransport);
    if (canvasTransport) await requireCanvasOwner({ getUser: async () => user });
    if (!user) throw new CanvasContractError("CANVAS_UNAUTHENTICATED");
    const body = await parseGenerateRequest(request);
    if (body.generationType !== "text_to_image" && body.generationType !== "image_to_image") {
      return jsonError("视频生成功能已下线", 410);
    }
    if ((body.quality === "max" || body.outputFormat === "gif") &&
      !supportsAdvancedImageOutput(body.model)) {
      return jsonError("最高画质和 GIF 动图需要 GPT Image 2.6。", 400);
    }
    const relayConfig = getDirectImageRelay();
    const relay = body.deliveryMode === "local" ? relayConfig : null;
    if (body.deliveryMode === "local" && (!relay || canvasTransport || body.providerMode !== "built_in" ||
      !supportsDirectImageDelivery(body.model))) {
      return jsonError("当前模式不支持本地下载", 400);
    }
    if (body.canvasRun) {
      canvasAttempt = createCanvasRunAttempt(user.id, body.canvasRun, body.customProvider);
      const reservation = await reserveCanvasRun(canvasAttempt);
      if (reservation.kind === "replay") return canvasRunResponse(reservation.lookup);
      canvasPreparation = reservation.preparation;
    }
    await assertUserGenerationAllowed(user.id);
    if (!consumeWebGenerationRequest(user.id)) {
      const response = jsonError("请求过于频繁，每分钟最多提交 5 次生成请求", 429);
      response.headers.set("Retry-After", "60");
      return rejectPreparationResponse(response);
    }
    await requireTurnstile("generate", body.turnstileToken);

    const env = getEnv();
    const appOrigin = await getRequestAppOrigin(request);

    const channelId = body.channelId as string | undefined;
    const builtInProvider = body.providerMode === "built_in"
      ? channelId
        ? await getGenerationChannelById(channelId, body.model)
        : await getGenerationChannelForModel(body.model)
      : null;

    let customProvider = body.customProvider ?? null;
    let customProviderRemember = body.customProvider?.remember ?? false;
    let customProviderModels = body.customProvider?.models ?? [];
    if (body.providerMode === "custom" && !customProvider) {
      const saved = await db.savedProviderConfig.findUnique({
        where: { userId: user.id },
      });

      if (!saved) {
        return rejectPreparationResponse(jsonError("请先填写自填渠道配置", 400));
      }

      customProvider = {
        apiKey: await decryptProviderSecret(
          saved.apiKeyEncrypted,
          env.AUTH_SECRET,
        ),
        baseUrl: saved.baseUrl,
        label: saved.label,
        model: body.model || saved.model,
        models: saved.models,
        remember: true,
      };
      customProviderRemember = true;
      customProviderModels = saved.models;
    }

    if (body.providerMode === "custom" && customProvider && !channelSupportsModel({
      defaultModel: customProvider.model,
      model: body.model,
      models: customProviderModels,
    })) {
      throw new GenerationContractError("MODEL_NOT_SUPPORTED_BY_CHANNEL");
    }

    // 此处做入队前校验；Worker 仍需对实际请求和重定向目标重复校验。
    const canvasInputs = canvasPreparation ? await readCanvasRunInputs(user.id, canvasPreparation.run) : null;
    const referenceUrls = canvasInputs?.sourceImageUrls ?? body.imageUrls;
    const urlChecks = referenceUrls.filter((url) => !canvasInputs || !isCanvasCanonicalDataUrl(url)).map(assertGenerationImageUrl);
    if (body.providerMode === "custom" && customProvider) {
      urlChecks.push(
        assertGenerationPublicHttpUrl(customProvider.baseUrl, "自填渠道 Base URL"),
      );
    }
    await Promise.all(urlChecks);

    const fileSourceImages = await Promise.all(
      body.images.map(async (image: File) => ({
        data: Buffer.from(await image.arrayBuffer()),
        fileName: image.name || "source.png",
        mimeType: image.type || "image/png",
      })),
    );

    const requiresReferenceModeration = body.providerMode === "built_in";
    const references = requiresReferenceModeration && (fileSourceImages.length > 0 || referenceUrls.length > 0)
      ? async () => {
        const images: Buffer[] = [];
        for (const url of referenceUrls) {
          if (canvasInputs && isCanvasCanonicalDataUrl(url)) {
            images.push(Buffer.from(url.slice(url.indexOf(",") + 1), "base64"));
            continue;
          }
          const image = await resolveManagedImageUrl(url);
          if (!image) throw new ModerationReferenceError("站内渠道只接受上传或站内参考图，请将链接图片下载后再上传");
          images.push(await readManagedImage(image));
        }
        return orderReferences(body.referenceOrder, fileSourceImages.map((image) => image.data), images);
      }
      : undefined;
    const moderation = await checkGenerationInput({
      userId: user.id,
      prompt: body.prompt,
      negativePrompt: body.negativePrompt,
      required: requiresReferenceModeration,
      references,
    });
    if (!moderation.allowed) {
      return rejectPreparationResponse(jsonError(moderation.message, moderation.status ?? 400));
    }

    const inputConversationId = body.conversationId as string | undefined;
    let conversationToBind: string | null = null;
    if (inputConversationId) {
      const owned = await db.conversation.findFirst({
        where: { id: inputConversationId, userId: user.id },
        select: { id: true, generations: { select: { id: true }, take: 1 } },
      });
      if (!owned) {
        return jsonError("会话不存在或不属于当前用户", 400);
      }
      conversationToBind = owned.id;
    }

    const customProviderApiKeyEncrypted = customProvider
      ? await encryptProviderSecret(customProvider.apiKey, env.AUTH_SECRET)
      : null;

    if (!relay) outputReservation = await reserveManagedImageOutputs({
      ownerId: user.id,
      intentKey: canvasPreparation ? `canvas-output:${canvasPreparation.run.runId}:${canvasPreparation.intentHash}` : `output:${reservedJobId}`,
      count: body.generationType === "image_to_image" ? 1 : body.count,
    });

    const uploadedUrls = await Promise.all(
      fileSourceImages.map((sourceImage) =>
        persistGeneratedImage({
          buffer: sourceImage.data,
          fileExtension: sourceImage.fileName.split(".").pop() || "png",
          mimeType: sourceImage.mimeType,
          userId: user.id,
        }),
      ),
    );
    const sourceImageUrls = canvasInputs?.sourceImageUrls ?? orderReferences(body.referenceOrder, uploadedUrls, body.imageUrls);
    const contractFields = generationContractWriteFields(
      env.WORKER_CONTRACTS_V1_ENABLED,
    );

    // 创建 PENDING 任务并预占生图次数。模型调用转交给 Go Worker，
    // 让请求链路保持短平快，也避免 Next 进程重启导致后台生成丢失。
    const directTicket = relay ? newDirectImageTicket() : null;
    const preparation = canvasPreparation;
    const createJob = async (tx: Prisma.TransactionClient) => {
      if (!preparation) await lockImageReferenceEpoch(tx);
      let currentInputs: CanvasResolvedRunInputs | null = null;
      if (preparation && canvasInputs) currentInputs = await prepareCanvasRunCommit(tx, preparation, canvasInputs);
      const rawCommittedSourceUrls = currentInputs?.sourceImageUrls ?? sourceImageUrls;
      const committedSourceUrls = rawCommittedSourceUrls.map((url) =>
        isCanvasCanonicalDataUrl(url) ? url : canonicalizeManagedImageUrl(url, env),
      );
      await bindManagedImageInputAliases(tx, committedSourceUrls, env.APP_URL);
      await reserveImageQuota(tx, user.id, body.generationType === "image_to_image" ? 1 : body.count, reservedJobId);
      const created = await tx.generationJob.create({
        data: {
          id: reservedJobId,
          ...(conversationToBind ? { conversationId: conversationToBind } : {}),
          count: body.count,
          contractVersion: directTicket ? 0 : contractFields.contractVersion,
          creditsSpent: 0,
          ...(directTicket ? {
            localOutputCount: 0,
            localDeliveryHash: directTicket.hash,
            localDeliveryExpiresAt: directTicket.expiresAt,
          } : {}),
          generationType: toPrismaGenerationType(body.generationType),
          durationSeconds: body.durationSeconds ?? null,
          aspectRatio: body.aspectRatio ?? null,
          model: body.model,
          negativePrompt: body.negativePrompt,
          outputCompression: body.outputCompression,
          outputFormat: body.outputFormat,
          prompt: body.prompt,
          providerApiKeyEncrypted:
            body.providerMode === "custom" ? customProviderApiKeyEncrypted : null,
          providerBaseUrl:
            body.providerMode === "custom" ? customProvider?.baseUrl ?? null : null,
          providerChannelId:
            body.providerMode === "built_in" ? builtInProvider?.id ?? null : null,
          providerLabel:
            body.providerMode === "custom" ? customProvider?.label ?? null : null,
          providerModels:
            body.providerMode === "custom"
              ? normalizeProviderModels(customProvider?.model ?? body.model, customProviderModels)
              : generationChannelModelSnapshot(builtInProvider!),
          providerMode: toPrismaProviderMode(body.providerMode),
          providerRemember:
            body.providerMode === "custom" ? customProviderRemember : false,
          quality: body.quality,
          moderation: body.moderation,
          seed: body.seed,
          size: body.size,
          sourceImageUrls: committedSourceUrls,
          status: GenerationStatus.PENDING,
          handoffState: directTicket ? null : contractFields.handoffState,
          userId: user.id,
          workerManaged: !directTicket,
        },
        include: {
          images: { include: imageAvailabilityInclude },
          videos: true,
        },
      });

      await bindManagedImageOutputs(tx, outputReservation, user.id, created.id);

      if (body.replaceGenerationId && conversationToBind) {
        await tx.generationJob.updateMany({
          where: {
            conversationId: conversationToBind,
            id: body.replaceGenerationId,
            status: GenerationStatus.FAILED,
            userId: user.id,
          },
          data: {
            conversationId: null,
          },
        });
      }

      if (conversationToBind) {
        // 触发 updatedAt 刷新；若是会话内首条 generation，把 prompt 截前 30 字符作为 title 默认。
        const existingCount = await tx.generationJob.count({
          where: { conversationId: conversationToBind, NOT: { id: created.id } },
        });
        const updateData: { updatedAt: Date; title?: string } = { updatedAt: new Date() };
        if (existingCount === 0 && body.prompt) {
          updateData.title = body.prompt.slice(0, 30);
        }
        await tx.conversation.update({
          where: { id: conversationToBind },
          data: updateData,
        });
      }

      if (preparation) await commitCanvasRun(tx, preparation, created.id);
      // Project browser references before committing. A failed read must not
      // enter the post-commit error/refund path for an already-created job.
      return (await projectGenerationSourceUrls([created], tx, appOrigin))[0];
    };
    if (preparation) canvasCommitAttempted = true;
    const job = preparation ? await canvasTransaction(createJob) : await db.$transaction(createJob);
    if (preparation) {
      canvasCommitted = true;
      return canvasJson({
        generation: serializeCanvasGeneration(job),
        canvasRun: { canvasId: preparation.run.canvasId, nodeId: preparation.run.nodeId, runId: preparation.run.runId, jobId: job.id },
      } satisfies CanvasRunSubmissionDtoV1);
    }
    jobId = job.id;

    return jsonOk({
      generation: serializeGeneration(job, appOrigin),
      ...(directTicket && relay ? {
        directDownload: { url: relay.url, id: job.id, token: directTicket.token },
      } : {}),
    });
  } catch (error) {
    await closeManagedImageReservation(outputReservation).catch(() => undefined);
    if (isRiskEnforcementError(error)) {
      const response = jsonError(error.message, error.status, error.code);
      if (error.retryAfterSeconds !== null) response.headers.set("Retry-After", String(error.retryAfterSeconds));
      return rejectPreparationResponse(response);
    }
    if (canvasAttempt) {
      const knownRollback = error instanceof CanvasContractError || error instanceof ApiRateLimitError || error instanceof ImageStorageError || isCanvasTransactionRetryable(error);
      if (canvasCommitted || (canvasCommitAttempted && !knownRollback)
        || (!canvasPreparation && !(error instanceof CanvasContractError))) {
        return recoverCanvasRunResponse(canvasAttempt);
      }
      if (canvasPreparation) {
        const rejected = await rejectCanvasRun(canvasPreparation, error instanceof CanvasContractError ? error.code : "CANVAS_RUN_REJECTED");
        if (!rejected) return recoverCanvasRunResponse(canvasAttempt);
      }
      if (error instanceof ApiRateLimitError) {
        const response = jsonError(error.message, 429);
        response.headers.set("Cache-Control", "private, no-store");
        return response;
      }
      if (error instanceof GenerationContractError) {
        const response = jsonError(getGenerationErrorDefinition(error.code).userMessage, error.status, error.code);
        response.headers.set("Cache-Control", "private, no-store");
        return response;
      }
      if (error instanceof ImageStorageError) {
        const response = jsonError(error.message, error.status, error.code);
        response.headers.set("Cache-Control", "private, no-store");
        return response;
      }
      return canvasErrorResponse(error instanceof CanvasContractError ? error : new CanvasContractError("CANVAS_RUN_REJECTED"));
    }
    if (canvasTransport || error instanceof CanvasContractError) return canvasErrorResponse(error);
    if (jobId) {
      await failGenerationJobAndRefund({
        errorMessage: getErrorMessage(error),
        jobId,
      });
    }

    if (error instanceof GenerationContractError) {
      return jsonError(error.message, error.status, error.code);
    }
    if (error instanceof ImageStorageError) return jsonError(error.message, error.status, error.code);
    if (error instanceof ApiRateLimitError) return jsonError(error.message, 429);
    return jsonError(getErrorMessage(error), 400);
  }
}
