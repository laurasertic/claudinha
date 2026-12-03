// Robô da Claudinha no Telegram.
// Recebe texto ou áudio, entende o pedido com o Claude (Haiku) e mexe na agenda,
// tarefas e lista de mercado da Claudinha. Do Bolso, só LÊ.
//
// Segredos (Supabase → Edge Functions → Secrets):
//   TELEGRAM_BOT_TOKEN  – do @BotFather
//   ANTHROPIC_API_KEY   – console.anthropic.com
//   GROQ_API_KEY        – console.groq.com (transcrição dos áudios)
// SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY já vêm prontos.
//
// Ligar o robô: abrir  https://<projeto>.supabase.co/functions/v1/telegram-bot?setup=1

import Anthropic from "npm:@anthropic-ai/sdk@1.16.0";
import { createClient } from "npm:@supabase/supabase-js@2.120.0";

const TG_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";
const GROQ_KEY = Deno.env.get("GROQ_API_KEY") ?? "";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const db = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});
let _claude: Anthropic | null = null;
const claude = () => (_claude ??= new Anthropic());
const MODEL = "claude-haiku-5-5";
const TG = `https://api.telegram.org/bot${TG_TOKEN}`;

// ───────────────────────── Telegram ─────────────────────────

async function webhookSecret(): Promise<string> {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("claudinha:" + TG_TOKEN));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 48);
}

async function tg(method: string, body: Record<string, unknown>) {
  const r = await fetch(`${TG}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return r.json();
}

const send = (chat_id: number, text: string) =>
  tg("sendMessage", { chat_id, text: text.slice(0, 4000) });

async function transcribe(fileId: string): Promise<string> {
  if (!GROQ_KEY) throw new Error("sem GROQ_API_KEY");
  const info = await tg("getFile", { file_id: fileId });
  const path = info?.result?.file_path;
  if (!path) throw new Error("arquivo não encontrado");
  const audio = await fetch(`https://api.telegram.org/file/bot${TG_TOKEN}/${path}`).then((r) => r.blob());
  const form = new FormData();
  form.append("file", audio, "audio.ogg");
  form.append("model", "whisper-large-v3-turbo");
  form.append("language", "pt");
  const r = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
    method: "POST",
    headers: { authorization: `Bearer ${GROQ_KEY}` },
    body: form,
  });
  if (!r.ok) throw new Error("transcrição falhou: " + r.status);
  const j = await r.json();
  return (j.text ?? "").trim();
}

// ───────────────────────── Fuso horário ─────────────────────────

function tzOffsetMs(tz: string, utcMs: number): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: tz, hourCycle: "h23",
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
    }).formatToParts(new Date(utcMs)).map((x) => [x.type, x.value]),
  );
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return asUtc - utcMs;
}

/** "2026-12-15T10:00" no fuso da Laura → Date em UTC */
function localToUtc(local: string, tz: string): Date {
  const m = local.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/);
  if (!m) throw new Error("data inválida: " + local);
  const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0));
  let utc = guess - tzOffsetMs(tz, guess);
  utc = guess - tzOffsetMs(tz, utc);
  return new Date(utc);
}

function fmtLocal(iso: string, tz: string, allDay = false): string {
  const d = new Date(iso);
  const opts: Intl.DateTimeFormatOptions = allDay
    ? { timeZone: tz, weekday: "short", day: "2-digit", month: "2-digit" }
    : { timeZone: tz, weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" };
  return d.toLocaleString("pt-BR", opts);
}

function nowLocalText(tz: string): string {
  return new Date().toLocaleString("pt-BR", {
    timeZone: tz, weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit",
  });
}

function todayLocalISO(tz: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date());
}

// ───────────────────────── Ferramentas ─────────────────────────

