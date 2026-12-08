/** @file JSON Schema compatibility invariants for registered Gemini tools. */
import { validateToolArguments } from "@earendil-works/pi-ai";
import { describe, expect, it } from "vitest";

import { geminiAcpTools } from "../register.ts";

interface SchemaNode {
	type?: unknown;
	enum?: unknown;
	properties?: Record<string, SchemaNode>;
	items?: SchemaNode;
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
	it("declares type string on every enum property across all registered tools", () => {
		const issues: string[] = [];
		for (const tool of geminiAcpTools) {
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
	});
});
