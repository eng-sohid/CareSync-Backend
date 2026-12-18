import { Router } from "express";
import { ObjectId } from "mongodb";
import Stripe from "stripe";
import { db } from "../db.js";
import { requireRole } from "../middleware/auth.js";

const router = Router();
const appointments = db.collection("appointments");
const payments = db.collection("payments");
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);
const BDT_PER_USD = 120; // demo rate: টাকা থেকে USD

router.get("/appointments/mine", requireRole("patient"), async (_req, res) => {
  res.json(
    await appointments
      .find({ patientId: res.locals.user.sub })
      .sort({ createdAt: -1 })
      .toArray(),
  );
});

router.patch(
  "/appointments/:id/cancel",
  requireRole("patient"),
  async (req, res) => {
    const id = String(req.params.id);
    const result =
      ObjectId.isValid(id) &&
      (await appointments.updateOne(
        {
          _id: new ObjectId(id),
          patientId: res.locals.user.sub,
          status: "pending",
        },
        { $set: { status: "cancelled" } },
      ));
    if (!result || !result.modifiedCount)
      return void res
        .status(400)
        .json({ message: "Only pending appointments can be cancelled" });
    res.json({ message: "Appointment cancelled" });
  },
);
router.get("/payments/mine", requireRole("patient"), async (_req, res) => {
  const list = await payments
    .aggregate([
      { $match: { patientId: res.locals.user.sub, status: "paid" } },
      { $addFields: { appId: { $toObjectId: "$appointmentId" } } },
      {
        $lookup: {
          from: "appointments",
          localField: "appId",
          foreignField: "_id",
          as: "appointment",
        },
      },
      { $unwind: "$appointment" },
      { $sort: { paidAt: -1 } },
      {
        $project: {
          tranId: 1,
          amount: 1,
          amountCents: 1,
          paidAt: 1,
          patientName: "$appointment.patientName",
          doctorName: "$appointment.doctorName",
          date: "$appointment.date",
          startTime: "$appointment.startTime",
          mode: "$appointment.mode",
        },
      },
    ])
    .toArray();
  res.json(list);
});

router.post("/payment/init", requireRole("patient"), async (req, res) => {
  try {
    const id = String(req.body.appointmentId);
    const user = res.locals.user;
    const a =
      ObjectId.isValid(id) &&
      (await appointments.findOne({
        _id: new ObjectId(id),
        patientId: user.sub,
        status: "pending",
      }));
    if (!a)
      return void res.status(404).json({ message: "Appointment not found" });
    if (
      await appointments.findOne({
        doctorId: a.doctorId,
        date: a.date,
        startTime: a.startTime,
        status: "confirmed",
      })
    )
      return void res
        .status(409)
        .json({ message: "This slot is already booked" });

    const tranId = new ObjectId().toString();
    const amountCents = Math.round((a.fee / BDT_PER_USD) * 100);
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      customer_email: user.email,
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: "usd",
            unit_amount: amountCents,
            product_data: {
              name: `Consultation with ${a.doctorName}`,
              description: `${a.date} at ${a.startTime}`,
            },
          },
        },
      ],
      metadata: { tranId, appointmentId: id, patientId: user.sub },
      success_url: `${process.env.CLIENT_URL}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${process.env.CLIENT_URL}/payment/cancel`,
    });

    await payments.insertOne({
      tranId,
      sessionId: session.id,
      appointmentId: id,
      patientId: user.sub,
      amount: a.fee,
      amountCents,
      status: "unpaid",
      createdAt: new Date(),
    });
    res.json({ url: session.url });
  } catch (err) {
    console.log("Stripe error:", err);
    res.status(500).json({ message: "Could not start payment" });
  }
});

router.post("/payment/confirm", requireRole("patient"), async (req, res) => {
  try {
    const session = await stripe.checkout.sessions.retrieve(
      String(req.body.sessionId ?? ""),
    );
    const payment = await payments.findOne({
      sessionId: session.id,
      patientId: res.locals.user.sub,
    });
    if (
      !payment ||
      session.payment_status !== "paid" ||
      session.amount_total !== payment.amountCents
    )
      return void res.status(400).json({ status: "failed" });
    if (payment.status === "paid") return void res.json({ status: "paid" });

    // একই payment দুইবার process হওয়া আটকাতে
    const claimed = await payments.findOneAndUpdate(
      { _id: payment._id, status: "unpaid" },
      { $set: { status: "processing" } },
    );
    if (!claimed) return void res.json({ status: payment.status });

    let status = "paid";
    try {
      const r = await appointments.updateOne(
        { _id: new ObjectId(payment.appointmentId), status: "pending" },
        {
          $set: {
            status: "confirmed",
            paymentStatus: "paid",
            transactionId: payment.tranId,
            paidAt: new Date(),
          },
        },
      );
      if (!r.modifiedCount) status = "refunded";
    } catch (e: any) {
      if (e.code !== 11000) throw e;
      status = "refunded"; // অন্য কেউ আগে slot-টা নিয়েছে
    }
    if (status === "refunded" && typeof session.payment_intent === "string")
      await stripe.refunds.create({ payment_intent: session.payment_intent });

    await payments.updateOne(
      { _id: payment._id },
      { $set: { status, paidAt: new Date() } },
    );
    res.json({ status });
  } catch (err) {
    console.log("Confirm error:", err);
    res.status(500).json({ status: "failed" });
  }
});

export default router;
