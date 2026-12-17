import "dotenv/config";
import { client, db } from "./db.js";

// শুধু seed করা doctor (যাদের userId নেই)
const doctors = await db
  .collection("doctors")
  .find({ userId: { $exists: false } })
  .toArray();

for (const d of doctors) {
  for (let day = 1; day <= 3; day++) {
    const date = new Date(Date.now() + day * 86400000).toLocaleDateString(
      "en-CA",
      { timeZone: "Asia/Dhaka" },
    );
    const key = { doctorId: String(d._id), date, startTime: "17:00" };
    await db
      .collection("slots")
      .updateOne(
        key,
        {
          $setOnInsert: {
            doctorName: d.name,
            clinic: "CareSync Clinic",
            endTime: "17:30",
            fee: d.fee,
            mode: "online",
          },
        },
        { upsert: true },
      );
  }
}

console.log("Slots added");
await client.close();
