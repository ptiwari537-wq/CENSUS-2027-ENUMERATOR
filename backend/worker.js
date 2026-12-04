/**
 * Census 2027 Hybrid Voice Mapper — Cloudflare Worker
 * Stores no transcript or household data. GEMINI_API_KEY must be a Worker Secret.
 */
const MAX_TRANSCRIPT_CHARS = 15000;
const ALLOWED_QUESTION_IDS = Array.from({ length: 40 }, (_, i) => i + 1);

function corsHeaders(origin, env) {
  const allowed = (env.APP_ORIGIN || "").trim();
  const headers = {
    "Vary": "Origin",
    "Access-Control-Allow-Methods": "POST, OPTIONS, GET",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400"
  };
  if (allowed && origin === allowed) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}

function json(data, status, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers }
  });
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const cors = corsHeaders(origin, env);
    const allowedOrigin = (env.APP_ORIGIN || "").trim();

    if (request.method === "OPTIONS") {
      if (!allowedOrigin || origin !== allowedOrigin) return new Response(null, { status: 403 });
      return new Response(null, { status: 204, headers: cors });
    }

    if (allowedOrigin && origin && origin !== allowedOrigin) {
      return json({ error: "इस वेबसाइट को अनुमति नहीं है।" }, 403);
    }

    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") {
      return json({ ok: true, service: "census-voice-mapper", storesTranscript: false }, 200, cors);
    }

    if (request.method !== "POST" || url.pathname !== "/api/map") {
      return json({ error: "Endpoint नहीं मिला।" }, 404, cors);
    }
    if (!env.GEMINI_API_KEY) {
      return json({ error: "Backend में Gemini Secret सेट नहीं है।" }, 503, cors);
    }

    let body;
    try { body = await request.json(); }
    catch { return json({ error: "Request JSON सही नहीं है।" }, 400, cors); }

    const transcript = typeof body?.transcript === "string" ? body.transcript.trim() : "";
    if (!transcript) return json({ error: "बोलकर दिया गया transcript खाली है।" }, 400, cors);
    if (transcript.length > MAX_TRANSCRIPT_CHARS) {
      return json({ error: "Transcript बहुत लंबा है। इसे छोटे भागों में भेजें।" }, 413, cors);
    }

    const systemInstruction = `
आप Census 2027 Population Enumeration के लिए केवल सहायक उत्तर-मिलान करते हैं।
नीचे दिए गए 40 प्रश्नों की सूची के अनुसार transcript में स्पष्ट रूप से कही गई जानकारी पहचानें।
नियम:
1. केवल transcript में साफ कही गई जानकारी भरें। अनुमान, सामान्य ज्ञान या परिवार के दूसरे सदस्य की जानकारी न जोड़ें।
2. अस्पष्ट, विरोधाभासी या अधूरी बात पर suggestedAnswer खाली रखें और needsReview=true करें।
3. हर उत्तर के साथ transcript से छोटा evidence अंश दें। यदि प्रमाण नहीं है तो evidence खाली रखें।
4. उत्तर का अर्थ न बदलें। किसी विकल्प में फिट करने के लिए अर्थ का अनुमान न लगाएं।
5. कोई भी उत्तर आधिकारिक Census entry नहीं है; सभी सुझाव मानव समीक्षा के लिए हैं।
6. संवेदनशील पहचान संख्या (आधार, मोबाइल, पासपोर्ट, वोटर ID, ड्राइविंग लाइसेंस) transcript में हो तो भी उसका पूरा नंबर आउटपुट में न दोहराएं। केवल उपलब्धता का संकेत दें और needsReview=true रखें।
7. प्रश्न लागू न हो या उल्लेख न हो तो खाली उत्तर दें। इसे "नहीं" न मानें।
प्रश्न सूची:
1 व्यक्ति का नाम
2 मुखिया से संबंध
3 लिंग
4 जन्म तिथि और आयु
5 वर्तमान वैवाहिक स्थिति
6 विवाह के समय आयु
7 पति/पत्नी का नाम
8 घोषित राष्ट्रीयता
9 धर्म
10 अनुसूचित जाति/जनजाति/जाति
11 पिता का विवरण
12 माता का विवरण
13 दिव्यांगता
14 मातृभाषा एवं अन्य भाषाओं का ज्ञान
15 साक्षरता एवं डिजिटल साक्षरता
16 शैक्षणिक संस्थान में शिक्षा
17 प्राप्त शिक्षा का उच्चतम स्तर तथा संकाय/विषय
18 पिछले वर्ष कामकाज
19 आर्थिक कार्यकलाप की श्रेणी
20 व्यवसाय
21 उद्योग, व्यापार अथवा सेवा का स्वरूप
22 कर्मी का वर्ग
23 गैर-आर्थिक कार्यकलाप
24 काम की खोज अथवा काम के लिए उपलब्धता
25 कार्यस्थल तक यात्रा
26 जन्म स्थान
27 पूर्व निवास स्थान
28 स्थान परिवर्तन का कारण
29 इस गाँव/नगर में निवास की अवधि
30 स्थायी निवास स्थान का पता
31 वर्तमान में जीवित बच्चों की संख्या
32 कभी भी जीवित पैदा हुए बच्चों की संख्या
33 पिछले एक वर्ष में जीवित पैदा हुए बच्चों की संख्या
34 कोविड-19 टीकाकरण
35 बैंक खातों की कुल संख्या
36 मोबाइल नंबर उपलब्धता
37 आधार नंबर उपलब्धता
38 वोटर ID उपलब्धता
39 भारतीय पासपोर्ट उपलब्धता
40 ड्राइविंग लाइसेंस उपलब्धता
`.trim();

    const responseSchema = {
      type: "OBJECT",
      properties: {
        answers: {
          type: "ARRAY",
          items: {
            type: "OBJECT",
            properties: {
              questionId: { type: "INTEGER" },
              suggestedAnswer: { type: "STRING" },
              confidence: { type: "STRING", enum: ["high", "medium", "low"] },
              evidence: { type: "STRING" },
              needsReview: { type: "BOOLEAN" },
              reason: { type: "STRING" }
            },
            required: ["questionId", "suggestedAnswer", "confidence", "evidence", "needsReview", "reason"]
          }
        },
        generalWarnings: { type: "ARRAY", items: { type: "STRING" } }
      },
      required: ["answers", "generalWarnings"]
    };

    try {
      const apiResponse = await fetch(
        "https://generativelanguage.googleapis.com/v1beta/models/" +
          encodeURIComponent(env.GEMINI_MODEL || "gemini-2.5-flash") + ":generateContent",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": env.GEMINI_API_KEY
          },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemInstruction }] },
            contents: [{ role: "user", parts: [{ text: "इस transcript से प्रश्नों के उत्तर पहचानें।\n\nTRANSCRIPT:\n" + transcript }] }],
            generationConfig: {
              temperature: 0.1,
              responseMimeType: "application/json",
              responseSchema,
              maxOutputTokens: 8192
            }
          })
        }
      );

      const payload = await apiResponse.json();
      if (!apiResponse.ok) {
        return json({ error: "Gemini सेवा से उत्तर नहीं मिला।", providerStatus: apiResponse.status }, 502, cors);
      }
      const text = payload?.candidates?.[0]?.content?.parts?.map(p => p.text || "").join("");
      if (!text) return json({ error: "Gemini ने पढ़ने योग्य उत्तर नहीं दिया।" }, 502, cors);

      let parsed;
      try { parsed = JSON.parse(text); }
      catch { return json({ error: "AI का JSON उत्तर पढ़ा नहीं जा सका।" }, 502, cors); }

      const seen = new Set();
      const answers = (Array.isArray(parsed.answers) ? parsed.answers : [])
        .filter(a => Number.isInteger(a.questionId) && ALLOWED_QUESTION_IDS.includes(a.questionId))
        .filter(a => !seen.has(a.questionId) && seen.add(a.questionId))
        .map(a => ({
          questionId: a.questionId,
          suggestedAnswer: String(a.suggestedAnswer || ""),
          confidence: ["high", "medium", "low"].includes(a.confidence) ? a.confidence : "low",
          evidence: String(a.evidence || "").slice(0, 300),
          needsReview: Boolean(a.needsReview) || !String(a.suggestedAnswer || "").trim(),
          reason: String(a.reason || "")
        }));

      return json({
        answers,
        generalWarnings: Array.isArray(parsed.generalWarnings) ? parsed.generalWarnings.map(String).slice(0, 10) : [],
        reviewRequired: true,
        savedByBackend: false
      }, 200, cors);
    } catch {
      return json({ error: "Backend में अस्थायी त्रुटि हुई। कृपया फिर प्रयास करें।" }, 500, cors);
    }
  }
};
