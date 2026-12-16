function applyComputedStyles(source: Element, clone: Element) {
  const computed = window.getComputedStyle(source);
  const declarations: string[] = [];
  for (let index = 0; index < computed.length; index += 1) {
    const property = computed[index];
    declarations.push(`${property}:${computed.getPropertyValue(property)};`);
  }
  clone.setAttribute("style", declarations.join(""));

  const sourceChildren = Array.from(source.children);
  const cloneChildren = Array.from(clone.children);
  sourceChildren.forEach((child, index) => {
    const copiedChild = cloneChildren[index];
    if (copiedChild) applyComputedStyles(child, copiedChild);
  });
}

async function imageToDataUrl(image: HTMLImageElement): Promise<string> {
  const source = image.currentSrc || image.src;
  if (source.startsWith("data:")) return source;

  const response = await fetch(source, { mode: "cors", credentials: "same-origin" });
  if (!response.ok) throw new Error("Gambar QR tidak dapat dimuat.");
  const blob = await response.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("Gagal membaca gambar QR."));
    reader.onerror = () => reject(new Error("Gagal membaca gambar QR."));
    reader.readAsDataURL(blob);
  });
}

export async function downloadElementAsPng(element: HTMLElement, filename: string) {
  await document.fonts.ready;
  const bounds = element.getBoundingClientRect();
  const width = Math.ceil(bounds.width);
  const height = Math.ceil(element.scrollHeight);
  if (!width || !height) throw new Error("Kartu pembayaran belum siap diunduh.");

  const clone = element.cloneNode(true) as HTMLElement;
  applyComputedStyles(element, clone);
  clone.style.setProperty("margin", "0");
  clone.style.setProperty("width", `${width}px`);
  clone.style.setProperty("height", `${height}px`);
  clone.style.setProperty("max-width", "none");
  clone.style.setProperty("overflow", "hidden");

  const originalImages = Array.from(element.querySelectorAll("img"));
  const clonedImages = Array.from(clone.querySelectorAll("img"));
  await Promise.all(originalImages.map(async (image, index) => {
    const clonedImage = clonedImages[index];
    if (!clonedImage) return;
    clonedImage.src = await imageToDataUrl(image);
    clonedImage.removeAttribute("srcset");
    clonedImage.removeAttribute("sizes");
    if (typeof clonedImage.decode === "function") await clonedImage.decode();
  }));

  const serialized = new XMLSerializer().serializeToString(clone);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><foreignObject width="100%" height="100%"><div xmlns="http://www.w3.org/1999/xhtml" style="width:${width}px;height:${height}px;overflow:hidden">${serialized}</div></foreignObject></svg>`;
  const svgUrl = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }));

  try {
    const image = new Image();
    image.src = svgUrl;
    await image.decode();

    const scale = Math.min(Math.max(window.devicePixelRatio || 1, 2), 3);
    const canvas = document.createElement("canvas");
    canvas.width = width * scale;
    canvas.height = height * scale;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Browser tidak dapat membuat gambar unduhan.");
    context.scale(scale, scale);
    context.drawImage(image, 0, 0, width, height);

    const png = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Gagal membuat file PNG.")), "image/png");
    });
    const pngUrl = URL.createObjectURL(png);
    const link = document.createElement("a");
    link.href = pngUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(pngUrl), 1000);
  } finally {
    URL.revokeObjectURL(svgUrl);
  }
}
