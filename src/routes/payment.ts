import express, { Router } from "express";
import { ObjectId } from "mongodb";
import SSLCommerzPayment from "sslcommerz-lts";
import { db } from "../db.js";
import { requireRole } from "../middleware/auth.js";

const router = Router();
const appointments = db.collection("appointments");
const payments = db.collection("payments");
const gateway = () =>
  new SSLCommerzPayment(
    process.env.SSL_STORE_ID,
    process.env.SSL_STORE_PASSWORD,
    false,
  );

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
    await payments.insertOne({
      tranId,
      appointmentId: id,
      patientId: user.sub,
      amount: a.fee,
      status: "unpaid",
      createdAt: new Date(),
    });

    const api = `${process.env.SERVER_URL}/api/payment`;
    const data = await gateway().init({
      total_amount: a.fee,
      currency: "BDT",
      tran_id: tranId,
      success_url: `${api}/success`,
      fail_url: `${api}/fail`,
      cancel_url: `${api}/cancel`,
      shipping_method: "NO",
      product_name: "Consultation",
      product_category: "Healthcare",
      product_profile: "non-physical-goods",
      cus_name: user.name,
      cus_email: user.email,
      cus_add1: "Dhaka",
      cus_city: "Dhaka",
      cus_country: "Bangladesh",
      cus_phone: "01700000000",
    });
    if (!data?.GatewayPageURL)
      return void res.status(502).json({ message: "Payment gateway error" });
    res.json({ url: data.GatewayPageURL });
  } catch {
    res.status(500).json({ message: "Could not start payment" });
  }
});

const form = express.urlencoded({ extended: true });
const back = (result: string) => `${process.env.CLIENT_URL}/payment/${result}`;

router.post("/payment/success", form, async (req, res) => {
  try {
    const check = await gateway().validate({ val_id: req.body.val_id });
    const payment = await payments.findOne({ tranId: String(check.tran_id) });
    if (
      !["VALID", "VALIDATED"].includes(check.status) ||
      !payment ||
      Number(check.amount) !== payment.amount
    )
      return res.redirect(303, back("fail"));
    if (payment.status === "paid") return res.redirect(303, back("success"));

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
      if (!r.modifiedCount) status = "refund-needed";
    } catch (e: any) {
      if (e.code !== 11000) throw e;
      status = "refund-needed"; // অন্য কেউ আগে slot-টা নিয়েছে
    }
    await payments.updateOne(
      { _id: payment._id },
      { $set: { status, paidAt: new Date() } },
    );
    res.redirect(303, back(status === "paid" ? "success" : "fail"));
  } catch {
    res.redirect(303, back("fail"));
  }
});

router.post("/payment/fail", (_req, res) => res.redirect(303, back("fail")));
router.post("/payment/cancel", (_req, res) =>
  res.redirect(303, back("cancel")),
);

export default router;
