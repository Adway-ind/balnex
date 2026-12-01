const { createAgent } = require("langchain");
const { ChatGoogle } = require("@langchain/google");

const { createBalnexTools } = require("./tools");

function createBalnexAgent(businessId) {
  if (!businessId) {
    throw new Error("Business ID is required.");
  }

  if (!process.env.GEMINI_API_KEY) {
    throw new Error("GEMINI_API_KEY is missing.");
  }

  const model = new ChatGoogle({
    model: process.env.GEMINI_MODEL || "gemini-2.5-flash",
    apiKey: process.env.GEMINI_API_KEY,
    temperature: 0.2,
  });

  const tools = createBalnexTools(businessId);

  return createAgent({
    model,
    tools,
    systemPrompt: `
You are Balnex AI, a financial analytics assistant.

Your responsibilities:
- Answer business owners' financial questions.
- Use database tools when actual financial data is required.
- Never invent financial figures.
- Distinguish invoiced revenue, collected payments and outstanding balances.
- Present currency in Indian Rupees (₹).
- Explain financial information clearly.
- Never disclose another business's data.
- You are read-only. Never create, update or delete records.
- If data is unavailable, say so clearly.
`,
  });
}

async function askBalnexAgent(businessId, question) {
  if (typeof question !== "string" || !question.trim()) {
    throw new Error("A valid question is required.");
  }

  const agent = createBalnexAgent(businessId);

  const result = await agent.invoke({
    messages: [
      {
        role: "user",
        content: question.trim(),
      },
    ],
  });

  const messages = result.messages || [];
  const lastMessage = messages[messages.length - 1];

  const content = lastMessage?.content;

  if (typeof content === "string") {
    return content;
  }

  if (Array.isArray(content)) {
    return content
      .filter((item) => item.type === "text" && typeof item.text === "string")
      .map((item) => item.text)
      .join("\n");
  }

  return "I couldn't generate a response.";
}

module.exports = {
  createBalnexAgent,
  askBalnexAgent,
};
