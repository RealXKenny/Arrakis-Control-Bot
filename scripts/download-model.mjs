#!/usr/bin/env node
/**
 * Downloads the chatbot's AI model ahead of the first start: `node scripts/download-model.mjs` after a build. It reads
 * the same settings as the bot and does nothing unless `CHATBOT_AI=true`. The Pterodactyl installer runs it.
 */
import process from "node:process";
import { fetchModel } from "../dist/src/infrastructure/ai/LocalLanguageModel.js";
import { loadChatbotConfig } from "../dist/src/infrastructure/config/chatbot.js";

const config = loadChatbotConfig(process.env);
if (config?.aiWarning) globalThis.console.log(config.aiWarning);
if (!config?.ai) {
  globalThis.console.log("The chatbot's AI model is off (CHATBOT_AI is not true), so nothing was downloaded.");
} else {
  globalThis.console.log(`Downloading the chatbot's AI model (${config.ai.modelUri}). This can take a while.`);
  globalThis.console.log(`The model is ready in ${await fetchModel(config.ai)}.`);
}
