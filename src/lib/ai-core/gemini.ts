export const JOKER_MODEL = "google/gemini-3.8-flash";

export type AiChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

type GeminiRequest = {
  apiKey: string;
  messages: AiChatMessage[];
  signal: AbortSignal;
  json?: boolean;
  temperature?: number;
};

type ChatCompletion = {
  choices?: Array<{
    message?: {
      content?: string | Array<{ type?: string; text?: string }>;
    };
  }>;
};

/** Small fetch-based provider adapter; safe for the Worker runtime and easy to replace. */
export async function requestGemini({
  apiKey,
  messages,
  signal,
  json = false,
  temperature = 0.75,
}: GeminiRequest): Promise<string> {
  const response = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
    method: "POST",
    signal,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: JOKER_MODEL,
      temperature,
      messages,
      ...(json ? { response_format: { type: "json_object" } } : {}),
    }),
  });

  if (!response.ok) {
    const providerBody = await response.text();
    console.error(`Lovable AI gateway request failed [${response.status}]: ${providerBody.slice(0, 500)}`);
    if (response.status === 429) {
      throw new Error("AI Friend is busy right now. Try again in a moment.");
    }
    if (response.status === 402) {
      throw new Error("AI Friend is temporarily unavailable because the AI service has no credit.");
    }
    throw new Error(`AI Friend could not respond right now (${response.status}). Please try again.`);
  }

  const result = (await response.json()) as ChatCompletion;
  const content = result.choices?.[0]?.message?.content;
  const answer = Array.isArray(content)
    ? content.map((part) => (part.type === "text" ? part.text ?? "" : "")).join("")
    : content ?? "";
  if (!answer.trim()) throw new Error("AI Friend returned an empty reply. Please try again.");
  return answer;
}
