/** @file Aggregate Gemini ACP stored-result retrieval and local recall lookup tool. */
import { type Static, StringEnum, Type } from "@earendil-works/pi-ai";

import { resultsGetRoute } from "../results/get.ts";
import { resultsRecallRoute } from "../results/recall.ts";
import type { PiToolShell, ResultEnvelope } from "../types.ts";
import { defineGeminiTool } from "./define.ts";
import { renderGeminiToolCallTitle } from "./gemini-rendering.ts";

const resultsActionSchema = StringEnum(["get", "recall"] as const);
const resultsViewSchema = StringEnum(["overview", "source", "raw"] as const);

export const geminiResultsSchema = Type.Object({
	action: resultsActionSchema,
	responseId: Type.Optional(Type.String()),
	view: Type.Optional(resultsViewSchema),
	sourceId: Type.Optional(Type.String()),
	cursor: Type.Optional(Type.String()),
	limit: Type.Optional(Type.Number({ minimum: 1 })),
	query: Type.Optional(Type.String()),
	k: Type.Optional(Type.Number({ minimum: 1, maximum: 20 })),
	minScore: Type.Optional(Type.Number({ minimum: 0, maximum: 1 })),
	since: Type.Optional(Type.String()),
	tool: Type.Optional(
		Type.Array(Type.String(), { description: "Gemini tool name(s) to filter by." }),
	),
	bypassCache: Type.Optional(Type.Boolean()),
});

type Params = Static<typeof geminiResultsSchema>;

export const geminiResultsTool = defineGeminiTool({
	name: "gemini_results",
	label: "Gemini Results",
	description: "responseId/local FTS recall",
	parameters: geminiResultsSchema,
	execute(toolCallId, params: Params, signal, onUpdate, ctx) {
		if (params.action === "get") {
			return resultsGetRoute.execute(
				toolCallId,
				{
					responseId: params.responseId ?? "",
					view: params.view,
					sourceId: params.sourceId,
					cursor: params.cursor,
					limit: params.limit,
				},
				signal,
				onUpdate,
				ctx,
			);
		}
		return resultsRecallRoute.execute(
			toolCallId,
			{
				query: params.query ?? "",
				k: params.k,
				minScore: params.minScore,
				since: params.since,
				tool: params.tool,
				bypassCache: params.bypassCache,
			},
			signal,
			onUpdate,
			ctx,
		);
	},
	renderCall(_args, theme, context) {
		return renderGeminiToolCallTitle(context, theme, {
			toolName: "gemini_results",
			stateKey: "geminiResultsTitle",
		});
	},
	renderResult(result, options, theme, context) {
		const target = isRecallResult(result) ? resultsRecallRoute : resultsGetRoute;
		return target.renderResult(result, options, theme, context);
	},
});

function isRecallResult(result: PiToolShell): boolean {
	const data = (result.details as Partial<ResultEnvelope<unknown>>).data;
	return Boolean(data && typeof data === "object" && "hits" in data);
}
