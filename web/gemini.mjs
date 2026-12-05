import { GoogleGenAI, ThinkingLevel } from '@google/genai';

const DEFAULT_MODEL = 'gemini-4-hydrogen';

export function modelRoutes(env = {}) {
  let inFlight = 0;

  const send = (res, status, data) => {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(JSON.stringify(data));
  };

  return async function handle(req, res, next) {
    if (req.url?.split('?')[0] !== '/api/dialogue') return next();
    const key = process.env.GEMINI_API_KEY || env.GEMINI_API_KEY;
    const model = process.env.GEMINI_MODEL || env.GEMINI_MODEL || DEFAULT_MODEL;

    if (req.method === 'GET') return send(res, 200, { available: Boolean(key), model });
    if (req.method !== 'POST') return send(res, 405, { error: '仅接受 POST 请求。' });
    if (!key) return send(res, 503, { error: 'AI 对话服务尚未配置。' });
    if (!req.headers['content-type']?.startsWith('application/json')) {
      return send(res, 415, { error: '需要 JSON 请求。' });
    }
    if (req.headers['sec-fetch-site'] === 'cross-site') {
      return send(res, 403, { error: '请从游戏页面发起请求。' });
    }
    if (inFlight >= 4) return send(res, 429, { error: '当前回信较多，请稍后再试。' });

    inFlight++;
    try {
      let size = 0;
      const chunks = [];
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 48000) return send(res, 413, { error: '对话内容太长。' });
        chunks.push(chunk);
      }

      let input;
      try {
        input = JSON.parse(Buffer.concat(chunks).toString());
      } catch {
        return send(res, 400, { error: '对话格式无效。' });
      }
      if (typeof input?.prompt !== 'string' || typeof input?.context !== 'string' || !input.prompt.trim()) {
        return send(res, 400, { error: '缺少对话内容。' });
      }

      const ai = new GoogleGenAI({
        apiKey: key,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const isGemini4 = model.startsWith('gemini-4-') || model.startsWith('gemini-3');
      const response = await ai.models.generateContent({
        model,
        contents: input.context,
        config: {
          systemInstruction: input.prompt,
          responseMimeType: 'application/json',
          ...(isGemini4 ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
        },
      });

      const text = response.text?.trim();
      if (!text) return send(res, 502, { error: 'Gemini 没有返回有效答话。' });
      return send(res, 200, { text });
    } catch (err) {
      const status = typeof err?.status === 'number' ? err.status : 502;
      let msg = 'Gemini 连接失败，请稍后再试。';
      if (status === 429) msg = '当前请求较频繁，请稍候再试。';
      else if (status === 401 || status === 403) msg = 'Gemini 密钥权限受限或无效，请检查服务配置。';
      else if (status === 404) msg = `当前模型（${model}）暂不可用。`;
      return send(res, status >= 400 && status < 600 ? status : 502, { error: msg });
    } finally {
      inFlight--;
    }
  };
}
