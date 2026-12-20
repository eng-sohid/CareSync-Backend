import { Router } from "express";
import { ObjectId } from "mongodb";
import { db } from "../db.js";
import { requireRole } from "../middleware/auth.js";

const router = Router();
const doctors = db.collection("doctors");
const appointments = db.collection("appointments");
const PAID = ["confirmed", "in-progress", "completed"];

const myDoctorId = async (userId: string) => {
  const d = await doctors.findOne({ userId });
  return d ? String(d._id) : null;
};

router.get(
  "/operator/appointments",
  requireRole("operator"),
  async (_req, res) => {
    const doctorId = await myDoctorId(res.locals.user.sub);
    if (!doctorId) return void res.json([]);
    res.json(
      await appointments
        .find({ doctorId, status: { $in: ["pending", ...PAID] } })
        .sort({ date: 1, startTime: 1 })
        .toArray(),
    );
  },
);

// status কেবল এক ধাপ করে এগোবে
const previous: Record<string, string> = {
  "in-progress": "confirmed",
  completed: "in-progress",
};

router.patch(
  "/operator/appointments/:id/status",
  requireRole("operator"),
  async (req, res) => {
    const id = String(req.params.id);
    const status = String(req.body.status);
    const doctorId = await myDoctorId(res.locals.user.sub);
    if (!doctorId || !ObjectId.isValid(id) || !previous[status])
      return void res.status(400).json({ message: "Invalid request" });
    const r = await appointments.updateOne(
      { _id: new ObjectId(id), doctorId, status: previous[status] },
      { $set: { status } },
    );
    if (!r.modifiedCount)
      return void res.status(400).json({ message: "Invalid status change" });
    res.json({ message: "Status updated" });
  },
);

router.patch(
  "/operator/appointments/:id/prescription",
  requireRole("operator"),
  async (req, res) => {
    const id = String(req.params.id);
    const { prescription, notes } = req.body;
    const doctorId = await myDoctorId(res.locals.user.sub);
    if (
      !doctorId ||
      !ObjectId.isValid(id) ||
      typeof prescription !== "string" ||
      !prescription.trim()
    )
      return void res.status(400).json({ message: "Prescription is required" });
    const r = await appointments.updateOne(
      { _id: new ObjectId(id), doctorId, status: { $in: PAID } },
      {
        $set: {
          prescription: prescription.trim(),
          notes: String(notes ?? "").trim(),
          prescribedAt: new Date(),
        },
      },
    );
    if (!r.matchedCount)
      return void res.status(404).json({ message: "Appointment not found" });
    res.json({ message: "Prescription saved" });
  },
);

router.patch(
  "/operator/appointments/:id/attendance",
  requireRole("operator"),
  async (req, res) => {
    const id = String(req.params.id);
    const attendance = String(req.body.attendance);
    const doctorId = await myDoctorId(res.locals.user.sub);
    if (
      !doctorId ||
      !ObjectId.isValid(id) ||
      !["present", "absent"].includes(attendance)
    )
      return void res.status(400).json({ message: "Invalid request" });
    const r = await appointments.updateOne(
      { _id: new ObjectId(id), doctorId, status: { $in: PAID } },
      { $set: { attendance } },
    );
    if (!r.matchedCount)
      return void res.status(404).json({ message: "Appointment not found" });
    res.json({ message: "Attendance saved" });
  },
);

// শুধু এই doctor-এর সাথে রোগীর আগের সম্পূর্ণ হওয়া visit
router.get(
  "/operator/patients/:patientId/history",
  requireRole("operator"),
  async (req, res) => {
    const doctorId = await myDoctorId(res.locals.user.sub);
    if (!doctorId) return void res.json([]);
    res.json(
      await appointments
        .find(
          {
            doctorId,
            patientId: String(req.params.patientId),
            status: "completed",
          },
          {
            projection: {
              date: 1,
              startTime: 1,
              symptoms: 1,
              prescription: 1,
              notes: 1,
            },
          },
        )
        .sort({ date: -1, startTime: -1 })
        .limit(10)
        .toArray(),
    );
  },
);

// Challenge 1: Aggregation
router.get(
  "/analytics/operator",
  requireRole("operator"),
  async (_req, res) => {
    const doctorId = await myDoctorId(res.locals.user.sub);
    if (!doctorId)
      return void res.json({
        summary: { totalAppointments: 0, revenue: 0, avgRating: 0 },
        monthly: [],
      });

    const match = { $match: { doctorId, status: { $in: PAID } } };
    const [summary, monthly] = await Promise.all([
      appointments
        .aggregate([
          match,
          {
            $group: {
              _id: "$doctorId",
              totalAppointments: { $sum: 1 },
              revenue: { $sum: "$fee" },
              avgRating: { $avg: "$rating" },
            },
          },
          {
            $project: {
              _id: 0,
              totalAppointments: 1,
              revenue: 1,
              avgRating: { $round: [{ $ifNull: ["$avgRating", 0] }, 1] },
            },
          },
        ])
        .toArray(),
      appointments
        .aggregate([
          match,
          {
            $group: {
              _id: { $substr: ["$date", 0, 7] },
              appointments: { $sum: 1 },
              revenue: { $sum: "$fee" },
            },
          },
          { $sort: { _id: 1 } },
          { $project: { _id: 0, month: "$_id", appointments: 1, revenue: 1 } },
        ])
        .toArray(),
    ]);
    res.json({
      summary: summary[0] ?? { totalAppointments: 0, revenue: 0, avgRating: 0 },
      monthly,
    });
  },
);

// Patient সম্পূর্ণ হওয়া appointment-এ rating দেবে
router.patch(
  "/appointments/:id/rate",
  requireRole("patient"),
  async (req, res) => {
    const id = String(req.params.id);
    const rating = Number(req.body.rating);
    if (
      !ObjectId.isValid(id) ||
      !Number.isInteger(rating) ||
      rating < 1 ||
      rating > 5
    )
      return void res.status(400).json({ message: "Rating must be 1 to 5" });

    const a = await appointments.findOneAndUpdate(
      {
        _id: new ObjectId(id),
        patientId: res.locals.user.sub,
        status: "completed",
        rating: { $exists: false },
      },
      { $set: { rating } },
    );
    if (!a)
      return void res
        .status(400)
        .json({ message: "You cannot rate this appointment" });

    const [avg] = await appointments
      .aggregate([
        { $match: { doctorId: a.doctorId, rating: { $exists: true } } },
        { $group: { _id: null, avg: { $avg: "$rating" } } },
      ])
      .toArray();
    await doctors.updateOne(
      { _id: new ObjectId(a.doctorId) },
      { $set: { rating: Math.round(avg.avg * 10) / 10 } },
    );
    res.json({ message: "Thanks for your feedback" });
  },
);

export default router;
