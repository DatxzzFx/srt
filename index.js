#!/usr/bin/env node
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { URLSearchParams } = require("url");
const TelegramBot = require("node-telegram-bot-api");

// ================= CONFIG ==================
const TOKEN = "8591302062:AAHxRZbay3LVS81Sjlu2rFSw0cZeGM_11y4";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/115.0 Safari/537.36";

const HEADERS = {
  "User-Agent": UA,
  Accept: "application/json, text/javascript, */*; q=0.01"
};
// ===========================================


// ---------- Util Downloader -----------
function extractId(url) {
  const m = url.match(/(?:dai\.ly|dailymotion\.com)\/(?:video|embed\/video)?\/?([A-Za-z0-9]+)/i);
  return m ? m[1] : null;
}

function buildGeoUrl(videoId, params = {}) {
  const base = `https://geo.dailymotion.com/video/${videoId}.json`;
  const qs = new URLSearchParams(params);
  return qs.toString() ? `${base}?${qs}` : base;
}

async function fetchJson(url, { timeout = 15000, cookies } = {}) {
  const controller = new AbortController();
  const to = setTimeout(() => controller.abort(), timeout);

  const headers = { ...HEADERS };
  if (cookies && typeof cookies === "object") {
    headers.Cookie = Object.entries(cookies)
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
  }

  const res = await fetch(url, { headers, signal: controller.signal });
  clearTimeout(to);

  if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
  return res.json();
}

function findSubtitles(meta) {
  const list = [];
  const s = meta?.subtitles || {};
  const data = typeof s === "object" ? s.data : null;

  if (data && typeof data === "object") {
    for (const [lang, entry] of Object.entries(data)) {
      const urls = entry?.urls || [];
      const label = entry?.label || lang;
      for (const u of urls) list.push({ lang, label, url: u });
    }
  }

  return list;
}

async function downloadFile(url, outpath, { timeout = 30000 } = {}) {
  const controller = new AbortController();
  const to = setTimeout(() => controller.abort(), timeout);

  const res = await fetch(url, { headers: HEADERS, signal: controller.signal });
  clearTimeout(to);

  if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);

  const buf = Buffer.from(await res.arrayBuffer());
  await fs.promises.writeFile(outpath, buf);

  return outpath;
}

async function grabSubs(videoUrl, { locale = "id", extraParams } = {}) {
  const vid = extractId(videoUrl);
  if (!vid) throw new Error("ID video tidak ditemukan di URL.");

  const params = { legacy: "true", geo: "1", locale, ...(extraParams || {}) };
  const meta = await fetchJson(buildGeoUrl(vid, params));

  const subs = findSubtitles(meta);
  if (!subs.length) return { vid, files: [] };

  const tmpdir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "dmsubs-"));
  const outpaths = [];

  for (const s of subs) {
    const fname = `${vid}.${s.lang}.srt`;
    const target = path.join(tmpdir, fname);

    try {
      await downloadFile(s.url, target);
      outpaths.push({ path: target, lang: s.lang, label: s.label });
    } catch {}
  }

  return { vid, files: outpaths, tmpdir };
}
// -------------------------------------------


// ================ BOT ==================
const bot = new TelegramBot(TOKEN, { polling: true });

// locale per chat
const chatLocale = new Map();

const help = `Kirim URL Dailymotion.
Perintah:
/locale <kode>
/help`;

bot.onText(/^\/start/, msg => {
  bot.sendMessage(msg.chat.id, help);
});

bot.onText(/^\/help/, msg => {
  bot.sendMessage(msg.chat.id, help);
});

bot.onText(/^\/locale\s+([A-Za-z\-_]+)/, (msg, match) => {
  const loc = match[1];
  chatLocale.set(msg.chat.id, loc);
  bot.sendMessage(msg.chat.id, "Locale diset: " + loc);
});

bot.on("message", async (msg) => {
  const text = msg.text || "";
  if (!/^https?:\/\//i.test(text)) return;

  const chatId = msg.chat.id;
  const locale = chatLocale.get(chatId) || "id";

  const sent = await bot.sendMessage(chatId, "Memproses...");

  try {
    const { vid, files, tmpdir } = await grabSubs(text, { locale });

    if (!files.length) {
      await bot.editMessageText(`Subtitle tidak ditemukan untuk video ${vid}.`,
        { chat_id: chatId, message_id: sent.message_id });
      return;
    }

    await bot.editMessageText(`Mengirim ${files.length} file...`,
      { chat_id: chatId, message_id: sent.message_id });

    for (const f of files) {
      await bot.sendDocument(chatId, f.path, { caption: `${vid} • ${f.lang}` });
    }

    // cleanup
    try {
      for (const f of files) await fs.promises.unlink(f.path);
      await fs.promises.rmdir(tmpdir);
    } catch {}

    bot.sendMessage(chatId, "Selesai.");
  } catch (e) {
    bot.editMessageText("Gagal: " + (e.message || e),
      { chat_id: chatId, message_id: sent.message_id });
  }
});
// =======================================

console.log("Bot berjalan. Kirim URL Dailymotion ke Telegram.");