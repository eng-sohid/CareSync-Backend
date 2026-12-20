import { Router } from "express";
import { ObjectId } from "mongodb";
import { db } from "../db.js";
import { requireRole } from "../middleware/auth.js";

const router = Router();
router.use(requireRole("admin"));

router.get("/overview", async (_req, res) => {
  const [users, active, revenue, top, doctors, userList, payments] =
    await Promise.all([
      db.collection("user").countDocuments(),
      db
        .collection("appointments")
        .countDocuments({ status: { $in: ["pending", "confirmed"] } }),
      db
        .collection("payments")
        .aggregate([
          { $match: { status: "paid" } },
          { $group: { _id: null, total: { $sum: "$amount" } } },
        ])
        .toArray(),
      db
        .collection("appointments")
        .aggregate([
          {
            $lookup: {
              from: "doctors",
              let: { id: { $toObjectId: "$doctorId" } },
              pipeline: [{ $match: { $expr: { $eq: ["$_id", "$$id"] } } }],
              as: "doctor",
            },
          },
          { $unwind: "$doctor" },
          { $group: { _id: "$doctor.department", count: { $sum: 1 } } },
          { $sort: { count: -1 } },
          { $limit: 3 },
        ])
        .toArray(),
      db.collection("doctors").find().sort({ verified: 1 }).toArray(),
      db
        .collection("user")
        .find({}, { projection: { name: 1, email: 1, role: 1 } })
        .toArray(),
      db
        .collection("payments")
        .find()
        .sort({ createdAt: -1 })
        .limit(50)
        .toArray(),
    ]);
  res.json({
    users,
    active,
    revenue: revenue[0]?.total ?? 0,
    top,
    doctors,
    userList,
    payments,
  });
});

router.patch("/doctors/:id", async (req, res) => {
  const id = String(req.params.id);
  if (!ObjectId.isValid(id))
    return void res.status(400).json({ message: "Invalid id" });
  const verified = req.body.verified === true;
  const doctor = await db
    .collection("doctors")
    .findOne({ _id: new ObjectId(id) });
  if (!doctor)
    return void res.status(404).json({ message: "Doctor not found" });
  if (verified && doctor.userId && !doctor.licenseUrl)
    return void res
      .status(400)
      .json({ message: "This doctor has not submitted a license yet" });
  await db
    .collection("doctors")
    .updateOne({ _id: new ObjectId(id) }, { $set: { verified } });
  res.json({ message: "Doctor updated" });
});

router.patch("/users/:id", async (req, res) => {
  const id = String(req.params.id);
  const { role } = req.body;
  if (!ObjectId.isValid(id) || !["patient", "operator", "admin"].includes(role))
    return void res.status(400).json({ message: "Invalid request" });
  if (id === res.locals.user.sub)
    return void res
      .status(400)
      .json({ message: "You cannot change your own role" });
  await db
    .collection("user")
    .updateOne({ _id: new ObjectId(id) }, { $set: { role } });
  res.json({ message: "Role updated" });
});

export default router;
