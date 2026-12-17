import "dotenv/config";
import express from "express";
import cors from "cors";
import { db } from "./db.js";

const app = express();
app.use(cors({ origin: process.env.CLIENT_URL }));
app.use(express.json());
app.get("/", (_req, res) => res.send("CareSync API running"));

app.get("/api/doctors/featured", async (_req, res) => {
  try {
    const doctors = await db
      .collection("doctors")
      .find({ verified: true })
      .sort({ rating: -1 })
      .limit(4)
      .toArray();
    res.json(doctors);
  } catch {
    res.status(500).json({ message: "Could not load doctors" });
  }
});

app.listen(process.env.PORT || 5000);
