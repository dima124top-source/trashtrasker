const { createServer } = require('node:http');
const express = require('express');
const { Server } = require('socket.io');

const app = express();
const server = createServer(app);
const io = new Server(server);
const port = Number(process.env.PORT ?? 5000);
const host = process.env.HOST ?? '127.0.0.1';

app.get('/health', (_request, response) => {
  response.json({ status: 'ok' });
});

io.on('connection', (socket) => {
  console.log('Socket.IO client connected:', socket.id);
});

server.listen(port, host, () => {
  console.log(`TrashTracker listening on http://${host}:${port}`);
});
