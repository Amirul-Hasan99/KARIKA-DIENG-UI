import { NextRequest, NextResponse } from "next/server";
import { initialCategories, initialTables, initialMenus } from "@/lib/mock-data";
import { getMenuStockMap } from "@/lib/order-store";
import { verifyAdminSessionFromRequest } from "@/lib/auth";

export async function POST(req: NextRequest) {
  const isAuthorized = await verifyAdminSessionFromRequest(req);
  if (!isAuthorized) {
    return NextResponse.json({ error: "Autentikasi admin diperlukan." }, { status: 401 });
  }

  return NextResponse.json({
    success: true,
    categoriesCount: initialCategories.length,
    tablesCount: initialTables.length,
    menusCount: initialMenus.length,
    message: "KATALOG MENU static fixture ready.",
  });
}

export async function GET() {
  const stockMap = getMenuStockMap();
  const menusWithStock = initialMenus.map((menu) => ({
    ...menu,
    is_available: stockMap[menu.id] !== undefined ? stockMap[menu.id] : menu.is_available,
  }));

  return NextResponse.json({
    categories: initialCategories,
    tables: initialTables,
    menus: menusWithStock,
  });
}
