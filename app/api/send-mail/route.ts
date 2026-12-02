import { NextResponse } from "next/server";
import crypto from "crypto";
import { sendEmail, type EmailAttachment } from "@/lib/mail";
import { escapeHtml } from "@/lib/business-fulfillment";

// Vercel rejects request bodies over 4.5 MB, so keep attachments under that.
const MAX_TOTAL_BYTES = 4 * 1024 * 1024;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// SHA-256 of the page password, so the plaintext never sits in the repo.
// To change it: printf %s 'newpassword' | shasum -a 256
const PASSWORD_SHA256 = "a278e9973f03c39e0ffa7dbe30aafc628c6a9889f8515c72643580a2363783a2";

function passwordOk(given: string): boolean {
  const a = crypto.createHash("sha256").update(given).digest();
  return crypto.timingSafeEqual(a, Buffer.from(PASSWORD_SHA256, "hex"));
}

export async function POST(req: Request) {
  const form = await req.formData();

  if (!passwordOk(String(form.get("password") || ""))) {
    return NextResponse.json({ error: "Wrong password" }, { status: 401 });
  }
  // Unlock step: the page only checks the password.
  if (form.get("verifyOnly")) return NextResponse.json({ success: true });

  const to = String(form.get("to") || "").trim();
  const subject = String(form.get("subject") || "").trim();
  const body = String(form.get("body") || "").trim();
  if (!EMAIL_RE.test(to)) return NextResponse.json({ error: "Invalid recipient email" }, { status: 400 });
  if (!subject || !body) return NextResponse.json({ error: "Subject and body are required" }, { status: 400 });

  const files = form.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  const total = files.reduce((n, f) => n + f.size, 0);
  if (total > MAX_TOTAL_BYTES) {
    return NextResponse.json({ error: "Attachments must be 4 MB or less in total" }, { status: 413 });
  }
  if (files.some((f) => !f.type.startsWith("image/") && f.type !== "application/pdf")) {
    return NextResponse.json({ error: "Only image or PDF attachments are allowed" }, { status: 400 });
  }

  const attachments: EmailAttachment[] = await Promise.all(
    files.map(async (f) => ({
      filename: f.name,
      content: Buffer.from(await f.arrayBuffer()),
      contentType: f.type,
    }))
  );

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; color: #1e293b; padding: 24px; font-size: 15px; line-height: 1.6;">
      ${escapeHtml(body).replace(/\n/g, "<br/>")}
      <p style="font-size: 11px; color: #94a3b8; margin-top: 32px; border-top: 1px solid #e2e8f0; padding-top: 12px;">PixPassport · pixpassport.com</p>
    </div>`;

  const result = await sendEmail({ to, subject, html, attachments });
  if (!result.success) {
    return NextResponse.json({ error: "Email failed to send. Check server logs." }, { status: 502 });
  }
  return NextResponse.json({ success: true, id: result.messageId });
}
