import CatalogPageClient from "@/components/customer/CatalogPageClient";
import { getCachedKarikaProducts } from "@/lib/karika-products";
import type { KarikaProduct } from "@/lib/karika-products-data";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function CatalogPage({
  searchParams,
}: {
  searchParams?: Promise<{ page?: string; product?: string }>;
}) {
  let products: KarikaProduct[] = [];
  let catalogLoadError = false;

  try {
    products = await getCachedKarikaProducts();
  } catch (error) {
    catalogLoadError = true;
    console.error("[catalog] Failed to load production catalog for initial render.", error);
  }

  const resolvedParams = searchParams ? await searchParams : {};
  const requestedProductId =
    typeof resolvedParams.product === "string" && resolvedParams.product.trim()
      ? resolvedParams.product.trim()
      : undefined;

  const itemsPerPage = 9;
  const totalPages = Math.max(1, Math.ceil(products.length / itemsPerPage));
  let initialPage = 1;

  if (requestedProductId) {
    const productIndex = products.findIndex((p) => p.id === requestedProductId);
    if (productIndex >= 0) {
      initialPage = Math.floor(productIndex / itemsPerPage) + 1;
    }
  } else if (typeof resolvedParams.page === "string") {
    const parsedPage = Number.parseInt(resolvedParams.page, 10);
    if (Number.isFinite(parsedPage) && parsedPage >= 1 && parsedPage <= totalPages) {
      initialPage = parsedPage;
    }
  }

  return (
    <CatalogPageClient
      initialProducts={products}
      catalogLoadError={catalogLoadError}
      initialPage={initialPage}
      initialProductId={requestedProductId}
    />
  );
}
