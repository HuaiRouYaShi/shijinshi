import { localGovernancePlugin } from "./scripts/local-governance.mjs";
import { localArenaPlugin } from './scripts/local-arena.mjs';
import { modelReviewPlugin } from './scripts/model-review-service.mjs';
import { nativeAgentPlugin } from './scripts/native-agent.mjs';
import { nativeAttackPlanPlugin } from './scripts/native-attack-plan.mjs';
import { nativeCampaignPlugin } from './scripts/native-campaign.mjs';
import { agentConnectionPreflightPlugin } from './scripts/agent-connection-preflight.mjs';
import vinext from "vinext";
import { defineConfig, loadEnv } from "vite";

const localBindingConfig = {
  main: "./worker/index.ts",
  compatibility_flags: ["nodejs_compat"],
  d1_databases: [],
  r2_buckets: [],
};

export default defineConfig(async ({ mode }) => {
  // Keep Wrangler and Miniflare state project-local. These are non-secret tool
  // settings; application environment belongs in ignored `.env*` files.
  process.env.WRANGLER_WRITE_LOGS ??= "false";
  process.env.WRANGLER_LOG_PATH ??= ".wrangler/logs";
  process.env.MINIFLARE_REGISTRY_PATH ??= ".wrangler/registry";

  // Wrangler snapshots its log path while the Cloudflare plugin is imported.
  const { cloudflare } = await import("@cloudflare/vite-plugin");

  return {
    plugins: [
      localGovernancePlugin({ env: { ...loadEnv(mode, process.cwd(), 'SHIJINSHI_'), ...process.env } }),
      localArenaPlugin({ env: { ...loadEnv(mode, process.cwd(), 'SHIJINSHI_'), ...process.env } }),
      modelReviewPlugin({ env: { ...loadEnv(mode, process.cwd(), 'SHIJINSHI_'), ...process.env } }),
      nativeAgentPlugin(),
      nativeAttackPlanPlugin({ env: { ...loadEnv(mode, process.cwd(), 'SHIJINSHI_'), ...process.env } }),
      nativeCampaignPlugin({ env: { ...loadEnv(mode, process.cwd(), 'SHIJINSHI_'), ...process.env } }),
      agentConnectionPreflightPlugin(),
      vinext(),
      cloudflare({
        viteEnvironment: { name: "rsc", childEnvironments: ["ssr"] },
        config: localBindingConfig,
      }),
    ],
  };
});
