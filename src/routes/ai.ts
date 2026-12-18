import { Router } from "express";
import { GoogleGenAI } from "@google/genai";
import { db } from "../db.js";

const router = Router();
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

const DEPARTMENTS = [
  "Cardiology",
  "Neurology",
  "Pediatrics",
  "Dermatology",
  "Orthopedics",
  "General Medicine",
];

const SYSTEM = `You are the CareSync AI Health Assistant for patients in Bangladesh.
Give initial triage guidance only. Never diagnose and never prescribe medicine or doses.
Reply in the same language the patient writes in (Bangla or English), in 2 to 4 short sentences.
If needed, ask one short follow-up question about symptoms.
Pick the most suitable department from this list only: ${DEPARTMENTS.join(", ")}.
If the symptoms could be an emergency (chest pain with breathlessness, stroke signs, heavy bleeding,
loss of consciousness, severe breathing trouble), tell the patient to call 999 or go to the nearest hospital now, and set department to null.
If you need more information before recommending a department, set department to null.
Respond ONLY with JSON: {"reply": string, "department": string or null}`;

// সহজ rate limit: প্রতি IP থেকে মিনিটে ১০টা
const hits = new Map<string, number[]>();
function limited(ip: string) {
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < 60_000);
  recent.push(now);
  hits.set(ip, recent);
  return recent.length > 10;
}

router.post("/ai/chat", async (req, res) => {
  if (limited(req.ip ?? "unknown"))
    return void res
      .status(429)
      .json({ message: "Too many messages, please wait a minute" });

  const history = Array.isArray(req.body.messages)
    ? req.body.messages.slice(-10)
    : [];
  const contents = history
    .filter(
      (m: any) =>
        m &&
        (m.role === "user" || m.role === "assistant") &&
        typeof m.text === "string" &&
        m.text.trim(),
    )
    .map((m: any) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.text.slice(0, 1000) }],
    }));
  if (!contents.length || contents[contents.length - 1].role !== "user")
    return void res
      .status(400)
      .json({ message: "Please describe your symptoms" });

  try {
    const response = await ai.models.generateContent({
      model: process.env.GEMINI_MODEL!,
      contents,
      config: {
        systemInstruction: SYSTEM,
        responseMimeType: "application/json",
      },
    });

    let reply = "";
    let department: string | null = null;
    try {
      const json = JSON.parse(response.text ?? "");
      reply = String(json.reply ?? "");
      if (DEPARTMENTS.includes(json.department)) department = json.department;
    } catch {
      reply = response.text ?? "";
    }
    if (!reply)
      reply =
        "Sorry, I could not understand that. Could you describe your symptoms again?";

    const doctors = department
      ? await db
          .collection("doctors")
          .find({ verified: true, department })
          .sort({ rating: -1 })
          .limit(3)
          .toArray()
      : [];
    res.json({ reply, department, doctors });
  } catch (err) {
    console.log("AI error:", err);
    res.status(500).json({ message: "AI assistant is unavailable right now" });
  }
});

export default router;
