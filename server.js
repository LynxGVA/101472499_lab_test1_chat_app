require("dotenv").config();

const path = require("path");
const express = require("express");
const http = require("http");
const cors = require("cors");
const bcrypt = require("bcryptjs");
const mongoose = require("mongoose");

const User = require("./models/User");
const GroupMessage = require("./models/GroupMessage");
const PrivateMessage = require("./models/PrivateMessage");

const app = express();
const server = http.createServer(app);
const io = require("socket.io")(server);

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use("/view", express.static(path.join(__dirname, "view")));

const ROOMS = ["devops", "cloud computing", "covid19", "sports", "nodeJS"];
const nowString = () => new Date().toISOString();

mongoose
  .connect(process.env.MONGO_URI)
  .then(() => console.log("MongoDB connected"))
  .catch((e) => console.log("Mongo error:", e.message));

app.get("/", (req, res) => res.redirect("/view/login.html"));

app.post("/api/signup", async (req, res) => {
  try {
    const { username, firstname, lastname, password } = req.body;
    if (!username || !firstname || !lastname || !password) {
      return res.status(400).json({ ok: false, message: "Fill all fields" });
    }

    const exists = await User.findOne({ username });
    if (exists) return res.status(400).json({ ok: false, message: "Username already exists" });

    const hashed = await bcrypt.hash(password, 10);

    await User.create({
      username,
      firstname,
      lastname,
      password: hashed,
      createon: nowString()
    });

    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ ok: false, message: e.message });
  }
});

app.post("/api/login", async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ ok: false, message: "Fill all fields" });
    }

    const user = await User.findOne({ username });
    if (!user) return res.status(401).json({ ok: false, message: "Invalid login" });

    const ok = await bcrypt.compare(password, user.password);
    if (!ok) return res.status(401).json({ ok: false, message: "Invalid login" });

    res.json({ ok: true, username: user.username });
  } catch (e) {
    res.status(500).json({ ok: false, message: e.message });
  }
});

app.get("/api/users", async (req, res) => {
  const users = await User.find({}, { username: 1, _id: 0 }).sort({ username: 1 });
  res.json({ users: users.map((u) => u.username) });
});

app.get("/api/messages/group/:room", async (req, res) => {
  const room = req.params.room;
  const msgs = await GroupMessage.find({ room }).sort({ _id: 1 }).limit(200);
  res.json({ messages: msgs });
});

app.get("/api/messages/private", async (req, res) => {
  const { a, b } = req.query;
  if (!a || !b) return res.json({ messages: [] });

  const msgs = await PrivateMessage.find({
    $or: [
      { from_user: a, to_user: b },
      { from_user: b, to_user: a }
    ]
  }).sort({ _id: 1 }).limit(200);

  res.json({ messages: msgs });
});

io.on("connection", (socket) => {
  socket.on("register", (username) => {
    socket.username = username || null;
  });

  socket.on("joinRoom", (room) => {
    if (!socket.username) return;
    if (!ROOMS.includes(room)) return;

    if (socket.room) socket.leave(socket.room);
    socket.room = room;
    socket.join(room);

    socket.emit("joinedRoom", room);
  });

  socket.on("leaveRoom", () => {
    if (!socket.room) return;
    socket.leave(socket.room);
    socket.room = null;
    socket.emit("leftRoom");
  });

  socket.on("typingRoom", () => {
    if (!socket.username || !socket.room) return;
    socket.to(socket.room).emit("roomTyping", { from_user: socket.username });
  });

  socket.on("sendRoomMessage", async (text) => {
    if (!socket.username || !socket.room) return;
    if (!text || !text.trim()) return;

    const msg = {
      from_user: socket.username,
      room: socket.room,
      message: text.trim(),
      date_sent: nowString()
    };

    await GroupMessage.create(msg);
    io.to(socket.room).emit("roomMessage", msg);
  });

  socket.on("typingPrivate", ({ to_user }) => {
    if (!socket.username || !to_user) return;
    socket.broadcast.emit("privateTyping", { from_user: socket.username, to_user });
  });

  socket.on("sendPrivateMessage", async ({ to_user, message }) => {
    if (!socket.username || !to_user) return;
    if (!message || !message.trim()) return;

    const msg = {
      from_user: socket.username,
      to_user,
      message: message.trim(),
      date_sent: nowString()
    };

    await PrivateMessage.create(msg);
    io.emit("privateMessage", msg);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log("Server running on", PORT));

