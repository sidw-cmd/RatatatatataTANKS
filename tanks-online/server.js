const http = require("http");
const fs = require("fs");
const path = require("path");
const WebSocket = require("ws");

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, "public");

function serveFile(req, res) {
  let filePath = req.url === "/" ? "/index.html" : req.url;
  filePath = path.normalize(filePath).replace(/^(\.\.[/\\])+/, ""); // защита от path traversal
  const absPath = path.join(PUBLIC_DIR, filePath);

  // Разрешаем только файлы из public
  if (!absPath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  fs.readFile(absPath, (err, data) => {
    if (err) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    const ext = path.extname(absPath).toLowerCase();
    const contentType =
      ext === ".html" ? "text/html" :
      ext === ".js" ? "application/javascript" :
      ext === ".css" ? "text/css" :
      "application/octet-stream";

    res.writeHead(200, { "Content-Type": contentType });
    res.end(data);
  });
}

const server = http.createServer(serveFile);
const wss = new WebSocket.Server({ server });

// --- Игровое состояние на сервере ---
const TICK_RATE = 20; // 20 раз/сек
const DT = 1 / TICK_RATE;
const WORLD_W = 900;
const WORLD_H = 600;

const players = new Map(); // id -> {id,x,y,a,vx,vy,hp,score,lastShot}
const bullets = new Map(); // bid -> {id,owner,x,y,vx,vy,life}
let nextPlayerId = 1;
let nextBulletId = 1;

function rand(min, max) {
  return Math.random() * (max - min) + min;
}

function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v));
}

function broadcast(obj) {
  const msg = JSON.stringify(obj);
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) client.send(msg);
  }
}

function send(ws, obj) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj));
}

// --- Физика/логика ---
function step() {
  // игроки двигаются
  for (const p of players.values()) {
    p.x = clamp(p.x + p.vx * DT, 20, WORLD_W - 20);
    p.y = clamp(p.y + p.vy * DT, 20, WORLD_H - 20);
  }

  // пули
  for (const b of bullets.values()) {
    b.x += b.vx * DT;
    b.y += b.vy * DT;
    b.life -= DT;

    // удаляем по времени жизни или если вылетела
    if (b.life <= 0 || b.x < -50 || b.y < -50 || b.x > WORLD_W + 50 || b.y > WORLD_H + 50) {
      bullets.delete(b.id);
      continue;
    }

    // попадания (простая круговая коллизия)
    for (const p of players.values()) {
      if (p.id === b.owner) continue;
      const dx = p.x - b.x;
      const dy = p.y - b.y;
      const dist2 = dx * dx + dy * dy;
      const hitR = 18; // радиус танка
      if (dist2 <= hitR * hitR) {
        // урон
        p.hp -= 25;
        bullets.delete(b.id);

        if (p.hp <= 0) {
          // начисление очка убийце
          const killer = players.get(b.owner);
          if (killer) killer.score += 1;

          // респаун
          p.hp = 100;
          p.x = rand(60, WORLD_W - 60);
          p.y = rand(60, WORLD_H - 60);
          p.vx = 0; p.vy = 0;
        }
        break;
      }
    }
  }

  // отправляем состояние
  broadcast({
    type: "state",
    world: { w: WORLD_W, h: WORLD_H },
    players: Array.from(players.values()).map(p => ({
      id: p.id, x: p.x, y: p.y, a: p.a, hp: p.hp, score: p.score
    })),
    bullets: Array.from(bullets.values()).map(b => ({
      id: b.id, x: b.x, y: b.y
    }))
  });
}

setInterval(step, 1000 / TICK_RATE);

// --- WebSocket ---
wss.on("connection", (ws) => {
  const id = nextPlayerId++;
  const player = {
    id,
    x: rand(60, WORLD_W - 60),
    y: rand(60, WORLD_H - 60),
    a: 0,
    vx: 0,
    vy: 0,
    hp: 100,
    score: 0,
    lastShot: 0
  };
  players.set(id, player);

  send(ws, { type: "welcome", id, world: { w: WORLD_W, h: WORLD_H } });

  ws.on("message", (buf) => {
    let msg;
    try { msg = JSON.parse(buf.toString()); } catch { return; }

    const p = players.get(id);
    if (!p) return;

    if (msg.type === "input") {
      // ожидаем: {up,down,left,right,angle,shoot}
      const speed = 180; // px/sec
      const up = !!msg.up, down = !!msg.down, left = !!msg.left, right = !!msg.right;

      let vx = 0, vy = 0;
      if (up) vy -= 1;
      if (down) vy += 1;
      if (left) vx -= 1;
      if (right) vx += 1;

      // нормализация диагонали
      const len = Math.hypot(vx, vy);
      if (len > 0) { vx /= len; vy /= len; }

      p.vx = vx * speed;
      p.vy = vy * speed;

      if (typeof msg.angle === "number") p.a = msg.angle;

      // стрельба (сервер решает, можно ли)
      if (msg.shoot) {
        const now = Date.now();
        const cooldownMs = 220;
        if (now - p.lastShot >= cooldownMs) {
          p.lastShot = now;
          const bid = nextBulletId++;
          const bulletSpeed = 420;

          // старт из "дуло"
          const ox = Math.cos(p.a) * 22;
          const oy = Math.sin(p.a) * 22;

          bullets.set(bid, {
            id: bid,
            owner: p.id,
            x: p.x + ox,
            y: p.y + oy,
            vx: Math.cos(p.a) * bulletSpeed,
            vy: Math.sin(p.a) * bulletSpeed,
            life: 2.2
          });
        }
      }
    }
  });

  ws.on("close", () => {
    players.delete(id);
  });
});

server.listen(PORT, () => {
  console.log(`Server running: http://localhost:${PORT}`);
});