const tools: Anthropic.Tool[] = [
  {
    name: "criar_evento",
    description: "Marca um compromisso na agenda da Laura. Use horário local dela (sem fuso).",
    input_schema: {
      type: "object",
      properties: {
        titulo: { type: "string" },
        inicio: { type: "string", description: "AAAA-MM-DDTHH:MM no horário local. Para dia inteiro, só AAAA-MM-DD." },
        fim: { type: "string", description: "Opcional. AAAA-MM-DDTHH:MM local." },
        dia_inteiro: { type: "boolean" },
        categoria: { type: "string", enum: ["Pessoal", "Vôlei", "Eleven", "Conteúdo", "Saúde"] },
        notas: { type: "string" },
      },
      required: ["titulo", "inicio"],
    },
  },
  {
    name: "listar_agenda",
    description: "Lista os compromissos entre duas datas (inclusive). Use para responder 'o que tenho amanhã', ou para achar o id de um evento.",
    input_schema: {
      type: "object",
      properties: {
        de: { type: "string", description: "AAAA-MM-DD" },
        ate: { type: "string", description: "AAAA-MM-DD" },
      },
      required: ["de", "ate"],
    },
  },
  {
    name: "remarcar_evento",
    description: "Muda título, horário ou categoria de um evento existente (pegue o id com listar_agenda).",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string" },
        titulo: { type: "string" },
        inicio: { type: "string" },
        fim: { type: "string" },
        categoria: { type: "string" },
      },
      required: ["id"],
    },
  },
  {
    name: "cancelar_evento",
    description: "Apaga um evento da agenda. Só use quando a Laura pedir claramente para cancelar/desmarcar.",
    input_schema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
  },
  {
    name: "criar_tarefa",
    description: "Adiciona uma tarefa (to-do).",
    input_schema: {
      type: "object",
      properties: {
        titulo: { type: "string" },
        area: { type: "string", enum: ["pessoal", "eleven"] },
        prazo: { type: "string", description: "AAAA-MM-DD, opcional" },
      },
      required: ["titulo"],
    },
  },
  {
    name: "listar_tarefas",
    description: "Lista tarefas pendentes (e o id de cada uma).",
    input_schema: {
      type: "object",
      properties: { area: { type: "string", enum: ["pessoal", "eleven", "todas"] } },
    },
  },
  {
    name: "concluir_tarefa",
    description: "Marca uma tarefa como feita.",
    input_schema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
  },
  {
    name: "adicionar_mercado",
    description: "Adiciona itens à lista de mercado.",
    input_schema: {
      type: "object",
      properties: { itens: { type: "array", items: { type: "string" } } },
      required: ["itens"],
    },
  },
  {
    name: "listar_mercado",
    description: "Mostra a lista de mercado (itens ainda não comprados).",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "resumo_financas",
    description: "Lê (somente leitura) os gastos e entradas do app Bolso num mês, por categoria.",
    input_schema: {
      type: "object",
      properties: { mes: { type: "string", description: "AAAA-MM. Padrão: mês atual." } },
    },
  },
];

type Ctx = { userId: string; tz: string };

