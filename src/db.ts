import { MongoClient } from "mongodb";

declare const process: {
  env: Record<string, string | undefined>;
};

export const client = new MongoClient(process.env.MONGODB_URI!);
export const db = client.db("CareSync");
