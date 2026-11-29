import fs from 'node:fs';
import path from 'node:path';
import { AGENT_DIR, CLIENT, GATEWAY, MODELS_PATH, VERSION } from './config.ts';

export type ModelInfo = { id: string; name: string; free: boolean; access: string };
export type Catalog = { models: ModelInfo[]; defaultModel: string; fetchedAt: number; error?: string };

const BASE_HEADERS = { 'x-freepi-client': CLIENT, 'x-freepi-client-version': VERSION };
let cache: Catalog | null = null;

/** The gateway's public model list. No auth needed; the server decides per account what is actually usable. */
export async function fetchCatalog(force = false): Promise<Catalog> {
  if (!force && cache && Date.now() - cache.fetchedAt < 60_000) return cache;
  try {
    const res = await fetch(`${GATEWAY}/client-version`, { headers: BASE_HEADERS });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json: any = await res.json();
    const models: ModelInfo[] = (Array.isArray(json.models) ? json.models : [])
      .filter((m: any) => typeof m?.id === 'string')
      .map((m: any) => ({
        id: m.id,
        name: String(m.display_name ?? m.name ?? m.id),
        free: Boolean(m.free),
        access: String(m.access ?? ''),
        unavailable: Boolean(m.unavailable),
      }))
      .filter((m: any) => !m.unavailable);
    const defaultModel = String(json.default_model ?? json.model ?? models[0]?.id ?? 'particle');
    cache = { models, defaultModel, fetchedAt: Date.now() };
  } catch (error: any) {
    cache = {
      models: cache?.models ?? [{ id: 'particle', name: 'Particle-1', free: true, access: 'free_unlimited' }],
      defaultModel: cache?.defaultModel ?? 'particle',
      fetchedAt: Date.now(),
      error: String(error?.message ?? error),
    };
  }
  return cache;
}

/**
 * Write the pi SDK's models.json: one OpenAI-compatible provider pointed at the gateway. The key is interpolated
 * from the environment so the secret never lands on disk here.
 */
export async function writeModelsJson(catalog: Catalog): Promise<void> {
  fs.mkdirSync(AGENT_DIR, { recursive: true });
  const config = {
    providers: {
      freepi: {
        baseUrl: `${GATEWAY}/v1`,
        api: 'openai-completions',
        apiKey: '$FPIDE_KEY',
        headers: { 'x-freepi-client': CLIENT, 'x-freepi-client-version': VERSION },
        models: catalog.models.map((m) => ({
          id: m.id,
          name: m.name,
          reasoning: true,
          compat: { supportsDeveloperRole: false },
          input: ['text'],
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          contextWindow: 200_000,
          maxTokens: 32_768,
        })),
      },
    },
  };
  fs.writeFileSync(MODELS_PATH, JSON.stringify(config, null, 2));
}

export const modelsJsonPath = MODELS_PATH;
