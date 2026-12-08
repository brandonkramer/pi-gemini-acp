/**
 * @file Aggregate Gemini ACP text task tool for prompt, extract, summarize, translate, and code
 *   review workflows.
 */
import { inspect } from "node:util";

import { type Static, StringEnum, Type } from "@earendil-works/pi-ai";

import { askCodeReviewParamsSchema, askCodeReviewRoute } from "../ask/code-review.ts";
import { askExtractRoute } from "../ask/extract.ts";
import { askPromptRoute } from "../ask/prompt.ts";
import { askSummarizeParamsSchema, askSummarizeRoute } from "../ask/summarize.ts";
import { askTranslateParamsSchema, askTranslateRoute } from "../ask/translate.ts";
import { CODE_REVIEW_FOCUS_AREAS, CODE_REVIEW_SEVERITY_THRESHOLDS } from "../prompt/code-review.ts";
import type { PiToolShell, ResultEnvelope } from "../types.ts";
import { isNonEmptyString, isRecord } from "../utils/guards.ts";
import { defineGeminiTool } from "./define.ts";
import { renderGeminiToolCallTitle } from "./gemini-rendering.ts";
import { errorResult } from "./result.ts";

const ASK_TASK_VALUES = ["prompt", "extract", "summarize", "translate", "code_review"] as const;

const SUMMARY_STYLE_VALUES = ["paragraph", "bullets", "executive"] as const;

const askTaskSchema = StringEnum(ASK_TASK_VALUES);
const focusSchema = StringEnum(CODE_REVIEW_FOCUS_AREAS);
const severitySchema = StringEnum(CODE_REVIEW_SEVERITY_THRESHOLDS);
const summaryStyleSchema = StringEnum(SUMMARY_STYLE_VALUES);

const codeReviewParams = askCodeReviewParamsSchema.properties;
const summarizeParams = askSummarizeParamsSchema.properties;
const translateParams = askTranslateParamsSchema.properties;

export const geminiAskSchema = Type.Object({
	task: askTaskSchema,
	prompt: Type.Optional(
		Type.String({
			minLength: 1,
			description: "Prompt text (prompt) or extraction instructions (extract).",
		}),
	),
	content: Type.Optional(
		Type.String({
			minLength: 1,
			description: "Source text (extract, summarize); summarize accepts content or url.",
		}),
	),
	url: summarizeParams.url,
	schema: Type.Optional(
		Type.Object(
			{},
			{
				additionalProperties: true,
				description:
					"extract output shape (JSON-schema-like). Supported keywords: type, properties, required, items, additionalProperties, enum, title, description.",
			},
		),
	),
	text: translateParams.text,
	batch: translateParams.batch,
	targetLanguage: Type.Optional(translateParams.targetLanguage),
	sourceLanguage: translateParams.sourceLanguage,
	tone: translateParams.tone,
	glossary: translateParams.glossary,
	preserve: translateParams.preserve,
	preservationRules: translateParams.preservationRules,
	diff: codeReviewParams.diff,
	code: codeReviewParams.code,
	context: codeReviewParams.context,
	language: codeReviewParams.language,
	filename: codeReviewParams.filename,
	focus: Type.Optional(
		Type.Array(focusSchema, { description: "Review focus; defaults to correctness." }),
	),
	severityThreshold: Type.Optional(severitySchema),
	maxFindings: codeReviewParams.maxFindings,
	sentenceCount: summarizeParams.sentenceCount,
	bulletCount: summarizeParams.bulletCount,
	audience: summarizeParams.audience,
	style: Type.Optional(summaryStyleSchema),
	maxSourceCharacters: summarizeParams.maxSourceCharacters,
	useCache: Type.Optional(
		Type.Boolean({ description: "prompt only: opt in to persistent response-cache reuse." }),
	),
	bypassCache: Type.Optional(
		Type.Boolean({ description: "Skip response-cache lookup for this call." }),
	),
});

type Params = Static<typeof geminiAskSchema>;

