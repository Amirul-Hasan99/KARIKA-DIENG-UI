import CatalogPageClient from "@/components/customer/CatalogPageClient";
import { getAllKarikaProducts } from "@/lib/karika-products";
import type { KarikaProduct } from "@/lib/karika-products-data";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function CatalogPage() {
  let products: KarikaProduct[] = [];
  let catalogLoadError = false;

  try {
    products = await getAllKarikaProducts();
  } catch (error) {
    catalogLoadError = true;
    console.error("[catalog] Failed to load production catalog for initial render.", error);
  }

  return (
    <CatalogPageClient
      initialProducts={products}
      catalogLoadError={catalogLoadError}
    />
  );
}
