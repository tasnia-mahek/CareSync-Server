import { MongoClient } from "mongodb";

let mongoClient;
let database;

export async function connectDatabase() {
  if (database) {
    return database;
  }

  const mongoUri = process.env.MONGODB_URI;
  if (!mongoUri) {
    throw new Error("MONGODB_URI must be configured in server/.env.");
  }

  mongoClient = new MongoClient(mongoUri);
  await mongoClient.connect();
  database = mongoClient.db();
  await Promise.all([
    database
      .collection("doctor_profiles")
      .createIndex({ userId: 1 }, { unique: true }),
    database.collection("doctor_profiles").createIndex({
      status: 1,
      verified: 1,
      department: 1,
      fee: 1,
      location: 1,
    }),
    database
      .collection("schedule_locks")
      .createIndex({ doctorId: 1, date: 1 }, { unique: true }),
    database.collection("appointments").createIndex(
      { bookingReference: 1 },
      {
        unique: true,
        partialFilterExpression: { bookingReference: { $type: "string" } },
      },
    ),
    database.collection("slots").createIndex({ doctorId: 1, date: 1 }),
    database
      .collection("appointments")
      .createIndex({ patientUserId: 1, startAt: -1 }),
    database
      .collection("appointments")
      .createIndex({ doctorId: 1, startAt: 1 }),
    database
      .collection("appointments")
      .createIndex({ doctorId: 1, date: 1, startTime: 1, status: 1 }),
    database
      .collection("payments")
      .createIndex({ patientUserId: 1, createdAt: -1 }),
    database
      .collection("support_tickets")
      .createIndex({ ticketReference: 1 }, { unique: true }),
    database
      .collection("support_tickets")
      .createIndex({ status: 1, createdAt: -1 }),
    database.collection("payments").createIndex(
      { transactionId: 1 },
      {
        unique: true,
        partialFilterExpression: { transactionId: { $type: "string" } },
      },
    ),
    database
      .collection("prescriptions")
      .createIndex({ patientUserId: 1, createdAt: -1 }),
    database
      .collection("consultation_notes")
      .createIndex({ patientUserId: 1, createdAt: -1 }),
    database.collection("feedback").createIndex({ doctorId: 1 }),
  ]);

  return database;
}

export function getDatabase() {
  if (!database) {
    throw new Error("The MongoDB connection has not been initialized.");
  }

  return database;
}

export function getMongoClient() {
  if (!mongoClient) {
    throw new Error("The MongoDB connection has not been initialized.");
  }

  return mongoClient;
}
