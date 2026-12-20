"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { Order, OrderStatus } from "@/types";
import { playKitchenChime } from "@/lib/utils";

export function useKitchenOrders() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [ordersLoadError, setOrdersLoadError] = useState<boolean>(false);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);
  const prevOrderCountRef = useRef<number>(0);
  const knownOrderIdsRef = useRef<Set<string>>(new Set());
  const isMutatingRef = useRef<boolean>(false);
  const isFetchingRef = useRef<boolean>(false);

  const fetchOrdersApi = useCallback(async () => {
    // Keep polling requests serialized so a slow database response cannot
    // overlap with the next interval and overwrite newer order data.
    if (isMutatingRef.current || isFetchingRef.current) return;
    isFetchingRef.current = true;
    try {
      const res = await fetch("/api/admin/orders", { cache: "no-store" });
      if (isMutatingRef.current) return;
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.orders)) {
          const fetchedOrders: Order[] = data.orders;
          let hasNewArrival = false;
          fetchedOrders.forEach((o) => {
            if (
              !knownOrderIdsRef.current.has(o.id) &&
              o.payment_status === "settlement" &&
              o.order_status === "received"
            ) {
              hasNewArrival = true;
            }
            knownOrderIdsRef.current.add(o.id);
          });

          if (hasNewArrival && soundEnabled && prevOrderCountRef.current > 0) {
            playKitchenChime();
          }

          prevOrderCountRef.current = fetchedOrders.length;
          setOrders(fetchedOrders);
        }
        setOrdersLoadError(false);
        setIsLoading(false);
      } else {
        setOrdersLoadError(true);
        setIsLoading(false);
      }
    } catch {
      setOrdersLoadError(true);
      setIsLoading(false);
    } finally {
      isFetchingRef.current = false;
    }
  }, [soundEnabled]);

  // Near-real-time updates via polling the authoritative PostgreSQL API
  useEffect(() => {
    void fetchOrdersApi();

    // Poll every 2.5 seconds while visible, then sync immediately on return.
    const onFocus = () => void fetchOrdersApi();
    const onVisibility = () => {
      if (document.visibilityState === "visible") void fetchOrdersApi();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    const interval = setInterval(() => {
      if (document.visibilityState === "visible") void fetchOrdersApi();
    }, 2500);

    return () => {
      clearInterval(interval);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [fetchOrdersApi]);

  const updateOrderStatus = useCallback(
    async (orderId: string, nextStatus: OrderStatus) => {
      isMutatingRef.current = true;
      // Optimistic update
      setOrders((prev) =>
        prev.map((o) =>
          o.id === orderId
            ? {
                ...o,
                order_status: nextStatus,
                delivery_status:
                  nextStatus === "completed"
                    ? "delivered"
                    : nextStatus === "ready"
                    ? "picked_up"
                    : nextStatus === "cooking"
                    ? "assigned"
                    : "pending",
              }
            : o
        )
      );

      // Call API PATCH first for instant server synchronization
      try {
        const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ order_status: nextStatus }),
        });
        if (res.ok) {
          const data = await res.json();
          if (data.order) {
            setOrders((prev) => prev.map((o) => (o.id === orderId ? data.order : o)));
          }
        } else {
          // Re-fetch authoritative state if server rejected
          const r = await fetch("/api/admin/orders", { cache: "no-store" });
          if (r.ok) {
            const d = await r.json();
            if (Array.isArray(d.orders)) setOrders(d.orders);
          }
        }
      } catch (apiErr) {
        console.warn("API PATCH order status warning:", apiErr);
      } finally {
        isMutatingRef.current = false;
      }
    },
    []
  );

  return {
    orders,
    isLoading,
    ordersLoadError,
    soundEnabled,
    setSoundEnabled,
    updateOrderStatus,
    refreshOrders: fetchOrdersApi,
    playChime: playKitchenChime,
  };
}
