export type LlmTarget = 'openai' | 'azure-deployment' | 'openai-compatible';

/**
 * Decides how /extract reaches the model from AZURE_OPENAI_ENDPOINT.
 * - unset: OpenAI platform.
 * - base ending in /v1 or a full /chat/completions URL: OpenAI-compatible gateway (base URL + api-key).
 * - anything else (native *.openai.azure.com or an APIM front for it): Azure deployment routing,
 *   {endpoint}/openai/deployments/{deployment}/chat/completions?api-version=...
 */
export function llmTarget(endpoint: string | undefined): LlmTarget {
  if (!endpoint?.trim()) return 'openai';
  const path = new URL(endpoint.trim()).pathname.replace(/\/+$/, '');
  return /\/v1$|\/chat\/completions$/i.test(path) ? 'openai-compatible' : 'azure-deployment';
}
