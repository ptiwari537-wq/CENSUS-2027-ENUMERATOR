const MAX_CHARS = 15000;
const IDS = new Set(Array.from({length: 40}, (_, i) => i + 1));

function reply(data, status, origin, env) {
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Vary": "Origin"
  };
  const allowed = (env.APP_ORIGIN || "").trim();
  if (allowed && origin === allowed) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return new Response(JSON.stringify(data), {status, headers});
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const allowed = (env.APP_ORIGIN || "").trim();
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      if (!allowed || origin !== allowed) return new Response(null, {status: 403});
      return new Response(null, {status: 204, headers: {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Methods": "POST, OPTIONS, GET",
        "Access-Control-Allow-Headers": "Content-Type",
        "Access-Control-Max-Age": "86400",
        "Vary": "Origin"
      }});
    }

    if (allowed && origin && origin !== allowed) {
      return reply({error: "इस वेबसाइट को अनुमति नहीं है।"}, 403, origin, env);
    }

    if (request.method === "GET" && url.pathname === "/health") {
      return reply({ok: true, service: "census-voice-mapper", storesTranscript: false}, 200, origin, env);
    }

    if (request.method !== "POST" || url.pathname !== "/api/map") {
      return reply({error: "Endpoint नहीं मिला।"}, 404, origin, env);
    }

    if (!env.GEMINI_API_KEY) {
      return reply({error: "Backend में GEMINI_API_KEY Secret सेट नहीं है।"}, 503, origin, env);
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return reply({error: "Request JSON सही नहीं है।"}, 400, origin, env);
    }

    const transcript = typeof body.transcript === "string" ? body.transcript.trim() : "";
    if (!transcript) return reply({error: "Transcript खाली है।"}, 400, origin, env);
    if (transcript.length > MAX_CHARS) return reply({error: "Transcript 15000 अक्षरों से लंबा है।"}, 413, origin, env);

    const instructions = [
      "आप Census 2027 के लिए transcript से केवल स्पष्ट रूप से कही गई जानकारी पहचानने वाले सहायक हैं।",
      "अनुमान न लगाएँ। उल्लेख न हो तो उत्तर खाली रखें। अस्पष्ट या विरोधाभासी जानकारी पर needsReview true करें।",
      "हर उत्तर के साथ transcript का छोटा evidence दें। यह केवल सुझाव है, आधिकारिक entry नहीं।",
      "आधार, मोबाइल, पासपोर्ट, वोटर ID या ड्राइविंग लाइसेंस का पूरा नंबर आउटपुट में कभी न लिखें।",
      "प्रश्न 1 से 40: 1 नाम, 2 मुखिया से संबंध, 3 लिंग, 4 जन्म तिथि और आयु, 5 वैवाहिक स्थिति, 6 विवाह के समय आयु, 7 पति/पत्नी का नाम, 8 राष्ट्रीयता, 9 धर्म, 10 जाति/SC/ST, 11 पिता का विवरण, 12 माता का विवरण, 13 दिव्यांगता, 14 मातृभाषा और अन्य भाषाएँ, 15 साक्षरता एवं डिजिटल साक्षरता, 16 शिक्षा संस्थान, 17 उच्चतम शिक्षा/विषय, 18 पिछले वर्ष काम, 19 आर्थिक कार्यकलाप श्रेणी, 20 व्यवसाय, 21 उद्योग/व्यापार/सेवा, 22 कर्मी वर्ग, 23 गैर-आर्थिक कार्यकलाप, 24 काम की खोज/उपलब्धता, 25 कार्यस्थल यात्रा, 26 जन्म स्थान, 27 पूर्व निवास, 28 स्थान परिवर्तन का कारण, 29 यहाँ निवास अवधि, 30 स्थायी पता, 31 जीवित बच्चों की संख्या, 32 कभी जीवित पैदा हुए बच्चों की संख्या, 33 पिछले वर्ष जीवित जन्म, 34 कोविड टीकाकरण, 35 बैंक खातों की संख्या, 36 मोबाइल उपलब्धता, 37 आधार उपलब्धता, 38 वोटर ID उपलब्धता, 39 भारतीय पासपोर्ट उपलब्धता, 40 ड्राइविंग लाइसेंस उपलब्धता।"
    ].join("\n");

    const schema = {
      type: "OBJECT",
      properties: {
        answers: {
          type: "ARRAY",
          items: {
            type: "OBJECT",
            properties: {
              questionId: {type: "INTEGER"},
              suggestedAnswer: {type: "STRING"},
              confidence: {type: "STRING", enum: ["high", "medium", "low"]},
              evidence: {type: "STRING"},
              needsReview: {type: "BOOLEAN"},
              reason: {type: "STRING"}
            },
            required: ["questionId", "suggestedAnswer", "confidence", "evidence", "needsReview", "reason"]
          }
        },
        generalWarnings: {type: "ARRAY", items: {type: "STRING"}}
      },
      required: ["answers", "generalWarnings"]
    };

    try {
      const model = env.GEMINI_MODEL || "gemini-3.5-flash-lite";
      const api = "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent";
      const response = await fetch(api, {
        method: "POST",
        headers: {"Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY},
        body: JSON.stringify({
          systemInstruction: {parts: [{text: instructions}]},
          contents: [{role: "user", parts: [{text: "इस transcript को प्रश्नों से मिलाएँ।\n\n" + transcript}]}],
          generationConfig: {temperature: 0.1, responseMimeType: "application/json", responseSchema: schema, maxOutputTokens: 8192}
        })
      });

      const result = await response.json();
      if (!response.ok) {
        const providerMessage = result && result.error && typeof result.error.message === "string"
          ? result.error.message.slice(0, 500)
          : "Gemini ने अनुरोध स्वीकार नहीं किया।";
        console.error("Gemini API error", response.status, providerMessage);
        return reply({error: "Gemini API से उत्तर नहीं मिला।", providerStatus: response.status, providerMessage}, 502, origin, env);
      }

      const output = result.candidates && result.candidates[0] && result.candidates[0].content && result.candidates[0].content.parts
        ? result.candidates[0].content.parts.map(part => part.text || "").join("")
        : "";
      if (!output) return reply({error: "Gemini ने खाली उत्तर दिया।"}, 502, origin, env);

      const parsed = JSON.parse(output);
      const used = new Set();
      const answers = (Array.isArray(parsed.answers) ? parsed.answers : [])
        .filter(item => item && Number.isInteger(item.questionId) && IDS.has(item.questionId))
        .filter(item => {
          if (used.has(item.questionId)) return false;
          used.add(item.questionId);
          return true;
        })
        .map(item => ({
          questionId: item.questionId,
          suggestedAnswer: String(item.suggestedAnswer || ""),
          confidence: ["high", "medium", "low"].includes(item.confidence) ? item.confidence : "low",
          evidence: String(item.evidence || "").slice(0, 300),
          needsReview: Boolean(item.needsReview) || !String(item.suggestedAnswer || "").trim(),
          reason: String(item.reason || "")
        }));

      return reply({
        answers,
        generalWarnings: Array.isArray(parsed.generalWarnings) ? parsed.generalWarnings.map(String).slice(0, 10) : [],
        reviewRequired: true,
        savedByBackend: false
      }, 200, origin, env);
    } catch {
      return reply({error: "Backend में त्रुटि हुई। कृपया दोबारा प्रयास करें।"}, 500, origin, env);
    }
  }
};
