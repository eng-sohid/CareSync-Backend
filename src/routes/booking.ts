import { Router } from "express";
import { ObjectId } from "mongodb";
import { db } from "../db.js";
import { requireRole } from "../middleware/auth.js";

const router = Router();
const doctors = db.collection("doctors");
const slots = db.collection("slots");
const appointments = db.collection("appointments");

await appointments.createIndex(
  { doctorId: 1, date: 1, startTime: 1 },
  { unique: true, partialFilterExpression: { status: "confirmed" } },
);

const myDoctor = (userId?: string) => doctors.findOne({ userId });

router.post("/operator/profile", requireRole("operator"), async (req, res) => {
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const { department, location, clinic, fee } = req.body;
  const licenseNumber = str(req.body.licenseNumber);
  const licenseUrl = str(req.body.licenseUrl);

  if (
    !department ||
    !location ||
    !clinic ||
    !(Number(fee) > 0) ||
    !licenseNumber ||
    !/^https:\/\/\S+$/.test(licenseUrl)
  )
    return void res.status(400).json({
      message:
        "All fields are required, including your license number and a photo of your license",
    });

  const { sub, name } = res.locals.user;
  const existing = await doctors.findOne({ userId: sub });
  const licenseChanged =
    !existing ||
    existing.licenseNumber !== licenseNumber ||
    existing.licenseUrl !== licenseUrl;
  const fields = {
    name,
    department,
    location,
    clinic,
    fee: Number(fee),
    licenseNumber,
    licenseUrl,
  };

  if (existing) {
    await doctors.updateOne(
      { userId: sub },
      { $set: { ...fields, ...(licenseChanged && { verified: false }) } },
    );
  } else {
    await doctors.insertOne({
      ...fields,
      userId: sub,
      verified: false,
      rating: 0,
    });
  }
  res.json({
    message:
      existing?.verified && licenseChanged
        ? "Profile saved. Your new license needs to be reviewed again."
        : "Profile saved",
  });
});

router.get("/slots/mine", requireRole("operator"), async (_req, res) => {
  const doctor = await myDoctor(res.locals.user.sub);
  if (!doctor) return void res.json([]);
  const list = await slots
    .find({ doctorId: String(doctor._id) })
    .sort({ date: 1, startTime: 1 })
    .toArray();
  const used = await appointments
    .find({
      slotId: { $in: list.map((s) => String(s._id)) },
      status: { $ne: "cancelled" },
    })
    .toArray();
  const usedIds = new Set(used.map((a) => a.slotId));
  res.json(list.map((s) => ({ ...s, booked: usedIds.has(String(s._id)) })));
});

router.get("/operator/profile", requireRole("operator"), async (_req, res) => {
  const d = await myDoctor(res.locals.user.sub);
  res.json(
    d
      ? {
          department: d.department,
          location: d.location,
          clinic: d.clinic,
          fee: d.fee,
          verified: d.verified,
          licenseNumber: d.licenseNumber ?? "",
          licenseUrl: d.licenseUrl ?? "",
        }
      : null,
  );
});

router.post("/slots", requireRole("operator"), async (req, res) => {
  const { date, startTime, endTime, fee, mode } = req.body;
  const doctor = await myDoctor(res.locals.user.sub);
  if (!doctor)
    return void res.status(400).json({ message: "Save your profile first" });
  if (
    !date ||
    !startTime ||
    !endTime ||
    startTime >= endTime ||
    !(Number(fee) > 0) ||
    !["online", "in-person"].includes(mode) ||
    new Date(`${date}T${startTime}+06:00`) < new Date()
  )
    return void res.status(400).json({ message: "Invalid slot details" });

  const doctorId = String(doctor._id);
  const overlap = await slots.findOne({
    doctorId,
    date,
    startTime: { $lt: endTime },
    endTime: { $gt: startTime },
  });
  if (overlap)
    return void res
      .status(409)
      .json({ message: "This time overlaps another slot" });

  await slots.insertOne({
    doctorId,
    doctorName: doctor.name,
    clinic: doctor.clinic,
    date,
    startTime,
    endTime,
    fee: Number(fee),
    mode,
  });
  res.status(201).json({ message: "Slot created" });
});

router.delete("/slots/:id", requireRole("operator"), async (req, res) => {
  const id = String(req.params.id);
  const doctor = await myDoctor(res.locals.user.sub);
  if (!doctor || !ObjectId.isValid(id))
    return void res.status(404).json({ message: "Slot not found" });
  if (await appointments.findOne({ slotId: id, status: { $ne: "cancelled" } }))
    return void res
      .status(409)
      .json({ message: "This slot already has a booking" });
  await slots.deleteOne({
    _id: new ObjectId(id),
    doctorId: String(doctor._id),
  });
  res.json({ message: "Slot removed" });
});

router.get(
  "/slots",
  requireRole("patient", "operator", "admin"),
  async (req, res) => {
    const doctorId = String(req.query.doctorId);
    const zone = { timeZone: "Asia/Dhaka" } as const;
    const now = new Date();
    const today = now.toLocaleDateString("en-CA", zone);
    const time = now.toLocaleTimeString("en-GB", {
      ...zone,
      hour: "2-digit",
      minute: "2-digit",
    });

    const [list, taken] = await Promise.all([
      slots
        .find({ doctorId, date: { $gte: today } })
        .sort({ date: 1, startTime: 1 })
        .toArray(),
      appointments
        .find({ doctorId, status: "confirmed", date: { $gte: today } })
        .toArray(),
    ]);
    const takenKeys = new Set(taken.map((a) => `${a.date}|${a.startTime}`));
    res.json(
      list
        .filter((s) => s.date > today || s.startTime > time)
        .map((s) => ({
          ...s,
          booked: takenKeys.has(`${s.date}|${s.startTime}`),
        })),
    );
  },
);

router.post("/appointments", requireRole("patient"), async (req, res) => {
  const id = String(req.body.slotId);
  const slot = ObjectId.isValid(id)
    ? await slots.findOne({ _id: new ObjectId(id) })
    : null;
  if (!slot) return void res.status(404).json({ message: "Slot not found" });

  const { doctorId, doctorName, date, startTime, fee, mode } = slot;
  if (
    await appointments.findOne({
      doctorId,
      date,
      startTime,
      status: "confirmed",
    })
  )
    return void res
      .status(409)
      .json({ message: "This slot is already booked" });

  const patientId = res.locals.user.sub;
  if (await appointments.findOne({ slotId: id, patientId, status: "pending" }))
    return void res
      .status(409)
      .json({ message: "You already requested this slot" });

  const symptoms =
    typeof req.body.symptoms === "string"
      ? req.body.symptoms.trim().slice(0, 500)
      : "";

  await appointments.insertOne({
    slotId: id,
    doctorId,
    doctorName,
    date,
    startTime,
    fee,
    mode,
    patientId,
    patientName: res.locals.user.name,
    symptoms,
    status: "pending",
    paymentStatus: "unpaid",
    createdAt: new Date(),
  });
  res.status(201).json({ message: "Appointment requested" });
});

export default router;
