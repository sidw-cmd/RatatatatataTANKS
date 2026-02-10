const canvas = document.getElementById("c");
const ctx = canvas.getContext("2d");
const statusEl = document.getElementById("status");

let myId = null;
let world = { w: canvas.width, h: canvas.height };
let players = [];
let bullets = [];

const keys = { up:false, down:false, left:false, right:false };
let mouse = { x: canvas.width/2, y: canvas.height/2 };
let shootHeld = false;

function wsUrl() {
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${location.host}`;
}

const ws = new WebSocket(wsUrl());

ws.addEventListener("open", () => {
  statusEl.textContent = "Онлайн: подключено ✅";
});

ws.addEventListener("close", () => {
  statusEl.textContent = "Оффлайн: соединение закрыто ❌";
});

ws.addEventListener("message", (ev) => {
  let msg;
  try { msg = JSON.parse(ev.data); } catch { return; }

  if (msg.type === "welcome") {
    myId = msg.id;
    world = msg.world || world;
    canvas.width = world.w;
    canvas.height = world.h;
    statusEl.textContent = `Ты в игре. ID: ${myId}`;
  }

  if (msg.type === "state") {
    world = msg.world || world;
    players = msg.players || [];
    bullets = msg.bullets || [];
  }
});

// --- Управление ---
window.addEventListener("keydown", (e) => {
  if (e.code === "KeyW") keys.up = true;
  if (e.code === "KeyS") keys.down = true;
  if (e.code === "KeyA") keys.left = true;
  if (e.code === "KeyD") keys.right = true;
  if (e.code === "Space") shootHeld = true;
});

window.addEventListener("keyup", (e) => {
  if (e.code === "KeyW") keys.up = false;
  if (e.code === "KeyS") keys.down = false;
  if (e.code === "KeyA") keys.left = false;
  if (e.code === "KeyD") keys.right = false;
  if (e.code === "Space") shootHeld = false;
});

canvas.addEventListener("mousemove", (e) => {
  const r = canvas.getBoundingClientRect();
  mouse.x = (e.clientX - r.left) * (canvas.width / r.width);
  mouse.y = (e.clientY - r.top) * (canvas.height / r.height);
});

canvas.addEventListener("mousedown", () => shootHeld = true);
window.addEventListener("mouseup", () => shootHeld = false);

// --- Отправка инпута на сервер (20 раз/сек) ---
setInterval(() => {
  if (ws.readyState !== WebSocket.OPEN) return;

  const me = players.find(p => p.id === myId);
  const px = me ? me.x : canvas.width/2;
  const py = me ? me.y : canvas.height/2;

  const angle = Math.atan2(mouse.y - py, mouse.x - px);

  ws.send(JSON.stringify({
    type: "input",
    up: keys.up,
    down: keys.down,
    left: keys.left,
    right: keys.right,
    angle,
    shoot: !!shootHeld
  }));
}, 50);

// --- Рендер ---
function drawTank(p) {
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(p.a);

  ctx.fillStyle = (p.id === myId) ? "#2fe36a" : "#e1b84c";
  ctx.fillRect(-18, -14, 36, 28);

  ctx.fillStyle = "#cfcfcf";
  ctx.fillRect(-10, -10, 20, 20);

  ctx.fillStyle = "#cfcfcf";
  ctx.fillRect(0, -3, 24, 6);

  ctx.restore();

  const w = 36, h = 6;
  const hp01 = Math.max(0, Math.min(1, p.hp / 100));
  ctx.fillStyle = "rgba(0,0,0,0.5)";
  ctx.fillRect(p.x - w/2, p.y - 30, w, h);
  ctx.fillStyle = "#58d26b";
  ctx.fillRect(p.x - w/2, p.y - 30, w * hp01, h);

  ctx.fillStyle = "#ddd";
  ctx.font = "12px system-ui, Arial";
  ctx.fillText(`${p.id} (${p.score})`, p.x - 16, p.y + 42);
}

function drawBullet(b) {
  ctx.beginPath();
  ctx.arc(b.x, b.y, 3, 0, Math.PI * 2);
  ctx.fillStyle = "#ff5a5a";
  ctx.fill();
}

function drawGrid() {
  ctx.strokeStyle = "rgba(255,255,255,0.06)";
  ctx.lineWidth = 1;
  for (let x = 0; x <= canvas.width; x += 50) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, canvas.height); ctx.stroke();
  }
  for (let y = 0; y <= canvas.height; y += 50) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(canvas.width, y); ctx.stroke();
  }
}

function loop() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  drawGrid();
  for (const b of bullets) drawBullet(b);
  for (const p of players) drawTank(p);
  requestAnimationFrame(loop);
}
loop();
