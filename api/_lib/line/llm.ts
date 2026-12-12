// Thin client for the model that writes replies. Kept dumb on purpose: it
// returns text (or null), and every fact the reply is allowed to state is
// enforced by the caller, never by the model.

// The Go subscription is served from /zen/go, not /zen: the plain /zen route
// bills against a prepaid balance and answers 402 once it is empty, which is
// how the bot ended up sending "let me check" to every customer.
const ZEN_URL = 'https://opencode.ai/zen/go/v1/chat/completions';
const MODEL = process.env.LINE_LLM_MODEL || 'deepseek-v4.1-flash';
const TIMEOUT_MS = 12_000;

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export async function complete(
  messages: ChatMessage[],
  opts: { temperature?: number; maxTokens?: number; session?: string } = {},
): Promise<string | null> {
  const key = process.env.OPENCODE_API_KEY;
  if (!key) {
    console.error('[line] OPENCODE_API_KEY missing');
    return null;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(ZEN_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${key}`,
        // The Go gateway refuses requests it cannot route to a session.
        'x-opencode-session': opts.session || 'gingerbros-line-bot',
      },
      body: JSON.stringify({
        model: MODEL,
        messages,
        temperature: opts.temperature ?? 0.3,
        max_tokens: opts.maxTokens ?? 900,
        response_format: { type: 'json_object' },
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      console.error('[line] llm http', res.status, (await res.text()).slice(0, 300));
      return null;
    }

    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string }; finish_reason?: string }>;
    };
    const content = json.choices?.[0]?.message?.content ?? null;
    // This model spends the same budget on its private reasoning, so a tight
    // max_tokens can end the answer before the JSON starts. Retry once bigger
    // rather than sending "let me check" to a customer.
    if (!content && json.choices?.[0]?.finish_reason === 'length') {
      return complete(messages, { ...opts, maxTokens: (opts.maxTokens ?? 900) * 2 });
    }
    return content;
  } catch (err) {
    console.error('[line] llm failed', err);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Models sometimes wrap JSON in prose or fences. Dig the object out. */
export function parseJsonObject<T>(raw: string | null): T | null {
  if (!raw) return null;
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
  const text = (fenced ? fenced[1] : raw).trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1)) as T;
  } catch {
    return null;
  }
}
