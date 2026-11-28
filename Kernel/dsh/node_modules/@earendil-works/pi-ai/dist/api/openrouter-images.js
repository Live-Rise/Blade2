import OpenAI from "openai";
import { calculateCost } from "../models.js";
import { formatProviderError, normalizeProviderError } from "../utils/error-body.js";
import { headersToRecord, providerHeadersToRecord } from "../utils/headers.js";
import { getIdentityHeaders } from "../utils/identity.js";
import { applyOpenRouterReportedCost } from "../utils/openrouter-cost.js";
import { readOpenRouterNativeFinishReason } from "../utils/openrouter-finish-reason.js";
import { retryProviderRequest } from "../utils/provider-retry.js";
import { sanitizeSurrogates } from "../utils/sanitize-unicode.js";
function formatOpenRouterError(error) {
    if (!error)
        return undefined;
    if (typeof error.message === "string" && error.message.trim().length > 0) {
        return error.message.trim();
    }
    if (error.code !== undefined && error.code !== null && String(error.code).trim().length > 0) {
        return `Provider error (${String(error.code).trim()})`;
    }
    return undefined;
}
/** Image generation over OpenRouter's chat completions endpoint. */
export const generateImages = async (model, context, options) => {
    const output = {
        api: model.api,
        provider: model.provider,
        model: model.id,
        output: [],
        stopReason: "stop",
        timestamp: Date.now(),
    };
    try {
        const apiKey = options?.apiKey;
        if (!apiKey) {
            throw new Error(`No API key for provider: ${model.provider}`);
        }
        const client = createClient(model, apiKey, options?.headers, options?.fetch, options?.identity);
        let params = buildParams(model, context, options);
        const nextParams = await options?.onPayload?.(params, model);
        if (nextParams !== undefined) {
            params = nextParams;
        }
        const requestOptions = {
            ...(options?.signal ? { signal: options.signal } : {}),
            ...(options?.timeoutMs !== undefined ? { timeout: options.timeoutMs } : {}),
            maxRetries: 0,
        };
        const { data: response, response: rawResponse } = await retryProviderRequest(() => client.chat.completions
            .create(params, requestOptions)
            .withResponse(), {
            maxRetries: options?.maxRetries,
            maxRetryDelayMs: options?.maxRetryDelayMs,
            signal: options?.signal,
            onErrorResponse: (errorResponse) => options?.onResponse?.(errorResponse, model),
        });
        await options?.onResponse?.({ status: rawResponse.status, headers: headersToRecord(rawResponse.headers) }, model);
        const imageResponse = response;
        output.responseId = imageResponse.id;
        if (imageResponse.usage) {
            output.usage = parseUsage(imageResponse.usage, model);
        }
        const choice = imageResponse.choices?.[0];
        if (!choice) {
            output.stopReason = "error";
            output.errorMessage = formatOpenRouterError(imageResponse.error) ?? "Provider returned no choices";
            return output;
        }
        const choiceError = formatOpenRouterError(choice.error) ?? formatOpenRouterError(imageResponse.error);
        if (choiceError) {
            output.stopReason = "error";
            output.errorMessage = choiceError;
            return output;
        }
        const finishReason = choice.finish_reason;
        if (finishReason && finishReason !== "stop" && finishReason !== "end") {
            output.stopReason = "error";
            const nativeReason = readOpenRouterNativeFinishReason(choice);
            output.errorMessage =
                nativeReason && nativeReason !== finishReason
                    ? `Provider finish_reason: ${finishReason} (native_finish_reason: ${nativeReason})`
                    : `Provider finish_reason: ${finishReason}`;
            return output;
        }
        const content = choice.message.content;
        if (typeof content === "string" && content.length > 0) {
            output.output.push({ type: "text", text: content });
        }
        for (const image of choice.message.images ?? []) {
            const imageUrl = typeof image.image_url === "string" ? image.image_url : image.image_url?.url;
            if (!imageUrl?.startsWith("data:"))
                continue;
            const matches = imageUrl.match(/^data:([^;]+);base64,(.+)$/);
            if (!matches)
                continue;
            output.output.push({
                type: "image",
                mimeType: matches[1],
                data: matches[2],
            });
        }
        return output;
    }
    catch (error) {
        output.stopReason = options?.signal?.aborted ? "aborted" : "error";
        output.errorMessage = formatProviderError(normalizeProviderError(error));
        return output;
    }
};
function createClient(model, apiKey, optionsHeaders, fetch, identity) {
    return new OpenAI({
        apiKey,
        baseURL: model.baseUrl,
        dangerouslyAllowBrowser: true,
        fetch,
        defaultHeaders: providerHeadersToRecord(getIdentityHeaders(model, identity), model.headers, optionsHeaders),
    });
}
function buildParams(model, context, options) {
    const content = context.input.map((item) => {
        if (item.type === "text") {
            return {
                type: "text",
                text: sanitizeSurrogates(item.text),
            };
        }
        return {
            type: "image_url",
            image_url: {
                url: `data:${item.mimeType};base64,${item.data}`,
            },
        };
    });
    const imageConfig = {
        ...(options?.aspectRatio ? { aspect_ratio: options.aspectRatio } : {}),
        ...(options?.size ? { image_size: options.size } : {}),
    };
    return {
        model: model.id,
        messages: [
            {
                role: "user",
                content,
            },
        ],
        stream: false,
        modalities: model.output.includes("text") ? ["image", "text"] : ["image"],
        ...(Object.keys(imageConfig).length > 0 ? { image_config: imageConfig } : {}),
    };
}
function parseUsage(rawUsage, model) {
    const promptTokens = rawUsage.prompt_tokens || 0;
    const reportedCachedTokens = rawUsage.prompt_tokens_details?.cached_tokens || 0;
    const cacheWriteTokens = rawUsage.prompt_tokens_details?.cache_write_tokens || 0;
    const cacheReadTokens = cacheWriteTokens > 0 ? Math.max(0, reportedCachedTokens - cacheWriteTokens) : reportedCachedTokens;
    const input = Math.max(0, promptTokens - cacheReadTokens - cacheWriteTokens);
    const output = rawUsage.completion_tokens || 0;
    const usage = {
        input,
        output,
        cacheRead: cacheReadTokens,
        cacheWrite: cacheWriteTokens,
        // completion_tokens already includes reasoning_tokens.
        reasoning: rawUsage.completion_tokens_details?.reasoning_tokens || 0,
        // Undefined, not 0, when OpenRouter omits the split: 0 would claim no image tokens.
        ...(typeof rawUsage.completion_tokens_details?.image_tokens === "number"
            ? { imageOutput: rawUsage.completion_tokens_details.image_tokens }
            : {}),
        totalTokens: input + output + cacheReadTokens + cacheWriteTokens,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    };
    calculateCost(model, usage);
    applyOpenRouterReportedCost(usage, rawUsage);
    return usage;
}
//# sourceMappingURL=openrouter-images.js.map