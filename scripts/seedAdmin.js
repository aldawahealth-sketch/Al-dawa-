import dotenv from "dotenv";
import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import { DEFAULT_ADMIN_PASSWORDS } from "../utils/secrets.js";
import User from "../models/User.js";
dotenv.config();
try {
  if (!process.env.MONGO_URI || !process.env.ADMIN_EMAIL || !process.env.ADMIN_PASSWORD || !process.env.JWT_SECRET)
    throw new Error("Set MONGO_URI, JWT_SECRET, ADMIN_EMAIL and ADMIN_PASSWORD in .env");
  if (process.env.NODE_ENV === "production" && DEFAULT_ADMIN_PASSWORDS.includes(process.env.ADMIN_PASSWORD))
    throw new Error("ADMIN_PASSWORD is a known default — set a unique password");
  await mongoose.connect(process.env.MONGO_URI);
  const email = process.env.ADMIN_EMAIL.toLowerCase();
  let admin = await User.findOne({ email });
  if (admin) {
    console.log("Admin already exists:", email);
  } else {
    admin = await User.create({
      name: process.env.ADMIN_NAME || "AL DAWA Admin", email,
      password: await bcrypt.hash(process.env.ADMIN_PASSWORD, 12), role: "admin",
      mustChangePassword: process.env.NODE_ENV === "production"
    });
    console.log("Admin created:", admin.email);
  }
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