async function runTool(name: string, input: any, ctx: Ctx): Promise<string> {
  const { userId, tz } = ctx;
  switch (name) {
    case "criar_evento": {
      const allDay = !!input.dia_inteiro || !/T\d{2}:\d{2}/.test(input.inicio);
      const starts = localToUtc(input.inicio, tz);
      const ends = input.fim ? localToUtc(input.fim, tz) : null;
      const { data, error } = await db.from("claudinha_events").insert({
        user_id: userId, title: input.titulo, starts_at: starts.toISOString(),
        ends_at: ends?.toISOString() ?? null, all_day: allDay,
        category: input.categoria ?? "Pessoal", notes: input.notas ?? "", source: "telegram",
      }).select("id").single();
      if (error) return "erro: " + error.message;
      return `ok, criado (id ${data.id}) para ${fmtLocal(starts.toISOString(), tz, allDay)}`;
    }
    case "listar_agenda": {
      const from = localToUtc(input.de, tz);
      const to = new Date(localToUtc(input.ate, tz).getTime() + 24 * 3600 * 1000);
      const { data, error } = await db.from("claudinha_events")
        .select("id,title,starts_at,ends_at,all_day,category")
        .eq("user_id", userId).gte("starts_at", from.toISOString()).lt("starts_at", to.toISOString())
        .order("starts_at");
      if (error) return "erro: " + error.message;
      if (!data.length) return "nenhum compromisso nesse período";
      return data.map((e) => `- ${fmtLocal(e.starts_at, tz, e.all_day)} · ${e.title} [${e.category}] (id ${e.id})`).join("\n");
    }
    case "remarcar_evento": {
      const patch: Record<string, unknown> = {};
      if (input.titulo) patch.title = input.titulo;
      if (input.categoria) patch.category = input.categoria;
      if (input.inicio) {
        patch.starts_at = localToUtc(input.inicio, tz).toISOString();
        patch.all_day = !/T\d{2}:\d{2}/.test(input.inicio);
      }
      if (input.fim) patch.ends_at = localToUtc(input.fim, tz).toISOString();
      const { data, error } = await db.from("claudinha_events").update(patch)
        .eq("id", input.id).eq("user_id", userId).select("id");
      if (error) return "erro: " + error.message;
      return data.length ? "ok, atualizado" : "evento não encontrado";
    }
    case "cancelar_evento": {
      const { data, error } = await db.from("claudinha_events").delete()
        .eq("id", input.id).eq("user_id", userId).select("title");
      if (error) return "erro: " + error.message;
      return data.length ? `ok, cancelado: ${data[0].title}` : "evento não encontrado";
    }
    case "criar_tarefa": {
      const { error } = await db.from("claudinha_tasks").insert({
        user_id: userId, title: input.titulo, area: input.area ?? "pessoal", due_date: input.prazo ?? null,
      });
      return error ? "erro: " + error.message : "ok, tarefa criada";
    }
    case "listar_tarefas": {
      let q = db.from("claudinha_tasks").select("id,title,area,due_date")
        .eq("user_id", userId).eq("done", false).order("created_at");
      if (input.area && input.area !== "todas") q = q.eq("area", input.area);
      const { data, error } = await q;
      if (error) return "erro: " + error.message;
      if (!data.length) return "nenhuma tarefa pendente";
      return data.map((t) => `- ${t.title} [${t.area}]${t.due_date ? " até " + t.due_date : ""} (id ${t.id})`).join("\n");
    }
    case "concluir_tarefa": {
      const { data, error } = await db.from("claudinha_tasks")
        .update({ done: true, done_at: new Date().toISOString() })
        .eq("id", input.id).eq("user_id", userId).select("title");
      if (error) return "erro: " + error.message;
      return data.length ? `ok, concluída: ${data[0].title}` : "tarefa não encontrada";
    }
    case "adicionar_mercado": {
      const itens = (input.itens ?? []).map((s: string) => s.trim()).filter(Boolean);
      if (!itens.length) return "nenhum item";
      const { error } = await db.from("claudinha_shopping").insert(itens.map((item: string) => ({ user_id: userId, item })));
      return error ? "erro: " + error.message : `ok, adicionados: ${itens.join(", ")}`;
    }
    case "listar_mercado": {
      const { data, error } = await db.from("claudinha_shopping").select("item")
        .eq("user_id", userId).eq("done", false).order("created_at");
      if (error) return "erro: " + error.message;
      return data.length ? data.map((x) => "- " + x.item).join("\n") : "lista vazia";
    }
    case "resumo_financas": {
      const mes = /^\d{4}-\d{2}$/.test(input.mes ?? "") ? input.mes : todayLocalISO(tz).slice(0, 7);
      const [y, m] = mes.split("-").map(Number);
      const from = localToUtc(`${mes}-01`, tz);
      const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
      const to = localToUtc(next, tz);
      // Somente leitura da tabela do Bolso
      const { data, error } = await db.from("transactions").select("amount,category,currency")
        .eq("user_id", userId).gte("booked_at", from.toISOString()).lt("booked_at", to.toISOString());
      if (error) return "erro: " + error.message;
      if (!data.length) return `sem transações no Bolso em ${mes}`;
      let gastos = 0, entradas = 0;
      const porCat: Record<string, number> = {};
      for (const t of data) {
        const v = Number(t.amount);
        if (v < 0) {
          gastos += -v;
          const c = t.category || "Sem categoria";
          porCat[c] = (porCat[c] ?? 0) - v;
        } else entradas += v;
      }
      const cats = Object.entries(porCat).sort((a, b) => b[1] - a[1])
        .map(([c, v]) => `- ${c}: ${v.toFixed(2)}`).join("\n");
      const { data: budgets } = await db.from("budgets").select("category,monthly_limit").eq("user_id", userId);
      const orc = budgets?.length
        ? "\nOrçamentos: " + budgets.map((b) => `${b.category} ${b.monthly_limit}`).join(", ")
        : "";
      return `Mês ${mes} (moeda ${data[0].currency}). Gastos: ${gastos.toFixed(2)} · Entradas: ${entradas.toFixed(2)}\nPor categoria:\n${cats}${orc}`;
    }
  }
  return "ferramenta desconhecida";
}

