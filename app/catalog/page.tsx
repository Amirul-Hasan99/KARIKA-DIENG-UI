"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import confetti from "canvas-confetti";
import DeliveryLocationPicker from "@/components/customer/DeliveryLocationPicker";
import { DELIVERY_POINTS, getDeliveryPoint, type DeliveryPointId } from "@/lib/delivery-points";
import { Flaticon } from "@/components/ui/Flaticon";
import { BrandLogoIcon } from "@/components/ui/BrandLogo";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

import { INITIAL_KARIKA_PRODUCTS, KarikaProduct } from "@/lib/karika-products-data";
import { ProductStockBadge } from "@/components/ProductCardMeta";
import {
  buildActiveOrderStoragePayload,
  buildCheckoutSuccessDisplay,
  CheckoutSuccessDisplayState,
  clearIdempotencyStateOnDefiniteOutcome,
  computeClientPayloadHash,
  handleCheckoutModalClose,
  markIdempotencyAttemptUncertain,
  MinimalActiveOrderStorage,
  readStoredIdempotencyState,
  resolveIdempotencyStateForPayload,
} from "@/lib/checkout-idempotency";

const rupiah = (n: number) => `Rp${n.toLocaleString("id-ID")}`;
type Product = KarikaProduct;

type ActiveOrderState = MinimalActiveOrderStorage;

const deliveryStatusText: Record<string, { label: string; color: string }> = {
  pending: { label: "Menunggu Konfirmasi Toko", color: "bg-amber-100 text-amber-900 border-amber-300" },
  assigned: { label: "Kurir Ditugaskan", color: "bg-blue-100 text-blue-900 border-blue-300" },
  picked_up: { label: "Kurir Dalam Perjalanan", color: "bg-purple-100 text-purple-900 border-purple-300" },
  delivered: { label: "Pesanan Telah Tiba", color: "bg-emerald-100 text-emerald-900 border-emerald-300" },
  failed_attempt: { label: "Pengantaran Tertunda", color: "bg-rose-100 text-rose-900 border-rose-300" },
};