export const geminiAskTool = defineGeminiTool({
	name: "gemini_ask",
	label: "Gemini Ask",
	description: "Text/URL tasks;cache;no files/secrets",
	parameters: geminiAskSchema,
	execute(toolCallId, params: Params, signal, onUpdate) {
		const validationError = validateAskTaskOptions(params);
		if (validationError) return Promise.resolve(validationError);

		switch (params.task) {
			case "prompt":
				return askPromptRoute.execute(
					toolCallId,
					{
						prompt: params.prompt ?? params.content ?? "",
						useCache: params.useCache,
						bypassCache: params.bypassCache,
					},
					signal,
					onUpdate,
				);
			case "extract":
				return askExtractRoute.execute(
					toolCallId,
					{
						content: params.content ?? "",
						prompt: params.prompt ?? "Extract structured data.",
						schema: params.schema,
						bypassCache: params.bypassCache,
					},
					signal,
					onUpdate,
				);
			case "summarize":
				return askSummarizeRoute.execute(toolCallId, params, signal, onUpdate);
			case "translate":
				return askTranslateRoute.execute(
					toolCallId,
					{
						...params,
						targetLanguage: params.targetLanguage ?? "",
					},
					signal,
					onUpdate,
				);
			case "code_review":
				return askCodeReviewRoute.execute(toolCallId, params, signal, onUpdate);
		}
	},
	renderCall(_args, theme, context) {
		return renderGeminiToolCallTitle(context, theme, {
			toolName: "gemini_ask",
			stateKey: "geminiAskTitle",
		});
	},
	renderResult(result, options, theme) {
		return askRenderTarget(result).renderResult(result, options, theme);
	},
});

function validateAskTaskOptions(params: Record<string, unknown>): PiToolShell | undefined {
	if (params.task === "prompt" || params.task === "extract") {
		const textError =
			validateStringOption("prompt", params.prompt) ??
			validateStringOption("content", params.content);
		if (textError) return textError;
	}

	const cacheError =
		validateBooleanOption("useCache", params.useCache) ??
		validateBooleanOption("bypassCache", params.bypassCache);
	if (cacheError) return cacheError;

	if (params.task === "summarize") {
		if (params.style && !isAllowedValue(params.style, SUMMARY_STYLE_VALUES)) {
			return invalidAskValue("style", params.style, SUMMARY_STYLE_VALUES);
		}
		const stringError =
			validateStringOption("content", params.content) ??
			validateStringOption("url", params.url) ??
			validateStringOption("audience", params.audience);
		if (stringError) return stringError;
		const numberError = validateNumberOption("maxSourceCharacters", params.maxSourceCharacters);
		if (numberError) return numberError;
		const countError =
			validateSummaryCount("sentenceCount", params.sentenceCount) ??
			validateSummaryCount("bulletCount", params.bulletCount);
		if (countError) return countError;
	}
	if (params.task === "translate") {
		const stringError =
			validateStringOption("text", params.text) ??
			validateStringOption("targetLanguage", params.targetLanguage) ??
			validateStringOption("sourceLanguage", params.sourceLanguage) ??
			validateStringOption("tone", params.tone);
		if (stringError) return stringError;
		const shapeError = validateTranslateShape(params);
		if (shapeError) return shapeError;
	}
	if (
		params.task === "code_review" &&
		params.severityThreshold &&
		!isAllowedValue(params.severityThreshold, CODE_REVIEW_SEVERITY_THRESHOLDS)
	) {
		return invalidAskValue(
			"severityThreshold",
			params.severityThreshold,
			CODE_REVIEW_SEVERITY_THRESHOLDS,
		);
	}
	if (params.task === "code_review") {
		const stringError =
			validateStringOption("diff", params.diff) ??
			validateStringOption("code", params.code) ??
			validateStringOption("context", params.context) ??
			validateStringOption("language", params.language) ??
			validateStringOption("filename", params.filename);
		if (stringError) return stringError;
		const numberError = validateNumberOption("maxFindings", params.maxFindings);
		if (numberError) return numberError;
	}
	if (params.task === "code_review" && params.focus !== undefined) {
		if (!Array.isArray(params.focus)) {
			return invalidAskShape("focus must be an array.");
		}
		const invalidFocus = params.focus.find(
			(value: unknown) => !isAllowedValue(value, CODE_REVIEW_FOCUS_AREAS),
		);
		if (invalidFocus) return invalidAskValue("focus", invalidFocus, CODE_REVIEW_FOCUS_AREAS);
	}
	return undefined;
}

function validateSummaryCount(
	name: "sentenceCount" | "bulletCount",
	value: unknown,
): PiToolShell | undefined {
	if (value === undefined) return undefined;
	if (typeof value === "number" && value >= 1 && value <= 20) return undefined;
	return errorResult({
		code: "GEMINI_ASK_INVALID_PARAMETER",
		phase: "input_validation",
		message: `Invalid ${name} for gemini_ask: ${inspectValue(value)}. Allowed range: 1 to 20.`,
		retryable: false,
		provider: "gemini-acp",
	});
}

function validateNumberOption(
	name: "maxFindings" | "maxSourceCharacters",
	value: unknown,
): PiToolShell | undefined {
	if (value === undefined || typeof value === "number") return undefined;
	return errorResult({
		code: "GEMINI_ASK_INVALID_PARAMETER",
		phase: "input_validation",
		message: `Invalid ${name} for gemini_ask: ${inspectValue(value)}. Expected a number.`,
		retryable: false,
		provider: "gemini-acp",
	});
}

