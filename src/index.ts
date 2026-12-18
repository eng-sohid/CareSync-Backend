import "dotenv/config";
import express from "express";
import cors from "cors";
import { db } from "./db.js";

import booking from "./routes/booking.js";
import payment from "./routes/payment.js";
import admin from "./routes/admin.js";
import operator from "./routes/operator.js";
import aiRoutes from "./routes/ai.js";
import wishlistRoutes from "./routes/wishlist.js";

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
app.get("/api/doctors", async (req, res) => {
  try {
    const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
    const safe = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

    const search = safe(str(req.query.search));
    const department = str(req.query.department);
    const location = str(req.query.location);
    const min = Number(str(req.query.minFee));
    const max = Number(str(req.query.maxFee));

    const filter: Record<string, unknown> = { verified: true };
    if (search) {
      filter.$or = ["name", "department", "location"].map((k) => ({
        [k]: { $regex: search, $options: "i" },
      }));
    }
    if (department) filter.department = department;
    if (location) filter.location = location;
    if (min || max)
      filter.fee = { ...(min && { $gte: min }), ...(max && { $lte: max }) };

    const sorts: Record<string, Record<string, 1 | -1>> = {
      rating: { rating: -1, _id: 1 },
      feeLow: { fee: 1, _id: 1 },
      feeHigh: { fee: -1, _id: 1 },
    };
    const sort = sorts[str(req.query.sort)] ?? sorts.rating;
    const page = Math.max(1, Math.floor(Number(req.query.page)) || 1);
    const limit = 4;

    const col = db.collection("doctors");
    const [doctors, total] = await Promise.all([
      col
        .find(filter)
        .sort(sort)
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray(),
      col.countDocuments(filter),
    ]);
    res.json({ doctors, page, totalPages: Math.ceil(total / limit) });
  } catch {
    res.status(500).json({ message: "Could not load doctors" });
  }
});

//Booking Api ------------------------------------------------?
app.use("/api", booking);

//Payment Api------------------------------------------?

app.use("/api", payment);

//Contac Api--------------------------------------------?
app.post("/api/contact", async (req, res) => {
  const { name, email, subject, message } = req.body;
  if (
    ![name, email, subject, message].every(
      (v) => typeof v === "string" && v.trim(),
    )
  )
    return void res.status(400).json({ message: "All fields are required" });
  try {
    await db
      .collection("tickets")
      .insertOne({ name, email, subject, message, createdAt: new Date() });
    res.status(201).json({ message: "Support ticket submitted" });
  } catch {
    res.status(500).json({ message: "Could not save ticket" });
  }
});
//Admin  --------------------------------?

app.use("/api/admin", admin);

//Oparetor ----------------------------?

app.use("/api", operator);

//Ai -----------------------------?

app.use("/api", aiRoutes);

//Wishlist --------------------------------?

app.use("/api", wishlistRoutes);

app.listen(process.env.PORT || 5000);
