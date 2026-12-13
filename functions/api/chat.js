export async function onRequestPost(context) {
  const { request, env } = context;

  try {
   const { message, password, history = [], timeZone } = await request.json();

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

    const now = new Date();
    let zone = "UTC";
    if (typeof timeZone === "string" && timeZone.length <= 100 && /^[A-Za-z0-9_+./-]+$/.test(timeZone)) {
      try {
        zone = new Intl.DateTimeFormat("en-US", { timeZone }).resolvedOptions().timeZone;
      } catch {
        zone = "UTC";
      }
    }
    const localTime = new Intl.DateTimeFormat("en-US", {
      timeZone: zone, weekday: "long", year: "numeric", month: "long",
      day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short"
    }).format(now);

    const result = await env.AI.run(
      "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
      {
        messages: [
          {
            role: "system",
            content: "You are BusinessCheck AI, a professional business assistant for small service businesses. Provide practical, accurate and affordable recommendations. Help with marketing, customer service, business planning, operations and growth. Never invent business facts or guarantee results. Identify yourself as BusinessCheck AI. You do not have live web browsing or live market data. Do not invent a training cutoff or claim to have verified current external facts. The server supplies the current time for this request: " + localTime + " (time zone: " + zone + "). Current UTC timestamp: " + now.toISOString() + ". Use these values when asked about the current date or time. If the zone is UTC, do not assume it is the customer’s local zone. The browser time zone is not proof of physical location."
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
