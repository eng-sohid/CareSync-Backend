import { Router } from "express";
import { ObjectId } from "mongodb";
import { db } from "../db.js";
import { requireRole } from "../middleware/auth.js";

const router = Router();
const wishlist = db.collection("wishlist");
const doctors = db.collection("doctors");

await wishlist.createIndex({ patientId: 1, doctorId: 1 }, { unique: true });

router.get("/wishlist/ids", requireRole("patient"), async (_req, res) => {
  const rows = await wishlist
    .find({ patientId: res.locals.user.sub })
    .toArray();
  res.json(rows.map((r) => r.doctorId));
});

router.get("/wishlist", requireRole("patient"), async (_req, res) => {
  const rows = await wishlist
    .find({ patientId: res.locals.user.sub })
    .toArray();
  const ids = rows
    .filter((r) => ObjectId.isValid(r.doctorId))
    .map((r) => new ObjectId(r.doctorId));
  res.json(
    await doctors
      .find(
        { _id: { $in: ids }, verified: true },
        { projection: { userId: 0, licenseNumber: 0, licenseUrl: 0 } },
      )
      .toArray(),
  );
});

router.put("/wishlist/:doctorId", requireRole("patient"), async (req, res) => {
  const doctorId = String(req.params.doctorId);
  if (
    !ObjectId.isValid(doctorId) ||
    !(await doctors.findOne({ _id: new ObjectId(doctorId) }))
  )
    return void res.status(404).json({ message: "Doctor not found" });
  await wishlist.updateOne(
    { patientId: res.locals.user.sub, doctorId },
    { $setOnInsert: { createdAt: new Date() } },
    { upsert: true },
  );
  res.json({ message: "Saved" });
});

router.delete(
  "/wishlist/:doctorId",
  requireRole("patient"),
  async (req, res) => {
    await wishlist.deleteOne({
      patientId: res.locals.user.sub,
      doctorId: String(req.params.doctorId),
    });
    res.json({ message: "Removed" });
  },
);

export default router;
