export interface ResultToolExecutionOutput<TDetails = Record<string, unknown>> {
  text: string;
  details: TDetails;
}

/**
 * Generic direct-to-result tool plugin contract for the outer `tools` slot.
 * Core Harness never hardcodes any specific app (such as Obsidian).
 */
export interface ResultToolPlugin<TParams = any, TDetails = Record<string, unknown>> {
  readonly name: string;
  readonly label: string;
  readonly description: string;
  readonly parameters: TParams;
  execute(params: Record<string, unknown>): Promise<ResultToolExecutionOutput<TDetails>>;
}

export class ResultToolRegistry {
  private readonly tools = new Map<string, ResultToolPlugin>();

  register(plugin: ResultToolPlugin): this {
    this.tools.set(plugin.name, plugin);
    return this;
  }

  get(name: string): ResultToolPlugin | undefined {
    return this.tools.get(name);
  }

  list(): ResultToolPlugin[] {
    return [...this.tools.values()];
  }

  listNames(): string[] {
    return [...this.tools.keys()];
  }

  toArray(): ResultToolPlugin[] {
    return this.list();
  }
}
