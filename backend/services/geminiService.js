let geminiClient = null;

const getClient = () => {
  if (geminiClient) return geminiClient;

  const { GoogleGenAI } = require('@google/genai');
  const apiKey = process.env.GEMINI_API_KEY;

  geminiClient = new GoogleGenAI({ apiKey });
  return geminiClient;
};

const createConfigurationError = (code, message) =>
  Object.assign(new Error(message), { code });

const generateGeminiResponse = async (prompt) => {
  if (typeof prompt !== 'string' || !prompt.trim()) {
    throw createConfigurationError(
      'GEMINI_PROMPT_REQUIRED',
      'Gemini prompt is required'
    );
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !apiKey.trim()) {
    throw createConfigurationError(
      'GEMINI_API_KEY_MISSING',
      'Gemini API key is not configured'
    );
  }

  const model = process.env.GEMINI_MODEL;
  if (!model || !model.trim()) {
    throw createConfigurationError(
      'GEMINI_MODEL_MISSING',
      'Gemini model is not configured'
    );
  }

  try {
    const client = getClient();
    const response = await client.models.generateContent({
      model: model.trim(),
      contents: prompt,
    });

    const text = typeof response.text === 'string'
      ? response.text.trim()
      : '';

    if (!text) {
      throw createConfigurationError(
        'GEMINI_EMPTY_RESPONSE',
        'Gemini returned no text'
      );
    }

    return text;
  } catch (error) {
    if (error && error.code && String(error.code).startsWith('GEMINI_')) {
      throw error;
    }

    throw createConfigurationError(
      'GEMINI_REQUEST_FAILED',
      'Gemini request could not be completed'
    );
  }
};

module.exports = {
  generateGeminiResponse,
};
