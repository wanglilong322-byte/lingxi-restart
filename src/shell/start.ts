import { createShellServer } from "./server.ts";
import { loadLlmConfig } from "../harness/llm-config.ts";

const port = Number(process.env.PORT || 18765);
const server = await createShellServer({
  host: "127.0.0.1",
  port,
  enableAiCursorOverlay: process.env.LINGXI_AI_CURSOR === "1",
});
const llm = loadLlmConfig();

console.log(
  JSON.stringify({
    ok: true,
    url: server.url,
    activeTools: server.activeTools,
    llmConfigured: Boolean(llm.config),
    model: llm.config?.model ?? "offline-stub",
  }),
);

const shutdown = async () => {
  await server.close();
  process.exit(0);
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
