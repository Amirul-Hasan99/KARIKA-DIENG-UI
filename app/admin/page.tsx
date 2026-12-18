"use client";

import React, { useState, useMemo, useEffect, useCallback } from "react";
import { AdminRevenueChart } from "@/components/admin/AdminRevenueChart";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { BrandLogoIcon } from "@/components/ui/BrandLogo";
import { useKitchenOrders } from "@/hooks/useKitchenOrders";
import { Order, OrderStatus, MenuItem, Category } from "@/types";
import { formatOrderTime, formatRupiah, escapeHtml } from "@/lib/utils";
import { printReceiptViaBrowser } from "@/lib/thermal-printer";
import Flaticon from "@/components/ui/Flaticon";
import { KarikaProduct, INITIAL_KARIKA_PRODUCTS, KARIKA_CATEGORIES } from "@/lib/karika-products-data";
import { Courier } from "@/types";
import { DEFAULT_COURIERS } from "@/lib/couriers";
import { getDeliveryPointForAddress } from "@/lib/delivery-points";

export default function AdminDashboardPage() {
  const {
    orders,
    isLoading,
    ordersLoadError,
    soundEnabled,
    setSoundEnabled,
    updateOrderStatus,
    refreshOrders,
    playChime,
  } = useKitchenOrders();

  const [activeTab, setActiveTab] = useState<"dashboard" | "kds" | "transactions" | "stock" | "settings">("dashboard");
  const [kdsFilter, setKdsFilter] = useState<"all" | "received" | "cooking" | "ready" | "completed" | "cancelled">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedOrderDetail, setSelectedOrderDetail] = useState<Order | null>(null);
  const [selectedCouriers, setSelectedCouriers] = useState<Record<string, string>>({});
  const [transactionStatusFilter, setTransactionStatusFilter] = useState<"all" | "settlement" | "failed">("all");
  const [selectedOrderForProof, setSelectedOrderForProof] = useState<Order | null>(null);

  // Settings State (Pengaturan Admin & Pembayaran)
  const [settingsForm, setSettingsForm] = useState({
    admin_whatsapp: "083122046357",
    qris_image_url: "",
    qris_merchant_name: "D OLEH - OLEH DIENG",
  });
  const [isSettingsLoading, setIsSettingsLoading] = useState(false);
  const [isSavingSettings, setIsSavingSettings] = useState(false);
  const [settingsFeedback, setSettingsFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [selectedQrisFile, setSelectedQrisFile] = useState<File | null>(null);
  const [qrisFilePreview, setQrisFilePreview] = useState<string>("");

  // Couriers Management State
  const [couriers, setCouriers] = useState<Courier[]>(DEFAULT_COURIERS);
  const [isCourierModalOpen, setIsCourierModalOpen] = useState(false);
  const [editingCourier, setEditingCourier] = useState<Courier | null>(null);
  const [isSavingCourier, setIsSavingCourier] = useState(false);
  const [courierForm, setCourierForm] = useState({
    name: "",
    phone: "",
  });

  // Product modal & CRUD form state with Direct Device Image Upload
  const [isAddProductOpen, setIsAddProductOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<KarikaProduct | null>(null);
  const [selectedProductFile, setSelectedProductFile] = useState<File | null>(null);
  const [productFilePreview, setProductFilePreview] = useState<string>("");
  const [isUploadingProductFile, setIsUploadingProductFile] = useState(false);
  const [productUploadError, setProductUploadError] = useState<string>("");
  const [productForm, setProductForm] = useState({
    name: "",
    group: "Carica" as "Carica" | "Makanan" | "Camilan" | "Minuman",
    pack: "",
    price: 0,
    stock_qty: 50,
    description: "",
    image: "",
    is_available: true,
  });

  type DateFilterType =
    | "all"
    | "today"
    | "yesterday"
    | "this_week"
    | "this_month"
    | "this_year"
    | "january" | "february" | "march" | "april" | "may" | "june" 
    | "july" | "august" | "september" | "october" | "november" | "december"
    | "custom";

  const [dateFilter, setDateFilter] = useState<DateFilterType>("all");
  const [selectedMonth, setSelectedMonth] = useState<number>(new Date().getMonth());
  const [selectedYear, setSelectedYear] = useState<number>(new Date().getFullYear());

  const [customStartDate, setCustomStartDate] = useState<string>(() => {
    const d = new Date();
    d.setDate(d.getDate() - 7);
    return d.toISOString().split("T")[0];
  });
  const [customEndDate, setCustomEndDate] = useState<string>(() => {
    return new Date().toISOString().split("T")[0];
  });
  const [currentTime, setCurrentTime] = useState<number>(Date.now());
  const [currentPage, setCurrentPage] = useState<number>(1);
  const itemsPerPage: number = 25;

  // Product & Stock management state (Unified Karika Dieng Catalog)
  const [products, setProducts] = useState<KarikaProduct[]>(INITIAL_KARIKA_PRODUCTS);
  const [productCategoryFilter, setProductCategoryFilter] = useState<string>("Semua");
  const [productSearchQuery, setProductSearchQuery] = useState<string>("");
  const [productCurrentPage, setProductCurrentPage] = useState<number>(1);
  const adminProductsPerPage = 9;
  const [isStockLoading, setIsStockLoading] = useState(false);
  const [updatingProductId, setUpdatingProductId] = useState<string | null>(null);
  const [editingPriceId, setEditingPriceId] = useState<string | null>(null);
  const [editPriceVal, setEditPriceVal] = useState<number>(0);

  // Order Edit modal state (Admin)
  const [editingOrder, setEditingOrder] = useState<Order | null>(null);
  const [editOrderForm, setEditOrderForm] = useState<{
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
  const [isSavingOrderEdit, setIsSavingOrderEdit] = useState(false);
  const [editOrderError, setEditOrderError] = useState("");

  // Reset pagination when category filter or search query changes
  useEffect(() => {
    setProductCurrentPage(1);
  }, [productCategoryFilter, productSearchQuery]);

  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  // Fetch products for stock tab & settings
  useEffect(() => {
    if (activeTab === "stock") {
      loadCatalogStock();
    }
    if (activeTab === "settings") {
      loadSettings();
    }
  }, [activeTab]);

  useEffect(() => {
    loadSettings();
  }, []);

  const loadSettings = async () => {
    setIsSettingsLoading(true);
    try {
      const res = await fetch("/api/settings", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        if (data.settings) {
          setSettingsForm({
            admin_whatsapp: data.settings.admin_whatsapp || "",
            qris_image_url: data.settings.qris_image_url || "",
            qris_merchant_name: data.settings.qris_merchant_name || "D OLEH - OLEH DIENG",
          });
          setQrisFilePreview(data.settings.qris_image_url || "");
          if (Array.isArray(data.settings.couriers) && data.settings.couriers.length > 0) {
            setCouriers(data.settings.couriers);
          }
        }
      }
    } catch (err) {
      console.error("Failed to load settings:", err);
    } finally {
      setIsSettingsLoading(false);
    }
  };

  const handleQrisFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!["image/jpeg", "image/png", "image/webp", "image/jpg"].includes(file.type.toLowerCase())) {
      alert("Format gambar tidak didukung. Gunakan file JPG, PNG, atau WebP.");
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      alert(`Ukuran gambar terlalu besar (${(file.size / (1024 * 1024)).toFixed(1)} MB). Maksimal 5 MB.`);
      return;
    }

    setSelectedQrisFile(file);
    setQrisFilePreview(URL.createObjectURL(file));
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingSettings(true);
    setSettingsFeedback(null);

    try {
      let finalQrisUrl = settingsForm.qris_image_url;

      // 1. Upload QR Code jika ada file baru yang dipilih dari perangkat
      if (selectedQrisFile) {
        const formData = new FormData();
        formData.append("file", selectedQrisFile);
        formData.append("folder", "settings");

        const uploadRes = await fetch("/api/admin/upload", {
          method: "POST",
          body: formData,
        });

        const uploadData = await uploadRes.json();
        if (!uploadRes.ok || !uploadData.success) {
          throw new Error(uploadData.error || "Gagal mengunggah QR Code ke server");
        }

        finalQrisUrl = uploadData.url;
      }

      // 2. Simpan pengaturan ke backend
      const res = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          admin_whatsapp: settingsForm.admin_whatsapp,
          qris_image_url: finalQrisUrl,
          qris_merchant_name: settingsForm.qris_merchant_name,
        }),
      });

      const resData = await res.json();
      if (!res.ok || !resData.success) {
        throw new Error(resData.error || "Gagal menyimpan pengaturan");
      }

      setSettingsForm((prev) => ({
        ...prev,
        qris_image_url: finalQrisUrl,
      }));
      setSelectedQrisFile(null);
      setSettingsFeedback({
        type: "success",
        text: "Pengaturan Admin & Pembayaran berhasil diperbarui!",
      });
    } catch (err: any) {
      console.error("Save settings error:", err);
      setSettingsFeedback({
        type: "error",
        text: err?.message || "Terjadi kesalahan saat menyimpan pengaturan.",
      });
    } finally {
      setIsSavingSettings(false);
    }
  };

  const loadCatalogStock = async () => {
    setIsStockLoading(true);
    try {
      const res = await fetch("/api/products", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.products)) {
          setProducts(data.products);
        }
      }
    } catch (e) {
      console.error("Failed to load catalog products:", e);
    } finally {
      setIsStockLoading(false);
    }
  };

  const handleToggleStock = async (productId: string, currentAvailable: boolean) => {
    setUpdatingProductId(productId);
    const newStatus = !currentAvailable;

    // Optimistic update
    setProducts((prev) =>
      prev.map((p) => (p.id === productId ? { ...p, is_available: newStatus } : p))
    );

    try {
      const res = await fetch("/api/products", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: productId, is_available: newStatus }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Gagal memperbarui status stok produk.");
      }
      if (data.product) {
        setProducts((prev) => prev.map((p) => (p.id === productId ? data.product : p)));
      }
    } catch (e: unknown) {
      console.error("Error toggling product stock:", e);
      // Rollback if error
      setProducts((prev) =>
        prev.map((p) => (p.id === productId ? { ...p, is_available: currentAvailable } : p))
      );
      alert(e instanceof Error ? e.message : "Gagal memperbarui status stok produk.");
    } finally {
      setUpdatingProductId(null);
    }
  };

  const handleSavePrice = async (productId: string) => {
    if (editPriceVal <= 0) return;
    const prevPrice = products.find((p) => p.id === productId)?.price;
    setUpdatingProductId(productId);

    setProducts((prev) =>
      prev.map((p) => (p.id === productId ? { ...p, price: editPriceVal } : p))
    );

    try {
      const res = await fetch("/api/products", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: productId, price: editPriceVal }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Gagal memperbarui harga produk.");
      }
      setEditingPriceId(null);
    } catch (e: unknown) {
      console.error("Error updating price:", e);
      if (prevPrice !== undefined) {
        setProducts((prev) =>
          prev.map((p) => (p.id === productId ? { ...p, price: prevPrice } : p))
        );
      }
      alert(e instanceof Error ? e.message : "Gagal memperbarui harga produk.");
    } finally {
      setUpdatingProductId(null);
    }
  };

  // Cash / COD pending orders
  const cashPendingOrders = useMemo(() => {
    return orders.filter(
      (o) =>
        (o.payment_type === "cash" || o.payment_type === "cod") &&
        o.payment_status === "pending"
    );
  }, [orders]);

  // Confirm payment (Cash/COD or QRIS manual verification)
  const handleConfirmCash = async (orderId: string, paymentType?: string): Promise<boolean> => {
    try {
      const targetOrder = orders.find((order) => order.id === orderId)
        || (selectedOrderDetail?.id === orderId ? selectedOrderDetail : null)
        || (selectedOrderForProof?.id === orderId ? selectedOrderForProof : null);
      const isQris = (paymentType || targetOrder?.payment_type || "qris").toLowerCase() === "qris";
      if (
        isQris && targetOrder &&
        !targetOrder.payment_proof_url && !targetOrder.payment_proof_uploaded_at
      ) {
        alert("Tunggu pembeli mengirim bukti transfer QRIS sebelum menandai pesanan lunas.");
        return false;
      }
      const res = await fetch("/api/orders/confirm-cash", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId, paymentType }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Gagal mengonfirmasi pembayaran.");
      }
      if (data.order) {
        setSelectedOrderForProof((prev) =>
          prev && prev.id === orderId ? data.order : prev
        );
        setSelectedOrderDetail((prev) =>
          prev && prev.id === orderId ? data.order : prev
        );
      }
      if (soundEnabled) playChime();
      await refreshOrders();
      return true;
    } catch (e: unknown) {
      console.error("Confirm payment error:", e);
      alert(e instanceof Error ? e.message : "Gagal mengonfirmasi pembayaran.");
      return false;
    }
  };

  // Cancel / Void order
  const handleCancelOrder = async (orderId: string) => {
    if (!confirm("Apakah Anda yakin ingin membatalkan pesanan ini?")) return;
    try {
      const res = await fetch("/api/orders/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId, reason: "Dibatalkan kasir" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Gagal membatalkan pesanan.");
      }
      await refreshOrders();
    } catch (e: unknown) {
      console.error("Cancel order error:", e);
      alert(e instanceof Error ? e.message : "Gagal membatalkan pesanan.");
    }
  };

  // Generate WhatsApp Assignment link for selected Courier
  const getAssignCourierWhatsAppUrl = (order: Order, courier: Courier) => {
    const selectedPoint = getDeliveryPointForAddress(order.delivery_address);
    const gmapsUrl = selectedPoint?.mapsUrl || (order.coordinates
      ? `https://www.google.com/maps/dir/?api=1&destination=${order.coordinates.lat},${order.coordinates.lng}`
      : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(order.delivery_address || "Dieng Wonosobo")}`);

    const itemsText = order.items
      .map((item) => `- ${item.name} (${item.qty} paket)`)
      .join("\n");

    const message = `*TUGAS PENGANTARAN OLEH-OLEH - D OLEH - OLEH DIENG*
Halo Mas/Mbak ${courier.name}, ada tugas pengantaran pesanan:

*DETAIL PESANAN:*
- No. Order: #${order.order_number}
- Pemesan: ${order.customer_name || "Pelanggan"} (${order.customer_phone || "-"})
- Total Belanja: ${formatRupiah(order.total_amount)}
- Status Bayar: ${
      order.payment_status === "settlement"
        ? "SUDAH LUNAS (QRIS) - JANGAN TAGIH KE PEMBELI"
        : `COD / BAYAR DI TEMPAT: ${formatRupiah(order.total_amount)}`
    }

*RUTE & ALAMAT PENGANTARAN:*
- Titik Asal: Sentra D OLEH - OLEH (Titik 0 Km Dieng)
- Patokan Alamat: ${order.delivery_address || "Kawasan Dataran Tinggi Dieng"}
- Estimasi Jarak: ~${order.delivery_distance_km ?? 8} km
- Link Rute Google Maps:
${gmapsUrl}

*RINCIAN PAKET OLEH-OLEH:*
${itemsText}

*TEMPLATE PESAN KURIR KE PEMBELI:*
Halo Kak ${order.customer_name || "Pelanggan"}, saya kurir untuk pesanan #${order.order_number}. Saya akan menyerahkan pesanan di ${order.delivery_address || "titik yang dipilih pada pesanan"}. Lokasi Maps: ${gmapsUrl}

Mohon kurir segera ambil paket di sentra D OLEH - OLEH dan meluncur ke lokasi pembeli. Silakan salin template di atas saat menghubungi pembeli. Terima kasih!`;

    const cleanPhone = courier.phone.replace(/\D/g, "").replace(/^0/, "62");
    return `https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`;
  };

  // Assign courier to order and persist to backend
  const handleAssignCourier = async (orderId: string, courierOrId: Courier | string) => {
    const courierObj: Courier | undefined =
      typeof courierOrId === "string"
        ? (couriers.find((c) => c.id === courierOrId) ||
           DEFAULT_COURIERS.find((c) => c.id === courierOrId))
        : courierOrId;

    if (!courierObj) return;

    setSelectedCouriers((prev) => ({ ...prev, [orderId]: courierObj.id }));
    try {
      await fetch(`/api/orders/${encodeURIComponent(orderId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          courier_id: courierObj.id,
          courier_name: courierObj.name,
          courier_phone: courierObj.phone,
        }),
      });
      if (selectedOrderDetail && selectedOrderDetail.id === orderId) {
        setSelectedOrderDetail((prev) =>
          prev
            ? {
                ...prev,
                courier_id: courierObj.id,
                courier_name: courierObj.name,
                courier_phone: courierObj.phone,
              }
            : null
        );
      }
    } catch (e) {
      console.error("Assign courier error:", e);
    }
  };

  // Update delivery status: "pending" (Belum Dikirim), "picked_up" (Sedang Mengirim), "delivered" (Selesai Mengirim)
  const handleUpdateDeliveryStatus = async (
    orderId: string,
    deliveryStatus: "pending" | "picked_up" | "delivered"
  ) => {
    try {
      const activeCourierId = selectedCouriers[orderId];
      const activeCourier = couriers.find((c) => c.id === activeCourierId) || couriers[0];

      const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          delivery_status: deliveryStatus,
          ...(activeCourier
            ? {
                courier_id: activeCourier.id,
                courier_name: activeCourier.name,
                courier_phone: activeCourier.phone,
              }
            : {}),
        }),
      });

      if (res.ok) {
        if (soundEnabled) playChime();
        await refreshOrders();
        if (selectedOrderDetail && selectedOrderDetail.id === orderId) {
          setSelectedOrderDetail((prev) =>
            prev
              ? {
                  ...prev,
                  delivery_status: deliveryStatus,
                  ...(activeCourier
                    ? {
                        courier_id: activeCourier.id,
                        courier_name: activeCourier.name,
                        courier_phone: activeCourier.phone,
                      }
                    : {}),
                }
              : null
          );
        }
      }
    } catch (e) {
      console.error("Update delivery status error:", e);
    }
  };

  // CRUD Handlers for Couriers
  const handleOpenAddCourier = () => {
    setEditingCourier(null);
    setCourierForm({
      name: "",
      phone: "",
    });
    setIsCourierModalOpen(true);
  };

  const handleOpenEditCourier = (c: Courier) => {
    setEditingCourier(c);
    setCourierForm({
      name: c.name,
      phone: c.phone,
    });
    setIsCourierModalOpen(true);
  };

  const handleSaveCourier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!courierForm.name.trim() || !courierForm.phone.trim()) {
      alert("Nama dan nomor WhatsApp kurir wajib diisi.");
      return;
    }
    setIsSavingCourier(true);
    try {
      const res = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "save_courier",
          courier: {
            id: editingCourier ? editingCourier.id : undefined,
            name: courierForm.name.trim(),
            phone: courierForm.phone.trim(),
            is_active: true,
          },
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setCouriers(data.couriers);
        setIsCourierModalOpen(false);
        setEditingCourier(null);
        alert(editingCourier ? "Data kurir berhasil diperbarui!" : "Kurir baru berhasil ditambahkan!");
      } else {
        alert(data.error || "Gagal menyimpan kurir.");
      }
    } catch (err: any) {
      alert(err?.message || "Terjadi kesalahan saat menyimpan kurir.");
    } finally {
      setIsSavingCourier(false);
    }
  };

  const handleDeleteCourier = async (courierId: string, courierName: string) => {
    if (!confirm(`Apakah Anda yakin ingin menghapus kurir "${courierName}" dari daftar tim kurir toko?`)) return;
    try {
      const res = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "delete_courier",
          courierId,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setCouriers(data.couriers);
        alert(`Kurir "${courierName}" berhasil dihapus.`);
      } else {
        alert(data.error || "Gagal menghapus kurir.");
      }
    } catch (err: any) {
      alert(err?.message || "Terjadi kesalahan saat menghapus kurir.");
    }
  };

  // Generate WhatsApp Official Receipt link for Buyer
  const getBuyerReceiptWhatsAppUrl = (order: Order) => {
    const cleanPhone = (order.customer_phone || "").replace(/\D/g, "").replace(/^0/, "62");
    if (!cleanPhone) return "#";

    const trackingUrl = typeof window !== "undefined"
      ? `${window.location.origin}/orders/${order.id}`
      : `https://di-oleh-oleh.vercel.app/orders/${order.id}`;

    const itemsText = order.items
      .map((item) => `- ${item.name}\n  ${item.qty} paket x ${formatRupiah(item.price)} = ${formatRupiah(item.subtotal)}`)
      .join("\n");

    const selectedPoint = getDeliveryPointForAddress(order.delivery_address);
    const orderMapsUrl = selectedPoint?.mapsUrl || (order.coordinates
      ? `https://www.google.com/maps/search/?api=1&query=${order.coordinates.lat},${order.coordinates.lng}`
      : "Peta tidak tersedia");
    const message = `*STRUK PEMBAYARAN RESMI - DIOLEH - OLEH DIENG*
Sentra Oleh-Oleh Khas Dataran Tinggi Dieng & Wonosobo
Titik 0 Km Dieng · Telp/WA Toko: 0831-2204-6357
================================
No. Pesanan : #${order.order_number}
Waktu Pesan : ${formatOrderTime(order.created_at)}
Pelanggan   : ${order.customer_name || "Pelanggan"}
WhatsApp    : ${order.customer_phone || "-"}
Status      : LUNAS (TERVERIFIKASI ADMIN)
Metode      : ${order.payment_type ? order.payment_type.toUpperCase() : "QRIS"}
================================
RINCIAN BELANJA:
${itemsText}
================================
TOTAL PEMBAYARAN : ${formatRupiah(order.total_amount)}
================================
*ALAMAT TUJUAN PENGANTARAN:*
${order.delivery_address || "Kawasan Dataran Tinggi Dieng"}
${order.coordinates ? `Titik Google Maps: ${orderMapsUrl}` : ""}

*STATUS PENGIRIMAN:*
Pesanan Anda telah kami terima & di-ACC dengan baik. Kurir sedang menyiapkan paket oleh-oleh hangat Anda dan segera meluncur ke lokasi!

*PANTAU LIVE STATUS PENGANTARAN:*
${trackingUrl}

Matur nuwun sanget sampun blonjo wonten Dioleh - oleh Dieng! Selamat menikmati liburan di Dieng.`;

    return `https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`;
  };

  const getBuyerChatWhatsAppUrl = (order: Order) => {
    const cleanPhone = (order.customer_phone || "").replace(/\D/g, "").replace(/^0/, "62");
    if (!cleanPhone) return "#";
    const selectedPoint = getDeliveryPointForAddress(order.delivery_address);
    const mapsUrl = selectedPoint?.mapsUrl || (order.coordinates
      ? `https://www.google.com/maps/search/?api=1&query=${order.coordinates.lat},${order.coordinates.lng}`
      : "");
    const message = `Halo Kak ${order.customer_name || "Pelanggan"}, kami menghubungi terkait pesanan #${order.order_number}.

*Lokasi penyerahan pesanan:*
${order.delivery_address || "Belum tercatat"}${mapsUrl ? `\nTitik Google Maps: ${mapsUrl}` : ""}

Silakan balas pesan ini jika perlu bantuan terkait lokasi atau pesanan.`;
    return `https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`;
  };

  // Generate Unified WhatsApp Confirmation link to Buyer tailored by Payment Type (QRIS vs Cash/COD)
  const getBuyerConfirmationWhatsAppUrl = (order: Order) => {
    const cleanPhone = (order.customer_phone || "").replace(/\D/g, "").replace(/^0/, "62");
    if (!cleanPhone) return "#";

    const trackingUrl = typeof window !== "undefined"
      ? `${window.location.origin}/orders/${order.id}`
      : `https://di-oleh-oleh.vercel.app/orders/${order.id}`;

    const itemsSummary = order.items
      .map((item) => `- ${item.qty}x ${item.name} (${formatRupiah(item.subtotal)})`)
      .join("\n");

    const isCashOrCod = order.payment_type === "cash" || order.payment_type === "cod";
    const selectedPoint = getDeliveryPointForAddress(order.delivery_address);
    const orderMapsUrl = selectedPoint?.mapsUrl || (order.coordinates
      ? `https://www.google.com/maps/search/?api=1&query=${order.coordinates.lat},${order.coordinates.lng}`
      : "");

    // Cari kurir pengantar yang ditugaskan ke order ini
    const assignedCourierId = selectedCouriers[order.id] || order.courier_id;
    const activeCourier = couriers.find((c) => c.id === assignedCourierId) ||
      (order.courier_name ? { name: order.courier_name, phone: order.courier_phone || "" } : undefined);

    const courierInfo = activeCourier && activeCourier.name
      ? `\n*KURIR PENGANTAR:*\nNama Kurir : ${activeCourier.name}\nNo. WhatsApp : ${activeCourier.phone}\n(Kurir kami akan menghubungi Kakak saat tiba di lokasi)\n`
      : "";

    let message = "";

    if (isCashOrCod) {
      // Template untuk metode bayar Cash / COD di tempat
      message = `Halo Kak *${order.customer_name || "Pelanggan"}*, terima kasih banyak telah memesan di *D OLEH - OLEH*! 🙏

Pesanan Anda dengan nomor *#${order.order_number}* telah kami terima dan terkonfirmasi dengan metode pembayaran *COD (Bayar Tunai di Tempat)* 💵

*RINCIAN PESANAN:*
${itemsSummary}
*Total Tagihan: ${formatRupiah(order.total_amount)}*

*ALAMAT & TITIK PENGANTARAN:*
${order.delivery_address || "Kawasan Penginapan Dataran Tinggi Dieng"}
${orderMapsUrl ? `Titik Google Maps: ${orderMapsUrl}` : ""}${courierInfo}
Mohon kesediaannya menunggu di titik pengiriman yang telah ditentukan, serta mempersiapkan uang tunai pas sebesar *${formatRupiah(order.total_amount)}* saat kurir kami tiba di lokasi pengantaran ya Kak.

Kurir kami sedang menyiapkan paket oleh-oleh hangat Anda dan segera meluncur ke lokasi. Pantau status live kurir di link ini:
${trackingUrl}

Jika ada patokan tambahan, silakan balas chat ini ya Kak. Terima kasih banyak! 🛵`;
    } else {
      // Template untuk metode bayar QRIS (Sudah bayar / lunas)
      message = `Halo Kak *${order.customer_name || "Pelanggan"}*, terima kasih banyak telah memesan di *D OLEH - OLEH*! 🙏

Pesanan Anda dengan nomor *#${order.order_number}* telah kami verifikasi dan pembayaran via *QRIS (${formatRupiah(order.total_amount)})* telah berhasil diterima (LUNAS) ✅

*RINCIAN PESANAN:*
${itemsSummary}
*Total: ${formatRupiah(order.total_amount)}*

*ALAMAT & TITIK PENGANTARAN:*
${order.delivery_address || "Kawasan Penginapan Dataran Tinggi Dieng"}
${orderMapsUrl ? `Titik Google Maps: ${orderMapsUrl}` : ""}${courierInfo}
Saat ini pesanan Anda sedang dikemas dengan rapi dan higienis. Kurir kami segera berangkat dalam perjalanan menuju lokasi Anda. Mohon ditunggu kedatangan kurir kami ya Kak! 🛵

Pantau status live perjalanan kurir di link ini:
${trackingUrl}

Jika ada petunjuk arah atau patokan tambahan, silakan balas chat ini ya Kak. Selamat menikmati liburan di Dieng! 🌄`;
    }

    return `https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`;
  };

  // Restore Cancelled Order
  const handleRestoreOrder = async (orderId: string) => {
    if (!confirm("Pulihkan pesanan ini kembali ke antrean aktif?")) return;
    try {
      const res = await fetch("/api/admin/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: orderId, action: "restore" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Gagal memulihkan pesanan.");
      }
      await refreshOrders();
      alert("Pesanan berhasil dipulihkan ke antrean pesanan baru.");
    } catch (e: unknown) {
      console.error("Restore order error:", e);
      alert(e instanceof Error ? e.message : "Gagal memulihkan pesanan.");
    }
  };

  const handleOpenEditOrder = async (order: Order) => {
    setEditOrderError("");
    setEditingOrder(order);
    setEditOrderForm({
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
    if (products.length === INITIAL_KARIKA_PRODUCTS.length) {
      await loadCatalogStock();
    }
  };

  const handleSubmitOrderEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingOrder) return;
    const activeItems = editOrderForm.items.filter((i) => i.qty > 0);
    if (activeItems.length === 0) {
      setEditOrderError("Minimal 1 produk harus ada dalam pesanan.");
      return;
    }
    setIsSavingOrderEdit(true);
    setEditOrderError("");
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(editingOrder.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customer_name: editOrderForm.customer_name,
          customer_phone: editOrderForm.customer_phone,
          delivery_address: editOrderForm.delivery_address,
          items: activeItems.map((i) => ({ productId: i.productId, qty: i.qty })),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Gagal memperbarui pesanan.");
      }
      if (data.order && selectedOrderDetail?.id === editingOrder.id) {
        setSelectedOrderDetail(data.order);
      }
      setEditingOrder(null);
      await Promise.all([loadCatalogStock(), refreshOrders()]);
      alert("Data & item pesanan berhasil diperbarui.");
    } catch (err: unknown) {
      setEditOrderError(err instanceof Error ? err.message : "Gagal memperbarui pesanan.");
    } finally {
      setIsSavingOrderEdit(false);
    }
  };

  // Permanent Delete Order
  const handlePermanentDelete = async (orderId: string) => {
    if (!confirm("⚠️ PERINGATAN! Anda akan menghapus pesanan ini secara PERMANEN dari database PostgreSQL.\n\nTindakan ini TIDAK DAPAT DIBATALKAN dan data akan hilang selamanya.\n\nLanjutkan?")) {
      return;
    }

    try {
      const response = await fetch("/api/admin/orders", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ id: orderId, action: "delete" }),
      });

      if (!response.ok) {
        throw new Error("Gagal menghapus pesanan.");
      }

      // Refresh data
      await refreshOrders();
      setSelectedOrderDetail(null);
      alert("Pesanan berhasil dihapus secara permanen.");
    } catch (error) {
      console.error("Error deleting order:", error);
      alert("Gagal menghapus pesanan. Silakan coba lagi.");
    }
  };

  // Product CRUD Form Handlers with Direct Device Image Upload
  const handleOpenAddProduct = () => {
    setEditingProduct(null);
    setSelectedProductFile(null);
    setProductFilePreview("");
    setProductUploadError("");
    setProductForm({
      name: "",
      group: "Carica",
      pack: "1 paket",
      price: 25000,
      stock_qty: 50,
      description: "",
      image: "/images/hero-dieng.jpg",
      is_available: true,
    });
    setIsAddProductOpen(true);
  };

  const handleOpenEditProduct = (prod: KarikaProduct) => {
    setEditingProduct(prod);
    setSelectedProductFile(null);
    setProductFilePreview(prod.image || "");
    setProductUploadError("");
    setProductForm({
      name: prod.name,
      group: prod.group,
      pack: prod.pack,
      price: prod.price,
      stock_qty: prod.stock_qty ?? 50,
      description: prod.description,
      image: prod.image,
      is_available: prod.is_available !== false,
    });
    setIsAddProductOpen(true);
  };

  const handleProductFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setProductUploadError("");

    // Validasi jenis file
    if (!["image/jpeg", "image/png", "image/webp", "image/jpg"].includes(file.type.toLowerCase())) {
      setProductUploadError("Format file tidak didukung. Harap pilih gambar JPG, PNG, atau WebP.");
      return;
    }

    // Validasi ukuran file (maksimal 5 MB)
    if (file.size > 5 * 1024 * 1024) {
      setProductUploadError(`Ukuran file terlalu besar (${(file.size / (1024 * 1024)).toFixed(1)} MB). Maksimal 5 MB.`);
      return;
    }

    setSelectedProductFile(file);
    setProductFilePreview(URL.createObjectURL(file));
    setProductUploadError("");
  };

  const handleSubmitProductForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!productForm.name || Number(productForm.price) <= 0) {
      alert("Nama produk dan harga wajib diisi dengan benar.");
      return;
    }

    setIsUploadingProductFile(true);
    setProductUploadError("");

    try {
      let finalImageUrl = productForm.image || "/images/hero-dieng.jpg";

      // 1. Jika ada gambar baru yang dipilih dari perangkat, upload dulu ke server
      if (selectedProductFile) {
        const formData = new FormData();
        formData.append("file", selectedProductFile);
        formData.append("folder", "products");

        const uploadRes = await fetch("/api/admin/upload", {
          method: "POST",
          body: formData,
        });

        const uploadData = await uploadRes.json();
        if (!uploadRes.ok || !uploadData.success) {
          throw new Error(uploadData.error || "Gagal mengunggah foto produk ke server");
        }

        finalImageUrl = uploadData.url;
      }

      // 2. Simpan produk ke database
      if (editingProduct) {
        // Edit existing product
        const res = await fetch("/api/products", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: editingProduct.id,
            ...productForm,
            image: finalImageUrl,
          }),
        });

        const data = await res.json();
        if (res.ok && data.success) {
          await loadCatalogStock();
          setIsAddProductOpen(false);
          setEditingProduct(null);
          setSelectedProductFile(null);
          setProductFilePreview("");
          alert(`Produk "${productForm.name}" berhasil diperbarui!`);
        } else {
          alert(data.error || "Gagal memperbarui produk.");
        }
      } else {
        // Add new product
        const res = await fetch("/api/products", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "create",
            ...productForm,
            image: finalImageUrl,
          }),
        });

        const data = await res.json();
        if (res.ok && data.success) {
          await loadCatalogStock();
          setIsAddProductOpen(false);
          setSelectedProductFile(null);
          setProductFilePreview("");
          alert(`Produk "${productForm.name}" berhasil ditambahkan ke katalog!`);
        } else {
          alert(data.error || "Gagal menambahkan produk baru.");
        }
      }
    } catch (err: any) {
      console.error("Save product error:", err);
      setProductUploadError(err?.message || "Terjadi kesalahan saat menyimpan produk.");
      alert(err?.message || "Terjadi kesalahan saat menyimpan produk.");
    } finally {
      setIsUploadingProductFile(false);
    }
  };

  const handleDeleteProduct = async (id: string, name: string) => {
    if (!confirm(`Apakah Anda yakin ingin menghapus produk "${name}" dari katalog D OLEH - OLEH? Tindakan ini permanen.`)) return;
    try {
      const res = await fetch(`/api/products?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setProducts((prev) => prev.filter((p) => p.id !== id));
        alert(`Produk "${name}" berhasil dihapus dari katalog.`);
      } else {
        alert(data.error || "Gagal menghapus produk.");
      }
    } catch (err) {
      console.error("Delete product error:", err);
      alert("Terjadi kesalahan saat menghapus produk.");
    }
  };

  // Filtered orders for Antrean Pesanan Oleh-Oleh
  const kdsOrders = useMemo(() => {
    return orders.filter((order) => {
      // If filtering for cancelled, only show cancelled
      if (kdsFilter === "cancelled") {
        if (order.payment_status !== "failed") return false;
      } else {
        // Otherwise hide cancelled orders from normal flow
        if (order.payment_status === "failed") return false;
      }

      const isCompletedOrder =
        order.order_status === "completed" || order.delivery_status === "delivered";

      const matchTab =
        kdsFilter === "all"
          ? !isCompletedOrder
          : kdsFilter === "completed"
          ? isCompletedOrder
          : kdsFilter === "cancelled"
          ? true
          : !isCompletedOrder && order.order_status === kdsFilter;

      const q = searchQuery.trim().toLowerCase();
      const matchSearch =
        q === "" ||
        order.order_number.toLowerCase().includes(q) ||
        (order.customer_name && order.customer_name.toLowerCase().includes(q)) ||
        (order.customer_phone && order.customer_phone.includes(q)) ||
        (order.delivery_address && order.delivery_address.toLowerCase().includes(q));

      return matchTab && matchSearch;
    });
  }, [orders, kdsFilter, searchQuery]);

  // Helper for human-readable filter label
  const getDateFilterLabel = () => {
    if (dateFilter.startsWith("january")) return "Januari";
    if (dateFilter.startsWith("february")) return "Februari";
    if (dateFilter.startsWith("march")) return "Maret";
    if (dateFilter.startsWith("april")) return "April";
    if (dateFilter.startsWith("may")) return "Mei";
    if (dateFilter.startsWith("june")) return "Juni";
    if (dateFilter.startsWith("july")) return "Juli";
    if (dateFilter.startsWith("august")) return "Agustus";
    if (dateFilter.startsWith("september")) return "September";
    if (dateFilter.startsWith("october")) return "Oktober";
    if (dateFilter.startsWith("november")) return "November";
    if (dateFilter.startsWith("december")) return "Desember";

    switch (dateFilter) {
      case "all": return "Semua Transaksi";
      case "today": return "Hari Ini";
      case "yesterday": return "Kemarin";
      case "this_week": return "Minggu Ini";
      case "this_month": return "Bulan Ini";
      case "this_year": return "Tahunan";
      case "custom": return `${customStartDate || "Awal"} s/d ${customEndDate || "Akhir"}`;
      default: return "Semua";
    }
  };

  // Filtered transactions for report table, Excel & PDF export
  const filteredTransactions = useMemo(() => {
    return orders.filter((o) => {
      // Filter status transaksi
      if (transactionStatusFilter === "settlement" && o.payment_status !== "settlement") return false;
      if (transactionStatusFilter === "failed" && o.payment_status !== "failed") return false;

      if (dateFilter === "all") return true;

      const orderDate = new Date(o.created_at);
      if (isNaN(orderDate.getTime())) return false;
      const today = new Date(currentTime);

      if (dateFilter === "today") {
        return (
          orderDate.getDate() === today.getDate() &&
          orderDate.getMonth() === today.getMonth() &&
          orderDate.getFullYear() === today.getFullYear()
        );
      }

      if (dateFilter === "yesterday") {
        const yesterday = new Date(today);
        yesterday.setDate(yesterday.getDate() - 1);
        return (
          orderDate.getDate() === yesterday.getDate() &&
          orderDate.getMonth() === yesterday.getMonth() &&
          orderDate.getFullYear() === yesterday.getFullYear()
        );
      }

      if (dateFilter === "this_week") {
        const startOfWeek = new Date(today);
        const day = today.getDay();
        const diff = (day === 0 ? -6 : 1) - day;
        startOfWeek.setDate(today.getDate() + diff);
        startOfWeek.setHours(0, 0, 0, 0);

        const endOfWeek = new Date(startOfWeek);
        endOfWeek.setDate(startOfWeek.getDate() + 6);
        endOfWeek.setHours(23, 59, 59, 999);

        return orderDate >= startOfWeek && orderDate <= endOfWeek;
      }

      if (dateFilter === "this_year") {
        return orderDate.getFullYear() === today.getFullYear();
      }

      if (dateFilter === "this_month") {
        return (
          orderDate.getMonth() === today.getMonth() &&
          orderDate.getFullYear() === today.getFullYear()
        );
      }

      const months = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
      if (months.includes(dateFilter)) {
        const monthIdx = months.indexOf(dateFilter);
        return (
          orderDate.getMonth() === monthIdx &&
          orderDate.getFullYear() === today.getFullYear()
        );
      }

      if (dateFilter === "custom") {
        if (customStartDate) {
          const start = new Date(`${customStartDate}T00:00:00`);
          if (orderDate < start) return false;
        }
        if (customEndDate) {
          const end = new Date(`${customEndDate}T23:59:59.999`);
          if (orderDate > end) return false;
        }
        return true;
      }

      return true;
    });
  }, [orders, dateFilter, customStartDate, customEndDate, transactionStatusFilter, currentTime]);

  const totalPages = useMemo(() => {
    return Math.ceil(filteredTransactions.length / itemsPerPage);
  }, [filteredTransactions.length, itemsPerPage]);

  const paginatedTransactions = useMemo(() => {
    const startIndex = (currentPage - 1) * itemsPerPage;
    const endIndex = startIndex + itemsPerPage;
    return filteredTransactions.slice(startIndex, endIndex);
  }, [filteredTransactions, currentPage, itemsPerPage]);

  const settledOrders = useMemo(() => {
    return filteredTransactions.filter((o) => o.payment_status === "settlement");
  }, [filteredTransactions]);

  const totalOmzet = useMemo(() => {
    return settledOrders.reduce((sum, o) => sum + (Number(o.total_amount) || 0), 0);
  }, [settledOrders]);

  const counts = useMemo(() => {
    const validOrders = orders.filter((o) => o.payment_status !== "failed");
    const isCompleted = (o: Order) =>
      o.order_status === "completed" || o.delivery_status === "delivered";
    return {
      allActive: validOrders.filter((o) => !isCompleted(o)).length,
      received: validOrders.filter((o) => !isCompleted(o) && o.order_status === "received").length,
      cooking: validOrders.filter((o) => !isCompleted(o) && o.order_status === "cooking").length,
      ready: validOrders.filter((o) => !isCompleted(o) && o.order_status === "ready").length,
      completed: validOrders.filter((o) => isCompleted(o)).length,
      cancelled: orders.filter((o) => o.payment_status === "failed").length,
    };
  }, [orders]);

  const getElapsedMinutes = (dateString: string) => {
    const created = new Date(dateString).getTime();
    if (isNaN(created)) return 0;
    return Math.max(0, Math.floor((currentTime - created) / 60000));
  };

  const getStatusBadge = (status: OrderStatus) => {
    switch (status) {
      case "received":
        return (
          <span className="inline-flex items-center gap-1 rounded-md bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800 border border-amber-300">
            <Flaticon name="exclamation" className="text-xs" /> Pesanan Baru
          </span>
        );
      case "cooking":
        return (
          <span className="inline-flex items-center gap-1 rounded-md bg-sky-100 px-2 py-0.5 text-[11px] font-bold text-sky-800 border border-sky-300">
            <Flaticon name="box-alt" className="text-xs" /> Sedang Dikemas
          </span>
        );
      case "ready":
        return (
          <span className="inline-flex items-center gap-1 rounded-md bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-800 border border-emerald-300">
            <Flaticon name="check-circle" className="text-xs" /> Siap Kirim Kurir
          </span>
        );
      case "completed":
        return (
          <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 border border-slate-200">
            Selesai / Terantar
          </span>
        );
    }
  };

  const getNextAction = (current: OrderStatus): { next: OrderStatus; label: string; color: string } | null => {
    switch (current) {
      case "received":
        return { next: "cooking", label: "1. Mulai Kemas & Packing", color: "bg-sky-600 hover:bg-sky-700 text-white" };
      case "cooking":
        return { next: "ready", label: "2. Kemas Selesai (Siap Antar)", color: "bg-emerald-600 hover:bg-emerald-700 text-white" };
      case "ready":
        return { next: "completed", label: "3. Selesaikan Pengiriman", color: "bg-slate-800 hover:bg-slate-900 text-white" };
      default:
        return null;
    }
  };

  const getPreviousAction = (current: OrderStatus): { prev: OrderStatus; label: string } | null => {
    switch (current) {
      case "cooking":
        return { prev: "received", label: "Kembali ke Baru Masuk" };
      case "ready":
        return { prev: "cooking", label: "Kembali ke Kemas" };
      case "completed":
        return { prev: "ready", label: "Kembali ke Siap Antar" };
      default:
        return null;
    }
  };

  // Ekspor Laporan Excel Terstruktur (.xls dengan tabel berbingkai & aksen tema Dieng Highland Craft)
  const handleExportExcel = () => {
    const periodLabel = getDateFilterLabel();
    const pendingCount = filteredTransactions.filter((o) => o.payment_status === "pending").length;
    const printedAt = new Date().toLocaleString("id-ID");

    const rowsHtml = filteredTransactions
      .map((o, idx) => {
        const itemsStr = o.items
          .map((i) => `${i.qty}x ${escapeHtml(i.name)} (${formatRupiah(i.price)})`)
          .join("<br/>");
        const mapsCoords = o.coordinates ? `${o.coordinates.lat}, ${o.coordinates.lng}` : "-";
        const isCod = o.payment_type === "cod" || o.payment_type === "cash";
        const methodLabel = isCod ? "COD / CASH" : "QRIS";
        const statusLabel =
          o.payment_status === "settlement"
            ? "LUNAS"
            : o.payment_status === "failed"
            ? "DIBATALKAN"
            : "BELUM LUNAS";
        const statusStyle =
          o.payment_status === "settlement"
            ? "background-color:#DCFCE7;color:#15803D;font-weight:bold;"
            : o.payment_status === "failed"
            ? "background-color:#FEE2E2;color:#B91C1C;font-weight:bold;"
            : "background-color:#FEF3C7;color:#B45309;font-weight:bold;";
        const rowBg = idx % 2 === 1 ? "background-color:#FAF8F5;" : "background-color:#FFFFFF;";

        return `
          <tr style="${rowBg}">
            <td style="border:1px solid #D6D3CD;padding:6px;text-align:center;">${idx + 1}</td>
            <td style="border:1px solid #D6D3CD;padding:6px;font-family:Consolas,monospace;font-weight:bold;">${escapeHtml(o.order_number)}</td>
            <td style="border:1px solid #D6D3CD;padding:6px;">${new Date(o.created_at).toLocaleString("id-ID")}</td>
            <td style="border:1px solid #D6D3CD;padding:6px;font-weight:bold;">${escapeHtml(o.customer_name || "Pelanggan")}</td>
            <td style="border:1px solid #D6D3CD;padding:6px;mso-number-format:'\\@';">${escapeHtml(o.customer_phone || "-")}</td>
            <td style="border:1px solid #D6D3CD;padding:6px;">${escapeHtml(o.delivery_address || `Radius ${o.delivery_distance_km || 8} km`)}<br/><span style="color:#57534E;font-size:10px;">GPS: ${mapsCoords}</span></td>
            <td style="border:1px solid #D6D3CD;padding:6px;">${itemsStr}</td>
            <td style="border:1px solid #D6D3CD;padding:6px;text-align:center;font-weight:bold;">${methodLabel}</td>
            <td style="border:1px solid #D6D3CD;padding:6px;text-align:center;${statusStyle}">${statusLabel}</td>
            <td style="border:1px solid #D6D3CD;padding:6px;text-align:right;font-weight:bold;mso-number-format:'#,##0';">${o.total_amount}</td>
          </tr>
        `;
      })
      .join("");

    const excelHtml = `
      <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
      <head>
        <meta charset="utf-8" />
        <!--[if gte mso 9]><xml><x:ExcelWorkbook><x:ExcelWorksheets><x:ExcelWorksheet><x:Name>Laporan Penjualan</x:Name><x:WorksheetOptions><x:DisplayGridlines/></x:WorksheetOptions></x:ExcelWorksheet></x:ExcelWorksheets></x:ExcelWorkbook></xml><![endif]-->
      </head>
      <body style="font-family:Calibri,Arial,sans-serif;color:#1C1917;">
        <table style="border-collapse:collapse;width:100%;">
          <tr>
            <td colspan="10" style="background-color:#163826;color:#FDE68A;font-size:16px;font-weight:bold;padding:12px;border:1px solid #163826;">
              D'OLEH-OLEH DIENG — LAPORAN REKAPITULASI PENJUALAN (${escapeHtml(periodLabel.toUpperCase())})
            </td>
          </tr>
          <tr>
            <td colspan="10" style="background-color:#D97706;height:4px;padding:0;border:none;"></td>
          </tr>
          <tr>
            <td colspan="4" style="background-color:#F7F5F0;padding:8px;border:1px solid #E6E1D6;font-size:11px;">
              <strong>Lokasi Toko:</strong> ${escapeHtml(settingsForm.qris_merchant_name || "D'Oleh-Oleh Dieng")} · Titik 0 Km Dieng<br/>
              <strong>WhatsApp Toko:</strong> ${escapeHtml(settingsForm.admin_whatsapp || "083122046357")}
            </td>
            <td colspan="3" style="background-color:#F7F5F0;padding:8px;border:1px solid #E6E1D6;font-size:11px;">
              <strong>Total Transaksi:</strong> ${filteredTransactions.length} Pesanan<br/>
              <strong>Lunas / Pending:</strong> ${settledOrders.length} Lunas / ${pendingCount} Belum Lunas
            </td>
            <td colspan="3" style="background-color:#FEF3C7;padding:8px;border:1px solid #E6E1D6;font-size:12px;text-align:right;">
              <strong>Total Omzet Lunas:</strong><br/>
              <span style="font-size:14px;font-weight:bold;color:#15803D;">${formatRupiah(totalOmzet)}</span>
            </td>
          </tr>
          <tr>
            <td colspan="10" style="padding:4px;font-size:10px;color:#57534E;">Dicetak pada: ${printedAt}</td>
          </tr>
          <thead>
            <tr>
              <th style="background-color:#163826;color:#FFFFFF;border:1px solid #163826;padding:8px;text-align:center;">No</th>
              <th style="background-color:#163826;color:#FFFFFF;border:1px solid #163826;padding:8px;text-align:left;">No. Pesanan</th>
              <th style="background-color:#163826;color:#FFFFFF;border:1px solid #163826;padding:8px;text-align:left;">Waktu Transaksi</th>
              <th style="background-color:#163826;color:#FFFFFF;border:1px solid #163826;padding:8px;text-align:left;">Nama Pelanggan</th>
              <th style="background-color:#163826;color:#FFFFFF;border:1px solid #163826;padding:8px;text-align:left;">Nomor WhatsApp</th>
              <th style="background-color:#163826;color:#FFFFFF;border:1px solid #163826;padding:8px;text-align:left;">Alamat &amp; Titik GPS</th>
              <th style="background-color:#163826;color:#FFFFFF;border:1px solid #163826;padding:8px;text-align:left;">Rincian Item Oleh-Oleh</th>
              <th style="background-color:#163826;color:#FFFFFF;border:1px solid #163826;padding:8px;text-align:center;">Metode</th>
              <th style="background-color:#163826;color:#FFFFFF;border:1px solid #163826;padding:8px;text-align:center;">Status Bayar</th>
              <th style="background-color:#163826;color:#FFFFFF;border:1px solid #163826;padding:8px;text-align:right;">Total (Rp)</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml || '<tr><td colspan="10" style="border:1px solid #D6D3CD;padding:16px;text-align:center;">Tidak ada data transaksi pada periode ini.</td></tr>'}
          </tbody>
          <tfoot>
            <tr>
              <td colspan="9" style="background-color:#FAF8F5;border:1px solid #163826;padding:9px;text-align:right;font-weight:bold;color:#1C1917;">
                TOTAL PENDAPATAN LUNAS (OMZET BERSIH):
              </td>
              <td style="background-color:#DCFCE7;border:1px solid #163826;padding:9px;text-align:right;font-weight:bold;color:#15803D;mso-number-format:'#,##0';">
                ${totalOmzet}
              </td>
            </tr>
          </tfoot>
        </table>
      </body>
      </html>
    `;

    const blob = new Blob(["\uFEFF" + excelHtml], {
      type: "application/vnd.ms-excel;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    const filterSuffix =
      dateFilter === "custom"
        ? `${customStartDate}_sd_${customEndDate}`
        : dateFilter;
    link.download = `Laporan_Penjualan_DOlehOleh_${filterSuffix}_${new Date().toISOString().split("T")[0]}.xls`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // Ekspor Laporan PDF Resmi bertema "Dieng Highland Craft"
  const handleExportPDF = () => {
    const printWindow = window.open("", "_blank");
    if (!printWindow) {
      alert("Izinkan pop-up peramban Anda untuk mencetak / menyimpan PDF.");
      return;
    }

    const pendingCount = filteredTransactions.filter((o) => o.payment_status === "pending").length;
    const periodLabel = getDateFilterLabel();

    const itemsHtml = filteredTransactions
      .map((o, idx) => {
        const isCod = o.payment_type === "cod" || o.payment_type === "cash";
        return `
        <tr style="background:${idx % 2 === 1 ? "#FAF8F5" : "#FFFFFF"};">
          <td style="padding:8px 7px;border:1px solid #E6E1D6;text-align:center;">${idx + 1}</td>
          <td style="padding:8px 7px;border:1px solid #E6E1D6;font-family:'JetBrains Mono',monospace;font-weight:700;color:#1C1917;">#${escapeHtml(o.order_number)}</td>
          <td style="padding:8px 7px;border:1px solid #E6E1D6;color:#57534E;">${new Date(o.created_at).toLocaleString("id-ID")}</td>
          <td style="padding:8px 7px;border:1px solid #E6E1D6;">
            <strong style="color:#1C1917;">${escapeHtml(o.customer_name || "Pelanggan")}</strong><br/>
            <span style="font-size:10px;font-family:monospace;color:#57534E;">${escapeHtml(o.customer_phone || "-")}</span>
          </td>
          <td style="padding:8px 7px;border:1px solid #E6E1D6;font-size:10.5px;color:#57534E;">
            ${escapeHtml(o.delivery_address || "Kawasan Dataran Tinggi Dieng")}
          </td>
          <td style="padding:8px 7px;border:1px solid #E6E1D6;font-size:10.5px;color:#1C1917;">
            ${o.items.map((i) => `${i.qty}x ${escapeHtml(i.name)}`).join("<br/>")}
          </td>
          <td style="padding:8px 7px;border:1px solid #E6E1D6;text-align:center;font-weight:700;font-size:10px;">
            <span style="padding:2px 6px;border-radius:4px;background:${isCod ? "#E7E5E4;color:#1C1917" : "#FEF3C7;color:#B45309"};">
              ${isCod ? "COD / CASH" : "QRIS"}
            </span>
          </td>
          <td style="padding:8px 7px;border:1px solid #E6E1D6;text-align:center;font-size:10px;">
            <span style="padding:2px 7px;border-radius:4px;font-weight:700;background:${
              o.payment_status === "settlement"
                ? "#DCFCE7;color:#15803D"
                : o.payment_status === "failed"
                ? "#FEE2E2;color:#B91C1C"
                : "#FEF3C7;color:#B45309"
            }">
              ${o.payment_status === "settlement" ? "LUNAS" : o.payment_status === "failed" ? "DIBATALKAN" : "BELUM LUNAS"}
            </span>
          </td>
          <td style="padding:8px 7px;border:1px solid #E6E1D6;text-align:right;font-family:'JetBrains Mono',monospace;font-weight:700;color:#1C1917;">
            ${formatRupiah(o.total_amount)}
          </td>
        </tr>
      `;
      })
      .join("");

    const html = `
      <!DOCTYPE html>
      <html lang="id">
      <head>
        <meta charset="utf-8"/>
        <title>Laporan Penjualan - D'Oleh-Oleh Dieng (${escapeHtml(periodLabel)})</title>
        <style>
          @page { size: A4 landscape; margin: 12mm; }
          body { font-family: 'Plus Jakarta Sans', 'Segoe UI', system-ui, sans-serif; color: #1C1917; background: #FFFFFF; margin: 0; padding: 12px; font-size: 11.5px; }
          .banner { background: #163826; color: #FFFFFF; border-radius: 10px 10px 0 0; padding: 16px 20px; display: flex; justify-content: space-between; align-items: center; }
          .accent-bar { height: 5px; background: #D97706; border-radius: 0 0 4px 4px; margin-bottom: 14px; }
          .title { font-size: 19px; font-weight: 800; color: #FDE68A; margin: 0; letter-spacing: -0.02em; }
          .subtitle { font-size: 11px; color: #D1FAE5; margin: 3px 0 0 0; }
          .report-info { text-align: right; }
          .period-pill { display: inline-block; background: #D97706; color: #FFFFFF; padding: 3px 10px; border-radius: 6px; font-size: 10.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; }
          .kpi-box { display: flex; gap: 12px; margin-bottom: 14px; }
          .kpi-card { border: 1px solid #E6E1D6; border-radius: 8px; padding: 10px 14px; background: #F7F5F0; flex: 1; }
          .kpi-label { font-size: 10px; color: #57534E; text-transform: uppercase; font-weight: 700; letter-spacing: 0.04em; }
          .kpi-val { font-size: 16px; font-weight: 800; color: #1C1917; margin-top: 3px; font-variant-numeric: tabular-nums; }
          table { width: 100%; border-collapse: collapse; margin-bottom: 14px; font-size: 11px; }
          th { background: #163826; color: #FFFFFF; padding: 9px 7px; font-size: 10px; text-transform: uppercase; letter-spacing: 0.04em; text-align: left; border: 1px solid #163826; }
          .footer { border-top: 1px solid #E6E1D6; padding-top: 10px; font-size: 10px; color: #57534E; display: flex; justify-content: space-between; }
          @media print { body { padding: 0; } }
        </style>
      </head>
      <body>
        <div class="banner">
          <div>
            <h1 class="title">D'OLEH-OLEH DIENG</h1>
            <p class="subtitle">Sentra Oleh-Oleh Khas Dataran Tinggi Dieng &amp; Kabupaten Wonosobo</p>
            <p style="font-size:10.5px;color:#A7F3D0;margin:3px 0 0 0;">Titik 0 Km Dieng, Kejajar, Wonosobo · WA Toko: ${escapeHtml(settingsForm.admin_whatsapp || "0831-2204-6357")}</p>
          </div>
          <div class="report-info">
            <span class="period-pill">Periode: ${escapeHtml(periodLabel)}</span>
            <h2 style="font-size:14px;margin:6px 0 0 0;font-weight:800;color:#FFFFFF;">LAPORAN REKAPITULASI PENJUALAN</h2>
            <p style="margin:2px 0 0 0;font-size:10px;color:#D1FAE5;">Dicetak pada: ${new Date().toLocaleString("id-ID")}</p>
          </div>
        </div>
        <div class="accent-bar"></div>

        <div class="kpi-box">
          <div class="kpi-card">
            <div class="kpi-label">Total Pesanan</div>
            <div class="kpi-val">${filteredTransactions.length} Pesanan</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Pembayaran Lunas</div>
            <div class="kpi-val" style="color:#15803D;">${settledOrders.length} Pesanan</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Belum Lunas (Pending)</div>
            <div class="kpi-val" style="color:#B45309;">${pendingCount} Pesanan</div>
          </div>
          <div class="kpi-card" style="background:#FEF3C7;border-color:#FDE68A;">
            <div class="kpi-label" style="color:#B45309;">Total Omzet Bersih (Lunas)</div>
            <div class="kpi-val" style="color:#15803D;">${formatRupiah(totalOmzet)}</div>
          </div>
        </div>

        <table>
          <thead>
            <tr>
              <th style="width:26px;text-align:center;">No</th>
              <th>No. Order</th>
              <th>Waktu</th>
              <th>Pelanggan</th>
              <th>Alamat Antar</th>
              <th>Paket Oleh-Oleh</th>
              <th style="text-align:center;">Metode</th>
              <th style="text-align:center;">Status</th>
              <th style="text-align:right;">Total</th>
            </tr>
          </thead>
          <tbody>
            ${itemsHtml || '<tr><td colspan="9" style="text-align:center;padding:20px;border:1px solid #E6E1D6;">Tidak ada transaksi pada periode yang dipilih.</td></tr>'}
          </tbody>
        </table>

        <div class="footer">
          <span><strong>D'Oleh-Oleh Dieng</strong> · Dokumen Laporan Rekapitulasi Resmi</span>
          <span>Dicetak otomatis oleh Sistem Operasional D'Oleh-Oleh Dieng</span>
        </div>

        <script>
          window.onload = function() {
            window.print();
          };
        </script>
      </body>
      </html>
    `;

    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
  };

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 pb-20">
      {/* Header */}
      <header className="sticky top-0 z-40 border-b border-[#e9e7df] bg-white/95 px-3.5 py-2.5 sm:px-6 sm:py-3.5 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-2.5 sm:gap-4">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <Link
              href="/"
              prefetch={false}
              className="flex h-10 w-14 sm:h-11 sm:w-16 shrink-0 items-center justify-center rounded-xl overflow-hidden shadow-xs border border-[#1b3d2b]/20 bg-[#163826] hover:opacity-95 transition"
              title="D OLEH - OLEH — Beranda"
            >
              <img src="/images/logo-d-oleh2.webp" alt="D OLEH-OLEH" className="h-full w-full object-cover rounded-xl" />
            </Link>
            <div className="min-w-0 hidden sm:block">
              <div className="flex items-center gap-1.5 sm:gap-2">
                <h1 className="text-sm sm:text-lg font-black tracking-tight text-[#24251f] truncate">
                  D OLEH - OLEH • ADMIN OPERASIONAL
                </h1>
              </div>
              <p className="text-[11px] sm:text-xs text-[#727168] truncate max-w-xs sm:max-w-none">
                Pusat Pengelolaan Produk, Transaksi &amp; Pengantaran 8 KM
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            {/* Audio chime toggle */}
            <button
              onClick={() => {
                const next = !soundEnabled;
                setSoundEnabled(next);
                if (next) playChime();
              }}
              className={`flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 sm:px-3 sm:py-2 text-xs font-bold transition border ${
                soundEnabled
                  ? "bg-orange-50 text-[#E25C00] border-orange-200 hover:bg-orange-100"
                  : "bg-slate-100 text-slate-500 border-slate-200 hover:bg-slate-200"
              }`}
              title={soundEnabled ? "Notifikasi Suara Aktif" : "Notifikasi Suara Mati"}
            >
              {soundEnabled ? (
                <>
                  <Flaticon name="bell" className="text-xs text-[#E25C00]" />
                  <span className="hidden sm:inline">Bel: ON</span>
                </>
              ) : (
                <>
                  <Flaticon name="bell-ring" className="text-xs text-slate-400" />
                  <span className="hidden sm:inline">Bel: OFF</span>
                </>
              )}
            </button>

            {/* Pagination Controls */}
            {activeTab === "transactions" && filteredTransactions.length > itemsPerPage && (
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-600">
                <Button
                  onClick={() => setCurrentPage((prev) => Math.max(1, prev - 1))}
                  disabled={currentPage === 1}
                  variant="outline"
                  size="sm"
                  className="rounded-lg h-8 px-3"
                >
                  Sebelumnya
                </Button>
                <span>
                  Halaman {currentPage} dari {totalPages}
                </span>
                <Button
                  onClick={() => setCurrentPage((prev) => Math.min(totalPages, prev + 1))}
                  disabled={currentPage === totalPages}
                  variant="outline"
                  size="sm"
                  className="rounded-lg h-8 px-3"
                >
                  Berikutnya
                </Button>
              </div>
            )}

            <Link
              href="/catalog"
              prefetch={false}
              className="flex items-center gap-1.5 rounded-xl border border-[#e4e1d7] bg-white px-2.5 py-1.5 sm:px-3.5 sm:py-2 text-xs font-bold text-[#24251f] hover:bg-[#faf9f5] transition"
            >
              <Flaticon name="shop" className="text-xs text-[#E25C00]" />
              <span>Katalog</span>
            </Link>
            <Link
              href="/admin/delivery"
              className="flex items-center gap-1.5 rounded-xl border border-orange-200 bg-orange-50 px-2.5 py-1.5 sm:px-3.5 sm:py-2 text-xs font-bold text-[#E25C00] hover:bg-orange-100 transition"
            >
              <Flaticon name="truck-side" className="text-xs text-[#E25C00]" />
              <span className="hidden sm:inline">Pantau Pengantaran</span>
              <span className="sm:hidden">Kurir</span>
            </Link>
            <button
              type="button"
              onClick={async () => {
                try { await fetch("/api/admin/logout", { method: "POST" }); } catch {}
                window.location.replace("/admin/login");
              }}
              className="flex items-center gap-1.5 rounded-xl bg-[#292a23] hover:bg-black px-2.5 sm:px-3 py-2 text-xs font-bold text-white transition"
            >
              <Flaticon name="exit" className="text-xs" />
              <span>Keluar</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Container */}
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {/* KPI Metrics Cards */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4 mb-6">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-500 truncate mr-2">
                Total Omzet ({getDateFilterLabel()})
              </span>
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
                <Flaticon name="wallet" variant="sr" className="text-base" />
              </div>
            </div>
            <p className="mt-2 text-xl sm:text-2xl font-black text-slate-900">
              {formatRupiah(totalOmzet)}
            </p>
            <span className="text-[10px] text-slate-400 mt-0.5 block">
              Dari {settledOrders.length} pesanan lunas
            </span>
          </div>

          <div className="rounded-2xl border border-orange-200 bg-orange-50/50 p-4 shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-orange-900">Pesanan Baru Masuk</span>
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-orange-100 text-[#E25C00]">
                <Flaticon name="bell-ring" variant="sr" className="text-base" />
              </div>
            </div>
            <p className="mt-2 text-xl sm:text-2xl font-black text-orange-950">
              {counts.received}
            </p>
            <span className="text-[10px] text-orange-800 mt-0.5 block font-medium">
              Menunggu diproses toko
            </span>
          </div>

          <div className="rounded-2xl border border-sky-200 bg-sky-50/50 p-4 shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-sky-800">Sedang Dikemas</span>
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-100 text-sky-700">
                <Flaticon name="box-alt" variant="sr" className="text-base" />
              </div>
            </div>
            <p className="mt-2 text-xl sm:text-2xl font-black text-sky-900">
              {counts.cooking}
            </p>
            <span className="text-[10px] text-sky-700 mt-0.5 block">
              Proses packing oleh-oleh
            </span>
          </div>

          <div className="rounded-2xl border border-teal-200 bg-teal-50/50 p-4 shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-teal-800">Siap Kirim Kurir</span>
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-100 text-teal-700">
                <Flaticon name="motorcycle" variant="sr" className="text-base" />
              </div>
            </div>
            <p className="mt-2 text-xl sm:text-2xl font-black text-teal-950">
              {counts.ready}
            </p>
            <span className="text-[10px] text-teal-700 mt-0.5 block">
              Siap menuju lokasi pembeli
            </span>
          </div>
        </div>

        {/* View Switcher Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3 mb-6 bg-white p-2 rounded-2xl border border-slate-200 shadow-2xs">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
            <button
              onClick={() => setActiveTab("dashboard")}
              className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition whitespace-nowrap ${
                activeTab === "dashboard"
                  ? "bg-[#E25C00] text-white shadow-xs"
                  : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              <Flaticon name="layers" className="text-xs" />
              <span>Dashboard</span>
            </button>

            <button
              onClick={() => setActiveTab("kds")}
              className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition whitespace-nowrap ${
                activeTab === "kds"
                  ? "bg-slate-900 text-white shadow-xs"
                  : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              <Flaticon name="box-alt" className="text-xs" />
              <span>Antrean Pesanan</span>
              <span className="rounded-full bg-[#E25C00] px-1.5 py-0.2 text-[10px] text-white font-bold">
                {counts.allActive}
              </span>
            </button>

            <button
              onClick={() => setActiveTab("transactions")}
              className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition whitespace-nowrap ${
                activeTab === "transactions"
                  ? "bg-slate-900 text-white shadow-xs"
                  : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              <Flaticon name="receipt" className="text-xs" />
              <span>Laporan Transaksi</span>
              <span className="rounded-full bg-slate-200 px-1.5 py-0.2 text-[10px] text-slate-700">
                {settledOrders.length}
              </span>
            </button>

            <button
              onClick={() => setActiveTab("stock")}
              className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition whitespace-nowrap ${
                activeTab === "stock"
                  ? "bg-[#292a23] text-white shadow-xs"
                  : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              <Flaticon name="box-alt" className="text-xs" />
              <span>Kelola Produk &amp; Stok</span>
              <span className="rounded-full bg-[#E25C00] px-1.5 py-0.2 text-[10px] text-white font-extrabold">
                {products.length}
              </span>
            </button>

            <button
              onClick={() => setActiveTab("settings")}
              className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition whitespace-nowrap ${
                activeTab === "settings"
                  ? "bg-[#E25C00] text-white shadow-xs"
                  : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              <Flaticon name="shop" className="text-xs" />
              <span>Pengaturan Admin &amp; Pembayaran</span>
            </button>
          </div>

          {/* Search Box */}
          {activeTab !== "stock" && activeTab !== "settings" && (
            <div className="relative w-full sm:w-72">
              <Flaticon name="search" className="absolute left-3 top-1/2 -translate-y-1/2 text-xs text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari no. order / nama pembeli / no. WA..."
                className="w-full rounded-xl border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs focus:bg-white focus:border-amber-500 focus:outline-none"
              />
            </div>
          )}
        </div>

        {/* View 1: Order & Delivery Queue (Antrean Pesanan Oleh-Oleh) */}
        {activeTab === "dashboard" && (
          <div className="space-y-6 animate-in fade-in duration-500">
             {/* KPI Cards */}
             <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs">
                  <div className="text-slate-500 text-xs font-bold uppercase">Total Omzet</div>
                  <div className="text-xl font-extrabold text-slate-900 mt-1">{formatRupiah(totalOmzet)}</div>
                </div>
                <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs">
                  <div className="text-slate-500 text-xs font-bold uppercase">Total Pesanan</div>
                  <div className="text-xl font-extrabold text-slate-900 mt-1">{filteredTransactions.length}</div>
                </div>
                <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs">
                  <div className="text-slate-500 text-xs font-bold uppercase">Pesanan Sukses</div>
                  <div className="text-xl font-extrabold text-slate-900 mt-1">{filteredTransactions.filter(o => o.payment_status === "settlement").length}</div>
                </div>
                <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs">
                  <div className="text-slate-500 text-xs font-bold uppercase">Produk Terjual</div>
                  <div className="text-xl font-extrabold text-slate-900 mt-1">
                    {settledOrders.reduce(
                      (acc, o) =>
                        acc + (o.items || []).reduce((sum, item) => sum + (Number(item.qty) || 0), 0),
                      0
                    )}
                  </div>
                </div>
             </div>

             {/* Grafik Statistik Pendapatan ECharts */}
             <AdminRevenueChart orders={orders} isLoading={isLoading} hasRefreshError={ordersLoadError} />
          </div>
        )}

        {activeTab === "kds" && (
          <div>
            {/* Status Filter Chips */}
            <div className="flex items-center gap-2 mb-4 overflow-x-auto pb-1">
              {[
                { id: "all", label: "Semua Pesanan Aktif", count: counts.allActive },
                { id: "received", label: "Pesanan Baru", count: counts.received },
                { id: "cooking", label: "Sedang Dikemas", count: counts.cooking },
                { id: "ready", label: "Siap Kirim Kurir", count: counts.ready },
                { id: "completed", label: "Riwayat Terkirim", count: counts.completed },
                { id: "cancelled", label: "Dibatalkan / Void", count: counts.cancelled },
              ].map((chip) => (
                <button
                  key={chip.id}
                  onClick={() => setKdsFilter(chip.id as any)}
                  className={`flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-bold transition whitespace-nowrap ${
                    kdsFilter === chip.id
                      ? "bg-[#E25C00] text-white shadow-xs"
                      : "bg-white text-slate-600 border border-slate-200 hover:bg-slate-50"
                  }`}
                >
                  <span>{chip.label}</span>
                  <span className="rounded-full bg-black/10 px-1.5 py-0.2 text-[10px]">
                    {chip.count}
                  </span>
                </button>
              ))}
            </div>

            {/* Orders Cards Grid */}
            {isLoading ? (
              <div className="grid grid-rows-2 grid-flow-col auto-cols-[88vw] xs:auto-cols-[360px] sm:auto-cols-auto gap-3.5 sm:gap-4 overflow-x-auto admin-order-scroll pb-4 sm:pb-0 sm:grid-rows-none sm:grid-flow-row sm:grid-cols-2 lg:grid-cols-3 sm:overflow-visible">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="h-72 rounded-2xl bg-white animate-pulse border border-slate-200" />
                ))}
              </div>
            ) : kdsOrders.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-50 text-amber-500 mb-3">
                  <Flaticon name="box-alt" className="text-2xl" />
                </div>
                <h3 className="text-sm font-bold text-slate-800">Tidak ada antrean pesanan aktif</h3>
                <p className="text-xs text-slate-500 max-w-xs mt-1">
                  Pesanan oleh-oleh baru dari pembeli akan otomatis muncul di sini secara real-time.
                </p>
              </div>
            ) : (
              <>
                <div
                  className={`gap-3.5 sm:gap-4 pb-4 sm:pb-0 overflow-x-auto admin-order-scroll sm:overflow-visible snap-x snap-mandatory sm:snap-none ${
                    kdsOrders.length >= 2
                      ? "grid grid-rows-2 grid-flow-col auto-cols-[88vw] xs:auto-cols-[360px] sm:auto-cols-auto sm:grid-rows-none sm:grid-flow-row sm:grid-cols-2 lg:grid-cols-3"
                      : "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3"
                  }`}
                >
                  {kdsOrders.map((order) => {
                    const nextAction = getNextAction(order.order_status);
                    const prevAction = getPreviousAction(order.order_status);
                    const elapsedMinutes = getElapsedMinutes(order.created_at);

                    return (
                      <div
                        key={order.id}
                        className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-4 shadow-2xs hover:shadow-md transition snap-start h-full"
                      >
                      <div>
                        {/* Card Header */}
                        <div className="flex items-start justify-between border-b border-slate-100 pb-3">
                          <div className="space-y-1 w-full">
                            <div className="flex items-center justify-between gap-2">
                              <h3 className="text-base font-black text-slate-900 tracking-tight">
                                ORDER #{order.order_number}
                              </h3>
                              <div className="flex items-center gap-1.5">
                                {getStatusBadge(order.order_status)}
                                <span
                                  className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                                    order.payment_status === "settlement"
                                      ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                                      : "bg-amber-50 text-amber-800 border border-amber-300"
                                  }`}
                                >
                                  {order.payment_status === "settlement" ? "Lunas" : "Belum Lunas"}
                                </span>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
                              <span>{formatOrderTime(order.created_at)}</span>
                              <span>•</span>
                              <span className="text-amber-700 font-bold">
                                {elapsedMinutes} mnt lalu
                              </span>
                              <span>•</span>
                              <span className="uppercase">{order.payment_type || "QRIS"}</span>
                            </div>

                            <div className="text-xs text-slate-700 pt-0.5">
                              Pemesan: <strong>{order.customer_name || "Pelanggan"}</strong>{" "}
                              {order.customer_phone && (
                                <span className="text-slate-500 font-mono">({order.customer_phone})</span>
                              )}
                            </div>

                            {/* Alamat & Titik Maps Terintegrasi (Real Input Google Maps & Detail Tambahan) */}
                            <div className="mt-2.5 rounded-xl border border-amber-200/90 bg-[#fffdf7] p-3 text-xs space-y-2 shadow-2xs">
                              {/* 1. Titik Google Maps Pasti */}
                              <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-amber-100 pb-2">
                                <div className="flex items-center gap-1.5">
                                  <span className="inline-block h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
                                  <span className="font-bold text-slate-800">Titik Pasti Kurir (Google Maps):</span>
                                </div>
                                {order.coordinates ? (
                                  <a
                                    href={`https://www.google.com/maps/dir/?api=1&destination=${order.coordinates.lat},${order.coordinates.lng}`}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="font-bold text-amber-900 bg-amber-100 hover:bg-amber-200 border border-amber-300 px-2.5 py-1 rounded-lg inline-flex items-center gap-1 transition"
                                  >
                                    <span>🧭 Buka Rute Kurir ({order.coordinates.lat.toFixed(5)}, {order.coordinates.lng.toFixed(5)})</span>
                                    <Flaticon name="share" className="text-[10px]" />
                                  </a>
                                ) : (
                                  <span className="text-[11px] text-slate-400">Koordinat tidak tersedia</span>
                                )}
                              </div>

                              {/* 2. Detail Patokan Alamat Real dari Form Checkout */}
                              <div className="space-y-0.5">
                                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                                  Patokan / Alamat Tambahan Pembeli:
                                </span>
                                <p className="font-semibold text-slate-900 bg-white p-2 rounded-lg border border-slate-200/80 leading-relaxed">
                                  {order.delivery_address && order.delivery_address.trim() !== ""
                                    ? order.delivery_address
                                    : "Tidak ada catatan patokan tambahan."}
                                </p>
                              </div>

                              {/* 3. Estimasi jarak pengantaran */}
                              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-slate-600">
                                <span>
                                  Jarak Tempuh: <strong className="text-slate-900">{order.delivery_distance_km ? `~${order.delivery_distance_km} km` : "Radius 8 km"}</strong> dari Toko Dieng
                                </span>
                              </div>
                            </div>
                          </div>
                        </div>

                        {/* Items List */}
                        <div className="py-3 space-y-2">
                          {order.items.map((item, idx) => (
                            <div key={idx} className="rounded-xl bg-slate-50 p-2.5 text-xs">
                              <div className="flex justify-between font-bold text-slate-900">
                                <span>{item.qty}x {item.name}</span>
                                <span>{formatRupiah(item.subtotal)}</span>
                              </div>

                              {item.selected_modifiers && item.selected_modifiers.length > 0 && (
                                <div className="mt-1 flex flex-wrap gap-1">
                                  {item.selected_modifiers.map((mod, mIdx) => (
                                    <span
                                      key={mIdx}
                                      className="rounded bg-amber-100/80 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900"
                                    >
                                      {mod.option_name}
                                    </span>
                                  ))}
                                </div>
                              )}

                              {item.notes && (
                                <p className="mt-1 text-[10px] text-amber-700 italic bg-amber-50 rounded px-1.5 py-0.5">
                                  Catatan: &ldquo;{item.notes}&rdquo;
                                </p>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>

                      {/* Card Footer */}
                      <div className="pt-3 border-t border-slate-100 space-y-2.5">
                        {order.payment_status === "failed" ? (
                          <div className="rounded-xl border border-rose-200 bg-rose-50/80 p-3 space-y-2">
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-bold text-rose-700 flex items-center gap-1.5">
                                <Flaticon name="cross-circle" className="text-sm text-rose-600" />
                                <span>Pesanan Dibatalkan (Void)</span>
                              </span>
                              <span className="text-[10px] font-bold text-slate-500 bg-white border border-rose-200 px-2 py-0.5 rounded">
                                Tetap Tersimpan di Sistem
                              </span>
                            </div>
                            <p className="text-[11px] text-rose-600 leading-snug">
                              Pesanan ini dibatalkan namun riwayat tidak hilang. Anda dapat menghubungi pembeli atau memulihkan statusnya kapan saja.
                            </p>
                            <div className="flex items-center gap-2 pt-1">
                              <button
                                onClick={() => handleRestoreOrder(order.id)}
                                className="flex-1 flex items-center justify-center gap-1.5 rounded-xl bg-slate-900 hover:bg-black text-white py-2 px-3 text-xs font-bold transition shadow-xs"
                              >
                                <span>↺ Pulihkan Pesanan</span>
                              </button>
                              {order.customer_phone && (
                                <a
                                  href={getBuyerChatWhatsAppUrl(order)}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="flex items-center justify-center gap-1 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white p-2 text-xs font-bold transition shadow-xs"
                                  title="Chat WhatsApp Pembeli"
                                >
                                  <Flaticon name="whatsapp" variant="brands" className="text-xs" />
                                  <span>Chat WA</span>
                                </a>
                              )}
                              <button
                                onClick={() => handlePermanentDelete(order.id)}
                                className="flex items-center justify-center gap-1 rounded-xl border border-rose-200 bg-rose-50 p-2 text-xs font-bold text-rose-600 hover:bg-rose-100 transition shadow-2xs"
                                title="Hapus Permanen"
                              >
                                <Flaticon name="trash" className="text-sm" />
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            {/* Selector Kurir Terintegrasi & 3 Status Pengantaran */}
                            {(() => {
                              const activeCourierList = couriers.length > 0 ? couriers : DEFAULT_COURIERS;
                              const currentSelectedCourierId =
                                order.courier_id ||
                                selectedCouriers[order.id] ||
                                activeCourierList[0]?.id ||
                                "k1";
                              const activeCourier =
                                activeCourierList.find((c) => c.id === currentSelectedCourierId) ||
                                activeCourierList[0];

                              return (
                                <div className="rounded-2xl border border-slate-200 bg-slate-50/90 p-3 space-y-2 text-xs">
                                  <div className="flex items-center justify-between">
                                    <span className="font-extrabold text-slate-800 flex items-center gap-1.5 text-xs">
                                      <Flaticon name="motorcycle" variant="sr" className="text-sm text-[#E25C00]" />
                                      <span>Pilih Kurir Pengantar:</span>
                                    </span>
                                    {activeCourier && (
                                      <span className="text-[11px] font-mono font-bold text-slate-600 bg-white border border-slate-200 px-2 py-0.5 rounded-full">
                                        WA: {activeCourier.phone}
                                      </span>
                                    )}
                                  </div>

                                  <select
                                    value={currentSelectedCourierId}
                                    onChange={(e) => {
                                      const newCourierId = e.target.value;
                                      setSelectedCouriers({
                                        ...selectedCouriers,
                                        [order.id]: newCourierId,
                                      });
                                      handleAssignCourier(order.id, newCourierId);
                                    }}
                                    className="w-full text-xs font-semibold bg-white border border-slate-300 rounded-xl p-2 text-slate-800 focus:outline-none focus:ring-1 focus:ring-[#E25C00] shadow-2xs"
                                  >
                                    <option value="">-- Pilih Kurir Pengantar --</option>
                                    {activeCourierList.map((c) => (
                                      <option key={c.id} value={c.id}>
                                        {c.name} ({c.phone})
                                      </option>
                                    ))}
                                  </select>

                                  {activeCourier && (
                                    <div className="flex items-center justify-between text-[11px] pt-0.5 border-t border-slate-200/80">
                                      <span className="text-slate-600 truncate">
                                        Ditugaskan: <strong className="text-slate-900">{activeCourier.name}</strong>
                                      </span>
                                      <a
                                        href={getAssignCourierWhatsAppUrl(order, activeCourier)}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#15803D] hover:bg-[#166534] text-white px-2.5 py-1 text-[11px] font-semibold transition shadow-2xs shrink-0"
                                        title="Kirim tugas & detail pesanan ke WhatsApp Kurir"
                                      >
                                        <Flaticon name="whatsapp" variant="brands" className="text-xs" />
                                        <span>Chat Kurir</span>
                                      </a>
                                    </div>
                                  )}
                                </div>
                              );
                            })()}

                            <div className="flex justify-between items-center text-xs pt-1">
                              <span className="font-medium text-slate-500">Total Tagihan:</span>
                              <span className="font-black text-[#E25C00] text-sm">
                                {formatRupiah(order.total_amount)}
                              </span>
                            </div>

                            {order.payment_status !== "settlement" && (() => {
                              const isCod = order.payment_type === "cod" || order.payment_type === "cash";
                              return (
                                <>
                              <button
                                type="button"
                                onClick={() => handleConfirmCash(order.id, isCod ? "cod" : "qris")}
                                aria-disabled={!isCod && !order.payment_proof_url && !order.payment_proof_uploaded_at}
                                className={`w-full min-h-[40px] flex items-center justify-center gap-1.5 rounded-lg py-2 px-3 text-xs font-semibold transition shadow-2xs ${!isCod && !order.payment_proof_url && !order.payment_proof_uploaded_at ? "bg-slate-200 text-slate-500 cursor-not-allowed" : "bg-[#15803D] hover:bg-[#166534] text-white cursor-pointer active:scale-[0.99]"}`}
                                title={!isCod && !order.payment_proof_url && !order.payment_proof_uploaded_at ? "Menunggu bukti transfer QRIS dari pembeli" : undefined}
                              >
                                  <Flaticon name="check" className="text-xs" />
                                  <span>
                                    {isCod
                                      ? "Sudah Bayar Cash (Tandai Lunas)"
                                      : "Konfirmasi Pembayaran QRIS Lunas"}
                                  </span>
                                </button>
                                {isCod && (
                                  <p className="mt-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] leading-relaxed text-amber-900">
                                    Pastikan kurir sudah bertemu pembeli dan menerima uang tunai sebelum mengonfirmasi pesanan lunas.
                                  </p>
                                )}
                                </>
                              );
                            })()}

                            {/* Single Unified WhatsApp Confirmation to Buyer */}
                            {order.customer_phone && (
                              <a
                                href={getBuyerConfirmationWhatsAppUrl(order)}
                                target="_blank"
                                rel="noreferrer"
                                className="w-full flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white py-2.5 px-3 text-xs font-bold transition shadow-xs"
                                title="Kirim konfirmasi pesanan via WA ke pembeli sesuai metode pembayaran (QRIS / Tunai COD)"
                              >
                                <Flaticon name="whatsapp" variant="brands" className="text-sm" />
                                <span>Konfirmasi Pembeli via WA</span>
                              </a>
                            )}

                            {/* Unified QRIS Receipt Action Slot (Consistent across all QRIS orders) */}
                            {!(order.payment_type === "cod" || order.payment_type === "cash") && (
                              order.payment_proof_url ? (
                                <button
                                  type="button"
                                  onClick={() => setSelectedOrderForProof(order)}
                                  className="w-full min-h-[42px] flex items-center justify-between gap-2 rounded-lg bg-[#ECFDF5] hover:bg-[#D1FAE5] border border-[#15803D]/40 text-[#15803D] py-2 px-3 text-xs font-semibold transition active:scale-[0.99]"
                                  title="Buka Foto Bukti Pembayaran / Struk Transfer Pembeli"
                                >
                                  <div className="flex items-center gap-2 min-w-0">
                                    <Flaticon name="picture" className="text-xs shrink-0" />
                                    <span className="truncate">Lihat Bukti Transfer Pembeli</span>
                                  </div>
                                  <span className="rounded bg-[#15803D] text-white px-2 py-0.5 text-[10px] font-bold shrink-0">
                                    Buka ↗
                                  </span>
                                </button>
                              ) : (
                                <div className="w-full min-h-[42px] flex items-center justify-between gap-2 rounded-lg border border-dashed border-[#E6E1D6] bg-[#FAF8F5] text-[#57534E] py-2 px-3 text-xs font-medium">
                                  <div className="flex items-center gap-2 min-w-0">
                                    <Flaticon name="clock" className="text-xs text-[#D97706] shrink-0" />
                                    <span className="truncate">Menunggu Bukti Transfer Pembeli</span>
                                  </div>
                                  <span className="text-[10px] font-semibold uppercase tracking-wider text-[#57534E] shrink-0">
                                    QRIS
                                  </span>
                                </div>
                              )
                            )}

                            <div className="flex items-center gap-1.5 pt-0.5">
                              <button
                                type="button"
                                onClick={() => handleOpenEditOrder(order)}
                                className="flex-1 min-h-[38px] flex items-center justify-center gap-1 rounded-lg border border-[#E6E1D6] bg-white px-3 py-1.5 text-xs font-semibold text-[#1C1917] hover:bg-[#FAF8F5] transition"
                                title="Edit informasi pesanan"
                              >
                                <Flaticon name="edit" className="text-xs" />
                                <span>Edit Pesanan</span>
                              </button>

                              <button
                                onClick={() => printReceiptViaBrowser(order)}
                                className="flex items-center justify-center gap-1 rounded-xl border border-slate-200 bg-white p-2 text-xs font-bold text-slate-700 hover:bg-slate-50 transition"
                                title="Cetak Struk Thermal Kasir"
                              >
                                <Flaticon name="print" className="text-xs text-slate-600" />
                              </button>

                              <button
                                onClick={() => handleCancelOrder(order.id)}
                                className="flex items-center justify-center rounded-xl border border-rose-200 bg-rose-50 p-2 text-xs font-bold text-rose-600 hover:bg-rose-100 transition"
                                title="Batalkan Pesanan (Void)"
                              >
                                <Flaticon name="cross" className="text-xs" />
                              </button>

                              {prevAction && (
                                <button
                                  type="button"
                                  onClick={() => updateOrderStatus(order.id, prevAction.prev)}
                                  className="flex items-center justify-center gap-1 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 px-2.5 py-2 text-xs font-bold text-amber-900 transition"
                                  title={prevAction.label}
                                >
                                  <Flaticon name="arrow-left" className="text-[11px]" />
                                  <span>Kembali</span>
                                </button>
                              )}

                              {nextAction && (
                                <button
                                  onClick={() => updateOrderStatus(order.id, nextAction.next)}
                                  className={`flex-1 flex items-center justify-center gap-1.5 rounded-xl py-2 px-3 text-xs font-bold transition shadow-xs ${nextAction.color}`}
                                >
                                  <span>{nextAction.label}</span>
                                  <Flaticon name="arrow-right" className="text-xs" />
                                </button>
                              )}
                            </div>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}

      {/* View 3: All Settled Transactions with Expanded Date Filter & Excel/PDF Export */}
        {activeTab === "transactions" && (
          <div className="space-y-4">
            {/* Header & Filter Card */}
            <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-2xs space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-bold text-slate-900">
                      Rekap Penjualan &amp; Riwayat Pesanan
                    </h3>
                    <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-800 border border-amber-200">
                      {getDateFilterLabel()}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    Ditemukan <strong className="text-slate-800">{filteredTransactions.length} pesanan</strong> ({settledOrders.length} lunas) • Total Omzet Lunas:{" "}
                    <strong className="text-emerald-700 font-bold">{formatRupiah(totalOmzet)}</strong>
                  </p>
                </div>

                {/* Export Excel & PDF Buttons */}
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    onClick={handleExportExcel}
                    className="flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-3.5 py-2 text-xs font-bold text-white transition shadow-2xs active:scale-95"
                    title="Unduh laporan penjualan berformat Excel (.csv UTF-8)"
                  >
                    <Flaticon name="download" className="text-xs" />
                    <span>Ekspor Excel</span>
                  </button>

                  <button
                    onClick={handleExportPDF}
                    className="flex items-center justify-center gap-1.5 rounded-xl bg-slate-900 hover:bg-black px-3.5 py-2 text-xs font-bold text-[#E25C00] transition shadow-2xs active:scale-95 border border-slate-800"
                    title="Cetak atau unduh dokumen PDF resmi bertema D OLEH - OLEH"
                  >
                    <Flaticon name="print" className="text-xs" />
                    <span>Ekspor Laporan PDF</span>
                  </button>
                </div>
              </div>

              {/* Status Filter Chips for Transactions */}
              <div className="flex flex-wrap items-center gap-2 pt-1 border-b border-slate-100 pb-3">
                <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                  Status Transaksi:
                </span>
                {[
                  { id: "all", label: "Semua Status", count: orders.length },
                  { id: "settlement", label: "Lunas (Berhasil)", count: orders.filter((o) => o.payment_status === "settlement").length },
                  { id: "failed", label: "Dibatalkan / Void", count: orders.filter((o) => o.payment_status === "failed").length },
                ].map((s) => (
                  <button
                    key={s.id}
                    onClick={() => setTransactionStatusFilter(s.id as any)}
                    className={`rounded-xl px-3 py-1 text-xs font-bold transition flex items-center gap-1.5 ${
                      transactionStatusFilter === s.id
                        ? "bg-slate-900 text-white shadow-2xs"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    <span>{s.label}</span>
                    <span className="rounded-full bg-white/20 px-1.5 py-0.2 text-[10px]">
                      {s.count}
                    </span>
                  </button>
                ))}
              </div>

              {/* Filter Controls: Presets + Date Range Selector */}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                {/* Preset Filters */}
                <div className="flex flex-wrap items-center gap-1.5 bg-slate-100 p-1.5 rounded-xl text-xs">
                  <button
                    onClick={() => setDateFilter("all")}
                    className={`rounded-lg px-2.5 py-1.5 font-bold transition ${
                      dateFilter === "all"
                        ? "bg-white text-slate-900 shadow-2xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    Semua
                  </button>
                  <button
                    onClick={() => setDateFilter("today")}
                    className={`rounded-lg px-2.5 py-1.5 font-bold transition ${
                      dateFilter === "today"
                        ? "bg-white text-slate-900 shadow-2xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    Hari Ini
                  </button>
                  <button
                    onClick={() => setDateFilter("yesterday")}
                    className={`rounded-lg px-2.5 py-1.5 font-bold transition ${
                      dateFilter === "yesterday"
                        ? "bg-white text-slate-900 shadow-2xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    Kemarin
                  </button>
                  <button
                    onClick={() => setDateFilter("this_week")}
                    className={`rounded-lg px-2.5 py-1.5 font-bold transition ${
                      dateFilter === "this_week"
                        ? "bg-white text-slate-900 shadow-2xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    Minggu Ini
                  </button>
                  <button
                    onClick={() => setDateFilter("this_month")}
                    className={`rounded-lg px-2.5 py-1.5 font-bold transition ${
                      dateFilter === "this_month"
                        ? "bg-white text-slate-900 shadow-2xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    Bulan Ini
                  </button>
                  <button
                    onClick={() => setDateFilter("this_year")}
                    className={`rounded-lg px-2.5 py-1.5 font-bold transition ${
                      dateFilter === "this_year"
                        ? "bg-white text-slate-900 shadow-2xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    Tahunan
                  </button>
                  {/* Monthly Dropdown */}
                  <select
                    className="rounded-lg border-none bg-transparent px-2.5 py-1.5 font-bold text-slate-600 outline-none hover:text-slate-900 focus:ring-0 cursor-pointer"
                    onChange={(e) => setDateFilter(e.target.value as any)}
                    value={["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"].includes(dateFilter) ? dateFilter : ""}
                  >
                    <option value="" disabled>Pilih Bulan...</option>
                    {["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"].map((m, i) => (
                      <option key={m} value={["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"][i]}>
                        {m}
                      </option>
                    ))}
                  </select>
                  <button
                    onClick={() => setDateFilter("custom")}
                    className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-bold transition ${
                      dateFilter === "custom"
                        ? "bg-[#E25C00] text-white shadow-2xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    <Flaticon name="calendar" className="text-xs" />
                    <span>Rentang Tanggal</span>
                  </button>
                </div>

                {/* Custom Date Range Picker */}
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1.5 text-xs text-slate-600">
                    <span className="font-semibold text-slate-700">Dari:</span>
                    <input
                      type="date"
                      value={customStartDate}
                      onChange={(e) => {
                        setCustomStartDate(e.target.value);
                        setDateFilter("custom");
                      }}
                      className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-800 focus:border-amber-500 focus:bg-white focus:outline-none focus:ring-1 focus:ring-amber-500"
                    />
                  </div>

                  <div className="flex items-center gap-1.5 text-xs text-slate-600">
                    <span className="font-semibold text-slate-700">Sampai:</span>
                    <input
                      type="date"
                      value={customEndDate}
                      onChange={(e) => {
                        setCustomEndDate(e.target.value);
                        setDateFilter("custom");
                      }}
                      className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-800 focus:border-amber-500 focus:bg-white focus:outline-none focus:ring-1 focus:ring-amber-500"
                    />
                  </div>

                  {dateFilter === "custom" && (
                    <button
                      onClick={() => {
                        const todayStr = new Date().toISOString().split("T")[0];
                        setCustomStartDate(todayStr);
                        setCustomEndDate(todayStr);
                      }}
                      className="text-[11px] font-bold text-amber-700 hover:underline px-1"
                    >
                      Hari Ini
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-2xs">
              {/* Table Info Header */}
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-xs">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-slate-800 uppercase tracking-wider">
                    Data Laporan Transaksi
                  </span>
                </div>
                <span className="text-[11px] font-bold text-amber-900 bg-amber-100 border border-amber-200 px-2.5 py-0.5 rounded-full">
                  Total {filteredTransactions.length} Transaksi
                </span>
              </div>

              {/* Scrollable Container dengan Min-Width */}
              <div className="w-full overflow-x-auto scrollbar-thin scrollbar-thumb-amber-300 scrollbar-track-slate-100 pb-2">
                <table className="w-full text-left text-xs text-slate-600 min-w-[1150px]">
                  <thead className="bg-slate-50 text-[11px] uppercase font-bold text-slate-700 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-3 whitespace-nowrap">No. Order</th>
                      <th className="px-4 py-3 whitespace-nowrap">Waktu</th>
                      <th className="px-4 py-3 min-w-[200px]">Tujuan &amp; Titik Maps</th>
                      <th className="px-4 py-3 whitespace-nowrap">Pemesan &amp; WhatsApp</th>
                      <th className="px-4 py-3 whitespace-nowrap">Status Bayar &amp; Bukti</th>
                      <th className="px-4 py-3 min-w-[180px]">Item Pesanan</th>
                      <th className="px-4 py-3 whitespace-nowrap">Total Nominal</th>
                      <th className="px-4 py-3 whitespace-nowrap">Status Antar</th>
                      <th className="px-4 py-3 text-right whitespace-nowrap">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {paginatedTransactions.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="py-8 text-center text-slate-400">
                          Tidak ada transaksi pada filter ini
                        </td>
                      </tr>
                    ) : (
                      paginatedTransactions.map((order) => (
                        <tr key={order.id} className="hover:bg-slate-50/80 transition">
                          <td className="px-4 py-3 font-mono font-bold text-slate-900 whitespace-nowrap">
                            {order.order_number}
                          </td>
                          <td className="px-4 py-3 text-slate-500 whitespace-nowrap">
                            {formatOrderTime(order.created_at)}
                          </td>
                          <td className="px-4 py-3 max-w-xs">
                            <p className="font-semibold text-slate-900 text-xs">
                              {order.delivery_address || `Pengantaran Dieng (Radius 8 km)`}
                            </p>
                            {order.coordinates ? (
                              <a
                                href={`https://www.google.com/maps/dir/?api=1&destination=${order.coordinates.lat},${order.coordinates.lng}`}
                                target="_blank"
                                rel="noreferrer"
                                className="text-[10px] text-amber-700 hover:underline font-bold inline-flex items-center gap-0.5 mt-0.5"
                              >
                                <span>Buka Maps ({order.coordinates.lat.toFixed(4)}, {order.coordinates.lng.toFixed(4)})</span>
                                <Flaticon name="share" className="text-[9px]" />
                              </a>
                            ) : (
                              <span className="text-[10px] text-slate-400">Titik Kawasan Dieng</span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-slate-800 whitespace-nowrap">
                            <span className="font-semibold block">{order.customer_name || "-"}</span>
                            {order.customer_phone && (
                              <span className="text-[11px] text-slate-500 font-mono">
                                {order.customer_phone}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <div className="space-y-1">
                              <span
                                className={`inline-block rounded px-2 py-0.5 text-[10px] font-bold uppercase ${
                                  order.payment_status === "settlement"
                                    ? "bg-emerald-100 text-emerald-800 border border-emerald-200"
                                    : order.payment_status === "failed"
                                    ? "bg-rose-100 text-rose-800 border border-rose-200"
                                    : "bg-amber-100 text-amber-800 border border-amber-200"
                                }`}
                              >
                                {order.payment_status === "settlement"
                                  ? "Lunas"
                                  : order.payment_status === "failed"
                                  ? "Dibatalkan"
                                  : "Pending"}
                              </span>
                              {!(order.payment_type === "cod" || order.payment_type === "cash") && (
                                order.payment_proof_url ? (
                                  <button
                                    type="button"
                                    onClick={() => setSelectedOrderForProof(order)}
                                    className="flex items-center gap-1 text-[10px] font-bold text-[#15803D] bg-[#ECFDF5] hover:bg-[#D1FAE5] border border-[#15803D]/40 rounded px-1.5 py-0.5 transition cursor-pointer"
                                    title="Lihat foto bukti struk pembayaran pembeli"
                                  >
                                    <Flaticon name="picture" className="text-[10px]" />
                                    <span>Lihat Bukti Transfer ↗</span>
                                  </button>
                                ) : (
                                  <span className="inline-flex items-center gap-1 text-[10px] font-medium text-[#57534E] bg-[#FAF8F5] border border-[#E6E1D6] rounded px-1.5 py-0.5">
                                    Menunggu Bukti
                                  </span>
                                )
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-slate-700 max-w-xs truncate">
                            {order.items.map((i) => `${i.qty}x ${i.name}`).join(", ")}
                          </td>
                          <td className="px-4 py-3 font-black text-amber-600 whitespace-nowrap">
                            {formatRupiah(order.total_amount)}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            {getStatusBadge(order.order_status)}
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            <div className="flex items-center justify-end gap-1.5">
                              {order.payment_proof_url && (
                                <button
                                  type="button"
                                  onClick={() => setSelectedOrderForProof(order)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 px-2 py-1 text-[11px] font-bold text-emerald-800 transition cursor-pointer"
                                  title="Buka Foto Bukti Struk Pembayaran"
                                >
                                  <Flaticon name="picture" className="h-3 w-3 text-emerald-600" />
                                  <span>Bukti</span>
                                </button>
                              )}
                              {order.payment_status === "failed" ? (
                                <button
                                  onClick={() => handleRestoreOrder(order.id)}
                                  className="inline-flex items-center gap-1 rounded-lg bg-slate-900 text-white px-2 py-1 text-[10px] font-bold hover:bg-black transition"
                                  title="Pulihkan pesanan yang dibatalkan"
                                >
                                  <span>Pulihkan</span>
                                </button>
                              ) : null}
                              <button
                                onClick={() => printReceiptViaBrowser(order)}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-100 transition"
                                title="Cetak Struk"
                              >
                                <Flaticon name="print" className="text-xs" />
                                <span>Struk</span>
                              </button>
                              <button
                                onClick={() => handlePermanentDelete(order.id)}
                                className="inline-flex items-center justify-center rounded-lg border border-rose-200 bg-rose-50 p-1.5 text-rose-600 hover:bg-rose-100 transition shadow-2xs"
                                title="Hapus Permanen"
                              >
                                <Flaticon name="trash" className="text-xs" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {/* Pagination Controls */}
              {filteredTransactions.length > itemsPerPage && (
                <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-4 bg-slate-50 border-t border-slate-200">
                  <p className="text-xs font-semibold text-slate-500">
                    Menampilkan <span className="text-slate-900">{(currentPage - 1) * itemsPerPage + 1}</span> hingga <span className="text-slate-900">{Math.min(currentPage * itemsPerPage, filteredTransactions.length)}</span> dari <span className="text-slate-900">{filteredTransactions.length}</span> entri
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
                      disabled={currentPage === 1}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-bold text-slate-700 disabled:opacity-50 disabled:cursor-not-allowed hover:bg-slate-50 transition"
                    >
                      Sebelumnya
                    </button>
                    <div className="flex items-center gap-1">
                      {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
                         const pageNum = currentPage <= 3 ? i + 1 : (currentPage >= totalPages - 2 ? totalPages - 4 + i : currentPage - 2 + i);
                         if (pageNum <= 0) return null;
                         if (pageNum > totalPages) return null;
                         return (
                           <button
                             key={pageNum}
                             onClick={() => setCurrentPage(pageNum)}
                             className={`w-8 h-8 rounded-lg flex items-center justify-center text-xs font-bold transition ${currentPage === pageNum ? 'bg-[#E25C00] text-white shadow-sm' : 'bg-white border border-slate-200 text-slate-600 hover:border-orange-300'}`}
                           >
                             {pageNum}
                           </button>
                         )
                      })}
                    </div>
                    <button
                      onClick={() => setCurrentPage(prev => Math.min(totalPages, prev + 1))}
                      disabled={currentPage === totalPages}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-bold text-slate-700 disabled:opacity-50 disabled:cursor-not-allowed hover:bg-slate-50 transition"
                    >
                      Berikutnya
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* View 4: Stock & Product Management (Kelola Produk & Stok Karika Dieng) */}
        {activeTab === "stock" && (
          <div className="space-y-5">
            {/* Control Panel & Filters */}
            <div className="rounded-3xl border border-[#e9e7df] bg-white p-5 shadow-xs">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2">
                    <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-orange-50 text-[#E25C00] border border-orange-200">
                      <Flaticon name="box-alt" className="text-sm" />
                    </div>
                    <h3 className="text-base font-extrabold text-[#24251f]">
                      Manajemen Produk &amp; Stok Katalog D OLEH - OLEH
                    </h3>
                  </div>
                  <p className="text-xs text-[#727168] mt-1 max-w-2xl">
                    Kelola penuh katalog oleh-oleh Dieng: tambah produk baru, edit nama, foto, deskripsi, harga, atau hapus produk. Perubahan tersinkronisasi langsung ke katalog pembeli.
                  </p>
                </div>

                {/* Stock Stats Pills & Add Product Button */}
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <span className="rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1.5 text-xs font-bold text-emerald-800 flex items-center gap-1.5">
                    <span className="flex h-4 w-4 items-center justify-center rounded-full border border-emerald-300 bg-white text-emerald-700">
                      <Flaticon name="check-circle" className="text-[9px]" />
                    </span>
                    <span>{products.filter((p) => p.is_available !== false && Number(p.stock_qty ?? 0) > 0).length} Tersedia</span>
                  </span>
                  <span className="rounded-full bg-rose-50 border border-rose-200 px-3 py-1.5 text-xs font-bold text-rose-800 flex items-center gap-1.5">
                    <span className="flex h-4 w-4 items-center justify-center rounded-full border border-rose-300 bg-white text-rose-700">
                      <Flaticon name="cross-circle" className="text-[9px]" />
                    </span>
                    <span>{products.filter((p) => p.is_available === false || Number(p.stock_qty ?? 0) <= 0).length} Habis</span>
                  </span>

                  <button
                    onClick={handleOpenAddProduct}
                    className="flex items-center gap-1.5 rounded-xl bg-[#E25C00] hover:bg-[#c84f00] text-white px-3.5 py-1.5 text-xs font-bold transition shadow-xs cursor-pointer"
                  >
                    <Flaticon name="plus" className="text-xs" />
                    <span>+ Tambah Produk Baru</span>
                  </button>
                </div>
              </div>

              {/* Category Filter Chips & Search Form */}
              <div className="mt-4 pt-4 border-t border-[#efeee9] flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                <div className="flex items-center gap-2 overflow-x-auto pb-1 md:pb-0">
                  <span className="text-xs font-bold text-[#85857f] uppercase tracking-wider mr-1 shrink-0">
                    Kategori:
                  </span>
                  {["Semua", "Carica", "Makanan", "Camilan", "Minuman"].map((cat) => (
                    <button
                      key={cat}
                      onClick={() => setProductCategoryFilter(cat)}
                      className={`shrink-0 rounded-xl px-3.5 py-1.5 text-xs font-bold transition ${
                        productCategoryFilter === cat
                          ? "bg-[#292a23] text-white shadow-xs"
                          : "bg-[#faf9f5] border border-[#e4e1d7] text-[#66665e] hover:bg-white"
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>

                {/* Form Searching Produk */}
                <div className="relative w-full md:w-72">
                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400">
                    <Flaticon name="search" className="text-xs" />
                  </span>
                  <input
                    type="text"
                    aria-label="Cari produk di admin"
                    placeholder="Cari nama / deskripsi produk..."
                    value={productSearchQuery}
                    onChange={(e) => setProductSearchQuery(e.target.value)}
                    className="h-10 w-full rounded-xl border border-[#dcd8cc] bg-white pl-9 pr-8 text-xs font-semibold text-[#24251f] placeholder:text-slate-400 outline-none focus:border-[#E25C00] focus:ring-1 focus:ring-[#E25C00]"
                  />
                  {productSearchQuery && (
                    <button
                      type="button"
                      onClick={() => setProductSearchQuery("")}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1"
                      title="Hapus pencarian"
                    >
                      <Flaticon name="cross" className="text-[10px]" />
                    </button>
                  )}
                </div>
              </div>
            </div>

            {isStockLoading ? (
              <div className="py-16 text-center text-xs text-slate-400">
                <Flaticon name="spinner" className="text-2xl animate-spin text-[#E25C00] mx-auto mb-2" />
                <p>Memuat katalog produk D OLEH - OLEH...</p>
              </div>
            ) : (() => {
              const filteredAdminProducts = products.filter((p) => {
                const matchCat =
                  productCategoryFilter === "Semua" || p.group === productCategoryFilter;
                const q = productSearchQuery.trim().toLowerCase();
                const matchSearch =
                  !q ||
                  p.name.toLowerCase().includes(q) ||
                  (p.description && p.description.toLowerCase().includes(q)) ||
                  (p.group && p.group.toLowerCase().includes(q)) ||
                  (p.pack && p.pack.toLowerCase().includes(q));
                return matchCat && matchSearch;
              });

              const totalAdminPages = Math.max(1, Math.ceil(filteredAdminProducts.length / adminProductsPerPage));
              const adminStartIndex = (productCurrentPage - 1) * adminProductsPerPage;
              const paginatedAdminProducts = filteredAdminProducts.slice(
                adminStartIndex,
                adminStartIndex + adminProductsPerPage
              );

              return (
                <div className="space-y-6">
                  {/* Info Filter & Pencarian */}
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-[#727168]">
                    <div className="flex items-center gap-2">
                      <span>
                        Menampilkan{" "}
                        <strong className="text-[#24251f]">
                          {filteredAdminProducts.length === 0
                            ? 0
                            : `${adminStartIndex + 1}–${Math.min(
                                adminStartIndex + adminProductsPerPage,
                                filteredAdminProducts.length
                              )}`}
                        </strong>{" "}
                        dari total{" "}
                        <strong className="text-[#24251f]">{filteredAdminProducts.length}</strong> produk
                      </span>
                      {productSearchQuery && (
                        <span className="rounded-md bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-800 border border-amber-200">
                          Hasil pencarian: &quot;{productSearchQuery}&quot;
                        </span>
                      )}
                    </div>

                    {totalAdminPages > 1 && (
                      <span className="font-semibold text-slate-500">
                        Halaman <strong>{productCurrentPage}</strong> dari <strong>{totalAdminPages}</strong> (Maks. 9 kotak/halaman)
                      </span>
                    )}
                  </div>

                  {/* Empty State */}
                  {paginatedAdminProducts.length === 0 ? (
                    <div className="rounded-3xl border border-dashed border-[#dcd8cc] bg-white p-12 text-center space-y-3">
                      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-orange-50 text-[#E25C00]">
                        <Flaticon name="box-alt" className="text-2xl" />
                      </div>
                      <h4 className="text-sm font-extrabold text-[#24251f]">
                        Tidak ada produk yang cocok
                      </h4>
                      <p className="text-xs text-[#727168] max-w-sm mx-auto">
                        {productSearchQuery
                          ? `Tidak ditemukan produk dengan kata kunci "${productSearchQuery}" pada kategori "${productCategoryFilter}".`
                          : `Belum ada produk pada kategori "${productCategoryFilter}".`}
                      </p>
                      {(productSearchQuery || productCategoryFilter !== "Semua") && (
                        <button
                          type="button"
                          onClick={() => {
                            setProductSearchQuery("");
                            setProductCategoryFilter("Semua");
                          }}
                          className="mt-2 inline-flex items-center gap-1.5 rounded-xl bg-[#292a23] text-white px-4 py-2 text-xs font-bold hover:bg-black transition"
                        >
                          Reset Pencarian &amp; Filter
                        </button>
                      )}
                    </div>
                  ) : (
                    /* Layout 9 Kotak Produk (Grid 3 Kolom x 3 Baris) */
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
                      {paginatedAdminProducts.map((product) => {
                        const isAvailable = product.is_available !== false;
                        const stockQty = Math.max(0, Math.floor(Number(product.stock_qty ?? 0) || 0));
                        const isUpdating = updatingProductId === product.id;
                        const isEditingPrice = editingPriceId === product.id;

                        return (
                          <div
                            key={product.id}
                            className={`rounded-3xl border transition-all overflow-hidden flex flex-col justify-between ${
                              isAvailable
                                ? "bg-white border-[#e9e7df] shadow-xs hover:shadow-md"
                                : "bg-[#faf9f6] border-rose-200 opacity-85"
                            }`}
                          >
                            <div>
                              {/* Image Thumbnail & Status Badge (Rasio proporsional rapi) */}
                              <div className="relative aspect-[16/10] w-full overflow-hidden bg-[#eeece4]">
                                <img
                                  src={product.image}
                                  alt={product.name}
                                  className="h-full w-full object-contain transition duration-300 hover:scale-105"
                                />
                                <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5">
                                  <span className="rounded-full bg-[#292a23]/90 px-2.5 py-0.5 text-[10px] font-bold text-white shadow-xs">
                                    {product.group}
                                  </span>
                                  <span className="rounded-full bg-white/95 px-2.5 py-0.5 text-[10px] font-semibold text-slate-800 shadow-xs">
                                    {product.pack}
                                  </span>
                                </div>

                                <span
                                  className={`absolute top-2.5 right-2.5 rounded-full px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider shadow-xs ${
                                    isAvailable
                                      ? "bg-emerald-600 text-white"
                                      : "bg-rose-600 text-white"
                                  }`}
                                >
                                  {isAvailable ? "Tersedia" : "Stok Habis"}
                                </span>
                              </div>

                              {/* Content */}
                              <div className="p-4 sm:p-5">
                                <h4 className="text-base font-extrabold text-[#24251f] line-clamp-1">
                                  {product.name}
                                </h4>
                                <p className="mt-1 text-xs text-[#74736b] line-clamp-2 leading-relaxed">
                                  {product.description}
                                </p>

                                {/* Price & Edit Block */}
                                <div className="mt-4 pt-3 border-t border-[#efeee9] flex items-center justify-between">
                                  <div>
                                    <span className="text-[10px] font-bold uppercase tracking-wider text-[#E25C00]">
                                      Harga Jual (Paket)
                                    </span>
                                    {isEditingPrice ? (
                                      <div className="mt-1 flex items-center gap-1.5">
                                        <input
                                          type="number"
                                          value={editPriceVal}
                                          onChange={(e) => setEditPriceVal(Number(e.target.value))}
                                          className="w-28 rounded-lg border border-[#E25C00] px-2 py-1 text-xs font-bold text-[#24251f] outline-none"
                                          autoFocus
                                        />
                                        <button
                                          type="button"
                                          onClick={() => handleSavePrice(product.id)}
                                          className="rounded-lg bg-emerald-600 px-2 py-1 text-[11px] font-bold text-white hover:bg-emerald-700"
                                        >
                                          Simpan
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setEditingPriceId(null)}
                                          className="rounded-lg bg-slate-200 px-2 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-300"
                                        >
                                          Batal
                                        </button>
                                      </div>
                                    ) : (
                                      <div className="flex items-center gap-2 mt-0.5">
                                        <span className="text-lg font-black text-[#24251f]">
                                          {formatRupiah(product.price)}
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setEditingPriceId(product.id);
                                            setEditPriceVal(product.price);
                                          }}
                                          className="text-[10px] font-bold text-[#E25C00] hover:underline"
                                        >
                                          [Ubah]
                                        </button>
                                      </div>
                                    )}
                                  </div>

                                  <span className="text-[11px] font-semibold text-slate-400">
                                    {product.pack}
                                  </span>
                                </div>
                              </div>
                            </div>

                            {/* Card Action Footer */}
                            <div className="p-4 sm:p-5 pt-0 space-y-2">
                              <p className={`text-left text-xs font-semibold tabular-nums ${stockQty === 0 || !isAvailable ? "text-rose-700" : "text-emerald-800"}`}>
                                Stok: {stockQty} {product.pack}
                              </p>
                              <div className="grid grid-cols-2 gap-2">
                                <button
                                  type="button"
                                  onClick={() => handleOpenEditProduct(product)}
                                  className="flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 py-2 px-3 text-xs font-bold text-slate-800 transition shadow-2xs"
                                  title="Edit Foto, Nama, Deskripsi, Kemasan & Harga"
                                >
                                  <Flaticon name="edit" className="text-xs text-[#E25C00]" />
                                  <span>Edit Produk</span>
                                </button>

                                <button
                                  type="button"
                                  onClick={() => handleDeleteProduct(product.id, product.name)}
                                  className="flex items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 py-2 px-3 text-xs font-bold text-rose-700 transition"
                                  title="Hapus produk ini dari katalog"
                                >
                                  <Flaticon name="trash" className="text-xs" />
                                  <span>Hapus</span>
                                </button>
                              </div>

                              <button
                                type="button"
                                disabled={isUpdating}
                                onClick={() => handleToggleStock(product.id, isAvailable)}
                                className={`w-full flex items-center justify-center gap-2 rounded-xl py-2 px-4 text-xs font-bold transition shadow-xs disabled:opacity-50 ${
                                  isAvailable
                                    ? "bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100"
                                    : "bg-emerald-600 text-white hover:bg-emerald-700 shadow-emerald-500/20"
                                }`}
                              >
                                {isUpdating ? (
                                  <>
                                    <Flaticon name="spinner" className="text-xs animate-spin" />
                                    <span>Menyimpan ke Katalog...</span>
                                  </>
                                ) : isAvailable ? (
                                  <>
                                    <Flaticon name="cross-circle" className="text-xs" />
                                    <span>Tandai Habis (Sold Out)</span>
                                  </>
                                ) : (
                                  <>
                                    <Flaticon name="check-circle" className="text-xs" />
                                    <span>Aktifkan Kembali ke Katalog</span>
                                  </>
                                )}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Pagination Controls untuk Kelola Produk Admin (Maksimal 9 Kotak) */}
                  {totalAdminPages > 1 && (
                    <div className="mt-8 flex flex-col sm:flex-row items-center justify-between gap-4 border-t border-[#e9e7df] pt-6">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setProductCurrentPage((prev) => Math.max(1, prev - 1))}
                          disabled={productCurrentPage === 1}
                          className="flex items-center gap-1.5 rounded-xl border border-[#d9d6cb] bg-white px-3 sm:px-4 py-2 text-xs font-bold text-[#24251f] hover:bg-[#faf9f5] disabled:opacity-40 disabled:cursor-not-allowed transition shadow-2xs"
                          title="Halaman Sebelumnya"
                        >
                          <Flaticon name="arrow-small-left" variant="rr" className="text-xs" />
                          <span>Sebelumnya</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setProductCurrentPage((prev) => Math.min(totalAdminPages, prev + 1))}
                          disabled={productCurrentPage === totalAdminPages}
                          className="flex items-center gap-1.5 rounded-xl border border-[#d9d6cb] bg-white px-3 sm:px-4 py-2 text-xs font-bold text-[#24251f] hover:bg-[#faf9f5] disabled:opacity-40 disabled:cursor-not-allowed transition shadow-2xs"
                          title="Halaman Berikutnya"
                        >
                          <span>Berikutnya</span>
                          <Flaticon name="arrow-small-right" variant="rr" className="text-xs" />
                        </button>
                      </div>

                      {/* Numbered Page Buttons */}
                      <div className="flex items-center gap-1 overflow-x-auto max-w-full pb-1 sm:pb-0">
                        {Array.from({ length: totalAdminPages }, (_, idx) => idx + 1).map((pageNum) => (
                          <button
                            key={pageNum}
                            type="button"
                            onClick={() => setProductCurrentPage(pageNum)}
                            className={`h-8 sm:h-9 min-w-8 sm:min-w-9 px-2.5 sm:px-3 rounded-xl text-xs font-bold transition flex items-center justify-center ${
                              productCurrentPage === pageNum
                                ? "bg-[#E25C00] text-white shadow-xs"
                                : "bg-[#faf9f5] text-[#24251f] border border-[#e4e1d7] hover:bg-[#f0eee6]"
                            }`}
                          >
                            {pageNum}
                          </button>
                        ))}
                      </div>

                      <div className="text-xs text-[#77766f]">
                        Halaman <strong className="text-[#24251f]">{productCurrentPage}</strong> dari{" "}
                        <strong className="text-[#24251f]">{totalAdminPages}</strong>
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        )}

        {/* TAB PENGATURAN ADMIN & PEMBAYARAN */}
        {activeTab === "settings" && (
          <div className="space-y-6">
            {/* Header Settings */}
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-white p-5 sm:p-6 rounded-3xl border border-slate-200 shadow-2xs">
              <div className="flex items-center gap-3">
                <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#E25C00]/10 text-[#E25C00] border border-[#E25C00]/20 shadow-xs">
                      <Flaticon name="shop" className="text-xl" />
                </span>
                <div>
                  <h2 className="text-base sm:text-lg font-black tracking-tight text-slate-900">
                    Pengaturan Admin &amp; Pembayaran Toko
                  </h2>
                  <p className="text-xs text-slate-500">
                    Kelola kontak WhatsApp layanan pelanggan dan unggah QR Code pembayaran QRIS resmi D OLEH - OLEH
                  </p>
                </div>
              </div>

              {settingsFeedback && (
                <div
                  role="status"
                  aria-live="polite"
                  className={`text-xs px-4 py-2 rounded-2xl sm:rounded-full font-bold flex items-center gap-2 ${
                    settingsFeedback.type === "success"
                      ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                      : "bg-rose-50 text-rose-800 border border-rose-200"
                  }`}
                >
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-current/20 bg-white/70">
                    <Flaticon
                      name={settingsFeedback.type === "success" ? "check-circle" : "cross-circle"}
                      className="text-[10px]"
                    />
                  </span>
                  <span>{settingsFeedback.text}</span>
                </div>
              )}
            </div>

            <form onSubmit={handleSaveSettings} className="space-y-6">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Panel 1: Kontak WhatsApp Admin */}
                <div className="bg-white rounded-3xl border border-slate-200 p-5 sm:p-6 shadow-2xs space-y-4">
                  <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
                    <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
                      <Flaticon name="whatsapp" variant="brands" className="text-base" />
                    </span>
                    <div>
                      <h3 className="text-sm font-black text-slate-900">
                        Nomor WhatsApp Admin
                      </h3>
                      <p className="text-[11px] text-slate-400">
                        Digunakan untuk tombol &quot;CHAT ADMIN&quot; dan konfirmasi pesanan
                      </p>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <label className="font-bold text-slate-800 uppercase tracking-wider text-[10px] block">
                      Nomor HP / WhatsApp Toko <span className="text-rose-500">*</span>
                    </label>
                    <div className="relative">
                      <input
                        type="text"
                        required
                        placeholder="Contoh: 08123456789 atau 628123456789"
                        value={settingsForm.admin_whatsapp}
                        onChange={(e) =>
                          setSettingsForm({ ...settingsForm, admin_whatsapp: e.target.value })
                        }
                        className="w-full rounded-2xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs font-mono font-semibold text-slate-800 focus:bg-white focus:border-amber-500 focus:outline-none"
                      />
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Format otomatis dikonversi ke format internasional (misal 0812... menjadi 62812...).
                    </p>
                  </div>

                  <div className="rounded-2xl border border-emerald-100 bg-emerald-50/50 p-4 space-y-2">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-800">
                      Tes Tautan WhatsApp Aktif:
                    </span>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-xs text-emerald-950 font-bold">
                        {settingsForm.admin_whatsapp
                          ? `wa.me/${settingsForm.admin_whatsapp.replace(/\D/g, "").replace(/^0/, "62")}`
                          : "Belum disetel"}
                      </span>
                      {settingsForm.admin_whatsapp && (
                        <a
                          href={`https://wa.me/${settingsForm.admin_whatsapp.replace(/\D/g, "").replace(/^0/, "62")}?text=${encodeURIComponent("Halo Admin D OLEH - OLEH Dieng, saya ingin bertanya.")}`}
                          target="_blank"
                          rel="noreferrer"
                          className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-3 py-1.5 rounded-xl text-xs inline-flex items-center gap-1.5 transition shadow-xs"
                        >
                          <Flaticon name="whatsapp" variant="brands" className="text-xs" />
                          <span>Buka Chat WA</span>
                        </a>
                      )}
                    </div>
                  </div>
                </div>

                {/* Panel 2: Unggah & Kelola QR Code QRIS */}
                <div className="bg-white rounded-3xl border border-slate-200 p-5 sm:p-6 shadow-2xs space-y-4">
                  <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
                    <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
                      <Flaticon name="qrcode" className="text-sm" />
                    </span>
                    <div>
                      <h3 className="text-sm font-black text-slate-900">
                        QR Code Pembayaran Toko (QRIS)
                      </h3>
                      <p className="text-[11px] text-slate-400">
                        Ditampilkan langsung saat pembeli memilih pembayaran QRIS
                      </p>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <label className="font-bold text-slate-800 uppercase tracking-wider text-[10px] block">
                      Nama Merchant QRIS
                    </label>
                    <input
                      type="text"
                      placeholder="Contoh: D OLEH - OLEH DIENG"
                      value={settingsForm.qris_merchant_name}
                      onChange={(e) =>
                        setSettingsForm({ ...settingsForm, qris_merchant_name: e.target.value })
                      }
                      className="w-full rounded-2xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs font-semibold text-slate-800 focus:bg-white focus:border-amber-500 focus:outline-none"
                    />
                  </div>

                  {/* Area Upload File dari Perangkat */}
                  <div className="space-y-2">
                    <label className="font-bold text-slate-800 uppercase tracking-wider text-[10px] block">
                      Pilih Gambar QR Code dari Perangkat (Desktop / Galeri HP)
                    </label>
                    
                    <div className="flex flex-col sm:flex-row items-center gap-4 p-4 rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50/60 hover:bg-slate-50 transition">
                      {/* Preview Box */}
                      <div className="h-28 w-28 shrink-0 rounded-2xl overflow-hidden border border-slate-200 bg-white p-1 flex items-center justify-center shadow-xs">
                        <img
                          src={qrisFilePreview || settingsForm.qris_image_url || "/images/qris-karika.jpg"}
                          alt="QRIS Preview"
                          className="h-full w-full object-contain"
                        />
                      </div>

                      <div className="space-y-2 text-center sm:text-left flex-1 min-w-0">
                        <input
                          type="file"
                          id="qris-file-input"
                          accept="image/jpeg,image/png,image/webp"
                          onChange={handleQrisFileChange}
                          className="hidden"
                        />
                        <div className="flex flex-wrap gap-2 justify-center sm:justify-start">
                          <label
                            htmlFor="qris-file-input"
                            className="cursor-pointer bg-[#E25C00] hover:bg-[#c84f00] text-white font-bold px-3.5 py-2 rounded-xl text-xs inline-flex items-center gap-1.5 transition shadow-xs"
                          >
                            <Flaticon name="upload" className="text-xs" />
                            <span>Pilih Gambar QR</span>
                          </label>

                          {selectedQrisFile && (
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedQrisFile(null);
                                setQrisFilePreview(settingsForm.qris_image_url || "");
                              }}
                              className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-3 py-2 rounded-xl text-xs transition"
                            >
                              Batal Pilihan
                            </button>
                          )}
                        </div>
                        <p className="text-[10px] text-slate-500">
                          Format didukung: JPG, PNG, WebP (Maksimal 5MB).
                        </p>
                      <p className="text-[10px] text-slate-500">
                        Background diproses di browser. Model sekitar 115 MB diunduh saat pertama kali; foto tidak dikirim ke layanan eksternal.
                      </p>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Action Save Bar */}
              <div className="bg-white rounded-3xl border border-slate-200 p-5 sm:p-6 shadow-2xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <div className="text-xs text-slate-500">
                  <span className="font-bold text-slate-800">Catatan:</span> Perubahan nomor WhatsApp dan QRIS akan langsung aktif di landing page pembeli.
                </div>

                <button
                  type="submit"
                  disabled={isSavingSettings}
                  className="bg-[#E25C00] hover:bg-[#c84f00] disabled:opacity-50 text-white font-extrabold px-6 py-3 rounded-2xl text-xs inline-flex items-center justify-center gap-2 transition shadow-md shadow-orange-600/20"
                >
                  {isSavingSettings ? (
                    <>
                      <Flaticon name="spinner" className="text-xs animate-spin" />
                      <span>Menyimpan Pengaturan...</span>
                    </>
                  ) : (
                    <>
                      <Flaticon name="check-circle" className="text-xs" />
                      <span>Simpan Perubahan Pengaturan</span>
                    </>
                  )}
                </button>
              </div>
            </form>

            {/* SECTION MANAJEMEN TIM KURIR PENGANTARAN (CRUD KURIR) */}
            <div className="bg-white rounded-3xl border border-slate-200 p-5 sm:p-6 shadow-2xs space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-slate-100">
                <div className="flex items-center gap-3">
                  <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-sky-500/10 text-sky-600 border border-sky-500/20 shadow-xs text-xl">
                    🛵
                  </span>
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-base sm:text-lg font-black text-slate-900">
                        Manajemen Tim Kurir Pengantaran Dieng
                      </h3>
                      <span className="bg-sky-100 text-sky-800 text-[10px] font-extrabold px-2.5 py-0.5 rounded-full border border-sky-200">
                        {couriers.length} Kurir Terdaftar
                      </span>
                    </div>
                    <p className="text-xs text-slate-500">
                      Kelola daftar kurir, nomor WhatsApp, dan armada yang terintegrasi langsung dengan pilihan penugasan pada kartu Pesanan Aktif (KDS).
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleOpenAddCourier}
                  className="bg-sky-600 hover:bg-sky-700 text-white font-extrabold px-4 py-2.5 rounded-2xl text-xs inline-flex items-center justify-center gap-2 transition shadow-xs self-start sm:self-auto shrink-0"
                >
                  <Flaticon name="plus" className="text-xs" />
                  <span>+ Tambah Kurir Baru</span>
                </button>
              </div>

              {/* Grid Card Kurir */}
              {couriers.length === 0 ? (
                <div className="text-center py-10 border border-dashed border-slate-200 rounded-2xl bg-slate-50/50">
                  <p className="text-slate-500 text-xs font-semibold">Belum ada data kurir.</p>
                  <button
                    type="button"
                    onClick={handleOpenAddCourier}
                    className="mt-3 text-sky-600 font-bold text-xs hover:underline"
                  >
                    + Klik di sini untuk menambahkan kurir pertama
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {couriers.map((c, index) => {
                    const cleanPhone = c.phone.replace(/\D/g, "").replace(/^0/, "62");
                    return (
                      <div
                        key={c.id || `courier-${index}`}
                        className="rounded-2xl border border-slate-200 bg-slate-50/40 p-4 hover:border-sky-300 hover:bg-sky-50/20 transition-all flex flex-col justify-between space-y-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white border border-slate-200 text-base shadow-2xs">
                              🛵
                            </span>
                            <div className="min-w-0">
                              <h4 className="text-xs font-black text-slate-900 truncate">
                                {c.name}
                              </h4>
                              <p className="text-[11px] font-mono text-slate-600 flex items-center gap-1 font-semibold">
                                <Flaticon name="whatsapp" variant="brands" className="text-emerald-600 text-xs" />
                                <span>{c.phone}</span>
                              </p>
                            </div>
                          </div>
                          <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full shrink-0">
                            Aktif
                          </span>
                        </div>

                        {/* Aksi Kurir: Chat WA, Edit, Hapus */}
                        <div className="flex items-center gap-2 pt-1 border-t border-slate-200/70">
                          {cleanPhone && (
                            <a
                              href={`https://wa.me/${cleanPhone}?text=${encodeURIComponent(
                                `Halo Mas ${c.name}, koordinasi pengantaran pesanan D OLEH - OLEH Dieng.`
                              )}`}
                              target="_blank"
                              rel="noreferrer"
                              className="flex-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 font-bold py-1.5 px-2 rounded-xl text-[11px] inline-flex items-center justify-center gap-1 transition"
                              title="Chat WhatsApp Kurir"
                            >
                              <Flaticon name="whatsapp" variant="brands" className="text-xs text-emerald-600" />
                              <span>Chat WA</span>
                            </a>
                          )}

                          <button
                            type="button"
                            onClick={() => handleOpenEditCourier(c)}
                            className="bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 font-bold py-1.5 px-2.5 rounded-xl text-[11px] inline-flex items-center justify-center gap-1 transition"
                            title="Edit Data Kurir"
                          >
                            <Flaticon name="pencil" className="text-[10px]" />
                            <span>Edit</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleDeleteCourier(c.id, c.name)}
                            className="bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold py-1.5 px-2 rounded-xl text-[11px] inline-flex items-center justify-center transition"
                            title="Hapus Kurir"
                          >
                            <Flaticon name="trash" className="text-[10px]" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* POP UP MODAL INFORMASI SEPUTAR PESANAN LENGKAP */}
        {selectedOrderDetail && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs overflow-y-auto"
            onClick={() => setSelectedOrderDetail(null)}
          >
            <div
              className="relative w-full max-w-2xl bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden my-8 max-h-[90vh] flex flex-col"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Modal Header */}
              <div className="flex items-center justify-between border-b border-slate-100 bg-gradient-to-r from-amber-50/70 via-white to-amber-50/40 p-4 sm:p-6">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="text-lg sm:text-xl font-black text-slate-900 tracking-tight">
                      ORDER #{selectedOrderDetail.order_number}
                    </span>
                    <span
                      className={`rounded-md px-2 py-0.5 text-xs font-bold ${
                        selectedOrderDetail.payment_status === "settlement"
                          ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                          : "bg-amber-50 text-amber-800 border border-amber-300"
                      }`}
                    >
                      {selectedOrderDetail.payment_status === "settlement" ? "Lunas" : "Belum Lunas"}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500">
                    Dibuat pada {formatOrderTime(selectedOrderDetail.created_at)} • Metode:{" "}
                    {selectedOrderDetail.payment_type
                      ? selectedOrderDetail.payment_type.toUpperCase()
                      : "QRIS"}
                  </p>
                </div>
                <button
                  onClick={() => setSelectedOrderDetail(null)}
                  className="rounded-full border border-slate-200 bg-white p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-50 transition"
                  title="Tutup Popup"
                >
                  <Flaticon name="cross" className="text-xs" />
                </button>
              </div>

              {/* Modal Scrollable Body */}
              <div className="p-4 sm:p-6 overflow-y-auto space-y-4 text-xs">
                {/* Identitas Pembeli & WhatsApp */}
                <div className="rounded-2xl border border-slate-200 bg-slate-50/80 p-4 space-y-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Data Pelanggan &amp; WhatsApp:
                  </span>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-black text-slate-900">
                        {selectedOrderDetail.customer_name || "Pelanggan"}
                      </p>
                      <p className="font-mono text-slate-600 mt-0.5">
                        No. WA: {selectedOrderDetail.customer_phone || "-"}
                      </p>
                    </div>
                    {selectedOrderDetail.customer_phone && (
                      <div className="flex items-center gap-2">
                        <a
                          href={getBuyerChatWhatsAppUrl(selectedOrderDetail)}
                          target="_blank"
                          rel="noreferrer"
                          className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-3 py-1.5 rounded-xl inline-flex items-center gap-1.5 transition shadow-xs"
                        >
                          <Flaticon name="whatsapp" variant="brands" className="text-xs" />
                          <span>Chat WhatsApp</span>
                        </a>
                      </div>
                    )}
                  </div>
                </div>

                {/* Alamat & Titik Google Maps Lengkap */}
                <div className="rounded-2xl border border-amber-200 bg-[#fffdf5] p-4 space-y-3">
                  <div className="flex items-center justify-between border-b border-amber-100 pb-2">
                    <div className="flex items-center gap-1.5 font-bold text-amber-900">
                      <Flaticon name="marker" variant="sr" className="text-sm text-amber-600" />
                      <span>Lokasi &amp; Patokan Pengantaran Real:</span>
                    </div>
                    {selectedOrderDetail.delivery_distance_km ? (
                      <span className="bg-white border border-amber-200 px-2.5 py-0.5 rounded-full font-bold text-amber-800 text-[10px]">
                        ~{selectedOrderDetail.delivery_distance_km} km dari Titik 0 Dieng
                      </span>
                    ) : null}
                  </div>

                  <div className="bg-white rounded-xl border border-amber-100 p-3 space-y-1.5">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      Catatan Alamat / Homestay / Patokan:
                    </span>
                    <p className="text-slate-900 font-semibold leading-relaxed text-xs">
                      {selectedOrderDetail.delivery_address ||
                        "Tidak ada catatan patokan tambahan."}
                    </p>
                  </div>

                  {selectedOrderDetail.coordinates && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <span className="font-mono text-[11px] text-slate-600">
                        GPS: {selectedOrderDetail.coordinates.lat.toFixed(6)},{" "}
                        {selectedOrderDetail.coordinates.lng.toFixed(6)}
                      </span>
                      <a
                        href={`https://www.google.com/maps/dir/?api=1&destination=${selectedOrderDetail.coordinates.lat},${selectedOrderDetail.coordinates.lng}`}
                        target="_blank"
                        rel="noreferrer"
                        className="bg-[#292a23] hover:bg-black text-[#E25C00] font-bold px-3 py-1.5 rounded-xl inline-flex items-center gap-1.5 transition shadow-xs"
                      >
                        <span>🧭 Buka Rute Google Maps</span>
                        <Flaticon name="share" className="text-[10px]" />
                      </a>
                    </div>
                  )}
                </div>

                {/* Rincian Produk Belanja */}
                <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Rincian Barang Oleh-Oleh:
                  </span>
                  <div className="space-y-2 border-t border-slate-100 pt-2">
                    {selectedOrderDetail.items.map((item, idx) => (
                      <div
                        key={idx}
                        className="flex justify-between items-center py-1.5 border-b border-slate-50 last:border-0"
                      >
                        <div>
                          <p className="font-bold text-slate-900 text-xs">
                            {item.qty}x {item.name}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            @ {formatRupiah(item.price)}
                          </p>
                          {item.notes && (
                            <p className="text-[10px] text-amber-700 italic bg-amber-50 rounded px-1.5 py-0.5 mt-0.5 inline-block">
                              Catatan: {item.notes}
                            </p>
                          )}
                        </div>
                        <span className="font-black text-slate-900 text-xs shrink-0">
                          {formatRupiah(item.subtotal)}
                        </span>
                      </div>
                    ))}
                  </div>

                  <div className="flex justify-between items-center pt-2 border-t border-slate-200 text-sm">
                    <span className="font-bold text-slate-700">Total Pembayaran:</span>
                    <span className="font-black text-amber-600 text-base">
                      {formatRupiah(selectedOrderDetail.total_amount)}
                    </span>
                  </div>
                </div>

              </div>

              {/* Modal Action Footer */}
              <div className="border-t border-slate-100 bg-slate-50 p-4 sm:p-6 flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex items-center gap-2">
                  {selectedOrderDetail.customer_phone && (
                    <a
                      href={getBuyerConfirmationWhatsAppUrl(selectedOrderDetail)}
                      target="_blank"
                      rel="noreferrer"
                      className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-3.5 py-2 rounded-xl text-xs inline-flex items-center gap-1.5 transition shadow-xs"
                      title="Kirim Konfirmasi Pesanan Resmi ke WhatsApp Pembeli"
                    >
                      <Flaticon name="whatsapp" variant="brands" className="text-xs" />
                      <span>Konfirmasi Pembeli via WA</span>
                    </a>
                  )}

                  <button
                    onClick={() => printReceiptViaBrowser(selectedOrderDetail)}
                    className="bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 font-bold px-3 py-2 rounded-xl text-xs inline-flex items-center gap-1.5 transition shadow-2xs"
                    title="Cetak Struk Thermal"
                  >
                    <Flaticon name="print" className="text-xs" />
                    <span>Cetak Struk</span>
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  {selectedOrderDetail.payment_status !== "failed" &&
                    selectedOrderDetail.delivery_status !== "delivered" && (
                      <button
                        onClick={() => handleOpenEditOrder(selectedOrderDetail)}
                        className="bg-amber-50 border border-amber-200 text-amber-800 hover:bg-amber-100 font-bold px-3 py-2 rounded-xl text-xs inline-flex items-center gap-1.5 transition shadow-2xs"
                        title="Edit Data Pemesan & Item Pesanan"
                      >
                        <Flaticon name="edit" className="text-xs" />
                        <span>Edit Pesanan</span>
                      </button>
                    )}

                  {selectedOrderDetail.payment_status !== "settlement" &&
                    selectedOrderDetail.payment_status !== "failed" && (
                    <button
                      onClick={async () => {
                        const payType =
                          selectedOrderDetail.payment_type === "cod" || selectedOrderDetail.payment_type === "cash"
                            ? "cod"
                            : "qris";
                        const ok = await handleConfirmCash(selectedOrderDetail.id, payType);
                        if (ok) {
                          setSelectedOrderDetail({
                            ...selectedOrderDetail,
                            payment_status: "settlement",
                          });
                        }
                      }}
                      className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-3.5 py-2 rounded-xl text-xs inline-flex items-center gap-1.5 transition shadow-xs"
                    >
                      <Flaticon name="check" className="text-xs" />
                      <span>ACC Pembayaran Lunas</span>
                    </button>
                  )}

                  <button
                    onClick={() => handlePermanentDelete(selectedOrderDetail.id)}
                    className="bg-rose-50 border border-rose-200 text-rose-600 hover:bg-rose-100 font-bold px-3 py-2 rounded-xl text-xs inline-flex items-center gap-1.5 transition shadow-2xs"
                    title="Hapus Pesanan Selamanya"
                  >
                    <Flaticon name="trash" className="text-xs" />
                    <span>Hapus Permanen</span>
                  </button>

                  <button
                    onClick={() => setSelectedOrderDetail(null)}
                    className="bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold px-4 py-2 rounded-xl text-xs transition"
                  >
                    Tutup
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* POP UP MODAL EDIT PESANAN ADMIN */}
        {editingOrder && (
          <div
            className="fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs overflow-y-auto"
            onClick={() => !isSavingOrderEdit && setEditingOrder(null)}
          >
            <div
              className="relative w-full max-w-lg rounded-3xl bg-white shadow-2xl border border-slate-200 overflow-hidden my-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-slate-100 p-4 sm:p-5 bg-slate-50">
                <div>
                  <h3 className="text-sm font-black text-slate-900">
                    Edit Pesanan #{editingOrder.order_number}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Stok produk akan otomatis disesuaikan saat perubahan disimpan.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => !isSavingOrderEdit && setEditingOrder(null)}
                  className="rounded-full p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200 transition"
                >
                  <Flaticon name="cross" className="text-xs" />
                </button>
              </div>

              <form onSubmit={handleSubmitOrderEdit} className="p-4 sm:p-5 space-y-3.5 max-h-[75vh] overflow-y-auto text-xs">
                {editOrderError && (
                  <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-rose-700 font-semibold">
                    {editOrderError}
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
                      value={editOrderForm.customer_name}
                      onChange={(e) => setEditOrderForm({ ...editOrderForm, customer_name: e.target.value })}
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 font-semibold text-slate-800 focus:border-[#E25C00] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">No. WhatsApp</label>
                    <input
                      type="text"
                      required
                      value={editOrderForm.customer_phone}
                      onChange={(e) => setEditOrderForm({ ...editOrderForm, customer_phone: e.target.value })}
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
                    value={editOrderForm.delivery_address}
                    onChange={(e) => setEditOrderForm({ ...editOrderForm, delivery_address: e.target.value })}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 font-semibold text-slate-800 focus:border-[#E25C00] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1.5">Daftar Item Pesanan</label>
                  <div className="space-y-2">
                    {editOrderForm.items.map((item, idx) => (
                      <div key={item.productId} className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
                        <div className="min-w-0">
                          <p className="font-bold text-slate-800 truncate">{item.name}</p>
                          <p className="text-[11px] text-slate-500">{formatRupiah(item.price)} / paket</p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              setEditOrderForm((prev) => ({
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
                              setEditOrderForm((prev) => ({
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

                  {products.length > 0 && (
                    <div className="mt-2.5 flex items-center gap-2">
                      <select
                        defaultValue=""
                        onChange={(e) => {
                          const pid = e.target.value;
                          if (!pid) return;
                          const prod = products.find((p) => p.id === pid);
                          if (!prod) return;
                          setEditOrderForm((prev) => {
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
                              items: [
                                ...prev.items,
                                { productId: prod.id, name: prod.name, price: prod.price, qty: 1 },
                              ],
                            };
                          });
                          e.target.value = "";
                        }}
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700"
                      >
                        <option value="">+ Tambah Produk Lain ke Pesanan...</option>
                        {products
                          .filter((p) => p.is_available !== false && Number(p.stock_qty ?? 0) > 0)
                          .map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} ({formatRupiah(p.price)} · Stok: {p.stock_qty ?? 0})
                            </option>
                          ))}
                      </select>
                    </div>
                  )}
                </div>

                <div className="pt-2 border-t border-slate-100 flex items-center justify-between">
                  <span className="font-bold text-slate-700">
                    Estimasi Total:{" "}
                    <strong className="text-[#E25C00]">
                      {formatRupiah(editOrderForm.items.reduce((s, i) => s + i.price * i.qty, 0))}
                    </strong>
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={isSavingOrderEdit}
                      onClick={() => setEditingOrder(null)}
                      className="rounded-xl bg-slate-200 px-4 py-2 font-bold text-slate-700 hover:bg-slate-300"
                    >
                      Batal
                    </button>
                    <button
                      type="submit"
                      disabled={isSavingOrderEdit}
                      className="rounded-xl bg-[#E25C00] px-4 py-2 font-bold text-white hover:bg-[#c84f00] disabled:opacity-50"
                    >
                      {isSavingOrderEdit ? "Menyimpan..." : "Simpan Perubahan"}
                    </button>
                  </div>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* POP UP MODAL TAMBAH & EDIT PRODUK OLEH-OLEH */}
        {isAddProductOpen && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs overflow-y-auto"
            onClick={() => {
              setIsAddProductOpen(false);
              setEditingProduct(null);
            }}
          >
            <div
              className="relative w-full max-w-xl bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden my-6 max-h-[92vh] flex flex-col"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Modal Header */}
              <div className="flex items-center justify-between border-b border-slate-100 bg-[#292a23] px-5 py-4 text-white">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#E25C00] text-white shadow-xs">
                    <Flaticon name="box-alt" className="text-sm" />
                  </span>
                  <div>
                    <h3 className="text-base font-black tracking-tight text-white">
                      {editingProduct ? "Edit Informasi Produk" : "Tambah Produk Baru"}
                    </h3>
                    <p className="text-[11px] text-[#dedad0]">
                      Katalog Resmi D OLEH - OLEH
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setIsAddProductOpen(false);
                    setEditingProduct(null);
                  }}
                  className="rounded-xl bg-white/10 hover:bg-white/20 p-2 text-white/80 hover:text-white transition"
                >
                  <Flaticon name="cross" className="text-xs" />
                </button>
              </div>

              {/* Form Content */}
              <form onSubmit={handleSubmitProductForm} className="overflow-y-auto p-5 sm:p-6 space-y-4 text-xs">
                {/* Field 1: Nama Produk & Kategori */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2 space-y-1.5">
                    <label className="font-bold text-slate-800 uppercase tracking-wider text-[10px]">
                      Nama Produk <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="Contoh: Carica Spesial Dieng"
                      value={productForm.name}
                      onChange={(e) => setProductForm({ ...productForm, name: e.target.value })}
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 focus:bg-white focus:border-[#E25C00] focus:outline-none"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="font-bold text-slate-800 uppercase tracking-wider text-[10px]">
                      Kategori <span className="text-rose-500">*</span>
                    </label>
                    <select
                      value={productForm.group}
                      onChange={(e) => setProductForm({ ...productForm, group: e.target.value as any })}
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 focus:bg-white focus:border-[#E25C00] focus:outline-none"
                    >
                      <option value="Carica">Carica</option>
                      <option value="Makanan">Makanan</option>
                      <option value="Camilan">Camilan</option>
                      <option value="Minuman">Minuman</option>
                    </select>
                  </div>
                </div>

                {/* Field 2: Kemasan/Isi & Harga Jual */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label className="font-bold text-slate-800 uppercase tracking-wider text-[10px]">
                      Kemasan / Isi Varian <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="Contoh: 6 cup × 115 g atau 6 bungkus"
                      value={productForm.pack}
                      onChange={(e) => setProductForm({ ...productForm, pack: e.target.value })}
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 focus:bg-white focus:border-[#E25C00] focus:outline-none"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="font-bold text-slate-800 uppercase tracking-wider text-[10px]">
                      Harga Jual Paket (Rp) <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="number"
                      required
                      min={1000}
                      step={500}
                      placeholder="Contoh: 25000"
                      value={productForm.price}
                      onChange={(e) => setProductForm({ ...productForm, price: Number(e.target.value) })}
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-[#E25C00] focus:bg-white focus:border-[#E25C00] focus:outline-none"
                    />
                  </div>
                </div>

                {/* Field 3: Stok Kuantitas & Ketersediaan */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label className="font-bold text-slate-800 uppercase tracking-wider text-[10px]">
                      Stok Fisik Tersedia (Unit/Paket)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={productForm.stock_qty}
                      onChange={(e) => setProductForm({ ...productForm, stock_qty: Number(e.target.value) })}
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 focus:bg-white focus:border-[#E25C00] focus:outline-none"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="font-bold text-slate-800 uppercase tracking-wider text-[10px]">
                      Status Ketersediaan
                    </label>
                    <select
                      value={productForm.is_available ? "true" : "false"}
                      onChange={(e) => setProductForm({ ...productForm, is_available: e.target.value === "true" })}
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 focus:bg-white focus:border-[#E25C00] focus:outline-none"
                    >
                      <option value="true">Tersedia (Bisa Dipesan)</option>
                      <option value="false">Stok Habis (Sold Out)</option>
                    </select>
                  </div>
                </div>

                {/* Field 4: Foto Produk (Upload Langsung dari Perangkat & Preview) */}
                <div className="space-y-3 rounded-xl border border-[#E6E1D6] bg-[#FAF8F5] p-3.5 sm:p-4">
                  <div className="flex items-center justify-between gap-2">
                    <label className="font-bold text-[#1C1917] uppercase tracking-wider text-[11px]">
                      Foto Produk (Upload dari Perangkat) <span className="text-[#B91C1C]">*</span>
                    </label>
                    <span className="text-[10px] font-medium text-[#57534E]">
                      JPG, PNG, WebP (Maks. 5MB)
                    </span>
                  </div>

                  {/* Area Pilih File & Preview */}
                  <div className="flex flex-col sm:flex-row items-center gap-3">
                    <div className="h-24 w-24 shrink-0 rounded-xl overflow-hidden border border-[#E6E1D6] bg-[#eeece4] p-1 flex items-center justify-center shadow-2xs">
                      {productFilePreview || productForm.image ? (
                        <img
                          src={productFilePreview || productForm.image}
                          alt="Preview Produk"
                          className="h-full w-full object-contain rounded-lg"
                          onError={(e) => {
                            (e.target as HTMLElement).style.display = "none";
                          }}
                        />
                      ) : (
                        <div className="flex flex-col items-center justify-center text-stone-300">
                          <Flaticon name="image" className="text-xl" />
                          <span className="text-[9px] mt-0.5">Belum ada</span>
                        </div>
                      )}
                    </div>

                    <div className="space-y-2 flex-1 min-w-0 text-center sm:text-left">
                      <input
                        type="file"
                        id="product-file-input"
                        accept="image/jpeg,image/png,image/webp"
                        onChange={handleProductFileChange}
                        disabled={isUploadingProductFile}
                        className="hidden"
                      />
                      <div className="flex flex-wrap items-center gap-2 justify-center sm:justify-start">
                        <label
                          htmlFor="product-file-input"
                          className="cursor-pointer min-h-[38px] bg-[#1C1917] hover:bg-black text-white font-semibold px-3 py-1.5 rounded-lg text-xs inline-flex items-center gap-1.5 transition shadow-2xs"
                        >
                          <Flaticon name="upload" className="text-xs text-[#D97706]" />
                          <span>Pilih Foto dari Perangkat</span>
                        </label>

                        {selectedProductFile && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedProductFile(null);
                              setProductFilePreview("");
                              setProductUploadError("");
                            }}
                            className="min-h-[38px] border border-[#E6E1D6] bg-white hover:bg-stone-100 text-[#57534E] font-semibold px-2.5 py-1.5 rounded-lg text-xs transition"
                          >
                            Batal Foto Baru
                          </button>
                        )}
                      </div>

                      {selectedProductFile && (
                        <p className="text-[11px] font-mono text-[#15803D] truncate tabular-nums">
                          Siap upload: {selectedProductFile.name} ({(selectedProductFile.size / 1024).toFixed(0)} KB)
                        </p>
                      )}

                      {productUploadError && (
                        <p className="text-[11px] font-semibold text-[#B91C1C]" role="status">
                          {productUploadError}
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                {/* Field 5: Deskripsi Produk */}
                <div className="space-y-1.5">
                  <label className="font-bold text-slate-800 uppercase tracking-wider text-[10px]">
                    Deskripsi Produk &amp; Informasi Rasa
                  </label>
                  <textarea
                    rows={3}
                    placeholder="Tuliskan keterangan rasa, keunggulan, atau cara penyajian oleh-oleh..."
                    value={productForm.description}
                    onChange={(e) => setProductForm({ ...productForm, description: e.target.value })}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800 focus:bg-white focus:border-[#E25C00] focus:outline-none"
                  />
                </div>

                {/* Modal Form Actions */}
                <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setIsAddProductOpen(false);
                      setEditingProduct(null);
                    }}
                    className="rounded-xl bg-slate-100 hover:bg-slate-200 px-4 py-2 text-xs font-bold text-slate-700 transition"
                  >
                    Batal
                  </button>

                  <button
                    type="submit"
                    disabled={isUploadingProductFile}
                    className="flex items-center gap-1.5 rounded-xl bg-[#E25C00] hover:bg-[#c84f00] text-white px-5 py-2 text-xs font-bold transition shadow-xs"
                  >
                    <Flaticon name="check-circle" className="text-xs" />
                    <span>{editingProduct ? "Simpan Perubahan" : "Terbitkan ke Katalog"}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* MODAL: Tampilkan Bukti Pembayaran (Payment Proof) */}
        {selectedOrderForProof && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs"
            onClick={() => setSelectedOrderForProof(null)}
          >
            <div
              className="relative w-full max-w-lg bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[90vh]"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Modal Header */}
              <div className="flex items-center justify-between border-b border-slate-100 bg-gradient-to-r from-emerald-50 to-white p-4 sm:p-6">
                <div className="space-y-1">
                  <h2 className="text-lg sm:text-xl font-black text-slate-900 tracking-tight flex items-center gap-2">
                    <Flaticon name="image" className="text-base text-emerald-600" />
                    Bukti Pembayaran
                  </h2>
                  <p className="text-xs text-slate-500">
                    Order #{selectedOrderForProof.order_number}
                  </p>
                </div>
                <button
                  onClick={() => setSelectedOrderForProof(null)}
                  className="rounded-full border border-slate-200 bg-white p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-50 transition"
                  title="Tutup"
                >
                  <Flaticon name="cross" className="text-xs" />
                </button>
              </div>

              {/* Modal Content */}
              <div className="overflow-y-auto p-4 sm:p-6 flex-1">
                {selectedOrderForProof.payment_proof_url ? (
                  <div className="space-y-4">
                    <div className="rounded-2xl border-2 border-emerald-200 bg-emerald-50/30 p-4">
                      <div className="flex items-center gap-2 mb-3">
                        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-100 text-emerald-600">
                          <Flaticon name="check" className="text-sm" />
                        </div>
                        <span className="text-sm font-bold text-emerald-900">
                          Bukti Pembayaran Tersimpan
                        </span>
                      </div>
                      <p className="text-xs text-emerald-800">
                        Diupload pada:{" "}
                        <strong>
                          {selectedOrderForProof.payment_proof_uploaded_at
                            ? new Date(selectedOrderForProof.payment_proof_uploaded_at).toLocaleString("id-ID")
                            : "-"}
                        </strong>
                      </p>
                    </div>

                    <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
                      <img
                        src={selectedOrderForProof.payment_proof_url}
                        alt="Bukti Pembayaran"
                        className="w-full h-auto object-contain max-h-96"
                      />
                    </div>

                    <div className="rounded-xl bg-slate-50 p-4 space-y-3">
                      <div>
                        <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                          Detail Pesanan
                        </p>
                        <div className="mt-2 space-y-1.5 text-xs">
                          <div className="flex justify-between">
                            <span className="text-slate-600">No. Pesanan:</span>
                            <span className="font-mono font-bold text-slate-900">
                              {selectedOrderForProof.order_number}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-slate-600">Pembeli:</span>
                            <span className="font-bold text-slate-900">
                              {selectedOrderForProof.customer_name || "-"}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-slate-600">Total Bayar:</span>
                            <span className="font-bold text-emerald-600">
                              {formatRupiah(selectedOrderForProof.total_amount)}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-slate-600">Metode:</span>
                            <span className="font-bold text-slate-900 uppercase">
                              {selectedOrderForProof.payment_type || "QRIS"}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-slate-600">Status:</span>
                            <span className="font-bold text-emerald-700">
                              {selectedOrderForProof.payment_status === "settlement" ? "Lunas" : "Menunggu"}
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-col sm:flex-row gap-2.5">
                      {selectedOrderForProof.payment_status !== "settlement" && (
                        <button
                          type="button"
                          onClick={() =>
                            handleConfirmCash(
                              selectedOrderForProof.id,
                              selectedOrderForProof.payment_type === "cod" ||
                                selectedOrderForProof.payment_type === "cash"
                                ? "cod"
                                : "qris"
                            )
                          }
                          className="inline-flex flex-1 min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#15803D] hover:bg-[#166534] px-4 py-2.5 text-sm font-semibold text-white transition shadow-xs"
                        >
                          <Flaticon name="check" className="text-sm" />
                          <span>Tandai Pembayaran Lunas</span>
                        </button>
                      )}
                      <a
                        href={selectedOrderForProof.payment_proof_url}
                        download
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex flex-1 min-h-[44px] items-center justify-center gap-2 rounded-lg border border-[#E6E1D6] bg-white hover:bg-[#FAF8F5] px-4 py-2.5 text-sm font-semibold text-[#1C1917] transition"
                      >
                        <Flaticon name="download" className="text-sm text-[#D97706]" />
                        <span>Unduh Bukti</span>
                      </a>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center py-12 text-center">
                    <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-slate-100 text-slate-400 mb-3">
                      <Flaticon name="exclamation" className="text-2xl" />
                    </div>
                    <h3 className="text-sm font-bold text-slate-800">
                      Belum Ada Bukti Pembayaran
                    </h3>
                    <p className="text-xs text-slate-500 mt-1 max-w-xs">
                      Pembeli belum mengunggah bukti transfer atau struk pembayaran untuk pesanan ini.
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* POP UP MODAL TAMBAH & EDIT KURIR */}
        {isCourierModalOpen && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs overflow-y-auto"
            onClick={() => {
              setIsCourierModalOpen(false);
              setEditingCourier(null);
            }}
          >
            <div
              className="relative w-full max-w-md bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden my-6 flex flex-col"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Modal Header */}
              <div className="flex items-center justify-between border-b border-slate-100 bg-[#292a23] px-5 py-4 text-white">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#E25C00] text-white shadow-xs text-base">
                    🛵
                  </span>
                  <div>
                    <h3 className="text-base font-black tracking-tight text-white">
                      {editingCourier ? "Edit Data Kurir" : "Tambah Kurir Pengantaran"}
                    </h3>
                    <p className="text-[11px] text-[#dedad0]">
                      Tim Pengantaran D OLEH - OLEH Dieng
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setIsCourierModalOpen(false);
                    setEditingCourier(null);
                  }}
                  className="rounded-xl bg-white/10 hover:bg-white/20 p-2 text-white/80 hover:text-white transition"
                >
                  <Flaticon name="cross" className="text-xs" />
                </button>
              </div>

              {/* Form Content */}
              <form onSubmit={handleSaveCourier} className="p-5 sm:p-6 space-y-4 text-xs">
                <div className="space-y-1.5">
                  <label className="font-bold text-slate-800 uppercase tracking-wider text-[10px]">
                    Nama Kurir <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Contoh: Mas Bambang Dieng"
                    value={courierForm.name}
                    onChange={(e) => setCourierForm({ ...courierForm, name: e.target.value })}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-semibold text-slate-800 focus:bg-white focus:border-sky-500 focus:outline-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="font-bold text-slate-800 uppercase tracking-wider text-[10px]">
                    Nomor WhatsApp / HP Kurir <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Contoh: 08123456789 atau 628123456789"
                    value={courierForm.phone}
                    onChange={(e) => setCourierForm({ ...courierForm, phone: e.target.value })}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-mono font-semibold text-slate-800 focus:bg-white focus:border-sky-500 focus:outline-none"
                  />
                  <p className="text-[10px] text-slate-500">
                    Nomor WhatsApp ini digunakan untuk mengirim tugas pengantaran &amp; dihubungi oleh pembeli.
                  </p>
                </div>

                {/* Modal Footer */}
                <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setIsCourierModalOpen(false);
                      setEditingCourier(null);
                    }}
                    className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50 transition"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingCourier}
                    className="rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-50 px-5 py-2.5 text-xs font-extrabold text-white transition shadow-xs inline-flex items-center gap-1.5"
                  >
                    {isSavingCourier ? (
                      <>
                        <Flaticon name="spinner" className="text-xs animate-spin" />
                        <span>Menyimpan...</span>
                      </>
                    ) : (
                      <>
                        <Flaticon name="check-circle" className="text-xs" />
                        <span>{editingCourier ? "Simpan Perubahan" : "Simpan Kurir"}</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
