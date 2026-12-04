import { NextResponse } from "next/server";
import { sendEmail } from "@/lib/mail";
import dbConnect from "@/lib/mongodb";
import Payment from "@/models/Payment";
import ExpertOrder from "@/models/ExpertOrder";
import PrintSheetOrder from "@/models/PrintSheetOrder";
import InConverterOrder from "@/models/InConverterOrder";
import BusinessOrder from "@/models/BusinessOrder";

const REFUND_INBOX = "usvisaphotoai@gmail.com";
// VPS accepts up to 10 MB per request; the browser compresses images first, this is the backstop
const MAX_TOTAL_BYTES = 9 * 1024 * 1024;
const REFUND_WINDOW_MS = 2 * 24 * 60 * 60 * 1000;

// shortcut: in-memory limiter works for the single VPS process; move to Redis/Mongo if you run several instances
const rateLimitMap = new Map<string, { count: number; resetAt: number }>();
function checkRateLimit(key: string, limit = 5, windowMs = 60 * 60 * 1000): boolean {
  const now = Date.now();
  const record = rateLimitMap.get(key);
  if (!record || now > record.resetAt) {
    rateLimitMap.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (record.count >= limit) return false;
  record.count++;
  return true;
}

// Check real file contents, not the type the browser claims
function sniffType(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.subarray(0, 4).toString("hex") === "89504e47") return "image/png";
  if (buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  if (buf.subarray(0, 4).toString("ascii") === "%PDF") return "application/pdf";
  if (buf.subarray(4, 8).toString("ascii") === "ftyp" && /^(heic|heix|heim|heis|hevc|hevx|mif1|msf1)$/.test(buf.subarray(8, 12).toString("ascii"))) return "image/heic";
  return null;
}
const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf", "image/heic": "heic" };

// Purchase time from our own records, so customers can't fake the date. Only paid orders count.
async function findPurchaseDate(txn: string): Promise<Date | null> {
  await dbConnect();
  const payment = await Payment.findOne({
    $or: [{ gatewayPaymentId: txn }, { gatewayOrderId: txn }],
    status: { $in: ["captured", "partially_refunded"] },
  }).select("createdAt").lean<{ createdAt: Date }>();
  if (payment) return payment.createdAt;

  const query = { $or: [{ razorpayPaymentId: txn }, { razorpayOrderId: txn }], razorpayPaymentId: { $exists: true, $ne: null } };
  for (const Model of [ExpertOrder, PrintSheetOrder, InConverterOrder, BusinessOrder] as any[]) {
    const order = await Model.findOne(query).select("createdAt").lean();
    if (order?.createdAt) return order.createdAt;
  }
  return null;
}

const escapeHtml = (str: unknown) =>
  String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");

const field = (form: FormData, key: string, max: number) =>
  String(form.get(key) ?? "").trim().slice(0, max);

export async function POST(req: Request) {
  try {
    const forwardedFor = req.headers.get("x-forwarded-for");
    const ip = (forwardedFor ? forwardedFor.split(",")[0].trim() : req.headers.get("x-real-ip")) || "anonymous";
    if (!checkRateLimit(`ip:${ip}`)) {
      return NextResponse.json({ error: "Too many refund requests. Please try again in an hour." }, { status: 429 });
    }

    const form = await req.formData();

    // Honeypot: odd name so browser autofill leaves it empty; bots fill it
    if (field(form, "rf_hp_x7", 200)) return NextResponse.json({ success: true });

    const name = field(form, "name", 100);
    const email = field(form, "email", 200).toLowerCase();
    const transactionId = field(form, "transactionId", 100);
    const purchaseDate = field(form, "purchaseDate", 20);
    const rejectionWording = field(form, "rejectionWording", 3000);

    if (!name || !email || !transactionId || !purchaseDate || !rejectionWording) {
      return NextResponse.json({ error: "Please fill in all required fields." }, { status: 400 });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json({ error: "Invalid email address." }, { status: 400 });
    }
    if (!checkRateLimit(`email:${email}`)) {
      return NextResponse.json({ error: "Too many refund requests. Please try again in an hour." }, { status: 429 });
    }

    const purchasedAt = await findPurchaseDate(transactionId);
    if (!purchasedAt) {
      return NextResponse.json(
        { error: "We couldn't find a paid order with this transaction ID. Copy it exactly from your receipt email (it starts with pay_ or order_)." },
        { status: 400 }
      );
    }
    if (Date.now() - new Date(purchasedAt).getTime() > REFUND_WINDOW_MS) {
      return NextResponse.json(
        { error: "This order is older than 2 days, so it is outside our refund window." },
        { status: 400 }
      );
    }

    const attachments = [];
    for (const [key, label] of [["paymentProof", "Payment proof"], ["rejectionProof", "Official rejection"]] as const) {
      const file = form.get(key);
      if (!(file instanceof File) || file.size === 0) {
        return NextResponse.json({ error: `${label} file is required.` }, { status: 400 });
      }
      const content = Buffer.from(await file.arrayBuffer());
      const type = sniffType(content);
      if (!type) {
        return NextResponse.json({ error: `${label} must be a JPG, PNG, WEBP, HEIC or PDF file.` }, { status: 400 });
      }
      attachments.push({ filename: `${key}.${EXT[type]}`, content, contentType: type });
    }

    if (attachments.reduce((n, a) => n + a.content.length, 0) > MAX_TOTAL_BYTES) {
      return NextResponse.json({ error: "Files are too large. Both files together must be under 9 MB." }, { status: 400 });
    }

    const rows: [string, string][] = [
      ["Name", name],
      ["Email", email],
      ["Transaction ID", transactionId],
      ["Purchase date (customer)", purchaseDate],
      ["Purchase time (our records)", new Date(purchasedAt).toISOString()],
      ["Attachments", "Payment proof + official rejection"],
    ];

    const html = `
      <div style="font-family:sans-serif;max-width:600px;margin:0 auto;color:#333;">
        <h2 style="color:#0f172a;">New refund request</h2>
        <table style="width:100%;border-collapse:collapse;">
          ${rows.map(([k, v]) => `<tr><td style="padding:8px;border-bottom:1px solid #e2e8f0;font-weight:bold;width:180px;">${escapeHtml(k)}</td><td style="padding:8px;border-bottom:1px solid #e2e8f0;">${escapeHtml(v)}</td></tr>`).join("")}
        </table>
        <h3 style="margin-top:20px;">Rejection reason (government portal wording)</h3>
        <p style="white-space:pre-wrap;background:#f8fafc;padding:12px;border-radius:8px;">${escapeHtml(rejectionWording)}</p>
      </div>`;

    const result = await sendEmail({
      to: REFUND_INBOX,
      subject: `Refund request: ${transactionId.replace(/[\r\n]/g, " ")} (${name.replace(/[\r\n]/g, " ")})`,
      html,
      replyTo: email,
      attachments,
    });

    if (!result.success) {
      return NextResponse.json({ error: "Could not send your request. Please email refund@pixpassport.com." }, { status: 500 });
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[RefundRequest] Error:", error);
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
}
