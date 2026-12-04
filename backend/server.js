require("dotenv").config();
const express = require("express");
const cors = require("cors");
const connectDB = require("./config/db");

const app = express();

connectDB();

app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Private-Network", "true");
  next();
});

app.use(
  cors({
    origin: [
      /^http:\/\/localhost(:\d+)?$/,
      /^http:\/\/127\.0\.0\.1(:\d+)?$/,
      /\.vercel\.app$/,
      /\.onrender\.com$/,
      "http://10.211.180.187:3000",
    ],
  })
);

app.use(express.json({ limit: "25mb" }));

app.use("/api/auth", require("./routes/authRoutes"));
app.use("/api/biometrics", require("./routes/biometricRoutes"));

app.get("/", (req, res) => {
  res.json({ status: "Attende-X Auth & Biometrics Server Running" });
});

const APP_PORT = process.env.PORT || 5000;
app.listen(APP_PORT, () => console.log(`Server running on port ${APP_PORT}`));
