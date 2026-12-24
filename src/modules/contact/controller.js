import { randomUUID } from "node:crypto";
import { getDatabase } from "../../config/database.js";

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function createSupportTicket(request, response) {
  const { name, email, subject, message } = request.body ?? {};
  if (
    typeof name !== "string" ||
    name.trim().length < 2 ||
    name.trim().length > 100 ||
    typeof email !== "string" ||
    email.length > 254 ||
    !emailPattern.test(email.trim()) ||
    typeof subject !== "string" ||
    subject.trim().length < 3 ||
    subject.trim().length > 120 ||
    typeof message !== "string" ||
    message.trim().length < 10 ||
    message.trim().length > 2000
  ) {
    return response.status(400).json({
      error: "Provide a valid name, email, subject, and message.",
    });
  }

  const ticketReference = `CS-SUP-${randomUUID().replace(/-/g, "").slice(0, 10).toUpperCase()}`;
  const now = new Date();
  await getDatabase().collection("support_tickets").insertOne({
    ticketReference,
    name: name.trim(),
    email: email.trim().toLowerCase(),
    subject: subject.trim(),
    message: message.trim(),
    status: "open",
    createdAt: now,
    updatedAt: now,
  });

  return response.status(201).json({ ticketReference });
}
