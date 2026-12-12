export async function onRequestPost(context) {
  const { request, env } = context;

  try {
   const { message, password, history = [] } = await request.json();

const safeHistory = Array.isArray(history)
  ? history.filter(item =>
      item &&
      (item.role === "user" || item.role === "assistant") &&
      typeof item.content === "string"
    ).slice(-10).map(item => ({
      role: item.role,
      content: item.content.slice(0, 2000)
    }))
  : [];

    if (!env.TEST_PASSWORD || password !== env.TEST_PASSWORD) {
      return Response.json(
        { error: "Unauthorized access." },
        { status: 401 }
      );
    }

    if (
      typeof message !== "string" ||
      !message.trim() ||
      message.length > 4000
    ) {
      return Response.json(
        { error: "Please enter a valid question." },
        { status: 400 }
      );
    }

    const result = await env.AI.run(
      "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
      {
        messages: [
          {
            role: "system",
            content: "You are BusinessCheck AI, a professional business assistant for small service businesses. Provide practical, accurate and affordable recommendations. Help with marketing, customer service, business planning, operations and growth. Never invent business facts or guarantee results."
          },
          ...safeHistory,
          {
            role: "user",
            content: message
          }
        ],
        max_tokens: 2048
      }
    );

    return Response.json({
      response: result.response
    });

  } catch (error) {
    console.error("BusinessCheck AI error:", error);
    return Response.json(
      { error: "The AI assistant is temporarily unavailable." },
      { status: 500 }
    );
  }
}
