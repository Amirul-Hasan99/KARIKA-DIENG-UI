"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import confetti from "canvas-confetti";
import { Flaticon } from "@/components/ui/Flaticon";
import { BrandLogoIcon } from "@/components/ui/BrandLogo";
import { Order } from "@/types";
import { downloadElementAsPng } from "@/lib/download-card-image";
import { canBuyerModifyOrder, getBuyerModificationBlockedReason } from "@/lib/order-state-machine";
import { getDeliveryPointForAddress } from "@/lib/delivery-points";

const paymentLabels: Record<string, string> = {
  pending: "Menunggu Pembayaran",
  settlement: "Lunas / Pembayaran Berhasil",
  failed: "Pembayaran Gagal",
  expire: "Kedaluwarsa",
};

const deliveryLabels: Record<string, string> = {
  pending: "Belum Dikirim",
  assigned: "Belum Dikirim",
  picked_up: "Sedang Mengirim",
  delivered: "Selesai Mengirim",
  failed_attempt: "Pengantaran Tertunda",
};

export default function OrderTrackingPage() {
  const { orderId } = useParams<{ orderId: string }>();
  const [order, setOrder] = useState<Order | null>(null);
  const [error, setError] = useState("");
  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const [timeLeft, setTimeLeft] = useState<number>(15 * 60);
  const [storeSettings, setStoreSettings] = useState<{
    qris_image_url?: string;
    qris_merchant_name?: string;
    admin_whatsapp?: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);
  const [hasContactedAdmin, setHasContactedAdmin] = useState(false);
  const [paymentProof, setPaymentProof] = useState<string | null>(null);
  const [isUploadingProof, setIsUploadingProof] = useState(false);
  const [proofUploadError, setProofUploadError] = useState("");
  const [uploadSuccessMsg, setUploadSuccessMsg] = useState("");
  const [previewProofModalOpen, setPreviewProofModalOpen] = useState(false);
  const [isDownloadingQrisCard, setIsDownloadingQrisCard] = useState(false);
  const [qrisDownloadError, setQrisDownloadError] = useState("");
  const qrisCardRef = useRef<HTMLDivElement>(null);

  const handleDownloadQrisCard = async () => {
    if (!qrisCardRef.current || !order) return;
    setIsDownloadingQrisCard(true);
    setQrisDownloadError("");
    try {
      const safeOrderNumber = order.order_number.replace(/[^a-z0-9-]/gi, "-");
      await downloadElementAsPng(qrisCardRef.current, `QRIS-${safeOrderNumber}.png`);
    } catch (downloadError) {
      console.error("Failed to download QRIS payment card:", downloadError);
      setQrisDownloadError("Kartu QRIS belum dapat diunduh. Pastikan gambar QR sudah tampil, lalu coba lagi.");
    } finally {
      setIsDownloadingQrisCard(false);
    }
  };

  // Buyer edit & cancel state (for pending orders owned by this browser)
  const [isBuyerEditOpen, setIsBuyerEditOpen] = useState(false);
  const [buyerCatalogProducts, setBuyerCatalogProducts] = useState<Array<{ id: string; name: string; price: number; stock_qty?: number; is_available?: boolean }>>([]);
  const [buyerEditForm, setBuyerEditForm] = useState<{
    customer_name: string;
    customer_phone: string;
    delivery_address: string;
    items: Array<{ productId: string; name: string; price: number; qty: number }>;
  }>({
    customer_name: "",
    customer_phone: "",
    delivery_address: "",
    items: [],
  });
  const [isSavingBuyerEdit, setIsSavingBuyerEdit] = useState(false);
  const [buyerActionError, setBuyerActionError] = useState("");
  const [isCancellingOrder, setIsCancellingOrder] = useState(false);

  // Load store settings (admin uploaded QRIS & merchant name)
  useEffect(() => {
    fetch("/api/settings", { cache: "no-store" })
      .then((res) => res.json())
      .then((data) => {
        if (data.settings) {
          setStoreSettings(data.settings);
        }
      })
      .catch(() => {});
  }, []);

  // Load saved payment proof from localStorage
  useEffect(() => {
    if (!orderId) return;
    try {
      const savedProof = localStorage.getItem(`karika_proof_${orderId}`);
      if (savedProof) {
        setPaymentProof(savedProof);
      }
    } catch {}
  }, [orderId]);

  // Upload proof to backend server & admin store
  const uploadProofFile = async (dataUrl: string, currentOrder?: Order | null) => {
    const targetOrder = currentOrder || order;
    if (!targetOrder) return;
    setIsUploadingProof(true);
    setProofUploadError("");
    try {
      const uploadRes = await fetch("/api/orders/upload-payment-proof", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: targetOrder.id,
          paymentProof: dataUrl,
        }),
      });

      if (!uploadRes.ok) {
        const errorData = await uploadRes.json();
        throw new Error(errorData.error || "Gagal mengunggah bukti");
      }

      const uploadData = await uploadRes.json();
      const updatedUrl = uploadData.proofUrl || dataUrl;

      setOrder((prev) =>
        prev
          ? {
              ...prev,
              payment_proof_url: updatedUrl,
              payment_proof_uploaded_at: new Date().toISOString(),
            }
          : null
      );
      setPaymentProof(updatedUrl);
      setUploadSuccessMsg("✓ Bukti struk transfer berhasil tersimpan dan diteruskan ke Admin!");
      setTimeout(() => setUploadSuccessMsg(""), 5000);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Terjadi kesalahan saat upload bukti";
      if (msg.toLowerCase().includes("status pembayaran sudah final")) {
        try {
          const latestRes = await fetch(`/api/orders/${encodeURIComponent(targetOrder.id)}`, { cache: "no-store" });
          const latestData = await latestRes.json();
          if (latestRes.ok && latestData.order) {
            setOrder(latestData.order);
            setPaymentProof(latestData.order.payment_proof_url || null);
          }
          localStorage.removeItem(`karika_proof_${orderId}`);
        } catch {}
        setProofUploadError("");
        return;
      }
      setProofUploadError(msg);
      console.error("Payment proof upload error:", err);
    } finally {
      setIsUploadingProof(false);
    }
  };

  const compressProofImage = (dataUrl: string): Promise<string> => {
    return new Promise((resolve) => {
      const img = new window.Image();
      img.onload = () => {
        const maxDim = 1200;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width > height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) return resolve(dataUrl);
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL("image/jpeg", 0.82));
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    });
  };

  const handleFileProofChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      setProofUploadError("Silakan pilih file gambar (JPG, PNG, atau WEBP)");
      return;
    }

    const reader = new FileReader();
    reader.onload = async () => {
      const rawDataUrl = reader.result as string;
      const compressed = await compressProofImage(rawDataUrl);
      setPaymentProof(compressed);
      try {
        localStorage.setItem(`karika_proof_${orderId}`, compressed);
      } catch {}
      // Otomatis kirim ke backend saat file dipilih
      await uploadProofFile(compressed);
    };
    reader.readAsDataURL(file);
  };

  // Poll order data
  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const r = await fetch(`/api/orders/${encodeURIComponent(orderId)}`, {
          cache: "no-store",
        });
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || "Pesanan tidak ditemukan.");
        if (active) {
          setOrder(d.order);
          try {
            setHasContactedAdmin(Boolean(localStorage.getItem(`karika_admin_confirmation_sent_${d.order.id}`)));
          } catch {}
          if (d.order.payment_proof_url || d.order.payment_proof_uploaded_at) {
            setPaymentProof(d.order.payment_proof_url || null);
            setProofUploadError("");
            try {
              localStorage.removeItem(`karika_proof_${orderId}`);
            } catch {}
          } else if (d.order.payment_status === "settlement") {
            setProofUploadError("");
          }
          // Sync with localStorage so catalog page shows active order tracking
          try {
            const activeOrderInfo = {
              orderId: d.order.id,
              orderNumber: d.order.order_number,
              totalAmount: d.order.total_amount,
              paymentType: d.order.payment_type,
              paymentStatus: d.order.payment_status,
              deliveryStatus: d.order.delivery_status || "pending",
              updatedAt: new Date().toISOString(),
            };
            localStorage.setItem("karika_active_order", JSON.stringify(activeOrderInfo));
          } catch {}
        }
      } catch (e) {
        if (active) {
          // Check local device backup before giving up
          try {
            const raw = localStorage.getItem("karika_active_order");
            if (raw) {
              const parsed = JSON.parse(raw);
              if (parsed.orderId === orderId || parsed.orderNumber === orderId) {
                setOrder({
                  id: parsed.orderId,
                  order_number: parsed.orderNumber,
                  table_id: "delivery",
                  table_number: "delivery",
                  customer_name: parsed.customerName || "Pelanggan",
                  customer_phone: parsed.customerPhone || "",
                  delivery_address: parsed.address || "Kawasan Dieng (Radius 8 km)",
                  delivery_distance_km: 2.5,
                  total_amount: parsed.totalAmount || 0,
                  payment_status: parsed.paymentStatus || "pending",
                  order_status: "received",
                  delivery_status: parsed.deliveryStatus || "pending",
                  payment_type: parsed.paymentType || "qris",
                  items: parsed.items || [
                    {
                      menu_id: "carica-biasa",
                      name: "Pesanan Oleh-Oleh Dieng",
                      price: parsed.totalAmount || 0,
                      qty: 1,
                      selected_modifiers: [],
                      subtotal: parsed.totalAmount || 0,
                    },
                  ],
                  created_at: parsed.updatedAt || new Date().toISOString(),
                  updated_at: parsed.updatedAt || new Date().toISOString(),
                } as any);
                setError("");
                return;
              }
            }
          } catch {}
          setError(e instanceof Error ? e.message : "Gagal memuat pesanan.");
        }
      }
    };
    void load();
    // Fast polling every 2 seconds for instant real-time synchronization with admin updates
    const timer = setInterval(() => void load(), 2000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [orderId]);

  // Generate QR Code matching buyer's order and total payment
  useEffect(() => {
    if (!order || order.payment_status === "settlement") return;

    const totalAmount = order.total_amount;
    const orderNumber = order.order_number || order.id;

    // Standardized EMVCo QRIS payload representation for Dioleh2 Karika Dieng
    const qrPayload = `00020101021226670016ID.GO.QRIS.WWW011893600503000008988551440014ID.GO.QRIS.WWW0215ID10203040506010303UME520458125303360540${String(
      totalAmount
    )}.005802ID5919D OLEH - OLEH6008WONOSOBO62${String(orderNumber.length).padStart(
      2,
      "0"
    )}${orderNumber}6304`;

    QRCode.toDataURL(
      qrPayload,
      {
        width: 320,
        margin: 1.5,
        color: {
          dark: "#1e293b",
          light: "#ffffff",
        },
        errorCorrectionLevel: "M",
      },
      (err, url) => {
        if (!err && url) {
          setQrDataUrl(url);
        }
      }
    );
  }, [order]);

  // Countdown timer for QRIS
  useEffect(() => {
    if (order?.payment_status === "settlement") return;
    const timer = setInterval(() => {
      setTimeLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [order?.payment_status]);

  const buyerModificationBlockedReason = order
    ? getBuyerModificationBlockedReason(order)
    : null;
  const canBuyerModify =
    order !== null &&
    order.customer_name !== undefined &&
    canBuyerModifyOrder(order);

  const showBuyerModificationNotice =
    Boolean(order) &&
    order?.customer_name !== undefined &&
    (order?.payment_status === "pending" || order?.payment_status === "settlement") &&
    !canBuyerModify;

  const handleOpenBuyerEdit = async () => {
    if (!order || !canBuyerModify) return;
    setBuyerActionError("");
    setBuyerEditForm({
      customer_name: order.customer_name || "",
      customer_phone: order.customer_phone || "",
      delivery_address: order.delivery_address || "",
      items: (order.items || []).map((it) => ({
        productId: it.menu_id,
        name: it.name,
        price: Number(it.price || 0),
        qty: Number(it.qty || 1),
      })),
    });
    setIsBuyerEditOpen(true);
    try {
      const res = await fetch("/api/products", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.products)) {
          setBuyerCatalogProducts(data.products);
        }
      }
    } catch {}
  };

  const handleSubmitBuyerEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!order) return;
    const activeItems = buyerEditForm.items.filter((i) => i.qty > 0);
    const totalQty = activeItems.reduce((s, i) => s + i.qty, 0);
    if (totalQty < 5) {
      setBuyerActionError("Minimum pembelian adalah 5 item.");
      return;
    }
    setIsSavingBuyerEdit(true);
    setBuyerActionError("");
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(order.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customer_name: buyerEditForm.customer_name,
          customer_phone: buyerEditForm.customer_phone,
          delivery_address: buyerEditForm.delivery_address,
          items: activeItems.map((i) => ({ productId: i.productId, qty: i.qty })),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Gagal memperbarui pesanan.");
      }
      if (data.order) {
        setOrder(data.order);
      }
      setIsBuyerEditOpen(false);
    } catch (err: unknown) {
      setBuyerActionError(err instanceof Error ? err.message : "Gagal memperbarui pesanan.");
    } finally {
      setIsSavingBuyerEdit(false);
    }
  };

  const handleBuyerCancelOrder = async () => {
    if (!order || !canBuyerModify) return;
    const isCod = order.payment_type === "cod" || order.payment_type === "cash";
    const confirmationMessage = isCod
      ? "Batalkan pesanan COD ini? Pesanan belum mulai disiapkan dan stok akan dikembalikan."
      : "Batalkan pesanan QRIS ini? Jika Anda sudah transfer meski belum mengunggah bukti, jangan lanjutkan; hubungi admin untuk pemeriksaan pembayaran. Jika belum transfer, stok akan dikembalikan.";
    if (!confirm(confirmationMessage)) {
      return;
    }
    setIsCancellingOrder(true);
    setBuyerActionError("");
    try {
      const res = await fetch("/api/orders/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: order.id, reason: "Dibatalkan oleh pembeli" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Gagal membatalkan pesanan.");
      }
      if (data.order) {
        setOrder(data.order);
      }
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : "Gagal membatalkan pesanan.");
    } finally {
      setIsCancellingOrder(false);
    }
  };

  const copyOrderNumber = () => {
    if (!order) return;
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(order.order_number).catch(() => {});
      }
    } catch {}
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleConfirmPayment = async () => {
    if (!order) return;

    const adminPhone = (storeSettings?.admin_whatsapp || "083122046357")
      .replace(/\D/g, "")
      .replace(/^0/, "62");
    const selectedPoint = getDeliveryPointForAddress(order.delivery_address);
    const orderMapsUrl = selectedPoint?.mapsUrl || (order.coordinates
      ? `https://www.google.com/maps/search/?api=1&query=${order.coordinates.lat},${order.coordinates.lng}`
      : "");
    const directAdminChat = `https://wa.me/${adminPhone}?text=${encodeURIComponent(
      `Halo Admin D OLEH - OLEH, saya ingin membahas pesanan #${order.order_number}.\nLokasi penyerahan: ${order.delivery_address || "Belum tercatat"}${orderMapsUrl ? `\nGoogle Maps: ${orderMapsUrl}` : ""}`
    )}`;
    const isQris = order.payment_type === "qris";
    const hasPersistedProof = Boolean(order.payment_proof_url || order.payment_proof_uploaded_at);
    const isAlreadyConfirmed = order.payment_status === "settlement";
    const contactKey = `karika_admin_confirmation_sent_${order.id}`;

    let alreadyContacted = false;
    try {
      alreadyContacted = Boolean(localStorage.getItem(contactKey));
    } catch {}
    if (alreadyContacted) {
      setHasContactedAdmin(true);
      window.open(wa, "_blank", "noopener,noreferrer");
      return;
    }

    try {
      localStorage.setItem(contactKey, "1");
    } catch {}
    setHasContactedAdmin(true);

    // Each contact keeps the order number and its selected delivery location in the message.
    if (hasPersistedProof || isAlreadyConfirmed || !isQris || !paymentProof) {
      window.open(wa, "_blank", "noopener,noreferrer");
      return;
    }
    // Upload a locally selected QRIS receipt before opening the first confirmation template.
    
    setProofUploadError("");
    setIsUploadingProof(true);

    try {
      if (paymentProof) {
        const uploadRes = await fetch("/api/orders/upload-payment-proof", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            orderId: order.id,
            paymentProof,
          }),
        });

        if (!uploadRes.ok) {
          const errorData = await uploadRes.json();
          throw new Error(errorData.error || "Gagal upload bukti");
        }

        const uploadData = await uploadRes.json();
        setOrder((prev) =>
          prev
            ? {
                ...prev,
                payment_proof_url: uploadData.proofUrl,
                payment_proof_uploaded_at: new Date().toISOString(),
              }
            : null
        );
      }

      setTimeout(() => {
        if (wa && wa !== "#") {
          window.open(wa, "_blank");
        }
      }, 500);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Terjadi kesalahan saat upload";
      if (msg.toLowerCase().includes("status pembayaran sudah final")) {
        try {
          const latestRes = await fetch(`/api/orders/${encodeURIComponent(order.id)}`, { cache: "no-store" });
          const latestData = await latestRes.json();
          if (latestRes.ok && latestData.order) {
            setOrder(latestData.order);
            setPaymentProof(latestData.order.payment_proof_url || null);
            try {
              localStorage.removeItem(`karika_proof_${orderId}`);
            } catch {}
          }
        } catch {}
        setProofUploadError("");
        window.open(directAdminChat, "_blank", "noopener,noreferrer");
        return;
      }
      setProofUploadError(msg);
      console.error("Payment confirmation error:", err);
    } finally {
      setIsUploadingProof(false);
    }
  };

  const minutes = Math.floor(timeLeft / 60);
  const seconds = timeLeft % 60;
  const formattedTime = `${minutes.toString().padStart(2, "0")}:${seconds
    .toString()
    .padStart(2, "0")}`;

  const wa = order
    ? (() => {
        const adminPhone = (storeSettings?.admin_whatsapp || "083122046357")
          .replace(/\D/g, "")
          .replace(/^0/, "62");
        const isSettled = order.payment_status === "settlement";
        const isCod = order.payment_type === "cod" || order.payment_type === "cash";
        const paymentLabel =
          isCod
            ? "COD (Bayar Tunai saat Kurir Tiba)"
            : isSettled
            ? "QRIS (SUDAH DIBAYAR / LUNAS)"
            : "QRIS (Menunggu Verifikasi Toko)";

        const itemsList = order.items
          .map(
            (i) =>
              `- ${i.name} (${i.qty} paket) - Rp${i.subtotal.toLocaleString(
                "id-ID"
              )}`
          )
          .join("\n");

        const selectedPoint = getDeliveryPointForAddress(order.delivery_address);
        const mapsLink = selectedPoint?.mapsUrl || (order.coordinates
          ? `https://www.google.com/maps/search/?api=1&query=${order.coordinates.lat},${order.coordinates.lng}`
          : "Sesuai titik penyerahan pada pesanan");

        const proofText = isCod
          ? "- Pembayaran: Tunai (COD) disiapkan saat kurir tiba"
          : paymentProof || order.payment_proof_url
          ? "- Bukti Transfer: SUDAH TERUNGGAH DI SISTEM (Siap diverifikasi Admin)"
          : "- Bukti Transfer: Siap saya kirimkan ke chat ini";

        const msg = `Halo Admin D OLEH - OLEH Dieng, saya ingin konfirmasi pesanan saya:

*DATA PESANAN:*
- No. Order: #${order.order_number}
- Nama: ${order.customer_name || "Pelanggan"}
- No. WhatsApp: ${order.customer_phone || "-"}
- Total Belanja: Rp${order.total_amount.toLocaleString("id-ID")}
- Metode Bayar: ${paymentLabel}
- Status Pembayaran: ${isSettled ? "LUNAS (TERVERIFIKASI)" : "BELUM LUNAS / COD"}
${proofText}

*ALAMAT & TITIK PENGANTARAN:*
- Patokan/Alamat: ${order.delivery_address || "-"}
- Titik Google Maps: ${mapsLink}
- Radius Jarak: ~${order.delivery_distance_km ?? 8} km dari Titik 0 Dieng

*RINCIAN PAKET OLEH-OLEH:*
${itemsList}

Mohon segera di-ACC dan diproses kurir pengantarannya ya Admin. Terima kasih banyak!`;

        return `https://wa.me/${adminPhone}?text=${encodeURIComponent(msg)}`;
      })()
    : "#";

  return (
    <main className="min-h-screen bg-[#f8f7f2] px-4 py-8 text-[#292a23] sm:py-12">
      <div className="mx-auto max-w-2xl">
        <div className="flex items-center justify-between">
          <Link
            href="/catalog"
            className="inline-flex items-center gap-2 text-sm font-medium text-[#73736b] hover:text-[#292a23] transition"
          >
            <Flaticon name="arrow-left" className="text-xs" />
            <span>Katalog</span>
          </Link>
          <div className="flex items-center gap-2.5">
            <Link
              href="/orders"
              className="inline-flex items-center gap-1.5 rounded-full border border-[#d8d5c7] bg-white px-3 py-1 text-xs font-bold text-[#24251f] hover:bg-[#faf9f5] transition shadow-2xs"
            >
              <Flaticon name="search" className="text-xs text-[#90802a]" />
              <span>Cari dengan No. WA</span>
            </Link>
            <div className="flex items-center gap-2">
              <span className="flex h-9 w-13 items-center justify-center shrink-0 rounded-lg overflow-hidden shadow-2xs border border-[#1b3d2b]/20 bg-[#163826]" title="D OLEH - OLEH">
                <img src="/images/logo-d-oleh2.webp" alt="D OLEH-OLEH" className="h-full w-full object-cover rounded-lg" />
              </span>
              <span className="text-xs font-black tracking-tight text-[#24251f] hidden sm:inline">
                D OLEH - OLEH
              </span>
            </div>
          </div>
        </div>

        {error && !order ? (
          <section className="mt-8 rounded-3xl border border-[#e8e5dc] bg-white p-7 text-center">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-rose-50 text-rose-500 mb-4">
              <Flaticon name="exclamation" className="text-2xl" />
            </div>
            <h1 className="text-2xl font-bold text-slate-900">Pesanan Tidak Ditemukan</h1>
            <p className="mt-2 text-sm text-[#77766f]">
              {error.includes("404") || error.includes("ditemukan") 
                ? "Pesanan mungkin telah dihapus secara permanen dari sistem oleh Admin karena pembatalan atau alasan keamanan." 
                : error}
            </p>
            <Link
              href="/catalog"
              className="mt-6 inline-flex items-center gap-2 rounded-2xl bg-[#E25C00] px-6 py-3 text-sm font-bold text-white hover:bg-[#c84f00] transition"
            >
              <span>Belanja Kembali</span>
            </Link>
          </section>
        ) : !order ? (
          <div className="mt-8 rounded-3xl border border-[#e8e5dc] bg-white p-10 text-center">
            <Flaticon name="clock" variant="rr" className="mx-auto text-3xl animate-pulse text-[#d1b000]" />
            <p className="mt-3 font-semibold text-lg">Memuat status pesanan…</p>
            <p className="text-xs text-[#77766f] mt-1">Menghubungkan ke sistem Dioleh - oleh Dieng</p>
          </div>
        ) : (order as Order & { requires_verification?: boolean }).requires_verification ? (
          <section className="mt-6 rounded-3xl border border-[#e9e7df] bg-white p-6 sm:p-8 shadow-sm space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#efeee9] pb-4">
              <div>
                <p className="font-mono text-xs font-bold text-[#77766f]">NO. PESANAN: #{order.order_number}</p>
                <h1 className="mt-1 text-xl font-extrabold text-[#1C1917]">Verifikasi Kepemilikan Pesanan</h1>
              </div>
              <span className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-bold text-amber-800">
                {paymentLabels[order.payment_status] || order.payment_status}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-3 rounded-2xl bg-[#faf8f4] p-4 text-xs border border-[#efeee9]">
              <div>
                <span className="text-[#77766f]">Status Pengiriman</span>
                <p className="mt-0.5 font-bold text-[#1C1917]">{deliveryLabels[order.delivery_status || "pending"] || "Belum Dikirim"}</p>
              </div>
              <div>
                <span className="text-[#77766f]">Total Tagihan</span>
                <p className="mt-0.5 font-mono font-bold text-[#1C1917]">Rp{Number(order.total_amount || 0).toLocaleString("id-ID")}</p>
              </div>
            </div>
            <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 text-xs text-amber-950 space-y-2 leading-relaxed">
              <p className="font-bold">Detail lengkap dilindungi privasi pelanggan.</p>
              <p>
                Alamat pengiriman, koordinat, dan unggah bukti transfer hanya dapat diakses dari browser yang sama saat checkout, atau melalui konfirmasi Admin WhatsApp karena verifikasi OTP lintas perangkat belum aktif.
              </p>
              <div className="pt-1">
                <a
                  href={`https://wa.me/${(storeSettings as { admin_whatsapp?: string } | null)?.admin_whatsapp?.replace(/\D/g, "").replace(/^0/, "62") || "6283122046357"}?text=${encodeURIComponent(`Halo Admin D OLEH - OLEH, saya perlu bantuan membuka detail pesanan #${orderId}. Mohon bantu cek titik penyerahan yang dipilih pada order ini.`)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 transition"
                >
                  Hubungi Admin via WhatsApp
                </a>
              </div>
            </div>
          </section>
        ) : (
          <div className="mt-6 space-y-6">
            {/* Main Order Card */}
            <div className="overflow-hidden rounded-3xl border border-[#e9e7df] bg-white shadow-sm">
              {/* Header Banner */}
              <div
                className={`p-6 sm:p-8 ${
                  order.payment_status === "settlement"
                    ? "bg-gradient-to-br from-emerald-50 via-teal-50 to-white border-b border-emerald-100"
                    : order.payment_status === "failed"
                    ? "bg-gradient-to-br from-rose-50 via-rose-50 to-white border-b border-rose-100"
                    : "bg-white border-b border-[#efeee9]"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-bold text-[#77766f]">
                      NO. PESANAN: #{order.order_number}
                    </span>
                    <button
                      onClick={copyOrderNumber}
                      title="Salin nomor pesanan"
                      className="rounded-md border border-[#e4e1d7] p-1.5 text-[#77766f] hover:bg-[#f8f7f2]"
                    >
                      {copied ? (
                        <Flaticon name="check" variant="rr" className="text-xs text-emerald-600" />
                      ) : (
                        <Flaticon name="copy" variant="rr" className="text-xs" />
                      )}
                    </button>
                  </div>
                </div>

                {order.payment_status === "failed" ? (
                  <div className="mt-6">
                    <div className="flex items-center gap-3 text-rose-600">
                      <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-100 shadow-sm">
                        <Flaticon name="exclamation" className="text-xl" />
                      </div>
                      <div>
                        <h1 className="text-2xl font-black tracking-tight">PESANAN DIBATALKAN</h1>
                        <p className="text-sm font-bold opacity-80 uppercase tracking-wide">Status: Void / Admin Terkait</p>
                      </div>
                    </div>
                    <div className="mt-4 rounded-2xl bg-white border-2 border-rose-100 p-4 shadow-sm">
                      <p className="text-sm text-slate-700 leading-relaxed">
                        Pesanan ini telah dibatalkan. Hubungi admin jika ingin mengetahui alasannya, atau buat pesanan baru melalui Pesan Ulang.
                      </p>
                      <p className="mt-3 text-[11px] text-slate-500">
                        Nomor pesanan: <strong>#{order.order_number}</strong>
                      </p>
                      <div className="mt-4 flex flex-wrap gap-2">
                        <a
                          href={wa}
                          target="_blank"
                          rel="noreferrer"
                          className="flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 transition"
                        >
                          <Flaticon name="whatsapp" variant="brands" className="text-sm" />
                          <span>Hubungi Admin</span>
                        </a>
                        <Link
                          href="/catalog"
                          className="flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-[#E25C00] hover:bg-black transition"
                        >
                          <span>Pesan Ulang</span>
                        </Link>
                      </div>
                    </div>
                  </div>
                ) : (
                  <>
                    <h1 className="mt-4 text-3xl font-extrabold tracking-tight">
                      Terima kasih, {order.customer_name || "Pelanggan"}!
                    </h1>
                    <p className="mt-2 text-sm text-[#77766f] leading-relaxed">
                      Pesanan oleh-oleh Dieng Anda kini sedang diproses oleh toko &amp; kurir.
                    </p>
                  </>
                )}

                {/* Card Informasi Kurir Pengantar (Jika Telah Ditugaskan Admin) */}
                {order.courier_name && (
                  <div className="mt-4 rounded-2xl border border-sky-200 bg-gradient-to-r from-sky-50/80 via-white to-sky-50/50 p-4 shadow-xs">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-sky-500/10 text-sky-600 border border-sky-500/20 text-xl shadow-xs">
                          🛵
                        </span>
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 border border-sky-200">
                              Kurir Pengantar Anda
                            </span>
                            <span className="text-[11px] font-bold text-emerald-700 flex items-center gap-1">
                              <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse"></span>
                              <span>Aktif</span>
                            </span>
                          </div>
                          <h4 className="text-sm font-black text-slate-900 mt-0.5">
                            {order.courier_name}
                          </h4>
                          {order.courier_phone && (
                            <p className="text-xs font-mono text-slate-600 font-semibold">
                              WhatsApp: {order.courier_phone}
                            </p>
                          )}
                        </div>
                      </div>

                      {order.courier_phone && (
                        <a
                          href={`https://wa.me/${order.courier_phone.replace(/\D/g, "").replace(/^0/, "62")}?text=${encodeURIComponent(
                            (() => {
                              const itemsText = order.items
                                .map((i) => `- ${i.name} (${i.qty} paket)`)
                                .join("\n");
                              const selectedPoint = getDeliveryPointForAddress(order.delivery_address);
                              const mapsText = selectedPoint?.mapsUrl || (order.coordinates
                                ? `https://www.google.com/maps/search/?api=1&query=${order.coordinates.lat},${order.coordinates.lng}`
                                : "-" );
                              const methodText =
                                order.payment_type === "cod" || order.payment_type === "cash"
                                  ? "COD (Bayar Tunai saat Kurir Tiba)"
                                  : "QRIS";
                              return `Halo Mas ${order.courier_name}, saya ${order.customer_name || "pembeli"} (Pesanan #${order.order_number}). Mau konfirmasi pengantaran oleh-oleh ke alamat saya.

*LIST PESANAN:*
${itemsText}
Total: Rp${order.total_amount.toLocaleString("id-ID")} (${methodText})

*PATOKAN & LOKASI PENGANTARAN:*
- Alamat/Patokan: ${order.delivery_address || "-"}
- Titik Google Maps: ${mapsText}

Terima kasih Mas ${order.courier_name}!`;
                            })()
                          )}`}
                          target="_blank"
                          rel="noreferrer"
                          className="bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold px-4 py-2.5 rounded-xl text-xs inline-flex items-center justify-center gap-2 transition shadow-xs shrink-0"
                        >
                          <Flaticon name="whatsapp" variant="brands" className="text-sm" />
                          <span>Hubungi Kurir via WhatsApp</span>
                        </a>
                      )}
                    </div>
                  </div>
                )}

                {/* 3 Tahap Status Pengantaran (Sinkron Admin) */}
                <div className="mt-6 rounded-2xl border border-amber-200/80 bg-white p-4 sm:p-5 shadow-xs">
                  <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                    <div className="flex items-center gap-2">
                      <span className="relative flex h-3 w-3">
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                        <span className="relative inline-flex rounded-full h-3 w-3 bg-emerald-500"></span>
                      </span>
                      <p className="text-xs font-bold text-[#24251f] uppercase tracking-wider">
                        Status Pengantaran Pesanan (Live)
                      </p>
                    </div>
                    <span className="text-[11px] font-bold text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-0.5 rounded-full">
                      Sinkron Panel Admin
                    </span>
                  </div>

                  {/* 3 Steps Indicator */}
                  {(() => {
                    const currentStage = (() => {
                      if (order.delivery_status === "delivered" || order.order_status === "completed") return 3;
                      if (order.delivery_status === "picked_up" || order.order_status === "ready") return 2;
                      return 1;
                    })();

                    return (
                      <>
                        <div className="mt-5 grid grid-cols-3 gap-2 text-center">
                          {[
                            {
                              step: 1,
                              label: "1. Belum Dikirim",
                              sub: "Pesanan Disiapkan Toko",
                              icon: "📦",
                            },
                            {
                              step: 2,
                              label: "2. Sedang Mengirim",
                              sub: "Kurir Menuju Lokasi Anda",
                              icon: "🛵",
                            },
                            {
                              step: 3,
                              label: "3. Selesai Mengirim",
                              sub: "Pesanan Telah Diterima",
                              icon: "🎉",
                            },
                          ].map((s) => {
                            const isPassed = currentStage > s.step;
                            const isCurrent = currentStage === s.step;

                            return (
                              <div key={s.step} className="flex flex-col items-center">
                                <div
                                  className={`flex h-10 w-10 items-center justify-center rounded-full text-xs font-black transition-all ${
                                    isPassed
                                      ? "bg-emerald-600 text-white shadow-xs"
                                      : isCurrent
                                      ? "bg-[#E25C00] text-white ring-4 ring-orange-100 shadow-md scale-105"
                                      : "bg-slate-100 text-slate-400 border border-slate-200"
                                  }`}
                                >
                                  {isPassed ? "✓" : s.icon}
                                </div>
                                <p
                                  className={`mt-2 text-xs font-bold leading-tight ${
                                    isCurrent
                                      ? "text-[#24251f]"
                                      : isPassed
                                      ? "text-emerald-700"
                                      : "text-slate-400"
                                  }`}
                                >
                                  {s.label}
                                </p>
                                <span
                                  className={`text-[10px] mt-0.5 hidden xs:inline ${
                                    isCurrent
                                      ? "text-amber-800 font-semibold"
                                      : "text-slate-400"
                                  }`}
                                >
                                  {s.sub}
                                </span>
                              </div>
                            );
                          })}
                        </div>

                        {/* Progress Line */}
                        <div className="mt-5 h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                          <div
                            className="h-full bg-gradient-to-r from-amber-500 via-sky-500 to-emerald-600 transition-all duration-500"
                            style={{
                              width:
                                currentStage === 3
                                  ? "100%"
                                  : currentStage === 2
                                  ? "50%"
                                  : "15%",
                            }}
                          />
                        </div>

                        {/* Dynamic Status Banner Description */}
                        <div className="mt-3.5 rounded-xl bg-[#faf9f5] p-3.5 text-xs border border-[#eae7dc] flex items-center gap-2.5">
                          <Flaticon name="info" variant="sr" className="text-base text-[#90802a] shrink-0" />
                          <p className="text-[#5c5a52] leading-relaxed">
                            {currentStage === 3
                              ? "🎉 Pesanan telah sukses sampai dan diserahkan ke pembeli. Selamat menikmati oleh-oleh khas Dieng!"
                              : currentStage === 2
                              ? `🛵 ${
                                  order.courier_name
                                    ? `Kurir kami (${order.courier_name}) sedang dalam perjalanan mengantarkan pesanan ke lokasi Anda.`
                                    : "Kurir sedang meluncur dalam perjalanan menuju lokasi titik Maps Anda di kawasan Dieng."
                                }`
                              : "📦 Toko D OLEH - OLEH Dieng sedang menyiapkan dan mengemas paket pesanan Anda."}
                          </p>
                        </div>

                        {currentStage === 3 && (
                          <div className="mt-3.5">
                            <button
                              type="button"
                              onClick={() => {
                                try {
                                  localStorage.removeItem("karika_active_order");
                                  localStorage.removeItem(`karika_proof_${orderId}`);
                                } catch {}
                                window.location.href = "/";
                              }}
                              className="inline-flex w-full min-h-[42px] items-center justify-center gap-2 rounded-lg bg-[#15803D] hover:bg-[#166534] px-4 py-2.5 text-xs sm:text-sm font-semibold text-white transition shadow-xs active:scale-[0.99] cursor-pointer"
                            >
                              <Flaticon name="check" className="text-xs" />
                              <span>Selesai Pesanan</span>
                            </button>
                          </div>
                        )}
                      </>
                    );
                  })()}
                </div>
              </div>

              {/* QRIS PAYMENT SECTION (Displayed when QRIS & Pending) */}
              {order.payment_type === "qris" && order.payment_status !== "settlement" && (
                <div className="border-b border-[#efeee9] bg-gradient-to-b from-[#fdfbf3] to-white p-6 sm:p-8">
                  <div className="mx-auto max-w-sm text-center">
                    <div className="inline-flex items-center gap-1.5 rounded-full bg-amber-100/80 px-3 py-1 text-xs font-bold text-amber-900 border border-amber-300">
                      <Flaticon name="qr" variant="sr" className="text-xs text-amber-800" />
                      <span>Pembayaran QRIS Pesanan</span>
                    </div>

                    <h2 className="mt-2 text-xl font-bold tracking-tight text-[#292a23]">
                      Scan QRIS untuk Menyelesaikan Pesanan
                    </h2>
                    <p className="mt-1 text-xs text-[#77766f]">
                      Pindai kode QRIS di bawah menggunakan GoPay, ShopeePay, OVO, DANA, BCA
                      Mobile, atau Livin&apos; Mandiri.
                    </p>

                    {/* Official Styled QRIS Card */}
                    <div ref={qrisCardRef} className="mt-5 overflow-hidden rounded-2xl border-2 border-red-500/20 bg-white shadow-lg text-left">
                      {/* Red QRIS Banner */}
                      <div className="bg-gradient-to-r from-red-600 to-rose-700 px-4 py-2.5 text-white flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <div className="bg-white px-2 py-0.5 rounded shadow-xs">
                            <span className="font-black text-red-600 tracking-tighter text-sm">
                              QRIS
                            </span>
                          </div>
                          <span className="text-[10px] font-medium tracking-wide uppercase text-red-100">
                            Standar Pembayaran Nasional
                          </span>
                        </div>
                        <div className="bg-red-800/80 rounded px-1.5 py-0.5 text-[9px] font-bold text-white tracking-wider">
                          GPN
                        </div>
                      </div>

                      {/* Merchant Header */}
                      <div className="bg-slate-50/90 px-4 py-2.5 border-b border-slate-200/80 text-center">
                        <h3 className="text-xs font-black tracking-wide text-slate-900 uppercase">
                          {storeSettings?.qris_merchant_name || "D OLEH - OLEH DIENG"}
                        </h3>
                        <div className="flex items-center justify-center gap-2 mt-0.5 text-[10px] text-slate-500">
                          <span>Pembayaran QRIS Toko Resmi</span>
                          <span>•</span>
                          <span>Wonosobo</span>
                        </div>
                      </div>

                      {/* QR Display */}
                      <div className="p-4 flex flex-col items-center bg-white">
                        <div className="relative p-2 bg-white rounded-xl border-2 border-slate-200/80 shadow-xs max-w-xs flex items-center justify-center">
                          {storeSettings?.qris_image_url ? (
                            <img
                              src={storeSettings.qris_image_url}
                              alt={`QRIS Toko ${storeSettings.qris_merchant_name || "D OLEH - OLEH"}`}
                              className="max-h-64 sm:max-h-72 w-auto object-contain rounded-lg"
                            />
                          ) : qrDataUrl ? (
                            <img
                              src={qrDataUrl}
                              alt={`QRIS ${order.order_number}`}
                              className="w-48 h-48 sm:w-56 sm:h-56 object-contain"
                            />
                          ) : (
                            <div className="w-48 h-48 sm:w-56 sm:h-56 flex flex-col items-center justify-center bg-slate-50 text-slate-400">
                              <Flaticon name="spinner" className="animate-spin text-2xl text-[#E25C00]" />
                              <span className="mt-2 text-xs font-semibold">
                                Memuat QR Code...
                              </span>
                            </div>
                          )}

                          {!storeSettings?.qris_image_url && (
                            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                              <div className="bg-white/95 px-2 py-0.5 rounded border border-[#E25C00] shadow-xs">
                                <span className="text-[10px] font-black tracking-tight text-[#E25C00]">
                                  QRIS
                                </span>
                              </div>
                            </div>
                          )}
                        </div>

                        {/* Amount */}
                        <div className="mt-3 text-center">
                          <p className="text-[11px] font-medium text-slate-500">
                            Total Tagihan Sesuai Pesanan
                          </p>
                          <p className="text-2xl font-black text-[#E25C00] tracking-tight">
                            Rp{order.total_amount.toLocaleString("id-ID")}
                          </p>
                          <p className="text-[10px] text-slate-500 mt-0.5">
                            *Transfer sesuai nominal di atas untuk verifikasi pesanan
                          </p>
                        </div>

                        {/* Mini pill */}
                        <div className="mt-3 w-full rounded-xl bg-slate-50 p-2.5 text-[11px] border border-slate-200/70 space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="text-slate-500">No. Pesanan:</span>
                            <span className="font-mono font-bold text-slate-800">
                              {order.order_number}
                            </span>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="text-slate-500">Pelanggan:</span>
                            <span className="font-semibold text-slate-800">
                              {order.customer_name}
                            </span>
                          </div>
                        </div>

                        {/* Petunjuk Pembayaran */}
                        <div className="mt-3 w-full rounded-xl bg-orange-50/70 p-3 text-[11px] border border-orange-200/80 space-y-1.5 text-left text-orange-950">
                          <p className="font-bold text-xs text-[#E25C00] flex items-center gap-1.5">
                            <Flaticon name="info" variant="sr" className="text-xs" />
                            <span>Cara Bayar Menggunakan QRIS:</span>
                          </p>
                          <ol className="list-decimal list-inside space-y-1 text-slate-700 text-[11px]">
                            <li>Buka aplikasi m-Banking (BCA, BRImo, Livin Mandiri, dll) atau e-Wallet (GoPay, OVO, DANA, ShopeePay).</li>
                            <li>Scan barcode QRIS di atas.</li>
                            <li>Masukkan nominal tagihan: <strong>Rp{order.total_amount.toLocaleString("id-ID")}</strong>.</li>
                            <li>Setelah transfer selesai, unggah foto bukti transfer di bawah.</li>
                          </ol>
                        </div>
                      </div>

                      {/* Footer supported apps */}
                      <div className="bg-slate-50 px-4 py-2.5 text-center border-t border-slate-100">
                        <p className="text-[9px] text-slate-500 leading-relaxed">
                          BCA Mobile, Livin&apos; Mandiri, BRImo, BNI, GoPay, OVO, DANA, ShopeePay &amp; Seluruh
                          Aplikasi Pembayaran QRIS.
                        </p>
                      </div>
                    </div>

                    <div className="mt-3">
                      <button
                        type="button"
                        onClick={handleDownloadQrisCard}
                        disabled={isDownloadingQrisCard || (!storeSettings?.qris_image_url && !qrDataUrl)}
                        className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-[#d94b24] bg-[#E25C00] px-4 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-[#c84f00] disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        <Flaticon name={isDownloadingQrisCard ? "spinner" : "download"} className={isDownloadingQrisCard ? "animate-spin" : ""} />
                        <span>{isDownloadingQrisCard ? "Menyiapkan gambar..." : "Unduh Kartu QRIS"}</span>
                      </button>
                      {qrisDownloadError && (
                        <p role="alert" className="mt-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800">
                          {qrisDownloadError}
                        </p>
                      )}
                    </div>

                    <div className="mt-5 space-y-3">

                      {/* Bukti yang sudah tersimpan tidak bisa diganti karena status pembayaran bisa sudah final. */}
                      {order.payment_proof_url || order.payment_proof_uploaded_at ? (
                        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-left text-xs text-emerald-900">
                          <p className="font-bold">Bukti transfer sudah tersimpan.</p>
                          <p className="mt-1">Untuk menanyakan pesanan, gunakan tombol Chat Admin di bawah.</p>
                        </div>
                      ) : (
                      <div className="rounded-2xl border-2 border-dashed border-amber-300 bg-amber-50/70 p-4 text-left space-y-2.5">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-amber-950 flex items-center gap-1.5">
                            <Flaticon name="picture" className="text-xs text-amber-700" />
                            <span>Unggah Foto Bukti Transfer / Struk QRIS:</span>
                          </span>
                          {paymentProof && (
                            <span className="text-[10px] font-bold text-emerald-800 bg-emerald-100 border border-emerald-300 px-2 py-0.5 rounded-full">
                              ✓ Bukti Tersimpan
                            </span>
                          )}
                        </div>

                        <p className="text-[11px] text-amber-900/80 leading-relaxed">
                          Pilih screenshot m-banking atau foto bukti transfer Anda agar otomatis terlampir saat konfirmasi ke WhatsApp admin.
                        </p>

                        <div className="flex items-center gap-2">
                          <label className="flex-1 cursor-pointer flex items-center justify-center gap-1.5 rounded-xl border border-amber-300 bg-white hover:bg-amber-100/50 py-2 px-3 text-xs font-bold text-amber-950 transition shadow-2xs">
                            <Flaticon name="camera" className="text-xs text-amber-700" />
                            <span>{paymentProof ? "Ganti Foto Bukti" : "Ambil Foto / Pilih Struk"}</span>
                            <input
                              type="file"
                              accept="image/*"
                              onChange={handleFileProofChange}
                              className="hidden"
                            />
                          </label>

                          {paymentProof && (
                            <button
                              type="button"
                              onClick={() => {
                                setPaymentProof(null);
                                try {
                                  localStorage.removeItem(`karika_proof_${orderId}`);
                                } catch {}
                              }}
                              className="rounded-xl border border-rose-200 bg-white p-2 text-rose-600 hover:bg-rose-50 text-xs font-bold"
                              title="Hapus Bukti"
                            >
                              Hapus
                            </button>
                          )}
                        </div>

                        {paymentProof && (
                          <div className="mt-2 relative rounded-xl overflow-hidden border border-amber-200 bg-white p-2">
                            <img
                              src={paymentProof}
                              alt="Bukti Transfer QRIS"
                              className="w-full max-h-48 object-contain rounded-lg"
                            />
                            <p className="mt-1 text-[10px] text-center text-slate-500 font-medium">
                              Foto bukti transfer siap dikirimkan ke WhatsApp admin toko.
                            </p>
                          </div>
                        )}
                      </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Delivery Details */}
              <div className="p-6 sm:p-8 space-y-5">
                <div className="overflow-hidden rounded-2xl border border-amber-200/90 bg-[#fffdf5] shadow-xs">
                  {/* Header Bar */}
                  <div className="flex items-center justify-between border-b border-amber-100 bg-[#fff9e6] px-4 py-3">
                    <div className="flex items-center gap-2">
                      <Flaticon name="marker" variant="sr" className="text-base text-[#E25C00]" />
                      <span className="text-xs font-bold uppercase tracking-wider text-[#63530f]">
                        Titik Pengantaran &amp; Alamat
                      </span>
                    </div>
                    {order.delivery_distance_km ? (
                      <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-bold text-amber-900 border border-amber-200">
                        Jarak: ~{order.delivery_distance_km} km dari Toko Dieng
                      </span>
                    ) : null}
                  </div>

                  <div className="p-4 space-y-4">
                    {/* Primary GPS Coordinates Point (Google Maps Integrated) */}
                    <div className="rounded-xl border border-amber-200 bg-white p-3.5 shadow-2xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-1.5">
                            <span className="inline-block h-2 w-2 rounded-full bg-emerald-500" />
                            <p className="text-xs font-bold text-[#24251f]">
                              Titik Pasti Kurir (Google Maps Terintegrasi)
                            </p>
                          </div>
                          {order.coordinates ? (
                            <p className="mt-1 font-mono text-[11px] text-[#7a7457]">
                              Koordinat GPS: {order.coordinates.lat.toFixed(6)}, {order.coordinates.lng.toFixed(6)}
                            </p>
                          ) : (
                            <p className="mt-1 text-xs text-[#7a7457]">
                              Kawasan Dieng (Radius 8 km)
                            </p>
                          )}
                        </div>

                        {order.coordinates && (
                          <div className="flex items-center gap-2">
                            <a
                              target="_blank"
                              rel="noreferrer"
                              href={`https://www.google.com/maps/dir/?api=1&destination=${order.coordinates.lat},${order.coordinates.lng}`}
                              className="inline-flex items-center gap-1.5 rounded-xl bg-[#292a23] px-3.5 py-2 text-xs font-bold text-[#E25C00] hover:bg-black transition shadow-xs"
                            >
                              <Flaticon name="marker" variant="sr" className="text-xs" />
                              <span>🧭 Rute Navigasi Google Maps</span>
                            </a>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Secondary Benchmark / Detail Notes */}
                    <div className="rounded-xl border border-[#dedbd0] bg-[#faf9f5] p-3.5">
                      <p className="text-[11px] font-bold uppercase tracking-wider text-[#63625b]">
                        Detail Patokan Alamat Tambahan (Pendukung):
                      </p>
                      <p className="mt-1.5 font-medium text-sm leading-6 text-[#292a23]">
                        {order.delivery_address || "Tidak ada catatan tambahan."}
                      </p>
                    </div>

                    {/* Contact Info (Clean recipient info without duplicate WA CTA) */}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-amber-100/80 pt-3 text-xs text-[#57534E]">
                      <div>
                        Penerima: <strong className="text-[#1C1917] font-bold">{order.customer_name}</strong>
                        <span className="mx-2">•</span>
                        WhatsApp: <strong className="font-mono text-[#1C1917] font-bold tabular-nums">{order.customer_phone}</strong>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Items Breakdown */}
                <div className="border-t border-[#efeee9] pt-5">
                  <p className="mb-3 flex items-center gap-2 font-bold text-sm">
                    <Flaticon name="box-check" variant="sr" className="text-base text-[#E25C00]" />
                    <span>Rincian Belanja Oleh-Oleh</span>
                  </p>
                  <div className="space-y-2">
                    {order.items.map((item, index) => (
                      <div
                        key={`${item.menu_id}-${index}`}
                        className="flex justify-between items-center text-sm py-1.5 border-b border-[#f3f2ec] last:border-0"
                      >
                        <div>
                          <span className="font-semibold">{item.name}</span>
                          <span className="ml-2 text-xs text-[#77766f]">
                            ({item.qty} paket × Rp{item.price.toLocaleString("id-ID")})
                          </span>
                        </div>
                        <span className="font-bold shrink-0">
                          Rp{item.subtotal.toLocaleString("id-ID")}
                        </span>
                      </div>
                    ))}
                  </div>

                  <div className="mt-4 flex justify-between items-center border-t border-[#efeee9] pt-4 font-bold text-base">
                    <span>Total Tagihan</span>
                    <span className="text-xl text-[#E25C00]">
                      Rp{order.total_amount.toLocaleString("id-ID")}
                    </span>
                  </div>
                </div>

                {/* COD CONFIRMATION NOTICE (Bottom duplicate QRIS upload form removed; QRIS uses top upload box) */}
                {order.payment_status !== "failed" && (order.payment_type === "cod" || order.payment_type === "cash") && (
                  <div className="rounded-xl border border-[#E6E1D6] bg-[#FAF8F5] p-4 flex items-start gap-3">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#FEF3C7] text-[#B45309] border border-[#FDE68A]">
                      <Flaticon name="wallet" variant="sr" className="text-sm" />
                    </div>
                    <div className="space-y-1">
                      <p className="text-xs font-bold text-[#1C1917] uppercase tracking-wider">
                        Pembayaran Tunai (COD)
                      </p>
                      <p className="text-xs text-[#57534E] leading-relaxed">
                        Siapkan uang pas sebesar{" "}
                        <strong className="font-mono font-bold text-[#1C1917] tabular-nums">
                          Rp{order.total_amount.toLocaleString("id-ID")}
                        </strong>{" "}
                        saat kurir tiba di lokasi pengantaran. Tidak perlu mengunggah bukti transfer.
                      </p>
                    </div>
                  </div>
                )}

                {/* Single Unified WhatsApp Confirmation CTA */}
                <div className="pt-2">
                  {proofUploadError && !order.payment_proof_url && !order.payment_proof_uploaded_at && order.payment_status !== "settlement" && (
                    <div className="mb-3 rounded-lg bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800 flex items-start gap-2">
                      <Flaticon name="exclamation" className="text-sm shrink-0 mt-0.5" />
                      <span>{proofUploadError}</span>
                    </div>
                  )}
                  <button
                    onClick={handleConfirmPayment}
                    disabled={isUploadingProof}
                    className="inline-flex w-full min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#15803D] px-5 py-3.5 text-sm font-semibold text-white hover:bg-[#166534] active:scale-[0.99] transition shadow-xs disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isUploadingProof ? (
                      <>
                        <Flaticon name="spinner" className="animate-spin text-base" />
                        <span>Mengunggah &amp; Mengirim...</span>
                      </>
                    ) : (
                      <>
                        <Flaticon name="whatsapp" variant="brands" className="text-base" />
                        <span>
                        {hasContactedAdmin
                          ? "Chat WA ke Admin"
                          : "Konfirmasi Pesanan ke Admin"}
                        </span>
                      </>
                    )}
                  </button>
                  <p className="mt-2 text-center text-xs text-[#85857c]">
                    Admin toko akan langsung mengecek kesiapan paket dan mengabari kurir pengantar.
                  </p>

                  {showBuyerModificationNotice && (
                    <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-left text-xs text-amber-950">
                      <p className="font-bold">Pesanan tidak dapat diedit atau dibatalkan dari halaman ini.</p>
                      <p className="mt-1 leading-relaxed">
                        {buyerModificationBlockedReason || "Hubungi admin melalui tombol WhatsApp di atas jika perlu mengubah pesanan."}
                      </p>
                    </div>
                  )}

                  {canBuyerModify && (
                    <div className="mt-4 pt-4 border-t border-[#efeee9] grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        onClick={handleOpenBuyerEdit}
                        className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#d8d5c7] bg-[#faf9f5] px-4 py-2.5 text-xs font-bold text-[#24251f] hover:bg-[#f0eee6] transition"
                      >
                        <Flaticon name="edit" className="text-xs text-[#E25C00]" />
                        <span>Edit Pesanan</span>
                      </button>
                      <button
                        type="button"
                        disabled={isCancellingOrder}
                        onClick={handleBuyerCancelOrder}
                        className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-50 transition"
                      >
                        <Flaticon name="trash" className="text-xs" />
                        <span>{isCancellingOrder ? "Membatalkan..." : "Batalkan Pesanan"}</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>

            <p className="text-center text-xs text-[#85857c]">
              Halaman ini memeriksa pembaruan status secara otomatis. Anda juga dapat memantau status pesanan kapan saja langsung dari halaman katalog.
            </p>
          </div>
        )}

        {/* MODAL EDIT PESANAN PEMBELI */}
        {isBuyerEditOpen && order && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/70 backdrop-blur-xs overflow-y-auto"
            onClick={() => !isSavingBuyerEdit && setIsBuyerEditOpen(false)}
          >
            <div
              className="relative w-full max-w-lg rounded-3xl bg-white shadow-2xl border border-slate-200 overflow-hidden my-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-slate-100 p-4 bg-slate-50">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Edit Pesanan #{order.order_number}</h3>
                  <p className="text-[11px] text-slate-500">Minimum total 5 paket oleh-oleh.</p>
                </div>
                <button
                  type="button"
                  onClick={() => !isSavingBuyerEdit && setIsBuyerEditOpen(false)}
                  className="rounded-full p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200 transition"
                >
                  <Flaticon name="cross" className="text-xs" />
                </button>
              </div>

              <form onSubmit={handleSubmitBuyerEdit} className="p-4 sm:p-5 space-y-3.5 max-h-[75vh] overflow-y-auto text-xs">
                {buyerActionError && (
                  <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-rose-700 font-semibold">
                    {buyerActionError}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Nama Pemesan</label>
                    <input
                      type="text"
                      required
                      minLength={2}
                      maxLength={120}
                      value={buyerEditForm.customer_name}
                      onChange={(e) => setBuyerEditForm({ ...buyerEditForm, customer_name: e.target.value })}
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 font-semibold text-slate-800 focus:border-[#E25C00] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">No. WhatsApp</label>
                    <input
                      type="text"
                      required
                      value={buyerEditForm.customer_phone}
                      onChange={(e) => setBuyerEditForm({ ...buyerEditForm, customer_phone: e.target.value })}
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 font-semibold text-slate-800 focus:border-[#E25C00] focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">Alamat Pengantaran</label>
                  <textarea
                    required
                    rows={2}
                    minLength={8}
                    maxLength={500}
                    value={buyerEditForm.delivery_address}
                    onChange={(e) => setBuyerEditForm({ ...buyerEditForm, delivery_address: e.target.value })}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 font-semibold text-slate-800 focus:border-[#E25C00] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1.5">Daftar Item</label>
                  <div className="space-y-2">
                    {buyerEditForm.items.map((item, idx) => (
                      <div key={item.productId} className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
                        <div className="min-w-0">
                          <p className="font-bold text-slate-800 truncate">{item.name}</p>
                          <p className="text-[11px] text-slate-500">Rp{item.price.toLocaleString("id-ID")} / paket</p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              setBuyerEditForm((prev) => ({
                                ...prev,
                                items: prev.items
                                  .map((it, i) => (i === idx ? { ...it, qty: Math.max(0, it.qty - 1) } : it))
                                  .filter((it) => it.qty > 0),
                              }))
                            }
                            className="h-7 w-7 rounded-full border border-slate-300 bg-white font-bold hover:bg-slate-100"
                          >
                            -
                          </button>
                          <span className="w-6 text-center font-black text-slate-900">{item.qty}</span>
                          <button
                            type="button"
                            onClick={() =>
                              setBuyerEditForm((prev) => ({
                                ...prev,
                                items: prev.items.map((it, i) =>
                                  i === idx ? { ...it, qty: Math.min(99, it.qty + 1) } : it
                                ),
                              }))
                            }
                            className="h-7 w-7 rounded-full bg-[#E25C00] text-white font-bold hover:bg-[#c84f00]"
                          >
                            +
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  {buyerCatalogProducts.length > 0 && (
                    <div className="mt-2.5">
                      <select
                        defaultValue=""
                        onChange={(e) => {
                          const pid = e.target.value;
                          if (!pid) return;
                          const prod = buyerCatalogProducts.find((p) => p.id === pid);
                          if (!prod) return;
                          setBuyerEditForm((prev) => {
                            const exists = prev.items.find((i) => i.productId === pid);
                            if (exists) {
                              return {
                                ...prev,
                                items: prev.items.map((i) =>
                                  i.productId === pid ? { ...i, qty: Math.min(99, i.qty + 1) } : i
                                ),
                              };
                            }
                            return {
                              ...prev,
                              items: [...prev.items, { productId: prod.id, name: prod.name, price: prod.price, qty: 1 }],
                            };
                          });
                          e.target.value = "";
                        }}
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700"
                      >
                        <option value="">+ Tambah Produk Lain...</option>
                        {buyerCatalogProducts
                          .filter((p) => p.is_available !== false && Number(p.stock_qty ?? 0) > 0)
                          .map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} (Rp{Number(p.price).toLocaleString("id-ID")} · Stok: {p.stock_qty ?? 0})
                            </option>
                          ))}
                      </select>
                    </div>
                  )}
                </div>

                <div className="pt-2 border-t border-slate-100 flex items-center justify-between">
                  <span className="font-bold text-slate-700">
                    Total:{" "}
                    <strong className="text-[#E25C00]">
                      Rp{buyerEditForm.items.reduce((s, i) => s + i.price * i.qty, 0).toLocaleString("id-ID")}
                    </strong>
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={isSavingBuyerEdit}
                      onClick={() => setIsBuyerEditOpen(false)}
                      className="rounded-xl bg-slate-200 px-4 py-2 font-bold text-slate-700 hover:bg-slate-300"
                    >
                      Tutup
                    </button>
                    <button
                      type="submit"
                      disabled={isSavingBuyerEdit}
                      className="rounded-xl bg-[#E25C00] px-4 py-2 font-bold text-white hover:bg-[#c84f00] disabled:opacity-50"
                    >
                      {isSavingBuyerEdit ? "Menyimpan..." : "Simpan Perubahan"}
                    </button>
                  </div>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* MODAL PREVIEW FOTO STRUK PEMBELI */}
        {previewProofModalOpen && (order?.payment_proof_url || paymentProof) && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/70 backdrop-blur-xs"
            onClick={() => setPreviewProofModalOpen(false)}
          >
            <div
              className="relative w-full max-w-lg bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[90vh]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-slate-100 p-4 bg-slate-50">
                <div className="flex items-center gap-2">
                  <Flaticon name="picture" className="text-sm text-emerald-600" />
                  <h3 className="text-sm font-bold text-slate-800">Bukti Struk Transfer Pembeli</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setPreviewProofModalOpen(false)}
                  className="rounded-full p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200 transition"
                >
                  <Flaticon name="cross" className="text-xs" />
                </button>
              </div>

              <div className="p-4 overflow-y-auto flex-1 flex items-center justify-center bg-slate-900/5">
                <img
                  src={order?.payment_proof_url || paymentProof!}
                  alt="Struk Transfer Penuh"
                  className="max-w-full max-h-[70vh] object-contain rounded-xl shadow-xs"
                />
              </div>

              <div className="p-3 border-t border-slate-100 bg-white flex items-center justify-between text-xs">
                <span className="text-slate-500 font-mono text-[11px]">
                  Order: #{order?.order_number}
                </span>
                <button
                  type="button"
                  onClick={() => setPreviewProofModalOpen(false)}
                  className="rounded-xl bg-slate-900 text-white font-bold px-4 py-2 hover:bg-black transition"
                >
                  Tutup
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
