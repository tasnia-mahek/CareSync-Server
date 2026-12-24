import { GoogleGenAI } from "@google/genai";
import { ObjectId } from "mongodb";
import { getDatabase } from "../../config/database.js";

const triageModel = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
const supportedDepartments = [
  "Cardiology",
  "Neurology",
  "Pediatrics",
  "Dermatology",
  "Orthopedics",
  "General Medicine",
];
const emergencyPattern =
  /\b(chest pain|can't breathe|cannot breathe|difficulty breathing|shortness of breath|stroke|face droop|severe bleeding|unconscious|not waking|suicid(?:e|al)|overdose|seizure)\b/i;
const outputSchema = {
  type: "object",
  properties: {
    urgency: { type: "string", enum: ["emergency", "urgent", "routine"] },
    department: { type: "string", enum: supportedDepartments },
    reply: { type: "string" },
  },
  required: ["urgency", "department", "reply"],
};

let gemini;

function getGeminiClient(apiKey) {
  if (!gemini) gemini = new GoogleGenAI({ apiKey });
  return gemini;
}

function invalidResponse(response) {
  return response.status(502).json({
    error: "The health assistant could not prepare safe guidance. Please try again later.",
  });
}

export async function triageQuestion(request, response) {
  const question = request.body?.question;
  if (
    typeof question !== "string" ||
    question.trim().length < 5 ||
    question.trim().length > 1200
  ) {
    return response.status(400).json({
      error: "Enter a question between 5 and 1,200 characters.",
    });
  }

  const normalizedQuestion = question.trim();
  if (emergencyPattern.test(normalizedQuestion)) {
    return response.json({
      urgency: "emergency",
      department: null,
      reply:
        "These symptoms may need immediate attention. Call 999 in Bangladesh or your local emergency number now, or go to the nearest emergency department. Do not wait for an online consultation.",
      doctors: [],
    });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return response.status(503).json({
      error: "The health assistant is not configured yet.",
    });
  }

  const systemInstruction = [
    "You are CareSync's health navigation assistant, not a clinician.",
    "Do not diagnose, prescribe, recommend medication or dosage, or claim certainty.",
    "For emergency warning signs, advise immediate emergency services and set urgency to emergency.",
    "Otherwise provide brief general triage and suggest exactly one department from the supplied list.",
    "If there is not enough information, say so and recommend General Medicine.",
    "Use calm language, avoid collecting identifying details, and remind users to consult a qualified clinician.",
    "Return only the requested JSON object.",
  ].join(" ");

  let interaction;
  try {
    interaction = await getGeminiClient(apiKey).interactions.create({
      model: triageModel,
      system_instruction: systemInstruction,
      generation_config: { max_output_tokens: 500, temperature: 0.2 },
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: outputSchema,
      },
      store: false,
      input: `Supported departments: ${supportedDepartments.join(", ")}.\nUser question: ${normalizedQuestion}`,
    });
  } catch (error) {
    console.error(
      "Gemini request failed:",
      Number.isInteger(error?.status) ? `HTTP ${error.status}` : "provider error",
    );
    return response.status(502).json({
      error: "The health assistant is temporarily unavailable. Please try again later.",
    });
  }

  let recommendation;
  try {
    recommendation = JSON.parse(interaction.output_text || "");
  } catch {
    return invalidResponse(response);
  }

  const department = supportedDepartments.find(
    (name) => name.toLowerCase() === String(recommendation.department).toLowerCase(),
  );
  if (
    !department ||
    !["emergency", "urgent", "routine"].includes(recommendation.urgency) ||
    typeof recommendation.reply !== "string" ||
    !recommendation.reply.trim() ||
    recommendation.reply.length > 1200
  ) {
    return invalidResponse(response);
  }

  if (recommendation.urgency === "emergency") {
    return response.json({
      urgency: "emergency",
      department,
      reply:
        "This may require immediate attention. Call 999 in Bangladesh or your local emergency number, or go to the nearest emergency department. Do not wait for an online consultation.",
      doctors: [],
    });
  }

  const doctors = await getDatabase()
    .collection("doctor_profiles")
    .find({
      status: "approved",
      verified: true,
      department: { $regex: `^${department.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" },
    })
    .project({
      operatorName: 1,
      photoUrl: 1,
      department: 1,
      location: 1,
      fee: 1,
    })
    .limit(3)
    .toArray();

  return response.json({
    urgency: recommendation.urgency,
    department,
    reply: recommendation.reply.trim(),
    doctors: doctors.map(({ _id, ...doctor }) => ({
      ...doctor,
      id: _id instanceof ObjectId ? _id.toString() : String(_id),
    })),
  });
}
