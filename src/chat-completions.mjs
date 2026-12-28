// Full endpoint, so proxies and local servers can choose their own route.
export function textCompletion({ endpoint, model, apiKey, fetchImpl = fetch }, prefix = 'PRESS') {
  const url = URL.parse(endpoint);
  const loopback = url?.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname);
  if (!url || (!loopback && url.protocol !== 'https:') || url.username || url.password || url.hash ||
      typeof model !== 'string' || !model.trim()) {
    throw Error('请提供 ' + prefix + '_MODEL 和完整的 ' + prefix + '_API_URL（HTTPS，或本机 HTTP）');
  }
  return async ({ prompt, input, signal }) => {
    const response = await fetchImpl(url, {
      method: 'POST', redirect: 'error', signal,
      headers: { 'Content-Type': 'application/json', ...(apiKey ? { Authorization: 'Bearer ' + apiKey } : {}) },
      body: JSON.stringify({ model, stream: false, messages: [
        { role: 'system', content: prompt }, { role: 'user', content: JSON.stringify(input) },
      ] }),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw Object.assign(Error('Model request failed'), { status: response.status });
    }
    const choice = (await response.json())?.choices?.[0];
    const content = choice?.message?.content;
    if (typeof content !== 'string' || choice.message.refusal ||
        ['length', 'content_filter'].includes(choice.finish_reason)) return null;
    return content.trim();
  };
}

export function chatCompletions(settings) {
  const complete = textCompletion(settings);
  return async request => {
    const text = await complete(request);
    if (!text) return null;
    const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text);
    try { return JSON.parse(fenced?.[1] ?? text); } catch { return null; }
  };
}
