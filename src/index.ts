import "dotenv/config";
import express from "express";
import cors from "cors";
import { ObjectId } from "mongodb";
import { db } from "./db.js";

import booking from "./routes/booking.js";
import payment from "./routes/payment.js";
import admin from "./routes/admin.js";
import operator from "./routes/operator.js";
import aiRoutes from "./routes/ai.js";
import wishlistRoutes from "./routes/wishlist.js";

const app = express();
app.set("trust proxy", 1);
app.use(cors({ origin: process.env.CLIENT_URL }));
app.use(express.json());
app.get("/", (_req, res) => res.send("CareSync API running"));

// public API-তে license আর userId কখনো যাবে না
const publicFields = { userId: 0, licenseNumber: 0, licenseUrl: 0 };

// ---------- Doctors ----------
app.get("/api/doctors/featured", async (_req, res) => {
  try {
    const doctors = await db
      .collection("doctors")
      .find({ verified: true }, { projection: publicFields })
      .sort({ rating: -1 })
      .limit(4)
      .toArray();
    res.json(doctors);
  } catch {
    res.status(500).json({ message: "Could not load doctors" });
  }
});

app.get("/api/doctors/:id", async (req, res) => {
  try {
    const id = String(req.params.id);
    if (!ObjectId.isValid(id))
      return void res.status(404).json({ message: "Doctor not found" });
    const doctor = await db
      .collection("doctors")
      .findOne(
        { _id: new ObjectId(id), verified: true },
        { projection: publicFields },
      );
    if (!doctor)
      return void res.status(404).json({ message: "Doctor not found" });
    res.json(doctor);
  } catch {
    res.status(500).json({ message: "Could not load doctor" });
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
    const limit = 6;

    const col = db.collection("doctors");
    const [doctors, total] = await Promise.all([
      col
        .find(filter, { projection: publicFields })
        .sort(sort)
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray(),
      col.countDocuments(filter),
    ]);
    res.json({ doctors, page, totalPages: Math.ceil(total / limit), total });
  } catch {
    res.status(500).json({ message: "Could not load doctors" });
  }
});

// ---------- Departments ----------
app.get("/api/departments", async (_req, res) => {
  try {
    const rows = await db
      .collection("doctors")
      .aggregate([
        { $match: { verified: true } },
        { $group: { _id: "$department", doctors: { $sum: 1 } } },
      ])
      .toArray();
    res.json(rows.map((r) => ({ department: r._id, doctors: r.doctors })));
  } catch {
    res.status(500).json({ message: "Could not load departments" });
  }
});

// ---------- Next open slots (Home hero) ----------
app.get("/api/next-slots", async (_req, res) => {
  try {
    const now = new Date();
    const zone = { timeZone: "Asia/Dhaka" } as const;
    const today = now.toLocaleDateString("en-CA", zone);
    const tomorrow = new Date(now.getTime() + 86400000).toLocaleDateString(
      "en-CA",
      zone,
    );
    const time = now.toLocaleTimeString("en-GB", {
      ...zone,
      hour: "2-digit",
      minute: "2-digit",
    });

    const label = (d: string) =>
      d === today
        ? "Today"
        : d === tomorrow
          ? "Tomorrow"
          : new Date(`${d}T00:00:00+06:00`).toLocaleDateString("en-GB", {
              ...zone,
              weekday: "short",
              day: "numeric",
              month: "short",
            });
    const t12 = (t: string) => {
      const [h, m] = t.split(":").map(Number);
      return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
    };

    const upcoming = (
      await db
        .collection("slots")
        .find({ date: { $gte: today } })
        .sort({ date: 1, startTime: 1 })
        .limit(60)
        .toArray()
    ).filter((s) => s.date > today || s.startTime > time);

    const booked = await db
      .collection("appointments")
      .find({ status: "confirmed", date: { $gte: today } })
      .toArray();
    const taken = new Set(
      booked.map((b) => `${b.doctorId}|${b.date}|${b.startTime}`),
    );

    // প্রতি ডাক্তারের সবচেয়ে কাছের একটা খালি slot, সর্বোচ্চ ৩টা
    const seen = new Set<string>();
    const picks = upcoming
      .filter((s) => !taken.has(`${s.doctorId}|${s.date}|${s.startTime}`))
      .filter((s) => !seen.has(s.doctorId) && !!seen.add(s.doctorId))
      .slice(0, 3);

    const doctors = await db
      .collection("doctors")
      .find({
        _id: {
          $in: picks
            .filter((p) => ObjectId.isValid(p.doctorId))
            .map((p) => new ObjectId(p.doctorId)),
        },
        verified: true,
      })
      .toArray();
    const byId = new Map(doctors.map((d) => [String(d._id), d]));

    res.json(
      picks
        .filter((p) => byId.has(p.doctorId))
        .map((p) => {
          const d = byId.get(p.doctorId)!;
          return {
            slotId: String(p._id),
            doctorId: p.doctorId,
            doctorName: d.name,
            department: d.department,
            location: d.location,
            rating: d.rating,
            when: label(p.date),
            time: `${t12(p.startTime)} – ${t12(p.endTime)}`,
            fee: p.fee,
            mode: p.mode,
          };
        }),
    );
  } catch {
    res.status(500).json({ message: "Could not load slots" });
  }
});

// ---------- Contact ----------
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

// ---------- Route modules ----------
app.use("/api", booking);
app.use("/api", payment);
app.use("/api/admin", admin);
app.use("/api", operator);
app.use("/api", aiRoutes);
app.use("/api", wishlistRoutes);

app.listen(process.env.PORT || 5000);
