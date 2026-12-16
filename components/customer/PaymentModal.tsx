"use client";

import React from "react";
import { useRouter } from "next/navigation";
import Flaticon from "@/components/ui/Flaticon";

interface PaymentModalProps {
  isOpen: boolean;
  onClose: () => void;
}

/**
 * Legacy table-order modal retained only so /table/[tableId] compiles cleanly.
 * All active checkouts use the delivery flow in /catalog (QRIS manual / COD).
 */
export default function PaymentModal({ isOpen, onClose }: PaymentModalProps) {
  const router = useRouter();

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
      <div className="relative w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 text-center shadow-2xl">
        <button
          onClick={onClose}
          className="absolute right-4 top-4 rounded-full bg-slate-100 p-2 text-slate-400 hover:bg-slate-200 hover:text-slate-700 transition"
          aria-label="Tutup"
        >
          <Flaticon name="cross" className="text-xs" />
        </button>

        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-50 border border-amber-200 text-amber-600">
          <Flaticon name="shopping-bag" className="text-xl" />
        </div>
        <h3 className="text-base font-extrabold text-slate-900">
          Checkout Melalui Katalog Pengantaran
        </h3>
        <p className="mt-2 text-xs text-slate-600 leading-relaxed">
          Pemesanan D&apos;Oleh-Oleh Dieng menggunakan metode QRIS Manual atau COD dengan titik pengantaran melalui halaman Katalog.
        </p>

        <div className="mt-5 flex flex-col gap-2">
          <button
            type="button"
            onClick={() => {
              onClose();
              router.push("/catalog");
            }}
            className="w-full rounded-2xl bg-amber-600 py-3 px-4 text-xs font-bold text-white hover:bg-amber-700 transition cursor-pointer"
          >
            Buka Katalog &amp; Checkout
          </button>
          <button
            type="button"
            onClick={onClose}
            className="w-full rounded-xl py-2 text-xs font-semibold text-slate-500 hover:text-slate-800 transition cursor-pointer"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
}
