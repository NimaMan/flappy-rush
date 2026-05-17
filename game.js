(() => {
  "use strict";

  const canvas = document.getElementById("game");
  const ctx = canvas.getContext("2d");
  const panel = document.querySelector(".game-panel");
  const overlay = document.getElementById("overlay");
  const startButton = document.getElementById("startButton");
  const statusLabel = document.getElementById("status");
  const message = document.getElementById("message");
  const scoreEl = document.getElementById("score");
  const bestEl = document.getElementById("best");
  const coinsEl = document.getElementById("coins");
  const toast = document.getElementById("toast");

  const WORLD = { width: 432, height: 768, ground: 92 };
  const STORAGE_KEY = "flappy-rush-state-v1";
  const COLORS = {
    ink: "#17202a",
    pipe: "#23b26d",
    pipeDark: "#148952",
    pipeLight: "#78df72",
    bird: "#ffd63d",
    birdWing: "#ff8e49",
    beak: "#ff6f3c",
    cloud: "rgba(255,255,255,0.86)",
    hill: "#8ed65d",
    hillFar: "#62c5a0",
    dirt: "#c98143",
    grass: "#37b760",
    coin: "#ffc33d",
    danger: "#ff5d4d"
  };

  const state = {
    mode: "ready",
    width: WORLD.width,
    height: WORLD.height,
    scale: 1,
    dpr: 1,
    lastTime: 0,
    elapsed: 0,
    score: 0,
    coins: 0,
    best: 0,
    bestCoins: 0,
    streak: 0,
    multiplier: 1,
    runStartedAt: 0,
    runId: 0,
    speed: 176,
    pipeCount: 0,
    spawnTimer: 0,
    shake: 0,
    flash: 0,
    toastTimer: 0,
    overlayTimer: 0,
    medal: "",
    audio: null,
    muted: false,
    bird: null,
    pipes: [],
    particles: [],
    clouds: [],
    groundOffset: 0,
    hillOffset: 0,
    farHillOffset: 0
  };

  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const lerp = (a, b, t) => a + (b - a) * t;
  const rand = (min, max) => min + Math.random() * (max - min);

  function loadState() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
      state.best = Number(saved.best || 0);
      state.bestCoins = Number(saved.coins || 0);
    } catch {
      state.best = 0;
      state.bestCoins = 0;
    }
    bestEl.textContent = state.best;
    coinsEl.textContent = state.bestCoins;
  }

  function saveState() {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ best: state.best, coins: state.bestCoins })
    );
  }

  function resize() {
    const rect = panel.getBoundingClientRect();
    state.width = rect.width;
    state.height = rect.height;
    state.scale = Math.min(state.width / WORLD.width, state.height / WORLD.height);
    state.dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(state.width * state.dpr);
    canvas.height = Math.floor(state.height * state.dpr);
    ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
  }

  function worldX(x) {
    return (state.width - WORLD.width * state.scale) / 2 + x * state.scale;
  }

  function worldY(y) {
    return (state.height - WORLD.height * state.scale) / 2 + y * state.scale;
  }

  function toWorldPoint(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (clientX - rect.left - (state.width - WORLD.width * state.scale) / 2) / state.scale,
      y: (clientY - rect.top - (state.height - WORLD.height * state.scale) / 2) / state.scale
    };
  }

  function drawInWorld(fn) {
    const ox = (state.width - WORLD.width * state.scale) / 2;
    const oy = (state.height - WORLD.height * state.scale) / 2;
    ctx.save();
    ctx.translate(ox, oy);
    ctx.scale(state.scale, state.scale);
    fn();
    ctx.restore();
  }

  function ensureAudio() {
    if (state.audio) return state.audio;
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return null;
    state.audio = new AudioContext();
    return state.audio;
  }

  function beep(type) {
    const audio = ensureAudio();
    if (!audio || state.muted) return;
    if (audio.state === "suspended") audio.resume();

    const now = audio.currentTime;
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    oscillator.connect(gain);
    gain.connect(audio.destination);

    const settings = {
      flap: [440, 620, 0.055, "triangle", 0.05],
      score: [660, 900, 0.09, "sine", 0.06],
      coin: [920, 1280, 0.12, "square", 0.035],
      perfect: [780, 1220, 0.16, "sine", 0.055],
      crash: [180, 70, 0.28, "sawtooth", 0.08]
    }[type];

    if (!settings) return;
    const [from, to, length, wave, volume] = settings;
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(from, now);
    oscillator.frequency.exponentialRampToValueAtTime(Math.max(20, to), now + length);
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + length);
    oscillator.start(now);
    oscillator.stop(now + length + 0.02);
  }

  function makeBird() {
    return {
      x: 112,
      y: WORLD.height * 0.43,
      radius: 18,
      vy: 0,
      angle: 0,
      flap: 0,
      trail: []
    };
  }

  function seedClouds() {
    state.clouds = Array.from({ length: 7 }, (_, index) => ({
      x: index * 86 + rand(-12, 22),
      y: rand(64, 264),
      w: rand(48, 96),
      speed: rand(7, 18)
    }));
  }

  function resetRun() {
    state.mode = "playing";
    state.score = 0;
    state.coins = 0;
    state.streak = 0;
    state.multiplier = 1;
    state.elapsed = 0;
    state.runId += 1;
    state.runStartedAt = performance.now();
    state.speed = 166;
    state.pipeCount = 0;
    state.spawnTimer = 0.92;
    state.shake = 0;
    state.flash = 0;
    clearTimeout(state.overlayTimer);
    state.medal = "";
    state.pipes = [];
    state.particles = [];
    state.bird = makeBird();
    scoreEl.textContent = "0";
    coinsEl.textContent = state.bestCoins;
    hideOverlay();
    showToast("Go");
  }

  function hideOverlay() {
    overlay.classList.add("hidden");
  }

  function showOverlay(status, text, buttonText = "Play Again") {
    statusLabel.textContent = status;
    message.textContent = text;
    startButton.textContent = buttonText;
    overlay.classList.remove("hidden");
  }

  function showToast(text) {
    toast.textContent = text;
    toast.classList.add("show");
    state.toastTimer = 1.05;
  }

  function flap() {
    if (state.mode === "ready") {
      resetRun();
      beep("flap");
      return;
    }
    if (state.mode === "gameover") {
      resetRun();
      beep("flap");
      return;
    }
    if (state.mode !== "playing") return;

    const bird = state.bird;
    bird.vy = -342;
    bird.flap = 1;
    state.flash = Math.max(state.flash, 0.12);
    addBurst(bird.x - 8, bird.y + 10, "#fff6a6", 5, 80);
    beep("flap");
  }

  function spawnPipe() {
    const progress = clamp(state.elapsed / 55, 0, 1);
    const openingEase = clamp(state.pipeCount / 5, 0, 1);
    const gap = lerp(244, lerp(184, 138, progress), openingEase);
    const minCenter = 142 + gap / 2;
    const maxCenter = WORLD.height - WORLD.ground - 76 - gap / 2;
    const wave = Math.sin(state.elapsed * 1.4) * 36;
    const openingCenter = WORLD.height * 0.44 + Math.sin(state.pipeCount) * 34;
    const center = state.pipeCount < 3
      ? clamp(openingCenter, minCenter, maxCenter)
      : clamp(rand(minCenter, maxCenter) + wave, minCenter, maxCenter);
    const pipe = {
      x: WORLD.width + 46,
      w: 76,
      gap,
      center,
      scored: false,
      perfectChecked: false,
      coin: {
        x: WORLD.width + 46 + 38,
        y: center + rand(-gap * 0.24, gap * 0.24),
        r: 9,
        taken: false,
        spin: rand(0, Math.PI * 2)
      }
    };
    state.pipes.push(pipe);
    state.pipeCount += 1;
  }

  function addBurst(x, y, color, count, power) {
    for (let i = 0; i < count; i += 1) {
      const angle = rand(0, Math.PI * 2);
      const speed = rand(power * 0.35, power);
      state.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: rand(2.5, 6),
        life: rand(0.35, 0.75),
        maxLife: 0,
        color
      });
    }
    for (const particle of state.particles) {
      if (!particle.maxLife) particle.maxLife = particle.life;
    }
  }

  function update(dt) {
    state.elapsed += dt;
    state.groundOffset = (state.groundOffset + state.speed * dt) % 48;
    state.hillOffset = (state.hillOffset + state.speed * 0.22 * dt) % 320;
    state.farHillOffset = (state.farHillOffset + state.speed * 0.12 * dt) % 360;
    state.shake = Math.max(0, state.shake - dt * 16);
    state.flash = Math.max(0, state.flash - dt);

    if (state.toastTimer > 0) {
      state.toastTimer -= dt;
      if (state.toastTimer <= 0) toast.classList.remove("show");
    }

    for (const cloud of state.clouds) {
      cloud.x -= cloud.speed * dt;
      if (cloud.x + cloud.w < -12) {
        cloud.x = WORLD.width + rand(30, 110);
        cloud.y = rand(58, 250);
        cloud.w = rand(48, 96);
      }
    }

    updateParticles(dt);
    if (state.mode !== "playing") return;

    state.speed = Math.min(286, 166 + state.elapsed * 1.58 + state.score * 1.15);
    state.spawnTimer -= dt;
    if (state.spawnTimer <= 0) {
      spawnPipe();
      state.spawnTimer = Math.max(1.05, 1.48 - state.elapsed * 0.006);
    }

    const bird = state.bird;
    bird.vy += 970 * dt;
    bird.y += bird.vy * dt;
    bird.angle = clamp(bird.vy / 520, -0.62, 1.1);
    bird.flap = Math.max(0, bird.flap - dt * 7);
    bird.trail.push({ x: bird.x - 14, y: bird.y + 8, life: 0.36 });
    if (bird.trail.length > 12) bird.trail.shift();
    for (const puff of bird.trail) puff.life -= dt;
    bird.trail = bird.trail.filter((puff) => puff.life > 0);

    for (const pipe of state.pipes) {
      pipe.x -= state.speed * dt;
      pipe.coin.x = pipe.x + pipe.w / 2;
      pipe.coin.spin += dt * 8;

      if (!pipe.scored && pipe.x + pipe.w < bird.x - bird.radius) {
        pipe.scored = true;
        scorePipe(pipe);
      }

      if (!pipe.coin.taken && circleHit(bird.x, bird.y, bird.radius * 0.85, pipe.coin.x, pipe.coin.y, pipe.coin.r + 3)) {
        takeCoin(pipe.coin);
      }
    }

    state.pipes = state.pipes.filter((pipe) => pipe.x + pipe.w > -40);

    if (bird.y - bird.radius < 0) {
      bird.y = bird.radius;
      bird.vy = Math.max(0, bird.vy);
    }

    if (bird.y + bird.radius > WORLD.height - WORLD.ground || hitPipe()) {
      crash();
    }
  }

  function updateParticles(dt) {
    for (const particle of state.particles) {
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += 260 * dt;
      particle.life -= dt;
    }
    state.particles = state.particles.filter((particle) => particle.life > 0);
  }

  function scorePipe(pipe) {
    const bird = state.bird;
    const centerDelta = Math.abs(bird.y - pipe.center);
    const perfect = centerDelta < 18;
    const close = centerDelta < 36;

    state.streak = perfect ? state.streak + 1 : close ? Math.max(1, state.streak) : 0;
    state.multiplier = clamp(1 + Math.floor(state.streak / 3), 1, 5);

    let add = state.multiplier;
    if (perfect) add += 1;
    state.score += add;
    scoreEl.textContent = state.score;

    if (state.score > state.best) {
      state.best = state.score;
      bestEl.textContent = state.best;
      saveState();
    }

    if (perfect) {
      showToast(`Perfect +${add}  x${state.multiplier}`);
      addBurst(bird.x + 8, bird.y, "#ffffff", 12, 130);
      beep("perfect");
    } else if (state.multiplier > 1) {
      showToast(`Streak x${state.multiplier}`);
      beep("score");
    } else {
      beep("score");
    }
  }

  function takeCoin(coin) {
    coin.taken = true;
    state.coins += 1;
    state.score += state.multiplier;
    state.bestCoins += 1;
    scoreEl.textContent = state.score;
    coinsEl.textContent = state.bestCoins;
    if (state.score > state.best) {
      state.best = state.score;
      bestEl.textContent = state.best;
    }
    saveState();
    showToast(`Coin +${state.multiplier}`);
    addBurst(coin.x, coin.y, COLORS.coin, 14, 155);
    beep("coin");
  }

  function hitPipe() {
    const bird = state.bird;
    for (const pipe of state.pipes) {
      const withinX = bird.x + bird.radius * 0.64 > pipe.x && bird.x - bird.radius * 0.64 < pipe.x + pipe.w;
      if (!withinX) continue;
      const gapTop = pipe.center - pipe.gap / 2;
      const gapBottom = pipe.center + pipe.gap / 2;
      if (bird.y - bird.radius * 0.64 < gapTop || bird.y + bird.radius * 0.64 > gapBottom) {
        return true;
      }
    }
    return false;
  }

  function circleHit(ax, ay, ar, bx, by, br) {
    return Math.hypot(ax - bx, ay - by) < ar + br;
  }

  function crash() {
    if (state.mode !== "playing") return;
    state.mode = "gameover";
    const crashedRun = state.runId;
    state.shake = 9;
    state.streak = 0;
    state.multiplier = 1;
    addBurst(state.bird.x, state.bird.y, COLORS.danger, 22, 210);
    beep("crash");

    const medal = getMedal(state.score);
    const coinText = state.coins === 1 ? "1 coin" : `${state.coins} coins`;
    const medalText = medal ? `${medal} medal. ` : "";
    clearTimeout(state.overlayTimer);
    state.overlayTimer = setTimeout(() => {
      if (state.mode !== "gameover" || state.runId !== crashedRun) return;
      showOverlay(
        "Run Over",
        `${medalText}Score ${state.score}, ${coinText}. Best score ${state.best}.`,
        "Retry"
      );
    }, 420);
  }

  function getMedal(score) {
    if (score >= 80) return "Diamond";
    if (score >= 45) return "Gold";
    if (score >= 24) return "Silver";
    if (score >= 12) return "Bronze";
    return "";
  }

  function draw() {
    ctx.clearRect(0, 0, state.width, state.height);
    drawInWorld(() => {
      const shakeX = state.shake ? rand(-state.shake, state.shake) : 0;
      const shakeY = state.shake ? rand(-state.shake, state.shake) : 0;
      ctx.save();
      ctx.translate(shakeX, shakeY);
      drawSky();
      drawClouds();
      drawHills();
      drawPipes();
      drawParticles();
      drawBird();
      drawGround();
      drawRunText();
      ctx.restore();
      drawVignette();
    });
  }

  function drawSky() {
    const gradient = ctx.createLinearGradient(0, 0, 0, WORLD.height);
    gradient.addColorStop(0, "#63d7ff");
    gradient.addColorStop(0.58, "#9cecff");
    gradient.addColorStop(1, "#ffd785");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, WORLD.width, WORLD.height);

    ctx.fillStyle = "rgba(255, 242, 110, 0.95)";
    ctx.beginPath();
    ctx.arc(72, 88, 34, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawClouds() {
    for (const cloud of state.clouds) {
      ctx.fillStyle = COLORS.cloud;
      pill(cloud.x, cloud.y, cloud.w, 22);
      pill(cloud.x + cloud.w * 0.18, cloud.y - 12, cloud.w * 0.45, 28);
      pill(cloud.x + cloud.w * 0.48, cloud.y - 8, cloud.w * 0.38, 24);
    }
  }

  function drawHills() {
    ctx.fillStyle = COLORS.hillFar;
    for (let x = -360 - state.farHillOffset; x < WORLD.width + 360; x += 360) {
      ctx.beginPath();
      ctx.moveTo(x, WORLD.height - WORLD.ground);
      ctx.quadraticCurveTo(x + 98, 430, x + 196, WORLD.height - WORLD.ground);
      ctx.quadraticCurveTo(x + 284, 500, x + 360, WORLD.height - WORLD.ground);
      ctx.closePath();
      ctx.fill();
    }

    ctx.fillStyle = COLORS.hill;
    for (let x = -320 - state.hillOffset; x < WORLD.width + 320; x += 320) {
      ctx.beginPath();
      ctx.moveTo(x, WORLD.height - WORLD.ground);
      ctx.quadraticCurveTo(x + 90, 482, x + 170, WORLD.height - WORLD.ground);
      ctx.quadraticCurveTo(x + 246, 526, x + 320, WORLD.height - WORLD.ground);
      ctx.closePath();
      ctx.fill();
    }
  }

  function drawPipes() {
    for (const pipe of state.pipes) {
      const topBottom = pipe.center - pipe.gap / 2;
      const bottomTop = pipe.center + pipe.gap / 2;
      drawPipe(pipe.x, -20, pipe.w, topBottom + 20, true);
      drawPipe(pipe.x, bottomTop, pipe.w, WORLD.height - WORLD.ground - bottomTop + 8, false);
      drawCoin(pipe.coin);
    }
  }

  function drawPipe(x, y, w, h, top) {
    if (h <= 0) return;
    const capH = 24;
    const capY = top ? y + h - capH : y;
    const bodyY = top ? y : y + capH;
    const bodyH = Math.max(0, h - capH);

    const gradient = ctx.createLinearGradient(x, 0, x + w, 0);
    gradient.addColorStop(0, COLORS.pipeDark);
    gradient.addColorStop(0.22, COLORS.pipe);
    gradient.addColorStop(0.72, COLORS.pipeLight);
    gradient.addColorStop(1, COLORS.pipeDark);

    ctx.fillStyle = gradient;
    roundRect(x + 8, bodyY, w - 16, bodyH, 8);
    ctx.fill();
    ctx.fillStyle = COLORS.pipeDark;
    ctx.fillRect(x + 15, bodyY + 8, 5, Math.max(0, bodyH - 16));

    ctx.fillStyle = gradient;
    roundRect(x - 4, capY, w + 8, capH, 8);
    ctx.fill();
    ctx.strokeStyle = "rgba(13, 86, 54, 0.28)";
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  function drawCoin(coin) {
    if (coin.taken) return;
    const wobble = Math.abs(Math.cos(coin.spin));
    ctx.save();
    ctx.translate(coin.x, coin.y);
    ctx.scale(0.45 + wobble * 0.55, 1);
    ctx.fillStyle = COLORS.coin;
    ctx.strokeStyle = "#b97413";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, coin.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "rgba(255,255,255,0.62)";
    ctx.beginPath();
    ctx.arc(-3, -4, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawBird() {
    const bird = state.bird;
    if (!bird) return;

    for (const puff of bird.trail) {
      ctx.fillStyle = `rgba(255,255,255,${puff.life * 1.8})`;
      ctx.beginPath();
      ctx.arc(puff.x, puff.y, 5 + (0.36 - puff.life) * 24, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.save();
    ctx.translate(bird.x, bird.y);
    ctx.rotate(bird.angle);

    ctx.fillStyle = "rgba(0,0,0,0.12)";
    ctx.beginPath();
    ctx.ellipse(2, 24, 20, 7, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = COLORS.bird;
    ctx.strokeStyle = "#c98900";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, bird.radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = COLORS.birdWing;
    ctx.beginPath();
    const wingLift = bird.flap * 15;
    ctx.ellipse(-9, 7 - wingLift, 8, 15, -0.8, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = COLORS.beak;
    ctx.beginPath();
    ctx.moveTo(15, -2);
    ctx.lineTo(32, 4);
    ctx.lineTo(15, 10);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = "white";
    ctx.beginPath();
    ctx.arc(7, -8, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = COLORS.ink;
    ctx.beginPath();
    ctx.arc(9, -7, 2.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawParticles() {
    for (const particle of state.particles) {
      const alpha = clamp(particle.life / particle.maxLife, 0, 1);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = particle.color;
      ctx.beginPath();
      ctx.arc(particle.x, particle.y, particle.size * alpha, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }

  function drawGround() {
    const y = WORLD.height - WORLD.ground;
    ctx.fillStyle = COLORS.dirt;
    ctx.fillRect(0, y, WORLD.width, WORLD.ground);
    ctx.fillStyle = COLORS.grass;
    ctx.fillRect(0, y, WORLD.width, 20);
    ctx.fillStyle = "#84df56";
    for (let x = -48 - state.groundOffset; x < WORLD.width + 48; x += 48) {
      ctx.beginPath();
      ctx.moveTo(x, y + 20);
      ctx.lineTo(x + 20, y + 5);
      ctx.lineTo(x + 48, y + 20);
      ctx.closePath();
      ctx.fill();
    }
    ctx.fillStyle = "rgba(105, 53, 22, 0.18)";
    for (let x = -state.groundOffset; x < WORLD.width + 48; x += 48) {
      ctx.fillRect(x, y + 46, 24, 6);
      ctx.fillRect(x + 26, y + 70, 16, 5);
    }
  }

  function drawRunText() {
    if (state.mode !== "playing") return;
    if (state.multiplier <= 1 && state.streak <= 0) return;

    ctx.save();
    ctx.textAlign = "center";
    ctx.font = "900 20px system-ui, sans-serif";
    ctx.lineWidth = 5;
    ctx.strokeStyle = "rgba(255,255,255,0.8)";
    ctx.fillStyle = state.multiplier >= 3 ? COLORS.danger : COLORS.ink;
    const text = `Streak ${state.streak}  x${state.multiplier}`;
    ctx.strokeText(text, WORLD.width / 2, 116);
    ctx.fillText(text, WORLD.width / 2, 116);
    ctx.restore();
  }

  function drawVignette() {
    const gradient = ctx.createRadialGradient(
      WORLD.width / 2,
      WORLD.height / 2,
      120,
      WORLD.width / 2,
      WORLD.height / 2,
      520
    );
    gradient.addColorStop(0, "rgba(255,255,255,0)");
    gradient.addColorStop(1, "rgba(12,49,78,0.2)");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, WORLD.width, WORLD.height);

    if (state.flash > 0) {
      ctx.fillStyle = `rgba(255,255,255,${state.flash * 1.4})`;
      ctx.fillRect(0, 0, WORLD.width, WORLD.height);
    }
  }

  function pill(x, y, w, h) {
    const r = h / 2;
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.fill();
  }

  function roundRect(x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
    ctx.lineTo(x + w, y + h - radius);
    ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
    ctx.lineTo(x + radius, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
  }

  function loop(now) {
    const dt = Math.min(0.033, (now - state.lastTime) / 1000 || 0);
    state.lastTime = now;
    update(dt);
    draw();
    requestAnimationFrame(loop);
  }

  function onPointer(event) {
    if (event.target === startButton) return;
    const point = toWorldPoint(event.clientX, event.clientY);
    if (point.y >= WORLD.height - WORLD.ground && state.mode === "playing") return;
    flap();
  }

  function debugSnapshot() {
    const bird = state.bird;
    const nextPipe = state.pipes.find((pipe) => pipe.x + pipe.w > (bird?.x || 0) - 8);
    return {
      mode: state.mode,
      score: state.score,
      coins: state.coins,
      totalCoins: state.bestCoins,
      best: state.best,
      streak: state.streak,
      multiplier: state.multiplier,
      speed: state.speed,
      bird: bird ? { x: bird.x, y: bird.y, vy: bird.vy, radius: bird.radius } : null,
      nextPipe: nextPipe
        ? {
            x: nextPipe.x,
            width: nextPipe.w,
            center: nextPipe.center,
            gap: nextPipe.gap,
            scored: nextPipe.scored,
            coinTaken: nextPipe.coin.taken
          }
        : null
    };
  }

  function onKey(event) {
    if (event.code === "Space" || event.code === "ArrowUp" || event.code === "KeyW") {
      event.preventDefault();
      flap();
    }
    if (event.code === "KeyM") {
      state.muted = !state.muted;
      showToast(state.muted ? "Sound off" : "Sound on");
    }
  }

  function init() {
    loadState();
    resize();
    seedClouds();
    state.bird = makeBird();
    startButton.addEventListener("click", flap);
    canvas.addEventListener("pointerdown", onPointer);
    overlay.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", resize);
    window.FlappyRushDebug = { snapshot: debugSnapshot };
    showOverlay("Ready", "Tap, click, or press Space to flap through the gates.", "Start Run");
    requestAnimationFrame((time) => {
      state.lastTime = time;
      requestAnimationFrame(loop);
    });
  }

  init();
})();
