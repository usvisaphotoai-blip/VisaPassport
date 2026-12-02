"use client";

import { useState } from "react";

type TemplateKey = "country" | "expert" | "custom";

const TEMPLATES: Record<TemplateKey, { label: string; subject: (c: string) => string; body: (n: string, c: string) => string }> = {
  country: {
    label: "Photo is ready for country",
    subject: (c) => `Your ${c || "[country]"} passport photo is ready`,
    body: (n, c) =>
      `Hi ${n || "there"},\n\nYour ${c || "[country]"} passport photo is ready. We've attached it to this email.\n\nIt is sized and checked against the official ${c || "[country]"} photo requirements. You can upload the digital file to your online application or print it at any photo printing service.\n\nIf anything needs changing, just reply to this email and we'll fix it for you.\n\nThanks,\nPixPassport Team`,
  },
  expert: {
    label: "Expert edit photo is ready",
    subject: () => "Your expert-edited photo is ready",
    body: (n) =>
      `Hi ${n || "there"},\n\nOur photo expert has finished editing your photo, and it is attached to this email.\n\nWe adjusted the background, crop, head size and lighting so it meets the official requirements.\n\nIf you would like any further changes, just reply to this email and we'll take care of it.\n\nThanks,\nPixPassport Team`,
  },
  custom: { label: "Custom", subject: () => "", body: () => "" },
};

const input = "w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900";

export default function SendMailClient() {
  const [password, setPassword] = useState("");
  const [unlocked, setUnlocked] = useState(false);
  const [template, setTemplate] = useState<TemplateKey>("country");
  const [name, setName] = useState("");
  const [country, setCountry] = useState("");
  const [to, setTo] = useState("");
  const [subject, setSubject] = useState(TEMPLATES.country.subject(""));
  const [body, setBody] = useState(TEMPLATES.country.body("", ""));
  const [files, setFiles] = useState<File[]>([]);
  const [status, setStatus] = useState<{ ok: boolean; msg: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Changing template, name or country rewrites subject and body; edit those fields last.
  const apply = (t: TemplateKey, n: string, c: string) => {
    setSubject(TEMPLATES[t].subject(c));
    setBody(TEMPLATES[t].body(n, c));
  };

  const post = async (fd: FormData) => {
    fd.set("password", password);
    const res = await fetch("/api/send-mail", { method: "POST", body: fd });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, error: data.error as string | undefined };
  };

  const unlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const fd = new FormData();
    fd.set("verifyOnly", "1");
    const r = await post(fd);
    setBusy(false);
    if (r.ok) {
      setUnlocked(true);
      setStatus(null);
    } else setStatus({ ok: false, msg: r.error || "Wrong password" });
  };

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setStatus(null);
    const fd = new FormData();
    fd.set("to", to);
    fd.set("subject", subject);
    fd.set("body", body);
    files.forEach((f) => fd.append("files", f));
    const r = await post(fd);
    setBusy(false);
    setStatus(r.ok ? { ok: true, msg: `Sent to ${to}` } : { ok: false, msg: r.error || "Failed to send" });
  };

  const msg = status && (
    <p role="status" className={`text-sm ${status.ok ? "text-green-700" : "text-red-600"}`}>{status.msg}</p>
  );

  if (!unlocked) {
    return (
      <main className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <form onSubmit={unlock} className="w-full max-w-sm bg-white rounded-xl border border-slate-200 p-6 space-y-4">
          <h1 className="text-lg font-bold text-slate-900">Send Mail</h1>
          <label className="block text-sm font-medium text-slate-700">
            Password
            <input type="password" required autoFocus value={password} onChange={(e) => setPassword(e.target.value)} className={`${input} mt-1`} />
          </label>
          <button disabled={busy} className="w-full rounded-lg bg-slate-900 text-white py-2 text-sm font-semibold disabled:opacity-50">
            {busy ? "Checking…" : "Unlock"}
          </button>
          {msg}
        </form>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-slate-50 p-4">
      <form onSubmit={send} className="mx-auto max-w-2xl bg-white rounded-xl border border-slate-200 p-6 space-y-4">
        <h1 className="text-lg font-bold text-slate-900">Send photo to customer</h1>

        <label className="block text-sm font-medium text-slate-700">
          Template
          <select
            value={template}
            onChange={(e) => {
              const t = e.target.value as TemplateKey;
              setTemplate(t);
              apply(t, name, country);
            }}
            className={`${input} mt-1`}
          >
            {Object.entries(TEMPLATES).map(([k, t]) => (
              <option key={k} value={k}>{t.label}</option>
            ))}
          </select>
        </label>

        <div className="grid sm:grid-cols-2 gap-4">
          <label className="block text-sm font-medium text-slate-700">
            Customer name
            <input value={name} onChange={(e) => { setName(e.target.value); apply(template, e.target.value, country); }} className={`${input} mt-1`} />
          </label>
          {template === "country" && (
            <label className="block text-sm font-medium text-slate-700">
              Country
              <input value={country} placeholder="e.g. UK" onChange={(e) => { setCountry(e.target.value); apply(template, name, e.target.value); }} className={`${input} mt-1`} />
            </label>
          )}
        </div>

        <label className="block text-sm font-medium text-slate-700">
          To (customer email)
          <input type="email" required value={to} onChange={(e) => setTo(e.target.value)} className={`${input} mt-1`} />
        </label>

        <label className="block text-sm font-medium text-slate-700">
          Subject
          <input required value={subject} onChange={(e) => setSubject(e.target.value)} className={`${input} mt-1`} />
        </label>

        <label className="block text-sm font-medium text-slate-700">
          Body
          <textarea required rows={12} value={body} onChange={(e) => setBody(e.target.value)} className={`${input} mt-1 font-sans`} />
        </label>

        <label className="block text-sm font-medium text-slate-700">
          Attach photos (images or PDF, 4 MB total)
          <input type="file" multiple accept="image/*,application/pdf" onChange={(e) => setFiles(Array.from(e.target.files || []))} className="mt-1 block text-sm" />
        </label>
        {files.length > 0 && (
          <ul className="text-xs text-slate-500">
            {files.map((f) => <li key={f.name}>{f.name} · {(f.size / 1024).toFixed(0)} KB</li>)}
          </ul>
        )}

        <button disabled={busy} className="rounded-lg bg-slate-900 text-white px-5 py-2 text-sm font-semibold disabled:opacity-50">
          {busy ? "Sending…" : "Send email"}
        </button>
        {msg}
      </form>
    </main>
  );
}
