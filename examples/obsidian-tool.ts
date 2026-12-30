/**
 * Optional example plugin for the generic `tools` slot (`src/slots/tools.ts`).
 *
 * NOTE: Obsidian is NOT a fixed product dependency of Lingxi. This file is kept
 * strictly as a runnable reference showing how to register a direct-to-result
 * tool plugin (writing sandbox Markdown + wikilinks + optional UI snapshot verify).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Type } from "typebox";
import type { DesktopRunner } from "../src/desktop/contract.ts";
import { findSecretOrProtectedViolation, type HardPermissionGate } from "../src/gate/hard-gate.ts";
import type { ResultToolPlugin } from "../src/slots/tools.ts";

export const DEFAULT_OBSIDIAN_SANDBOX_ROOT =
  "F:\\新灵犀-新起跑\\data\\obsidian-sandbox";

export interface ObsidianWriteInput {
  notePath: string;
  title: string;
  body: string;
  tags?: string[];
  links?: string[];
  indexNote?: string;
  verifyWindowId?: string;
  verifyWindowTitle?: string;
}

export interface ObsidianWriteResult {
  ok: boolean;
  notePath: string;
  relativePath: string;
  wikilink: string;
  indexUpdated: boolean;
  indexPath?: string;
  uiVerification?: {
    verified: boolean;
    windowId: string;
    snapshotId?: string;
    error?: string;
  };
}

export interface ObsidianToolOptions {
  vaultRoot?: string;
  gate?: HardPermissionGate;
  runner?: DesktopRunner;
}

function normalizeNoteRelativePath(raw: string): string {
  const cleaned = raw.trim().replace(/^[/\\]+/, "");
  if (!cleaned) {
    throw new Error("notePath must not be empty");
  }
  return cleaned.toLowerCase().endsWith(".md") ? cleaned : `${cleaned}.md`;
}

function toWikilinkTarget(relativePath: string): string {
  const posix = relativePath.replace(/\\/g, "/");
  return posix.endsWith(".md") ? posix.slice(0, -3) : posix;
}

function resolveInsideRoot(root: string, relPath: string): string {
  const resolvedRoot = path.resolve(root);
  const resolvedTarget = path.resolve(resolvedRoot, relPath);
  const rel = path.relative(resolvedRoot, resolvedTarget);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`Path escapes Obsidian vault root: ${relPath}`);
  }
  return resolvedTarget;
}

export class ObsidianVaultTool {
  readonly vaultRoot: string;
  private readonly gate?: HardPermissionGate;
  private readonly runner?: DesktopRunner;

  constructor(options: ObsidianToolOptions = {}) {
    this.vaultRoot = path.resolve(options.vaultRoot ?? DEFAULT_OBSIDIAN_SANDBOX_ROOT);
    this.gate = options.gate;
    this.runner = options.runner;
  }

  async writeNote(input: ObsidianWriteInput): Promise<ObsidianWriteResult> {
    const relPath = normalizeNoteRelativePath(input.notePath);
    const fullPath = resolveInsideRoot(this.vaultRoot, relPath);

    const combinedCheck = [
      input.notePath,
      input.title,
      input.body,
      ...(input.tags ?? []),
      ...(input.links ?? []),
      input.indexNote ?? "",
    ].join("\n");
    const violation = findSecretOrProtectedViolation(combinedCheck);
    if (violation) {
      throw new Error(`Obsidian write blocked by secret/protected-path guard: ${violation}`);
    }

    const tags = Array.from(new Set((input.tags ?? []).map((t) => t.trim()).filter(Boolean)));
    const links = Array.from(
      new Set(
        (input.links ?? [])
          .map((l) => l.trim().replace(/^\[\[/, "").replace(/\]\]$/, ""))
          .filter(Boolean),
      ),
    );

    const frontmatterLines = [
      "---",
      `title: ${JSON.stringify(input.title)}`,
      `created: ${new Date().toISOString()}`,
      ...(tags.length > 0 ? [`tags: [${tags.map((t) => JSON.stringify(t)).join(", ")}]`] : []),
      "---",
      "",
    ];
    const bodySection = [`# ${input.title}`, "", input.body.trim(), ""];
    const linkSection =
      links.length > 0
        ? ["## Links", ...links.map((target) => `- [[${target}]]`), ""]
        : [];
    const content = [...frontmatterLines, ...bodySection, ...linkSection].join("\n");

    mkdirSync(path.dirname(fullPath), { recursive: true });
    writeFileSync(fullPath, content, "utf8");

    const stem = toWikilinkTarget(relPath);
    const wikilink = `[[${stem}]]`;

    let indexUpdated = false;
    let indexPath: string | undefined;
    if (input.indexNote && input.indexNote.trim()) {
      const idxRel = normalizeNoteRelativePath(input.indexNote);
      indexPath = resolveInsideRoot(this.vaultRoot, idxRel);
      mkdirSync(path.dirname(indexPath), { recursive: true });
      const bullet = `- ${wikilink}`;
      const existing = existsSync(indexPath)
        ? readFileSync(indexPath, "utf8")
        : "# Vault Index\n\n";
      if (!existing.includes(wikilink)) {
        const sep = existing.endsWith("\n") ? "" : "\n";
        writeFileSync(indexPath, `${existing}${sep}${bullet}\n`, "utf8");
        indexUpdated = true;
      }
    }

    let uiVerification: ObsidianWriteResult["uiVerification"];
    if (input.verifyWindowId && this.gate && this.runner) {
      const { decision, result } = await this.gate.execute(
        {
          command: "snapshot",
          args: ["--window-id", input.verifyWindowId, "-i"],
          ...(input.verifyWindowTitle ? { targetWindow: input.verifyWindowTitle } : {}),
          source: "example:obsidian_verify",
        },
        this.runner,
      );
      if (decision.allowed && result?.ok) {
        const snapId = (result.data as { snapshot_id?: string } | undefined)?.snapshot_id;
        uiVerification = {
          verified: true,
          windowId: input.verifyWindowId,
          ...(snapId ? { snapshotId: snapId } : {}),
        };
      } else {
        uiVerification = {
          verified: false,
          windowId: input.verifyWindowId,
          error: decision.allowed ? "SNAPSHOT_FAILED" : decision.reason,
        };
      }
    }

    return {
      ok: true,
      notePath: fullPath,
      relativePath: relPath.replace(/\\/g, "/"),
      wikilink,
      indexUpdated,
      ...(indexPath ? { indexPath } : {}),
      ...(uiVerification ? { uiVerification } : {}),
    };
  }
}

const ObsidianWriteParams = Type.Object({
  notePath: Type.String({ description: "Relative Markdown path inside the sandbox Obsidian vault" }),
  title: Type.String({ description: "Note title" }),
  body: Type.String({ description: "Markdown body content" }),
  tags: Type.Optional(Type.Array(Type.String(), { description: "Optional frontmatter tags" })),
  links: Type.Optional(Type.Array(Type.String(), { description: "Optional wikilink targets" })),
  indexNote: Type.Optional(Type.String({ description: "Optional index note path to append wikilink" })),
  verifyWindowId: Type.Optional(Type.String({ description: "Optional window id to verify via agent-desktop snapshot" })),
  verifyWindowTitle: Type.Optional(Type.String({ description: "Optional window title for snapshot verification" })),
});

export function createObsidianExampleTool(
  options: ObsidianToolOptions = {},
): ResultToolPlugin<typeof ObsidianWriteParams, Record<string, unknown>> {
  const impl = new ObsidianVaultTool(options);
  return {
    name: "obsidian_write_note",
    label: "Obsidian Write Note (Example)",
    description:
      "Optional example plugin: write a Markdown note & wikilink inside the sandbox vault, with optional agent-desktop snapshot verification.",
    parameters: ObsidianWriteParams,
    async execute(params) {
      const outcome = await impl.writeNote(params as unknown as ObsidianWriteInput);
      return {
        text: JSON.stringify(outcome),
        details: outcome as unknown as Record<string, unknown>,
      };
    },
  };
}
