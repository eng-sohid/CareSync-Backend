import "dotenv/config";
import { client, db } from "./db.js";

const rows: [string, string, string, number, number][] = [
  ["Dr. Farhana Rahman", "Cardiology", "Dhaka", 1200, 4.9],
  ["Dr. Tanvir Ahmed", "Neurology", "Dhaka", 1500, 4.8],
  ["Dr. Nusrat Jahan", "Pediatrics", "Chattogram", 800, 4.9],
  ["Dr. Imran Hossain", "Dermatology", "Sylhet", 900, 4.7],
  ["Dr. Sabrina Karim", "Orthopedics", "Rajshahi", 1000, 4.6],
  ["Dr. Mahmud Hasan", "General Medicine", "Khulna", 600, 4.8],
];

await db.collection("doctors").deleteMany({});
await db.collection("doctors").insertMany(
  rows.map(([name, department, location, fee, rating]) => ({
    name,
    department,
    location,
    fee,
    rating,
    verified: true,
  })),
);
console.log("Seeded");
await client.close();