function validateStringOption(
	name:
		| "prompt"
		| "content"
		| "text"
		| "url"
		| "diff"
		| "code"
		| "audience"
		| "targetLanguage"
		| "sourceLanguage"
		| "tone"
		| "context"
		| "language"
		| "filename",
	value: unknown,
): PiToolShell | undefined {
	if (value === undefined || typeof value === "string") return undefined;
	return errorResult({
		code: "GEMINI_ASK_INVALID_PARAMETER",
		phase: "input_validation",
		message: `Invalid ${name} for gemini_ask: ${inspectValue(value)}. Expected text.`,
		retryable: false,
		provider: "gemini-acp",
	});
}

function validateBooleanOption(
	name: "useCache" | "bypassCache",
	value: unknown,
): PiToolShell | undefined {
	if (value === undefined || typeof value === "boolean") return undefined;
	return errorResult({
		code: "GEMINI_ASK_INVALID_PARAMETER",
		phase: "input_validation",
		message: `Invalid ${name} for gemini_ask: ${inspectValue(value)}. Expected a boolean.`,
		retryable: false,
		provider: "gemini-acp",
	});
}

function validateTranslateShape(params: Record<string, unknown>): PiToolShell | undefined {
	if (params.batch !== undefined) {
		if (!Array.isArray(params.batch)) {
			return translateShapeError("Batch must be an array.");
		}
		if (params.batch.some((item: unknown) => !isRecord(item) || !isNonEmptyString(item.text))) {
			return translateShapeError("Every batch item must include non-empty text.");
		}
	}
	if (params.glossary !== undefined) {
		if (!Array.isArray(params.glossary)) {
			return translateShapeError("Glossary must be an array.");
		}
		if (
			params.glossary.some(
				(entry: unknown) =>
					!isRecord(entry) || !isNonEmptyString(entry.source) || !isNonEmptyString(entry.target),
			)
		) {
			return translateShapeError("Every glossary entry must include source and target text.");
		}
	}
	if (params.preserve !== undefined) {
		if (!Array.isArray(params.preserve)) {
			return translateShapeError("Preserve must be an array.");
		}
		if (params.preserve.some((value: unknown) => typeof value !== "string")) {
			return translateShapeError("Every preserve item must be text.");
		}
	}
	if (params.preservationRules !== undefined) {
		if (!Array.isArray(params.preservationRules)) {
			return translateShapeError("Preservation rules must be an array.");
		}
		if (params.preservationRules.some((value: unknown) => typeof value !== "string")) {
			return translateShapeError("Every preservation rule must be text.");
		}
	}
	return undefined;
}

function translateShapeError(message: string): PiToolShell {
	return errorResult({
		code: "GEMINI_ASK_INVALID_PARAMETER",
		phase: "input_validation",
		message,
		retryable: false,
		provider: "gemini-acp",
	});
}

function isAllowedValue(value: unknown, allowed: readonly string[]): boolean {
	return typeof value === "string" && allowed.includes(value);
}

function invalidAskShape(message: string): PiToolShell {
	return errorResult({
		code: "GEMINI_ASK_INVALID_PARAMETER",
		phase: "input_validation",
		message,
		retryable: false,
		provider: "gemini-acp",
	});
}

function invalidAskValue(name: string, value: unknown, allowed: readonly string[]): PiToolShell {
	const allowedValues = allowed.join(", ");
	return errorResult({
		code: "GEMINI_ASK_INVALID_PARAMETER",
		phase: "input_validation",
		message: `Invalid ${name} for gemini_ask: ${inspectValue(value)}. Allowed: ${allowedValues}.`,
		retryable: false,
		provider: "gemini-acp",
	});
}

function askRenderTarget(result: PiToolShell) {
	const data = (result.details as Partial<ResultEnvelope<unknown>>).data;
	const record = data && typeof data === "object" ? data : {};
	if ("findings" in record || "sections" in record) return askCodeReviewRoute;
	if ("targetLanguage" in record || "translations" in record || "items" in record)
		return askTranslateRoute;
	if ("source" in record && "summary" in record) return askSummarizeRoute;
	if ("extracted" in record) return askExtractRoute;
	return askPromptRoute;
}

/**
 * Renders unknown AI-supplied values for error messages; handles objects/circular refs that
 * String() and JSON.stringify mangle.
 */
function inspectValue(value: unknown): string {
	return inspect(value, { depth: 2, breakLength: 80 });
}