export default function CatalogPage() {
  const [products, setProducts] = useState<Product[]>(INITIAL_KARIKA_PRODUCTS);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("Semua");
  const [cart, setCart] = useState<Record<string, number>>({});
  const [selected, setSelected] = useState<Product | null>(null);
  const [checkout, setCheckout] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [payment, setPayment] = useState<"qris" | "cod">("qris");
  const [deliveryMode, setDeliveryMode] = useState<"meeting-point" | "manual-location">("meeting-point");
  const [selectedDeliveryPoint, setSelectedDeliveryPoint] = useState<DeliveryPointId>(DELIVERY_POINTS[0].id);
  const [hasUncertainCheckout, setHasUncertainCheckout] = useState(false);
  const [uncertainMismatch, setUncertainMismatch] = useState(false);
  const [createdSuccessOrder, setCreatedSuccessOrder] = useState<CheckoutSuccessDisplayState | null>(null);
  const [countdown, setCountdown] = useState<number>(5);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const existing = readStoredIdempotencyState(window.sessionStorage);
    if (existing?.status === "uncertain") {
      setHasUncertainCheckout(true);
    }
  }, []);

  // Auto-redirect countdown to tracking page when checkout succeeds
  useEffect(() => {
    if (!createdSuccessOrder) return;
    if (countdown <= 0) {
      location.assign(`/orders/${createdSuccessOrder.orderId}`);
      return;
    }
    const timer = setTimeout(() => {
      setCountdown((c) => c - 1);
    }, 1000);
    return () => clearTimeout(timer);
  }, [createdSuccessOrder, countdown]);

  // Load latest live products & stock from admin API
  useEffect(() => {
    const fetchLiveProducts = async () => {
      try {
        const res = await fetch("/api/products", { cache: "no-store" });
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data.products)) {
            setProducts(data.products);
          }
        }
      } catch (err) {
        console.warn("Using offline fallback products:", err);
      }
    };
    void fetchLiveProducts();
  }, []);
  
  // Tracking feature state
  const [activeOrder, setActiveOrder] = useState<ActiveOrderState | null>(null);
  const [showTrackingModal, setShowTrackingModal] = useState(false);
  const [trackingSearchQuery, setTrackingSearchQuery] = useState("");
  const [trackingSearchResults, setTrackingSearchResults] = useState<any[]>([]);
  const [isSearchingTracking, setIsSearchingTracking] = useState(false);
  const [searchError, setSearchError] = useState("");

  const categories = ["Semua", "Carica", "Makanan", "Camilan", "Minuman"];
  const visible = useMemo(
    () =>
      products.filter(
        (p) =>
          (category === "Semua" || p.group === category) &&
          `${p.name} ${p.description}`.toLowerCase().includes(query.toLowerCase())
      ),
    [category, query, products]
  );

  // Pagination State for 9 products per page (3x3 grid)
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 9;

  useEffect(() => {
    setCurrentPage(1);
  }, [category, query]);

  const totalPages = Math.max(1, Math.ceil(visible.length / itemsPerPage));
  const startIndex = (currentPage - 1) * itemsPerPage;
  const paginatedProducts = visible.slice(startIndex, startIndex + itemsPerPage);

  const handlePageChange = (newPage: number) => {
    if (newPage >= 1 && newPage <= totalPages) {
      setCurrentPage(newPage);
      const el = document.getElementById("catalog-grid-top");
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }
  };

  const count = Object.values(cart).reduce((a, b) => a + b, 0);
  const total = products.reduce((s, p) => s + p.price * (cart[p.id] || 0), 0);

  // Load and sync cart from localStorage
  useEffect(() => {
    try {
      const savedCart = localStorage.getItem("karika_cart");
      if (savedCart) {
        setCart(JSON.parse(savedCart));
      }
    } catch {}
  }, []);

  const change = (id: string, delta: number) => {
    const prod = products.find((p) => p.id === id);
    const maxAllowed = prod
      ? prod.is_available === false
        ? 0
        : Math.min(99, Math.max(0, Math.floor(Number(prod.stock_qty ?? 0) || 0)))
      : 99;

    setCart((c) => {
      const nextVal = Math.max(0, Math.min(maxAllowed, (c[id] || 0) + delta));
      const n = { ...c, [id]: nextVal };
      if (!n[id]) delete n[id];
      try {
        localStorage.setItem("karika_cart", JSON.stringify(n));
      } catch {}
      return n;
    });
  };

  // Poll active order from localStorage & backend
  useEffect(() => {
    const checkActiveOrder = async () => {
      try {
        const raw = localStorage.getItem("karika_active_order");
        if (!raw) return;
        const parsed = JSON.parse(raw) as ActiveOrderState;
        if (!parsed.orderId) return;

        // Fetch fresh status from API
        const res = await fetch(`/api/orders/${encodeURIComponent(parsed.orderId)}`, {
          cache: "no-store",
        });
        if (res.ok) {
          const data = await res.json();
          if (data.order) {
            const updated: ActiveOrderState = buildActiveOrderStoragePayload({
              orderId: data.order.id,
              orderNumber: data.order.order_number,
              deliveryDistanceKm: data.order.delivery_distance_km ?? parsed.deliveryDistanceKm,
              totalAmount: data.order.total_amount,
              paymentType: data.order.payment_type,
              paymentStatus: data.order.payment_status,
              deliveryStatus: data.order.delivery_status || "pending",
              updatedAt: new Date().toISOString(),
            });
            setActiveOrder(updated);
            localStorage.setItem("karika_active_order", JSON.stringify(updated));
            return;
          }
        }
        setActiveOrder(parsed);
      } catch {}
    };

    void checkActiveOrder();
    const interval = setInterval(checkActiveOrder, 5000);
    return () => clearInterval(interval);
  }, []);

  // Search orders by phone or order number
  const handleSearchOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trackingSearchQuery.trim()) return;
    setIsSearchingTracking(true);
    setSearchError("");
    setTrackingSearchResults([]);

    try {
      const res = await fetch(`/api/orders/search?q=${encodeURIComponent(trackingSearchQuery.trim())}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Gagal mencari pesanan.");
      if (!data.orders || data.orders.length === 0) {
        setSearchError("Tidak ditemukan pesanan dengan nomor tersebut.");
      } else {
        setTrackingSearchResults(data.orders);
      }
    } catch (err: any) {
      setSearchError(err?.message || "Gangguan saat mencari pesanan.");
    } finally {
      setIsSearchingTracking(false);
    }
  };

  async function submitOrder(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const f = new FormData(event.currentTarget);
    const selectedPoint = deliveryMode === "meeting-point" ? getDeliveryPoint(selectedDeliveryPoint) : undefined;
    const lat = selectedPoint?.coordinates.lat ?? Number(f.get("lat"));
    const lng = selectedPoint?.coordinates.lng ?? Number(f.get("lng"));
    const addressDetail = String(f.get("addressDetail") || "").trim();
    const address = deliveryMode === "meeting-point"
      ? `${selectedPoint?.name || ""}${addressDetail ? ` — ${addressDetail}` : ""}`
      : String(f.get("address") || "");
    const orderItemsPayload = products
      .filter((p) => cart[p.id])
      .map((p) => ({ productId: p.id, qty: cart[p.id] }));

    const storage = typeof window !== "undefined" ? window.sessionStorage : null;
    const payloadHash = computeClientPayloadHash({
      customerName: String(f.get("name") || ""),
      customerPhone: String(f.get("phone") || ""),
      address,
      coordinates: { lat, lng },
      paymentType: payment,
      items: orderItemsPayload,
    });

    const resolved = resolveIdempotencyStateForPayload(storage, payloadHash);
    if (resolved.action === "uncertain_payload_mismatch") {
      setHasUncertainCheckout(true);
      setUncertainMismatch(true);
      setError(
        "Data pesanan berubah setelah percobaan checkout yang belum pasti. Gunakan data semula untuk memulihkan pesanan tanpa duplikat, atau periksa Lacak Pesanan sebelum memulai checkout baru."
      );
      return;
    }

    const activeIdemKey = resolved.state.key;
    markIdempotencyAttemptUncertain(storage, activeIdemKey, payloadHash);
    setHasUncertainCheckout(true);
    setUncertainMismatch(false);
    setBusy(true);

    try {
      const response = await fetch("/api/orders/checkout", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": activeIdemKey,
        },
        body: JSON.stringify({
          customerName: f.get("name"),
          customerPhone: f.get("phone"),
          address,
          coordinates: { lat, lng },
          deliveryPointId: selectedPoint?.id || null,
          paymentType: payment,
          idempotencyKey: activeIdemKey,
          items: orderItemsPayload,
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        if (data.orderCreated === false || response.status === 400 || response.status === 422) {
          // The API confirmed no order was created (for example, rate-limit
          // storage is unavailable or the transaction rolled back).
          clearIdempotencyStateOnDefiniteOutcome(storage);
          setHasUncertainCheckout(false);
          setUncertainMismatch(false);
        }
        throw new Error(data.error || "Checkout belum dapat diproses.");
      }

      clearIdempotencyStateOnDefiniteOutcome(storage);
      setHasUncertainCheckout(false);
      setUncertainMismatch(false);

      // Save minimal non-PII tracking metadata to localStorage
      const activeOrderData = buildActiveOrderStoragePayload({
        orderId: data.orderId,
        orderNumber: data.orderNumber,
        deliveryDistanceKm: Number(data.deliveryDistanceKm || 0),
        totalAmount: data.totalAmount || total,
        paymentType: payment,
        paymentStatus: "pending",
        deliveryStatus: "pending",
        updatedAt: new Date().toISOString(),
      });
      localStorage.setItem("karika_active_order", JSON.stringify(activeOrderData));
      localStorage.removeItem("karika_cart");
      setCart({});
      setCheckout(false);
      setBusy(false);
      // Keep customerName & customerPhone strictly in ephemeral React state for the success modal
      setCreatedSuccessOrder(
        buildCheckoutSuccessDisplay(
          activeOrderData,
          String(f.get("name") || ""),
          String(f.get("phone") || "")
        )
      );
      setCountdown(5);

      try {
        confetti({ particleCount: 80, spread: 70, origin: { y: 0.6 } });
      } catch {}
    } catch (e) {
      setError(e instanceof Error ? e.message : "Checkout gagal. Coba lagi.");
      setBusy(false);
    }
  }

  const closeCheckoutModal = () => {
    if (busy) return;
    if (typeof window !== "undefined") {
      handleCheckoutModalClose(window.sessionStorage);
    }
    setCheckout(false);
  };

  const handleStartFreshAfterUncertain = () => {
    if (typeof window !== "undefined") {
      clearIdempotencyStateOnDefiniteOutcome(window.sessionStorage);
    }
    setHasUncertainCheckout(false);
    setUncertainMismatch(false);
    setError("");
  };

  const dismissActiveOrder = () => {
    localStorage.removeItem("karika_active_order");
    setActiveOrder(null);
  };

  return (
    <main className="min-h-screen bg-[#f8f7f2] text-[#24251f]">
      {/* Top Navbar */}
      <header className="sticky top-0 z-20 border-b border-[#e9e7dc] bg-[#f8f7f2]/95 backdrop-blur">
        <nav className="mx-auto flex h-[62px] sm:h-[68px] max-w-7xl items-center justify-between px-3 sm:px-8">
          <div className="flex items-center gap-2 sm:gap-3">
            <Link href="/" className="flex items-center gap-2.5 sm:gap-3 group">
              <span className="flex h-10 w-14 sm:h-11 sm:w-16 items-center justify-center shrink-0 rounded-xl overflow-hidden shadow-xs border border-[#1b3d2b]/20 bg-[#163826]">
                <img
                  src="/images/logo-d-oleh2.webp"
                  alt="D OLEH-OLEH"
                  className="h-full w-full object-cover rounded-xl transition-transform duration-300 group-hover:scale-105"
                />
              </span>
              <span className="text-base xs:text-lg sm:text-xl font-black tracking-tight text-[#24251f] whitespace-nowrap">
                D OLEH - OLEH
              </span>
            </Link>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2">
            {/* Pantau Pengiriman Button */}
            <button
              onClick={() => setShowTrackingModal(true)}
              className={`relative inline-flex items-center gap-1 sm:gap-1.5 rounded-full px-2.5 sm:px-3.5 py-1.5 sm:py-2 text-xs font-bold transition border shrink-0 ${
                activeOrder
                  ? "bg-amber-100/90 text-amber-900 border-amber-300 shadow-xs"
                  : "bg-white text-[#68685f] border-[#e4e1d7] hover:bg-[#f3f0e6]"
              }`}
            >
              <Flaticon name="truck-side" variant="sr" className="text-xs text-[#E25C00]" />
              <span className="hidden xs:inline">Pantau</span> Pesanan
              {activeOrder && (
                <span className="inline-block h-2 w-2 rounded-full bg-emerald-500 animate-ping ml-0.5" />
              )}
            </button>

            <a
              href="https://www.google.com/maps/search/?api=1&query=Titik+0+Dieng"
              target="_blank"
              rel="noreferrer"
              className="hidden items-center gap-1.5 rounded-full px-3 py-2 text-xs font-medium text-[#68685f] hover:bg-white md:flex"
            >
              <Flaticon name="marker" variant="sr" className="text-xs text-[#E25C00]" />
              Area antar 8 km
            </a>

            <button
              onClick={() => setCheckout(true)}
              className="relative inline-flex items-center gap-1.5 sm:gap-2 rounded-full bg-[#282922] px-3 sm:px-4 py-2 sm:py-2.5 text-xs sm:text-sm font-semibold text-white hover:bg-black transition cursor-pointer shrink-0"
            >
              <Flaticon name="shopping-bag" variant="sr" className="text-sm" />
              <span className="hidden xs:inline">Keranjang</span>
              {count > 0 && (
                <span className="grid h-5 min-w-5 place-items-center rounded-full bg-[#E25C00] px-1 text-[11px] font-bold text-white">
                  {count}
                </span>
              )}
            </button>
          </div>
        </nav>
      </header>

      {/* ACTIVE ORDER LIVE TRACKING BANNER (User Request: Jangan hilangkan statusnya di katalog) */}
      {activeOrder && (
        <aside aria-label="Status pesanan aktif" className="mx-auto max-w-7xl px-4 pt-4 sm:px-8">
          <div className="rounded-2xl border-2 border-amber-400/40 bg-gradient-to-r from-[#fffcf2] via-white to-[#fbf9ed] p-4 sm:p-5 shadow-sm">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#E25C00] px-2.5 py-0.5 text-[11px] font-black text-white">
                    <Flaticon name="bell-ring" variant="sr" className="text-xs" />
                    PESANAN AKTIF
                  </span>
                  <span className="font-mono text-xs font-bold text-slate-800">
                    {activeOrder.orderNumber}
                  </span>
                </div>
                <p className="text-xs text-[#6a685e]">
                  Pesanan <strong>#{activeOrder.orderNumber}</strong> sedang dipantau langsung dari toko Dieng.
                </p>
              </div>

              <div className="flex items-center gap-2">
                <Link href={`/orders/${activeOrder.orderId}`}>
                  <Button
                    size="sm"
                    className="rounded-xl bg-[#292a23] hover:bg-black text-white font-bold text-xs gap-1.5"
                  >
                    <Flaticon name="qr" variant="sr" className="text-xs" />
                    <span>Lihat Detail / Bayar QRIS</span>
                  </Button>
                </Link>
                <button
                  onClick={dismissActiveOrder}
                  title="Sembunyikan dari katalog"
                  className="rounded-xl border border-[#dedad0] bg-white p-2 text-xs text-[#7d7a70] hover:bg-[#f5f2e8]"
                >
                  <Flaticon name="cross" className="text-xs" />
                </button>
              </div>
            </div>
          </div>
        </aside>
      )}

      {/* Catalog Main View */}
      <section className="mx-auto max-w-7xl px-3 pb-16 pt-6 sm:px-8 sm:pt-10">
        <div className="flex flex-col justify-between gap-6 sm:flex-row sm:items-end">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[.2em] text-[#E25C00] flex items-center gap-1.5">
              <Flaticon name="box-alt" variant="rr" className="text-xs text-[#E25C00]" />
              Oleh-oleh Wonosobo · dikemas isi enam
            </p>
            <h1 className="mt-2 text-4xl font-extrabold tracking-tight sm:text-5xl text-[#24251f]">
              Bawa pulang rasa Dieng.
            </h1>
            <p className="mt-3 max-w-2xl leading-7 text-[#727168]">
              Pilih beberapa favorit sekaligus. Kami mengantar ke alamat penginapan dalam radius 8 km dari Titik Nol Dieng.
            </p>
          </div>

          <div className="relative w-full sm:w-72">
            <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#858585]">
              <Flaticon name="search" className="text-sm" />
            </span>
            <input
              aria-label="Cari produk"
              placeholder="Cari carica, jamur, ongklok..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="h-11 w-full rounded-xl border border-[#e1dfd5] bg-white pl-10 pr-3 text-sm outline-none focus:border-[#E25C00]"
            />
          </div>
        </div>

        {/* Category Pills & Product Counter */}
        <div className="mt-7 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-[#efeee9] pb-4">
          <div className="flex gap-2 overflow-x-auto pb-1 sm:pb-0">
            {categories.map((c) => (
              <button
                key={c}
                onClick={() => setCategory(c)}
                className={`shrink-0 rounded-full px-4 py-2 text-sm font-semibold transition ${
                  category === c
                    ? "bg-[#292a23] text-white shadow-xs"
                    : "border border-[#e4e1d7] bg-white text-[#66665e] hover:border-[#aaa58d]"
                }`}
              >
                {c}
              </button>
            ))}
          </div>

          <div className="text-xs text-[#77766f] font-medium flex items-center gap-2">
            <span>
              Menampilkan{" "}
              <strong className="text-[#24251f]">
                {visible.length === 0 ? 0 : startIndex + 1}–{Math.min(startIndex + itemsPerPage, visible.length)}
              </strong>{" "}
              dari <strong className="text-[#24251f]">{visible.length}</strong> produk
            </span>
            {totalPages > 1 && (
              <span className="rounded-full bg-[#E25C00]/15 px-2.5 py-0.5 text-[10px] font-black text-[#E25C00] border border-[#E25C00]/30">
                Hal. {currentPage}/{totalPages}
              </span>
            )}
          </div>
        </div>

        {/* Anchor for Smooth Scrolling when Page Changes */}
        <div id="catalog-grid-top" className="scroll-mt-24" />

        {/* Empty State when no products match */}
        {visible.length === 0 ? (
          <div className="mt-12 rounded-3xl border border-dashed border-[#d9d6cb] bg-white p-8 sm:p-12 text-center shadow-xs max-w-md mx-auto">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-orange-50 text-[#E25C00] mb-4">
              <Flaticon name="search" className="text-2xl" />
            </div>
            <h3 className="text-lg font-bold text-[#24251f]">Produk Tidak Ditemukan</h3>
            <p className="mt-1.5 text-xs text-[#727168] leading-relaxed">
              Tidak ada produk yang cocok dengan kata kunci &quot;{query}&quot; pada kategori &quot;{category}&quot;.
            </p>
            <button
              onClick={() => {
                setQuery("");
                setCategory("Semua");
              }}
              className="mt-5 inline-flex items-center gap-1.5 rounded-xl bg-[#E25C00] px-4 py-2 text-xs font-bold text-white hover:bg-[#c84f00] transition shadow-xs"
            >
              <Flaticon name="refresh" className="text-xs" />
              <span>Tampilkan Semua Produk</span>
            </button>
          </div>
        ) : (
          /* Product Cards Grid: Selalu 9 Kotak (3 Kolom x 3 Baris) di Mobile, Tablet & Desktop */
          <div className="mt-6 grid grid-cols-3 gap-2 sm:gap-4 lg:gap-6">
            {paginatedProducts.map((p) => {
              const stockQty = Math.max(0, Math.floor(Number(p.stock_qty ?? 0) || 0));

              return (
              <article
                key={p.id}
                className="group overflow-hidden rounded-2xl sm:rounded-3xl border border-[#e9e7df] bg-white shadow-xs hover:shadow-md transition-all duration-300 flex flex-col justify-between"
              >
                <button onClick={() => setSelected(p)} className="block w-full text-left">
                  <div className="relative aspect-[4/3] overflow-hidden bg-[#eeece4]">
                    <Image
                      src={p.image}
                      alt={p.name}
                      fill
                      sizes="(max-width: 640px) 33vw, (max-width: 1024px) 33vw, 33vw"
                      unoptimized
                      className="object-contain transition duration-500 group-hover:scale-105"
                    />
                  </div>

                  <div className="p-2 sm:p-5 pt-2 sm:pt-4">
                    <h2 className="mt-0.5 sm:mt-1 text-xs sm:text-base lg:text-lg font-bold text-[#24251f] line-clamp-2 min-h-[1.85rem] sm:min-h-12 leading-tight sm:leading-snug">
                      {p.name}
                    </h2>
                    <p className="hidden sm:block mt-1 sm:mt-2 line-clamp-2 min-h-10 sm:min-h-12 text-xs sm:text-sm leading-relaxed text-[#74736b]">
                      {p.description}
                    </p>
                    <div className="mt-2 sm:mt-4 flex flex-col sm:flex-row sm:items-center justify-between border-t border-[#efeee9] pt-1.5 sm:pt-4 pb-0.5 sm:pb-1">
                      <p className="font-mono text-xs sm:text-base lg:text-lg font-extrabold text-[#1C1917] whitespace-nowrap tabular-nums">
                        {rupiah(p.price)}
                      </p>
                      <span className="hidden xs:inline-flex items-center gap-0.5 text-[10px] sm:text-[11px] font-bold text-[#E25C00] shrink-0">
                        <span>Detail</span>
                        <Flaticon name="angle-small-right" className="text-xs" />
                      </span>
                    </div>
                  </div>
                </button>

                {p.is_available === false || stockQty <= 0 ? (
                  <div className="flex flex-col gap-1 border-t border-rose-100 p-1.5 sm:px-4 sm:py-3 bg-rose-50/70">
                    <div className="flex flex-wrap items-center gap-1 sm:gap-2">
                    <ProductStockBadge stockQty={stockQty} isOutOfStock />
                      <span className="max-w-full truncate rounded-full bg-[#E25C00] px-2 py-1 text-[8px] font-bold text-white sm:text-[10px]">{p.group}</span>
                      <span className="max-w-full truncate rounded-full border border-[#e8e2d4] bg-[#fffdf7] px-2 py-1 text-[8px] font-semibold text-[#292a23] sm:text-[10px]">{p.pack}</span>
                    </div>
                    <span className="text-[9px] sm:text-[11px] font-bold text-rose-700 flex items-center justify-center gap-1">
                      <Flaticon name="cross-circle" className="text-[10px] sm:text-xs text-rose-600" />
                      <span>Stok Kosong</span>
                    </span>
                  </div>
                ) : (
                  <div className="flex flex-col gap-1 sm:gap-2.5 border-t border-[#efeee9] p-1.5 sm:px-4 sm:py-3 bg-[#faf9f5]">
                    <div className="flex flex-wrap items-center gap-1 sm:gap-2">
                    <ProductStockBadge stockQty={stockQty} isOutOfStock={false} />
                      <span className="max-w-full truncate rounded-full bg-[#E25C00] px-2 py-1 text-[8px] font-bold text-white sm:text-[10px]">{p.group}</span>
                      <span className="max-w-full truncate rounded-full border border-[#e8e2d4] bg-[#fffdf7] px-2 py-1 text-[8px] font-semibold text-[#292a23] sm:text-[10px]">{p.pack}</span>
                    </div>
                    <span className="hidden sm:block text-[11px] font-bold text-[#75746d] text-center uppercase tracking-wider">
                      Tambah ke pesanan
                    </span>
                    <div className="flex items-center justify-center gap-1 sm:gap-4">
                      <button
                        aria-label={`Kurangi ${p.name}`}
                        onClick={() => change(p.id, -1)}
                        className="grid h-6 w-6 sm:h-8 sm:w-8 shrink-0 place-items-center rounded-full border border-[#e4e1d7] bg-white hover:bg-[#f8f7f2] transition"
                      >
                        <Flaticon name="minus" className="text-[9px] sm:text-[10px]" />
                      </button>
                      <span className="w-4 sm:w-6 text-center text-xs sm:text-sm font-black text-[#24251f]">
                        {cart[p.id] || 0}
                      </span>
                      <button
                        aria-label={`Tambah ${p.name}`}
                        disabled={(cart[p.id] || 0) >= stockQty}
                        onClick={() => change(p.id, 1)}
                        className="grid h-6 w-6 sm:h-8 sm:w-8 shrink-0 place-items-center rounded-full bg-[#E25C00] hover:bg-[#c84f00] disabled:bg-slate-300 disabled:cursor-not-allowed transition shadow-xs text-white"
                      >
                        <Flaticon name="plus" className="text-[9px] sm:text-[10px]" />
                      </button>
                    </div>
                  </div>
                )}
              </article>
              );
            })}
          </div>
        )}

        {/* Pagination Navigation Controls (Untuk 9 Kotak Produk) */}
        {visible.length > 0 && totalPages > 1 && (
          <div className="mt-8 sm:mt-10 flex flex-col sm:flex-row items-center justify-between gap-3 sm:gap-4 rounded-2xl border border-[#e9e7df] bg-white p-3 sm:p-4 shadow-xs">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handlePageChange(currentPage - 1)}
                disabled={currentPage === 1}
                className="flex items-center gap-1.5 rounded-xl border border-[#d9d6cb] bg-white px-3 sm:px-3.5 py-1.5 sm:py-2 text-xs font-bold text-[#24251f] hover:bg-[#faf9f5] disabled:opacity-40 disabled:cursor-not-allowed transition shadow-2xs"
                title="Halaman Sebelumnya"
              >
                <Flaticon name="angle-small-left" className="text-sm" />
                <span>Sebelumnya</span>
              </button>

              <button
                type="button"
                onClick={() => handlePageChange(currentPage + 1)}
                disabled={currentPage === totalPages}
                className="flex items-center gap-1.5 rounded-xl border border-[#d9d6cb] bg-white px-3 sm:px-3.5 py-1.5 sm:py-2 text-xs font-bold text-[#24251f] hover:bg-[#faf9f5] disabled:opacity-40 disabled:cursor-not-allowed transition shadow-2xs"
                title="Halaman Berikutnya"
              >
                <span>Berikutnya</span>
                <Flaticon name="angle-small-right" className="text-sm" />
              </button>
            </div>

            {/* Nomor Halaman Buttons */}
            <div className="flex items-center gap-1 sm:gap-1.5 overflow-x-auto max-w-full py-0.5 sm:py-1">
              {Array.from({ length: totalPages }, (_, i) => i + 1).map((pageNum) => (
                <button
                  key={pageNum}
                  type="button"
                  onClick={() => handlePageChange(pageNum)}
                  className={`h-8 sm:h-9 min-w-8 sm:min-w-9 px-2 sm:px-3 rounded-xl text-xs font-bold transition flex items-center justify-center ${
                    currentPage === pageNum
                      ? "bg-[#E25C00] text-white shadow-xs"
                      : "bg-[#faf9f5] text-[#24251f] border border-[#e4e1d7] hover:bg-[#f0eee6]"
                  }`}
                >
                  {pageNum}
                </button>
              ))}
            </div>

            <div className="text-xs text-[#77766f]">
              Halaman <strong className="text-[#24251f]">{currentPage}</strong> dari{" "}
              <strong className="text-[#24251f]">{totalPages}</strong>
            </div>
          </div>
        )}

        {/* Footer info pill */}
        <div className="mt-10 rounded-2xl border border-[#e9e7df] bg-white p-5 text-center shadow-xs">
          <p className="font-bold text-base text-[#24251f]">
            Belanja minimal 5 paket · boleh campur produk
          </p>
          <p className="mt-1 text-sm text-[#77766f]">
            QRIS atau bayar tunai saat kurir mengantar · area antar maksimal 8 km dari Titik 0 Dieng
          </p>
        </div>
      </section>

      {/* DETAIL MODAL */}
      {selected && (
        <div
          className="fixed inset-0 z-40 grid place-items-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => setSelected(null)}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-label={`Detail ${selected.name}`}
            onClick={(e) => e.stopPropagation()}
            className="relative grid max-h-[90vh] w-full max-w-3xl overflow-auto rounded-3xl bg-white shadow-2xl md:grid-cols-2"
          >
            <button
              onClick={() => setSelected(null)}
              className="absolute right-3 top-3 z-10 grid h-9 w-9 place-items-center rounded-full bg-white/90 shadow-xs hover:bg-white"
            >
              <Flaticon name="cross" className="text-xs" />
            </button>
            <div className="relative min-h-64 bg-[#efeee8]">
              <Image
                src={selected.image}
                alt={selected.name}
                fill
                sizes="(max-width:768px) 100vw, 50vw"
                unoptimized
                className="object-cover"
              />
            </div>
            <div className="p-6 sm:p-8 flex flex-col justify-between">
              <div>
                <p className="text-xs font-bold uppercase tracking-widest text-[#98852b]">
                  {selected.group} · {selected.pack}
                </p>
                <h2 className="mt-2 text-2xl sm:text-3xl font-extrabold">{selected.name}</h2>
                <p className="mt-3 leading-7 text-[#686860] text-sm">{selected.description}</p>
                <p className="mt-4 rounded-xl bg-[#f8f7f2] p-3 text-xs leading-5 text-[#727168] border border-[#e8e6dc]">
                  Merek dan kesegaran terjamin dari sentra oleh-oleh Dieng.
                </p>
              </div>

              <div className="mt-6 flex items-center justify-between border-t border-[#efeee9] pt-4">
                <div>
                  <p className="text-[11px] text-[#77766f]">Harga per paket</p>
                  <p className="text-2xl font-black text-[#24251f]">{rupiah(selected.price)}</p>
                </div>
                {selected.is_available === false || Math.max(0, Math.floor(Number(selected.stock_qty ?? 0) || 0)) <= 0 ? (
                  <Button
                    disabled
                    className="rounded-xl bg-slate-200 text-slate-500 font-bold px-5 cursor-not-allowed"
                  >
                    Stok Sedang Habis
                  </Button>
                ) : (
                  <Button
                    disabled={(cart[selected.id] || 0) >= Math.max(0, Math.floor(Number(selected.stock_qty ?? 0) || 0))}
                    onClick={() => {
                      change(selected.id, 1);
                      setSelected(null);
                    }}
                    className="rounded-xl bg-[#292a23] hover:bg-black disabled:bg-slate-300 disabled:text-slate-600 text-white font-bold px-5"
                  >
                    {(cart[selected.id] || 0) >= Math.max(0, Math.floor(Number(selected.stock_qty ?? 0) || 0))
                      ? "Stok Maksimal di Keranjang"
                      : "+ Tambah Keranjang"}
                  </Button>
                )}
              </div>
            </div>
          </section>
        </div>
      )}

      {/* POP-UP MODAL PESANAN BERHASIL */}
      {createdSuccessOrder && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4 backdrop-blur-xs animate-in fade-in duration-200">
          <section
            role="dialog"
            aria-modal="true"
            aria-label="Pesanan Berhasil Dibuat"
            className="relative w-full max-w-lg overflow-hidden rounded-3xl bg-white p-6 sm:p-8 text-center shadow-2xl border border-emerald-100"
          >
            {/* Animated check badge */}
            <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-3xl bg-emerald-50 text-emerald-600 border border-emerald-200 mb-4 shadow-sm animate-bounce">
              <Flaticon name="check" className="text-3xl font-black text-emerald-600" />
            </div>

            <Badge className="bg-emerald-100 text-emerald-900 border-emerald-300 font-extrabold text-xs px-3 py-1 mb-2">
              Pesanan Sukses Diterima Toko
            </Badge>

            <h2 className="text-2xl sm:text-3xl font-black tracking-tight text-[#24251f]">
              Pesanan Berhasil Dibuat!
            </h2>
            <p className="mt-2 text-xs sm:text-sm text-[#727168] leading-relaxed">
              Terima kasih, <strong>{createdSuccessOrder.customerName}</strong>! Pesanan Anda telah dicatat sebagai satu order dan akan diserahkan di lokasi pilihan Anda.
            </p>

            {/* Order Details Card */}
            <div className="mt-5 rounded-2xl border border-[#e8e5dc] bg-[#faf9f5] p-4 text-left space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[#727168]">Nomor Pesanan:</span>
                <span className="font-mono font-black text-[#90802a]">
                  #{createdSuccessOrder.orderNumber}
                </span>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-[#727168]">Total Tagihan:</span>
                <span className="font-black text-[#24251f]">
                  {rupiah(createdSuccessOrder.totalAmount || total)}
                </span>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-[#727168]">Metode Pembayaran:</span>
                <span className="font-bold text-slate-800 uppercase">
                  {createdSuccessOrder.paymentType === "cod" || createdSuccessOrder.paymentType === "cash"
                    ? "Bayar Tunai (COD)"
                    : "QRIS"}
                </span>
              </div>
              <div className="pt-2 border-t border-[#eae7dc] text-[11px] text-[#727168]">
                <Flaticon name="info" className="text-xs mr-1 text-[#90802a]" />
                Nomor WhatsApp <strong>{createdSuccessOrder.customerPhone}</strong> terdaftar pada pesanan ini. Jika reload atau tutup halaman, Anda dapat memantau status pesanan kapan saja dengan mengisi nomor ini atau nomor pesanan di menu <strong>Pantau Pesanan</strong>.
              </div>
            </div>

            {/* Countdown / CTA buttons */}
            <div className="mt-6 space-y-2.5">
              <Link href={`/orders/${createdSuccessOrder.orderId}`}>
                <Button className="w-full h-12 rounded-2xl bg-[#292a23] hover:bg-black font-extrabold text-sm text-white shadow-md transition gap-2">
                  <span>Lihat Pembayaran &amp; Pantau Pengantaran</span>
                  <Flaticon name="arrow-right" className="text-xs" />
                </Button>
              </Link>
              <p className="text-[11px] text-[#8c8980]">
                Otomatis dialihkan ke halaman pantau dalam <strong>{countdown} detik</strong>...
              </p>
            </div>
          </section>
        </div>
      )}

      {/* CHECKOUT MODAL */}
      {checkout && (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-3 sm:p-5 backdrop-blur-xs"
          onClick={closeCheckoutModal}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-label="Keranjang dan checkout"
            onClick={(e) => e.stopPropagation()}
            className="relative max-h-[94vh] w-full max-w-xl overflow-auto rounded-3xl bg-white p-5 sm:p-7 shadow-2xl"
          >
            <button
              onClick={closeCheckoutModal}
              className="absolute right-4 top-4 grid h-9 w-9 place-items-center rounded-full hover:bg-[#f4f3ee]"
            >
              <Flaticon name="cross" className="text-xs" />
            </button>

            <h2 className="text-2xl font-extrabold text-[#24251f]">Keranjang & Pengantaran</h2>
            <p className="mt-1 text-xs text-[#77766f]">
              Oleh-oleh pilihan Anda · minimum pembelian 5 paket
            </p>

            <div className="mt-5 space-y-3 max-h-48 overflow-y-auto pr-1">
              {products
                .filter((p) => cart[p.id])
                .map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-3 border-b border-[#efeee9] pb-3"
                  >
                    <div>
                      <p className="font-bold text-sm text-[#24251f]">{p.name}</p>
                      <p className="text-xs text-[#7a7971]">
                        {p.pack} · {rupiah(p.price)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => change(p.id, -1)}
                        className="grid h-7 w-7 place-items-center rounded-full border bg-white hover:bg-[#f8f7f2]"
                      >
                        <Flaticon name="minus" className="text-[10px]" />
                      </button>
                      <span className="w-5 text-center text-sm font-bold">{cart[p.id]}</span>
                      <button
                        disabled={(cart[p.id] || 0) >= Math.max(0, Math.floor(Number(p.stock_qty ?? 0) || 0))}
                        onClick={() => change(p.id, 1)}
                        className="grid h-7 w-7 place-items-center rounded-full bg-[#E25C00] hover:bg-[#c84f00] disabled:bg-slate-300 disabled:cursor-not-allowed text-white"
                      >
                        <Flaticon name="plus" className="text-[10px]" />
                      </button>
                    </div>
                  </div>
                ))}
            </div>

            {count === 0 ? (
              <p className="py-7 text-center text-sm text-[#77766f]">
                Keranjang masih kosong. Tambahkan produk favorit dari katalog di atas.
              </p>
            ) : (
              <>
                <div className="mt-4 flex justify-between font-bold text-base border-t border-[#efeee9] pt-3">
                  <span>Total ({count} paket)</span>
                  <span className="text-xl text-[#E25C00]">{rupiah(total)}</span>
                </div>

                <form className="mt-5 space-y-4" onSubmit={submitOrder}>
                  {/* Step 1: Info Pembeli */}
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-[#63625b] mb-1.5">
                      Kontak Pemesan
                    </label>
                    <div className="grid gap-2.5 sm:grid-cols-2">
                      <input
                        name="name"
                        required
                        minLength={2}
                        placeholder="Nama Lengkap Pembeli"
                        className="h-11 rounded-xl border border-[#dedbd0] px-3.5 text-sm outline-none focus:border-[#E25C00] bg-[#faf9f5]"
                      />
                      <input
                        name="phone"
                        required
                        minLength={9}
                        placeholder="Nomor WhatsApp (08...)"
                        className="h-11 rounded-xl border border-[#dedbd0] px-3.5 text-sm outline-none focus:border-[#E25C00] bg-[#faf9f5]"
                      />
                    </div>
                  </div>

                  {/* Step 2: Titik Maps Terintegrasi (Alamat Pasti) */}
                  <div className="rounded-2xl border border-orange-200 bg-[#fffdfa] p-3.5 shadow-xs">
                    <div className="mb-2 flex items-center justify-between">
                      <div className="flex items-center gap-1.5">
                        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#E25C00] text-[11px] font-black text-white">
                          1
                        </span>
                        <p className="text-xs font-bold uppercase tracking-wider text-[#63530f]">
                          Lokasi Penyerahan Pesanan
                        </p>
                      </div>
                      <span className="rounded-md bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900 border border-amber-200">
                        Wajib
                      </span>
                    </div>
                    <p className="mb-2.5 text-[11px] text-[#7a7457] leading-relaxed">
                      Pesanan ini tetap satu order milik Anda. Pilih satu titik temu atau bagikan lokasi lain secara manual.
                    </p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <button type="button" onClick={() => setDeliveryMode("meeting-point")} className={`rounded-lg border p-3 text-left text-xs font-semibold ${deliveryMode === "meeting-point" ? "border-[#E25C00] bg-orange-50 text-[#7a3515]" : "border-[#dedbd0] bg-white text-[#57564f]"}`}>Pilih titik pertemuan</button>
                      <button type="button" onClick={() => setDeliveryMode("manual-location")} className={`rounded-lg border p-3 text-left text-xs font-semibold ${deliveryMode === "manual-location" ? "border-[#E25C00] bg-orange-50 text-[#7a3515]" : "border-[#dedbd0] bg-white text-[#57564f]"}`}>Bagikan lokasi manual</button>
                    </div>
                    {deliveryMode === "meeting-point" ? (
                      <div className="mt-3 space-y-2">
                        <label htmlFor="delivery-point" className="block text-xs font-semibold text-[#57564f]">Pilih satu lokasi pertemuan</label>
                        <select id="delivery-point" name="deliveryPointId" value={selectedDeliveryPoint} onChange={(e) => setSelectedDeliveryPoint(e.target.value as DeliveryPointId)} className="h-11 w-full rounded-lg border border-[#dedbd0] bg-white px-3 text-sm text-[#292a23] focus:border-[#E25C00] focus:outline-none">
                          {DELIVERY_POINTS.map((point) => <option key={point.id} value={point.id}>{point.name}</option>)}
                        </select>
                        <a href={getDeliveryPoint(selectedDeliveryPoint)?.mapsUrl} target="_blank" rel="noreferrer" className="inline-flex min-h-10 items-center justify-center rounded-lg border border-[#d8d5ca] bg-white px-3 text-xs font-semibold text-[#292a23] transition hover:bg-[#f8f7f2] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E25C00]">Lihat titik pilihan di Google Maps</a>
                        <div className="overflow-hidden rounded-xl border border-[#dedbd0] bg-white">
                          <p className="px-3 py-2 text-xs font-semibold text-[#68675f]">Pratinjau titik pertemuan</p>
                          <iframe
                            key={selectedDeliveryPoint}
                            title={`Pratinjau peta ${getDeliveryPoint(selectedDeliveryPoint)?.name ?? "titik pertemuan"}`}
                            src={`https://maps.google.com/maps?q=${getDeliveryPoint(selectedDeliveryPoint)?.coordinates.lat},${getDeliveryPoint(selectedDeliveryPoint)?.coordinates.lng}&z=16&output=embed`}
                            loading="lazy"
                            referrerPolicy="no-referrer-when-downgrade"
                            tabIndex={-1}
                            aria-hidden="true"
                            className="pointer-events-none block h-44 w-full border-0"
                          />
                        </div>
                        <input type="hidden" name="lat" value={getDeliveryPoint(selectedDeliveryPoint)?.coordinates.lat ?? ""} />
                        <input type="hidden" name="lng" value={getDeliveryPoint(selectedDeliveryPoint)?.coordinates.lng ?? ""} />
                        <input type="hidden" name="address" value={getDeliveryPoint(selectedDeliveryPoint)?.name ?? ""} />
                      </div>
                    ) : (
                      <div className="mt-3 space-y-2">
                        <DeliveryLocationPicker />
                        <p className="text-xs leading-relaxed text-[#68675f]">Jika perlu, bagikan share location WhatsApp kepada admin saat konfirmasi pesanan.</p>
                      </div>
                    )}
                  </div>

                  {/* Step 3: Detail Alamat Tambahan / Patokan */}
                  <div className="rounded-2xl border border-[#dedbd0] bg-white p-3.5">
                    <div className="mb-1.5 flex items-center justify-between">
                      <div className="flex items-center gap-1.5">
                        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#292a23] text-[11px] font-bold text-white">
                          2
                        </span>
                        <p className="text-xs font-bold uppercase tracking-wider text-[#57564f]">
                          Detail Patokan Tambahan (Pendukung)
                        </p>
                      </div>
                      <span className="text-[10px] text-[#88877e]">
                          Patokan tambahan (opsional)
                      </span>
                    </div>
                    <textarea
                      name={deliveryMode === "meeting-point" ? "addressDetail" : "address"}
                      required={deliveryMode === "manual-location"}
                      minLength={deliveryMode === "manual-location" ? 5 : undefined}
                      placeholder={deliveryMode === "meeting-point" ? "Contoh: memakai jaket merah (opsional)" : "Keterangan lokasi / patokan sekitar"}
                      className="min-h-18 w-full rounded-xl border border-[#dedbd0] p-3 text-sm outline-none focus:border-[#E25C00] bg-[#faf9f5]"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setPayment("qris")}
                      className={`rounded-xl border p-3 text-left text-sm transition ${
                        payment === "qris"
                          ? "border-[#E25C00] bg-orange-50/50 shadow-xs ring-1 ring-[#E25C00]"
                          : "border-[#e0ddd2] bg-white"
                      }`}
                    >
                      <div className="flex items-center gap-1.5 font-bold">
                        <Flaticon name="qr" variant="sr" className="text-xs text-[#E25C00]" />
                        <span>QRIS Instan</span>
                      </div>
                      <span className="text-xs text-[#77766f] block mt-0.5">
                        Scan GoPay, BCA, Mandiri
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setPayment("cod")}
                      className={`rounded-xl border p-3 text-left text-sm transition ${
                        payment === "cod"
                          ? "border-[#E25C00] bg-orange-50/50 shadow-xs ring-1 ring-[#E25C00]"
                          : "border-[#e0ddd2] bg-white"
                      }`}
                    >
                      <div className="flex items-center gap-1.5 font-bold">
                        <Flaticon name="money" variant="sr" className="text-xs text-[#E25C00]" />
                        <span>Tunai (COD)</span>
                      </div>
                      <span className="text-xs text-[#77766f] block mt-0.5">
                        Bayar saat kurir mengantar
                      </span>
                    </button>
                  </div>

                  {count < 5 && (
                    <p className="rounded-xl bg-[#fff8d9] p-3 text-xs leading-5 text-[#6d5d16] font-medium border border-amber-200">
                      Tambahkan {5 - count} paket lagi untuk memenuhi batas minimal 5 paket. Anda bebas mencampur carica, mie ongklok, jamur, dsb.
                    </p>
                  )}

                  {hasUncertainCheckout && (
                    <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 space-y-2">
                      <p className="font-bold">
                        {uncertainMismatch
                          ? "Perubahan data terdeteksi setelah percobaan checkout yang belum pasti."
                          : "Percobaan checkout sebelumnya belum mendapat kepastian dari server."}
                      </p>
                      <p className="leading-relaxed">
                        {uncertainMismatch
                          ? "Untuk mencegah pesanan ganda, periksa status pesanan Anda di halaman Lacak Pesanan atau kembalikan data semula sebelum mengirim ulang."
                          : "Klik Pesan Sekarang dengan data yang sama untuk memulihkan pesanan tanpa membuat duplikat."}
                      </p>
                      <div className="flex flex-wrap gap-2 pt-0.5">
                        <Link
                          href="/orders"
                          className="rounded-lg border border-amber-400 bg-white px-2.5 py-1 font-bold text-amber-900 hover:bg-amber-100 transition"
                        >
                          Cek Lacak Pesanan
                        </Link>
                        {uncertainMismatch && (
                          <button
                            type="button"
                            onClick={handleStartFreshAfterUncertain}
                            className="rounded-lg bg-amber-700 px-2.5 py-1 font-bold text-white hover:bg-amber-800 transition cursor-pointer"
                          >
                            Saya Sudah Cek — Mulai Checkout Baru
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {error && (
                    <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700 font-medium">
                      {error}
                    </p>
                  )}

                  <Button
                    type="submit"
                    disabled={count < 5 || busy}
                    className="w-full rounded-2xl bg-[#292a23] hover:bg-black py-4 text-sm font-bold text-white shadow-md disabled:bg-[#aaa99f] gap-2"
                  >
                    {busy ? (
                      <>
                        <Flaticon name="spinner" className="animate-spin text-sm" />
                        <span>
                          {payment === "qris"
                            ? "Memproses pesanan & membuat QRIS…"
                            : "Memproses pesanan…"}
                        </span>
                      </>
                    ) : (
                      <>
                        <Flaticon name="check-circle" variant="sr" className="text-sm" />
                        <span>Pesan Sekarang · {rupiah(total)}</span>
                      </>
                    )}
                  </Button>
                </form>
              </>
            )}
          </section>
        </div>
      )}

      {/* TRACKING MODAL (Search & Monitor active deliveries without login) */}
      {showTrackingModal && (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => setShowTrackingModal(false)}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-label="Pantau Status Pengiriman"
            onClick={(e) => e.stopPropagation()}
            className="relative w-full max-w-lg overflow-hidden rounded-3xl bg-white p-6 shadow-2xl space-y-5"
          >
            <button
              onClick={() => setShowTrackingModal(false)}
              className="absolute right-4 top-4 grid h-8 w-8 place-items-center rounded-full hover:bg-[#f4f3ee]"
            >
              <Flaticon name="cross" className="text-xs" />
            </button>

            <div>
              <div className="inline-flex items-center gap-1.5 rounded-full bg-orange-100 px-3 py-1 text-xs font-bold text-orange-950 border border-orange-300">
                <Flaticon name="truck-side" variant="sr" className="text-xs text-[#E25C00]" />
                <span>Pelacakan Pengiriman Dieng</span>
              </div>
              <h2 className="mt-2 text-2xl font-extrabold text-[#24251f]">Pantau Pesanan Anda</h2>
              <p className="text-xs text-[#77766f] mt-1">
                Lacak status konfirmasi toko, persiapan paket, dan pengantaran kurir secara real-time.
              </p>
            </div>

            {/* Currently Active Local Order */}
            {activeOrder && (
              <div className="rounded-2xl border-2 border-[#E25C00]/30 bg-[#fffdfa] p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#E25C00]">Pesanan di Perangkat Ini</span>
                  <span className="font-mono text-xs font-bold">{activeOrder.orderNumber}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-xs text-[#666]">Status Pengantaran:</span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                      deliveryStatusText[activeOrder.deliveryStatus || "pending"]?.color || "bg-slate-100"
                    }`}
                  >
                    {deliveryStatusText[activeOrder.deliveryStatus || "pending"]?.label ||
                      activeOrder.deliveryStatus}
                  </span>
                </div>
                <div className="pt-2">
                  <Link href={`/orders/${activeOrder.orderId}`}>
                    <Button size="sm" className="w-full rounded-xl bg-[#292a23] hover:bg-black text-white font-bold gap-2 text-xs">
                      <Flaticon name="arrow-up-right-from-square" className="text-xs" />
                      <span>Buka Halaman Pesanan &amp; QRIS Lengkap</span>
                    </Button>
                  </Link>
                </div>
              </div>
            )}

            {/* Search form for other orders by WhatsApp / Order number */}
            <div className="pt-2 border-t border-[#efeee9] space-y-3">
              <p className="text-xs font-bold text-[#24251f]">
                Lacak dengan Nomor WhatsApp atau No. Pesanan:
              </p>
              <form onSubmit={handleSearchOrder} className="flex gap-2">
                <input
                  value={trackingSearchQuery}
                  onChange={(e) => setTrackingSearchQuery(e.target.value)}
                  placeholder="Contoh: 08123456789 atau ord_..."
                  className="h-10 flex-1 rounded-xl border border-[#dedbd0] px-3 text-xs outline-none focus:border-[#E25C00]"
                />
                <Button type="submit" size="sm" disabled={isSearchingTracking} className="rounded-xl font-bold bg-[#E25C00] text-white hover:bg-[#c84f00] px-4">
                  {isSearchingTracking ? "Mencari…" : "Cari"}
                </Button>
              </form>

              {searchError && (
                <p className="text-xs text-rose-600 font-medium bg-rose-50 p-2.5 rounded-xl">
                  {searchError}
                </p>
              )}

              {trackingSearchResults.length > 0 && (
                <div className="space-y-2 max-h-44 overflow-y-auto pt-1">
                  {trackingSearchResults.map((ord: any) => (
                    <div
                      key={ord.id}
                      className="flex items-center justify-between p-3 rounded-xl border border-[#e8e6df] bg-white text-xs"
                    >
                      <div>
                        <p className="font-mono font-bold">{ord.order_number}</p>
                        <p className="text-[11px] text-[#77766f]">
                          {ord.customer_name} · {rupiah(ord.total_amount)}
                        </p>
                      </div>
                      <Link href={`/orders/${ord.id}`}>
                        <Button size="sm" variant="outline" className="text-[11px] h-8 rounded-lg">
                          Buka
                        </Button>
                      </Link>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>
      )}
    </main>
  );
}
