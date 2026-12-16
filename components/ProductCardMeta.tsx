type ProductImageMetaProps = {
  category: string;
  pack: string;
  isOutOfStock: boolean;
};

export function ProductImageMeta({ category, pack, isOutOfStock }: ProductImageMetaProps) {
  return (
    <>
      <div className="absolute left-1.5 top-1.5 sm:left-3 sm:top-3 z-10 flex max-w-[78%] flex-col items-start gap-1">
        <span className="max-w-full truncate rounded-full bg-[#E25C00] px-2 py-0.5 text-[8px] font-bold text-white shadow-sm sm:px-2.5 sm:text-[10px]">
          {category}
        </span>
        <span className="max-w-full truncate rounded-full border border-[#e8e2d4] bg-[#fffdf7]/95 px-2 py-0.5 text-[8px] font-semibold text-[#292a23] shadow-sm sm:px-2.5 sm:text-[10px]">
          {pack}
        </span>
      </div>
      {isOutOfStock && (
        <span className="absolute right-1.5 top-1.5 z-10 rounded-full bg-rose-600 px-2 py-0.5 text-[8px] font-bold text-white shadow-sm sm:right-3 sm:top-3 sm:text-[10px]">
          Habis
        </span>
      )}
    </>
  );
}

export function ProductStockBadge({ stockQty, isOutOfStock }: { stockQty: number; isOutOfStock: boolean }) {
  return (
    <span
      aria-label={isOutOfStock ? "Stok habis" : `Stok tersedia: ${stockQty}`}
      className={`inline-flex w-fit items-center rounded-full px-2.5 py-1 text-[9px] font-bold tabular-nums shadow-xs sm:px-3 sm:text-[11px] ${
        isOutOfStock ? "bg-rose-100 text-rose-800" : "bg-emerald-100 text-emerald-800"
      }`}
    >
      {isOutOfStock ? "Stok habis" : `Stok: ${stockQty}`}
    </span>
  );
}
