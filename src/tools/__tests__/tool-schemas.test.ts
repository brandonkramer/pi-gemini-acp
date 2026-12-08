/** @file JSON Schema compatibility invariants for registered Gemini tools. */
import { type ToolCall, validateToolArguments } from "@earendil-works/pi-ai";
import { describe, expect, it } from "vitest";

import { askCodeReviewParamsSchema } from "../../ask/code-review.ts";
import { askSummarizeParamsSchema } from "../../ask/summarize.ts";
import { askTranslateParamsSchema } from "../../ask/translate.ts";
import { geminiAskSchema } from "../gemini-ask.ts";
import { geminiAcpTools } from "../register.ts";

interface SchemaNode {
	type?: unknown;
	enum?: unknown;
	properties?: Record<string, SchemaNode>;
	items?: SchemaNode;
}

function collectNodesWithoutType(schema: SchemaNode, path: string, issues: string[]): void {
	if (typeof schema.type !== "string" || schema.type.length === 0) {
		issues.push(`${path}: missing explicit type (${JSON.stringify(schema)})`);
	}
	if (schema.properties) {
		for (const [key, child] of Object.entries(schema.properties)) {
			collectNodesWithoutType(child, `${path}.${key}`, issues);
		}
	}
	if (schema.items) {
		collectNodesWithoutType(schema.items, `${path}[]`, issues);
	}
}

function collectEnumNodesWithoutType(schema: SchemaNode, path: string, issues: string[]): void {
	if (schema.enum !== undefined && schema.type !== "string") {
		issues.push(`${path}: enum schema missing type "string" (${JSON.stringify(schema)})`);
	}
	if (schema.properties) {
		for (const [key, child] of Object.entries(schema.properties)) {
			collectEnumNodesWithoutType(child, `${path}.${key}`, issues);
		}
	}
	if (schema.items) {
		collectEnumNodesWithoutType(schema.items, `${path}[]`, issues);
	}
}

function findTool(name: string) {
	const tool = geminiAcpTools.find((candidate) => candidate.name === name);
	if (!tool) throw new Error(`Missing registered tool: ${name}`);
	return tool;
}

