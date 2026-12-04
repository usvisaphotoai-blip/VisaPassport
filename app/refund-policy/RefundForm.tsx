"use client";

import { useState } from "react";

const inputClass =
  "w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-slate-900 focus:border-lime-500 focus:outline-none focus:ring-2 focus:ring-lime-200";
const fileClass =
  "block w-full text-sm text-gray-600 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-900 file:px-3 file:py-2 file:text-white";
const ACCEPT = "image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif,application/pdf";
// VPS request limit is 10 MB; keep headroom for the text fields
const MAX_TOTAL_BYTES = 9 * 1024 * 1024;

// Shrink large photos/screenshots to a ~2000px JPEG before upload
async function compressImage(file: File): Promise<File> {
  if (!file.type.startsWith("image/") || file.size < 1024 * 1024) return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#fff"; // transparent PNG areas would turn black in JPEG
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
    return blob && blob.size < file.size ? new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" }) : file;
  } catch {
    return file; // browser can't decode it (e.g. HEIC outside Safari): send as-is
  }
}
const labelClass = "block text-sm font-semibold text-slate-900 mb-1";

export default function RefundForm() {
  const [status, setStatus] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [error, setError] = useState("");

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formEl = e.currentTarget;
    setStatus("sending");
    setError("");
    const body = new FormData(formEl);
    for (const key of ["paymentProof", "rejectionProof"]) {
      const file = body.get(key);
      if (file instanceof File && file.size > 0) body.set(key, await compressImage(file));
    }
    const totalBytes = ["paymentProof", "rejectionProof"].reduce((n, k) => n + ((body.get(k) as File | null)?.size ?? 0), 0);
    if (totalBytes > MAX_TOTAL_BYTES) {
      setError("Files are too large. Both files together must be under 9 MB.");
      setStatus("error");
      return;
    }
    try {
      const res = await fetch("/api/refund-request", { method: "POST", body });
      // Proxy errors (e.g. nginx 413 body too large) are not JSON
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not send your request. Please email refund@pixpassport.com.");
      setStatus("sent");
      formEl.reset();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
      setStatus("error");
    }
  }

  if (status === "sent") {
    return (
      <div className="bg-lime-50 border border-lime-200 rounded-xl p-5 text-sm text-lime-900" role="status">
        Thanks, we received your refund request. Our team will review it and reply by email.
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4 bg-gray-50 border border-gray-200 rounded-xl p-5 sm:p-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor="rf-name" className={labelClass}>Full name *</label>
          <input id="rf-name" name="name" required maxLength={100} className={inputClass} />
        </div>
        <div>
          <label htmlFor="rf-email" className={labelClass}>Email used for purchase *</label>
          <input id="rf-email" name="email" type="email" required maxLength={200} className={inputClass} />
        </div>
        <div>
          <label htmlFor="rf-txn" className={labelClass}>Transaction / Order ID * <span className="font-normal text-gray-500">(starts with pay_ or order_)</span></label>
          <input id="rf-txn" name="transactionId" required maxLength={100} className={inputClass} />
        </div>
        <div>
          <label htmlFor="rf-date" className={labelClass}>Purchase date *</label>
          <input id="rf-date" name="purchaseDate" type="date" required className={inputClass} />
        </div>
      </div>

      <div>
        <label htmlFor="rf-wording" className={labelClass}>Rejection reason from the government portal *</label>
        <textarea id="rf-wording" name="rejectionWording" required maxLength={3000} rows={4} className={inputClass}
          placeholder="Copy the exact wording the government portal or agency gave for rejecting your photo" />
      </div>

      <div>
        <label htmlFor="rf-payment" className={labelClass}>Payment proof * <span className="font-normal text-gray-500">(receipt or bank/card screenshot)</span></label>
        <input id="rf-payment" name="paymentProof" type="file" required accept={ACCEPT} className={fileClass} />
      </div>

      <div>
        <label htmlFor="rf-rejection" className={labelClass}>Official rejection notice * <span className="font-normal text-gray-500">(screenshot or PDF)</span></label>
        <input id="rf-rejection" name="rejectionProof" type="file" required accept={ACCEPT} className={fileClass} />
      </div>

      <p className="text-xs text-gray-500">All fields are required. Files: JPG, PNG, WEBP, HEIC or PDF. Large photos are compressed automatically.</p>

      {/* Honeypot, hidden from people */}
      <input type="text" name="rf_hp_x7" tabIndex={-1} autoComplete="off" className="hidden" aria-hidden="true" />

      {status === "error" && <p className="text-sm text-red-600" role="alert">{error}</p>}

      <button type="submit" disabled={status === "sending"}
        className="rounded-lg bg-lime-500 px-5 py-2.5 text-sm font-bold text-slate-900 hover:bg-lime-400 disabled:opacity-60">
        {status === "sending" ? "Sending..." : "Submit refund request"}
      </button>
    </form>
  );
}
