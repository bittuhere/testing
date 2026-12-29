/**
 * Render Node.js + Socket.IO Real-Time Server for Arcade Hub by Bittuhere
 * -----------------------------------------------------------------------
 * Handles real-time chat, online/in-game presence, and self-ping health endpoint
 * to prevent Render free-tier instance sleeping (10-14 min auto pings).
 */

const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');

const app = express();
app.use(cors({ origin: '*' }));
app.use(express.json());

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST']
  },
  pingInterval: 25000,
  pingTimeout: 60000
});

// In-memory presence map: userId -> { socketId, username, status, server, lastActive }
const onlineUsers = new Map();

// 1. Health check & keep-alive endpoint
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    uptime: process.uptime(),
    onlineCount: onlineUsers.size,
    timestamp: Date.now()
  });
});

// 2. Socket.IO Real-Time Logic
io.use((socket, next) => {
  const token = socket.handshake.auth.token || socket.handshake.query.token;
  if (!token) {
    // Allow anonymous / guest connection for testing
    socket.userId = 'guest_' + Math.random().toString(36).substring(2, 8);
    socket.username = 'ArcadeGuest';
  } else {
    socket.userId = token;
    socket.username = socket.handshake.auth.username || 'ArcadePlayer';
  }
  next();
});

io.on('connection', (socket) => {
  const userId = socket.userId;
  console.log(`User connected: ${userId} (${socket.username})`);

  onlineUsers.set(userId, {
    socketId: socket.id,
    userId: userId,
    username: socket.username,
    status: 'online',
    server: null,
    singleplayer: false,
    lastActive: Date.now()
  });

  // Broadcast presence to all connected sockets
  io.emit('presence_update', {
    userId: userId,
    username: socket.username,
    status: 'online'
  });

  // Handle in-game state changes (e.g. joined server / world)
  socket.on('set_presence', (data) => {
    const user = onlineUsers.get(userId);
    if (user) {
      user.status = data.status || 'online';
      user.server = data.server || null;
      user.singleplayer = !!data.singleplayer;
      user.lastActive = Date.now();
      io.emit('presence_update', user);
    }
  });

  // Handle direct messaging
  socket.on('send_message', (data) => {
    const { targetUserId, message } = data;
    const recipient = onlineUsers.get(targetUserId);

    const packet = {
      senderId: userId,
      senderUsername: socket.username,
      message: message,
      timestamp: Date.now()
    };

    if (recipient) {
      io.to(recipient.socketId).emit('receive_message', packet);
    }
    // Echo back to sender
    socket.emit('message_sent', packet);
  });

  // Handle disconnect
  socket.on('disconnect', () => {
    console.log(`User disconnected: ${userId}`);
    onlineUsers.delete(userId);
    io.emit('presence_update', {
      userId: userId,
      username: socket.username,
      status: 'offline',
      lastSeenMs: Date.now()
    });
  });
});

// Self-ping interval every 12 minutes to keep Render free instance awake
const RENDER_URL = process.env.RENDER_EXTERNAL_URL || 'http://localhost:3000';
setInterval(() => {
  if (RENDER_URL.includes('onrender.com')) {
    http.get(`${RENDER_URL}/health`, (res) => {
      console.log(`Keep-alive ping sent to ${RENDER_URL}/health: ${res.statusCode}`);
    }).on('error', (err) => {
      console.error('Keep-alive ping error:', err.message);
    });
  }
}, 12 * 60 * 1000);

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Arcade Hub Real-Time Server running on port ${PORT}`);
});
