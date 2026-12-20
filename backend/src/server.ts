import { createClaudeProvider } from './ai/claude.ts';
import { createOfflineProvider } from './ai/offline.ts';
import { createOpenAiProvider } from './ai/openai.ts';
import type { AiProvider } from './ai/types.ts';
import { loadConfig, type Config } from './config.ts';
import { openDatabase } from './data/database.ts';
import { createApp } from './http/app.ts';

/** Uses whichever API key is set. OpenAI wins if both are. */
function createAiProvider(c: Config): AiProvider {
  if (c.openaiApiKey) return createOpenAiProvider({ apiKey: c.openaiApiKey, model: c.openaiModel });
  if (c.anthropicApiKey) return createClaudeProvider({ apiKey: c.anthropicApiKey, model: c.anthropicModel });
  return createOfflineProvider();
}

const config = loadConfig();
const db = openDatabase(config.databasePath);
const ai = createAiProvider(config);

const { app, service } = createApp(db, ai, config);
const recovered = service.recoverInterrupted();
if (recovered) console.log(`[startup] sent ${recovered} interrupted request(s) to human review`);

const server = app.listen(config.port, () => {
  console.log(`[startup] API on port ${config.port}, AI mode: ${ai.mode}`);
});

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    server.close(() => {
      db.close();
      process.exit(0);
    });
  });
}
