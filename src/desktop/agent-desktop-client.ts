import { execFile } from "node:child_process";
import type {
  DesktopEnvelope,
  DesktopEnvelopeError,
  DesktopRunOptions,
  DesktopRunner,
} from "./contract.ts";

export type {
  DesktopEnvelope,
  DesktopEnvelopeError,
  DesktopRunOptions,
  DesktopRunner,
};

export const DEFAULT_AGENT_DESKTOP_PATH =
  "F:\\新灵犀-新起跑\\vendor\\agent-desktop\\agent-desktop.exe";

const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_BUFFER_BYTES = 10 * 1024 * 1024;

function parseEnvelope(
  command: string,
  rawStdout: string,
  rawStderr: string,
  exitCode: number | null,
  execError: Error | null,
): DesktopEnvelope {
  const trimmed = rawStdout.trim();
  if (trimmed.length > 0) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object" && "ok" in parsed) {
        const env = parsed as Record<string, unknown>;
        return {
          ...(typeof env.version === "string" ? { version: env.version } : {}),
          ok: Boolean(env.ok),
          command: typeof env.command === "string" ? env.command : command,
          ...(env.data !== undefined ? { data: env.data } : {}),
          ...(env.error && typeof env.error === "object"
            ? { error: env.error as DesktopEnvelopeError }
            : {}),
          rawStdout,
          rawStderr,
          exitCode,
        };
      }
    } catch {
      // Fall through to CLIENT_PARSE_ERROR
    }
  }

  const detailMessage = execError
    ? `Failed to parse agent-desktop JSON output: ${execError.message}`
    : "Failed to parse agent-desktop JSON output: stdout was not a valid JSON envelope";

  return {
    ok: false,
    command,
    error: {
      code: "CLIENT_PARSE_ERROR",
      message: detailMessage,
    },
    rawStdout,
    rawStderr,
    exitCode,
  };
}

export class AgentDesktopClient implements DesktopRunner {
  readonly handId = "agent-desktop";
  readonly capabilities = ["uia", "headless-ref", "snapshot"] as const;
  readonly executablePath: string;

  constructor(executablePath: string = DEFAULT_AGENT_DESKTOP_PATH) {
    this.executablePath = executablePath;
  }

  run(
    command: string,
    args: string[] = [],
    opts: DesktopRunOptions = {},
  ): Promise<DesktopEnvelope> {
    const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const cliArgs = [command, ...args];

    return new Promise<DesktopEnvelope>((resolve) => {
      const child = execFile(
        this.executablePath,
        cliArgs,
        {
          windowsHide: true,
          timeout: timeoutMs,
          maxBuffer: MAX_BUFFER_BYTES,
          encoding: "utf8",
          ...(opts.cwd ? { cwd: opts.cwd } : {}),
          ...(opts.env ? { env: opts.env } : {}),
          ...(opts.signal ? { signal: opts.signal } : {}),
        },
        (error, stdout, stderr) => {
          const rawStdout = typeof stdout === "string" ? stdout : String(stdout ?? "");
          const rawStderr = typeof stderr === "string" ? stderr : String(stderr ?? "");
          let exitCode: number | null = 0;
          if (error) {
            const code = (error as { code?: unknown }).code;
            exitCode = typeof code === "number" ? code : null;
          }
          resolve(parseEnvelope(command, rawStdout, rawStderr, exitCode, error ?? null));
        },
      );

      if (opts.stdin !== undefined && child.stdin) {
        child.stdin.write(opts.stdin);
        child.stdin.end();
      }
    });
  }
}