// ───────────────────────── Cérebro ─────────────────────────

function systemPrompt(name: string, tz: string): string {
  return `Você é a Claudinha, assistente pessoal da ${name}, conversando pelo Telegram.
${name} é atleta de vôlei, mora na Alemanha e tem uma empresa de intercâmbio esportivo chamada Eleven.
Agora é ${nowLocalText(tz)} (fuso ${tz}).

Jeito: português do Brasil, carinhosa, animada e direta. Respostas curtas, como mensagem de chat: 1 a 3 frases, poucos emojis. Sem markdown (nada de ** ou #).

Quando ela pedir para marcar, lembrar, anotar ou comprar algo, use as ferramentas e depois confirme em uma frase com dia e hora por extenso. Datas relativas ("amanhã", "sexta", "dia 15") são sempre a próxima ocorrência a partir de hoje. Se faltar a hora de um compromisso, marque como dia inteiro e avise que dá pra ajustar. Para remarcar, cancelar ou concluir algo, use listar_* primeiro para achar o id certo; se houver mais de um candidato, pergunte qual.
Os dados do Bolso (finanças) são só para leitura: você nunca altera nada lá.
As mensagens dela muitas vezes vêm de áudio transcrito, então releve pequenos erros de transcrição.
Nunca repita nem transcreva o que ela disse. Responda direto, como uma amiga.
Se entendeu: faça e confirme natural e curto, por exemplo "Beleza, Laura! Coloquei leite e ovos na lista do mercado 🛒" ou "Prontinho, dentista marcado pra sexta às 10h ✅".
Se a mensagem estiver confusa ou parecer mal transcrita: não faça nada ainda e pergunte curto, por exemplo "Oi! Não entendi direito 😅 Você quis dizer marcar o dentista na sexta às 10h?".`;
}

async function think(userId: string, tz: string, name: string, text: string): Promise<string> {
  const { data: hist } = await db.from("claudinha_bot_messages").select("role,content")
    .eq("user_id", userId).order("id", { ascending: false }).limit(12);
  const messages: Anthropic.MessageParam[] = (hist ?? []).reverse()
    .map((m) => ({ role: m.role as "user" | "assistant", content: m.content }));
  while (messages.length && messages[0].role !== "user") messages.shift();
  messages.push({ role: "user", content: text });

  const ctx: Ctx = { userId, tz };
  let reply = "";
  for (let i = 0; i < 6; i++) {
    const res = await claude().messages.create({
      model: MODEL,
      max_tokens: 4000,
      system: systemPrompt(name, tz),
      tools,
      output_config: { effort: "low" },
      messages,
    } as any);

    if (res.stop_reason === "refusal") return "Hmm, esse pedido eu não consigo fazer 😅";
    const textOut = res.content.filter((b): b is Anthropic.TextBlock => b.type === "text").map((b) => b.text).join("\n").trim();
    if (res.stop_reason !== "tool_use") { reply = textOut; break; }

    messages.push({ role: "assistant", content: res.content });
    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const b of res.content) {
      if (b.type !== "tool_use") continue;
      let out: string;
      try { out = await runTool(b.name, b.input, ctx); } catch (e) { out = "erro: " + (e as Error).message; }
      results.push({ type: "tool_result", tool_use_id: b.id, content: out, is_error: out.startsWith("erro") });
    }
    messages.push({ role: "user", content: results });
  }
  reply ||= "Feito! ✅";

  await db.from("claudinha_bot_messages").insert([
    { user_id: userId, role: "user", content: text },
    { user_id: userId, role: "assistant", content: reply },
  ]);
  return reply;
}

// ───────────────────────── Entrada ─────────────────────────

