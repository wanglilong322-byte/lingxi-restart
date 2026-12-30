import crypto from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

export type HabitCategory = "interaction" | "workflow" | "style" | "tool";

export interface HabitEntry {
  key: string;
  summary: string;
  category: HabitCategory;
  evidence?: string;
  confirmedAt: string;
  updatedAt: string;
  version: number;
}

export interface HabitProposal {
  id: string;
  key: string;
  summary: string;
  category: HabitCategory;
  evidence?: string;
  createdAt: string;
  status: "pending";
}

export interface HabitMemoryOptions {
  storePath?: string;
  onChange?: (snapshot: { confirmed: HabitEntry[]; pending: HabitProposal[] }) => void;
}

export const DEFAULT_HABIT_STORE_PATH = "F:\\新灵犀-新起跑\\data\\habits.json";

/**
 * Lightweight cross-session habit/preference store complementing Pi's AGENTS.md + compaction.
 * Writes require explicit light confirmation so mistaken habits are never fossilized.
 */
export class HabitMemorySlot {
  readonly storePath: string;
  private readonly onChange?: HabitMemoryOptions["onChange"];
  private readonly pending = new Map<string, HabitProposal>();
  private confirmed: HabitEntry[] = [];

  constructor(options: HabitMemoryOptions = {}) {
    this.storePath = options.storePath ?? DEFAULT_HABIT_STORE_PATH;
    this.onChange = options.onChange;
    this.confirmed = this.loadFromDisk();
  }

  private loadFromDisk(): HabitEntry[] {
    if (!existsSync(this.storePath)) {
      return [];
    }
    try {
      const parsed = JSON.parse(readFileSync(this.storePath, "utf8")) as unknown;
      return Array.isArray(parsed) ? (parsed as HabitEntry[]) : [];
    } catch {
      return [];
    }
  }

  private saveToDisk(): void {
    mkdirSync(path.dirname(this.storePath), { recursive: true });
    writeFileSync(this.storePath, `${JSON.stringify(this.confirmed, null, 2)}\n`, "utf8");
  }

  private notify(): void {
    this.onChange?.({
      confirmed: this.listConfirmed(),
      pending: this.listPending(),
    });
  }

  propose(input: {
    key: string;
    summary: string;
    category: HabitCategory;
    evidence?: string;
  }): HabitProposal {
    const key = input.key.trim();
    const summary = input.summary.trim();
    if (!key || !summary) {
      throw new Error("Habit proposal requires non-empty key and summary");
    }
    const proposal: HabitProposal = {
      id: crypto.randomUUID(),
      key,
      summary,
      category: input.category,
      ...(input.evidence ? { evidence: input.evidence.trim() } : {}),
      createdAt: new Date().toISOString(),
      status: "pending",
    };
    this.pending.set(proposal.id, proposal);
    this.notify();
    return proposal;
  }

  confirmProposal(
    id: string,
    approved: boolean,
  ): { ok: boolean; approved: boolean; habit?: HabitEntry } {
    const proposal = this.pending.get(id);
    if (!proposal) {
      return { ok: false, approved: false };
    }
    this.pending.delete(id);

    if (!approved) {
      this.notify();
      return { ok: true, approved: false };
    }

    const now = new Date().toISOString();
    const existingIndex = this.confirmed.findIndex((h) => h.key === proposal.key);
    let habit: HabitEntry;

    if (existingIndex >= 0) {
      const prev = this.confirmed[existingIndex];
      habit = {
        key: proposal.key,
        summary: proposal.summary,
        category: proposal.category,
        ...(proposal.evidence ? { evidence: proposal.evidence } : {}),
        confirmedAt: prev.confirmedAt,
        updatedAt: now,
        version: prev.version + 1,
      };
      this.confirmed[existingIndex] = habit;
    } else {
      habit = {
        key: proposal.key,
        summary: proposal.summary,
        category: proposal.category,
        ...(proposal.evidence ? { evidence: proposal.evidence } : {}),
        confirmedAt: now,
        updatedAt: now,
        version: 1,
      };
      this.confirmed.push(habit);
    }

    this.saveToDisk();
    this.notify();
    return { ok: true, approved: true, habit };
  }

  remove(key: string): boolean {
    const before = this.confirmed.length;
    this.confirmed = this.confirmed.filter((h) => h.key !== key);
    if (this.confirmed.length !== before) {
      this.saveToDisk();
      this.notify();
      return true;
    }
    return false;
  }

  listConfirmed(): HabitEntry[] {
    return this.confirmed.map((h) => ({ ...h }));
  }

  listPending(): HabitProposal[] {
    return [...this.pending.values()].map((p) => ({ ...p }));
  }

  formatForSystemPrompt(): string {
    if (this.confirmed.length === 0) {
      return "";
    }
    const lines = this.confirmed.map(
      (h) => `- [${h.category}] ${h.key}: ${h.summary}`,
    );
    return `## Confirmed User Habits\n${lines.join("\n")}`;
  }
}