describe("registered Gemini tool JSON schemas", () => {
	it("declares an explicit type on every schema node across all registered tools", () => {
		const issues: string[] = [];
		for (const tool of geminiAcpTools) {
			collectNodesWithoutType(tool.parameters as SchemaNode, tool.name, issues);
			collectEnumNodesWithoutType(tool.parameters as SchemaNode, tool.name, issues);
		}
		expect(issues).toEqual([]);
	});

	it("validates string enum arguments through pi-ai", () => {
		const askTool = findTool("gemini_ask");
		expect(
			validateToolArguments(askTool, {
				type: "toolCall",
				id: "ask-ok",
				name: "gemini_ask",
				arguments: { task: "prompt", prompt: "hello" },
			}),
		).toMatchObject({ task: "prompt", prompt: "hello" });

		expect(() =>
			validateToolArguments(askTool, {
				type: "toolCall",
				id: "ask-bad",
				name: "gemini_ask",
				arguments: { task: "unknown" },
			}),
		).toThrow(/Validation failed/u);

		const researchTool = findTool("gemini_research");
		expect(
			validateToolArguments(researchTool, {
				type: "toolCall",
				id: "research-ok",
				name: "gemini_research",
				arguments: { query: "test", hydrationMode: "fetch" },
			}),
		).toMatchObject({ query: "test", hydrationMode: "fetch" });

		const analyzeTool = findTool("gemini_analyze");
		expect(
			validateToolArguments(analyzeTool, {
				type: "toolCall",
				id: "analyze-ok",
				name: "gemini_analyze",
				arguments: { kind: "image", mode: "ocr" },
			}),
		).toMatchObject({ kind: "image", mode: "ocr" });

		const resultsTool = findTool("gemini_results");
		expect(
			validateToolArguments(resultsTool, {
				type: "toolCall",
				id: "results-ok",
				name: "gemini_results",
				arguments: { action: "get", responseId: "r1", view: "overview" },
			}),
		).toMatchObject({ action: "get", responseId: "r1", view: "overview" });

		expect(
			validateToolArguments(resultsTool, {
				type: "toolCall",
				id: "results-recall-ok",
				name: "gemini_results",
				arguments: { action: "recall", query: "python", tool: ["gemini_search"] },
			}),
		).toMatchObject({ action: "recall", query: "python", tool: ["gemini_search"] });

		// A single tool name, as the old "string|string[]" schema allowed,
		// is still accepted: validation wraps it in an array.
		expect(
			validateToolArguments(resultsTool, {
				type: "toolCall",
				id: "results-recall-single",
				name: "gemini_results",
				arguments: { action: "recall", query: "python", tool: "gemini_search" },
			}),
		).toMatchObject({ action: "recall", query: "python", tool: ["gemini_search"] });
	});

	it("validates structured gemini_ask task payloads through pi-ai", () => {
		const askTool = findTool("gemini_ask");

		expect(
			validateToolArguments(askTool, {
				type: "toolCall",
				id: "ask-extract",
				name: "gemini_ask",
				arguments: {
					task: "extract",
					content: "Alice is 30.",
					schema: {
						type: "object",
						properties: { name: { type: "string" } },
						required: ["name"],
					},
				},
			}),
		).toMatchObject({ task: "extract", schema: { type: "object" } });

		expect(
			validateToolArguments(askTool, {
				type: "toolCall",
				id: "ask-translate",
				name: "gemini_ask",
				arguments: {
					task: "translate",
					targetLanguage: "Czech",
					batch: [{ id: "1", text: "Hello" }],
					glossary: [{ source: "Pi", target: "Pi" }],
					preserve: ["Pi"],
				},
			}),
		).toMatchObject({ task: "translate", targetLanguage: "Czech" });

		expect(
			validateToolArguments(askTool, {
				type: "toolCall",
				id: "ask-review",
				name: "gemini_ask",
				arguments: {
					task: "code_review",
					code: "const x = 1;",
					focus: ["correctness", "security"],
					severityThreshold: "important",
					maxFindings: 5,
				},
			}),
		).toMatchObject({ task: "code_review", severityThreshold: "important" });

		expect(() =>
			validateToolArguments(askTool, {
				type: "toolCall",
				id: "ask-bad-style",
				name: "gemini_ask",
				arguments: { task: "summarize", content: "text", style: "verbose" },
			}),
		).toThrow(/Validation failed/u);
	});

	// Enum fields use StringEnum here (the routes use literal unions), and
	// content and bypassCache serve several routes with one description.
	const ownAskSchemas = new Set(["bypassCache", "content", "focus", "severityThreshold", "style"]);
	const routeProperties: Record<string, unknown> = {
		...askCodeReviewParamsSchema.properties,
		...askSummarizeParamsSchema.properties,
		...askTranslateParamsSchema.properties,
	};
	const askProperties: Record<string, unknown> = geminiAskSchema.properties;
	const sharedAskProperties = Object.keys(askProperties).filter(
		(key) => key in routeProperties && !ownAskSchemas.has(key),
	);

	it("shares route parameter schemas with gemini_ask", () => {
		expect(sharedAskProperties).toContain("batch");
	});

	it.each(sharedAskProperties)("reuses the route schema for gemini_ask.%s", (key) => {
		expect(askProperties[key]).toEqual(routeProperties[key]);
	});

	const invalidAskArguments: ToolCall["arguments"][] = [
		{ task: "prompt", prompt: "" },
		{ task: "translate", text: "x", targetLanguage: "cs", preserve: [""] },
		{ task: "translate", targetLanguage: "cs", batch: [] },
		{
			task: "translate",
			targetLanguage: "cs",
			batch: Array.from({ length: 21 }, (_, index) => ({ text: `item ${index}` })),
		},
		{ task: "translate", text: "x", targetLanguage: "cs", glossary: [{ source: "", target: "" }] },
		{ task: "summarize", content: "x", sentenceCount: 21 },
		{ task: "code_review", code: "x", maxFindings: 0 },
	];

	it.each(invalidAskArguments)(
		"rejects gemini_ask arguments outside the route constraints: %j",
		(args) => {
			expect(() =>
				validateToolArguments(findTool("gemini_ask"), {
					type: "toolCall",
					id: "ask-invalid",
					name: "gemini_ask",
					arguments: args,
				}),
			).toThrow(/Validation failed/u);
		},
	);
});