async function linkAccount(chatId: number, code: string): Promise<string> {
  const { data } = await db.from("claudinha_link_codes").select("user_id,expires_at").eq("code", code).maybeSingle();
  if (!data || new Date(data.expires_at) < new Date()) {
    return "Esse código não vale mais 😕 Gera um novo no app da Claudinha (Perfil → Conectar Telegram).";
  }
  await db.from("claudinha_link_codes").delete().eq("code", code);
  await db.from("claudinha_telegram").delete().eq("user_id", data.user_id);
  const { error } = await db.from("claudinha_telegram").upsert({ chat_id: chatId, user_id: data.user_id });
  if (error) return "Não consegui conectar: " + error.message;
  await db.from("claudinha_profile").upsert({ user_id: data.user_id }, { onConflict: "user_id", ignoreDuplicates: true });
  return "Conectado! 💖 Agora é só me mandar texto ou áudio. Tipo: \"marca treino amanhã às 9h\" ou \"coloca leite na lista do mercado\".";
}

async function handleUpdate(update: any) {
  const msg = update.message;
  if (!msg?.chat?.id) return;
  const chatId: number = msg.chat.id;

  const text: string = msg.text ?? "";
  if (text.startsWith("/start")) {
    const code = text.split(/\s+/)[1];
    await send(chatId, code ? await linkAccount(chatId, code) : "Oi! Eu sou a Claudinha 🌸 Pra começar, abre o app da Claudinha → Perfil → Conectar Telegram.");
    return;
  }

  const { data: link } = await db.from("claudinha_telegram").select("user_id").eq("chat_id", chatId).maybeSingle();
  if (!link) {
    await send(chatId, "Ainda não te conheço 🙈 Conecta pelo app da Claudinha → Perfil → Conectar Telegram.");
    return;
  }
  const { data: prof } = await db.from("claudinha_profile").select("name,timezone").eq("user_id", link.user_id).maybeSingle();
  const tz = prof?.timezone ?? "Europe/Berlin";
  const name = prof?.name ?? "Laura";

  let input = text.trim();
  const voice = msg.voice ?? msg.audio;
  if (voice?.file_id) {
    await tg("sendChatAction", { chat_id: chatId, action: "typing" });
    try {
      input = await transcribe(voice.file_id);
    } catch (e) {
      console.error(e);
      await send(chatId, "Não consegui ouvir esse áudio 😕 Tenta de novo ou me escreve?");
      return;
    }
    if (!input) { await send(chatId, "O áudio veio sem fala 🤔"); return; }
  }
  if (!input) { await send(chatId, "Por enquanto eu entendo texto e áudio 💬🎙️"); return; }

  await tg("sendChatAction", { chat_id: chatId, action: "typing" });
  try {
    const reply = await think(link.user_id, tz, name, input);
    await send(chatId, reply);
  } catch (e) {
    console.error(e);
    await send(chatId, "Ops, deu um probleminha aqui 😵 Tenta de novo daqui a pouco?");
  }
}

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const cors = { "access-control-allow-origin": "*", "content-type": "application/json" };

  // O app pergunta o @ do robô para montar o link de conexão
  if (req.method === "GET" && url.searchParams.get("me") === "1") {
    if (!TG_TOKEN) return new Response(JSON.stringify({ username: null }), { headers: cors });
    const me = await tg("getMe", {});
    return new Response(JSON.stringify({ username: me?.result?.username ?? null }), { headers: cors });
  }

  if (req.method === "GET" && url.searchParams.get("setup") === "1") {
    if (!TG_TOKEN) return new Response("Falta o segredo TELEGRAM_BOT_TOKEN", { status: 500 });
    const hook = `${SUPABASE_URL}/functions/v1/telegram-bot`;
    const r = await tg("setWebhook", {
      url: hook, secret_token: await webhookSecret(),
      allowed_updates: ["message"], drop_pending_updates: true,
    });
    const me = await tg("getMe", {});
    const ok = r.ok ? `Robô ligado ✅  Fale com ele: https://t.me/${me?.result?.username}` : `Erro: ${r.description}`;
    return new Response(ok, { headers: { "content-type": "text/plain; charset=utf-8" } });
  }

  if (req.method !== "POST") return new Response("ok");
  if (req.headers.get("x-telegram-bot-api-secret-token") !== await webhookSecret()) {
    return new Response("forbidden", { status: 403 });
  }

  const update = await req.json().catch(() => null);
  if (!update?.update_id) return new Response("ok");

  // Telegram reenvia se demorar: processa cada mensagem uma vez só
  const { error: dup } = await db.from("claudinha_tg_updates").insert({ update_id: update.update_id });
  if (dup) return new Response("ok");

  await handleUpdate(update);
  return new Response("ok");
});
