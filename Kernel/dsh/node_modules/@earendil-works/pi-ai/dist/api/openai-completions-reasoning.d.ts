import type { JsonValue } from "../types.ts";
/** Assistant message fields that carry plain reasoning text, in the order the stream prefers them. */
export declare const OPENAI_COMPLETIONS_REASONING_FIELDS: readonly ["reasoning_content", "reasoning", "reasoning_text"];
export type OpenAICompletionsReasoningField = (typeof OPENAI_COMPLETIONS_REASONING_FIELDS)[number];
type OpenAIReasoningDetailBase = Record<string, JsonValue> & {
    id?: string | null;
    format?: string;
    index?: number;
};
type OpenAIReasoningSummaryDetail = OpenAIReasoningDetailBase & {
    type: "reasoning.summary";
    summary: string;
};
export type OpenAIEncryptedReasoningDetail = OpenAIReasoningDetailBase & {
    type: "reasoning.encrypted";
    data: string;
};
type OpenAIReasoningTextDetail = OpenAIReasoningDetailBase & {
    type: "reasoning.text";
    text: string;
    signature?: string | null;
};
/** One entry of OpenRouter's `reasoning_details`. */
export type OpenAIReasoningDetail = OpenAIReasoningSummaryDetail | OpenAIEncryptedReasoningDetail | OpenAIReasoningTextDetail;
/**
 * Replay data stored in `thinkingSignature`. Each kind has its own stored format, and sessions keep them, so
 * every format ever written must stay decodable:
 * - `field`: the field name itself, e.g. `reasoning_content`; the text is replayed in that field.
 * - `details`: a JSON array of OpenRouter `reasoning_details`, replayed as is.
 * - `opaque`: a JSON object `{ field?, reasoning_opaque }` with GitHub Copilot's opaque reasoning state, replayed
 *   next to the text. No `field` means the opaque value came without text.
 */
export type CompletionsThinkingSignature = {
    kind: "field";
    field: OpenAICompletionsReasoningField;
} | {
    kind: "details";
    details: OpenAIReasoningDetail[];
} | {
    kind: "opaque";
    field?: OpenAICompletionsReasoningField;
    opaque: string;
};
/** Decodes a stored `thinkingSignature`; undefined when it is empty or not one of the known formats. */
export declare function decodeThinkingSignature(signature: string | undefined): CompletionsThinkingSignature | undefined;
/** Encodes replay data for `thinkingSignature`, in the format `decodeThinkingSignature` reads. */
export declare function encodeThinkingSignature(signature: CompletionsThinkingSignature): string;
/** Whether a wire or stored value is a well-formed `reasoning_details` entry. */
export declare function isOpenAIReasoningDetail(detail: unknown): detail is OpenAIReasoningDetail;
/**
 * Appends a streamed `reasoning_details` delta. OpenRouter streams them as deltas: consecutive text and summary
 * deltas merge into one logical entry, while encrypted entries stay opaque and discrete.
 */
export declare function appendOpenAIReasoningDetail(details: OpenAIReasoningDetail[], detail: OpenAIReasoningDetail): void;
/**
 * Reads the encrypted `reasoning_details` entry that older sessions stored in a tool call's `thoughtSignature`
 * before details moved to the thinking block.
 */
export declare function decodeLegacyToolCallReasoningDetail(thoughtSignature: string | undefined): OpenAIEncryptedReasoningDetail | undefined;
export {};
//# sourceMappingURL=openai-completions-reasoning.d.ts.map