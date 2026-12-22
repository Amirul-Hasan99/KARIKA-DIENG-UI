import HomePageClient from "@/components/customer/HomePageClient";
import { getAllKarikaProducts } from "@/lib/karika-products";
import { KarikaProduct } from "@/lib/karika-products-data";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function HomePage() {
  let products: KarikaProduct[] = [];

  try {
    products = await getAllKarikaProducts();
  } catch (error) {
    console.error("[home] Failed to load production catalog for initial render.", error);
  }

  return <HomePageClient initialProducts={products} />;
}
