const encode = new TextEncoder();
const IMAGE_LIMIT = 50 * 1024 * 1024;
const FRAME_LIMIT = 48 * 1024;
const MIME = { png: "image/png", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif" };

function safeURL(raw) {
  const url = new URL(raw);
  if (url.protocol !== "https:" || url.username || url.password || !url.hostname.includes(".") ||
      /^[0-9.]+$/.test(url.hostname) || /\.(localhost|local|internal)$/i.test(url.hostname)) throw Error("Invalid endpoint");
  return url;
}
function bytesFrom64(text) {
  if (typeof Uint8Array.fromBase64 === "function") return Uint8Array.fromBase64(text);
  const binary = atob(text);
  const data = new Uint8Array(binary.length);
  for (let i = 0; i < data.length; i++) data[i] = binary.charCodeAt(i);
  return data;
}
function frame(type, body = new Uint8Array()) {
  const packet = new Uint8Array(5 + body.length);
  packet[0] = type;
  new DataView(packet.buffer).setUint32(1, body.length);
  packet.set(body, 5);
  return packet;
}
async function* chunks(body) {
  if (!body) throw Error("Empty response");
  const reader = body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      yield value;
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

// Incremental, selective JSON reading keeps even large b64_json values out of the isolate heap.
class JsonInput {
  constructor(body) {
    this.stream = chunks(body)[Symbol.asyncIterator]();
    this.decode = new TextDecoder("utf-8", { fatal: true });
    this.text = "";
    this.i = 0;
    this.done = false;
  }
  async ready() {
    while (this.i >= this.text.length && !this.done) {
      const next = await this.stream.next();
      this.done = next.done;
      this.text = next.done ? this.decode.decode() : this.decode.decode(next.value, { stream: true });
      this.i = 0;
    }
    return this.i < this.text.length;
  }
  async char() {
    if (!await this.ready()) throw Error("Unexpected JSON end");
    return this.text[this.i++];
  }
  async peek() {
    while (await this.ready()) {
      const c = this.text[this.i];
      if (c !== " " && c !== "\r" && c !== "\n" && c !== "\t") return c;
      this.i++;
    }
    return "";
  }
  async need(expected) {
    if (await this.peek() !== expected) throw Error("Unexpected JSON value");
    this.i++;
  }
  async *parts() {
    await this.need('"');
    const special = /["\\]/g;
    while (await this.ready()) {
      special.lastIndex = this.i;
      const match = special.exec(this.text);
      const end = match ? match.index : this.text.length;
      while (this.i < end) {
        const start = this.i;
        this.i = Math.min(end, start + FRAME_LIMIT);
        yield this.text.slice(start, this.i);
      }
      if (!match) continue;
      this.i++;
      if (match[0] === '"') return;
      let escape = "\\" + await this.char();
      if (escape === "\\u") for (let j = 0; j < 4; j++) escape += await this.char();
      yield JSON.parse('"' + escape + '"');
    }
    throw Error("Unterminated JSON string");
  }
  async string(max = 4096) {
    let result = "";
    for await (const part of this.parts()) {
      if (result.length + part.length > max) throw Error("Oversized JSON field");
      result += part;
    }
    return result;
  }
  async pairs(open, close, each) {
    await this.need(open);
    if (await this.peek() === close) return this.need(close);
    let i = 0;
    do {
      await each(i++);
      const next = await this.peek();
      if (next === close) return this.need(close);
      await this.need(",");
    } while (true);
  }
  async skip(depth = 0) {
    if (depth > 24) throw Error("Unexpected JSON depth");
    const next = await this.peek();
    if (next === '"') {
      for await (const part of this.parts()) { if (!part.length) continue; }
    } else if (next === "{") {
      await this.pairs("{", "}", async () => {
        await this.string();
        await this.need(":");
        await this.skip(depth + 1);
      });
    } else if (next === "[") {
      await this.pairs("[", "]", () => this.skip(depth + 1));
    } else {
      let literal = "";
      while (await this.ready()) {
        const c = this.text[this.i];
        if (/[\s,}\]]/.test(c)) break;
        this.i++;
        literal += c;
        if (literal.length > 80) throw Error("Invalid JSON literal");
      }
      if (!/^(?:null|true|false|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)$/.test(literal)) throw Error("Invalid JSON literal");
    }
  }
  close() { return this.stream.return?.(); }
}

function gifValidator() {
  let state = "header", skip = 0, frames = 0, haveFrame = false;
  const header = [];
  const descriptor = [];
  return {
    push(bytes) {
      let i = 0;
      while (i < bytes.length) {
        if (state === "done") throw Error("GIF trailing bytes");
        if (skip) {
          const count = Math.min(skip, bytes.length - i);
          skip -= count;
          i += count;
          continue;
        }
        const byte = bytes[i++];
        if (state === "header") {
          header.push(byte);
          if (header.length !== 13) continue;
          const signature = String.fromCharCode(...header.slice(0, 6));
          if (!/^GIF8[79]a$/.test(signature)) throw Error("Invalid GIF");
          if (header[10] & 128) skip = 3 * (2 ** ((header[10] & 7) + 1));
          state = "marker";
        } else if (state === "marker") {
          if (byte === 0x3b) state = "done";
          else if (byte === 0x21) state = "extension";
          else if (byte === 0x2c) { descriptor.length = 0; state = "descriptor"; }
          else throw Error("Invalid GIF block");
        } else if (state === "extension") {
          haveFrame = false;
          state = "block";
        } else if (state === "descriptor") {
          descriptor.push(byte);
          if (descriptor.length !== 9) continue;
          if (descriptor[8] & 128) skip = 3 * (2 ** ((descriptor[8] & 7) + 1));
          state = "lzw";
        } else if (state === "lzw") {
          if (byte < 2 || byte > 8) throw Error("Invalid GIF frame");
          haveFrame = true;
          state = "block";
        } else if (byte) skip = byte;
        else {
          if (haveFrame) frames++;
          state = "marker";
        }
      }
    },
    finish() { if (state !== "done" || frames < 2) throw Error("GIF is not animated"); },
  };
}
function matchesImage(head, format) {
  const letters = String.fromCharCode(...head);
  if (format === "png") return head[0] === 137 && letters.slice(1, 8) === "PNG\r\n\x1a\n";
  if (format === "jpeg") return head[0] === 255 && head[1] === 216 && head[2] === 255;
  if (format === "webp") return letters.startsWith("RIFF") && letters.slice(8, 12) === "WEBP";
  return /^GIF8[79]a/.test(letters);
}
// Keep a bounded trailer. A valid header alone does not mean a streamed image finished.
const PNG_END = [0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130];
async function sendImage(writer, bytes, format) {
  const head = [];
  const trailer = format === "png" ? PNG_END : format === "jpeg" ? [255, 217] : null;
  const tail = new Uint8Array(trailer?.length ?? 0);
  let sent = false, size = 0;
  const gif = format === "gif" ? gifValidator() : null;
  for await (const data of bytes) {
    size += data.length;
    if (size > IMAGE_LIMIT) throw Error("Image too large");
    gif?.push(data);
    if (trailer) {
      const length = Math.min(data.length, tail.length);
      tail.copyWithin(0, length);
      tail.set(data.subarray(data.length - length), tail.length - length);
    }
    if (!sent) {
      const need = Math.min(12 - head.length, data.length);
      for (let i = 0; i < need; i++) head.push(data[i]);
      if (head.length < 12) continue;
      if (!matchesImage(head, format)) throw Error("Wrong file format");
      sent = true;
      await writer.write(frame(1, encode.encode(format)));
      await writer.write(frame(2, Uint8Array.from(head)));
      for (let i = need; i < data.length; i += FRAME_LIMIT) {
        await writer.write(frame(2, data.subarray(i, i + FRAME_LIMIT)));
      }
    } else for (let i = 0; i < data.length; i += FRAME_LIMIT) {
      await writer.write(frame(2, data.subarray(i, i + FRAME_LIMIT)));
    }
  }
  if (!sent) throw Error("Empty image");
  gif?.finish();
  if (trailer && !trailer.every((byte, i) => byte === tail[i])) throw Error("Incomplete image");
  if (format === "webp" && new DataView(Uint8Array.from(head).buffer).getUint32(4, true) + 8 !== size) {
    throw Error("Incomplete WebP");
  }
  await writer.write(frame(3));
}
async function* decodeBase64(parts) {
  let carry = "", padded = false;
  for await (const part of parts) {
    if (padded || !/^[A-Za-z0-9+/=]+$/.test(part)) throw Error("Invalid base64 encoding");
    const available = carry + part;
    const n = available.length - available.length % 4;
    carry = available.slice(n);
    if (n === 0) continue;
    const group = available.slice(0, n);
    padded = group.endsWith("=");
    if (padded && carry) throw Error("Invalid base64 padding");
    yield bytesFrom64(group);
  }
  if (carry) throw Error("Incomplete base64 encoding");
}
async function sendResults(response, writer, job, signal, finished) {
  const format = job.outputFormat === "jpg" ? "jpeg" : job.outputFormat || "png";
  if (!Object.hasOwn(MIME, format)) throw Error("Unsupported format");
  const parser = new JsonInput(response.body);
  let sawData = false;
  try {
    await parser.pairs("{", "}", async () => {
      const key = await parser.string();
      await parser.need(":");
      if (key !== "data") return parser.skip();
      if (sawData) throw Error("Duplicate results");
      sawData = true;
      await parser.pairs("[", "]", async (i) => {
        if (i >= job.count) throw Error("Too many results");
        let url = "", sent = false;
        await parser.pairs("{", "}", async () => {
          const name = await parser.string();
          await parser.need(":");
          if (name === "b64_json" && await parser.peek() === '"' && !sent) {
            await sendImage(writer, decodeBase64(parser.parts()), format);
            sent = true;
            finished();
          } else if (name === "url" && await parser.peek() === '"') url = await parser.string(8192);
          else await parser.skip();
        });
        if (!sent && url) {
          const image = await fetch(safeURL(url), { signal, redirect: "manual" });
          if (!image.ok) throw Error("Image download failed");
          await sendImage(writer, chunks(image.body), format);
          finished();
        }
      });
    });
  } finally {
    await parser.close().catch(() => {});
  }
}
function outputFields(job) {
  const fields = { model: job.model, prompt: job.prompt, size: job.size };
  if (job.quality && job.quality !== "auto") fields.quality = job.quality;
  if (job.moderation && job.moderation !== "auto") fields.moderation = job.moderation;
  if (job.outputFormat && job.outputFormat !== "png") {
    fields.output_format = job.outputFormat;
    if (job.outputFormat === "gif") { fields.frame_count = 3; fields.frame_duration_ms = 250; }
    else if (job.outputCompression != null) fields.output_compression = job.outputCompression;
  }
  return fields;
}
async function* multipart(fields, job, boundary, origin, signal) {
  for (const [key, value] of Object.entries(fields)) {
    yield encode.encode("--" + boundary + "\r\nContent-Disposition: form-data; name=\"" + key + "\"\r\n\r\n" + value + "\r\n");
  }
  const imageField = job.model.toLowerCase().startsWith("gpt-image-") ? "image[]" : "image";
  for (const [i, ref] of job.sourceImages.entries()) {
    const url = safeURL(ref.url);
    if (url.origin !== origin || !/^\/media\/images\/[A-Za-z0-9_-]+$/.test(url.pathname)) throw Error("Invalid reference");
    const res = await fetch(url, { redirect: "manual", signal });
    if (!res.ok) throw Error("Reference unavailable");
    const format = Object.keys(MIME).find((key) => MIME[key] === ref.mimeType);
    if (!format) throw Error("Unsupported reference");
    yield encode.encode("--" + boundary + "\r\nContent-Disposition: form-data; name=\"" + imageField + "\"; filename=\"reference-" + (i + 1) + "." + format + "\"\r\nContent-Type: " + ref.mimeType + "\r\n\r\n");
    let size = 0;
    for await (const bytes of chunks(res.body)) {
      size += bytes.length;
      if (size > IMAGE_LIMIT) throw Error("Reference too large");
      yield bytes;
    }
    yield encode.encode("\r\n");
  }
  yield encode.encode("--" + boundary + "--\r\n");
}
function toStream(iterator) {
  return new ReadableStream({
    async pull(controller) {
      try {
        const { done, value } = await iterator.next();
        if (done) controller.close();
        else controller.enqueue(value);
      } catch (error) { controller.error(error); }
    },
    cancel() { return iterator.return?.(); },
  });
}
function upstreamRequest(job, id, origin, signal) {
  const fields = outputFields(job);
  const editing = job.generationType === "IMAGE_TO_IMAGE";
  const endpoint = safeURL(job.upstream.baseUrl.replace(/\/+$/, "") + (editing ? "/images/edits" : "/images/generations"));
  const headers = new Headers({
    Authorization: "Bearer " + job.upstream.apiKey,
    "Idempotency-Key": "narra-image:direct:" + id,
  });
  let body;
  if (editing) {
    if (!Array.isArray(job.sourceImages) || !job.sourceImages.length || job.sourceImages.length > 16) throw Error("Missing references");
    fields.n = 1;
    delete fields.moderation;
    const boundary = "narra-" + crypto.randomUUID();
    headers.set("Content-Type", "multipart/form-data; boundary=" + boundary);
    body = toStream(multipart(fields, job, boundary, origin, signal));
  } else {
    fields.n = job.count;
    if (job.negativePrompt) fields.negative_prompt = job.negativePrompt;
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(fields);
  }
  return fetch(endpoint, { method: "POST", headers, body, duplex: "half", redirect: "manual", signal });
}
async function control(env, payload) {
  const response = await fetch(env.CONTROL_URL, {
    method: "POST",
    headers: { Authorization: "Bearer " + env.DIRECT_RELAY_SECRET, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    redirect: "manual",
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw Error("Control request failed");
  return (await response.json()).data;
}
function headersFor(origin) {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Cache-Control": "private, no-store",
    "CDN-Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    Vary: "Origin",
  };
}
const worker = {
  async fetch(request, env, ctx) {
    const path = new URL(request.url).pathname;
    if (request.method === "GET" && path === "/healthz") {
      return new Response(env.DIRECT_RELAY_SECRET ? "ready" : "unconfigured", { status: env.DIRECT_RELAY_SECRET ? 200 : 503 });
    }
    const origin = request.headers.get("Origin");
    if (path !== "/download" || !origin || (origin !== env.SITE_ORIGIN && origin !== env.SITE_ALTERNATE_ORIGIN)) {
      return new Response(null, { status: 403 });
    }
    const headers = headersFor(origin);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (request.method !== "POST") return new Response(null, { status: 405, headers });

    let ticket;
    try {
      let size = 0;
      if (!request.body) throw Error("Empty ticket");
      const body = request.body.pipeThrough(new TransformStream({ transform(chunk, controller) {
        size += chunk.length;
        if (size > 512) throw Error("Ticket too large");
        controller.enqueue(chunk);
      }}));
      const reader = new JsonInput(body);
      ticket = {};
      try {
        await reader.pairs("{", "}", async () => {
          const key = await reader.string(20);
          await reader.need(":");
          if (key !== "id" && key !== "token") throw Error("Invalid field");
          ticket[key] = await reader.string(80);
        });
        if (await reader.peek()) throw Error("Unexpected request body");
      } finally { await reader.close().catch(() => {}); }
      if (!/^[0-9a-f-]{36}$/i.test(ticket.id) || !/^[\w-]{43}$/.test(ticket.token)) throw Error("Invalid ticket");
    } catch { return new Response(null, { status: 400, headers }); }

    let job;
    try { job = await control(env, { ...ticket, action: "claim" }); }
    catch { return new Response(null, { status: 409, headers }); }

    const { readable, writable } = new TransformStream();
    const writer = writable.getWriter();
    const relay = (async () => {
      let delivered = 0;
      let usable = true;
      try {
        const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10 * 60 * 1000)]);
        // Claim resolves references against APP_URL even when the browser uses the alternate site.
        const result = await upstreamRequest(job, ticket.id, env.SITE_ORIGIN, signal);
        if (!result.ok) throw Error("Provider request failed");
        await sendResults(result, writer, job, signal, () => { delivered++; });
      } catch { /* incomplete image frames are ignored by the browser */ }
      try {
        await control(env, { ...ticket, action: "complete", delivered });
      } catch {
        // Complete is idempotent. Retry a single interrupted control request.
        try { await control(env, { ...ticket, action: "complete", delivered }); }
        catch { usable = false; }
      }
      if (usable) await writer.write(frame(4, Uint8Array.of(delivered))).catch(() => {});
      await writer.close().catch(() => {});
    })();
    ctx.waitUntil(relay);
    return new Response(readable, { headers: { ...headers, "Content-Type": "application/octet-stream" } });
  },
};

export default worker;
